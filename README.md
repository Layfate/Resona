<p align="center">
  <img src="assets/app-icon.png" width="96" alt="Resona logo" />
</p>

<h1 align="center">Resona</h1>

<p align="center">
  Free, open-source AI audio restoration for music, vocals and old recordings.<br/>
  Runs entirely on your computer. No account, no subscription, no cloud.
</p>

<p align="center">
  <a href="https://github.com/Layfate/Resona/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Layfate/Resona?color=b58900"></a>
  <a href="https://github.com/Layfate/Resona/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/Layfate/Resona/actions/workflows/ci.yml/badge.svg"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2aa198"></a>
</p>

<p align="center">
  <a href="https://github.com/Layfate/Resona/releases/latest"><b>Download for Windows, macOS and Linux</b></a>
</p>

<p align="center">
  <img src="docs/screenshots/macos-compare-dark.png" alt="Resona on macOS comparing an original and an enhanced recording" width="880" />
</p>

Drop in a song, a voice memo or an old recording. Resona finds the problems (clipping, codec band-limiting, noise), repairs what it can, and lets you compare the result against a loudness-matched original before you export. It estimates lost detail rather than recovering it, and says so.

## Features

- **AI noise reduction** with [DeepFilterNet3](https://github.com/Rikorose/DeepFilterNet), plus a music-safe spectral de-hisser for full mixes.
- **Declipping** that rebuilds flattened peaks.
- **Bandwidth extension** that restores the top octave lost to MP3 or low sample rates (DSP, not a neural model).
- **Vocal clarity** that lifts the centre vocal *(experimental)*.
- **Fair A/B comparison**: synchronised waveforms, instant switching and loudness matching, so you hear the processing, not a volume change.
- **Safe output**: loudness matched to the original, a −1 dBTP true-peak limit, and originals never overwritten.
- **Batch processing** of files and folders. Exports WAV, FLAC, AIFF, MP3, Ogg and Opus, plus AAC/ALAC with FFmpeg.
- **Presets** for Music, Vocals and Restoration, nine themes, and GPU engines *(experimental; the CPU is fastest today)*.

The full status of each feature, benchmarks and known limitations are in [docs/FEATURES.md](docs/FEATURES.md).

## Install

| Platform | Download |
|---|---|
| Windows 10/11 (x64) | `Resona_0.2.0_x64-setup.exe` or `.msi` |
| macOS 11+ (Apple Silicon / Intel) | `Resona_0.2.0_aarch64.dmg` / `Resona_0.2.0_x64.dmg` |
| Linux (x64) | `.AppImage`, `.deb` or `.rpm` |

Get them from [Releases](https://github.com/Layfate/Resona/releases/latest). The installers are not code-signed yet: on Windows choose *More info → Run anyway*; on macOS right-click the app and choose *Open*.

On first launch Resona offers to install its processing engine: a private Python runtime in its own folder (about 100 MB to download for CPU). Your system Python is never touched, and everything works offline afterwards. Install [FFmpeg](https://ffmpeg.org/) as well if you need AAC/ALAC or formats such as M4A and WMA.

## Usage

1. **Add audio**: drop files or folders into the window. Each file is analysed automatically.
2. **Pick a preset** in the panel on the right, or adjust the stages.
3. **Enhance** the selected file, or *Enhance all*.
4. **Compare** A and B while playing (`Space`, `A`/`B`, `Tab`), then find the result in your output folder.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/macos-compare-light.png" alt="A/B comparison in the Solarized Light theme on macOS" /></td>
    <td width="50%"><img src="docs/screenshots/macos-themes.png" alt="Theme gallery in Settings on macOS" /></td>
  </tr>
</table>

## How it works

A Tauri 2 app (React UI, Rust core) runs each job in its own Python worker process: decode → declip → resample → analyse → chunked denoise / vocal / bandwidth extension → loudness match → true-peak limit → encode. No audio is processed in the UI, cancelling a job kills its process, and output is written atomically. Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/MODELS.md](docs/MODELS.md).

## Development

```bash
npm install
uv venv worker/.venv --python 3.12 && uv pip install --python worker/.venv -r worker/requirements/dev.txt
npm run tauri dev
```

Requires Node 20+, stable Rust with the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/), and Python 3.10–3.12. Tests, the browser preview mode and release builds are covered in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Roadmap

- Neural super-resolution for music ([AudioSR](https://github.com/haoheliu/versatile_audio_super_resolution), [Apollo](https://github.com/JusperLee/Apollo)) as an optional engine
- Stem-aware vocal enhancement with [Demucs](https://github.com/facebookresearch/demucs)
- Declipping for clipped audio that was later lossy-encoded
- Code signing, an auto-updater and hand-verified macOS/Linux builds

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Downloaded models keep their own licences ([docs/MODELS.md](docs/MODELS.md)); third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Built on [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet), [Tauri](https://tauri.app), [ONNX Runtime](https://onnxruntime.ai), [libsndfile](https://libsndfile.github.io/libsndfile/), [WaveSurfer.js](https://wavesurfer.xyz), [uv](https://github.com/astral-sh/uv) and the [Solarized](https://ethanschoonover.com/solarized/) palette. Inspired by [Upscayl](https://github.com/upscayl/upscayl).
