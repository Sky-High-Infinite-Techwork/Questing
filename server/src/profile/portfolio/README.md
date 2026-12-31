# Local fixture trial

Run from the repository root with Python 3.11+, Pillow with its embedded scalable
font, FFmpeg with libx264rgb and ffprobe. The local reference run used Python
3.12, Pillow 13.0.0 and FFmpeg 7.1.5. Use the same builds for byte comparisons.

```sh
trial=server/src/profile/portfolio
scratch=$(mktemp -d)
python3 "$trial/fixtures.py" freeze "$scratch/set" > "$scratch/pin" &&
  python3 "$trial/fixtures.py" verify "$scratch/set" "$(cat "$scratch/pin")"
python3 "$trial/test_fixtures.py" -v
```

Freeze creates a new private directory. It accepts no source media. Keep the
printed SHA-256 separately and verify against that original value before every
later use. A failed run has no valid pin. Start again in a fresh directory.
Keep all generated files out of Git.

In `labels.json`, each key names a PNG or a lossless RGB H.264 MP4. Pixels are
upright. The zero-based index in `boxes` gives the frame number, with time in
seconds equal to index divided by fps. Each box is left, top, right, bottom in
display pixels, excluding right and bottom. A null entry means no target.
Reject the entire file if it has a `failed_frame`, even if some frames decode.

These simple drawings exercise the harness only. No detector, sanitizer,
thumbnail, device playback, performance or publication decision is tested.
