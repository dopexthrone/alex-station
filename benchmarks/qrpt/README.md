# QRPT Benchmarks

These benchmarks measure whether QRPT is structurally compiling semantics.

They do not judge model creativity or truthfulness. They check that a vague intent becomes an inspectable semantic artifact package:

- prompt tree with branch/depth coverage
- selected final path
- context graph with reasons and evidence labels
- assumptions and unresolved questions
- final agent handoff prompt
- validation checklist and stop conditions
- fresh evidence handling when web context is provided
- privacy and risk boundaries for sensitive prompts

Run:

```bash
pnpm benchmark:qrpt
```

Write a refreshed baseline report:

```bash
pnpm benchmark:qrpt -- --write
```

Pass criteria:

- every critical gate must pass
- average semantic compile score must be at least `0.85`
- every individual case must score at least `0.75`
