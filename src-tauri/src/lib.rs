use std::{collections::HashMap, fs, path::PathBuf};

use keyring::Entry;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};
use url::Url;

const KEY_SERVICE: &str = "alex-station";
const STATE_FILE: &str = "station-state.json";

#[derive(Debug, Serialize)]
struct WebSearchResponse {
    status: String,
    provider: String,
    query: String,
    results: Vec<WebSearchResult>,
    error: Option<String>,
}

#[derive(Debug, Serialize)]
struct WebSearchResult {
    title: String,
    url: String,
    domain: String,
    snippet: String,
    published_at: Option<String>,
}

#[derive(Debug, Serialize)]
struct AiCompileResponse {
    status: String,
    provider: String,
    model: String,
    text: String,
    error: Option<String>,
}

#[derive(Debug, Deserialize)]
struct BraveResponse {
    web: Option<BraveWeb>,
}

#[derive(Debug, Deserialize)]
struct BraveWeb {
    results: Option<Vec<BraveResult>>,
}

#[derive(Debug, Deserialize)]
struct BraveResult {
    title: Option<String>,
    url: Option<String>,
    description: Option<String>,
    age: Option<String>,
    page_age: Option<String>,
}

#[tauri::command]
fn load_station_state(app: AppHandle) -> Result<Value, String> {
    let path = state_path(&app)?;
    if !path.exists() {
        return Ok(Value::Null);
    }
    let content = fs::read_to_string(&path).map_err(|error| error.to_string())?;
    serde_json::from_str(&content).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_station_state(app: AppHandle, state: Value) -> Result<(), String> {
    let path = state_path(&app)?;
    let temp_path = path.with_extension("json.tmp");
    let content = serde_json::to_string_pretty(&state).map_err(|error| error.to_string())?;
    fs::write(&temp_path, content).map_err(|error| error.to_string())?;
    fs::rename(temp_path, path).map_err(|error| error.to_string())
}

#[tauri::command]
fn save_api_key(provider: String, api_key: String) -> Result<(), String> {
    let clean_provider = normalize_provider(&provider)?;
    let clean_key = api_key.trim();
    if clean_key.is_empty() {
        return Err("API key cannot be empty".to_string());
    }
    key_entry(&clean_provider)?
        .set_password(clean_key)
        .map_err(|error| format!("Could not save API key: {error}"))
}

#[tauri::command]
fn delete_api_key(provider: String) -> Result<(), String> {
    let clean_provider = normalize_provider(&provider)?;
    match key_entry(&clean_provider)?.delete_password() {
        Ok(()) => Ok(()),
        Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("Could not delete API key: {error}")),
    }
}

#[tauri::command]
fn list_key_providers() -> HashMap<String, bool> {
    ["brave", "openai", "anthropic", "custom"]
        .into_iter()
        .map(|provider| {
            let available = key_entry(provider)
                .and_then(|entry| entry.get_password().map_err(|error| error.to_string()))
                .is_ok();
            (provider.to_string(), available)
        })
        .collect()
}

#[tauri::command]
async fn run_web_search(
    provider: String,
    query: String,
    count: u8,
    model: Option<String>,
) -> Result<WebSearchResponse, String> {
    let clean_provider = normalize_provider(&provider)?;
    let clean_query = query.trim().to_string();
    if clean_query.is_empty() {
        return Ok(WebSearchResponse {
            status: "skipped".to_string(),
            provider: clean_provider,
            query,
            results: Vec::new(),
            error: Some("Empty query".to_string()),
        });
    }

    if clean_provider == "openai" {
        return run_openai_web_search(clean_query, count, model).await;
    }

    if clean_provider != "brave" {
        return Ok(failed_search(
            clean_provider,
            clean_query,
            "Supported search providers are brave and openai",
        ));
    }

    let api_key = match key_entry("brave").and_then(|entry| entry.get_password().map_err(|error| error.to_string())) {
        Ok(key) => key,
        Err(error) => {
            return Ok(failed_search(
                "brave".to_string(),
                clean_query,
                &format!("Brave Search API key unavailable: {error}"),
            ));
        }
    };

    let client = reqwest::Client::new();
    let count_value = count.clamp(1, 10).to_string();
    let response = client
        .get("https://api.search.brave.com/res/v1/web/search")
        .header("Accept", "application/json")
        .header("X-Subscription-Token", api_key)
        .query(&[
            ("q", clean_query.as_str()),
            ("count", count_value.as_str()),
            ("text_decorations", "false"),
            ("spellcheck", "true"),
        ])
        .send()
        .await
        .map_err(|error| error.to_string())?;

    if !response.status().is_success() {
        let status = response.status();
        return Ok(WebSearchResponse {
            status: "failed".to_string(),
            provider: "brave".to_string(),
            query: clean_query,
            results: Vec::new(),
            error: Some(format!("Brave Search returned HTTP {status}")),
        });
    }

    let body = response
        .json::<BraveResponse>()
        .await
        .map_err(|error| error.to_string())?;
    let results = body
        .web
        .and_then(|web| web.results)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|result| {
            let url = result.url?;
            Some(WebSearchResult {
                title: result.title.unwrap_or_else(|| domain_from_url(&url)),
                domain: domain_from_url(&url),
                url,
                snippet: result.description.unwrap_or_default(),
                published_at: result.age.or(result.page_age),
            })
        })
        .collect::<Vec<_>>();

    Ok(WebSearchResponse {
        status: "complete".to_string(),
        provider: "brave".to_string(),
        query: clean_query,
        results,
        error: None,
    })
}

#[tauri::command]
async fn run_ai_compile(
    provider: String,
    model: String,
    prompt: String,
    max_tokens: u32,
    temperature: f32,
) -> Result<AiCompileResponse, String> {
    let clean_provider = normalize_provider(&provider)?;
    let clean_model = model.trim();
    let clean_prompt = prompt.trim();

    if clean_prompt.is_empty() {
        return Ok(AiCompileResponse {
            status: "skipped".to_string(),
            provider: clean_provider,
            model,
            text: String::new(),
            error: Some("Empty prompt".to_string()),
        });
    }

    if clean_provider != "openai" {
        return Ok(AiCompileResponse {
            status: "skipped".to_string(),
            provider: clean_provider,
            model,
            text: String::new(),
            error: Some("Only OpenAI model compilation is implemented in this milestone".to_string()),
        });
    }

    let api_key = match openai_api_key() {
        Ok(key) => key,
        Err(error) => {
            return Ok(AiCompileResponse {
                status: "failed".to_string(),
                provider: "openai".to_string(),
                model,
                text: String::new(),
                error: Some(error),
            });
        }
    };

    let model_id = if clean_model.is_empty() || clean_model == "frontier-default" {
        "gpt-5.5"
    } else {
        clean_model
    };
    let payload = json!({
        "model": model_id,
        "input": clean_prompt,
        "max_output_tokens": max_tokens.clamp(256, 8000),
        "temperature": temperature.clamp(0.0, 2.0),
        "store": false
    });
    let body = post_openai_responses(&api_key, payload).await?;
    let text = extract_output_text(&body);
    if text.trim().is_empty() {
        return Ok(AiCompileResponse {
            status: "failed".to_string(),
            provider: "openai".to_string(),
            model: model_id.to_string(),
            text,
            error: Some("OpenAI response did not include output text".to_string()),
        });
    }

    Ok(AiCompileResponse {
        status: "complete".to_string(),
        provider: "openai".to_string(),
        model: model_id.to_string(),
        text,
        error: None,
    })
}

async fn run_openai_web_search(query: String, count: u8, model: Option<String>) -> Result<WebSearchResponse, String> {
    let api_key = match openai_api_key() {
        Ok(key) => key,
        Err(error) => {
            return Ok(failed_search("openai".to_string(), query, &error));
        }
    };
    let model_id = model
        .as_deref()
        .filter(|value| !value.trim().is_empty() && *value != "frontier-default")
        .unwrap_or("gpt-5.5");
    let context_size = if count <= 2 {
        "low"
    } else if count >= 8 {
        "high"
    } else {
        "medium"
    };
    let payload = json!({
        "model": model_id,
        "input": query,
        "tools": [{
            "type": "web_search",
            "search_context_size": context_size
        }],
        "tool_choice": "required",
        "include": ["web_search_call.action.sources"],
        "max_output_tokens": 900,
        "store": false
    });
    let body = post_openai_responses(&api_key, payload).await?;
    let output_text = extract_output_text(&body);
    let mut results = Vec::new();
    collect_openai_sources(&body, &output_text, &mut results);
    dedupe_results(&mut results);

    let error = if results.is_empty() {
        Some("OpenAI web_search completed without cited URLs or sources".to_string())
    } else {
        None
    };

    Ok(WebSearchResponse {
        status: "complete".to_string(),
        provider: "openai".to_string(),
        query,
        results,
        error,
    })
}

async fn post_openai_responses(api_key: &str, payload: Value) -> Result<Value, String> {
    let response = reqwest::Client::new()
        .post("https://api.openai.com/v1/responses")
        .bearer_auth(api_key)
        .header("Content-Type", "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|error| error.to_string())?;

    if !response.status().is_success() {
        let status = response.status();
        let text = response.text().await.unwrap_or_default();
        return Err(format!("OpenAI Responses API returned HTTP {status}: {text}"));
    }

    response.json::<Value>().await.map_err(|error| error.to_string())
}

fn openai_api_key() -> Result<String, String> {
    key_entry("openai")?
        .get_password()
        .map_err(|error| format!("OpenAI API key unavailable: {error}"))
}

fn extract_output_text(body: &Value) -> String {
    if let Some(text) = body.get("output_text").and_then(Value::as_str) {
        return text.to_string();
    }

    let mut chunks = Vec::new();
    if let Some(output) = body.get("output").and_then(Value::as_array) {
        for item in output {
            if item.get("type").and_then(Value::as_str) != Some("message") {
                continue;
            }
            if let Some(content) = item.get("content").and_then(Value::as_array) {
                for content_item in content {
                    if let Some(text) = content_item.get("text").and_then(Value::as_str) {
                        chunks.push(text.to_string());
                    }
                }
            }
        }
    }
    chunks.join("\n\n")
}

fn collect_openai_sources(value: &Value, output_text: &str, results: &mut Vec<WebSearchResult>) {
    match value {
        Value::Object(map) => {
            let source_type = map.get("type").and_then(Value::as_str).unwrap_or_default();
            let maybe_url = map.get("url").and_then(Value::as_str);
            if let Some(url) = maybe_url {
                if url.starts_with("http://") || url.starts_with("https://") {
                    let title = map
                        .get("title")
                        .and_then(Value::as_str)
                        .filter(|title| !title.trim().is_empty())
                        .map(str::to_string)
                        .unwrap_or_else(|| domain_from_url(url));
                    let snippet = if source_type == "url_citation" {
                        citation_snippet(map, output_text)
                    } else {
                        map.get("snippet")
                            .or_else(|| map.get("text"))
                            .or_else(|| map.get("summary"))
                            .and_then(Value::as_str)
                            .unwrap_or(output_text)
                            .chars()
                            .take(360)
                            .collect()
                    };
                    results.push(WebSearchResult {
                        title,
                        url: url.to_string(),
                        domain: domain_from_url(url),
                        snippet,
                        published_at: None,
                    });
                }
            }
            for child in map.values() {
                collect_openai_sources(child, output_text, results);
            }
        }
        Value::Array(items) => {
            for item in items {
                collect_openai_sources(item, output_text, results);
            }
        }
        _ => {}
    }
}

fn citation_snippet(map: &serde_json::Map<String, Value>, output_text: &str) -> String {
    let start = map.get("start_index").and_then(Value::as_u64).unwrap_or(0) as usize;
    let end = map
        .get("end_index")
        .and_then(Value::as_u64)
        .map(|value| value as usize)
        .unwrap_or_else(|| output_text.len());
    output_text
        .chars()
        .skip(start.min(output_text.len()))
        .take(end.saturating_sub(start).min(360))
        .collect::<String>()
}

fn dedupe_results(results: &mut Vec<WebSearchResult>) {
    let mut seen = std::collections::HashSet::new();
    results.retain(|result| seen.insert(result.url.clone()));
}

fn failed_search(provider: String, query: String, message: &str) -> WebSearchResponse {
    WebSearchResponse {
        status: "failed".to_string(),
        provider,
        query,
        results: Vec::new(),
        error: Some(message.to_string()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            load_station_state,
            save_station_state,
            save_api_key,
            delete_api_key,
            list_key_providers,
            run_web_search,
            run_ai_compile
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

fn state_path(app: &AppHandle) -> Result<PathBuf, String> {
    let app_dir = app.path().app_data_dir().map_err(|error| error.to_string())?;
    fs::create_dir_all(&app_dir).map_err(|error| error.to_string())?;
    Ok(app_dir.join(STATE_FILE))
}

fn key_entry(provider: &str) -> Result<Entry, String> {
    Entry::new(KEY_SERVICE, &format!("provider:{provider}")).map_err(|error| error.to_string())
}

fn normalize_provider(provider: &str) -> Result<String, String> {
    let clean = provider.trim().to_lowercase();
    if clean.is_empty() || !clean.chars().all(|char| char.is_ascii_alphanumeric() || char == '-' || char == '_') {
        return Err("Invalid provider name".to_string());
    }
    Ok(clean)
}

fn domain_from_url(raw_url: &str) -> String {
    Url::parse(raw_url)
        .ok()
        .and_then(|url| url.host_str().map(|host| host.trim_start_matches("www.").to_string()))
        .unwrap_or_else(|| "unknown".to_string())
}
