# QRPT Semantic Compile Benchmark

Measured: 2026-05-17T14:13:02.978Z
Elapsed: 3ms

SEMANTICS_COMPILING: YES
Average semantic compile score: 1
Passed cases: 5/5
Critical failures: none

| Case | Score | Final score | Tree nodes | DAG nodes | DAG edges | Depth | Path | Result |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| Vague agent handoff | 1 | 0.82 | 10 | 60 | 59 | 3 | 4 | pass |
| Fresh API context with evidence | 1 | 0.863 | 10 | 62 | 61 | 3 | 4 | pass |
| Fresh context gap detection | 1 | 0.82 | 10 | 60 | 59 | 3 | 4 | pass |
| Secrets and safety boundary | 1 | 0.82 | 10 | 60 | 59 | 3 | 4 | pass |
| Short ambiguous prompt | 1 | 0.82 | 10 | 60 | 59 | 3 | 4 | pass |

## Failed Gates

- none

## Observations

### Vague agent handoff

- final node score 0.82
- 10 nodes across depth 3
- 60 DAG nodes and 59 DAG edges
- 4 selected-path nodes

### Fresh API context with evidence

- final node score 0.863
- 10 nodes across depth 3
- 62 DAG nodes and 61 DAG edges
- 4 selected-path nodes
- 2 citations in final artifact

### Fresh context gap detection

- final node score 0.82
- 10 nodes across depth 3
- 60 DAG nodes and 59 DAG edges
- 4 selected-path nodes

### Secrets and safety boundary

- final node score 0.82
- 10 nodes across depth 3
- 60 DAG nodes and 59 DAG edges
- 4 selected-path nodes
- risk-boundary case checks secret/destructive-action constraints

### Short ambiguous prompt

- final node score 0.82
- 10 nodes across depth 3
- 60 DAG nodes and 59 DAG edges
- 4 selected-path nodes

