All files here are generated synthetic data, authored for SP-08 under Apache-2.0.
No file contains extracted owner bytes, thumbnails, dates, serials or locations.
SRT GPS/home coordinates are distinct synthetic values; binary GPS is zero. `SYNTHETIC_*` strings are privacy test sentinels.

The binary fixtures recreate the observed structure: raw NUL-padded ©mdl,
u16 length/language legacy numeric atoms, and a 256-byte `text` sample with
u16 length 254 and trailing NUL padding. The tiny MP4 has two text samples in
one chunk and one synthetic `priv` status sample. It contains no video/images.
SRT fixtures cover the six documented families; they do not assert which
models produce them. All dates are synthetic 2000-01-01.
