import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { buildClosingTitleEditRequest, buildTitleEditRequest, hasVideoTitle } from './oneTapTitleIntegration.ts';
import type { TimelineClip } from '../bindings.ts';

describe('buildTitleEditRequest', () => {
  it('returns null for empty string', () => {
    assert.equal(buildTitleEditRequest(''), null);
  });

  it('returns null for whitespace-only string', () => {
    assert.equal(buildTitleEditRequest('   '), null);
  });

  it('returns add_title request for valid title', () => {
    const req = buildTitleEditRequest('My Vacation');
    assert.notEqual(req, null);
    assert.equal(req!.type, 'add_title');
    assert.equal(req!.text, 'My Vacation');
    assert.equal(req!.at, 0);
    assert.equal(req!.duration, 5 * 705_600_000);
    assert.ok(req!.clip_id.startsWith('clp_'));
  });

  it('trims whitespace from title text', () => {
    const req = buildTitleEditRequest('  Hello World  ');
    assert.notEqual(req, null);
    assert.equal(req!.text, 'Hello World');
  });

  it('generates clip_id with correct format', () => {
    const req = buildTitleEditRequest('Test Title');
    assert.notEqual(req, null);
    // clip_id should start with 'clp_' followed by 16 hex characters
    assert.match(req!.clip_id, /^clp_[0-9a-f]{16}$/);
  });

  it('sets duration to exactly 5 flicks-seconds', () => {
    const req = buildTitleEditRequest('Test');
    assert.notEqual(req, null);
    // 5 seconds * 705_600_000 flicks/second
    assert.equal(req!.duration, 3_528_000_000);
  });
});

describe('buildClosingTitleEditRequest', () => {
  const clip = (id: string, start: number, dur: number): TimelineClip => ({
    clip_id: id,
    media_id: `m_${id}`,
    sequence_start: start,
    duration: dur,
    source_in: { num: '0', den: '1' },
    source_out: { num: String(dur), den: '1' },
    protected: false,
    audio_gain_db: 0,
    audio_fade_in: 0,
    audio_fade_out: 0,
    transition_in_frames: 0,
  });

  it('returns null for empty closing text', () => {
    const clips = [clip('a', 0, 1000)];
    assert.equal(buildClosingTitleEditRequest(clips, ''), null);
  });

  it('returns null for whitespace-only closing text', () => {
    const clips = [clip('a', 0, 1000)];
    assert.equal(buildClosingTitleEditRequest(clips, '   '), null);
  });

  it('returns null when clips array is empty', () => {
    assert.equal(buildClosingTitleEditRequest([], 'Thanks for watching'), null);
  });

  it('places closing card at end of single clip', () => {
    const clips = [clip('a', 0, 5_000_000)];
    const req = buildClosingTitleEditRequest(clips, 'The End');
    assert.notEqual(req, null);
    assert.equal(req!.type, 'add_title');
    assert.equal(req!.text, 'The End');
    assert.equal(req!.at, 5_000_000);
    assert.equal(req!.duration, 5 * 705_600_000);
  });

  it('derives end position from max(sequence_start + duration) across clips', () => {
    const clips = [
      clip('a', 0, 3_000_000),
      clip('b', 2_000_000, 4_000_000),
      clip('c', 5_000_000, 2_500_000),
    ];
    const req = buildClosingTitleEditRequest(clips, 'Fin');
    assert.notEqual(req, null);
    // max(0+3M, 2M+4M, 5M+2.5M) = max(3M, 6M, 7.5M) = 7_500_000
    assert.equal(req!.at, 7_500_000);
  });

  it('trims whitespace from closing text', () => {
    const clips = [clip('a', 0, 1000)];
    const req = buildClosingTitleEditRequest(clips, '  Goodbye  ');
    assert.notEqual(req, null);
    assert.equal(req!.text, 'Goodbye');
  });

  it('generates clip_id with correct format', () => {
    const clips = [clip('a', 0, 1000)];
    const req = buildClosingTitleEditRequest(clips, 'End');
    assert.notEqual(req, null);
    assert.match(req!.clip_id, /^clp_[0-9a-f]{16}$/);
  });
});

describe('hasVideoTitle', () => {
  it('returns false for empty string', () => {
    assert.equal(hasVideoTitle(''), false);
  });

  it('returns false for whitespace-only string', () => {
    assert.equal(hasVideoTitle('   '), false);
  });

  it('returns true for non-empty title', () => {
    assert.equal(hasVideoTitle('My Title'), true);
  });

  it('returns true for title with surrounding whitespace', () => {
    assert.equal(hasVideoTitle('  Hello  '), true);
  });
});
