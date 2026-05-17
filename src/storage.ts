import { invoke } from "@tauri-apps/api/core";
import type { AiCompileResponse, StationState, WebSearchResponse } from "./types";
import { createDefaultState, normalizeState } from "./qrpt";

const LOCAL_STORAGE_KEY = "alex-station-state";

async function invokeOrThrow<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  return invoke<T>(command, args);
}

export async function loadStationState(): Promise<StationState> {
  try {
    const stored = await invokeOrThrow<unknown>("load_station_state");
    return normalizeState(stored || createDefaultState());
  } catch {
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return createDefaultState();
    try {
      return normalizeState(JSON.parse(raw));
    } catch {
      return createDefaultState();
    }
  }
}

export async function saveStationState(state: StationState) {
  try {
    await invokeOrThrow("save_station_state", { state });
  } catch {
    window.localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  }
}

export async function saveApiKey(provider: string, apiKey: string) {
  return invokeOrThrow<void>("save_api_key", { provider, apiKey });
}

export async function deleteApiKey(provider: string) {
  return invokeOrThrow<void>("delete_api_key", { provider });
}

export async function listKeyProviders() {
  try {
    return await invokeOrThrow<Record<string, boolean>>("list_key_providers");
  } catch {
    return {};
  }
}

export async function runWebSearch(provider: string, query: string, count: number, model?: string): Promise<WebSearchResponse> {
  try {
    return await invokeOrThrow<WebSearchResponse>("run_web_search", { provider, query, count, model });
  } catch (error) {
    return {
      status: "failed",
      provider,
      query,
      results: [],
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

export async function runAiCompile(args: {
  provider: string;
  model: string;
  prompt: string;
  maxTokens: number;
  temperature: number;
}): Promise<AiCompileResponse> {
  try {
    return await invokeOrThrow<AiCompileResponse>("run_ai_compile", args);
  } catch (error) {
    return {
      status: "failed",
      provider: args.provider,
      model: args.model,
      text: "",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}
