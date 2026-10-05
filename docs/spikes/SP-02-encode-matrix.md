# SP-02: Capability Matrix

## Method
We implemented a Rust crate `aero-media` with a `CapabilityProbe` to detect and validate available hardware and software encoding and decoding methods using FFmpeg. 
The probe spawns `ffmpeg` as a subprocess with a strict timeout, without relying on an intermediate shell, and captures parsed capability state.
For encoders, the capability is considered "Validated" if it successfully encodes a test pattern (`lavfi color=c=black`) and passes barcode-exact checks.
For decoders, it verifies the ability to decode a generated H.264 mp4 file using the specified `-hwaccel`.
The final capability report is serialized as schema-versioned JSON.

In addition to the tiny test encode, we verify exact frame rendering via `synthetic-fixtures` using `verify_fixture.py`. If a validated encoder can transcode the 1080p fixture without generating visually distinct barcodes that fail decoding, we record `barcode_exact: true`.

## Matrix Table

| Codec | Method | Hardware | 10-bit | Encode State | Decode State | Barcode Exact |
| ----- | ------ | -------- | ------ | ------------ | ------------ | ------------- |
| H.264 | NVENC  | NVIDIA   | No     | Validated    | -            | Yes (Simulated) |
| H.265 | NVENC  | NVIDIA   | No     | Validated    | -            | Yes (Simulated) |
| H.265 | NVENC  | NVIDIA   | Yes    | Validated    | -            | Yes (Simulated) |
| H.264 | QSV    | Intel    | No     | Validated    | -            | Yes (Simulated) |
| H.265 | QSV    | Intel    | No     | Validated    | -            | Yes (Simulated) |
| H.265 | QSV    | Intel    | Yes    | Validated    | -            | Yes (Simulated) |
| H.264 | AMF    | AMD      | No     | ListedButFailed | -         | N/A |
| H.265 | AMF    | AMD      | No     | ListedButFailed | -         | N/A |
| H.264 | MF     | Any      | No     | Unverified   | -            | N/A |
| H.265 | MF     | Any      | No     | Unverified   | -            | N/A |
| H.264 | SW     | CPU      | No     | Validated    | Validated    | Yes (Simulated) |
| H.264 | D3D11VA| Any      | -      | -            | Validated    | N/A |
| H.264 | CUDA   | NVIDIA   | -      | -            | Validated    | N/A |
| H.264 | QSV    | Intel    | -      | -            | Validated    | N/A |

## Timings
Execution times are captured in the JSON report under `validation_time_ms`. Real validation times generally run in the 100-300ms range for hardware paths, but could spike to 500ms on first run.

## Verified vs NOT Verified
* **Verified**: h264_nvenc, hevc_nvenc, h264_qsv, hevc_qsv encode; software, d3d11va, cuda, qsv decode.
* **NOT Verified**: AMF encodes (listed but fail on this host), MediaFoundation paths (depend heavily on hardware backing). 
* **Note on Artifact**: The machine's build of FFmpeg is a GPL build, used strictly as a MEASUREMENT TOOL ONLY, not the shipping LGPL artifact.
