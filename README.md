<p align="center">
  <img src="docs/images/project-hub.png" alt="" width="108">
</p>

<h1 align="center">Project Hub</h1>

<p align="center">
  Run local development commands and review Git changes in one desktop window.<br>
  Built with Tauri, Rust, Vue, and TypeScript for macOS and Windows 11.
</p>

<p align="center">
  <a href="#build-and-run">Build and run</a> ·
  <a href="#add-a-project">Add a project</a> ·
  <a href="#review-git-changes">Git views</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a>
</p>

![Project Hub running a Bun test watcher alongside a development server, with three projects in the sidebar](docs/images/terminal.png)

Keep a dev server, a queue worker, and a test watcher running while you review a diff. Each command has its own interactive terminal. Switch projects, answer a prompt, or check the last test run without restarting anything.

## Build and run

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

The [cross-build script](Scripts/build-windows-arm64.sh) includes the ARM64 WebView2 loader in the installer. Look in `src-tauri/target/aarch64-pc-windows-gnullvm/release/bundle/nsis/`. Install Git and your project tools inside Windows to run them there.

</details>

## Add a project

1. Drag a folder into the window or click **Add Project**. Commands work in any folder, including folders outside Git.
2. If Project Hub finds scripts, select the ones you want and click **Import**. You can reopen **Import Scripts** from the project's **…** menu.
3. For any other command, click **+** beside the project. Enter a name, a command, and an optional working directory.
4. Select a command and click **Run**. Click inside the terminal to type or paste. Stop the command before editing it.

For example, a project with a Laravel backend and a separate frontend could use these commands.

| Name | Command | Working directory |
| --- | --- | --- |
| API server | `php artisan serve` | Project root |
| Queue worker | `php artisan queue:work` | Project root |
| Frontend | `bun run dev` | `apps/web` |
| Test watcher | `bun test --watch` | `apps/web` |
| Local tunnel | `cloudflared tunnel --url http://localhost:8000` | Project root |

Leave the directory blank to use the project root. Relative paths start there. Project Hub runs commands in an interactive login zsh on macOS and Windows PowerShell on Windows.

**Importing scripts** reads the `scripts` section of `package.json` and `composer.json`. Project Hub checks the project root, direct subfolders, and packages under `apps/*`, `packages/*`, and `services/*`. It suggests npm, Bun, pnpm, or Yarn based on the package manager declaration and lockfiles. You can change the runner before importing. Each saved command calls the package manager, so edits to a script body take effect on the next run.

**Rename Project** sets a local display name. You can still search for the original folder name. Choose **Use Folder Name** to reset it. Project Hub looks for local favicons and app icons. Use **Choose Icon** to override the result.

> [!IMPORTANT]
> **Remove from List** only removes entries and saved commands from Project Hub. It leaves the project folder, source files, and package scripts in place. Stop affected commands first.

### Command options

| Setting | Behavior |
| --- | --- |
| Auto-start | Runs the command when Project Hub opens. Saving or importing a command leaves it stopped. |
| Auto-restart | Restarts after any exit, including success. Repeated short runs increase the delay up to 30 seconds. **Stop** cancels retries. |
| File watching | Restarts a running command when a matching file changes. Use patterns such as `src/**/*.ts` relative to the working directory. Exclude generated output to avoid restart loops. |
| Notifications | **Important** reports failures. **All** also reports normal exits, file restarts, and terminal alerts. **None** silences them. |

## Review Git changes

Select **Changes** under a project, then click a file. The list covers the entire repository, even when you opened a subfolder.

![Unified Git diff with old and new line numbers, highlighted edits, and separate Staged and Changes lists](docs/images/changes.png)

**Staged** shows what would go into the next commit. **Changes** shows edits since the last staging operation and untracked files. A partially staged file appears in both lists with a different diff in each.

| View | When to use it |
| --- | --- |
| Unified | Read additions and deletions together with surrounding lines. |
| [Split](docs/images/split.png) | Compare the old and new versions side by side. |
| [Full File](docs/images/full.png) | Read unchanged context too. Click or drag the overview on the right to jump between edits. |

Use **Stage** or **Unstage** to update the Git index for the entire file. These actions preserve working tree edits. Resolve conflicts and commit with your usual Git tools. The active view refreshes every three seconds.

Diff previews have a 512 KiB limit. If the full file exceeds that limit, Project Hub requests just the changed sections. Binary files show Git's summary.

## Keyboard shortcuts

| Action | macOS | Windows |
| --- | --- | --- |
| Add a project | ⌘ O | Ctrl O |
| Add a command | ⌘ N | Ctrl N |
| Import scripts | ⇧ ⌘ I | Ctrl Shift I |
| Run or stop the selected command | ⌘ R | Ctrl R |
| Restart the selected command | ⇧ ⌘ R | Ctrl Shift R |
| Switch to one of the first nine commands | ⌘ 1–9 | Ctrl 1–9 |
| Clear terminal scrollback | ⌘ K | Ctrl K |
| Show changes | ⇧ ⌘ G | Ctrl Shift G |
| Refresh the Changes view | ⌘ R | Ctrl R |

## Local data

Project Hub stores project paths, aliases, and command definitions in plain text on your machine.

- macOS uses `~/Library/Application Support/com.sitefinitysteve.projecthub/projects.json`.
- Windows uses `%APPDATA%\com.sitefinitysteve.projecthub\projects.json`.

On first launch, the Mac app copies settings from the earlier Swift build if it finds `~/Library/Application Support/Project Hub/projects.json`. The original stays intact. Saved auto-start settings carry over.

Commands run with your user account's permissions and can modify files. Review scripts before running them or enabling auto-start. Keep secrets out of saved commands.

Each terminal keeps up to 4,000 lines of scrollback in memory. Starting a new run replaces the previous terminal.

## Development

The [Vue interface](src/) uses [xterm.js](https://xtermjs.org/) for terminals and [diff2html](https://github.com/rtfpessoa/diff2html) for Git diffs. The [Rust backend](src-tauri/src/) manages pseudo-terminals, file watching, local settings, and Git. Tauri uses the operating system's webview.

Run `npm test` for type checks, frontend tests, and Rust integration tests. Run `npm run check` for Prettier, rustfmt, and Clippy. The tests use temporary folders and local Git repositories.

## Author

**Steve McNiven-Scott** · [SitefinitySteve](https://www.sitefinitysteve.com) · [GitHub repository](https://github.com/sitefinitysteve/project-hub)
