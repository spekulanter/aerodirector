// Painted landscapes for the demo when there is no footage at hand (a browser
// without the demo folder, tests). Never used in the app.

import { PLAIN } from './sounds.ts';
import { NO_ADJUST } from '../player/grade.ts';
import type { Loaded } from './fromEngine.ts';
import type { Film, Move, Role, Shot, Template, Track, Video, Genre } from './model.ts';

const rate = { num: 30_000, den: 1001 };

/** The same numbers for the same seed. */
function dice(seed: number): () => number {
  let state = seed * 7919 + 17;
  return () => {
    state = (state * 48_271) % 2_147_483_647;
    return state / 2_147_483_647;
  };
}

const SKIES: [string, string, string][] = [
  ['#2c4a6e', '#e9a06a', '#f8d7a0'],
  ['#5b8fbf', '#bcd7e6', '#eef3ee'],
  ['#1d2c46', '#8a5a78', '#eaa07c'],
  ['#6f97ac', '#d3dcd6', '#f3ead4'],
];

function paint(seed: number, part: number): string {
  const canvas = document.createElement('canvas');
  canvas.width = 480;
  canvas.height = 270;
  const c = canvas.getContext('2d');
  if (!c) return '';
  const roll = dice(seed);
  const sky = SKIES[seed % SKIES.length]!;
  const horizon = 95 + roll() * 60;
  const air = c.createLinearGradient(0, 0, 0, horizon + 30);
  sky.forEach((colour, i) => air.addColorStop(i / 2, colour));
  c.fillStyle = air;
  c.fillRect(0, 0, 480, 270);
  c.fillStyle = 'rgba(255,244,220,0.85)';
  c.beginPath();
  c.arc(90 + roll() * 300, horizon - 12, 9 + roll() * 6, 0, 7);
  c.fill();
  const base = [120 + roll() * 60, 24 + roll() * 16] as const;
  for (let layer = 0; layer < 5; layer += 1) {
    const top = horizon + layer * layer * 9 - 8;
    const waves = [roll() * 6, roll() * 6, roll() * 6];
    c.fillStyle = `hsl(${base[0] + layer * 6} ${base[1] + layer * 5}% ${56 - layer * 10}%)`;
    c.beginPath();
    c.moveTo(0, 270);
    for (let x = 0; x <= 480; x += 6) {
      const at = (x + part * 26 * (layer + 1)) / 90;
      const height = Math.sin(at + waves[0]!) * 14 + Math.sin(at * 2.3 + waves[1]!) * 7 + Math.sin(at * 5.1 + waves[2]!) * 2;
      c.lineTo(x, top - height * (1.4 - layer * 0.18));
    }
    c.lineTo(480, 270);
    c.fill();
  }
  return canvas.toDataURL('image/jpeg', 0.82);
}

const SUBJECTS: [string, Role, Move, number][] = [
  ['hmla nad lesom', 'opening', 'forward', 5],
  ['cesta cez údolie', 'build', 'push_in', 4],
  ['chata pri lese', 'build', 'spin', 4],
  ['hrebeň v protisvetle', 'hero', 'pull_out', 5],
  ['jazero zhora', 'hero', 'still', 5],
  ['polia pri dedine', 'detail', 'pan_right', 3],
  ['posledné svetlo', 'closing', 'backward', 4],
  ['', 'build', 'forward', 0],
  ['', 'build', 'pan_left', 0],
  ['', 'detail', 'still', 0],
  ['stožiar v zábere', 'skip', 'restless', 1],
  ['', 'build', 'push_in', 0],
];

export function sample(): Loaded {
  const videos: Video[] = SUBJECTS.map((_, i) => ({
    id: i + 1,
    name: `DJI_${String(i + 41).padStart(4, '0')}.MP4`,
    role: 'footage',
    rate,
    frames: 420,
    width: 3840,
    height: 2160,
    url: null,
    filmed: i < 8 ? '2026-08-14' : '2026-08-15',
  }));
  const shots: Shot[] = SUBJECTS.map(([subject, role, move, rating], i) => ({
    id: `S${i + 1}-01`,
    video: i + 1,
    from: 30,
    frames: 330,
    move,
    quality: rating === 1 ? 42 : 97 - (i % 5) * 2,
    problems: rating === 1 ? ['shaky'] : [],
    rating,
    role: rating > 0 ? role : null,
    subject,
    pictures: [0, 1, 2, 3].map((part) => paint(i + 1, part)),
  }));
  const beat = 60_000 / 92;
  const tracks: Track[] = [
    {
      file: 'Pokojný let.wav',
      url: null,
      bpm: 92,
      milliseconds: 150_000,
      beats: Array.from({ length: 228 }, (_, i) => Math.round(i * beat)),
      firstBar: 0,
      peak: 62_608,
      wave: Array.from({ length: 480 }, (_, i) => Math.round(30 + 45 * Math.exp(-(((i - 205) / 90) ** 2)) + 12 * Math.abs(Math.sin(i * 1.7)))),
      origin: 'own',
      came: 0,
    },
  ];
  const act = (name: string, share: number, beats: number[], peak = false) => ({ name, share, beats, peak });
  const template = (id: string, name: string, look: Template['look'], acts: Template['acts'], about: string): Template => ({
    id,
    name,
    about,
    look,
    strength: 90,
    bars: 'cinema',
    tempo: [84, 98],
    acts,
  });
  const film: Film = {
    name: 'Ráno v doline',
    rate,
    clips: shots.slice(0, 7).map((s, i) => ({
      id: `c${i + 1}`,
      video: s.video,
      shot: s.id,
      from: s.from + 40,
      frames: [156, 78, 118, 117, 157, 78, 157][i]!,
      percent: 100,
      ramp: 'none' as const,
      motion: 'push_in' as const,
      effect: 'none' as const,
      effectPart: null,
      transition: i === 0 || i === 3 ? ('none' as const) : ('dissolve' as const),
      transitionFrames: i === 0 || i === 3 ? 0 : 18,
      look: 'none' as const,
      adjust: NO_ADJUST,
      protected: false,
    })),
    titles: [{ id: 'c8', text: 'Ráno v doline', subtitle: '', style: 'cinematic', place: 'center', spot: null, decor: 'none', note: '', rows: [], animation: 'own', keys: false, font: '', size: 100, color: 'white', at: 24, frames: 130, protected: false }],
    music: { file: tracks[0]!.file, start: 46_956, volume: 0, shape: PLAIN },
    sounds: [],
    graphics: [],
    style: {
      look: 'warm_cinematic',
      strength: 90,
      adjust: NO_ADJUST,
      grain: 10,
      vignette: 20,
      bars: 'cinema',
      fadeIn: 30,
      fadeOut: 60,
    },
  };
  return {
    film,
    videos,
    shots,
    tracks,
    templates: [
      template('odhalenie', 'Odhalenie', 'warm_cinematic', [act('opening', 22, [8]), act('build', 30, [4, 4, 8]), act('peak', 32, [8, 4, 4], true), act('closing', 16, [8])], 'Pokojný začiatok a veľký záber presne na vrchol hudby.'),
      template('zlata-hodina', 'Zlatá hodina', 'golden_hour', [act('opening', 25, [8]), act('build', 35, [8]), act('peak', 25, [8], true), act('closing', 15, [8])], 'Nízke slnko, dlhé tiene, pomalé pohyby.'),
      template('energia', 'Energia', 'vivid', [act('opening', 10, [4]), act('build', 40, [2, 2, 1, 1]), act('peak', 40, [1, 1, 2], true), act('closing', 10, [4])], 'Rýchly strih na každú dobu.'),
    ],
  };
}

/** Some of the kinds of music in `crates/aero-planner/genres.json`. */
export const SAMPLE_GENRES: Genre[] = [
  { id: 'filmova', name: 'Filmová', about: 'Orchester, ktorý pomaly rastie k veľkému vrcholu. Hory, hrady, veľké výhľady.', tempo: [84, 98], templates: ['odhalenie', 'filmova-drama'] },
  { id: 'pokojna-priroda', name: 'Pokojná príroda', about: 'Klavír, jemné sláčiky a veľa priestoru. Lúky, jazerá, hmla.', tempo: [66, 80], templates: ['pokojna-krajina', 'zlata-hodina'] },
  { id: 'melodicky-house', name: 'Melodický house', about: 'Plynulý tanečný rytmus a zasnená melódia. Západ slnka nad krajinou.', tempo: [116, 124], templates: ['speed-ramp', 'letny-den'] },
  { id: 'cestovatelska', name: 'Cestovateľská', about: 'Akustická gitara, tlieskanie a dobrá nálada. Výlety a cesty.', tempo: [98, 112], templates: ['cestovatelsky-dennik', 'letny-den'] },
  { id: 'hory-a-dedina', name: 'Hory a dedina', about: 'Drevená píšťala, husle a gitara. Naše dediny, salaše a kopce.', tempo: [74, 96], templates: ['cestovatelsky-dennik', 'pokojna-krajina'] },
  { id: 'basova', name: 'Basová s dropom', about: 'Napätý začiatok, drop a mohutné basy. Showreel a rýchle prelety.', tempo: [94, 104], templates: ['showreel', 'speed-ramp'] },
];
