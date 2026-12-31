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

## Offline CPU trial prerequisites

**Blocked before inference on 2026-12-31.** The local checkout and installed
packages had no identifiable face or license plate model with matching license
records. No detector ran. There are no accuracy, masking or performance results.

| Component | What was available on this worker |
| --- | --- |
| Decode and encode | FFmpeg and ffprobe 7.1.5, including the libx264rgb encoder used by the generator. |
| Number recognition | Tesseract 5.5.0 listed English and orientation data. The Debian notices for the engine and English data list Apache-2.0 for the upstream files. OCR alone cannot establish plate or face coverage. |
| Face and plate detection | OpenCV object detection 4.10 and ONNX Runtime 1.21 libraries were installed. Neither supplied a verified pair of model files and terms for these targets. No OpenCV cascade data package was installed. |

To repeat the inventory on Debian, run these read-only commands from the repo
root. The file search covers common formats only. An empty list leaves the
prerequisite unresolved. A filename or a runtime license alone cannot clear it.

```sh
ffmpeg -hide_banner -encoders | grep libx264rgb
ffprobe -version | head -n 1
tesseract --version | head -n 1
tesseract --list-langs
dpkg-query -W libopencv-objdetect410 libonnxruntime1.21 tesseract-ocr tesseract-ocr-eng
head -n 10 /usr/share/doc/tesseract-ocr/copyright /usr/share/doc/tesseract-ocr-eng/copyright
sha256sum /usr/share/tesseract-ocr/5/tessdata/eng.traineddata
find . /usr/share /usr/local/share /opt -type f \( \
  -iname '*cascade*.xml' -o -iname '*.onnx' -o -iname '*.ort' -o \
  -iname '*.tflite' -o -iname '*.caffemodel' -o -iname '*.weights' -o -iname '*.pt' \
\) -print
```

English data SHA-256 on this worker was
`7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2`.

### Resuming the trial

1. Have the trial owner identify approved, locally staged face and plate
   detectors. Record the source, version, SHA-256 and permitted use for each
   model, runtime and OCR data file. Check the actual files against that record
   and confirm they load on CPU with network access disabled. Stop on missing
   files, mismatched hashes, unclear terms or an attempted download.
2. Recreate the generated set above in a fresh scratch directory. Check it
   against the original digest from #688 before use. A new digest from the
   same run cannot establish that the original set was reproduced.

   ```sh
   original=f32a9337719c51225130de452e3f2a5d7a9c9416adc8d40b37fcedf015f7a790
   python3 "$trial/fixtures.py" verify "$scratch/set" "$original"
   ```

3. Stop if verification fails. Give detectors only decoded pixels from the
   verified set, including controls. Keep filenames, labels and generator
   logic out of inference. Save predictions by opaque ID and frame before
   comparing with expected boxes. Reject incomplete decodes. Keep all inputs
   and outputs private.
