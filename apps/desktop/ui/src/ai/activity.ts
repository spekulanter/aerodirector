// What the AI director is doing, in words a person follows.

import { many, picturesText, shotsText } from '../i18n/sk.ts';

export interface Activity {
  tool: string;
  done: boolean;
  ok: boolean;
  /** Small pictures that left the computer. */
  pictures: number;
  count: number | null;
  error: string | null;
}

export interface Entry extends Activity {
  id: number;
}

type Words = { now: string; done: (count: number | null) => string };

const WORDS: Record<string, Words> = {
  guide: { now: 'Číta návod', done: () => 'Prečítal si návod' },
  get_project: { now: 'Pozerá projekt', done: () => 'Pozrel si projekt' },
  look_at_footage: {
    now: 'Pozerá zábery',
    done: (n) => (n ? `Pozrel ${shotsText(n)}` : 'Pozrel zábery'),
  },
  note_shots: {
    now: 'Hodnotí zábery',
    done: (n) => (n ? `Ohodnotil ${shotsText(n)}` : 'Ohodnotil zábery'),
  },
  make_film: { now: 'Skladá film', done: (n) => (n ? `Zložil film, ${shotsText(n)}` : 'Zložil film') },
  set_intro: { now: 'Pridáva intro alebo záver', done: () => 'Upravil intro alebo záver' },
  look_at_film: { now: 'Pozerá výsledok', done: () => 'Pozrel si hotový film' },
  check_film: {
    now: 'Kontroluje film',
    done: (n) => (n ? `Kontrola našla ${many(n, 'nedostatok', 'nedostatky', 'nedostatkov')}` : 'Kontrola prešla'),
  },
  edit_film: { now: 'Upravuje film', done: () => 'Upravil film' },
  undo: { now: 'Vracia zmenu', done: () => 'Vrátil zmenu späť' },
  redo: { now: 'Obnovuje zmenu', done: () => 'Obnovil zmenu' },
  protect_clips: { now: 'Zamyká zábery', done: () => 'Zamkol zábery' },
  list_music: { now: 'Počúva hudbu', done: (n) => (n ? `Vypočul ${many(n, 'skladbu', 'skladby', 'skladieb')}` : 'Vypočul hudbu') },
  compose_music: { now: 'Skladá hudbu', done: () => 'Zložil hudbu' },
  make_music: { now: 'Objednáva hudbu', done: () => 'Objednal novú hudbu' },
  list_sounds: { now: 'Pozerá knižnicu zvukov', done: () => 'Pozrel si knižnicu zvukov' },
  suggest_sounds: {
    now: 'Zapisuje, čo počuť',
    done: (n) => (n ? `Navrhol ${many(n, 'zvuk', 'zvuky', 'zvukov')}` : 'Navrhol zvuky'),
  },
  make_sounds: { now: 'Objednáva zvuky', done: () => 'Objednal zvuky' },
  suggest_edits: {
    now: 'Skúša úpravy nanečisto',
    done: (n) => (n ? `Navrhol ${many(n, 'úpravu', 'úpravy', 'úprav')}` : 'Navrhol úpravy'),
  },
  save_template: { now: 'Ukladá štýl', done: () => 'Uložil štýl' },
  export_film: { now: 'Spúšťa export', done: () => 'Spustil export' },
  save_picture: { now: 'Ukladá obrázok z filmu', done: () => 'Uložil obrázok z filmu' },
  listen_to_film: { now: 'Počúva film', done: () => 'Vypočul si film' },
  watch_for_music: { now: 'Pozerá zábery kvôli hudbe', done: () => 'Skladateľ si pozrel zábery filmu' },
  second_look: { now: 'Pozerá film očami diváka', done: () => 'Prešiel film ešte raz očami diváka' },
  wait: { now: 'Čaká na hotový súbor', done: () => 'Dočkal sa hotového súboru' },
};

export function describe(a: Activity): string {
  const words = WORDS[a.tool];
  if (!words) return a.done ? 'Hotovo' : 'Pracuje';
  if (!a.done) return `${words.now}…`;
  if (!a.ok) return `${words.now}: nepodarilo sa, skúša inak`;
  return words.done(a.count);
}

export function sentText(pictures: number, sound = false): string {
  if (pictures === 0) return sound ? 'Odišiel zvuk filmu. Žiadne video ani poloha.' : 'Od otvorenia filmu z počítača neodišiel žiadny obrázok.';
  const verb = pictures > 1 && pictures < 5 ? 'Odišli' : pictures === 1 ? 'Odišiel' : 'Odišlo';
  return `${verb} ${picturesText(pictures)}${sound ? ' a zvuk filmu' : ''}. Žiadne video ani poloha.`;
}

/** A finished step takes the place of the same step while it ran. */
export function follow(log: Entry[], next: Activity): Entry[] {
  // An AI may do several things at once, and a second look has other steps inside.
  const begun = next.done ? log.findIndex((e) => !e.done && e.tool === next.tool) : -1;
  if (begun >= 0) return log.map((e, i) => (i === begun ? { ...next, id: e.id } : e));
  return [...log, { ...next, id: (log.at(-1)?.id ?? 0) + 1 }];
}
