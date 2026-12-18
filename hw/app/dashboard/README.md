# InvoiceFlow live dashboard

On the GPU host, set `NONCE` or `HW_NONCE`, `RENT_START_EPOCH` (rental start in Unix seconds), and `RENT_USD_PER_HOUR` (combined hourly USD rate for the instance). Start during setup.

```sh
python3 dashboard/server.py --start "$RENT_START_EPOCH" --hourly "$RENT_USD_PER_HOUR"
```

The server binds to 127.0.0.1:7860. Rent is estimated from the supplied rate and elapsed time. Missing data shows as a dash. Defaults are `~/hw/PHASE`, `~/hw/results`, `~/hw/hidden_eval/manifest.csv` and `~/evidence`. Set `HW_DIR` or `HIDDEN_DIR` for custom paths.

On your workstation use an SSH config alias (here `gpu`) for the recorder account with noninteractive authentication. Keep the tunnel open in a separate terminal.

```sh
ssh -NT -L 127.0.0.1:7860:127.0.0.1:7860 gpu
```

Use a local Python environment with Playwright and Chromium. Keep the logged-in Playwright storage state private and outside project and evidence directories. Adjust the row selector to the live Instances UI.

```sh
python3 -m pip install 'playwright>=1.41'
python3 -m playwright install chromium
python3 dashboard/capture.py --ssh gpu --storage-state "$HOME/.config/vast-state.json" --row 'tr, [role="row"]'
```

Only the capture browser includes the masked Instances row. Check the first frame for the tag, GPU count, uptime and rate. Text outside the allowlist is hidden. Without storage state the script runs in dashboard-only mode for testing. Without `--ssh` it writes to the local home directory. Use `--once` for one pass. Normal mode watches for train and eval, resumes numbering from existing frames and exits at serve, load, failover or teardown.

After eval, before teardown, run on the GPU host with ffmpeg and libx264 installed.

```sh
bash dashboard/make_mp4.sh
```

Outputs are `~/evidence/evidence/live/timelapse/{train,eval}.mp4` and `frames/{train,eval}_NNNN.jpg`.
