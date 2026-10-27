// Pure timecode string parser. Converts SMPTE-style timecode strings into
// total frame counts at a given frame rate (integer or fractional).
// Framework-free so it can be unit tested with `node --test` (same convention
// as other studio models).
//
// Supported formats:
//   HH:MM:SS:FF  — hours, minutes, seconds, frames (full SMPTE)
//   MM:SS:FF     — minutes, seconds, frames
//   HH:MM:SS     — hours, minutes, seconds (no sub-frame part)
//   MM:SS        — minutes, seconds
//   SS           — seconds only
//
// Only ':' separator is accepted. Semicolon ';' (SMPTE drop-frame notation)
// is explicitly rejected — drop-frame logic is not implemented.
// Leading/trailing whitespace is trimmed. Returns null for any input that does
// not match a supported format, has out-of-range fields, or would overflow
// safe integer bounds.
//
// For fractional frame rates (29.97, 59.94), the nominal integer rate
// (Math.round(fps)) is used for timecode frame bounds. The output is frame
// count at nominal rate; callers can convert to elapsed time using real fps.

export function parseTimecode(input: string, fps: number): number | null {
  if (!Number.isFinite(fps) || fps <= 0) return null;

  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  // Reject semicolon separator (drop-frame notation) explicitly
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

  // Use nominal integer rate for timecode frame bounds (e.g., 29.97 → 30)
  const nominalFps = Math.round(fps);
  if (minutes >= 60 || seconds >= 60 || frames >= nominalFps) return null;

  // Compute total seconds with overflow checks at each step
  const hoursInSeconds = hours * 3600;
  if (!Number.isSafeInteger(hoursInSeconds)) return null;

  const minutesInSeconds = minutes * 60;
  const totalSeconds = hoursInSeconds + minutesInSeconds + seconds;
  if (!Number.isSafeInteger(totalSeconds)) return null;

  const result = totalSeconds * nominalFps + frames;

  // Reject overflow beyond safe integer bounds
  if (!Number.isSafeInteger(result)) return null;

  return result;
}
