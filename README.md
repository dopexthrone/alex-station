# Alex Station

A desktop app I built to work through rough prompts before handing them to an agent. The main tool, QRPT, lays out possible meanings in a tree, ranks the branches, and keeps track of the assumptions and missing details. You can inspect the result and export it as Markdown or JSON.

## Run locally

Use Node.js 22.13 or newer and pnpm 10. The desktop app also needs Rust and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
pnpm install
pnpm tauri dev
```

Run `pnpm dev` to work on the interface in your browser. Use the desktop app for provider calls that need API keys. Those keys go in the operating system's keyring.

## Check a change

```sh
pnpm build
pnpm benchmark:qrpt
pnpm benchmark:qrpt:quality
```

The benchmarks check the structure of the prompt tree and score the compiled handoff. See [the architecture notes](docs/ARCHITECTURE.md) for the split between the React interface, the compiler, and the Tauri commands.

## License

Source-available, all rights reserved. See [LICENSE](LICENSE), [NOTICE](NOTICE), and [PROVENANCE](PROVENANCE.md) for the terms and attribution.
