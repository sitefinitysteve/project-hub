#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
swift build -c release
bin=$(swift build -c release --show-bin-path)
app="$PWD/dist/Project Hub.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources" .build/ProjectHub.iconset
# Publish a fresh executable so an open copy can finish using the old one.
cp "$bin/ProjectHub" "$contents/MacOS/.ProjectHub.next"
mv -f "$contents/MacOS/.ProjectHub.next" "$contents/MacOS/ProjectHub"
install -m 644 .build/checkouts/SwiftTerm/LICENSE "$contents/Resources/SwiftTerm-LICENSE.txt"
swift Scripts/Icon.swift .build/ProjectHub.iconset "${ICON_VARIANT:-1}"
iconutil -c icns .build/ProjectHub.iconset -o "$contents/Resources/ProjectHub.icns"
cat > "$contents/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key><string>ProjectHub</string>
  <key>CFBundleIdentifier</key><string>local.projecthub.mac</string>
  <key>CFBundleName</key><string>Project Hub</string>
  <key>CFBundleIconFile</key><string>ProjectHub</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>CFBundleShortVersionString</key><string>1.0</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$app"

if [[ "${1:-}" == "--run" ]]; then
    swift Scripts/Relaunch.swift "$app"
    open "$app"
fi
