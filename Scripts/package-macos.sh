#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."

version=$(node Scripts/version.mjs)
./Scripts/build-app.sh
app="src-tauri/target/release/bundle/macos/Project Hub.app"
lipo "$app/Contents/MacOS/project-hub" -verify_arch arm64
test "$(plutil -extract CFBundleShortVersionString raw "$app/Contents/Info.plist")" = "$version"

staging=$(mktemp -d)
trap 'rm -rf "$staging"' EXIT
ditto "$app" "$staging/Project Hub.app"
ln -s /Applications "$staging/Applications"
mkdir -p dist/releases
image="dist/releases/Project-Hub-$version-macOS-arm64.dmg"
hdiutil create -ov -format UDZO -volname "Project Hub" -srcfolder "$staging" "$image"
hdiutil verify "$image"

# Ship the same signed .app inside the updater archive and the disk image.
archive="dist/releases/Project-Hub-$version-macOS-arm64.app.tar.gz"
COPYFILE_DISABLE=1 tar -czf "$archive" -C "$staging" "Project Hub.app"
