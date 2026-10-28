import { describe, it } from 'node:test';
import assert from 'node:assert';
import { isAudioOnlyClip, parseWavPeaks, waveformSvgPath } from './waveformModel.ts';
import type { MediaDescriptor, TimelineClip } from '../bindings.ts';

function makeClip(overrides: Partial<TimelineClip> = {}): TimelineClip {
  return {
    clip_id: 'clp_001',
    media_id: 'm1',
    sequence_start: 0,
    duration: 10000000,
    source_in: { num: '0', den: '1' },
    source_out: { num: '1', den: '1' },
    protected: false,
    ...overrides,
  };
}

function makeMedia(overrides: Partial<MediaDescriptor> = {}): MediaDescriptor {
  return {
    id: 'm1',
    original_path: '/test/clip.mp4',
    proxy_path: null,
    frame_rate: { num: 30, den: 1 },
    time_base: { num: 30, den: 1 },
    frame_count: 300,
    duration: { ticks: '300', time_base: { num: 30, den: 1 } },
    resolution: { width: 1920, height: 1080 },
    has_audio: true,
    dji_summary: null,
    srt_path: null,
    ...overrides,
  };
}

function makeAudioMedia(overrides: Partial<MediaDescriptor> = {}): MediaDescriptor {
  return makeMedia({
    frame_count: 0,
    resolution: { width: 0, height: 0 },
    has_audio: true,
    original_path: '/test/audio.wav',
    ...overrides,
  });
}

describe('isAudioOnlyClip', () => {
  it('returns true for clip with audio-only media (frame_count=0, has_audio=true)', () => {
    const clip = makeClip({ media_id: 'a1' });
    const media = [makeAudioMedia({ id: 'a1' })];
    assert.strictEqual(isAudioOnlyClip(clip, media), true);
  });

  it('returns false for clip with video media (frame_count>0)', () => {
    const clip = makeClip({ media_id: 'v1' });
    const media = [makeMedia({ id: 'v1', frame_count: 300 })];
    assert.strictEqual(isAudioOnlyClip(clip, media), false);
  });

  it('returns false when media is not found in the list', () => {
    const clip = makeClip({ media_id: 'missing' });
    const media = [makeMedia({ id: 'v1' })];
    assert.strictEqual(isAudioOnlyClip(clip, media), false);
  });

  it('returns false for media with has_audio=false and frame_count=0', () => {
    const clip = makeClip({ media_id: 'x1' });
    const media = [makeMedia({ id: 'x1', frame_count: 0, has_audio: false })];
    assert.strictEqual(isAudioOnlyClip(clip, media), false);
  });

  it('handles mixed video and audio media correctly', () => {
    const videoClip = makeClip({ clip_id: 'c1', media_id: 'v1' });
    const audioClip = makeClip({ clip_id: 'c2', media_id: 'a1' });
    const media = [
      makeMedia({ id: 'v1', frame_count: 300 }),
      makeAudioMedia({ id: 'a1' }),
    ];
    assert.strictEqual(isAudioOnlyClip(videoClip, media), false);
    assert.strictEqual(isAudioOnlyClip(audioClip, media), true);
  });
});

function buildWavBuffer(samples: Int16Array, channels: number = 1, sampleRate: number = 48000): ArrayBuffer {
  const bytesPerSample = 2;
  const dataSize = samples.length * bytesPerSample;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  // RIFF header
  view.setUint32(0, 0x52494646, false); // "RIFF"
  view.setUint32(4, 36 + dataSize, true); // file size - 8
  view.setUint32(8, 0x57415645, false); // "WAVE"

  // fmt chunk
  view.setUint32(12, 0x666d7420, false); // "fmt "
  view.setUint32(16, 16, true); // chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * channels * bytesPerSample, true); // byte rate
  view.setUint16(32, channels * bytesPerSample, true); // block align
  view.setUint16(34, 16, true); // bits per sample

  // data chunk
  view.setUint32(36, 0x64617461, false); // "data"
  view.setUint32(40, dataSize, true);

  for (let i = 0; i < samples.length; i++) {
    view.setInt16(44 + i * bytesPerSample, samples[i], true);
  }

  return buffer;
}

describe('parseWavPeaks', () => {
  it('returns empty array for non-WAV data', () => {
    const buf = new ArrayBuffer(64);
    assert.deepStrictEqual(parseWavPeaks(buf, 10), []);
  });

  it('returns empty array for too-small buffer', () => {
    assert.deepStrictEqual(parseWavPeaks(new ArrayBuffer(4), 10), []);
  });

  it('extracts peaks from a silent WAV (all zeros)', () => {
    const samples = new Int16Array(480); // 10ms at 48kHz
    const buf = buildWavBuffer(samples);
    const peaks = parseWavPeaks(buf, 4);
    assert.strictEqual(peaks.length, 4);
    assert.ok(peaks.every((p) => p === 0));
  });

  it('extracts peaks from a full-scale WAV', () => {
    const samples = new Int16Array(480);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = i % 2 === 0 ? 32767 : -32768;
    }
    const buf = buildWavBuffer(samples);
    const peaks = parseWavPeaks(buf, 4);
    assert.strictEqual(peaks.length, 4);
    assert.ok(peaks.every((p) => p > 0.9 && p <= 1));
  });

  it('returns correct number of buckets', () => {
    const samples = new Int16Array(4800);
    const buf = buildWavBuffer(samples);
    const peaks = parseWavPeaks(buf, 10);
    assert.strictEqual(peaks.length, 10);
  });

  it('caps buckets at total frame count', () => {
    const samples = new Int16Array(4); // very short
    const buf = buildWavBuffer(samples);
    const peaks = parseWavPeaks(buf, 100);
    assert.ok(peaks.length <= 4);
  });

  it('handles stereo WAV (2 channels)', () => {
    const samples = new Int16Array(960); // 480 frames * 2 channels
    for (let i = 0; i < samples.length; i += 2) {
      samples[i] = 16384; // left
      samples[i + 1] = -16384; // right
    }
    const buf = buildWavBuffer(samples, 2);
    const peaks = parseWavPeaks(buf, 4);
    assert.strictEqual(peaks.length, 4);
    assert.ok(peaks.every((p) => p > 0.4 && p <= 0.6));
  });

  it('peak values are normalized between 0 and 1', () => {
    const samples = new Int16Array(480);
    for (let i = 0; i < samples.length; i++) {
      samples[i] = Math.sin(i * 0.1) * 10000;
    }
    const buf = buildWavBuffer(samples);
    const peaks = parseWavPeaks(buf, 8);
    assert.ok(peaks.every((p) => p >= 0 && p <= 1));
  });
});

describe('waveformSvgPath', () => {
  it('returns empty string for empty peaks', () => {
    assert.strictEqual(waveformSvgPath([], 100, 50), '');
  });

  it('returns empty string for zero dimensions', () => {
    assert.strictEqual(waveformSvgPath([0.5], 0, 50), '');
    assert.strictEqual(waveformSvgPath([0.5], 100, 0), '');
  });

  it('generates a closed path (starts with M, ends with Z)', () => {
    const path = waveformSvgPath([0.5, 0.8, 0.3], 100, 50);
    assert.ok(path.startsWith('M0,25'));
    assert.ok(path.endsWith('Z'));
  });

  it('silent peaks produce a flat line at center', () => {
    const path = waveformSvgPath([0, 0, 0], 100, 50);
    // All peaks are 0, so top and bottom edges should both be at mid (25)
    assert.ok(path.includes('L0.0,25.0'));
  });

  it('full peaks reach near the top and bottom edges', () => {
    const path = waveformSvgPath([1.0], 100, 50);
    // Peak of 1.0 at mid=25: top at 25-25=0, bottom at 25+25=50
    assert.ok(path.includes('0.0,0.0'));
    assert.ok(path.includes('0.0,50.0'));
  });

  it('path contains both upper and lower contour points', () => {
    const path = waveformSvgPath([0.5, 0.8], 200, 40);
    // mid = 20; upper: 20-10=10, 20-16=4; lower: 20+10=30, 20+16=36
    assert.ok(path.includes('10.0')); // upper y for peak 0.5
    assert.ok(path.includes('30.0')); // lower y for peak 0.5
  });
});
