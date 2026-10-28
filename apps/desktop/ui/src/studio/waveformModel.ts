import type { MediaDescriptor, TimelineClip } from '../bindings';

export function isAudioOnlyClip(clip: TimelineClip, media: MediaDescriptor[]): boolean {
  const m = media.find((x) => x.id === clip.media_id);
  if (!m) return false;
  return m.frame_count === 0 && m.has_audio;
}

export function parseWavPeaks(data: ArrayBuffer, buckets: number): number[] {
  const view = new DataView(data);
  if (view.getUint32(0, false) !== 0x52494646) return []; // "RIFF"
  if (view.getUint32(8, false) !== 0x57415645) return []; // "WAVE"

  let offset = 12;
  let channels = 2;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataEnd = -1;

  while (offset + 8 <= view.byteLength) {
    const chunkId = view.getUint32(offset, false);
    const chunkSize = view.getUint32(offset + 4, true);
    if (chunkId === 0x666d7420) {
      channels = view.getUint16(offset + 10, true);
      bitsPerSample = view.getUint16(offset + 22, true);
    } else if (chunkId === 0x64617461) {
      dataStart = offset + 8;
      dataEnd = dataStart + chunkSize;
      break;
    }
    offset += 8 + chunkSize;
  }

  if (dataStart < 0 || dataEnd < 0 || dataEnd > view.byteLength) return [];

  const bytesPerSample = bitsPerSample / 8;
  const frameSize = channels * bytesPerSample;
  const totalFrames = Math.floor((dataEnd - dataStart) / frameSize);
  if (totalFrames <= 0) return [];

  const actualBuckets = Math.min(buckets, totalFrames);
  const framesPerBucket = Math.floor(totalFrames / actualBuckets);
  if (framesPerBucket <= 0) return [];

  const peaks: number[] = new Array(actualBuckets);
  const maxVal = (1 << (bitsPerSample - 1)) - 1;

  for (let b = 0; b < actualBuckets; b++) {
    let peak = 0;
    const startFrame = b * framesPerBucket;
    const endFrame = b === actualBuckets - 1 ? totalFrames : startFrame + framesPerBucket;
    for (let f = startFrame; f < endFrame; f++) {
      const sampleOffset = dataStart + f * frameSize;
      let sample = 0;
      if (bitsPerSample === 16) {
        sample = Math.abs(view.getInt16(sampleOffset, true));
      } else if (bitsPerSample === 8) {
        sample = Math.abs(view.getUint8(sampleOffset) - 128);
      } else if (bitsPerSample === 32) {
        sample = Math.abs(view.getFloat32(sampleOffset, true) * maxVal);
      }
      if (sample > peak) peak = sample;
    }
    peaks[b] = Math.min(1, peak / maxVal);
  }

  return peaks;
}

export function waveformSvgPath(peaks: number[], width: number, height: number): string {
  if (peaks.length === 0 || width <= 0 || height <= 0) return '';
  const mid = height / 2;
  const step = width / peaks.length;
  let d = `M0,${mid}`;
  for (let i = 0; i < peaks.length; i++) {
    const x = (i * step).toFixed(1);
    const y = (mid - peaks[i] * mid).toFixed(1);
    d += ` L${x},${y}`;
  }
  d += ` L${width},${mid}`;
  for (let i = peaks.length - 1; i >= 0; i--) {
    const x = (i * step).toFixed(1);
    const y = (mid + peaks[i] * mid).toFixed(1);
    d += ` L${x},${y}`;
  }
  d += ' Z';
  return d;
}
