<p align="center">
  <img src="docs/images/project-hub.png" width="112" height="112" alt="Project Hub app icon">
</p>

<h1 align="center">Project Hub</h1>

<p align="center">
  <strong>One window for dev servers, workers, file watchers, and logs across multiple repos on macOS and Windows.</strong><br>
  Keep saved commands organized by project, inspect live terminal output side by side, and review Git changes in the same app.
</p>

<p align="center">
  <a href="https://github.com/sitefinitysteve/project-hub/releases"><strong>Releases and downloads</strong></a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#builds-dev-servers-and-watchers">Commands and watchers</a> ·
  <a href="#git-review-staging-and-commits">Git review</a> ·
  <a href="#project-size-and-storage-cleanup">Storage cleanup</a> ·
  <a href="docs/development.md">Build from source</a>
</p>

<p align="center">
  Built by <a href="https://www.sitefinitysteve.com/"><strong>SitefinitySteve</strong></a> ·
  <a href="LICENSE">MIT license</a>
</p>

Working across multiple repos often means hunting through unnamed terminal tabs to find which dev server stopped, which queue worker needs a restart, or where a test watcher is logging. Project Hub saves each repo's commands in a single sidebar, runs them in real terminals, watches files for restarts, and keeps Git diffs and local storage cleanup beside your running processes.

![Project Hub showing the Storefront Vite dev server and Bun test watcher running side by side, with Orders API and other projects in the sidebar](docs/images/terminal.png)

- **Save commands by project.** Import scripts from `package.json`, `composer.json`, VS Code tasks, or T3 Code, or save any shell command. Leave servers running in one repo while you switch to another.
- **Inspect logs side by side.** Open commands in split panes, type into interactive prompts, and close a pane while its process keeps running.
- **Automate startup and restarts.** Wait for an HTTP health check or log line before starting dependent commands, and restart a process automatically when matching source files change.

## Idle memory on macOS

We measured both apps with one small Git repository open and no commands running. The totals include each app’s helper processes.

| App | Desktop runtime | Median physical footprint |
| --- | --- | ---: |
| Project Hub 1.0.3 release build | Tauri and macOS WebKit | 110 MiB |
| VS Code 1.151.1 | Electron | 973 MiB |

We opened one window per app on an M3 Max Mac running macOS 27.2.1. Project Hub used an isolated settings file and showed a clean Changes view. VS Code opened Explorer in Restricted Mode with a fresh profile, user extensions disabled and the built-in chat pane visible. Both used the same repo with one README. After 20 seconds, we took five samples of each app’s total physical footprint, two seconds apart. The table shows the median, rounded to the nearest MiB.

These numbers describe the two apps at idle. They don’t isolate the cost of Electron or WebKit. Larger projects, open diffs, extensions and running terminals can change memory use.

## Install

Download the installer for your machine under **Assets** on the [GitHub Releases page](https://github.com/sitefinitysteve/project-hub/releases). If you want to compile it yourself, see [Build Project Hub](docs/development.md).

| Your machine | Asset ending | Install step |
| --- | --- | --- |
| Apple Silicon Mac (macOS 14 or later) | `macOS-arm64.dmg` | Drag Project Hub into **Applications**. |
| Windows 11 on Intel or AMD | `Windows-x64-setup.exe` | Run the setup installer. |
| Windows 11 on ARM (including Parallels on Apple Silicon) | `Windows-arm64-setup.exe` | Run the setup installer inside Windows. |

Install Git and the runtimes or CLIs your commands invoke on the same operating system as Project Hub. Folders outside Git work too.

<details>
<summary><strong>Automatic and manual updates</strong></summary>

Project Hub checks GitHub for newer releases at launch and every six hours. When an update is ready, a circled up arrow appears at the bottom right of the sidebar. Click it to verify the download, install the update, and restart. If commands are still running, Project Hub asks before stopping them. Starting with updates launched from 1.0.3, Project Hub starts those commands again in fresh terminals, including ones you started manually. Commands you stopped stay stopped for that restart. Normal launches still use **Auto-start**.

To check manually, open **Project Hub → Check for Updates…** on macOS or **Settings → Check for Updates…** on Windows. **About Project Hub** lives in the same menu. If your current copy predates the built-in updater, install the latest release once from the table above.

</details>

## Quick start

1. **Add a project folder.** Drop a folder onto the window or click **Add Project**. Project Hub looks for a favicon or app icon automatically, and you can swap it anytime with **… → Choose Icon…** (or revert with **… → Use Automatic Icon**).
2. **Import scripts or save a command.** When you add a folder, Project Hub scans T3 Code, VS Code tasks, `package.json`, and `composer.json` so you can pick the scripts you want. Every imported command starts stopped. To save any other shell command, choose **… → Add Command…**.
3. **Start, restart, and stop from the sidebar.** Hover a command to click **Run**, **Restart**, or **Stop**, or right-click it for all command actions. Click inside a running terminal to type, paste, or answer interactive prompts.
4. **Watch two commands side by side.** Right-click a second command in the same project and choose **Open Beside**, or Shift-click it. Drag the divider to resize panes, double-click it for equal widths, and click **×** in a pane's header to hide its terminal while the process keeps running.
5. **Switch projects freely.** Jump to another repo's logs or open **Changes** while your servers stay active. Click back later and your scrollback is still right where you left it.

### A realistic setup

Suppose you are running a Laravel backend with a separate frontend in `apps/web` and a local tunnel, while keeping other repos open in the same sidebar. Leave **Working directory** blank to run in the project root.

| Command name | Command | Working directory | Reload behavior |
| --- | --- | --- | --- |
| API server | `php artisan serve` | Project root | Runs until stopped |
| Queue worker | `php artisan queue:work` | Project root | Project Hub **File watching** on `app/**/*.php` |
| Frontend | `bun run dev` | `apps/web` | Native hot reload inside Vite or your framework |
| Production build | `bun run build` | `apps/web` | Run once with **Auto-restart** off |
| Test watcher | `bun test --watch` | `apps/web` | Native watch mode |
| Cloudflare tunnel | `cloudflared tunnel --url http://localhost:8000` | Project root | **Auto-restart** turned on |

Open **Frontend** and **Test watcher** side by side while coding in your editor. When an API request fails, click **API server** in the sidebar to read the stack trace, or click **Changes** under the project to inspect your diff before committing.

> [!TIP]
> Working across three folders named `frontend`? Choose **… → Rename Project…** to give each one a display alias in the sidebar. Filtering matches both the alias and the real folder name. **Remove Project from List…** and **Remove Command from List…** only update local settings and never delete, move, or rename your files.

Within an expanded project, drag **Changes**, **Tests**, or a command to a new position. Each project remembers its own order, even when **Tests** is temporarily hidden. Clear the sidebar filter before dragging. Numbered shortcuts follow the command order in the sidebar.

Use **File → Reorder Projects** (or **… → Reorder Projects** beside any project) to arrange the sidebar. Drag a handle to the highlighted drop line, or focus a handle and press **Option** (macOS) or **Alt** (Windows) with **↑** or **↓**. Each move saves right away. Press **Esc** during a drag to cancel that move, then click **Done** when finished.

To jump straight into your editor or file manager, open the project menu and choose **Open in VS Code** or **Open in Finder** (**Open in Explorer** on Windows). Project Hub finds installed editors, including VS Code Insiders, Cursor, Windsurf, VSCodium, Zed, Sublime Text, and JetBrains IDEs, and uses VS Code by default when you have it. Choose **… → Configure Open In…** to pick another installed **Editor** for that project, or click **Choose…** to select any **Editor** or **File manager** application.

## Builds, dev servers, and watchers

### Hot reload and file watching

**If the command already watches files**, leave **File watching** empty. Vite can hot reload your frontend, and `bun test --watch` can rerun tests without Project Hub restarting either process.

**If a process needs a restart to pick up changes**, give Project Hub a file pattern. For the queue worker above, stop the command, right-click it, choose **Edit Command…**, enter `app/**/*.php` under **File watching**, and click **Add**. Save the command and start it again.

Patterns start from the command's working directory and skip `.git`. When a matching file changes, Project Hub waits briefly for saves to settle and restarts the running process. Keep compiled output folders out of your watch patterns so a build does not trigger another restart loop.

### Monitor test results

Test Monitor is on by default for new and existing projects. Start a saved test command in Project Hub, such as `npm test`, `php artisan test`, `cargo test`, `pytest` or `npx vitest`. Project Hub follows the command’s terminal output and exit status, even when minimized. No log file or Git hook is required. Starting a second test command in the same project switches monitoring to that command. Commands typed directly into an interactive shell are outside the monitor.

Tests launched in another app need to write to a project log that Project Hub can read. Project Hub looks for common test logs such as `tests.log`, `logs/test.log` and `vitest.log`. Project Hub also checks for a literal path to a file named `pre-commit.log` in the `pre-commit` hook under `.husky/`, `.githooks/` or `.git/hooks/`. Project Hub never executes hooks or starts tests during discovery.

Open **… → Test Monitor…** to see the detected log. To pin a specific file, choose **Browse…** or enter a project-relative path and click **Save**. Choose **Use automatic detection** and save to resume log discovery. Test commands are monitored alongside either log. If runs overlap, both can send notifications and a failure stays visible until a new run starts.

- **Tests** appears under **Changes**. Click it to follow live output in the right pane. Color highlights help you spot failures, skipped tests and differences between expected and received values, even in plain-text logs. Switch back to **Changes** or a command at any time. A green command dot means the command is running. Check **Tests** for the test outcome.
- Click **×** to dismiss the current run. The next run appears automatically. Choose **… → Show Tests** to restore a hidden row, or enable **Only show running or failed tests** to hide passes.
- **Auto-detect** recognizes common Pest, PHPUnit, Vitest, Jest, Node, Bun, Cargo and pytest summaries. File-based monitoring needs a recognizable start line to show a running indicator. For other formats, choose **Custom messages** and enter a distinct, case-sensitive phrase for each state.
- Desktop notifications default to **Failures**. Choose **All results** or **Off** in **Test Monitor…**. Existing results load silently. **Stop monitoring** stays off for that project across restarts. Choose **Start monitoring** to resume.

### Startup order, health checks, and auto-restart

Stop a command and choose **Edit Command…** to tune how it starts, recovers, and reports status.

| Setting | What it does |
| --- | --- |
| **Auto-start** | Starts the command automatically when Project Hub opens. |
| **Auto-restart** | Restarts the process after any exit (including exit code 0) unless you stop it manually. Repeated quick exits back off up to 30 seconds, and **Stop** cancels pending retries. |
| **Service & dependencies** | Adds a **Description**, **Service URL**, **Health check path** (such as `/up` or `/health`), **Ready when output contains** text, and **Start these commands first** dependencies in the same project. |
| **Notifications** | **Important** reports failures. **All** adds normal exits, file-change restarts, terminal bells, and OSC 9 alerts. **None** silences notifications. |

A running command counts as ready once every configured check passes. Health checks send an HTTP `GET` to the service URL plus the health path and require a `2xx` response without following redirects. If both a health check and ready text are set, both must pass. When no checks are configured, a running process counts as ready right away.

Dependencies run within the same project, and Project Hub waits up to 60 seconds for each dependency to become ready before starting the command that needs it. Stopping a command leaves its dependencies running.

### Terminals and rendering

Each command runs inside a real pseudo-terminal powered by [xterm.js](https://xtermjs.org/), using login `zsh` on macOS or Windows PowerShell on Windows. Click a pane to focus keyboard shortcuts on it, and hover its header title to see the full shell command.

Each terminal keeps up to 4,000 lines of scrollback in memory. Starting a fresh run replaces the previous terminal output. Click **Clear** in the pane header to empty the scrollback, or to reset a finished command to **Ready to run**. Visible terminals use WebGL by default and fall back to standard rendering when WebGL is unavailable. If you notice blank panes or garbled text, turn off **Settings → Hardware Acceleration**. That setting applies immediately on the current machine without restarting commands or clearing output.

<details>
<summary><strong>Script discovery details (package.json, composer.json, VS Code tasks, and T3 Code)</strong></summary>

Choose **… → Import Scripts…** at any time to rescan a project. Project Hub checks the project root, direct subfolders, and directories under `apps/*`, `packages/*`, and `services/*`. It detects `npm`, `bun`, `pnpm`, or `yarn` from `packageManager` declarations and lockfiles, and you can override the runner in the import dialog before saving.

Imported package scripts invoke the package manager by script name (such as `bun run dev` or `composer test`). When you edit the script body inside `package.json` or `composer.json`, the next run picks up your changes automatically.

**VS Code tasks** appear under their source file. Project Hub checks `.vscode/tasks.json`, `.vscode/.tasks.json`, and `.tasks.json` in each scanned folder. It copies standalone shell, process, and npm tasks using the current platform’s overrides, string arguments, and working directory. It resolves `${workspaceFolder}` to the folder containing `.vscode`. Tasks that need other variables, prerequisites, custom shells, environment overrides, or extension-specific runners are skipped. Automatic triggers are ignored.

The **T3 Code** group reads commands saved in the local T3 Code panel for the same project folder by opening `~/.t3/userdata` (or `T3CODE_HOME/userdata`) in read-only mode. Project Hub copies the command name and script text once, so later edits in T3 Code stay separate. Importing or editing commands never executes them, and all imported commands start stopped regardless of any automatic triggers in T3 Code.

</details>

## Git review, staging, and commits

Click **Changes** directly under a project in the sidebar to inspect diffs, stage files or hunks, commit, and push while your dev servers keep running. The badge beside **Changes** shows the count of distinct changed files, and the green and red counters on the right show added and removed lines when available. Clean repositories show no badge. The header shows the current branch, distinct file count (a file with both staged and unstaged edits counts once), and combined line totals alongside per-file counts in each row.

![Project Hub Changes view for Storefront showing staged and working tree diffs, review progress, per-file change bars, and the unified diff for src/shipping.ts](docs/images/changes.png)

To review one part of a project, select **Changes by folder** above the commit message. Each folder shows how many files changed beneath it, including deleted files. Here, four of the six staged files are in `src/components/checkout`.

![Storefront’s Changes by folder view with four files under checkout, including the deleted ShippingNote.tsx, and the staged OrderSummary.tsx diff open](docs/images/changes-by-folder.png)

Switch back to **List** for a flat list of changes, or choose **Explorer** to browse the full project tree. Explorer dims ignored entries, opens unchanged files as previews, and shows diffs for changed files.

Switch diff layouts in the header between **Unified** (old and new lines stacked in one column), **Split** (old and new versions aligned side by side), and **Full File** (the whole file opened at the first edit with a clickable, draggable overview bar on the right). In **Unified** or **Split**, click the layers button (**Review all changes**) to scroll through all diffs together, and click any filename to return to a single file.

The review bar above the diff shows each staged or working-tree diff as a bar in the change chart. Green extends up for additions and red extends down for deletions. Hover a bar for exact counts or click it to open that diff. Use **Filter files…** to narrow the list by path, or toggle **Largest changes first** in **List** view to sort each group by lines added and removed. Filtering only changes the review view, leaving commit scope untouched.

| Shortcut | Action |
| --- | --- |
| `J` / `K` | Open the next or previous diff in the filtered list. |
| `]` / `[` | Jump to the next or previous edit in a single file (also available via the footer arrows). |
| `V` | Mark the current diff **Reviewed** and open the next unreviewed diff. |

Click the **+** beside a diff line to add a note, or click any inline note to edit it. Open **Review notes** in the review bar and click **Copy review** to copy a summary with paths, line numbers, and Git versions. Notes and **Reviewed** marks stay in memory for the current project and branch until you quit. When a diff changes, its **Reviewed** mark clears while earlier notes remain available in **Review notes**.

When a modified text file has multiple groups of edits in **Unified** or **Split** view, each group gets a **Stage hunk** or **Unstage hunk** button that updates only the Git index. If the diff has changed on disk since you opened it, review the refreshed version before trying again.

**Staged** and **Changes** stay separate. If you stage a file and keep editing it, the file appears in both groups, and you can switch between **Staged** and **Working tree** above the diff when viewing from **Explorer**. **Stage** and **Unstage** operate on whole files without touching working tree edits. **Stage All** includes untracked files across the repository, and **Unstage All** leaves files on disk. Resolve merge conflicts in your usual Git tools.

Type a commit message above the file list (press Enter for multi-line messages), then click **Commit** to save locally or open the arrow beside it for **Commit & Push**. When nothing is staged, Project Hub asks to confirm **Commit All** (or **Commit All & Push**) before including every change in the repository, including untracked files (**Cancel** or **Esc** keeps your draft). When files are staged, only those staged changes go into the commit.

Pushing also sends earlier local commits. If a push fails, the commit stays local and you can retry with **Push** in the header, even on a clean working tree. **Publish Branch** sets up tracking automatically when there is a single remote (with multiple remotes, set a same-name upstream in Git first). Project Hub uses your existing Git identity, hooks, and authentication.

Select any Markdown file in **Changes** to switch between **Diff**, **Raw** (complete Markdown source), and **Preview** (rendered headings, code blocks, and tables). Pick the file under **Staged** to proofread what you are about to commit, or under **Changes** to read the working copy. Deleted Markdown files still show their pre-deletion contents. **Preview** loads up to 16 local images from the repository (up to 512 KiB each) and keeps remote images offline.

Git counts, diffs, and **Explorer** refresh automatically after filesystem changes and when the app regains focus (click the refresh icon if a filesystem event is missed). Git counts and commits always cover the entire repository even when you add a subfolder. An asterisk beside line counts marks a partial total during conflicts or when untracked files exceed the scan limit. Binary files show Git's summary and contribute no line counts, and file previews cap at 512 KiB (use **Diff** for larger files).

### Quick file previews and edits

Choose **… → Explorer** (or press **⇧⌘E** on macOS / **Ctrl+Shift+E** on Windows) to browse a project's files or make a quick edit without leaving your running logs. For longer coding sessions, use **… → Open in VS Code** (or your configured editor).

- **Offline icons and highlighting.** **Explorer** and **Changes** use VS Code's Material Icon Theme, and previews use Shiki's Dark+ syntax highlighting for UTF-8 files up to 512 KiB (falling back to plain text when unrecognized or too large to highlight). Markdown files toggle between **Preview** and **Raw**.
- **On-demand quick edits.** Click **Edit** in the preview pane to open Monaco inline. Press **⌘S** (macOS) or **Ctrl+S** (Windows) to **Save**, then click **Done** to return to the preview. Saving updates the working file and refreshes Git status while keeping staged changes separate. Project Hub warns before discarding unsaved edits and alerts you if the file changed on disk.
- **Live Git markers.** Folders remember their open state as you switch views, and arrow keys navigate the tree. Green marks untracked or added files, amber marks edits, blue marks renames, and red marks conflicts or deletions. Colored dots appear on collapsed parent folders, and hovering a file shows separate staged and working tree details.

## Project size and storage cleanup

Below each project's commands, the **Project Size** row estimates the disk footprint of the folder, including hidden files, dependencies, and build output (skipping symlinks and other mounted filesystems). A **≥** prefix means some files could not be measured. At the bottom of the sidebar, **All Projects** totals every saved project even when filtered or collapsed, counting nested and duplicate roots once.

![Project Storage dialog for Admin dashboard showing Composer vendor and Node.js node_modules folders with sizes, Show in Finder links, and Clear buttons](docs/images/storage.png)

Click any project's **Project Size** row to open **Project Storage**, which breaks down detected local folders including Node.js `node_modules`, Composer `vendor`, Python `.venv` or `venv`, Next.js `.next`, and Cargo/Rust `target` directories (with external Rust target directories listed separately and excluded from the project's size). Click **Show in Finder** (**Show in Explorer** on Windows) beside any entry to reveal that folder on disk.

- **Clear Node.js or Composer dependencies.** Stop running commands and external installs, verify the path and size in **Project Storage**, click **Clear** on the `node_modules` or `vendor` entry, and confirm **Delete Permanently**. Your manifest and lockfile stay untouched so you can reinstall whenever you return to that project.
- **Clean up Rust builds.** Stop active builds (including ones outside Project Hub), review the verified paths, click **Clean Up Rust Builds**, and confirm **Delete Permanently** to remove eligible workspace `target` folders in one step. Cargo rebuilds artifacts the next time you compile.

<details>
<summary><strong>Storage safety checks and background scanning details</strong></summary>

Project Hub verifies every folder before allowing deletion and shows a lock icon whenever a path is read-only.

- **Node.js and Composer rules.** Node.js folders require a local `package.json` plus a lockfile or installation marker. Composer folders require a local `composer.json`, an autoloader, and installed package metadata. Project Hub refuses deletion if it finds Git-tracked files, nested repositories, other saved projects, or unrecognized contents, and it skips linked folders. Python virtual environments and `.next` folders are read-only.
- **Rust discovery.** Project Hub scans for `Cargo.toml` in the project root and up to five levels deep (including Rust components inside mixed repos like Laravel apps) and queries [Cargo workspace metadata](https://doc.rust-lang.org/cargo/commands/cargo-metadata.html) with `--frozen --no-deps` without ever triggering a build. Compiled artifacts and intermediate files appear separately if Cargo reports different locations, and overlapping directories count once. Per-build CLI flags such as `--target-dir` or shell-local environment variables are not visible to discovery. Click the refresh icon after editing Cargo settings.
- **Rust cleanup safety rules.** Only a verified workspace's own `target` folder can be deleted. Custom output folders, separate intermediate directories, shared locations, unverified defaults (when Cargo cannot resolve a manifest), and paths set via environment overrides stay read-only. Project Hub protects `.cargo`, `.rustup`, `CARGO_HOME`, `RUSTUP_HOME`, and `CARGO_INSTALL_ROOT`, re-verifies Cargo paths before deleting, requires a Cargo cache marker and artifact profile locks, and refuses cleanup on busy locks, links, manifests, other saved projects, the running app, or unrecognized top-level contents.
- **No agent cleanup.** Neither the `ph` CLI nor the MCP server exposes any build or dependency deletion action.
- **Background scan cadence.** File events trigger a background measurement after two quiet seconds, capped at once every ten seconds per project (with a fifteen-second cap on batching continuous changes). Idle projects run no periodic scans, and unchanged dependency or build directories reuse cached measurements. Shared hard links across separate projects can make **All Projects** higher than the space freed by deleting a single project. Click the refresh icon inside **Project Storage** to measure right away.

</details>

## Coding agents, MCP, and the `ph` CLI

When a server fails or a test breaks, right-click any command and choose **Copy Context for AI…** to inspect and edit the command details plus up to 100 recent terminal lines before copying. Strip any secrets first. This works even when agent access is turned off, and nothing is sent to an AI service.

To let local coding agents inspect or control running stacks over MCP or the bundled `ph` CLI, open **Settings → AI Agents…**. Every project starts **Off**.

<details>
<summary><strong>MCP setup, <code>ph</code> CLI examples, access levels, and tool reference</strong></summary>

1. Set one project to **Read-only** for your first test (every project starts **Off**).
2. Under **Tell your agent**, click **Copy prompt**, then click **Save** and leave Project Hub open.
3. Paste the prompt into your local coding agent's chat. The prompt includes the local `ph` executable path and asks the agent to connect over stdio MCP and report shared projects, access levels, and running commands. It contains no project list, logs, or credentials.
4. Compare the agent's reply against your sidebar. Projects left **Off** stay hidden. If the client needs a reload to register the MCP server, reload it and paste the same prompt again.

**Read-only** exposes the project path, command status, recent terminal output, and Git change lists. **Control** also lets local clients start, stop, and restart saved commands in that project (which can also start configured dependencies). Agents cannot send arbitrary shell input, edit saved commands, stage Git files, or delete build folders.

> [!IMPORTANT]
> Access levels apply to every local client running under your OS user account. Switching clients in the dialog only changes the setup snippet. Review your saved commands before turning on **Control**. Terminal output can contain secrets or untrusted text, and an agent may send what it reads to its model provider.

To revoke access, set a project back to **Off** and click **Save**. Access preferences stay on this machine and reset when importing a configuration. The CLI and MCP server talk to the desktop app over loopback using a temporary credential stored in the app configuration directory, so keep `agents.json` private.

You can also drive Project Hub from any terminal with the bundled `ph` CLI (open **Settings → AI Agents… → Manual setup → CLI** to copy the executable path, or add its folder to your `PATH`).

```sh
ph projects --json
ph status --project Storefront
ph changes --project Storefront
ph logs --project Storefront --command API --tail 100

# Requires Control access for Storefront
ph start --project Storefront --command API
ph wait --project Storefront --command API --timeout 30
ph restart --project Storefront --command API
ph stop --project Storefront --command API
```

Pass `--json` for compact JSON output and machine-readable errors. `start` and `restart` return current status immediately, so follow with `wait` when you need to wait for readiness checks. Clearing or restarting a terminal changes what an agent sees in `logs`.

If your agent cannot edit its own MCP config, open **Settings → AI Agents… → Manual setup**, pick your client, click **Copy setup**, click **Save**, and keep Project Hub open. Add the entry to your client config while preserving existing servers, then reload or restart the client.

| Client | Configuration file |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | Add the `[mcp_servers.project_hub]` table to `~/.codex/config.toml`. |
| [Claude Code](https://code.claude.com/docs/en/mcp) | Merge `project_hub` into `mcpServers` in your project's `.mcp.json` (keep machine-specific paths out of Git). |
| [Cursor](https://cursor.com/docs/context/mcp) | Merge `project_hub` into `mcpServers` in `~/.cursor/mcp.json`. |

For any other MCP client, configure **stdio** transport with the full path to the bundled `ph` executable (`ph.exe` on Windows) and pass `mcp` as its only argument. After reloading, ask the agent to *"Use Project Hub to list shared projects and show which commands are running."*

The first five tools work with **Read-only** or **Control**, and the last three require **Control**.

| Tool | Arguments | Result |
| --- | --- | --- |
| `list_projects` | None | Shared project names, IDs, paths, and access levels. |
| `get_project_status` | `project` | Saved commands, IDs, descriptions, dependencies, service checks, current state, and exit codes. |
| `get_changes` | `project` | Git branch plus separate staged and working tree file lists, including untracked files. |
| `get_logs` | `command`, optional `tail` | Recent terminal output (defaults to 100 lines, accepts 1–500). |
| `wait_until_ready` | `command`, optional `timeout` | Waits for readiness without starting the command (defaults to 30 seconds, accepts 1–60). |
| `start_command` | `command` | Starts a saved command if inactive. |
| `stop_command` | `command` | Stops the command while leaving its dependencies running. |
| `restart_command` | `command` | Restarts the command, or starts it if stopped. |

Every tool that accepts `command` also accepts `project`, using either names or IDs (for instance `{"project":"Storefront","command":"API","tail":20}`). If two names collide, use the IDs returned by `list_projects` and `get_project_status`.

If an MCP client lists the tools but cannot reach a project, run `ph projects --json` on the same machine to verify that Project Hub is open, the project is shared, and you clicked **Save**. If you moved the app, copy the setup snippet again to update the executable path.

</details>

## Keyboard shortcuts

| Action | macOS | Windows |
| --- | --- | --- |
| Add a project | ⌘ O | Ctrl O |
| Add a command | ⌘ N | Ctrl N |
| Import scripts | ⇧ ⌘ I | Ctrl Shift I |
| Run or stop the active command | ⌘ R | Ctrl R |
| Restart the active command | ⇧ ⌘ R | Ctrl Shift R |
| Switch between the first nine commands | ⌘ 1–9 | Ctrl 1–9 |
| Clear terminal output | ⌘ K | Ctrl K |
| Show Explorer | ⇧ ⌘ E | Ctrl Shift E |
| Show Changes | ⇧ ⌘ G | Ctrl Shift G |
| Save an open file in Explorer | ⌘ S | Ctrl S |
| Commit from the message field | ⌘ Enter | Ctrl Enter |
| Refresh Changes or Explorer | ⌘ R | Ctrl R |

## Back up, safety, and local settings

### Export and import configuration

Choose **File → Export Configuration…** to save a JSON backup containing your projects, aliases, custom icon paths, Open In preferences, saved commands and their settings, sidebar width, diff view, and hardware acceleration setting. The backup excludes project files, icon images, and terminal output.

To restore on the same or another machine, stop running commands and choose **File → Import Configuration…**. Review the project and command counts before confirming. Importing replaces your current list and display preferences (you can also import a raw `projects.json` to replace only projects and commands). Only import files you trust. Imported commands stay stopped during import, and any saved **Auto-start** settings apply the next time Project Hub opens.

### What stays on your machine

- Project Hub stores project paths, display names, and commands in plain text locally, so keep secrets out of saved commands.
- Commands execute with your OS user account's permissions inside login `zsh` (macOS) or Windows PowerShell (Windows). Review scripts before running them or turning on **Auto-start**.
- Renaming or removing projects in the sidebar only edits local settings and leaves your files on disk intact.

<details>
<summary><strong>Settings file locations and macOS Swift migration</strong></summary>

| Platform | Settings file |
| --- | --- |
| macOS | `~/Library/Application Support/com.sitefinitysteve.projecthub/projects.json` |
| Windows | `%APPDATA%\com.sitefinitysteve.projecthub\projects.json` |

On first launch on macOS, if `~/Library/Application Support/Project Hub/projects.json` from the original Swift build is present, Project Hub copies those settings into the new path while leaving the original file untouched. Auto-start settings carry over.

</details>

## Development

Project Hub is built with [Tauri](https://tauri.app/), Rust, React, and TypeScript, using [xterm.js](https://xtermjs.org/) for terminals, [Pierre Diffs](https://diffs.com/docs) for diffs, Monaco for quick edits, and Shiki for file previews.

[Build and test locally](docs/development.md) · [Report a bug](https://github.com/sitefinitysteve/project-hub/issues/new) · [Prepare a release](docs/releases.md)

---

<p align="center">
  Created by <strong>Steve McNiven-Scott</strong> at <a href="https://www.sitefinitysteve.com/"><strong>SitefinitySteve</strong></a><br>
  <a href="https://www.sitefinitysteve.com/">www.sitefinitysteve.com</a> · <a href="LICENSE">MIT License</a>
</p>
