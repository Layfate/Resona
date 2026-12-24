# Features, performance and limitations

What Resona does today, how fast it is, and where it falls short. Each feature is labelled **working** (tested against what it claims), **experimental** or **planned**. See the [contributing guide](../CONTRIBUTING.md) for the rule behind these labels.

## Status at v0.4.5

| Feature | Status | What it is |
|---|---|---|
| **AI noise reduction** | ✅ Working | [DeepFilterNet3](https://github.com/Rikorose/DeepFilterNet) (pretrained, 48 kHz full-band) through a NumPy + ONNX Runtime port. It is verified sample-by-sample against the official PyTorch implementation. Best for speech and vocals. |
| **Music-safe noise reduction** | ✅ Working | Spectral de-hiss with a global noise profile, decision-directed Wiener gains, a gain floor, and gains linked across L/R. It protects instruments (DSP, not ML). |
| **Declipping** | ✅ Working | Detects flattened peaks and rebuilds them with least-squares AR interpolation under a consistency constraint. Clipping hidden by later lossy encoding is recognised by the shape of the peaks and repaired more gently (🧪 experimental). |
| **Bandwidth extension ("upscaling")** | ✅ Working (DSP) | Detects codec or low-sample-rate cut-offs. It then synthesises the missing top octave with phase-coherent spectral band replication (the HE-AAC/SBR technique). Low-rate files are upsampled to 48 kHz. **This is not a neural model.** |
| **Apollo (neural bandwidth extension)** | 🧪 Experimental | Optional 67 MB model that rebuilds heavily compressed music. In our test on two songs it helped clearly at 64 kbps, made little difference at 128 kbps and made 192 kbps files worse, so Resona only uses it when the audio is cut off below 17 kHz. |
| **Vocal clarity** | 🧪 Experimental | Lifts the voice by a few dB; instruments are never removed. The voice is estimated by DeepFilterNet3 (speech, centred vocals) or separated by Spleeter (songs, optional 39 MB model). Not yet evaluated on a large music test set. |
| **Before/after comparison** | ✅ Working | Two synchronised waveforms with instant, sample-aligned A/B switching (`A`/`B`/`Tab`). Includes a **loudness-matched** mode, so you hear the processing rather than a volume change. |
| **Loudness and peak safety** | ✅ Working | ITU-R BS.1770-4 loudness. The output matches the original's integrated loudness (or a target you choose). A look-ahead true-peak limiter keeps output below −1 dBTP. Duration and channel alignment are preserved exactly. |
| **Spectrograms** | ✅ Working | Original and enhanced over time, or only what changed at equal loudness. |
| **Section preview** | ✅ Working | Processes 15 seconds from the playhead. The whole file is analysed first, so the section sounds as it will in the full result (tested to > 40 dB match). |
| **Tags and cover art** | ✅ Working | Copied to every export format. Reads ID3v2, Vorbis comments, RIFF INFO and MP4 tags; others through FFmpeg. ReplayGain and encoder fields are dropped because they no longer fit the new file. |
| **Presets** | ✅ Working | Music, Vocals, Restoration and Custom. Save your own, and export or import them as files. |
| **Saved queue** | ✅ Working | The file list, results and settings return after a restart. Files that were being processed can be resumed. |
| **Automatic updates** | 🧪 New in 0.4.5 | Finding updates is tested with the published release; installing one can only be tried with the next version. Checks GitHub at start (can be turned off), verifies the update's signature and installs it when you confirm. |
| **Batch processing** | ✅ Working | Queue any number of files or folders, with per-file progress and cancel/cancel-all. Cancelling kills the worker immediately and removes partial files. |
| **Export** | ✅ Working | WAV, FLAC, AIFF (16/24/32-bit, TPDF-dithered 16-bit), MP3, Ogg Vorbis and Opus with no extra tools (all tested). |
| **FFmpeg formats** | 🧪 Implemented, CI-tested only | AAC/ALAC (`.m4a`) export, exact-bitrate LAME MP3, and decoding of M4A/WMA/etc. through an FFmpeg you install. These paths run in Linux CI; they were not run on the Windows development machine. |
| **Long files** | ✅ Working | Overlapping chunked processing with warm-up context and seamless crossfades. |
| **Models: download, cache, verify** | ✅ Working | Pinned immutable URLs, SHA-256 checks of each archive *and* every file, and safe extraction. |
| **GPU acceleration** | 🧪 Experimental | NVIDIA (CUDA) and DirectML engines install and run. For the current model, the **CPU is as fast or faster** ([measurements](#performance)), so CPU is the default. Apple Core ML is included in the CPU engine on macOS (untested). |
| **Themes** | ✅ Working | Solarized Dark (default), Solarized Light, Dark/Light Modern, Clay Dark/Light, Graphite, Paper and Resona Cyan, plus Match System. Every theme is contrast-tested. |
| **Languages** | ✅ Working | English and 11 translations, following the system language or chosen in Settings. All text of the app is translated, including known error messages; log files, raw error details and the Windows installer stay in English. Not yet reviewed by native speakers. |
| **Platforms** | ⚠️ Partially verified | Built and tested on **Windows 11**. macOS (Apple Silicon and Intel) and Linux builds are produced by CI but **have not been verified by hand yet**. |

## AI engine options

The installer is small because the processing engine is installed separately on first launch.

| Engine | Size on disk | Notes |
|---|---|---|
| **CPU** (recommended) | ≈ 320 MB (≈ 100 MB download) | Works everywhere and is the fastest choice for today's models. Includes Core ML on macOS. |
| NVIDIA CUDA | ≈ 2.1 GB | Windows/Linux. Includes the CUDA and cuDNN runtimes as wheels, so only a recent NVIDIA driver is needed. |
| DirectML | ≈ 360 MB | Windows, any DirectX 12 GPU. Experimental and slow for the current model. |

Setup downloads a pinned, checksum-verified [`uv`](https://github.com/astral-sh/uv), which installs a private Python 3.12 and the libraries into Resona's own data folder. Removing the engine deletes only that folder. The 8 MB DeepFilterNet3 model is then downloaded and verified. With [FFmpeg](https://ffmpeg.org/) present, MP3 export uses LAME at the exact bitrate you choose.

## Models

| Model | Task | Licence | Source | Size |
|---|---|---|---|---|
| DeepFilterNet3 (ONNX export, 2023-05-23) | Noise suppression, vocal estimate | MIT OR Apache-2.0 | [Rikorose/DeepFilterNet](https://github.com/Rikorose/DeepFilterNet) @ `84d57ec` | 8.0 MB |
| Spleeter, 2 stems (ONNX fp16 export) | Vocal separation | MIT ([details](MODELS.md#spleeter-2-stems)) | [deezer/spleeter](https://github.com/deezer/spleeter), export by [csukuangfj](https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16) @ `93ba771` | 39.4 MB |
| Apollo (2024-09-06) | Restoration of lossy music | CC BY-SA 4.0 | [JusperLee/Apollo](https://huggingface.co/JusperLee/Apollo) @ `c68bd80` | 66.5 MB |

Provenance, checksums and the porting and verification process are in [MODELS.md](MODELS.md).

## Performance

Measured on an AMD Ryzen 7 5700X (8 cores), 32 GB RAM, RTX 4060, Windows 11. Synthetic stereo music at 44.1 kHz, `python -m resona_worker bench`:

| Stage | Speed (× real time) |
|---|---|
| DeepFilterNet3, CPU (ONNX Runtime 1.32) | ≈ 32× |
| DeepFilterNet3, CUDA (RTX 4060) | ≈ 30× |
| DeepFilterNet3, DirectML (RTX 4060) | ≈ 2× |
| Spleeter, CPU / DirectML | ≈ 25× / 9× |
| Apollo, CPU | ≈ 0.4× (twice the length of the song or more) |
| Apollo, CUDA / DirectML (RTX 4060) | ≈ 5.7× / 5.1× |
| Music-safe de-hiss | ≈ 127× |
| Bandwidth extension | ≈ 95× |
| Declipping | ≈ 680× (depends heavily on the amount of clipping) |
| Loudness (BS.1770) / true-peak limiter | ≈ 560× / 170× |
| Full *Music* preset, 20 s MP3 → FLAC (incl. decode/encode) | ≈ 16× |

DeepFilterNet3 is a small recurrent network (about 12,000 sequential GRU steps for 2 minutes of audio), so GPUs bring it no benefit. Apollo is where a GPU engine pays off.

Memory: a 1 h 43 min stereo WAV needs 1.6 GB to enhance with the *Music* preset. Larger buffers live in temporary files (about 6 GB for that recording), which are deleted by the system even if a job is cancelled. Run the benchmark on your own machine via *Settings → About → Run benchmark*.

## Limitations

- **Lost information stays lost.** Bandwidth extension *synthesises* high frequencies from the octave below. It sounds like "air", but it is not the original recording's content.
- **Heavy clipping is only partly repaired.** Light clipping (peaks cut by about 1–2 dB) is rebuilt closely. When peaks were cut by 4 dB or more, the declipper still removes the flat tops, but on dense music the waveform it rebuilds is only slightly closer to the original. Speech holds up better.
- **Clipping hidden by lossy encoding** (a clipped master that was later saved as MP3) is detected statistically and can be missed when it is light. Repair helped by 0.7–1.5 dB where peaks were cut by 4 dB or more, and made no real difference below that. Declipping is more accurate on WAV/FLAC.
- **DeepFilterNet3 is trained on speech.** On full mixes it treats instruments as noise, so the *Music* preset uses the music-safe DSP denoiser by default.
- **Vocal clarity** is experimental. *Centre voice* assumes a centred lead vocal; Spleeter lets some instruments through.
- **Apollo** invents plausible treble. It can also change parts that were fine, so compare before you export.
- The **noise floor** is only reported when a recording has genuinely quiet passages.
- **Very long files** (over about 25 minutes, or larger than 256 MB) are compared with streaming playback instead of sample-accurate buffers, to save memory.
- **macOS and Linux** builds are not yet hand-verified. GPU support on AMD/ROCm and Apple Core ML is untested.
