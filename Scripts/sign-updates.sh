#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
: "${TAURI_SIGNING_PRIVATE_KEY:?Set the TAURI_SIGNING_PRIVATE_KEY Actions secret}"
version=$(node Scripts/version.mjs)
dir=${1:?Provide the release directory}
base="https://github.com/$GITHUB_REPOSITORY/releases/download/v$version"
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
jq -er '.plugins.updater.pubkey' src-tauri/tauri.conf.json | base64 -d > "$tmp/key.pub"

sign() {
  local target=$1 file="Project-Hub-$version-$2"
  test -s "$dir/$file"
  node_modules/.bin/tauri signer sign --app-version "$version" "$dir/$file" >/dev/null
  base64 -d < "$dir/$file.sig" > "$tmp/signature"
  minisign -Vm "$dir/$file" -p "$tmp/key.pub" -x "$tmp/signature"
  jq -n --arg target "$target" --arg url "$base/$file" --arg signature "$(cat "$dir/$file.sig")" \
    '{($target): {url: $url, signature: $signature}}' > "$tmp/$target.json"
}

sign darwin-aarch64 macOS-arm64.app.tar.gz
sign windows-x86_64 Windows-x64-setup.exe
sign windows-aarch64 Windows-arm64-setup.exe
jq -s --arg version "$version" '{version: $version, platforms: add}' "$tmp"/*.json > "$dir/latest.json"
