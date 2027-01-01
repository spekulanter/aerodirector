// Every text of the new interface. One place, so another language is one more
// file.

import type { Matched } from '../film/match.ts';
import type { Tie, Who } from '../bindings.ts';
import type { Look } from '../player/grade.ts';
import type { Closer, ReadyMotion } from '../player/effects.ts';
import type { Effect, Motion, Transition } from '../player/stage.ts';
import type { TransitionGroup } from '../player/transitions.ts';
import type { RecipeId } from '../film/effects.ts';
import type { Bars, GraphicKind, Move, Ramp, ReadyRamp, Role, TitleAnimation, TitlePlace, TitleStyle } from '../film/model.ts';

/** 1 záber, 2 zábery, 5 záberov. */
export function many(n: number, one: string, few: string, more: string): string {
  return `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : more}`;
}

export const shotsText = (n: number) => many(n, 'záber', 'zábery', 'záberov');
export const soundsText = (n: number) => many(n, 'zvuk', 'zvuky', 'zvukov');
/** What came of moving the cuts onto the beats. */
export function matchText({ moved, onBeat, own, cuts, beats }: Omit<Matched, 'film'>): string {
  if (cuts === 0) return 'Film má len jeden záber, niet čo zladiť.';
  if (beats === 0) return 'V tejto hudbe nie je jasný rytmus, strihy ostali na svojom mieste.';
  const now = `Na údere je ${onBeat} z ${cuts} ${cuts === 1 ? 'strihu' : 'strihov'}.`;
  const left = own > 0 ? ` Pri záberoch, ktoré si upravil sám, ostalo ${many(own, 'miesto', 'miesta', 'miest')} bez zmeny.` : '';
  if (moved === 0 && own === 0) return onBeat === cuts ? 'Všetky strihy už sedia na údery hudby.' : `${now} Ostatné sa bližšie posunúť nedajú.`;
  return now + left;
}
export const videosText = (n: number) => many(n, 'video', 'videá', 'videí');
export const picturesText = (n: number) => many(n, 'náhľad', 'náhľady', 'náhľadov');

/** `0:07,2` */
export function secondText(ms: number): string {
  const tenths = Math.round(ms / 100);
  return `${Math.floor(tenths / 600)}:${String(Math.floor(tenths / 10) % 60).padStart(2, '0')},${tenths % 10}`;
}

/** `−8 dB`, from tenths of a decibel. */
export const levelText = (tenths: number) =>
  `${tenths > 0 ? '+' : tenths < 0 ? '−' : ''}${String(Math.abs(Math.round(tenths) / 10)).replace('.', ',')} dB`;

export const ties: Record<Tie, { text: string; short: string; about: string }> = {
  moment: {
    text: 'K tomu, čo sa práve deje',
    short: 'Udalosť',
    about: 'Zaznie presne v tomto momente záberu a pôjde s ním, aj keď záber presunieš.',
  },
  shot: {
    text: 'K celému záberu',
    short: 'Celý záber',
    about: 'Bude znieť, kým vo filme vidno tento záber.',
  },
  film: {
    text: 'K času filmu',
    short: 'Čas filmu',
    about: 'Bude znieť od tohto miesta, nech je v obraze čokoľvek.',
  },
};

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
  orange_teal: 'Oranžová a tyrkysová',
  golden_hour: 'Zlatá hodina',
  moody: 'Temné',
  faded: 'Vyblednuté',
  black_white: 'Čiernobiele',
};

export const motions: Record<ReadyMotion, string> = {
  none: 'Bez pohybu',
  push_in: 'Priblížiť',
  pull_out: 'Oddialiť',
  drift_left: 'Doľava',
  drift_right: 'Doprava',
  drift_up: 'Nahor',
  drift_down: 'Nadol',
  snap_in: 'Prudký zoom',
  roll_left: 'Nakloniť doľava',
  roll_right: 'Nakloniť doprava',
};

export const motionName = (motion: Motion) => (typeof motion === 'string' ? motions[motion] : 'Na vybrané miesto');

/** How the picture gets to a marked place. */
export const ways: Record<Closer['way'], string> = {
  in: 'Priblížiť',
  out: 'Oddialiť',
  return: 'Tam a späť',
  stay: 'Ostať',
};

export const effects: Record<Effect, string> = {
  none: 'Bez efektu',
  pulse: 'Pulz do rytmu',
  shake: 'Otras do rytmu',
  miniature: 'Miniatúra',
  dream: 'Snový svit',
  sunlight: 'Slnko do objektívu',
  color_returns: 'Farba sa vracia',
  window: 'Okno do farby',
  photo: 'Fotka v obraze',
  only_warm: 'Len teplé farby',
  only_green: 'Len zelená',
  only_blue: 'Len modrá',
  blackout: 'Tma pred strihom',
};

export const ramps: Record<ReadyRamp, string> = {
  none: 'Rovnomerne',
  speed_up: 'Zrýchľuje',
  slow_down: 'Spomaľuje',
  dip: 'Rýchlo, pomaly, rýchlo',
  surge: 'Pomaly, rýchlo, pomaly',
  freeze: 'Na konci zastane',
};
export const rampName = (ramp: Ramp) => (typeof ramp === 'string' ? ramps[ramp] : 'Vlastná krivka');

export const transitions: Record<Transition, string> = {
  none: 'Strih',
  fade: 'Mäkké prelínanie',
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
  wipe_up: 'Zotrieť nahor',
  wipe_down: 'Zotrieť nadol',
  circle_open: 'Kruh von',
  circle_close: 'Kruh dnu',
  radial: 'Hodiny',
  zoom_in: 'Zväčšenie',
  pixelize: 'Kocky',
  whip_left: 'Švih doľava',
  whip_right: 'Švih doprava',
  whip_up: 'Švih nahor',
  whip_down: 'Švih nadol',
  zoom_punch: 'Bleskový nájazd',
  zoom_through: 'Zoom cez strih',
  beat_zoom: 'Do rytmu',
  portal: 'Prelet do obrazu',
  lens: 'Cez objektív',
  lens_close: 'Do objektívu',
  zoom_blend: 'Prelínanie so zoomom',
  spin: 'Otočka',
  blur: 'Rozostrenie',
  light_leak: 'Únik svetla',
  glitch: 'Glitch',
  negative: 'Negatív',
  slices: 'Pásy',
  snapshot: 'Fotka',
  mist: 'Cez oblak',
  torn_paper: 'Roztrhnutý papier',
};

export const transitionGroups: Record<TransitionGroup, string> = {
  lively: 'Živé, na úder hudby',
  soft: 'Mäkké',
  classic: 'Klasické',
};

/** Ready-made effects: several settings of a clip at once. */
export const recipes: Record<RecipeId, { name: string; about: string }> = {
  punch: { name: 'Bleskový nájazd', about: 'Obraz sa prudko priblíži, rozmaže a ďalší hneď pokojne stojí.' },
  ramp: { name: 'Speed ramp', about: 'Rýchlo, v strede spomalí a zas rýchlo.' },
  throw: { name: 'Švih', about: 'Kamera švihne do záberu a spomalí.' },
  through: { name: 'Prelet', about: 'Rozmazaný zoom cez strih, záber zrýchľuje.' },
  beat: { name: 'Do rytmu', about: 'Obraz preletí do ďalšieho a mäkko dosadne.' },
  fly: { name: 'Prelet do obrazu', about: 'Ďalší záber vyrastie zo stredu toho predošlého.' },
  melt: { name: 'Plynulé priblíženie', about: 'Oba zábery sa približujú a rozplynú do seba.' },
  model: { name: 'Miniatúra', about: 'Krajina ako model, dvakrát rýchlejšia.' },
  sunny: { name: 'Slnečný deň', about: 'Únik svetla a slnko v rohu obrazu.' },
  memory: { name: 'Spomienka', about: 'Rozostrenie a jemný svit.' },
  action: { name: 'Akcia', about: 'Glitch cez strih a záber o polovicu rýchlejší.' },
  turn: { name: 'Otočka', about: 'Obraz sa pretočí do ďalšieho záberu.' },
  stop: { name: 'Stop na konci', about: 'Záber sa priblíži a zastane.' },
  calm: { name: 'Pokojné priblíženie', about: 'Dlhé prelínanie a pomalý zoom.' },
  reveal: { name: 'Veľké odhalenie', about: 'Cez čiernu a obraz sa pomaly oddiali.' },
  rush: { name: 'Nájazd', about: 'Záber zrýchľuje a približuje sa.' },
  arrive: { name: 'Dojazd', about: 'Rýchly začiatok, pokojný koniec.' },
  flash: { name: 'Záblesk', about: 'Krátky biely záblesk, dobrý na úder hudby.' },
  chapter: { name: 'Nová kapitola', about: 'Kruh sa otvorí do ďalšieho miesta.' },
  colour: { name: 'Farba sa vracia', about: 'Čiernobiely obraz sa od stredu zafarbí.' },
  frame: { name: 'Okno do farby', about: 'Farebné okno sa roztvorí cez sivý obraz.' },
  album: { name: 'Cvaknutá fotka', about: 'Záblesk, záber sa zmení na fotku a odpadne.' },
  inverse: { name: 'Negatív', about: 'Obraz sa prevráti do negatívu a späť. Na silný úder.' },
  strips: { name: 'Pásy', about: 'Obraz sa rozreže na pásy a vymení sa.' },
  clouds: { name: 'Cez oblak', about: 'Ďalší výhľad sa vynorí z hmly.' },
  page: { name: 'Roztrhnutý papier', about: 'Nový záber príde ako list s roztrhnutým okrajom.' },
  jump: { name: 'Skokový strih', about: 'Ten istý záber na údery hudby trikrát poskočí dopredu.' },
};

/** Moving graphics over the picture. */
export const graphicNames: Record<GraphicKind, { name: string; about: string }> = {
  label: { name: 'Značka s názvom', about: 'Bodka, čiara a názov miesta.' },
  pin: { name: 'Špendlík', about: 'Dopadne na miesto ako na mape.' },
  beacon: { name: 'Maják', about: 'Kruhy sa šíria z miesta.' },
  bubble: { name: 'Bublina', about: 'Niekto alebo niečo hovorí.' },
  arrow: { name: 'Šípka', about: 'Nakreslí sa a ukáže na miesto.' },
  circle: { name: 'Krúžok', about: 'Ako zakrúžkované fixkou.' },
  target: { name: 'Zameranie', about: 'Rohy sa zatvoria okolo miesta.' },
  box: { name: 'Rámik', about: 'Orámuje dom, auto alebo strechu.' },
  spotlight: { name: 'Svetlo na miesto', about: 'Okolie stmavne.' },
  route: { name: 'Trasa', about: 'Cesta sa postupne vykreslí.' },
  area: { name: 'Plocha', about: 'Hranice pozemku alebo poľa.' },
  distance: { name: 'Vzdialenosť', about: 'Čiara medzi dvoma miestami.' },
  height: { name: 'Výška', about: 'Mierka od zeme a rastúce číslo.' },
  bar: { name: 'Menovka', about: 'Pás s názvom v rohu.' },
  counter: { name: 'Počítadlo', about: 'Veľké číslo, ktoré narastie.' },
  viewfinder: { name: 'Hľadáčik', about: 'Pohľad cez kameru, ktorá nahráva.' },
  frame: { name: 'Tenký rám', about: 'Obkreslí celý obraz.' },
  confetti: { name: 'Konfety', about: 'Na oslavu alebo na záver.' },
  progress: { name: 'Priebeh filmu', about: 'Tenká čiara dole sa plní.' },
};

export const bars: Record<Bars, string> = { none: 'Bez pásov', wide: '2 : 1', cinema: 'Kino 2,39 : 1' };

export const titleStyles: Record<TitleStyle, string> = {
  cinematic: 'Filmový',
  elegant: 'Elegantný',
  bold: 'Výrazný',
  caption: 'Popis',
};

export const titleAnimations: Record<TitleAnimation, string> = {
  own: 'Podľa štýlu',
  typing: 'Písanie',
  letters: 'Po písmenách',
  words: 'Slovo za slovom',
  rise: 'Vynorenie',
  focus: 'Zaostrenie',
  slam: 'Dopad',
  wipe: 'Odkrytie',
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
  titles: 'Nápisy',
  sounds: 'Zvuky',
  drag: 'Ťahaním zmeníš dĺžku',
};

export const whoNames: Record<Who, string> = {
  gpt: 'GPT',
  claude: 'Claude',
  own: 'Vlastný model',
  eleven_labs: 'ElevenLabs',
  built_in: 'Zabudovaná',
  nobody: 'Nikto',
};

/** `5 hodín`, `Týždeň`: how long one allowance of a plan has to last. */
export function limitName(minutes: number): string {
  if (minutes === 10_080) return 'Týždeň';
  const hours = Math.round(minutes / 60);
  if (hours >= 48) return `${Math.round(hours / 24)} dní`;
  return `${hours} ${hours === 1 ? 'hodina' : hours < 5 ? 'hodiny' : 'hodín'}`;
}

const WEEKDAYS = ['v nedeľu', 'v pondelok', 'v utorok', 'v stredu', 'vo štvrtok', 'v piatok', 'v sobotu'];
/** `o 23:20`, `zajtra o 3:00`, `vo štvrtok o 3:00`, `12. 1. o 3:00`. */
export function againText(at: number, now = Date.now()): string {
  const then = new Date(at);
  const time = `o ${then.getHours()}:${String(then.getMinutes()).padStart(2, '0')}`;
  const midnight = (day: number) => new Date(day).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(at) - midnight(now)) / 86_400_000);
  if (days <= 0) return time;
  if (days === 1) return `zajtra ${time}`;
  return days < 7 ? `${WEEKDAYS[then.getDay()]} ${time}` : `${then.getDate()}. ${then.getMonth() + 1}. ${time}`;
}

/** The program that answers for a model. */
export const programs: Partial<Record<Who, string>> = { gpt: 'Codex', claude: 'Claude Code' };

const EFFORTS: Record<string, string> = {
  none: 'bez rozmýšľania',
  minimal: 'veľmi rýchlo',
  low: 'rýchlo',
  medium: 'stredne',
  high: 'dôkladne',
  xhigh: 'veľmi dôkladne',
  max: 'naplno',
  ultra: 'naplno, najdlhšie',
  persistent: 'vytrvalo, kým nie je hotovo',
};
/** Levels of models that come later have no words here yet, so they are shown as they are called. */
export const effortText = (effort: string) => EFFORTS[effort] ?? `„${effort}“`;

const TROUBLES: Record<string, string> = {
  folder_refused: 'Do tohto priečinka sa nedá ukladať. Vyber iný.',
  stopped: 'Zastavené. Čo je hotové, ostalo vo filme.',
  busy: 'AI ešte pracuje. Počkaj, kým skončí, alebo ju zastav.',
  helper_missing: 'Tento program v počítači nie je. Vyber iný v Nastaveniach, časť AI.',
  helper_signed_out: 'Program nie je prihlásený. Prihlás sa a skús to znova.',
  helper_limit: 'Limit tvojho predplatného je vyčerpaný. Skús to neskôr alebo vyber iný model.',
  helper_failed: 'AI neodpovedala. Skús to znova.',
  no_sound_tool: 'GPT sa teraz nevie spojiť s nástrojom Sound, ktorý vyrába zvuk. Skús to o chvíľu znova.',
  invalid_crew: 'Tento model túto prácu nevie robiť. Vyber iný v Nastaveniach, časť AI.',
  music_off: 'Hudbu teraz skladá zabudovaný skladateľ. Zmeníš to v Nastaveniach, časť AI.',
  invalid_music: 'Napíš, aká má hudba byť, a zvoľ aspoň 10 sekúnd. Najviac sú 3 minúty, s ElevenLabs 10 minút.',
  eleven_no_key: 'ElevenLabs potrebuje tvoj kľúč. Vložíš ho v Nastaveniach, časť AI.',
  eleven_refused: 'ElevenLabs tento kľúč neprijal. Skontroluj ho v Nastaveniach, časť AI.',
  eleven_not_allowed: 'Tento kľúč nemá povolenú hudbu. Zapni mu ju na stránke ElevenLabs v časti API Keys.',
  eleven_limit: 'ElevenLabs hudbu nevyrobil. Potrebuje platené predplatné a dosť kreditov.',
  eleven_busy: 'ElevenLabs má teraz veľa práce. Skús to o minútu.',
  eleven_words: 'ElevenLabs neberie mená kapiel, umelcov ani skladieb. Opíš náladu a nástroje.',
  eleven_unreachable: 'ElevenLabs sa neozýva. Skontroluj internet a skús to znova.',
  eleven_failed: 'ElevenLabs hudbu nevyrobil. Skús to znova alebo ju opíš inak.',
  music_failed: 'Hudba sa nepodarila. Skús to znova.',
  no_recipe: 'Inú verziu viem objednať len zo skladby, ktorú vyrobila táto appka od poslednej aktualizácie.',
  invalid_sound: 'Naraz sa dá vyrobiť 1 až 8 zvukov, každý s popisom a dĺžkou do minúty.',
  sound_failed: 'Zvuk filmu sa nepodarilo namiešať. Zatiaľ počuješ len hudbu.',
  gone: 'Tento návrh už neplatí, film sa medzitým zmenil.',
  idea_failed: 'Tento návrh sa vo filme už spraviť nedá.',
  job_cancelled: 'Zvuky sú hotové v knižnici, do filmu ich pridaj sám. Medzitým si otvoril iný film.',
  match_failed: 'Farby sa nepodarilo porovnať. Skús to znova, keď budú všetky zábery pripravené.',
  make_failed: 'Film sa nepodarilo zložiť. Skús iný štýl, dĺžku alebo viac záberov.',
  import_failed: 'Videá sa nepodarilo načítať. Appka číta súbory MP4 a MOV.',
  render_failed: 'Video sa nepodarilo vytvoriť. Skontroluj miesto na disku a či sú videá na svojom mieste.',
  invalid_export: 'S týmto nastavením sa video vytvoriť nedá.',
  intro_too_long: 'Intro môže mať najviac 30 sekúnd. Skráť ho a skús to znova.',
  intro_too_short: 'Intro musí mať aspoň sekundu.',
  intro_incomplete: 'Intro potrebuje názov.',
  intro_unreadable: 'Toto video sa nedá prečítať. Skús MP4 alebo MOV.',
  intro_unreachable: 'GitHub sa neozýva, intro sa nestiahlo. Skontroluj internet a skús to znova.',
  intro_broken: 'Sťahovanie intra sa prerušilo. Skús to znova.',
  intro_damaged: 'Stiahnuté intro je poškodené, preto som ho zahodil. Skús to znova.',
  intro_no_room: 'Intro nebolo kam uložiť. Skontroluj miesto na disku.',
  intro_failed: 'Intro sa nepodarilo pripraviť. Skontroluj miesto na disku a skús to znova.',
  taste_unreadable: 'Tento film sa nedá prečítať. Skús MP4 alebo MOV.',
  taste_too_long: 'Film za vzor môže mať najviac 20 minút.',
  taste_no_cuts: 'V jednom z filmov appka nenašla strihy, preto sa z neho neučí.',
  taste_known: 'Tento film už appka pozná.',
  taste_too_many: '30 filmov stačí. Ak chceš pridať ďalší, niektorý najprv zabudni.',
  taste_failed: 'Nedalo sa to uložiť. Skontroluj miesto na disku.',
  output_exists: 'Súbor s týmto názvom už existuje. Vyber iný názov.',
  stale_revision: 'Film medzitým zmenil niekto iný. Skús to znova.',
  no_project: 'Nie je otvorený žiadny film.',
  autosave_failed: 'Zmena je vo filme, ale nepodarilo sa ju uložiť. Skontroluj miesto na disku.',
  io: 'Súbor sa nepodarilo uložiť alebo prečítať.',
  not_found: 'Film na tomto mieste už nie je.',
  invalid_project: 'Tento súbor nie je film z AeroDirectora alebo je poškodený.',
  unknown_format_version: 'Film je z novšej verzie AeroDirectora.',
  invalid_edit: 'Túto zmenu film nedovolí, vrátil som ju.',
  source_window_too_short: 'Video na to nemá dosť materiálu, zmenu som vrátil.',
  title_not_saved: 'Titulok sa nepodarilo uložiť. Skontroluj miesto na disku.',
  picture_failed: 'Obrázok sa nepodarilo uložiť. Skontroluj miesto na disku a či sú videá na svojom mieste.',
  reveal_failed: 'Priečinok sa nepodarilo otvoriť.',
  update_unreachable: 'GitHub sa neozýva. Skontroluj internet a skús to znova.',
  update_broken: 'Sťahovanie sa prerušilo. Skús to znova.',
  update_damaged: 'Stiahnutý súbor je poškodený, preto som ho zahodil. Skús to znova.',
  update_no_room: 'Novú verziu nebolo kam uložiť. Skontroluj miesto na disku.',
  update_busy: 'Najprv nechaj dokončiť export alebo prácu AI, potom klikni znova.',
  update_blocked: 'Windows nedovolil spustiť inštalátor. Skús to znova.',
  no_update: 'Novšia verzia zatiaľ nie je.',
  no_winget: 'Windows nemá svoj inštalátor programov (winget). FFmpeg si stiahni zo stránky ffmpeg.org.',
};
export const troubleText = (code: string) => TROUBLES[code] ?? 'Toto sa nepodarilo. Skús to znova.';

const DAY = 86_400_000;
/** `dnes`, `včera`, `pred 5 dňami`, `12. 11. 2026`. */
export function whenText(changed: number, now = Date.now()): string {
  const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(now) - midnight(changed)) / DAY);
  if (days <= 0) return 'dnes';
  if (days === 1) return 'včera';
  if (days < 14) return `pred ${days} dňami`;
  return new Date(changed).toLocaleDateString('sk');
}
