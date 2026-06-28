# Provenance

status: public_source_available
owner: Alex Roze / Motherlabs
canonical_repo: dopexthrone/alex-station
first_public_release: 2026-06-28

## Origin

Alex Station comes from the Motherlabs local-agent-workbench line.

Its first concrete proof is QRPT:

```text
intent -> prompt tree -> semantic DAG -> evidence -> compiled handoff
```

## Public Boundary

The public repository contains the local app code, QRPT compile logic,
benchmarks, and docs. It does not publish API keys, private local state,
personal project exports, or provider credentials.

## Relationship To The Spine

```text
context-world-model:
  owns: thesis_and_training_prototype
mc-v2:
  owns: semantic_compiler_harness
motherforge:
  owns: governed_runtime_pack_kernel
alex-station:
  owns: local_interface_and_QRPT_surface
```

## Rights

All rights are retained by Alex Roze / Motherlabs unless a separate written
license says otherwise.
