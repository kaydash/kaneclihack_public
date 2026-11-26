#!/usr/bin/env bash
# Rebuild the demo video for a run dir: story.json + screenshots, then record to mp4.
# Usage: video/build.sh <runDir> [frames|video] [--no-cert] [--out <mp4>] [--replay-dir <dir>] [--narrate]
#   --narrate            English TTS narration (edge-tts, en-US-AndrewMultilingualNeural); scenes stretch to the voice
#   HONESTY=<oldRunDir>  add the honesty scene (only if that run's certificate failed)
#   FFMPEG=<path>        ffmpeg binary (default: PATH, then ~/.local/bin/ffmpeg)
set -euo pipefail
cd "$(dirname "$0")/.."
RUN="${1:?usage: video/build.sh <runDir> [frames|video] [--no-cert] [--out <mp4>] [--replay-dir <dir>]}"
shift
MODE=frames
OUT=video/out/hopproof-demo.mp4
EXTRA=()
NARRATE=0
while [ $# -gt 0 ]; do
  case "$1" in
    frames|video) MODE="$1" ;;
    --no-cert) EXTRA+=(--no-cert) ;;
    --narrate) NARRATE=1 ;;
    --out) OUT="$2"; shift ;;
    --replay-dir) EXTRA+=(--replay-dir "$2"); shift ;;
    *) echo "unknown arg: $1" >&2; exit 2 ;;
  esac
  shift
done
[ -n "${HONESTY:-}" ] && EXTRA+=(--honesty "$HONESTY")
node video/build-story.mjs "$RUN" --gate .kane-loop/gate.ndjson --out video/out/story.json ${EXTRA[@]+"${EXTRA[@]}"}
if [ "$NARRATE" = 1 ]; then
  node video/tts.mjs --story video/out/story.json --out video/out/tts
  node video/build-story.mjs "$RUN" --gate .kane-loop/gate.ndjson --out video/out/story.json --tts video/out/tts/manifest.json ${EXTRA[@]+"${EXTRA[@]}"}
fi
node video/record.mjs --story video/out/story.json --out "$OUT" --mode "$MODE"
FF="${FFMPEG:-$(command -v ffmpeg || echo "$HOME/.local/bin/ffmpeg")}"
"$FF" -hide_banner -i "$OUT" 2>&1 | grep -E "Duration|Video:" || true
