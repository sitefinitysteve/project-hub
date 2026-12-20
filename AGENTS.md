# Project Hub

- Keep one Tauri app for macOS and Windows. React and TypeScript live in `src/`. Rust owns PTYs, Git, file watching, and settings in `src-tauri/src/`.
- **Never delete, move, or rename project files when changing the sidebar.** Aliases and removals only update local settings. Preserve existing settings on upgrade.
- Import scripts as stopped commands. Never execute a script during discovery, import, or editing.
- Pass Git paths as literal arguments. Keep staged and working tree changes separate.
- Use temporary folders and repositories for tests. For isolated debug runs, set `PROJECT_HUB_TEST_CONFIG` to a temporary JSON path. The regular app can auto-start saved commands.
- Install with `npm ci`. Run `npm run check` and `npm test` before committing. Keep both lockfiles tracked.
- Use `npm version patch --no-git-tag-version` for a requested patch release. Only publish with explicit approval. See [Releases](docs/releases.md).
