#!/usr/bin/env bash
set -euo pipefail
cd "$HOME/evidence/evidence/live/timelapse"
shopt -s nullglob
tmp=''
trap 'if [[ -n "$tmp" ]]; then rm -f -- "$tmp"; fi' EXIT
for phase in train eval; do
    frames=(frames/"${phase}"_????.jpg)
    (( ${#frames[@]} >= 1 && ${#frames[@]} <= 180 )) || { echo "Invalid frame count for $phase" >&2; exit 1; }
    for i in "${!frames[@]}"; do
        printf -v expected 'frames/%s_%04d.jpg' "$phase" "$((i+1))"
        [[ ${frames[i]} == "$expected" ]] || { echo "Missing $expected" >&2; exit 1; }
    done
    tmp=$(mktemp "./.$phase.XXXXXX.mp4")
    for crf in 28 32 36; do
        ffmpeg -nostdin -loglevel error -xerror -y -framerate 1 -start_number 1 \
            -i "frames/${phase}_%04d.jpg" -vf scale=1280:720 -c:v libx264 \
            -crf "$crf" -preset slow -pix_fmt yuv420p -movflags +faststart "$tmp"
        (( $(wc -c < "$tmp") <= 10000000 )) && break
    done
    (( $(wc -c < "$tmp") <= 10000000 )) || { echo "Video exceeds 10 MB" >&2; exit 1; }
    mv -f -- "$tmp" "$phase.mp4"
    tmp=''
done
