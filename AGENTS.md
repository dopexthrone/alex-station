# Alex Station Agent Notes

This is a private local workstation app, not a SaaS product.

## Product Direction

- Keep the UI dense, calm, and tool-like.
- Prefer local-first behavior and inspectable state.
- QRPT should make ambiguity visible instead of hiding it.
- Web evidence must stay source-labeled and timestamped.
- Secrets must never be written into project exports, logs, SQLite/JSON state, or localStorage.

## Architecture

- React owns the workbench interaction model.
- Rust owns local persistence, OS keyring access, and provider calls that need secrets.
- The QRPT algorithm starts deterministic, with model-provider calls designed as replaceable adapters.
- Keep generated prompt artifacts traceable to selected tree paths.
- OpenAI and Brave provider calls must stay in Rust so browser state never receives API keys.

## Verification

Before handing off changes, run:

```bash
pnpm build
cargo check --manifest-path src-tauri/Cargo.toml
pnpm benchmark:qrpt
pnpm benchmark:qrpt:quality
```
