import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildClosingTitleEditRequests,
  buildTitleEditRequests,
  hasVideoTitle,
  titleThemeLabel,
  titleThemeToStyle,
} from './oneTapTitleIntegration.ts';
import type { OneTapTitleTheme } from './oneTapTitleIntegration.ts';
import type { TimelineClip } from '../bindings.ts';

describe('titleThemeToStyle', () => {
  it('returns centered style for centered theme', () => {
    const style = titleThemeToStyle('centered');
    assert.equal(style.font_size, 48);
    assert.equal(style.color, 'ffffff');
    assert.equal(style.align_x, 'center');
    assert.equal(style.align_y, 'center');
  });

  it('returns lower-third style for lower_third theme', () => {
    const style = titleThemeToStyle('lower_third');
    assert.equal(style.font_size, 36);
    assert.equal(style.color, 'ffffff');
    assert.equal(style.align_x, 'center');
    assert.equal(style.align_y, 'bottom');
  });

  it('returns bold style for bold theme', () => {
    const style = titleThemeToStyle('bold');
    assert.equal(style.font_size, 72);
    assert.equal(style.color, 'ffffff');
    assert.equal(style.align_x, 'center');
    assert.equal(style.align_y, 'center');
  });

  it('covers all theme variants without throwing', () => {
    const themes: OneTapTitleTheme[] = ['centered', 'lower_third', 'bold'];
    for (const t of themes) {
      const s = titleThemeToStyle(t);
      assert.ok(s.font_size >= 12 && s.font_size <= 200);
      assert.ok(s.color.length > 0);
    }
  });
});

describe('titleThemeLabel', () => {
  it('returns human-readable label for each theme', () => {
    assert.equal(titleThemeLabel('centered'), 'Centered');
    assert.equal(titleThemeLabel('lower_third'), 'Lower Third');
    assert.equal(titleThemeLabel('bold'), 'Bold');
  });
});

describe('buildTitleEditRequests', () => {
  it('returns empty array for empty string', () => {
    assert.deepEqual(buildTitleEditRequests(''), []);
  });

  it('returns empty array for whitespace-only string', () => {
    assert.deepEqual(buildTitleEditRequests('   '), []);
  });

  it('returns add_title + set_title_style for valid title', () => {
    const reqs = buildTitleEditRequests('My Vacation');
    assert.equal(reqs.length, 2);
    assert.equal(reqs[0].type, 'add_title');
    assert.equal(reqs[1].type, 'set_title_style');
  });

  it('add_title has correct fields', () => {
    const reqs = buildTitleEditRequests('My Vacation');
    const add = reqs[0] as { type: string; clip_id: string; text: string; at: number; duration: number };
    assert.equal(add.text, 'My Vacation');
    assert.equal(add.at, 0);
    assert.equal(add.duration, 5 * 705_600_000);
    assert.ok(add.clip_id.startsWith('clp_'));
  });

  it('set_title_style references same clip_id as add_title', () => {
    const reqs = buildTitleEditRequests('Test');
    const add = reqs[0] as { clip_id: string };
    const style = reqs[1] as { clip_id: string };
    assert.equal(style.clip_id, add.clip_id);
  });

  it('default theme is centered', () => {
    const reqs = buildTitleEditRequests('Test');
    const styleReq = reqs[1] as { type: string; style: { font_size: number; align_x: string; align_y: string } };
    assert.equal(styleReq.style.font_size, 48);
    assert.equal(styleReq.style.align_x, 'center');
    assert.equal(styleReq.style.align_y, 'center');
  });

  it('applies lower_third theme style', () => {
    const reqs = buildTitleEditRequests('Test', 'lower_third');
    const styleReq = reqs[1] as { type: string; style: { font_size: number; align_y: string } };
    assert.equal(styleReq.style.font_size, 36);
    assert.equal(styleReq.style.align_y, 'bottom');
  });

  it('applies bold theme style', () => {
    const reqs = buildTitleEditRequests('Test', 'bold');
    const styleReq = reqs[1] as { type: string; style: { font_size: number } };
    assert.equal(styleReq.style.font_size, 72);
  });

  it('trims whitespace from title text', () => {
    const reqs = buildTitleEditRequests('  Hello World  ');
    const add = reqs[0] as { text: string };
    assert.equal(add.text, 'Hello World');
  });

  it('generates clip_id with correct format', () => {
    const reqs = buildTitleEditRequests('Test Title');
    const add = reqs[0] as { clip_id: string };
    assert.match(add.clip_id, /^clp_[0-9a-f]{16}$/);
  });

  it('sets duration to exactly 5 flicks-seconds', () => {
    const reqs = buildTitleEditRequests('Test');
    const add = reqs[0] as { duration: number };
    assert.equal(add.duration, 3_528_000_000);
  });
});

describe('buildClosingTitleEditRequests', () => {
  const mkClip = (id: string, start: number, dur: number): TimelineClip => ({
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

  it('returns empty array for empty closing text', () => {
    const clips = [mkClip('a', 0, 1000)];
    assert.deepEqual(buildClosingTitleEditRequests(clips, ''), []);
  });

  it('returns empty array for whitespace-only closing text', () => {
    const clips = [mkClip('a', 0, 1000)];
    assert.deepEqual(buildClosingTitleEditRequests(clips, '   '), []);
  });

  it('returns empty array when clips array is empty', () => {
    assert.deepEqual(buildClosingTitleEditRequests([], 'Thanks for watching'), []);
  });

  it('returns add_title + set_title_style for valid closing text', () => {
    const clips = [mkClip('a', 0, 5_000_000)];
    const reqs = buildClosingTitleEditRequests(clips, 'The End');
    assert.equal(reqs.length, 2);
    assert.equal(reqs[0].type, 'add_title');
    assert.equal(reqs[1].type, 'set_title_style');
  });

  it('places closing card at end of single clip', () => {
    const clips = [mkClip('a', 0, 5_000_000)];
    const reqs = buildClosingTitleEditRequests(clips, 'The End');
    const add = reqs[0] as { type: string; text: string; at: number; duration: number };
    assert.equal(add.text, 'The End');
    assert.equal(add.at, 5_000_000);
    assert.equal(add.duration, 5 * 705_600_000);
  });

  it('derives end position from max(sequence_start + duration) across clips', () => {
    const clips = [
      mkClip('a', 0, 3_000_000),
      mkClip('b', 2_000_000, 4_000_000),
      mkClip('c', 5_000_000, 2_500_000),
    ];
    const reqs = buildClosingTitleEditRequests(clips, 'Fin');
    const add = reqs[0] as { at: number };
    // max(0+3M, 2M+4M, 5M+2.5M) = max(3M, 6M, 7.5M) = 7_500_000
    assert.equal(add.at, 7_500_000);
  });

  it('set_title_style references same clip_id as add_title', () => {
    const clips = [mkClip('a', 0, 1000)];
    const reqs = buildClosingTitleEditRequests(clips, 'End');
    const add = reqs[0] as { clip_id: string };
    const style = reqs[1] as { clip_id: string };
    assert.equal(style.clip_id, add.clip_id);
  });

  it('applies chosen theme to closing card', () => {
    const clips = [mkClip('a', 0, 1000)];
    const reqs = buildClosingTitleEditRequests(clips, 'End', 'bold');
    const styleReq = reqs[1] as { style: { font_size: number } };
    assert.equal(styleReq.style.font_size, 72);
  });

  it('default theme is centered for closing card', () => {
    const clips = [mkClip('a', 0, 1000)];
    const reqs = buildClosingTitleEditRequests(clips, 'End');
    const styleReq = reqs[1] as { style: { font_size: number; align_x: string; align_y: string } };
    assert.equal(styleReq.style.font_size, 48);
    assert.equal(styleReq.style.align_x, 'center');
    assert.equal(styleReq.style.align_y, 'center');
  });

  it('trims whitespace from closing text', () => {
    const clips = [mkClip('a', 0, 1000)];
    const reqs = buildClosingTitleEditRequests(clips, '  Goodbye  ');
    const add = reqs[0] as { text: string };
    assert.equal(add.text, 'Goodbye');
  });

  it('generates clip_id with correct format', () => {
    const clips = [mkClip('a', 0, 1000)];
    const reqs = buildClosingTitleEditRequests(clips, 'End');
    const add = reqs[0] as { clip_id: string };
    assert.match(add.clip_id, /^clp_[0-9a-f]{16}$/);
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
