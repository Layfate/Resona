<p align="center">
  <img src="assets/app-icon.png" width="112" alt="Resona logo" />
</p>

<h1 align="center">Resona</h1>

<p align="center">
  <b>Bring damaged audio back to life, on your own computer.</b><br/>
  Free, open-source AI restoration for music, vocals and old recordings.<br/>
  No account, no subscription, no cloud.
</p>

<p align="center">
  <a href="https://github.com/Layfate/Resona/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Layfate/Resona?label=release&color=b58900&cacheSeconds=3600"></a>
  <a href="https://github.com/Layfate/Resona/actions/workflows/ci.yml"><img alt="CI status" src="https://github.com/Layfate/Resona/actions/workflows/ci.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2aa198"></a>
  <a href="#speaks-your-language"><img alt="12 languages" src="https://img.shields.io/badge/languages-12-6c71c4"></a>
  <a href="#privacy"><img alt="Runs offline" src="https://img.shields.io/badge/processing-100%25%20local-859900"></a>
</p>

<p align="center">
  <a href="https://github.com/Layfate/Resona/releases/latest"><img alt="Download for Windows" src="https://img.shields.io/badge/Download-Windows-2aa198?style=for-the-badge"></a>
  <a href="https://github.com/Layfate/Resona/releases/latest"><img alt="Download for macOS" src="https://img.shields.io/badge/Download-macOS-268bd2?style=for-the-badge"></a>
  <a href="https://github.com/Layfate/Resona/releases/latest"><img alt="Download for Linux" src="https://img.shields.io/badge/Download-Linux-cb4b16?style=for-the-badge"></a>
</p>

<p align="center">
  <a href="#whats-new-in-045">What's new</a> ·
  <a href="#features">Features</a> ·
  <a href="#install">Install</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#speed">Speed</a> ·
  <a href="#questions">Questions</a> ·
  <a href="#contributing">Contributing</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/hero-light.png" />
    <img src="docs/screenshots/hero-dark.png" alt="Resona comparing a clipped, band-limited recording with its enhanced version" width="100%" />
  </picture>
</p>

Drop in a song, a voice memo or an old tape transfer. Resona finds what is wrong with it, repairs what it can, and lets you compare the result with the original at the same loudness, so your ears decide and not the volume knob.

| Your recording… | Resona… |
|---|---|
| is distorted because it was recorded too loud | rebuilds the flattened peaks, even when MP3 compression has blurred them |
| hisses, hums or has room noise | removes it with AI for speech, or a gentler music-safe method for full mixes |
| sounds dull after MP3 or a low sample rate | fills in the missing treble |
| buries the voice | lifts the vocals without removing the instruments |

> [!NOTE]
> No tool can recover audio that is gone. Resona estimates what plausibly belongs there, tells you when it does, and labels new or lightly tested features as *experimental*.

## See what changed

Resona shows its work. This recording stopped dead at 13 kHz. In the enhanced version the empty space above is filled in, and you can switch the view to see only what was added or removed.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/spectrogram-light.png" />
    <img src="docs/screenshots/spectrogram-dark.png" alt="Spectrograms: the original is empty above 13 kHz, the enhanced version is filled up to 22 kHz" width="760" />
  </picture>
</p>

<details>
<summary><b>The same recording as an average spectrum</b></summary>
<br/>
<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/spectrum-light.png" />
    <img src="docs/screenshots/spectrum-dark.png" alt="Average spectrum: the original drops off at 13 kHz, the enhanced version continues to 20 kHz" width="720" />
  </picture>
</p>
</details>

<sub>The recordings in these screenshots are synthesised and damaged on purpose; the waveforms, spectra and measurements are Resona's real output.</sub>

## What's new in 0.4.5

- 🌍 **12 languages**, switched instantly in Settings
- ⏱️ **15-second previews**: hear your settings before you process a whole file
- 🏷️ **Tags and cover art** are kept in every export format
- 💾 **Nothing gets lost**: your file list and settings return after a restart, and interrupted files can be resumed
- 🎛️ **Your own presets**, to save, export and share
- 📊 **Spectrograms** of the original, the result and what changed
- 🧪 **Two optional AI models**: Apollo for heavily compressed music, Spleeter for vocals in songs
- 🩹 **Better clipping repair**: on our test songs, 2–3 dB closer to the undamaged original than before
- 🪶 **Less memory**: a 1 h 43 min recording peaks at 1.6 GB instead of 5.4 GB
- 🔄 **Updates from inside the app**, installed only when you confirm

The full list is in the [changelog](CHANGELOG.md).

## Features

**Repair**
- **AI noise reduction** with [DeepFilterNet3](https://github.com/Rikorose/DeepFilterNet), plus a music-safe spectral de-hisser for full mixes.
- **Declipping** that rebuilds flattened peaks.
- **Bandwidth extension** that fills in the top octave lost to MP3 or low sample rates, with [Apollo](https://github.com/JusperLee/Apollo) as an optional neural engine *(experimental)*.
- **Vocal clarity** that lifts the voice, optionally separated from the band with [Spleeter](https://github.com/deezer/spleeter) *(experimental)*.

**Listen**
- **Fair A/B comparison**: synchronised waveforms, instant switching and matched loudness, so you hear the processing and not a volume change.
- **Automatic diagnosis** of clipping, noise and cut-off frequencies for every file you add.

**Export**
- **Safe output**: loudness matched to the original, a −1 dBTP true-peak limit, and originals never overwritten.
- **WAV, FLAC, AIFF, MP3, Ogg Vorbis and Opus** out of the box; AAC and ALAC with [FFmpeg](https://ffmpeg.org/).
- **Batch processing** of files and whole folders.

**Make it yours**
- **Presets** for Music, Vocals and Restoration, plus your own.
- **Nine themes**, and GPU engines *(experimental; the CPU is fastest for the standard presets)*.

<table>
  <tr>
    <td width="50%"><img src="docs/screenshots/batch.png" alt="A batch of five files: two enhanced, one in progress, one queued" /></td>
    <td width="50%"><img src="docs/screenshots/themes.png" alt="Settings with the language picker and the nine colour themes" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Work through a whole folder and keep listening meanwhile</sub></td>
    <td align="center"><sub>Nine themes, all checked for readable contrast</sub></td>
  </tr>
</table>

Every feature with its test status, benchmarks and known limitations: [docs/FEATURES.md](docs/FEATURES.md).

## Speaks your language

<p align="center">
  <img src="docs/screenshots/languages.png" alt="The same panel in Japanese, Spanish, Korean and German" width="100%" />
</p>

<p align="center">
  English · 简体中文 · Español · Português (Brasil) · 日本語 · 한국어 · Deutsch · Français · Русский · Bahasa Indonesia · Tiếng Việt · Filipino
</p>

Resona follows your system language, or the one you pick in *Settings → Appearance & output*. The translations have not been checked by native speakers yet. If something reads oddly in your language, [a correction takes a minute](CONTRIBUTING.md#translations) and needs no programming.

## Install

Get the file for your system from the [latest release](https://github.com/Layfate/Resona/releases/latest):

| System | File |
|---|---|
| Windows 10/11 (x64) | `x64-setup.exe` (recommended) or `.msi` |
| macOS 11+ | `aarch64.dmg` for Apple Silicon, `x64.dmg` for Intel |
| Linux (x64) | `.AppImage`, `.deb` or `.rpm` |

> [!IMPORTANT]
> The installers are not code-signed yet, so your system will ask before the first start. On Windows choose *More info → Run anyway*; on macOS right-click the app and choose *Open*. The macOS and Linux builds pass the automated tests but have not been tried by hand.

On first launch Resona offers to install its processing engine: a private Python runtime in its own folder (about 100 MB to download for CPU). Your system Python is never touched. Updating from 0.2.1 or older? Install the new version over it once; from then on Resona offers updates itself.

## Quick start

1. **Add audio**: drop files or folders into the window. Each file is analysed automatically.
2. **Pick a preset** on the right, or adjust the stages.
3. **Preview 15 s** to hear your settings, then press **Enhance**.
4. **Compare** while playing, then find the result in your output folder.

| Key | Action |
|---|---|
| `Space` | Play or pause |
| `A` / `B` | Hear the original / the enhanced version |
| `Tab` | Switch between them |

## Speed

Measured on a Ryzen 7 5700X and an RTX 4060. 30× means a 3-minute song takes 6 seconds.

| Stage | CPU | NVIDIA (CUDA) | DirectML |
|---|--:|--:|--:|
| AI noise reduction (DeepFilterNet3) | **32×** | 30× | 2× |
| Vocal separation (Spleeter) | **25×** | not measured | 9× |
| Music restoration (Apollo) | 0.4× | **5.7×** | 5.1× |

You don't need a graphics card, except to make Apollo quick. Test your own computer with *Settings → About → Run benchmark*; the [other measurements](docs/FEATURES.md#performance) are in the docs.

## Questions

<a name="privacy"></a>
<details>
<summary><b>Does my audio leave my computer?</b></summary>
<br/>
No. Everything is processed locally, and there is no telemetry. Resona goes online only to download the engine and models you install, and to ask GitHub for a newer version when it starts. You can turn that check off in Settings.
</details>

<details>
<summary><b>Will it make every song sound better?</b></summary>
<br/>
No. A clean, full-quality file has little to repair. Resona helps most with recordings that are clipped, noisy or heavily compressed. Peaks that were cut off hard are only partly repaired. Compare A and B before you keep a result.
</details>

<details>
<summary><b>Is my original file changed?</b></summary>
<br/>
Never. Results are written as new files to your output folder.
</details>

<details>
<summary><b>Do I need FFmpeg?</b></summary>
<br/>
Only for AAC/ALAC export and for opening formats such as M4A and WMA. If it is installed, Resona finds it by itself.
</details>

<details>
<summary><b>What does "experimental" mean?</b></summary>
<br/>
The feature works, but has not been tested on enough real recordings to promise good results. Every such feature is labelled in the app and in <a href="docs/FEATURES.md">docs/FEATURES.md</a>.
</details>

## How it works

```mermaid
flowchart LR
  A[Decode] --> B[Repair<br/>clipping] --> C[Analyse] --> D[Reduce<br/>noise] --> E[Lift<br/>vocals] --> F[Extend<br/>bandwidth] --> G[Match loudness<br/>limit peaks] --> H[Encode<br/>+ tags]
```

Resona is a [Tauri 2](https://tauri.app) app with a React interface and a Rust core. Each job runs in its own Python worker process, so cancelling stops it at once and a crash during processing does not close the app. Models come from pinned addresses and are verified with SHA-256 before use. More in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/MODELS.md](docs/MODELS.md).

## Development

```bash
npm install
uv venv worker/.venv --python 3.12 && uv pip install --python worker/.venv -r worker/requirements/dev.txt
npm run tauri dev
```

Requires Node 20+, stable Rust with the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/), and Python 3.10–3.12. Tests, the browser preview and release builds are covered in [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md).

## Roadmap

- [ ] Translations reviewed by native speakers
- [ ] Apollo and Spleeter evaluated on a larger set of real music
- [ ] Code-signed installers, and macOS and Linux builds tried by hand
- [ ] Neural super-resolution for low-rate recordings, once a suitable model exists ([what was evaluated](docs/MODELS.md#evaluated-but-not-shipped))

## Contributing

Bug reports, translations and code are all welcome.

- **Found a problem?** [Open an issue](https://github.com/Layfate/Resona/issues/new), with a short audio sample if you can.
- **Speak one of the 12 languages?** [Improve its translation](CONTRIBUTING.md#translations).
- **Want to code?** Start with [CONTRIBUTING.md](CONTRIBUTING.md).

If Resona rescued one of your recordings, a ⭐ helps others find it.

## License

[MIT](LICENSE). Downloaded models keep their own licences ([docs/MODELS.md](docs/MODELS.md)); third-party notices are in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Built on [DeepFilterNet](https://github.com/Rikorose/DeepFilterNet), [Apollo](https://github.com/JusperLee/Apollo), [Spleeter](https://github.com/deezer/spleeter), [Tauri](https://tauri.app), [ONNX Runtime](https://onnxruntime.ai), [libsndfile](https://libsndfile.github.io/libsndfile/), [WaveSurfer.js](https://wavesurfer.xyz), [uv](https://github.com/astral-sh/uv) and the [Solarized](https://ethanschoonover.com/solarized/) palette. Inspired by [Upscayl](https://github.com/upscayl/upscayl).
