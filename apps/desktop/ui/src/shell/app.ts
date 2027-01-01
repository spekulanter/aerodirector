// The real app behind the interface: the commands of `bindings.ts` with the
// shapes the screens work with.

import { convertFileSrc } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, save } from '@tauri-apps/plugin-dialog';
import { commands } from '../bindings.ts';
import type { ApiError, ExportWish, FilmScreen, JobStatus, Result } from '../bindings.ts';
import type { Activity } from '../ai/activity.ts';
import { EngineError } from '../film/engine.ts';
import type { Engine, Screen } from '../film/engine.ts';
import { NO_ADJUST } from '../player/grade.ts';
import { accentItem, arrangementOf, engineId, filmOf, graphicTo, keysOf, ownTitleOf, ownTitleTo, shelfOf, shotsOf, soundItem, videoNumber, videosOf } from '../film/fromEngine.ts';

const url = (path: string) => convertFileSrc(path);

async function told<T>(answer: Promise<Result<T, ApiError>>): Promise<T> {
  const result = await answer;
  if (result.status === 'ok') return result.data;
  throw new EngineError(result.error.code, result.error.message);
}

const nothing = (answer: Promise<Result<null, ApiError>>) => told(answer).then(() => undefined);

function screenOf(screen: FilmScreen): Screen {
  const videos = videosOf(screen.media, url);
  return {
    id: screen.path ?? '',
    film: filmOf(screen, screen.name, videos),
    videos,
    missing: screen.missing_media.map(videoNumber),
    revision: screen.revision.revision,
    depth: screen.undo_depth,
    canUndo: screen.revision.can_undo,
    canRedo: screen.revision.can_redo,
  };
}

/** An opening made of the open film keeps all it has. */
const AS_READY: ExportWish = {
  shape: 'wide',
  lines: 1440,
  codec: 'h264',
  quality: 'best',
  megabits: null,
  frame_rate: null,
  audio_kbps: 320,
  bars: true,
};

async function finished(job: number): Promise<void> {
  for (;;) {
    const status = await told(commands.jobStatus(job));
    if (status.state === 'Done') return;
    if (status.state === 'Failed') throw new EngineError(status.error?.code ?? 'internal', status.error?.message ?? '');
    if (status.state === 'Cancelled') throw new EngineError('stopped', '');
    await new Promise((again) => setTimeout(again, 400));
  }
}

const VIDEOS = ['mp4', 'mov'];
const SOUNDS = ['mp3', 'wav', 'flac', 'm4a', 'ogg', 'aac'];

const many = (picked: string | string[] | null) => (picked === null ? [] : Array.isArray(picked) ? picked : [picked]);
const one = (picked: string | string[] | null) => many(picked)[0] ?? null;

export const appEngine: Engine = {
  real: true,

  films: async () =>
    (await told(commands.films())).map((f) => ({
      id: f.path,
      name: f.name,
      shots: f.shots,
      milliseconds: f.milliseconds,
      changed: f.changed * 1000,
      picture: f.picture === null ? undefined : url(f.picture),
      moments: f.moments.map(({ file, ...rest }) => ({ ...rest, url: url(file) })),
    })),
  create: async (paths) => screenOf(await told(commands.filmNew(paths))),
  open: async (path) => screenOf(await told(commands.filmOpen(path))),
  screen: async () => screenOf(await told(commands.filmScreen())),
  waiting: () => told(commands.filmWaiting()),
  folder: () => told(commands.filmFolder()),
  setFolder: (path) => told(commands.filmFolderSet(path)),
  rename: async (name) => screenOf(await told(commands.filmRename(name))),
  bring: (paths) => told(commands.importMedia(paths)),
  findVideos: (folder) => told(commands.filmFindVideos(folder)),

  arrange: async (revision, film, whole) => screenOf(await told(commands.filmArrange(revision, arrangementOf(film), whole))),
  make: async (wish) => screenOf(await told(commands.filmMake(wish))),
  edges: async (revision, intro, outro) => screenOf(await told(commands.filmEdges(revision, intro, outro))),
  ownTitles: async () => (await told(commands.ownTitles())).map(ownTitleOf),
  keepTitle: async (title) => (await told(commands.ownTitleKeep(ownTitleTo(title)))).map(ownTitleOf),
  forgetTitle: async (text) => (await told(commands.ownTitleForget(text))).map(ownTitleOf),
  matchColours: async (clips, like) => {
    const to = (id: string) => engineId('clp', Number(id.slice(1)));
    const found = await told(commands.filmMatchColours(clips?.map(to) ?? null, like === null ? null : to(like)));
    const from = (id: string) => `c${videoNumber(id)}`;
    return {
      like: from(found.like),
      changes: found.changes.map((c) => ({ clip: from(c.clip_id), adjust: { ...NO_ADJUST, ...c.adjust } })),
    };
  },
  addReady: async (path, about) => {
    let from = path;
    if (from === null) {
      from = await told(commands.introDraft());
      await finished(await told(commands.filmExport(AS_READY, from)));
    }
    await told(commands.introAdd(from, about));
  },
  changeReady: (id, about) => nothing(commands.introChange(id, about)),
  deleteReady: (id) => nothing(commands.introDelete(id)),
  showHiddenReady: () => nothing(commands.introsRestore()),
  removeReady: (id, quality) => nothing(commands.introRemove(id, quality)),
  readyFetching: () => commands.introsFetching(),
  fetchReady: (keys) => told(commands.introsFetch(keys)),
  stopFetching: () => told(commands.introsStop()),
  taste: () => told(commands.tasteNow()),
  learnFrom: (path) => told(commands.tasteLearn(path)),
  setTaste: (wish) => told(commands.tasteSet(wish)),
  forgetTaste: (film) => told(commands.tasteForget(film)),
  history: async (steps) => screenOf(await told(commands.filmHistory(steps))),

  footage: async () => {
    const footage = await told(commands.filmFootage());
    return { shots: shotsOf(footage, url), pending: footage.pending.length, failed: footage.failed.length, unpictured: footage.unpictured };
  },
  rateShot: (shot, rating) => nothing(commands.filmRateShot(shot, rating)),
  shelf: async () => shelfOf(await told(commands.filmLibrary()), url),
  addMusic: (paths) => told(commands.musicAdd(paths)),
  sounds: async () => (await told(commands.soundLibrary())).map((s) => soundItem(s, url)),
  accents: async () => (await told(commands.accentLibrary())).map((a) => accentItem(a, url)),
  addSounds: (paths) => told(commands.soundAdd(paths)),
  hold: async (graphic) => {
    const { keys, sure } = await told(commands.graphicHold(graphicTo(graphic)));
    return { keys: keysOf(keys), sure };
  },
  mix: async () => {
    const mix = await told(commands.filmSound());
    return mix && { url: url(mix.path), missing: mix.missing };
  },

  crew: () => told(commands.crew()),
  setCrew: (crew) => nothing(commands.crewSet(crew)),
  limits: (who) => told(commands.crewLimits(who)),
  talk: () => told(commands.crewTalk()),
  forgetTalk: () => nothing(commands.crewForget()),
  ask: async (text, place) => (await told(commands.crewAsk(text, place))).word,
  review: async () => (await told(commands.crewReview())).word,
  stop: () => commands.crewStop(),
  music: (wish) => told(commands.crewMusic(wish)),
  bandsFor: (follow, seconds) => told(commands.musicBands(follow, seconds)),
  ideas: () => told(commands.ideas()),
  dropIdeas: (edit) => nothing(commands.ideasDrop(edit)),
  useIdea: async (edit) => screenOf(await told(commands.ideaUse(edit))),
  findSounds: (wish) => told(commands.crewFindSounds(wish)),
  tuneMusic: (wish) => told(commands.crewTuneMusic(wish)),
  makeSounds: (wanted) => told(commands.crewMakeSounds(wanted)),
  signIn: (who) => nothing(commands.crewSignIn(who)),
  openWindow: (who) => nothing(commands.crewOpen(who)),
  ownModel: () => told(commands.aiSettings()),
  elevenKey: (key) => told(commands.elevenSetKey(key)),
  setOwnModel: (address, model, key) => told(commands.aiSetSettings(address, model, key)),
  outside: () => told(commands.mcpStatus()),
  setOutside: (enabled) => told(commands.mcpSetEnabled(enabled)),

  exportPlan: (wish) => told(commands.exportPlan(wish)),
  export: (wish, path) => told(commands.filmExport(wish, path)),
  exact: () => told(commands.filmExact()),
  about: () => commands.aboutApp(),
  lookForUpdate: () => told(commands.updateLook()),
  fetchUpdate: () => told(commands.updateFetch()),
  installUpdate: () => nothing(commands.updateInstall()),
  setAutomaticUpdate: (on) => nothing(commands.updateAutomatic(on)),
  installFfmpeg: () => nothing(commands.ffmpegInstall()),
  close: async (now) => {
    await commands.appClose(now);
  },
  cancel: (job) => nothing(commands.cancelJob(job)),
  reveal: (path) => nothing(commands.revealInExplorer(path)),
  savePicture: (frame) => told(commands.filmSavePicture(frame)),

  pickVideos: async () => many(await open({ multiple: true, filters: [{ name: 'Videá', extensions: VIDEOS }] })),
  pickVideo: async () => one(await open({ filters: [{ name: 'Video', extensions: VIDEOS }] })),
  pickFolder: async () => one(await open({ directory: true })),
  pickFilm: async () => one(await open({ filters: [{ name: 'Film AeroDirector', extensions: ['json'] }] })),
  pickMusic: async () => many(await open({ multiple: true, filters: [{ name: 'Hudba', extensions: SOUNDS }] })),
  pickExport: (path) =>
    save({ defaultPath: path, filters: [{ name: 'Video', extensions: [path.split('.').pop() ?? 'mp4'] }] }),

  url,
  listen: (hear) => {
    const job = (status: JobStatus) => hear({ what: 'job', job: status });
    const all = [
      listen('project-changed', () => hear({ what: 'changed' })),
      listen<{ work: boolean }>('closing', (e) => hear({ what: 'closing', work: e.payload.work })),
      listen('ideas-changed', () => hear({ what: 'ideas' })),
      listen<Activity>('ai-activity', (e) => hear({ what: 'activity', activity: e.payload })),
      listen<{ text: string }>('crew-writes', (e) => hear({ what: 'writes', text: e.payload.text })),
      ...['progress', 'done', 'error', 'cancelled'].map((state) =>
        listen<JobStatus>(`job://${state}`, (e) => job(e.payload)),
      ),
      listen('tauri://drag-enter', () => hear({ what: 'over', over: true })),
      listen('tauri://drag-leave', () => hear({ what: 'over', over: false })),
      listen<{ paths: string[] }>('tauri://drag-drop', (e) => {
        hear({ what: 'over', over: false });
        if (e.payload.paths.length > 0) hear({ what: 'dropped', paths: e.payload.paths });
      }),
    ];
    return () => all.forEach((l) => void l.then((stop) => stop()));
  },
};
