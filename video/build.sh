#!/usr/bin/env bash
# Rebuild the demo video for a run dir: story.json + screenshots, then record to mp4.
# Usage: video/build.sh <runDir> [frames|video]
set -euo pipefail
cd "$(dirname "$0")/.."
RUN="${1:?usage: video/build.sh <runDir> [frames|video]}"
MODE="${2:-frames}"
node video/build-story.mjs "$RUN" --gate .kane-loop/gate.ndjson --out video/out/story.json ${HONESTY:+--honesty "$HONESTY"}
node video/record.mjs --story video/out/story.json --out video/out/hopproof-demo.mp4 --mode "$MODE"
FF="${FFMPEG:-ffmpeg}"
"$FF" -hide_banner -i video/out/hopproof-demo.mp4 2>&1 | grep -E "Duration|Video:" || true
