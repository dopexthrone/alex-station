# Alex Station

Alex Station is a private, local-first AI workspace for context engineering, prompt compilation, project memory, model switching, and agent handoffs.

The first built tool is **QRPT: Quantum Recursive Prompt Tree**. QRPT takes a vague intent, expands competing interpretations, scores them with an MCTS-inspired heuristic, attaches fresh web evidence when available, and auto-finalizes the strongest agent-ready prompt.

## Stack

- Tauri v2
- React + TypeScript + Vite
- Rust command layer
- pnpm
- Local JSON state in the app data directory
- OS keyring for API keys

## Development

```bash
pnpm install
pnpm build
pnpm tauri dev
```

For browser-only UI iteration:

```bash
pnpm dev
```

Browser-only mode falls back to `localStorage` for app state and cannot securely store API keys. Use the Tauri app for API key storage and web search.

## QRPT V1

QRPT currently provides:

- project-aware prompt-tree runs
- local and frontier model profiles
- Brave Search adapter plumbing for fresh web context
- secure API key command path through Rust and the OS keyring
- tree node scoring and inspection
- auto-finalized compiled prompt
- Markdown and JSON export
- JSON import

## Privacy

This project is intended for personal local use. API keys are not written to the repository, exported trees, frontend storage, or the station state file when running through Tauri.
