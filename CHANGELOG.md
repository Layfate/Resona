# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project uses [Semantic Versioning](https://semver.org/).

## [0.4.5] — 2026-12-24

Previews, tags, a queue that survives a restart, and two optional AI models. An installed engine and models keep working.

### Added
- **12 languages**: English, Simplified Chinese, Spanish, Brazilian Portuguese, Japanese, Korean, German, French, Russian, Indonesian, Vietnamese and Filipino. Resona follows the system language; choose another in *Settings → Appearance & output*. The translations have not been reviewed by native speakers yet, so corrections are welcome.
- **Preview 15 s**: hear the current settings on a section from the playhead without processing the whole file.
- **Tags and cover art** are copied to the exported file in every format. Before, most formats lost the tags, and cover art was never copied.
- The file list, results, selected preset and stages return after a restart. Files that were being processed can be resumed, also after a crash.
- Save your own presets, and export or import them as files.
- **Spectrograms** of the original and enhanced version, and a view of what changed.
- **Apollo** *(experimental, optional 67 MB download)*: neural restoration of heavily compressed music.
- **Spleeter** *(experimental, optional 39 MB download)*: Vocal clarity can lift the separated vocals of a song.
- Resona checks for updates at start and installs them when you confirm. You can turn the check off in Settings. Versions up to 0.2.1 have to be updated by hand once.

### Changed
- Clipping detection was rewritten. It now finds clipping in quieter passages, under faint noise and behind MP3 compression, and mistakes loud limited music for clipping less often.
- Rebuilt peaks are kept to a height that fits their slopes. Lightly clipped music could come out worse than before the repair; on our test songs it is now 2–3 dB closer to the original.
- Only one copy of Resona runs at a time; opening it again shows the running window.

### Performance
- Large buffers moved to temporary files. Enhancing a 1 h 43 min stereo WAV now peaks at 1.6 GB of memory instead of 5.4 GB, and needs about 6 GB of free disk space meanwhile.
- Files that were analysed before open without a new analysis.

## [0.2.1] — 2026-12-23

Fixes the crash on long recordings. An installed engine and models keep working.

### Fixed
- Resona no longer closes when you open a long or very large file ([#1](https://github.com/Layfate/Resona/issues/1)). The player now streams such files instead of loading all of the audio into memory.
- The played part of a waveform is now drawn in full colour. It used to look the same as the rest.
- The unit label of the spectrum chart no longer overlaps the top value.

### Performance
- Analysing and enhancing long recordings needs far less memory. For a 1 h 43 min stereo WAV, analysis now peaks at 3.7 GB and enhancing at 5.4 GB; both would have needed about 12 GB before. Results are unchanged.

### Changed
- Updated Tauri to 2.13 and all other npm and Rust dependencies, including security fixes in the build tools.

## [0.2.0] — 2026-12-17

A reorganised, faster interface. Processing, the worker and the AI engine are unchanged, so an installed engine and models keep working.

### Changed
- Reorganised the interface into three columns: a Library rail with the file list and queue on the left, the A/B workspace in the centre, and an Inspector with preset, stages and output on the right. The output settings and the Enhance button are always visible.
- The compare view now takes the full height (the bottom file strip is gone), so Diagnosis, Result and Spectrum fit without being cut off.
- Job progress, cancel, errors and Try again now appear in the Enhanced lane, where the result will show up.
- New status bar with engine state, FFmpeg, file totals and the output folder. Each item opens the matching settings or folder.
- Arrow keys, Home and End move through the file list. The empty state explains the three-step workflow.
- Settings dialog: icons in the navigation and a heading for each pane.

### Performance
- Playback no longer re-renders the compare view ten times a second: the clock updates on its own, once per second.
- File rows and the spectrum chart only re-render when their own data changes, so progress events in a long batch stay cheap.
- The Settings dialog loads on first open, which trims the startup bundle.

## [0.1.0] — 2026-11-15

First public MVP.

### Added
- Desktop app (Tauri 2, React, TypeScript, Tailwind) with drag-and-drop import of files and folders.
- Automatic diagnosis per file: clipping, codec/low-rate band limit, loudness (BS.1770-4), true peak, noise floor.
- Processing stages:
  - DeepFilterNet3 AI noise reduction (ONNX Runtime port, verified against the official implementation).
  - Music-safe spectral de-hiss.
  - AR declipping, with a plausibility bound that discards runaway reconstructions.
  - DSP bandwidth extension (spectral band replication) with automatic upsampling of low-rate audio to 48 kHz.
  - Experimental vocal clarity.
- Presets: Music, Vocals, Restoration, Custom.
- Loudness matching and a true-peak limiter (default ceiling −1 dBTP); exact duration and alignment preserved.
- Synchronised waveforms, instant loudness-matched A/B playback, and an average-spectrum comparison chart.
- Batch queue with progress, per-file and global cancel, unique output names and atomic writes.
- Export to WAV, FLAC, AIFF, MP3, Ogg Vorbis and Opus; AAC/ALAC through FFmpeg.
- Managed AI engine installer (pinned uv, private Python 3.12) with CPU, CUDA and DirectML variants.
- Model download with SHA-256 verification; model management UI showing licences and limitations.
- Nine contrast-tested colour themes (Solarized Dark by default) and Match System.
- Benchmark tool, CI for Windows/macOS/Linux, and release workflow for `.exe`, `.msi`, `.dmg`, `.AppImage`, `.deb` and `.rpm`.

### Known limitations
- macOS and Linux builds are not yet hand-verified; installers are not code-signed.
- No neural super-resolution model yet (bandwidth extension is DSP).
- Clipping that was later lossy-encoded is not reliably detected.

[0.4.5]: https://github.com/Layfate/Resona/releases/tag/v0.4.5
[0.2.1]: https://github.com/Layfate/Resona/releases/tag/v0.2.1
[0.2.0]: https://github.com/Layfate/Resona/releases/tag/v0.2.0
[0.1.0]: https://github.com/Layfate/Resona/releases/tag/v0.1.0
