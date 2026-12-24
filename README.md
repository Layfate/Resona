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
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/hero-light.png" />
    <img src="docs/screenshots/hero-dark.png" alt="Resona comparing a clipped, band-limited recording with its enhanced version" width="100%" />
  </picture>
</p>

Drop in a song, a voice memo or an old recording. Resona finds the problems (clipping, codec band-limiting, noise), repairs what it can, and lets you compare the result against a loudness-matched original before you export. It estimates lost detail rather than recovering it, and says so.

## See what changed

Resona shows its work. In the screenshot above, the flattened peaks of the original stand up again in the enhanced version. Below, the same recording stops dead at 13 kHz until bandwidth extension fills in the missing top end.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/spectrum-light.png" />
    <img src="docs/screenshots/spectrum-dark.png" alt="Average spectrum: the original drops off at 13 kHz, the enhanced version continues to 20 kHz" width="720" />
  </picture>
</p>

<sub>The recordings in these screenshots are synthesised and damaged on purpose; the waveforms and measurements are Resona's real output.</sub>

## Features

- **AI noise reduction** with [DeepFilterNet3](https://github.com/Rikorose/DeepFilterNet), plus a music-safe spectral de-hisser for full mixes.
- **Declipping** that rebuilds flattened peaks, also when MP3 compression has blurred them.
- **Bandwidth extension** that fills in the top octave lost to MP3 or low sample rates. For heavily compressed music there is an optional neural engine, [Apollo](https://github.com/JusperLee/Apollo) *(experimental)*.
- **Vocal clarity** that lifts the voice, optionally separated from the band with [Spleeter](https://github.com/deezer/spleeter) *(experimental)*.
- **15-second previews**: hear your settings on one part of a song before you process all of it.
- **Fair A/B comparison**: synchronised waveforms, instant switching and loudness matching, so you hear the processing, not a volume change. Spectrograms show what was added and removed.
- **Safe output**: loudness matched to the original, a −1 dBTP true-peak limit, and originals never overwritten.
- **Batch processing** of files and folders. Exports WAV, FLAC, AIFF, MP3, Ogg and Opus, plus AAC/ALAC with FFmpeg. Tags and cover art are kept, and an interrupted queue can be resumed.
- **12 languages**: English, 简体中文, Español, Português (Brasil), 日本語, 한국어, Deutsch, Français, Русский, Bahasa Indonesia, Tiếng Việt and Filipino. [Corrections are welcome](CONTRIBUTING.md#translations).
- **Presets** for Music, Vocals and Restoration, your own presets to save and share, nine themes, and GPU engines *(experimental; the CPU is fastest today)*.

The full status of each feature, benchmarks and known limitations are in [docs/FEATURES.md](docs/FEATURES.md).

## Install

| Platform | Download |
|---|---|
| Windows 10/11 (x64) | `x64-setup.exe` (recommended) or `.msi` |
| macOS 11+ | `aarch64.dmg` for Apple Silicon, `x64.dmg` for Intel |
| Linux (x64) | `.AppImage`, `.deb` or `.rpm` |

Get them from [Releases](https://github.com/Layfate/Resona/releases/latest). The installers are not code-signed yet: on Windows choose *More info → Run anyway*; on macOS right-click the app and choose *Open*.

On first launch Resona offers to install its processing engine: a private Python runtime in its own folder (about 100 MB to download for CPU). Your system Python is never touched, and everything works offline afterwards. Resona asks GitHub for a newer version when it starts; you can turn that off in Settings. Install [FFmpeg](https://ffmpeg.org/) as well if you need AAC/ALAC or formats such as M4A and WMA.

## Usage

1. **Add audio**: drop files or folders into the window. Each file is analysed automatically.
2. **Pick a preset** in the panel on the right, or adjust the stages.
3. **Enhance** the selected file, or *Enhance all*.
4. **Compare** A and B while playing (`Space`, `A`/`B`, `Tab`), then find the result in your output folder.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/batch.png" alt="A batch of five files: two enhanced, one in progress, one queued" /></td>
    <td width="50%"><img src="docs/screenshots/themes.png" alt="Settings with the nine colour themes" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Work through a whole folder and keep listening meanwhile</sub></td>
    <td align="center"><sub>Nine themes, all checked for readable contrast</sub></td>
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

- Evaluate Apollo and Spleeter on a larger set of real music
- Code signing and hand-verified macOS/Linux builds
- Neural super-resolution for low-rate recordings, once a suitable model exists ([what was evaluated](docs/MODELS.md#evaluated-but-not-shipped))

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[MIT](LICENSE). Downloaded models keep their own licences ([docs/MODELS.md](docs/MODELS.md)); third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Built on [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet), [Tauri](https://tauri.app), [ONNX Runtime](https://onnxruntime.ai), [libsndfile](https://libsndfile.github.io/libsndfile/), [WaveSurfer.js](https://wavesurfer.xyz), [uv](https://github.com/astral-sh/uv) and the [Solarized](https://ethanschoonover.com/solarized/) palette. Inspired by [Upscayl](https://github.com/upscayl/upscayl).
