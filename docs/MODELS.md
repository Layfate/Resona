# Models

Resona only uses pretrained models that:

1. Have a licence that allows redistribution and commercial use.
2. Can be downloaded from an **immutable** URL (a git commit or versioned release, never a branch).
3. Are verified by SHA-256: the archive *and* every extracted file.

Models are downloaded on demand into the app data folder (`…/io.github.resona/models/<id>/`), never bundled in the installer.

## DeepFilterNet3

| | |
|---|---|
| **Task** | Speech enhancement / noise suppression, full-band 48 kHz |
| **Authors** | Hendrik Schröter, Tobias Rosenkranz, Alberto N. Escalante-B., Andreas Maier |
| **Paper** | *DeepFilterNet: Perceptually Motivated Real-Time Speech Enhancement*, Interspeech 2023 |
| **Licence** | MIT OR Apache-2.0 (dual) |
| **Source** | https://github.com/Rikorose/DeepFilterNet |
| **File** | `models/DeepFilterNet3_onnx.tar.gz` at commit `84d57ec2c08fe08e68a13fb32a58cd7092060a0f` (2023-05-23) |
| **Archive SHA-256** | `c94d91f70911001c946e0fabb4aa9adc37045f45a03b56008cb0c8244cb63616` (7,983,136 bytes) |
| `enc.onnx` | `7c5399d3da8a50ebef1c1a0ae421b33376aa5e45d0e92df16da7e83c9c131916` |
| `erb_dec.onnx` | `ab669a1d10afe20911728b33053a452071042317a90581092b325da7b2f9d895` |
| `df_dec.onnx` | `23114ce3b0f6464b763ee62f7bb8aab6b2a129a21eabd5bcfe59413db05f278a` |
| `config.ini` | `415eb925d44990d938fb739f514aa3662c1ec0ea836cff044fa1291b82cb4290` |

**How Resona uses it**

* *Noise reduction (AI)*: applied per channel, with ERB gains averaged across channels (stereo-linked). Strength maps to DeepFilterNet's attenuation limit: 6 dB … 36 dB, or unlimited at 100 %.
* *Vocal clarity (experimental)*: run on the mid (L+R)/2 signal to estimate the centre vocal. That estimate is added back at +0.5…+6 dB.

**Verification.** The NumPy/ONNX port was compared with the official `deepfilternet==0.5.6` package (PyTorch 2.0.1, CPU) on `assets/noisy_snr0.wav` from the DeepFilterNet repository:

| Setting | Max abs. difference | Match-SNR |
|---|---|---|
| Full enhancement | 3.2·10⁻⁴ | 77.7 dB |
| 12 dB attenuation limit | 2.4·10⁻⁴ | 80.4 dB |

`worker/tests/fixtures/dfn3_reference.npz` stores the first 2 s of that input and of the reference outputs (float16) for the CI regression test. A further test adds white noise at 5 dB SNR to clean speech and requires an SNR improvement of more than 5 dB.

**Limitations.** Trained for speech. On full music mixes it attenuates instruments, so it is not the default for the *Music* preset.

## Spleeter (2 stems)

| | |
|---|---|
| **Task** | Separates vocals from accompaniment, 44.1 kHz stereo (used by *Vocal clarity → Song*) |
| **Authors** | Romain Hennequin, Anis Khlif, Felix Voituret, Manuel Moussallam (Deezer Research) |
| **Paper** | *Spleeter: a fast and efficient music source separation tool with pre-trained models*, JOSS 2020 |
| **Licence** | MIT. The paper states that "source code and pre-trained models" are distributed under the MIT licence. The repository's README mentions the licence only for the code, and questions about the weights there have no answer from the maintainers. |
| **Source** | https://github.com/deezer/spleeter; ONNX export: https://huggingface.co/csukuangfj/sherpa-onnx-spleeter-2stems-fp16 at commit `93ba771920ade509f8cbd6825b1a90856c797e08` |
| `vocals.fp16.onnx` | `24cef84aedcd1fe87c0b743ef3370ad34dc1fabf6c9014d6128a75a538c7b668` |
| `accompaniment.fp16.onnx` | `d14cea55793cc531a5875f5f4da08207d1c5ab9292e8e0099a104eecb014fcc0` |

**How Resona uses it.** Both networks estimate magnitudes up to 11 kHz; their ratio is a mask for the original spectrum. The separated voice is added back at +0.5…+6 dB. Stems are never exported.

**Verification.** `tests/test_models.py` mixes speech with synthetic music and requires more than 3 dB of separation, and almost no output when there is no voice. There is no comparison with the original TensorFlow implementation.

## Apollo

| | |
|---|---|
| **Task** | Restoration of lossy-compressed music, 44.1 kHz (used by *Bandwidth extension → AI*) |
| **Authors** | Kai Li, Yi Luo |
| **Paper** | *Apollo: Band-sequence Modeling for High-Quality Audio Restoration*, 2024 |
| **Licence** | CC BY-SA 4.0 (weights). Share-alike applies to modified versions of the weights, not to audio processed with them. Resona downloads the original file and does not redistribute it. |
| **Source** | https://github.com/JusperLee/Apollo; weights: https://huggingface.co/JusperLee/Apollo at commit `c68bd80fdd9c0d93d2f4a833cb154624f660a561` |
| `pytorch_model.bin` | `99d9af7f1ff20e63c393035513a655392818d66b4d7fc23d658175c1f15e8d76` (66,541,845 bytes) |

**How it runs without PyTorch.** `models/apollo_graph.onnx` describes the network without any weights (`scripts/build_apollo_graph.py` generates it). `models/torch_checkpoint.py` reads the tensors from the published checkpoint. It never runs code from the file: anything except tensors becomes an inert placeholder. ONNX Runtime then receives the tensors as external initializers.

**Verification** against the authors' PyTorch code: 94.0 dB match on CPU and DirectML, 73.1 dB on CUDA. `tests/fixtures/apollo_reference.npz` holds a short reference for CI.

**When it is used.** Measured as log-spectral distance on two songs, Apollo was clearly better than the input at 64 kbps, about equal at 128 kbps and worse at 192 kbps. Resona therefore runs it only when the audio is cut off below 17 kHz, and says so when it does not.

## Adding a model

1. Confirm the licence of both the **code** and the **weights**, and record them.
2. Add a `ModelSpec` to `worker/resona_worker/models/registry.py`. It needs a pinned URL, the archive SHA-256, the per-file SHA-256s, and a description that includes honest limitations.
3. Implement inference in `worker/resona_worker/models/`. Prefer ONNX Runtime. A PyTorch model must be optional and must not become a hard dependency of the core engine.
4. Add a regression test against the upstream implementation (see `tests/test_deepfilternet.py`) and an objective quality test.
5. Document it in this file and in the model table in [FEATURES.md](FEATURES.md), and mark it *experimental* until it is evaluated.

## Evaluated but not shipped

| Model | Why not yet |
|---|---|
| AudioSR (versatile audio super-resolution) | The weights are now marked Apache-2.0, so the licence is no longer the obstacle. They are 6.2 GB, need a separate PyTorch installation, and the package pins NumPy ≤ 1.23.5. |
| Demucs (htdemucs) | The code is MIT, but its author states that the weights are not covered by that licence and are provided only for scientific purposes. Spleeter is used instead. |
| HiFi-GAN-BWE / AP-BWE | Speech-only bandwidth extension; not suitable for music. |
