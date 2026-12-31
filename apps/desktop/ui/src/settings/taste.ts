// What the app has learnt about the person's taste, in plain words.

import type { TasteFinding } from '../bindings.ts';
import type { Move } from '../film/model.ts';
import { effects, looks, motions, moves, ramps, titleStyles, transitions } from '../i18n/sk.ts';

/** 8 s, 9,5 s, 1 min 5 s. */
export function secondsText(ms: number): string {
  if (ms >= 60_000) return `${Math.floor(ms / 60_000)} min ${Math.round((ms % 60_000) / 1000)} s`;
  const seconds = ms < 10_000 ? Math.round(ms / 500) / 2 : Math.round(ms / 1000);
  return `${String(seconds).replace('.', ',')} s`;
}

const listed = (all: string[]) => (all.length < 2 ? all.join('') : `${all.slice(0, -1).join(', ')} a ${all.at(-1)}`);
const large = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** Names in the interface have underscores, the engine writes some without. */
function named(names: Record<string, string>, name: string): string {
  const key = Object.keys(names).find((k) => k.replaceAll('_', '') === name.replaceAll('_', ''));
  return key === undefined ? name : (names[key] ?? name);
}

function thing(kind: string, name: string): string {
  const quoted = (names: Record<string, string>) => `„${named(names, name)}“`;
  switch (kind) {
    case 'join':
      return name === 'hard' ? 'obyčajný strih' : `prechod ${quoted(transitions)}`;
    case 'effect':
      return `efekt ${quoted(effects)}`;
    case 'motion':
      return `pohyb ${quoted(motions)}`;
    case 'ramp':
      return `zmenu rýchlosti ${name === 'own' ? 'podľa vlastnej krivky' : quoted(ramps)}`;
    case 'look':
      return `farby ${quoted(looks)}`;
    case 'title':
      return `štýl nápisu ${quoted(titleStyles)}`;
    default:
      return `písmo „${name}“`;
  }
}

function joinsText({ hard, blend, black, dash, blend_ms }: Extract<TasteFinding, { what: 'joins' }>): string {
  const parts = [
    { share: blend, text: `prelínanie ${blend} % (asi ${secondsText(blend_ms)})` },
    { share: hard, text: `obyčajný strih ${hard} %` },
    { share: dash, text: `rýchly nájazd cez strih ${dash} %` },
    { share: black, text: `cez čiernu ${black} %` },
  ];
  const used = parts.filter((p) => p.share > 0).sort((a, b) => b.share - a.share);
  return `Ako spájaš zábery: ${listed(used.map((p) => p.text))}.`;
}

export function findingText(found: TasteFinding): string {
  switch (found.what) {
    case 'lengths':
      return `Väčšina záberov trvá ${secondsText(found.from_ms)} až ${secondsText(found.to_ms)}.`;
    case 'joins':
      return joinsText(found);
    case 'begins':
      return `Film začína z čiernej (${secondsText(found.fade_ms)}).`;
    case 'ends':
      return `Film končí do čiernej (${secondsText(found.fade_ms)}).`;
    case 'bars':
      return found.cinema ? 'Obraz má široké čierne pásy ako v kine.' : 'Obraz má úzke čierne pásy.';
    case 'moves':
      return `Kamera najčastejšie ${listed(found.kinds.map((k) => moves[k as Move] ?? k))}.`;
    case 'on_beat':
      return `Strihy sedia na údery hudby (${found.percent} %).`;
    case 'tempo':
      return found.from === found.to
        ? `Hudba má tempo okolo ${found.from} úderov za minútu.`
        : `Hudba má tempo ${found.from} až ${found.to} úderov za minútu.`;
    case 'avoids':
      return `${large(thing(found.kind, found.name))} zvykneš dať preč (${found.times}-krát).`;
    case 'likes':
      return `${large(thing(found.kind, found.name))} si pridávaš (${found.times}-krát).`;
    case 'longer':
      return `Zábery si predlžuješ (${found.times}-krát).`;
    case 'shorter':
      return `Zábery si skracuješ (${found.times}-krát).`;
  }
}
