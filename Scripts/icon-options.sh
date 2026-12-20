#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p dist/Icons .build/icons
swiftc Scripts/Icon.swift -o .build/render-icon
for i in {1..10}; do
    .build/render-icon .build/icons "$i"
    cp .build/icons/icon_512x512@2x.png "dist/Icons/$i.png"
done
