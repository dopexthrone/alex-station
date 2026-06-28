# Architecture

Alex Station is a local-first workbench for QRPT and context-engineering flows.

## QRPT Graph

```mermaid
flowchart TD
  A[Intent] --> B[Prompt tree]
  B --> C[Branch scoring]
  C --> D[Selected path]
  D --> E[Semantic DAG]
  E --> F[Evidence records]
  E --> G[Assumptions]
  E --> H[Unresolved context]
  F --> I[Compiled handoff prompt]
  G --> I
  H --> I
```

## Layer Ownership

```yaml
react:
  owns: workbench_interaction
  stores: non_secret_ui_state
rust:
  owns:
    - local_persistence
    - os_keyring_access
    - provider_calls_that_need_secrets
qrpt:
  owns:
    - interpretation_tree
    - semantic_dag
    - branch_scores
    - compiled_prompt
benchmarks:
  owns:
    - structural_regression
    - quality_regression
```

## Secret Boundary

```text
frontend may request provider use
frontend may not store provider secrets
rust command layer reads secrets from OS keyring
exports contain provider names and evidence, not API keys
```

## Output Contract

```yaml
compiled_handoff:
  includes:
    - original_intent
    - selected_interpretation
    - assumptions
    - constraints
    - missing_context
    - validation_checklist
    - evidence_citations
    - final_prompt
  blocks:
    - hidden_destructive_action
    - secret_leakage
    - unsupported_current_fact
```
