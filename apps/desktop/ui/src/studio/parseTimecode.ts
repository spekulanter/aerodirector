// Pure timecode string parser. Converts SMPTE-style timecode strings into
// total frame counts at a given integer frame rate. Framework-free so it can
// be unit tested with `node --test` (same convention as other studio models).
//
// Supported formats:
//   HH:MM:SS:FF  — hours, minutes, seconds, frames (full SMPTE)
//   MM:SS:FF     — minutes, seconds, frames
//   HH:MM:SS     — hours, minutes, seconds (no sub-frame part)
//   MM:SS        — minutes, seconds
//   SS           — seconds only
//
// Separators: colon ':', semicolon ';', and dot '.' are all accepted and may
// be mixed. Semicolon is SMPTE drop-frame notation; dot is a convenience
// alias. Leading/trailing whitespace is trimmed. Returns null for any input
// that does not match a supported format, has out-of-range fields, or uses
// an fps where Math.round(fps) < 1 (sub-integer frame rates are rejected).

export function parseTimecode(input: string, fps: number): number | null {
  if (!Number.isFinite(fps) || fps <= 0) return null;
  if (Math.round(fps) < 1) return null;

  const trimmed = input.trim();
  if (trimmed.length === 0) return null;

  const parts = trimmed.split(/[:;.]/);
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

  if (minutes >= 60 || seconds >= 60 || frames >= fps) return null;

  const totalSeconds = hours * 3600 + minutes * 60 + seconds;
  return totalSeconds * fps + frames;
}
