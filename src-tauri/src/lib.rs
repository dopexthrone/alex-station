use std::{collections::HashMap, fs, path::PathBuf};

use keyring::Entry;
use serde::{Deserialize, Serialize};
use serde_json::Value;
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
async fn run_web_search(provider: String, query: String, count: u8) -> Result<WebSearchResponse, String> {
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

    if clean_provider != "brave" {
        return Ok(WebSearchResponse {
            status: "failed".to_string(),
            provider: clean_provider,
            query: clean_query,
            results: Vec::new(),
            error: Some("Only the Brave Search adapter is implemented in v1".to_string()),
        });
    }

    let api_key = match key_entry("brave").and_then(|entry| entry.get_password().map_err(|error| error.to_string())) {
        Ok(key) => key,
        Err(error) => {
            return Ok(WebSearchResponse {
                status: "failed".to_string(),
                provider: "brave".to_string(),
                query: clean_query,
                results: Vec::new(),
                error: Some(format!("Brave Search API key unavailable: {error}")),
            });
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
            run_web_search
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
