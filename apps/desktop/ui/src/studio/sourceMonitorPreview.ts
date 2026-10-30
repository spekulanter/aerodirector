// Source Monitor preview/transport model. Pure: the component supplies the host
// URL converter (Tauri convertFileSrc in native, identity otherwise) and keeps
// every edit/API path on the exact-rational helpers in ../api/time.ts. Video
// element currentTime is a presentation/seek value only — it never feeds the
// integer marks or the append request.
import type { EditRequest, MediaDescriptor } from '../bindings.ts';
import { frameToExactTime, type Rational } from '../api/time.ts';

export type SourcePreview =
  | { kind: 'video'; src: string; via: 'proxy' | 'original' }
  | { kind: 'placeholder'; label: string };

// Native mode previews the proxy when present, falling back to the original
// path; both go through the host converter. Browser demo mode and missing
// media/paths get a labeled placeholder and never touch the filesystem.
export function resolveSourcePreview(
  mode: 'native' | 'demo',
  media: Pick<MediaDescriptor, 'original_path' | 'proxy_path'> | null,
  toSrc: (path: string) => string,
): SourcePreview {
  if (mode !== 'native') {
    return { kind: 'placeholder', label: 'Browser demo — source preview is unavailable' };
  }
  if (!media) return { kind: 'placeholder', label: 'Select media in the Media Bin' };
  if (media.proxy_path) return { kind: 'video', src: toSrc(media.proxy_path), via: 'proxy' };
  if (media.original_path) return { kind: 'video', src: toSrc(media.original_path), via: 'original' };
  return { kind: 'placeholder', label: 'Media has no file path to preview' };
}

export function clampFrame(position: number, frameCount: number): number {
  const last = Math.max(0, frameCount - 1);
  if (!Number.isFinite(position)) return 0;
  return Math.min(last, Math.max(0, Math.trunc(position)));
}

export function stepFrame(position: number, delta: number, frameCount: number): number {
  return clampFrame((Number.isFinite(position) ? position : 0) + delta, frameCount);
}

// Presentation only: map video element seconds to a display frame.
export function frameFromVideoTime(seconds: number, rate: Rational, frameCount: number): number {
  if (!Number.isFinite(seconds) || seconds <= 0) return 0;
  return clampFrame(Math.round((seconds * Number(rate.num)) / Number(rate.den)), frameCount);
}

// Presentation only: map a frame index to video element seconds for seeking.
export function frameToVideoTime(frame: number, rate: Rational): number {
  const k = !Number.isFinite(frame) || frame < 0 ? 0 : Math.trunc(frame);
  return Number(BigInt(k) * rate.den) / Number(rate.num);
}

// The append request is byte-identical to the pre-preview wiring: exact
// rational source times from the integer marks, never from video currentTime.
export function sourceAppendRequest(
  clipId: string,
  mediaId: string,
  markIn: number,
  markOut: number,
  rate: Rational,
): EditRequest {
  return {
    type: 'append',
    clip_id: clipId,
    media_id: mediaId,
    source_in: frameToExactTime(BigInt(markIn), rate),
    source_out: frameToExactTime(BigInt(markOut) + 1n, rate),
  };
}

// Replace a clip's source so it starts at the in mark. The clip's own length
// decides where the source ends, so the out mark is not sent.
export function sourceReplaceRequest(
  clipId: string,
  mediaId: string,
  markIn: number,
  rate: Rational,
): EditRequest {
  return {
    type: 'replace_source',
    clip_id: clipId,
    media_id: mediaId,
    source_in: frameToExactTime(BigInt(markIn), rate),
  };
}

// Frame-based loop boundary check (specification / tests).
export function shouldLoopToStart(
  looping: boolean,
  markIn: number,
  markOut: number,
  currentFrame: number,
): boolean {
  return looping && markIn < markOut && currentFrame >= markOut;
}

// Time-domain loop boundary check for rAF-driven scheduling. Compares
// video.currentTime directly against the markOut boundary time, avoiding the
// frame rounding in frameFromVideoTime. Returns true when the playhead has
// reached or passed the out point during loop playback.
export function shouldLoopByVideoTime(
  looping: boolean,
  markIn: number,
  markOut: number,
  rate: Rational,
  videoTime: number,
): boolean {
  if (!looping || markIn >= markOut) return false;
  if (!Number.isFinite(videoTime) || videoTime < 0) return false;
  return videoTime >= frameToVideoTime(markOut, rate);
}
