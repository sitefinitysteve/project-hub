<p align="center">
  <img src="docs/images/project-hub.png" width="112" height="112" alt="">
</p>

<h1 align="center">Project Hub</h1>

<p align="center">
  <strong>Run your dev servers. Watch your tests. Review your Git changes.</strong><br>
  One desktop window for all your local projects on macOS and Windows.
</p>

<p align="center">
  <a href="https://github.com/sitefinitysteve/project-hub/releases"><strong>Releases &amp; downloads</strong></a> &nbsp; · &nbsp;
  <a href="#quick-start">Quick start</a> &nbsp; · &nbsp;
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

## Quick start

1. **Add a folder.** Drop it into the window or click **Add Project**. Project Hub looks for a favicon or app icon in the folder.
2. **Pick your scripts.** Choose which scripts to import from `package.json` or `composer.json`. Use the **+** beside the project to save any other shell command.
3. **Start a command.** Hover over it in the sidebar and click the play icon, or right-click and choose **Run**. Click inside a terminal to type, paste, or answer a prompt.
4. **Watch two commands side by side.** Right-click a second command in the same project and choose **Open Beside**. Shift-click works too. Start it with **Run** if it's stopped.
5. **Open Changes.** Click **Changes** directly under the project name. Select a file to see its diff while your commands keep running.

Drag the divider to resize terminals, or double-click it to give them equal space. Click a pane to direct keyboard shortcuts to it. Hover over its title to see the shell command. Right-click the command in the sidebar and choose **Close Pane** to hide its terminal while it keeps running. Use **Stop** to end the process.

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

<details>
<summary><strong>Script discovery and command settings</strong></summary>

Choose **… → Import Scripts** to rescan. Project Hub checks the project root, direct subfolders, and packages under `apps/*`, `packages/*`, and `services/*`. It detects npm, Bun, pnpm, or Yarn from the package manager declaration and lockfiles. You can change the runner before importing.

Imported commands call the package manager by script name. Edit the script body in your project and the next run picks it up. Importing a script leaves it stopped.

Stop a command, then right-click it in the sidebar and choose **Edit Command** to change its settings.

| Setting | Behavior |
| --- | --- |
| Auto-start | Starts the command when Project Hub opens. |
| Auto-restart | Restarts after any exit, including success. Repeated quick exits increase the delay up to 30 seconds. **Stop** cancels retries. |
| File watching | Restarts a running command on matching changes. Patterns such as `src/**/*.ts` start in the working directory. Avoid matching build output. |
| Notifications | **Important** reports failures. **All** adds normal exits, file restarts, and terminal alerts. **None** silences them. |

</details>

## Review a diff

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
| Show changes | ⇧ ⌘ G | Ctrl Shift G |
| Refresh changes | ⌘ R | Ctrl R |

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
