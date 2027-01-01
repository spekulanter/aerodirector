// What the interface needs from the app behind it. The real app and the demo
// in a browser answer the same questions, so every screen has one way to work.

import type {
  AboutApp,
  AiSettings,
  Crew,
  CrewCard,
  ElevenCard,
  EditCard,
  ExactFilm,
  ExportPlan,
  ExportWish,
  FilmFolder,
  FilmWish,
  JobStatus,
  LimitCard,
  McpStatus,
  MusicBand,
  MusicWish,
  Place,
  SoundIdea,
  TasteCard,
  TasteWish,
  Who,
  Word,
} from '../bindings.ts';
import type { Activity } from '../ai/activity.ts';
import type { ColorAdjust } from '../player/grade.ts';
import type { AccentItem, SoundItem } from './sounds.ts';
import type { Film, Genre, Graphic, GraphicKey, OwnTitle, Quality, Ready, ReadyTitle, Shot, Template, Track, Video } from './model.ts';

/** The open film as the app has it. */
export interface Screen {
  /** The same as on the card of this film. */
  id: string;
  film: Film;
  videos: Video[];
  /** Videos that are not where they used to be. */
  missing: number[];
  revision: string;
  /** Steps that can be taken back. */
  depth: number;
  canUndo: boolean;
  canRedo: boolean;
}

export interface Footage {
  shots: Shot[];
  /** Videos still being looked at. */
  pending: number;
  failed: number;
  /** Pictures of shots still to come. */
  unpictured: number;
}

export interface Shelf {
  tracks: Track[];
  templates: Template[];
  genres: Genre[];
  ready: Ready[];
  /** Built-in openings the person does not want to see. */
  hidden: number;
}

/** Videos of openings on their way to this computer, named like `svetlo@4k`. */
export interface ReadyFetch {
  now: string | null;
  done: number;
  bytes: number;
  waiting: string[];
  /** Why it stopped. What waits still does. */
  trouble: string | null;
}

/** What the AI suggests; nothing of it is done yet. */
export interface Ideas {
  sounds: SoundIdea[];
  edits: EditCard[];
}

/** Everything under the film as one file as long as the film. */
export interface Mix {
  url: string;
  /** Files that are gone; the rest is heard without them. */
  missing: number;
}

/** What the person says about an opening or closing of their own. */
export interface ReadyAbout {
  name: string;
  role: Ready['role'];
  title: ReadyTitle | null;
}

export interface FilmCard {
  id: string;
  name: string;
  shots: number;
  milliseconds: number;
  /** When it was changed, in milliseconds since 1970. */
  changed: number;
  picture: string | undefined;
  /** Its footage in the order of the film, to look at before it is opened. */
  moments: Moment[];
}

/** A clip of a film that is not open. Times are in milliseconds. */
export interface Moment {
  url: string;
  from: number;
  length: number;
  /** Percent of the usual speed. */
  speed: number;
}

export type News =
  /** Somebody other than this window changed the film. */
  | { what: 'changed' }
  /** The AI has other suggestions now. */
  | { what: 'ideas' }
  | { what: 'activity'; activity: Activity }
  | { what: 'writes'; text: string }
  | { what: 'job'; job: JobStatus }
  /** Files from Windows over the window, and let go. */
  | { what: 'over'; over: boolean }
  | { what: 'dropped'; paths: string[] }
  /** The person closes the window; `work` would be lost. */
  | { what: 'closing'; work: boolean };

export class EngineError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = 'EngineError';
  }
}

export const codeOf = (error: unknown) => (error instanceof EngineError ? error.code : 'internal');

export interface MatchedColours {
  /** The clip the others were brought to. */
  like: string;
  changes: { clip: string; adjust: ColorAdjust }[];
}

export interface Engine {
  /** False in a browser, where everything is only shown. */
  real: boolean;

  films: () => Promise<FilmCard[]>;
  create: (paths: string[]) => Promise<Screen>;
  open: (id: string) => Promise<Screen>;
  screen: () => Promise<Screen>;
  /** Videos the open film still waits for, because the app was closed or
   * another film opened while they were being prepared. */
  waiting: () => Promise<string[]>;
  /** Where new films are kept. */
  folder: () => Promise<FilmFolder>;
  /** Null is the usual folder. */
  setFolder: (path: string | null) => Promise<FilmFolder>;
  rename: (name: string) => Promise<Screen>;
  /** Take videos into the film; a job. */
  bring: (paths: string[]) => Promise<number>;
  findVideos: (folder: string) => Promise<number>;

  /** Make the film exactly this: one step to take back. */
  /** `whole`: many shots changed at once, none becomes the person's own work. */
  arrange: (revision: string, film: Film, whole: boolean) => Promise<Screen>;
  make: (wish: FilmWish) => Promise<Screen>;
  /** Put a ready-made opening or closing around the film: null keeps what is
   * there, `none` takes it away. */
  edges: (revision: string, intro: string | null, outro: string | null) => Promise<Screen>;
  /** Titles the person saved; each call answers with all of them. */
  ownTitles: () => Promise<OwnTitle[]>;
  keepTitle: (title: OwnTitle) => Promise<OwnTitle[]>;
  forgetTitle: (text: string) => Promise<OwnTitle[]>;
  /** Colours that make clips fit together: all of them or these, brought to one
   * of them or to the most usual one. Changes nothing. */
  matchColours: (clips: string[] | null, like: string | null) => Promise<MatchedColours>;
  /** Copy a video into the openings and closings; null takes the open film. */
  addReady: (path: string | null, about: ReadyAbout) => Promise<void>;
  changeReady: (id: string, about: ReadyAbout) => Promise<void>;
  /** An own one is deleted, a built-in one hidden. Films keep theirs. */
  deleteReady: (id: string) => Promise<void>;
  showHiddenReady: () => Promise<void>;
  /** Delete the video of a built-in one from this computer, in one size or in
   * both. Films keep theirs and it can be fetched again. */
  removeReady: (id: string, quality: Quality | null) => Promise<void>;
  readyFetching: () => Promise<ReadyFetch>;
  /** Fetch these after those that wait already; with none, go on. */
  fetchReady: (keys: string[]) => Promise<ReadyFetch>;
  stopFetching: () => Promise<ReadyFetch>;
  /** What the app knows about the person's taste. */
  taste: () => Promise<TasteCard>;
  /** Watch a finished film and learn from it; takes a while. */
  learnFrom: (path: string) => Promise<TasteCard>;
  setTaste: (wish: TasteWish) => Promise<TasteCard>;
  /** One film, or null for everything. */
  forgetTaste: (film: number | null) => Promise<TasteCard>;
  /** Take back (negative) or repeat steps. */
  history: (steps: number) => Promise<Screen>;

  footage: () => Promise<Footage>;
  rateShot: (shot: string, rating: number) => Promise<void>;
  shelf: () => Promise<Shelf>;
  addMusic: (paths: string[]) => Promise<string[]>;
  sounds: () => Promise<SoundItem[]>;
  /** Whooshes, risers and hits the app has itself. */
  accents: () => Promise<AccentItem[]>;
  addSounds: (paths: string[]) => Promise<string[]>;
  /** Follow the places of a graphic while its shot plays. */
  hold: (graphic: Graphic) => Promise<{ keys: GraphicKey[]; sure: boolean }>;
  /** Null when one plain track is all there is to hear. */
  mix: () => Promise<Mix | null>;

  crew: () => Promise<CrewCard>;
  setCrew: (crew: Crew) => Promise<void>;
  /** What is left of the plan of GPT or Claude. */
  limits: (who: Who) => Promise<LimitCard[]>;
  talk: () => Promise<Word[]>;
  forgetTalk: () => Promise<void>;
  ask: (text: string, place: Place) => Promise<Word>;
  review: () => Promise<Word>;
  stop: () => Promise<void>;
  music: (wish: MusicWish) => Promise<number>;
  /** Who of the app's own composer suits what the film shows from there on, in
   * milliseconds and seconds. Empty when nobody knows what it shows. */
  bandsFor: (follow: number, seconds: number) => Promise<MusicBand[]>;
  ideas: () => Promise<Ideas>;
  /** Leave one suggested change, or all suggested sounds. */
  dropIdeas: (edit: number | null) => Promise<void>;
  useIdea: (edit: number) => Promise<Screen>;
  /** Let the AI look through the film; what it finds comes as ideas. */
  findSounds: (wish: string) => Promise<string>;
  tuneMusic: (wish: string) => Promise<string>;
  /** Have sounds made and put into the film; a job. */
  makeSounds: (wanted: SoundIdea[]) => Promise<number>;
  signIn: (who: Who) => Promise<void>;
  openWindow: (who: Who) => Promise<void>;
  ownModel: () => Promise<AiSettings>;
  /** Keep a key of ElevenLabs, or forget it with an empty text. */
  elevenKey: (key: string) => Promise<ElevenCard>;
  /** Without a key the stored one stays. */
  setOwnModel: (address: string, model: string, key: string | null) => Promise<AiSettings>;
  outside: () => Promise<McpStatus>;
  setOutside: (enabled: boolean) => Promise<McpStatus>;

  exportPlan: (wish: ExportWish) => Promise<ExportPlan>;
  export: (wish: ExportWish, path: string | null) => Promise<number>;
  exact: () => Promise<ExactFilm>;
  /** The program itself: its version, a newer one, FFmpeg. */
  about: () => Promise<AboutApp>;
  lookForUpdate: () => Promise<AboutApp>;
  /** Starts fetching; `about` tells how far it is. */
  fetchUpdate: () => Promise<AboutApp>;
  /** Closes the program when it works. */
  installUpdate: () => Promise<void>;
  setAutomaticUpdate: (on: boolean) => Promise<void>;
  installFfmpeg: () => Promise<void>;
  /** The answer to `closing`: end the program, or stay. */
  close: (now: boolean) => Promise<void>;

  cancel: (job: number) => Promise<void>;
  reveal: (path: string) => Promise<void>;
  /** Save this frame of the film as a picture; where it is. */
  savePicture: (frame: number) => Promise<string>;

  pickVideos: () => Promise<string[]>;
  pickVideo: () => Promise<string | null>;
  pickFolder: () => Promise<string | null>;
  pickFilm: () => Promise<string | null>;
  pickMusic: () => Promise<string[]>;
  pickExport: (path: string) => Promise<string | null>;

  /** An address the window can show a file from. */
  url: (path: string) => string;
  listen: (hear: (news: News) => void) => () => void;
}
