# Project Hub

A native Apple Silicon macOS workspace for running local development commands and reviewing Git changes. SwiftUI hosts SwiftTerm terminals over pseudo-terminals. Git operations use `/usr/bin/git` with literal paths.

## Run

Open **dist/Project Hub.app**. To build from source on an Apple Silicon Mac with Xcode and Swift 6.2 or newer, run the following from the project directory.

```sh
./Scripts/build-app.sh
open "dist/Project Hub.app"
```

The script resolves pinned Swift packages and creates a locally signed application for macOS 14 or later. It does not install any services. Run `swift test` to exercise the Git, project and terminal integration tests.

## Use

1. Drag project folders into the window or press **⌘O**. Folders without a Git repository work for commands too.
2. Click **+** beside a project or press **⌘N**. Give the command a name, enter a shell command such as `php artisan dev`, `bun dev` or `scripts/share.sh`, and choose a working directory if needed. Relative paths resolve from the project folder.
3. Press **⌘R** to run or stop, **⇧⌘R** to restart, and **⌘1–9** to switch terminals. Click inside the terminal to type, paste or send Ctrl-C. Right-click a stopped command to edit or remove it.
4. Select **Changes** or press **⇧⌘G** for a repository-wide view. Staged diffs compare HEAD to the index. Unstaged diffs compare the index to the working tree. A partially staged file appears in both sections. Hover over a row for stage or unstage, or use the button above the diff. **⌘R** refreshes immediately. The active Changes pane also refreshes every three seconds.

## Command options

- **Auto-start** starts the command when the app reopens saved projects. Saving a new command never executes it.
- **Auto-restart** retries after a process exits, including a successful exit. Rapid exits increase the delay up to 30 seconds. Stop cancels pending retries.
- **Notifications** appear in the app and request Dock attention in the background. Important includes failures. All includes terminal alerts, normal exits and watch restarts.
- **File watching** restarts running commands when paths match a pattern relative to the working directory. For example, `src/**/*.ts` includes direct and nested TypeScript files. Avoid patterns matching the command's own logs or build outputs.

## Local data and limits

Saved projects and command strings live in plain text in `~/Library/Application Support/Project Hub/projects.json`. Keep secrets out of saved commands. No command definitions are imported from repositories. Commands run with your account's privileges using interactive login zsh. Input stays local. There is no MCP server.

Each started command has a 4,000-line scrollback buffer in memory. Starting a new run replaces its previous terminal. Stop signals the terminal process group, escalating from interrupt to terminate to kill. Processes that explicitly daemonize or start an independent session can outlive the terminal.

Diff previews are unified, capped at 512 KiB per file, and show Git's summary for binary changes. Stage and unstage operate on whole files. Resolve conflicts in your editor. Git needs the Apple command line tools or Xcode.

## Icons

Project Hub looks for local favicons, Apple asset catalogs, NativeScript app resources, Android launcher images and common app icon paths. Use the project menu to choose an image or restore automatic detection.

Run `Scripts/icon-options.sh` to export the ten app designs as PNGs into `dist/Icons`. Set `ICON_VARIANT` from 1 to 10 when building to choose a Dock icon, for example `ICON_VARIANT=6 Scripts/build-app.sh`.
