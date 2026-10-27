// Pure timecode string parser. Converts SMPTE-style timecode strings into
// total frame counts at a given frame rate. Framework-free so it can be
// unit tested with `node --test` (same convention as other studio models).
//
// Supported formats:
//   HH:MM:SS:FF  — hours, minutes, seconds, frames (full SMPTE)
//   MM:SS:FF     — minutes, seconds, frames
//   HH:MM:SS     — hours, minutes, seconds (no sub-frame part)
//   MM:SS        — minutes, seconds
//   SS           — seconds only
//
// Accepted separators: colon ':' and dot '.'. They are treated as equivalent
// and may be mixed within a single timecode string.
//
// Rejected: semicolon ';' (SMPTE drop-frame notation). True drop-frame
// conversion requires a different calculation (skipping frame counts 0–1 at
// the start of each minute except every 10th minute). Since this is not
// implemented, any input containing ';' is rejected rather than silently
// parsed as non-drop-frame arithmetic.
//
// FPS contract: fps must be a finite number >= 1. Sub-integer rates (e.g.
// 0.5) are rejected because timecode output must represent integer frame
// counts. Non-integer rates like 29.97 are accepted and use the nominal
// integer FPS (ceil(fps)) for frame arithmetic, consistent with SMPTE
// non-drop-frame timecode convention and the formatFrameTimecode/formatSeqTime
// formatters. For example, 29.97 fps uses nominal 30 fps, so 1 second = 30
// frames.
//
// Output safety: the computed total frame count is checked with
// Number.isFinite and Number.isSafeInteger. Inputs producing results beyond
// Number.MAX_SAFE_INTEGER (≈ 9.007 × 10¹⁵) return null to prevent silent
// precision loss.
//
// Leading/trailing whitespace is trimmed. Returns null for any input that
// does not match a supported format, has out-of-range fields, violates the
// separator or fps constraints, or produces an unsafe output value.

export function parseTimecode(input: string, fps: number): number | null {
  if (!Number.isFinite(fps) || fps < 1) return null;

  // For fractional frame rates (e.g. 29.97, 59.94), use the nominal integer
  // FPS (ceil(fps)) for timecode frame arithmetic. This matches the SMPTE
  // non-drop-frame convention and is consistent with formatFrameTimecode and
  // formatSeqTime, which both use ceil(num/den) as the timecode base.
  // Example: 29.97 fps → nominal 30 fps, so 1 second = 30 frames.
  const nominalFps = Math.ceil(fps);

  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  if (trimmed.includes(';')) return null;

  const parts = trimmed.split(/[:.]/);
  if (parts.length < 1 || parts.length > 4) return null;

  const nums: number[] = [];
  for (const p of parts) {
    if (p.length === 0) return null;
    if (!/^\d+$/.test(p)) return null;
    const n = Number(p);
    if (!Number.isFinite(n)) return null;
    nums.push(n);
  }

  let hours = 0;
  let minutes = 0;
  let seconds = 0;
  let frames = 0;

  switch (nums.length) {
    case 1:
      seconds = nums[0];
      break;
    case 2:
      minutes = nums[0];
      seconds = nums[1];
      break;
    case 3:
      hours = nums[0];
      minutes = nums[1];
      seconds = nums[2];
      break;
    case 4:
      hours = nums[0];
      minutes = nums[1];
      seconds = nums[2];
      frames = nums[3];
      break;
  }

  if (minutes >= 60 || seconds >= 60 || frames >= nominalFps) return null;

  const totalSeconds = hours * 3600 + minutes * 60 + seconds;
  const totalFrames = totalSeconds * nominalFps + frames;

  if (!Number.isFinite(totalFrames) || !Number.isSafeInteger(totalFrames)) return null;

  return totalFrames;
}
