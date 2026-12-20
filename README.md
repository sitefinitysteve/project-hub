<p align="center">
  <img src="docs/images/project-hub.png" width="112" height="112" alt="">
</p>

<h1 align="center">Project Hub</h1>

<p align="center">
  <strong>Run your dev servers. Watch your tests. Review your Git changes.</strong><br>
  One desktop window for all your local projects on macOS and Windows.<br>
  Built with <strong>Tauri &amp; Rust</strong> (not Electron) — ~13 MB app, native system webview, no bundled Chromium.
</p>

<p align="center">
  <a href="https://github.com/sitefinitysteve/project-hub/releases"><strong>Releases &amp; downloads</strong></a> &nbsp; · &nbsp;
  <a href="#quick-start">Quick start</a> &nbsp; · &nbsp;
  <a href="#work-with-coding-agents">MCP &amp; CLI</a> &nbsp; · &nbsp;
  <a href="#review-a-diff">Git views</a> &nbsp; · &nbsp;
  <a href="docs/development.md">Build from source</a>
</p>

<p align="center">
  Built by <a href="https://www.sitefinitysteve.com/"><strong>SitefinitySteve</strong></a> &nbsp; · &nbsp;
  <a href="LICENSE">MIT license</a>
</p>

![Project Hub showing a running dev server and Bun test watcher side by side, with Changes first in each project](docs/images/terminal.png)

Keep your API, queue worker, and frontend running while you check a failing test or stage a fix. Each command gets its own interactive terminal. Click back to it and your output is still there.

## Install

Choose the installer for your machine under **Assets** on the [GitHub Releases page](https://github.com/sitefinitysteve/project-hub/releases). If there are no releases yet, [build from source](docs/development.md).

| Your machine | Choose the file ending in | Install |
| --- | --- | --- |
| Apple Silicon Mac running macOS 14 or later | `macOS-arm64.dmg` | Drag Project Hub into Applications. |
| Windows 11 on Intel or AMD | `Windows-x64-setup.exe` | Run the installer. |
| Windows 11 on ARM, including Parallels on Apple Silicon | `Windows-arm64-setup.exe` | Run the installer inside Windows. |

Install Git and the tools your commands use on the same operating system as Project Hub. You can run commands in folders outside Git too.

### Update Project Hub

Project Hub checks GitHub at launch and every six hours. When a newer release is available, an up arrow in a circle appears at the bottom right of the sidebar. Click it to download, install and restart. If commands are running, Project Hub asks before stopping them. It verifies the download first.

To check manually, choose **Project Hub → Check for Updates** on macOS or **Settings → Check for Updates** on Windows. The same menu has **About Project Hub**. If your copy predates the updater, install the latest release once using the table above.

## Quick start

1. **Add a folder.** Drop it into the window or click **Add Project**. Project Hub looks for a favicon or app icon in the folder.
2. **Pick your scripts.** Choose which commands to import from T3 Code, `package.json`, or `composer.json`. Choose **… → Add Command** beside the project to save any other shell command.
3. **Start a command.** Hover over it in the sidebar and click the play icon, or right-click and choose **Run**. Click inside a terminal to type, paste, or answer a prompt.
4. **Watch two commands side by side.** Right-click a second command in the same project and choose **Open Beside**. Shift-click works too. Start it with **Run** if it's stopped.
5. **Open Changes.** Click **Changes** directly under the project name. Select a file to see its diff while your commands keep running.

Choose **File → Reorder Projects** or **… → Reorder Projects** beside any project. Drag a handle to the highlighted line, or focus it and press **Option** (macOS) or **Alt** (Windows) with **↑** or **↓**. Each move saves immediately. Press **Esc** during a drag to cancel that move. Click **Done** to return to your previous sidebar view.

Drag the divider to resize terminals, or double-click it to give them equal space. Click a pane to direct keyboard shortcuts to it. Hover over its title to see the shell command. Right-click the command in the sidebar and choose **Close Pane** to hide its terminal while it keeps running. Use **Stop** to end the process.

Visible terminals use WebGL by default and fall back to standard rendering if WebGL is unavailable. If you see blank panes or distorted text, turn off **Settings → Hardware Acceleration**. The change takes effect on this device without restarting commands or clearing output.

For example, here’s how you might set up a Laravel project with a separate frontend. Leave **Working directory** blank to run a command in the project root.

| Command name | What runs | Working directory |
| --- | --- | --- |
| API server | `php artisan serve` | Project root |
| Queue worker | `php artisan queue:work` | Project root |
| Frontend | `bun run dev` | `apps/web` |
| Test watcher | `bun test --watch` | `apps/web` |
| Cloudflare tunnel | `cloudflared tunnel --url http://localhost:8000` | Project root |

> [!TIP]
> Have three folders named `frontend`? Choose **… → Rename Project** to give each one a display name. Search works with either name. **Remove from List** leaves your folders, files, and scripts untouched.

Choose **… → Open in VS Code** or **Open in Finder** (**Explorer** on Windows) to open the project folder. Use **… → Configure Open In** to choose a different editor or file manager for just that project. For example, choose Bloom as the file manager and click **Save**. **Reset** restores the default for either app.

<details>
<summary><strong>Script discovery and command settings</strong></summary>

Choose **… → Import Scripts** to rescan. Project Hub checks the project root, direct subfolders, and packages under `apps/*`, `packages/*`, and `services/*`. It detects npm, Bun, pnpm, or Yarn from the package manager declaration and lockfiles. You can change the runner before importing.

Package scripts call the package manager by script name. Edit the script body in your project and the next run picks it up.

The **T3 Code** group shows commands from the local T3 Code panel for the same project folder. Project Hub reads the local database under `~/.t3/userdata` (or `T3CODE_HOME/userdata`) in read-only mode. It copies the name and command text into Project Hub once. Later edits in T3 Code stay separate. All imported commands start out stopped, regardless of any automatic triggers in T3 Code.

Stop a command, then right-click it in the sidebar and choose **Edit Command** to change its settings.

| Setting | Behavior |
| --- | --- |
| Auto-start | Starts the command when Project Hub opens. |
| Auto-restart | Restarts after any exit, including success. Repeated quick exits increase the delay up to 30 seconds. **Stop** cancels retries. |
| File watching | Restarts a running command on matching changes. Patterns such as `src/**/*.ts` start in the working directory. Avoid matching build output. |
| Notifications | **Important** reports failures. **All** adds normal exits, file restarts, and terminal alerts. **None** silences them. |

</details>

## Reclaim Rust build space

The **Rust Builds** row below a project’s commands shows the size of build folders inside that project. If all output lives elsewhere, the row says **External**. Click the row to see compiled artifacts first under **This project**, followed by **Other locations**. The estimated total at the bottom includes both groups. Use **Show in Finder** or **Show in Explorer** to open a folder.

Project Hub looks for `Cargo.toml` in the root and up to five levels below it, including Rust components inside Laravel projects. It asks [Cargo for workspace metadata](https://doc.rust-lang.org/cargo/commands/cargo-metadata.html) with `--frozen --no-deps`. Discovery never builds the project. Compiled artifacts and intermediate files appear separately if Cargo reports different locations. Overlapping directories count once.

Choose **Refresh** after editing Cargo settings. Discovery uses the environment available to Project Hub and the configuration Cargo sees from the workspace directory. Overrides passed only to an individual build, such as `--target-dir` or shell-local variables, aren't visible. If Cargo can't resolve a manifest, the app labels the adjacent `target` path as an unverified default and disables cleanup there.

File events trigger a background measurement after two quiet seconds. Automatic scans run at most once every ten seconds per project, with a fifteen-second limit on batching continuous changes. Idle projects require no periodic size scans. Use **Refresh** to measure immediately.

**Only a verified workspace’s own `target` folder can be deleted.** Custom output folders, separate intermediate directories, shared locations, and paths set by environment overrides are read-only. Project Hub protects `.cargo`, `.rustup`, and the locations it sees in `CARGO_HOME`, `RUSTUP_HOME`, and `CARGO_INSTALL_ROOT`. The CLI and MCP server have no build cleanup action.

Stop builds first, including those running outside Project Hub. Choose **Delete Output…** and check the path before confirming **Delete Build Output**. This permanently removes the entire selected folder, including binaries and installers. Cargo will rebuild artifacts as needed.

Project Hub checks Cargo’s paths again before deleting. It requires a Cargo cache marker and artifact profile locks. It refuses cleanup if it finds busy locks, links, Rust installation files, project manifests, another saved project, the running app, or unrecognized top-level contents. A lock icon explains why a folder is read-only.

## Work with coding agents

Right-click a command and choose **Copy Context for AI** to review and edit its details and up to 100 recent lines before copying. Remove secrets first. This works with agent access turned off.

### Connect an MCP client

1. Open **Settings → AI Agents**. Set one project to **Read-only** for your first connection.
2. Under **Tell your agent**, click **Copy prompt**, then **Save**. Keep Project Hub open.
3. Paste the prompt into a local coding agent’s chat. It asks the agent to connect through MCP and report the shared projects, their access levels and running commands. The prompt includes the local executable path. It contains no project list, logs or credentials.
4. Check the result against the sidebar. Projects set to **Off** should be absent. If the agent asks you to reload the client, do so and paste the same prompt again.

### Set up a client manually

If your agent can’t configure MCP, choose **Manual setup** under **Settings → AI Agents**.

1. Select your client and click **Copy setup**, then **Save**. Keep Project Hub open.
2. Add the copied entry to the file below, preserving any other servers. Reload the client’s MCP configuration or restart the client.
3. Ask the agent to **“Use Project Hub to list shared projects and show which commands are running.”** You should see the project you shared.

| Client | Where to put the copied setup |
| --- | --- |
| [Codex](https://developers.openai.com/codex/mcp/) | Add the `[mcp_servers.project_hub]` table to `~/.codex/config.toml`. |
| [Claude Code](https://code.claude.com/docs/en/mcp) | Merge the `project_hub` entry into `mcpServers` in the project’s `.mcp.json`. Keep machine-specific paths out of Git. |
| [Cursor](https://cursor.com/docs/context/mcp) | Merge the `project_hub` entry into `mcpServers` in `~/.cursor/mcp.json`. |

For other Model Context Protocol (MCP) clients, use **stdio** transport. Set the command to the full path of the bundled `ph` executable (`ph.exe` on Windows) and pass `mcp` as its only argument. The **Manual setup → CLI** tab shows the executable path for your installation. The client launches the server locally.

### Choose what to share

Each project starts **Off**. **Read-only** shares the project path, command status, recent terminal output and Git change lists. **Control** also lets clients start, stop and restart any saved command in that project. Starting a command can start its dependencies. The tools cannot submit arbitrary shell text, edit commands, stage files or delete build output.

> [!IMPORTANT]
> Access applies to all local clients running under your account. Selecting a client only changes the setup instructions. Review saved scripts before enabling **Control**. Terminal output can contain secrets and untrusted text. An agent may send the data it reads to its provider.

To revoke access, choose **Off** and click **Save**. Access preferences stay on this device and reset when importing a configuration. The CLI and MCP server connect to the desktop app over loopback using a temporary credential in the app configuration directory. Keep `agents.json` private.

### MCP tools

The first five tools work with **Read-only** or **Control**. The last three require **Control**.

| Tool | Arguments | Result |
| --- | --- | --- |
| `list_projects` | None | Shared project names, IDs, paths and access levels. |
| `get_project_status` | `project` | Saved commands, IDs, descriptions, dependencies, service checks, current state and exit codes. |
| `get_changes` | `project` | Git branch and separate staged and working tree file lists, including untracked files. |
| `get_logs` | `command`, optional `tail` | Recent terminal output. Defaults to 100 lines and accepts 1–500. |
| `wait_until_ready` | `command`, optional `timeout` | Waits for readiness without starting the command. Defaults to 30 seconds and accepts 1–60. |
| `start_command` | `command` | Starts a saved command if inactive. |
| `stop_command` | `command` | Stops the command and leaves its dependencies running. |
| `restart_command` | `command` | Restarts the command or starts it if stopped. |

Every tool that takes `command` also accepts `project`. Use names or IDs. For example, call `get_logs` with `{"project":"Storefront","command":"API","tail":20}`. If names collide, use the IDs from `list_projects` and `get_project_status`.

### Use the CLI

In **Settings → AI Agents → Manual setup**, choose **CLI** and run the copied command in Terminal or PowerShell to verify access. If you add the executable’s directory to your PATH, you can use `ph` directly. Replace `Storefront` and `API` with your saved names.

```sh
ph projects --json
ph status --project Storefront
ph changes --project Storefront
ph logs --project Storefront --command API --tail 100

# These examples assume Control access.
ph start --project Storefront --command API
ph wait --project Storefront --command API --timeout 30
ph restart --project Storefront --command API
ph stop --project Storefront --command API
```

Add `--json` for compact JSON and machine-readable operation errors. Start and restart return the current status immediately. Use `wait` to check readiness. Clearing or restarting a terminal affects what the agent can read.

If the client lists tools but cannot reach a project, run `ph projects --json` on the same machine. Check that Project Hub is open, the project is shared and you clicked **Save**. If you moved the app, copy the setup again to update the executable path.

### Configure service readiness

In **Edit Command → Service & dependencies**, add a description, service URL, health check path such as `/up`, or exact text to match in the terminal. A running command is ready once all configured checks pass. A health check sends an HTTP GET to the service origin at the specified path and requires a 2xx response. Redirects aren't followed. Without checks, a running process counts as ready.

Select other commands in the same project to start first. Project Hub waits up to 60 seconds for each dependency. Stopping a command leaves its dependencies running. Importing or editing a command never starts it.

## Browse and edit project files

Choose **… → Explorer** from the project menu to browse its files while commands keep running. Click folders to expand or collapse them, or use the arrow keys. The tree remembers open folders when you switch views. Select a file to see a read-only preview of its current contents (UTF-8 text up to 512 KiB).

Click **Edit** to load Monaco in the preview pane. Save with **⌘ S** on macOS or **Ctrl S** on Windows, then click **Done** to return to the preview. Saving updates the working file and refreshes Git status. Staged changes stay separate. Project Hub asks before discarding unsaved edits. If the file changes on disk, copy any edits you want to keep before closing the editor and reopening the latest version.

**Explorer** and **Changes** use VS Code’s Material Icon Theme to distinguish files by name and extension. Explorer previews use Shiki’s Dark+ syntax highlighting. Unrecognized text files and files with too many tokens to highlight open as plain text. Both the icons and highlighting work offline.

The tree and preview update as files change on disk. In Git projects, green marks untracked or added files, amber marks edits, blue marks renames, and red marks conflicts or deletions. A colored dot on a folder shows changes inside it, even when collapsed. Hover a file for separate staged and working tree details. Use **Changes** for deleted files, diffs and staging.

## Review a diff

The sidebar’s **Changes** row shows green additions and red deletions for each expanded project. If files changed but there are no line counts to show, you’ll see the number of changed files instead. Clean projects show just **Changes**.

The **Changes** header shows the current branch, the number of distinct files, and the sum of staged and unstaged line additions and deletions. A file with both kinds of edits counts once. Each row shows its own line counts. Binary files contribute no lines. An asterisk marks a partial total when counts are unavailable, for example during a conflict or when untracked files exceed the scan limit.

Choose **List** or **Tree** above the changed files. **Tree** groups just the changed paths by folder, including deleted files. Each folder shows how many files changed inside it and a colored status dot. Switching views keeps your diff open, and Project Hub remembers the layout.

**Staged** shows what will go into your next commit. **Changes** shows edits you haven’t staged yet and untracked files. If you stage a file and edit it again, it appears in both lists. Click either entry to see exactly what belongs to that version.

![Unified diff showing staged changes to shipping rates, old and new line numbers, and highlighted edits](docs/images/changes.png)

<table>
  <tr>
    <td width="50%"><strong>Split</strong><br>Compare the old and new code side by side.</td>
    <td width="50%"><strong>Full File</strong><br>Click or drag the overview on the right to jump to edits.</td>
  </tr>
  <tr>
    <td><a href="docs/images/split.png"><img src="docs/images/split.png" alt="Split diff with aligned old and new versions"></a></td>
    <td><a href="docs/images/full.png"><img src="docs/images/full.png" alt="Full file with a right-hand overview showing additions and deletions"></a></td>
  </tr>
</table>

**Stage** and **Unstage** update the Git index for a whole file and preserve your working tree edits. Use your usual Git tools to commit or resolve conflicts.

The active view refreshes every three seconds. It covers the entire repository, even if you opened a subfolder. Previews are limited to 512 KiB. For larger files, use **Diff** to see changed sections. Binary files show Git’s summary.

### Review Markdown

Select a Markdown file and switch between **Diff**, **Raw**, and **Preview**. Choose the file under **Staged** to read exactly what you’re committing, or under **Changes** to read the working copy. For a deleted file, you can still read the version before deletion.

<table>
  <tr>
    <td width="50%"><strong>Raw</strong><br>Read the complete Markdown source.</td>
    <td width="50%"><strong>Preview</strong><br>Check the rendered headings, code, and tables.</td>
  </tr>
  <tr>
    <td><a href="docs/images/raw.png"><img src="docs/images/raw.png" alt="Raw Markdown source for the Storefront README"></a></td>
    <td><a href="docs/images/markdown.png"><img src="docs/images/markdown.png" alt="Rendered Storefront README with setup commands and a shipping rates table"></a></td>
  </tr>
</table>

Preview loads up to 16 local images from the repository, each up to 512 KiB. Remote images stay offline.

## Keyboard shortcuts

| Action | macOS | Windows |
| --- | --- | --- |
| Add a project | ⌘ O | Ctrl O |
| Add a command | ⌘ N | Ctrl N |
| Import scripts | ⇧ ⌘ I | Ctrl Shift I |
| Run or stop a command | ⌘ R | Ctrl R |
| Restart a command | ⇧ ⌘ R | Ctrl Shift R |
| Switch between the first nine commands | ⌘ 1–9 | Ctrl 1–9 |
| Clear scrollback | ⌘ K | Ctrl K |
| Show Explorer | ⇧ ⌘ E | Ctrl Shift E |
| Show changes | ⇧ ⌘ G | Ctrl Shift G |
| Save in Explorer | ⌘ S | Ctrl S |
| Refresh Changes or Explorer | ⌘ R | Ctrl R |

## Back up and restore settings

Choose **File → Export Configuration…** to save a JSON file with all projects, aliases, icon paths, Open In preferences, commands and their settings, sidebar width, diff view, and hardware acceleration preference. The backup contains paths and plain-text commands. Project files, icon images, and terminal output stay on your machine.

To restore, stop any running commands and choose **File → Import Configuration…**. Review the counts before confirming. Import replaces the current list and preferences. You can also choose an existing `projects.json` to replace just the projects and commands. Only import files you trust. Commands stay stopped during import, and auto-start applies the next time you open Project Hub.

## What stays on your machine

Project Hub saves project paths, display names, and commands in plain text. Keep secrets out of saved commands. Each terminal holds up to 4,000 lines of scrollback in memory. Starting a new run replaces the previous terminal.

Commands run with your account’s permissions in login zsh on macOS or Windows PowerShell on Windows. Review scripts before running them or turning on auto-start.

<details>
<summary><strong>Settings locations and migration</strong></summary>

| Platform | Settings file |
| --- | --- |
| macOS | `~/Library/Application Support/com.sitefinitysteve.projecthub/projects.json` |
| Windows | `%APPDATA%\com.sitefinitysteve.projecthub\projects.json` |

On first launch, the Mac app copies settings from the original Swift build if it finds `~/Library/Application Support/Project Hub/projects.json`. The original stays intact. Auto-start settings carry over.

</details>

## Development

Project Hub uses [Tauri](https://tauri.app/), Rust, Vue, and TypeScript. [xterm.js](https://xtermjs.org/) powers the terminals and [diff2html](https://github.com/rtfpessoa/diff2html) renders Git diffs.

[Build and test locally](docs/development.md) · [Report a bug](https://github.com/sitefinitysteve/project-hub/issues/new) · [Prepare a release](docs/releases.md)

---

<p align="center">
  Created by <strong>Steve McNiven-Scott</strong> at <a href="https://www.sitefinitysteve.com/"><strong>SitefinitySteve</strong></a><br>
  <a href="https://www.sitefinitysteve.com/">www.sitefinitysteve.com</a> &nbsp; · &nbsp; <a href="LICENSE">MIT License</a>
</p>
