#!/bin/bash
# Cross-build from macOS with LLVM-MinGW and NSIS on PATH.
set -euo pipefail
cd "$(dirname "$0")/.."
target=aarch64-pc-windows-gnullvm
tools="$PWD/.build/windows-tools"
if [[ -d "$tools/llvm/bin" ]]; then export PATH="$tools/llvm/bin:$PATH"; fi
if [[ -d "$tools/nsis/bin" ]]; then
  export PATH="$tools/nsis/bin:$PATH"
  export NSISDIR="$tools/nsis/share/nsis"
fi
for tool in aarch64-w64-mingw32-clang llvm-ar aarch64-w64-mingw32-windres makensis; do
  command -v "$tool" >/dev/null || { echo "Missing $tool on PATH" >&2; exit 1; }
done
export CARGO_TARGET_AARCH64_PC_WINDOWS_GNULLVM_LINKER=aarch64-w64-mingw32-clang
export CC_aarch64_pc_windows_gnullvm=aarch64-w64-mingw32-clang
export AR_aarch64_pc_windows_gnullvm=llvm-ar
export RC_aarch64_pc_windows_gnullvm=aarch64-w64-mingw32-windres
[[ -d node_modules ]] || npm ci
npm run build -- --target "$target" --no-bundle
# GNU builds dynamically link the WebView2 loader shipped by webview2-com-sys.
resources='{"bundle":{"resources":{"target/aarch64-pc-windows-gnullvm/release/WebView2Loader.dll":"WebView2Loader.dll"}}}'
npm run tauri -- bundle --target "$target" --bundles nsis --config "$resources"
