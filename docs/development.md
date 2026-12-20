# Build Project Hub

Install Git, [Node.js](https://nodejs.org/) 22.12 or later with npm, and [stable Rust](https://rustup.rs/). Follow the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your platform.

| Platform | What you need to build | What you get |
| --- | --- | --- |
| macOS 14+ on Apple Silicon | Xcode Command Line Tools | A macOS app bundle |
| Windows 11 | Microsoft C++ Build Tools with **Desktop development with C++**, plus WebView2 | An NSIS installer |

```sh
git clone https://github.com/sitefinitysteve/project-hub.git
cd project-hub
npm ci
npm run dev
```

To build a release, run the command for your platform from the repository root.

| Platform | Command | Output |
| --- | --- | --- |
| macOS | `./Scripts/build-app.sh --run` | `src-tauri/target/release/bundle/macos/Project Hub.app` |
| Windows | `npm run build -- --bundles nsis` | `src-tauri/target/release/bundle/nsis/` |

On macOS, omit `--run` to build without opening the app. You can copy the bundle to **Applications**. On Windows, run the generated setup executable.

<details>
<summary>Windows 11 on ARM, including Parallels on Apple Silicon</summary>

For a native Windows build, install the [ARM64 C++ tools](https://v2.tauri.app/distribute/windows-installer/#building-for-arm64) and run these commands in Windows.

```powershell
rustup target add aarch64-pc-windows-msvc
npm run build -- --target aarch64-pc-windows-msvc --bundles nsis
```

To cross-compile on a Mac, put [LLVM-MinGW](https://github.com/mstorsjo/llvm-mingw/releases) and NSIS (`makensis`) on your `PATH`. Then run the following commands.

```sh
rustup target add aarch64-pc-windows-gnullvm
./Scripts/build-windows-arm64.sh
```

The [cross-build script](../Scripts/build-windows-arm64.sh) includes the ARM64 WebView2 loader in the installer. Look in `src-tauri/target/aarch64-pc-windows-gnullvm/release/bundle/nsis/`. Install Git and your project tools inside Windows to run them there.

</details>

## Test a change

Use a temporary workspace when testing the UI. Your regular workspace may have commands set to start automatically. Set `PROJECT_HUB_TEST_CONFIG` to a new file path before running the debug app.

On macOS, run the following in the repository root.

```sh
PROJECT_HUB_TEST_CONFIG="$(mktemp -d)/projects.json" npm run dev
```

In PowerShell, set the variable for the current session.

```powershell
$env:PROJECT_HUB_TEST_CONFIG = Join-Path $env:TEMP "project-hub-$(New-Guid).json"
npm run dev
```

| Command | Checks |
| --- | --- |
| `npm run check` | Version consistency, Prettier, rustfmt, and Clippy |
| `npm test` | TypeScript, Vitest, and Rust tests with temporary Git repositories and a real pseudo-terminal |
| `npm run ui:build` | Type checking and production frontend bundling |

For CLI or MCP development, build the companion executable with `cargo build --locked --manifest-path src-tauri/Cargo.toml --bin ph`. Run `src-tauri/target/debug/ph` (or `ph.exe`) with the same `PROJECT_HUB_TEST_CONFIG` environment variable as the debug app. Enable access only for your temporary project in **Settings → AI Agents**. Try `ph projects --json` or connect an MCP client to `ph mcp`.

The [React interface](../src/) uses [xterm.js](https://xtermjs.org/) for terminals and [diff2html](https://github.com/rtfpessoa/diff2html) for diffs. The [Rust backend](../src-tauri/src/) manages processes, file watching, settings, and Git. Tauri uses the system webview.

See [Preparing a release](releases.md) for packaging and publishing.
