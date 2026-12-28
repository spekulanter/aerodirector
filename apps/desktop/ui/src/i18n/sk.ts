// Every text of the new interface. One place, so another language is one more
// file.

import type { Look } from '../player/grade.ts';
import type { Motion, Transition } from '../player/stage.ts';
import type { Bars, Move, Ramp, Role, TitlePlace, TitleStyle } from '../film/model.ts';

/** 1 záber, 2 zábery, 5 záberov. */
export function many(n: number, one: string, few: string, more: string): string {
  return `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : more}`;
}

export const shotsText = (n: number) => many(n, 'záber', 'zábery', 'záberov');
export const videosText = (n: number) => many(n, 'video', 'videá', 'videí');
export const picturesText = (n: number) => many(n, 'náhľad', 'náhľady', 'náhľadov');

export const moves: Record<Move, string> = {
  still: 'stojí',
  pan_left: 'otáča sa doľava',
  pan_right: 'otáča sa doprava',
  tilt_up: 'dvíha pohľad',
  tilt_down: 'skláňa pohľad',
  push_in: 'približuje sa',
  pull_out: 'vzďaľuje sa',
  forward: 'letí vpred',
  backward: 'letí vzad',
  spin: 'krúži',
  rise: 'stúpa',
  sink: 'klesá',
  restless: 'nepokojný pohyb',
};

export const roles: Record<Role, string> = {
  opening: 'začiatok',
  build: 'cesta',
  hero: 'vrchol',
  detail: 'detail',
  closing: 'záver',
  skip: 'vynechať',
};

export const problems: Record<string, string> = {
  shaky: 'trasie sa',
  unsteady: 'mierne sa chveje',
  soft: 'neostrý',
  dark: 'tmavý',
  bright: 'preexponovaný',
  fast: 'rýchly',
};

export const looks: Record<Look, string> = {
  none: 'Ako z kamery',
  natural_pop: 'Prirodzené',
  warm_cinematic: 'Teplé filmové',
  vivid: 'Sýte',
  cool_teal: 'Chladné filmové',
  golden_hour: 'Zlatá hodina',
  moody: 'Temné',
  faded: 'Vyblednuté',
  black_white: 'Čiernobiele',
};

export const motions: Record<Motion, string> = {
  none: 'Bez pohybu',
  push_in: 'Priblížiť',
  pull_out: 'Oddialiť',
  drift_left: 'Doľava',
  drift_right: 'Doprava',
  drift_up: 'Nahor',
  drift_down: 'Nadol',
};

export const ramps: Record<Ramp, string> = {
  none: 'Rovnomerne',
  speed_up: 'Zrýchľuje',
  slow_down: 'Spomaľuje',
};

export const transitions: Partial<Record<Transition, string>> = {
  none: 'Strih',
  dissolve: 'Prelínanie',
  fade_black: 'Cez čiernu',
  fade_white: 'Cez bielu',
  smooth_left: 'Mäkko doľava',
  smooth_right: 'Mäkko doprava',
  slide_left: 'Posun doľava',
  slide_right: 'Posun doprava',
  slide_up: 'Posun nahor',
  slide_down: 'Posun nadol',
  wipe_left: 'Zotrieť doľava',
  wipe_right: 'Zotrieť doprava',
  circle_open: 'Kruh von',
  circle_close: 'Kruh dnu',
  radial: 'Hodiny',
  zoom_in: 'Prelet',
  pixelize: 'Kocky',
};

export const bars: Record<Bars, string> = { none: 'Bez pásov', wide: '2 : 1', cinema: 'Kino 2,39 : 1' };

export const titleStyles: Record<TitleStyle, string> = {
  cinematic: 'Filmový',
  elegant: 'Elegantný',
  bold: 'Výrazný',
  caption: 'Popis',
};

export const titlePlaces: Record<TitlePlace, string> = {
  center: 'Stred',
  lower_center: 'Dole v strede',
  lower_left: 'Dole vľavo',
  upper_left: 'Hore vľavo',
};

export const t = {
  app: 'AeroDirector',
  quick: 'Rýchly strih',
  studio: 'Štúdio',
  saved: 'Uložené',
  undo: 'Späť',
  redo: 'Znova',
  export: 'Exportovať',
  shots: 'Zábery',
  best: 'Najlepšie',
  inFilm: 'Vo filme',
  all: 'Všetky',
  play: 'Prehrať',
  pause: 'Zastaviť',
  makeFilm: 'Vytvoriť film',
  remakeFilm: 'Vytvoriť nanovo',
  style: 'Štýl',
  leaveToAi: 'Nechaj na AI',
  leaveToAiAbout: 'Vyberie štýl podľa toho, čo na záberoch uvidí.',
  length: 'Dĺžka',
  music: 'Hudba',
  title: 'Titulok',
  titleHint: 'Názov filmu',
  autoMusic: 'Vybrať automaticky',
  composeMusic: 'Zložiť novú',
  noMusic: 'Bez hudby',
  director: 'Režisér',
  properties: 'Vlastnosti',
  library: 'Knižnica',
  video: 'Video',
  titles: 'Titulky',
};
