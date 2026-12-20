#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -d node_modules ]] || npm ci
npm run build -- --bundles app
app="$PWD/src-tauri/target/release/bundle/macos/Project Hub.app"
if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then codesign --force --sign - "$app"; fi
codesign --verify --strict "$app"
if [[ "${1:-}" == "--run" ]]; then
    swift Scripts/Relaunch.swift "$app"
    open "$app"
fi
