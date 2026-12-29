// The interface without the app: data from the demo folder or painted
// landscapes, a director that follows a script and an export that only counts.

import type { AboutApp, Accent, Crew, CrewCard, ElevenCard, ExportWish, JobKind, JobStatus, SoundIdea, Word } from '../bindings.ts';
import { planDemo } from '../film/demoPlan.ts';
import { keepTitlesInside, nextId, trim } from '../film/edit.ts';
import { EngineError } from '../film/engine.ts';
import type { Engine, Ideas, News, Screen } from '../film/engine.ts';
import { SAMPLE_GENRES } from '../film/sample.ts';
import { filmOf, linkShots, placeOf, placeTo, shelfOf, shotsOf, videosOf } from '../film/fromEngine.ts';
import type { DemoFile, Loaded } from '../film/fromEngine.ts';
import { edgesOf, filmFrames, milliseconds, toFrames } from '../film/model.ts';
import type { Clip, Film, Ready, Template, Track, Video } from '../film/model.ts';
import { addSound, changeSound, musicTimes, placeAt, setLevel } from '../film/sounds.ts';
import type { AccentItem, SoundItem } from '../film/sounds.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { clockText } from '../player/clock.ts';
import { LENS_FLIGHT } from '../player/transitions.ts';

export async function loadDemo(): Promise<Loaded> {
  try {
    const answer = await fetch('/demo/screen.json');
    if (answer.ok) {
      const file = (await answer.json()) as DemoFile;
      const url = (path: string) => path;
      const videos = videosOf(file.media, url).map((v) => ({ ...v, name: decodeURIComponent(v.name) }));
      const film = filmOf(file, 'Jar na dedine', videos);
      const music = film.music && { ...film.music, file: decodeURIComponent(film.music.file) };
      return { film: { ...film, music }, videos, shots: shotsOf(file.footage, url), ...shelfOf(file, url) };
    }
  } catch {
    // No demo folder; painted landscapes do.
  }
  const { sample } = await import('../film/sample.ts');
  return sample();
}

const own = (film: Film) => film.clips.filter((c) => c.protected && c.video < READY_FROM).length;

function chooseTrack(music: string, tracks: Track[], template: Template): Track | null {
  if (music === 'none') return null;
  const named = tracks.find((t) => t.file === music);
  if (named) return named;
  const middle = (template.tempo[0] + template.tempo[1]) / 2;
  const away = (t: Track) => Math.abs(t.bpm - middle);
  return [...tracks].filter((t) => t.bpm > 0).sort((a, b) => away(a) - away(b))[0] ?? null;
}

/** Like in the app, where the engine tells them. */
const READY: Ready[] = [
  { id: 'svetlo', name: 'Svetlo', about: 'Svetlo prejde po drone v tme a rozžiari ho.', role: 'intro', own: null },
  { id: 'nalet', name: 'Nálet', about: 'Dron priletí z diaľky rovno do kamery.', role: 'intro', own: null },
  { id: 'objektiv', name: 'Objektív', about: 'Priblíženie až do objektívu a cvaknutie spúšte.', role: 'intro', own: null },
  { id: 'start', name: 'Štart', about: 'Vrtule sa roztočia a dron vzlietne, pohľad zhora.', role: 'intro', own: null },
  { id: 'prelet', name: 'Prelet', about: 'Dron preletí okolo a nechá za sebou svetelnú stopu.', role: 'intro', own: null },
  { id: 'suciastky', name: 'Súčiastky', about: 'Dron sa rozletí na súčiastky, spomalí a zloží sa späť.', role: 'intro', own: null },
  { id: 'stavebnica', name: 'Stavebnica', about: 'Mini 3 rozložený na stole, diely sa zdvihnú a zložia dron.', role: 'intro', own: null },
  { id: 'rontgen', name: 'Röntgen', about: 'Lúč svetla prejde po Mini 3 a ukáže, čo má vnútri.', role: 'intro', own: null },
  { id: 'vrstvy', name: 'Vrstvy', about: 'Mini 4 Pro sa rozostúpi na vrstvy a v rytme zapadne späť.', role: 'intro', own: null },
  { id: 'skladacka', name: 'Skladačka', about: 'Mini 5 Pro sa zloží z dielov, ktoré krúžia okolo objektívu.', role: 'intro', own: null },
  { id: 'roztiahnutie8mini', name: 'Roztiahnutie Fimi Mini', about: 'Červený Fimi X8 Mini sa roztiahne do šírky na diely a stlačí sa späť.', role: 'intro', own: null },
  { id: 'roztiahnutie8se', name: 'Roztiahnutie Fimi X8 SE', about: 'Fimi X8 SE sa roztiahne do šírky na diely a stlačí sa späť.', role: 'intro', own: null },
  { id: 'dovnutra3', name: 'Cez objektív Mini 3', about: 'Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.', role: 'intro', own: null },
  { id: 'dovnutra4', name: 'Cez objektív Mini 4 Pro', about: 'Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.', role: 'intro', own: null },
  { id: 'dovnutra5', name: 'Cez objektív Mini 5 Pro', about: 'Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.', role: 'intro', own: null },
  { id: 'dovnutra8mini', name: 'Cez objektív Fimi Mini', about: 'Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.', role: 'intro', own: null },
  { id: 'dovnutra8se', name: 'Cez objektív Fimi X8 SE', about: 'Rozloží sa, rozoberie a zloží. V jeho objektíve sa otvorí tvoj prvý záber.', role: 'intro', own: null },
  { id: 'odlet', name: 'Odlet', about: 'Dron odlieta do diaľky, ostane po ňom svetielko.', role: 'outro', own: null },
  { id: 'zotmenie', name: 'Zotmenie', about: 'Vrtule sa zastavia a svetlá zhasnú.', role: 'outro', own: null },
];
const READY_FROM = 9000;
const LONGER = /^(suciastky|stavebnica|rontgen|vrstvy|skladacka|roztiahnutie)/;
/** The end of these plays on under the first shot, which appears in the lens. */
const intoLens = (id: string | null) => id?.startsWith('dovnutra') === true;
const readySeconds = (id: string) => (intoLens(id) ? 11.8 : LONGER.test(id) ? 8 : 6.5);
const readyVideos: Video[] = READY.map((r, i) => ({
  id: READY_FROM + i,
  name: r.id,
  role: r.role,
  rate: { num: 30, den: 1 },
  frames: readySeconds(r.id) * 30,
  width: 640,
  height: 360,
  url: `intros/${r.id}.mp4`,
  filmed: null,
}));

/** The film between another opening and closing, as the engine does it. */
function surround(film: Film, videos: Video[], intro: string | null, outro: string | null): Film {
  const old = edgesOf(film, (id) => videos.find((v) => v.id === id));
  const flight = Math.min(film.clips[old.intro.length]?.frames ?? 1, toFrames(LENS_FLIGHT, film.rate));
  const long = (clips: Clip[]) => clips.reduce((sum, c) => sum + c.frames, 0);
  const clip = (id: string, n: number): Clip => ({
    id: `c${Number(nextId(film).slice(1)) + n}`,
    video: readyVideos.find((v) => v.name === id)!.id,
    shot: null,
    from: 0,
    frames: toFrames(readySeconds(id), film.rate) - (intoLens(id) ? flight : toFrames(0.1, film.rate)),
    percent: 100,
    ramp: 'none',
    motion: 'none',
    effect: 'none',
    transition: 'none',
    transitionFrames: 0,
    look: 'none',
    adjust: NO_ADJUST,
    protected: true,
  });
  const edge = (wanted: string | null, now: Clip[], n: number) => (wanted === null ? now : wanted === 'none' ? [] : [clip(wanted, n)]);
  const before = edge(intro, old.intro, 0);
  const [first, ...rest] = film.clips.slice(old.intro.length, film.clips.length - old.outro.length);
  const lens = intoLens(intro) && first ? { transition: 'lens' as const, transitionFrames: flight } : {};
  const body = first ? [intro === null ? first : { ...first, transition: 'none' as const, transitionFrames: 0, ...lens }, ...rest] : [];
  const by = long(before) - long(old.intro);
  // The first title is the film's name; it goes into the opening.
  const titles = film.titles.map((t, i) =>
    i === 0 && intro !== null
      ? { ...t, at: toFrames(intro === 'none' ? 0.8 : 2.7, film.rate), frames: toFrames(3.4, film.rate), place: 'lower_center' as const }
      : { ...t, at: Math.max(0, t.at + by) },
  );
  return keepTitlesInside({ ...film, clips: [...before, ...body, ...edge(outro, old.outro, 1)], titles });
}

/** A sound that swells to its loudest moment and fades. */
function demoSound(name: string, seconds: number, cue: number, air: boolean): SoundItem {
  const wave = Array.from({ length: 120 }, (_, i) => {
    const at = (i / 120) * seconds;
    const swell = air ? 0.4 : Math.exp(-(((at - cue) / 1.1) ** 2));
    return Math.round(100 * Math.min(1, swell * (0.75 + 0.25 * Math.abs(Math.sin(i * 2.3))) + 0.02));
  });
  const whole = seconds * 1000;
  return { file: `${name} (GPT).wav`, url: '', milliseconds: whole, from: 0, to: whole, cue: cue * 1000, rise: 30, fall: 250, wave };
}

const ACCENTS: [Accent, string, number, number][] = [
  ['whoosh', 'Švih', 1.3, 0.62],
  ['swish', 'Rýchly švih', 0.55, 0.24],
  ['riser', 'Nábeh', 4.03, 4],
  ['reverse', 'Spätný činel', 2.03, 2],
  ['drop', 'Hlboký pád', 2.6, 0.03],
  ['impact', 'Náraz', 2.4, 0.01],
  ['boom', 'Vzdialený úder', 4, 0.03],
  ['shimmer', 'Trblietanie', 2.4, 0.12],
  ['glitch', 'Porucha', 0.42, 0.06],
];

const HELPERS: CrewCard['helpers'] = [
  {
    who: 'gpt',
    installed: true,
    signed_in: true,
    models: [
      { id: 'gpt-demo', name: 'GPT Demo 2', efforts: ['low', 'medium', 'high'], default_effort: 'medium', is_default: true, older: false },
      { id: 'gpt-demo-mini', name: 'GPT Demo 2 mini', efforts: ['low', 'medium'], default_effort: 'medium', is_default: false, older: false },
    ],
  },
  {
    who: 'claude',
    installed: true,
    signed_in: true,
    models: [
      { id: 'opus', name: 'Claude Opus 2', efforts: ['low', 'medium', 'high'], default_effort: 'medium', is_default: true, older: false },
      { id: 'sonnet', name: 'Claude Sonnet 2', efforts: ['low', 'medium', 'high'], default_effort: null, is_default: false, older: false },
      { id: 'claude-opus-1', name: 'Claude Opus 1', efforts: ['low', 'medium', 'high'], default_effort: null, is_default: false, older: true },
    ],
  },
];

const inHours = (hours: number) => Math.round(Date.now() / 1000 + hours * 3600);

/** Nothing newer, and all there is. */
export const DEMO_APP: AboutApp = { version: '0.2.0', installed: true, automatic: true, has_ffmpeg: true, newer: null };

export function demoEngine(start: Loaded, app: AboutApp = DEMO_APP): Engine {
  const loaded: Loaded = { ...start, videos: [...start.videos, ...readyVideos] };
  const steps: Film[] = [linkShots(loaded.film, loaded.shots, loaded.videos)];
  let at = 0;
  let version = 1;
  let { shots } = loaded;
  let eleven: ElevenCard = { has_key: false, refused: false, free: false, unpaid: false, used_percent: null };
  let crew: Crew = { director: { who: 'gpt' }, music: { who: 'gpt' }, review: { who: 'nobody' } };
  let ready = READY;
  let shelfSounds = [demoSound('Prejazd auta', 5, 2.4, false), demoSound('Vietor v tráve', 20, 0, true)];
  const demoAccents: AccentItem[] = ACCENTS.map(([accent, name, seconds, cue]) => ({
    ...demoSound(name, seconds, cue, false),
    file: `accent-${accent}-1.wav`,
    accent,
    name,
  }));
  let ideas: Ideas = { sounds: [], edits: [] };
  let folder: string | null = null;
  const folderNow = () => Promise.resolve({ path: folder ?? 'C:\\Videá\\AeroDirector', usual: folder === null });
  let ideaIds = 0;
  const hidden = new Set<string>();
  let words: Word[] = [];
  let stop = new AbortController();
  let jobs = 0;
  const stoppers = new Map<number, AbortController>();
  const listeners = new Set<(news: News) => void>();
  const tell = (news: News) => listeners.forEach((l) => l(news));
  const film = () => steps[at]!;

  const wait = (ms: number, signal: AbortSignal) =>
    new Promise<void>((done, fail) => {
      const over = () => fail(new EngineError('stopped', ''));
      if (signal.aborted) over();
      const timer = setTimeout(done, ms);
      signal.addEventListener('abort', () => {
        clearTimeout(timer);
        over();
      });
    });

  const screen = (): Promise<Screen> =>
    Promise.resolve({
      id: 'demo',
      film: film(),
      videos: loaded.videos,
      missing: [],
      revision: String(version),
      depth: at,
      canUndo: at > 0,
      canRedo: at + 1 < steps.length,
    });
  const put = (next: Film) => {
    steps.splice(at + 1);
    steps.push(linkShots(next, shots, loaded.videos));
    at += 1;
    version += 1;
  };
  const byAi = (next: Film) => {
    put(next);
    tell({ what: 'changed' });
  };

  const job = (kind: JobKind, ms: number, path: string) => {
    jobs += 1;
    const id = jobs;
    const control = new AbortController();
    stoppers.set(id, control);
    const say = (values: Partial<JobStatus>) =>
      tell({
        what: 'job',
        job: { id, kind, state: 'Running', percent: 0, frames_done: null, total_frames: null, completion: null, error: null, ...values },
      });
    const run = async () => {
      for (let percent = 0; percent <= 100; percent += 4) {
        say({ percent });
        await wait(ms / 25, control.signal);
      }
      say({ state: 'Done', percent: 100, completion: { path, revision: null, wall_time_ms: ms, imported: [], thumbnails: [] } });
    };
    // The one who asked gets the number first.
    setTimeout(() => void run().catch(() => say({ state: 'Cancelled' })), 0);
    return Promise.resolve(id);
  };

  const direct = async (request: string): Promise<string> => {
    const { signal } = stop;
    const step = async (tool: string, ms: number, count: number | null, pictures = 0) => {
      const base = { tool, done: false, ok: true, pictures: 0, count: null, error: null };
      tell({ what: 'activity', activity: base });
      await wait(ms, signal);
      tell({ what: 'activity', activity: { ...base, done: true, count, pictures } });
    };
    const wants = request.toLocaleLowerCase('sk');
    if (/skr[aá]ť/.test(wants)) {
      await step('get_project', 500, null);
      const first = film().clips[0];
      const source = first && loaded.videos.find((v) => v.id === first.video);
      if (first && source) byAi(keepTitlesInside(trim(film(), first.id, 'end', -Math.round(first.frames / 3), source)));
      await step('edit_film', 700, 1);
      await step('look_at_film', 900, null, 8);
      await step('check_film', 600, 0);
      return 'Začiatok je o tretinu kratší a prvý strih stále padne na dobu. Titulok ostal čitateľný.';
    }
    const lively = /energi|rýchl|živ/.test(wants);
    const template = loaded.templates.find((t) => t.id === (lively ? 'energia' : 'odhalenie')) ?? loaded.templates[0]!;
    const found = /(\d+)\s*[- ]?\s*s/.exec(wants);
    const seconds = found ? Number(found[1]) : lively ? 20 : 36;
    await step('guide', 500, null);
    await step('look_at_footage', 1600, shots.length, 30);
    await step('look_at_footage', 1200, 8, 32);
    await step('note_shots', 700, 8);
    const music = chooseTrack('auto', loaded.tracks, template);
    const now = film();
    const order = { template, seconds, title: now.titles[0]?.text ?? now.name, subtitle: '', music, variant: lively ? 1 : 0 };
    byAi(planDemo(now, order, shots, loaded.videos));
    await step('make_film', 900, film().clips.length);
    await step('look_at_film', 1300, null, 9);
    await step('check_film', 700, 0);
    return `Hotovo. Film má ${clockText(filmFrames(film()), film().rate)} a drží sa štýlu ${template.name}. Najsilnejší záber som dal na vrchol hudby. Ak chceš iný začiatok, napíš mi.`;
  };
  const video = (id: number) => loaded.videos.find((v) => v.id === id);
  const look = async (found: () => Partial<Ideas>, reply: string): Promise<string> => {
    stop = new AbortController();
    for (const [tool, count, pictures] of [['get_project', null, 0], ['look_at_film', null, 30], ['look_at_film', null, 24]] as const) {
      const base = { tool, done: false, ok: true, pictures: 0, count: null, error: null };
      tell({ what: 'activity', activity: base });
      await wait(700, stop.signal);
      tell({ what: 'activity', activity: { ...base, done: true, count, pictures } });
    }
    ideas = { ...ideas, ...found() };
    tell({ what: 'ideas' });
    return reply;
  };
  const suggested = (): SoundIdea[] => {
    const all = [
      ['Vtáky a vietor', 'Birds and a light wind over a valley in the morning', 'shot', 600, 15_000],
      ['Prejazd auta', 'A car passes on a dry road and drives away', 'moment', 9_400, 5_000],
      ['Zvon v diaľke', 'A distant church bell, one stroke', 'moment', 17_200, 4_000],
    ] as const;
    return all.flatMap(([name, description, tie, at_ms, length_ms], i) => {
      const place = placeAt(film(), video, tie, at_ms);
      return place ? [{ id: i + 1, name, description, tie, place: placeTo(place), at_ms, length_ms, db_tenths: 0 }] : [];
    });
  };
  const answer = (word: Word) => {
    words = [...words, word];
    return word;
  };

  const size = (wish: ExportWish) => {
    const long = Math.round((wish.lines * 16) / 9 / 2) * 2;
    const sizes = {
      wide: [long, wish.lines],
      upright: [wish.lines, long],
      square: [wish.lines, wish.lines],
      portrait: [wish.lines, (wish.lines * 5) / 4],
      cinema: [long, Math.round((long * 9) / 21 / 2) * 2],
    } as const;
    return sizes[wish.shape];
  };
  const megabits = (wish: ExportWish) =>
    wish.megabits ??
    Math.max(1, Math.round(((size(wish)[0] * size(wish)[1]) / 2_073_600) * { small: 7, balanced: 14, best: 28 }[wish.quality]));
  const file = (wish: ExportWish) => `${film().name}.${wish.codec === 'pro_res' ? 'mov' : 'mp4'}`;

  return {
    real: false,
    films: () => {
      const picture = (n: number) => shots.find((s) => s.id === film().clips[n]?.shot)?.pictures[1];
      const others = shots.filter((s) => s.rating === 0 && s.quality > 90);
      const day = 86_400_000;
      return Promise.resolve([
        {
          id: 'now',
          name: film().name,
          shots: film().clips.length,
          milliseconds: milliseconds(filmFrames(film()), film().rate),
          changed: Date.now(),
          picture: picture(4),
        },
        { id: 'a', name: 'Dvor a stavba', shots: 14, milliseconds: 72_000, changed: Date.now() - 7 * day, picture: others[2]?.pictures[1] },
        { id: 'b', name: 'Dvor zhora', shots: 9, milliseconds: 45_000, changed: Date.now() - 40 * day, picture: others[9]?.pictures[2] },
      ]);
    },
    create: screen,
    open: screen,
    screen,
    waiting: () => Promise.resolve([]),
    folder: folderNow,
    setFolder: (path) => {
      folder = path;
      return folderNow();
    },
    rename: (name) => {
      steps.forEach((f, i) => (steps[i] = { ...f, name }));
      return screen();
    },
    bring: () => job('Import', 1500, ''),
    findVideos: () => Promise.resolve(0),

    arrange: (revision, next) => {
      if (revision !== String(version)) return Promise.reject(new EngineError('stale_revision', ''));
      // The person's own work, like in the engine.
      const old = new Map(film().clips.map((c) => [c.id, JSON.stringify({ ...c, protected: false })]));
      const clips = next.clips.map((c) =>
        old.get(c.id) === JSON.stringify({ ...c, protected: false }) ? c : { ...c, protected: true },
      );
      put({ ...next, clips });
      return screen();
    },
    make: (wish) => {
      const template = loaded.templates.find((t) => t.id === wish.template);
      if (!template) return Promise.reject(new EngineError('make_failed', ''));
      if (own(film()) > 0 && !wish.replace_own) {
        return Promise.reject(new EngineError('own_changes', String(own(film()))));
      }
      const empty = { ...film(), clips: [], titles: [] };
      const order = { template, seconds: wish.seconds, title: wish.title, subtitle: wish.subtitle, variant: wish.variant, music: chooseTrack(wish.music, loaded.tracks, template) };
      const name = (clips: Clip[]) => loaded.videos.find((v) => v.id === clips[0]?.video)?.name ?? 'none';
      const now = edgesOf(film(), (id) => loaded.videos.find((v) => v.id === id));
      const made = planDemo(empty, order, shots, loaded.videos);
      put(surround(made, loaded.videos, wish.intro ?? name(now.intro), wish.outro ?? name(now.outro)));
      return screen();
    },
    // Nothing is copied here; an own one looks like the first ready-made one.
    addReady: async (_, about) => {
      await wait(900, stop.signal);
      const pictures = [0, 1, 2, 3].map((n) => `intros/svetlo-${n}.jpg`);
      const own = { pictures, preview: 'intros/svetlo.mp4', milliseconds: 6500, title: about.title };
      ready = [...ready, { id: `own${ready.length}`, about: '', name: about.name, role: about.role, own }];
    },
    changeReady: (id, about) => {
      ready = ready.map((r) => (r.id === id && r.own ? { ...r, name: about.name, role: about.role, own: { ...r.own, title: about.title } } : r));
      return Promise.resolve();
    },
    deleteReady: (id) => {
      if (ready.some((r) => r.id === id && r.own)) ready = ready.filter((r) => r.id !== id);
      else hidden.add(id);
      return Promise.resolve();
    },
    showHiddenReady: () => {
      hidden.clear();
      return Promise.resolve();
    },
    edges: (_, intro, outro) => {
      put(surround(film(), loaded.videos, intro, outro));
      return screen();
    },
    history: (n) => {
      at = Math.max(0, Math.min(steps.length - 1, at + n));
      version += 1;
      return screen();
    },

    footage: () => Promise.resolve({ shots, pending: 0, failed: 0, unpictured: 0 }),
    rateShot: (id, rating) => {
      shots = shots.map((s) => (s.id === id ? { ...s, rating } : s));
      return Promise.resolve();
    },
    shelf: () => Promise.resolve({ tracks: loaded.tracks, templates: loaded.templates, genres: SAMPLE_GENRES, ready: ready.filter((r) => !hidden.has(r.id)), hidden: hidden.size }),
    addMusic: () => Promise.resolve([]),

    crew: () => Promise.resolve({ crew, helpers: HELPERS, own_model: null, eleven }),
    limits: (who) =>
      Promise.resolve([
        { minutes: 300, used_percent: who === 'claude' ? 88 : 34, again_at: inHours(2) },
        { minutes: 10_080, used_percent: 41, again_at: inHours(80) },
      ]),
    setCrew: (next) => {
      crew = next;
      return Promise.resolve();
    },
    talk: () => Promise.resolve(words),
    forgetTalk: () => {
      words = [];
      return Promise.resolve();
    },
    ask: async (text) => {
      stop = new AbortController();
      answer({ who: null, text });
      const before = at;
      const reply = await direct(text);
      return answer({ who: crew.director.who, text: reply, steps: at - before });
    },
    review: async () => {
      stop = new AbortController();
      const { signal } = stop;
      await wait(1500, signal);
      return answer({
        who: crew.review.who,
        advice: true,
        text: 'Film drží pokope. Tretí záber je o sekundu dlhší, než treba, a záver by zniesol pomalší pohyb.',
      });
    },
    stop: () => {
      stop.abort();
      return Promise.resolve();
    },
    music: () => job('Music', 4000, loaded.tracks[0]?.file ?? ''),
    sounds: () => Promise.resolve(shelfSounds),
    accents: () => Promise.resolve(demoAccents),
    addSounds: () => Promise.resolve([]),
    // The place moves a little, so that following can be seen.
    hold: async ({ place }) => {
      await new Promise((done) => setTimeout(done, 500));
      const [known] = place.kind === 'shot' ? place.keys : [];
      if (place.kind !== 'shot' || !known) return { keys: [], sure: false };
      const at = (frame: number) => ({ ...known, frame, spots: known.spots.map((s) => ({ ...s, x: s.x + (known.frame - frame) * 4 })) });
      return { keys: [at(Math.max(0, place.from - 60)), at(place.to + 60)], sure: true };
    },
    mix: () => Promise.resolve(null),
    ideas: () => Promise.resolve(ideas),
    dropIdeas: (edit) => {
      ideas = edit === null ? { ...ideas, sounds: [] } : { ...ideas, edits: ideas.edits.filter((e) => e.id !== edit) };
      return Promise.resolve();
    },
    useIdea: (id) => {
      const now = film();
      const { music } = now;
      if (!ideas.edits.some((e) => e.id === id) || !music) return Promise.reject(new EngineError('gone', ''));
      ideas = { ...ideas, edits: ideas.edits.filter((e) => e.id !== id) };
      const { from, to } = musicTimes(now, video);
      const shape = id % 2 === 1 ? setLevel(music.shape, 0, Math.round((to - from) / 3), -80, 1500) : { ...music.shape, fadeOut: 5000 };
      put({ ...now, music: { ...music, shape } });
      return screen();
    },
    findSounds: () => look(() => ({ sounds: suggested() }), 'Našiel som tri zvuky, ktoré by film oživili.'),
    tuneMusic: () =>
      look(() => {
        ideaIds += 2;
        return {
          edits: [
            { id: ideaIds - 1, title: 'Tichší začiatok', why: 'Prvá tretina filmu je pokojná, hudba o 8 dB tichšie nechá vyniknúť ráno v doline.' },
            { id: ideaIds, title: 'Dlhší koniec', why: 'Posledný záber sa vzďaľuje päť sekúnd, hudba môže doznieť spolu s ním.' },
          ],
        };
      }, 'Mám dva návrhy, oba platia pre film, ako je teraz.'),
    makeSounds: (wanted) => {
      const id = job('Sounds', 3000, '');
      const finished = (news: News) => {
        if (news.what !== 'job' || news.job.kind !== 'Sounds' || news.job.state === 'Running') return;
        listeners.delete(finished);
        if (news.job.state !== 'Done') return;
        let next = film();
        for (const idea of wanted) {
          const item = demoSound(idea.name, Math.round(idea.length_ms / 1000), idea.length_ms / 2500, idea.tie !== 'moment');
          shelfSounds = [...shelfSounds.filter((s) => s.file !== item.file), item];
          const made = addSound(next, video, item, idea.tie, idea.at_ms);
          if (!made) continue;
          next = changeSound(made.film, made.id, { name: idea.name, place: placeOf(idea.place) });
        }
        ideas = { ...ideas, sounds: ideas.sounds.filter((s) => !wanted.some((w) => w.id === s.id)) };
        byAi(next);
        tell({ what: 'ideas' });
      };
      listeners.add(finished);
      return id;
    },
    signIn: () => Promise.resolve(),
    openWindow: () => Promise.resolve(),
    elevenKey: (key) => {
      if (key && key.length < 8) return Promise.reject(new EngineError('eleven_refused', ''));
      eleven = { has_key: key !== '', refused: false, free: false, unpaid: false, used_percent: key ? 12 : null };
      return Promise.resolve(eleven);
    },
    ownModel: () => Promise.resolve({ base_url: '', model: '', has_key: false }),
    setOwnModel: (address, model, key) => Promise.resolve({ base_url: address, model, has_key: Boolean(key) }),
    outside: () => Promise.resolve({ enabled: false, running: false, url: '', token: '', error: null }),
    setOutside: (enabled) => Promise.resolve({ enabled, running: enabled, url: '', token: '', error: null }),

    exportPlan: (wish) => {
      const [width, height] = size(wish);
      const rate = megabits(wish);
      const seconds = milliseconds(filmFrames(film()), film().rate) / 1000;
      return Promise.resolve({
        width,
        height,
        megabits: rate,
        megabytes: Math.max(1, Math.round((rate * seconds) / 8)),
        enlarged: wish.lines > 2160,
        path: file(wish),
      });
    },
    export: (wish, path) => job('Export', 2400, path ?? file(wish)),
    exact: () => Promise.resolve({ percent: 0, path: null }),
    about: () => Promise.resolve(app),
    lookForUpdate: () => Promise.resolve(app),
    fetchUpdate: () => {
      if (!app.newer) return Promise.reject(new EngineError('no_update', ''));
      const { newer } = app;
      const go = (done: number) => {
        app = { ...app, newer: { ...newer, done: done < newer.bytes ? done : null, ready: done >= newer.bytes } };
        if (done < newer.bytes) setTimeout(() => go(done + newer.bytes / 8), 250);
      };
      go(0);
      return Promise.resolve(app);
    },
    installUpdate: () => {
      app = { ...app, version: app.newer?.version ?? app.version, newer: null };
      return Promise.resolve();
    },
    setAutomaticUpdate: (on) => {
      app = { ...app, automatic: on };
      return Promise.resolve();
    },
    installFfmpeg: () => {
      app = { ...app, has_ffmpeg: true };
      return Promise.resolve();
    },

    close: () => Promise.resolve(),
    cancel: (id) => {
      stoppers.get(id)?.abort();
      return Promise.resolve();
    },
    reveal: () => Promise.resolve(),

    pickVideo: () => Promise.resolve('Moja titulka.mp4'),
    pickVideos: () => Promise.resolve(['demo']),
    pickFolder: () => Promise.resolve('demo'),
    pickFilm: () => Promise.resolve('demo'),
    pickMusic: () => Promise.resolve([]),
    pickExport: (path) => Promise.resolve(path),

    url: (path) => path,
    listen: (hear) => {
      listeners.add(hear);
      return () => {
        listeners.delete(hear);
      };
    },
  };
}
