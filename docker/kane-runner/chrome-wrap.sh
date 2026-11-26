#!/bin/sh
# Chromium needs a writable HOME; the container HOME only holds mounted Kane state.
export HOME=/tmp/chrome-home XDG_CONFIG_HOME=/tmp/chrome-home/.config XDG_CACHE_HOME=/tmp/chrome-home/.cache
mkdir -p "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
exec /usr/bin/chromium --no-sandbox --disable-dev-shm-usage --disable-gpu "$@" 2>/dev/null
