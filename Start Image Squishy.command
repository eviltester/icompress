#!/bin/bash
set -e

app_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
electron="$app_dir/gui/node_modules/electron/dist/Electron.app/Contents/MacOS/Electron"

if [[ ! -x "$electron" ]]; then
    printf '%s\n' 'Image Squishy needs its GUI dependencies installed. Run npm install in the gui folder.' >&2
    exit 1
fi

exec "$electron" "$app_dir/gui"
