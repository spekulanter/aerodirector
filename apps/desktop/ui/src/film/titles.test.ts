import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { addTitle } from './edit.ts';
import type { Clip, Film, Video } from './model.ts';
import { allDays, COLORS, daysText, filmedTexts, FONTS, isFontName, THEMES } from './titles.ts';
import { NO_ADJUST } from '../player/grade.ts';

const rate = { num: 30, den: 1 };
const videos: Video[] = ['2026-08-14', '2026-08-15'].map((filmed, i) => ({
  id: i + 1, name: `${i}.mp4`, role: 'footage', rate, frames: 900, width: 3840, height: 2160, url: null, filmed,
}));
const film: Film = {
  name: 'Skúška',
  rate,
  clips: videos.map(({ id }): Clip => ({
    id: `c${id}`, video: id, shot: null, from: 60, frames: 60, percent: 100, ramp: 'none', motion: 'none', effect: 'none',
    transition: 'none', transitionFrames: 0, look: 'none', adjust: NO_ADJUST, protected: false,
  })),
  titles: [],
  music: null,
  sounds: [], graphics: [],
  style: { look: 'none', strength: 100, adjust: NO_ADJUST, grain: 0, vignette: 0, bars: 'none', fadeIn: 0, fadeOut: 0 },
};

test('days read the way people write them', () => {
  assert.equal(daysText([]), null);
  assert.equal(daysText(['2026-04-12', '2026-04-12']), '12. apríla 2026');
  assert.equal(daysText(['2026-08-15', '2026-08-14']), 'august 2026');
  assert.equal(daysText(['2026-07-31', '2026-08-02']), 'júl – august 2026');
  assert.equal(daysText(['2025-12-31', '2026-01-01']), '2025 – 2026');
});

test('the days on offer are those of the film and of the picture under the player', () => {
  assert.equal(allDays(videos), 'august 2026');
  assert.deepEqual(filmedTexts(film, videos, 10), ['august 2026', '14. augusta 2026']);
  assert.deepEqual(filmedTexts(film, videos, 60), ['august 2026', '15. augusta 2026']);
  assert.deepEqual(filmedTexts({ ...film, clips: [film.clips[0]!] }, videos, 10), ['14. augusta 2026']);
  // A video without a day offers nothing.
  assert.deepEqual(filmedTexts(film, videos.map((v) => ({ ...v, filmed: null })), 10), []);
});

test('the export knows the same fonts and colours', () => {
  const engine = readFileSync(new URL('../../../../../crates/aero-core/src/style.rs', import.meta.url), 'utf8');
  const fonts = [...engine.matchAll(/theme_font\("(\w+)", "([^"]+)", (\d+), (\d+)\)/g)].map(([, id, font, scale, letter]) => [id, font, Number(scale), Number(letter)]);
  assert.ok(fonts.length > 0);
  assert.deepEqual(THEMES.filter((t) => t.font).map((t) => [t.id, t.font, FONTS[t.font]?.scale, FONTS[t.font]?.letter]), fonts);
  const colors = [...engine.matchAll(/Self::(\w+) => \[0x(\w\w), 0x(\w\w), 0x(\w\w)\]/g)].map(([, name, r, g, b]) => [name!.toLowerCase(), `#${r}${g}${b}`]);
  assert.deepEqual(COLORS.map((c) => [c.value, c.css]), colors);
  assert.ok(THEMES.every((t) => isFontName(t.font)));
  for (const wrong of ['a\\b', 'a{b', 'a,b', ' a', '@a', 'a'.repeat(65)]) assert.equal(isFontName(wrong), false, wrong);
});

test('a caption can start with a day and a font', () => {
  const made = addTitle(film, 0, 'caption', 'typing', { text: '14. augusta 2026', font: 'Courier New' });
  const title = made?.film.titles[0];
  assert.equal(title?.text, '14. augusta 2026');
  assert.equal(title?.font, 'Courier New');
  assert.equal(title?.size, 100);
  assert.equal(title?.place, 'lower_left');
});
