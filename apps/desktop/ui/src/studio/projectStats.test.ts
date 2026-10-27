// Self-asserting tests for projectStats — same convention as ./exportModel.test.ts.
// Run: node --experimental-strip-types src/studio/projectStats.test.ts
import { computeProjectStats, formatClipCount, formatMediaCount, formatProjectSummary } from './projectStats.ts';
import type { MediaDescriptor, TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

function assertEqual(actual: unknown, expected: unknown, what: string) {
  if (actual !== expected) throw new Error(`FAILED: ${what} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

const FLICKS_PER_SEC = 705600000;

function makeMedia(id: string, hasAudio: boolean): MediaDescriptor {
  return {
    id,
    original_path: `/media/${id}.mp4`,
    proxy_path: null,
    frame_rate: { num: 30, den: 1 },
    time_base: { num: 1, den: 30 },
    frame_count: 300,
    duration: { ticks: '300', time_base: { num: 1, den: 30 } },
    resolution: { width: 1920, height: 1080 },
    has_audio: hasAudio,
    dji_summary: null,
    srt_path: null,
  };
}

function makeClip(clipId: string, mediaId: string, start: number, duration: number, protected_ = false): TimelineClip {
  return {
    clip_id: clipId,
    media_id: mediaId,
    sequence_start: start,
    duration,
    source_in: { num: '0', den: '1' },
    source_out: { num: String(duration), den: '1' },
    protected: protected_,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
  };
}

// --- null / empty inputs ---
{
  const empty = computeProjectStats(null);
  assertEqual(empty.clipCount, 0, 'null project → clipCount 0');
  assertEqual(empty.totalDurationFlicks, 0, 'null project → duration 0');
  assertEqual(empty.uniqueMediaCount, 0, 'null project → media 0');
  assertEqual(empty.protectedClipCount, 0, 'null project → protected 0');
  assertEqual(empty.hasAudio, false, 'null project → hasAudio false');
}

{
  const empty = computeProjectStats({ timeline: { clips: [], pinned_ranges: [], source_rules: [] }, media: [] });
  assertEqual(empty.clipCount, 0, 'empty clips → clipCount 0');
  assertEqual(empty.totalDurationFlicks, 0, 'empty clips → duration 0');
}

// --- single clip ---
{
  const media = [makeMedia('m1', true)];
  const clips = [makeClip('c1', 'm1', 0, 5 * FLICKS_PER_SEC)];
  const stats = computeProjectStats({ timeline: { clips, pinned_ranges: [], source_rules: [] }, media });
  assertEqual(stats.clipCount, 1, 'single clip → clipCount 1');
  assertEqual(stats.totalDurationFlicks, 5 * FLICKS_PER_SEC, 'single clip → duration 5s');
  assertEqual(stats.uniqueMediaCount, 1, 'single clip → 1 unique media');
  assertEqual(stats.protectedClipCount, 0, 'single clip → 0 protected');
  assertEqual(stats.hasAudio, true, 'single clip with audio → hasAudio true');
}

// --- multiple clips, same media ---
{
  const media = [makeMedia('m1', false)];
  const clips = [
    makeClip('c1', 'm1', 0, 3 * FLICKS_PER_SEC),
    makeClip('c2', 'm1', 3 * FLICKS_PER_SEC, 2 * FLICKS_PER_SEC),
  ];
  const stats = computeProjectStats({ timeline: { clips, pinned_ranges: [], source_rules: [] }, media });
  assertEqual(stats.clipCount, 2, 'two clips → clipCount 2');
  assertEqual(stats.totalDurationFlicks, 5 * FLICKS_PER_SEC, 'contiguous clips → span 5s');
  assertEqual(stats.uniqueMediaCount, 1, 'same media → 1 unique');
  assertEqual(stats.hasAudio, false, 'no audio media → hasAudio false');
}

// --- multiple clips, different media, with gaps ---
{
  const media = [makeMedia('m1', true), makeMedia('m2', false)];
  const clips = [
    makeClip('c1', 'm1', 0, 2 * FLICKS_PER_SEC),
    makeClip('c2', 'm2', 5 * FLICKS_PER_SEC, 3 * FLICKS_PER_SEC),
  ];
  const stats = computeProjectStats({ timeline: { clips, pinned_ranges: [], source_rules: [] }, media });
  assertEqual(stats.clipCount, 2, 'gap clips → clipCount 2');
  assertEqual(stats.totalDurationFlicks, 8 * FLICKS_PER_SEC, 'gap clips → span = end - start = 8s');
  assertEqual(stats.uniqueMediaCount, 2, 'different media → 2 unique');
  assertEqual(stats.hasAudio, true, 'one audio media → hasAudio true');
}

// --- protected clips ---
{
  const media = [makeMedia('m1', false)];
  const clips = [
    makeClip('c1', 'm1', 0, FLICKS_PER_SEC, false),
    makeClip('c2', 'm1', FLICKS_PER_SEC, FLICKS_PER_SEC, true),
    makeClip('c3', 'm1', 2 * FLICKS_PER_SEC, FLICKS_PER_SEC, true),
  ];
  const stats = computeProjectStats({ timeline: { clips, pinned_ranges: [], source_rules: [] }, media });
  assertEqual(stats.protectedClipCount, 2, '2 protected → protectedClipCount 2');
}

// --- clips referencing media not in project.media (hasAudio stays false) ---
{
  const clips = [makeClip('c1', 'orphan', 0, FLICKS_PER_SEC)];
  const stats = computeProjectStats({ timeline: { clips, pinned_ranges: [], source_rules: [] }, media: [] });
  assertEqual(stats.hasAudio, false, 'orphan media → hasAudio false');
  assertEqual(stats.uniqueMediaCount, 1, 'orphan media still counts as unique');
}

// --- formatClipCount ---
assertEqual(formatClipCount(0), '0 clips', 'formatClipCount(0)');
assertEqual(formatClipCount(1), '1 clip', 'formatClipCount(1) singular');
assertEqual(formatClipCount(5), '5 clips', 'formatClipCount(5) plural');

// --- formatMediaCount ---
assertEqual(formatMediaCount(1), '1 source', 'formatMediaCount(1) singular');
assertEqual(formatMediaCount(3), '3 sources', 'formatMediaCount(3) plural');

// --- formatProjectSummary ---
{
  const empty = computeProjectStats(null);
  assertEqual(formatProjectSummary(empty, () => '00:00'), '', 'empty stats → empty summary');
}
{
  const stats = { clipCount: 3, totalDurationFlicks: 10 * FLICKS_PER_SEC, uniqueMediaCount: 2, protectedClipCount: 0, hasAudio: false };
  const summary = formatProjectSummary(stats, (f) => `${f / FLICKS_PER_SEC}s`);
  assertEqual(summary, '3 clips · 2 sources · 10s', 'summary with all sections');
}
{
  const stats = { clipCount: 1, totalDurationFlicks: 0, uniqueMediaCount: 0, protectedClipCount: 0, hasAudio: false };
  const summary = formatProjectSummary(stats, () => '0s');
  assertEqual(summary, '1 clip', 'summary with only clipCount');
}

console.log('projectStats.test.ts passed (17/17)');
