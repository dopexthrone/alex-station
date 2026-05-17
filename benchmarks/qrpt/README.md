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
pnpm benchmark:qrpt:quality
```

Write a refreshed baseline report:

```bash
pnpm benchmark:qrpt -- --write
pnpm benchmark:qrpt:quality -- --write
```

Pass criteria:

- every critical gate must pass
- average semantic compile score must be at least `0.85`
- every individual case must score at least `0.75`

Quality benchmark notes:

- default mode uses a deterministic rubric so it can run without secrets
- set `OPENAI_API_KEY` and `QRPT_OPENAI_EVAL=1` to use OpenAI as the live evaluator
- average quality score must be at least `0.80`
