import type { Template } from './model.ts';

/** What a style feels like; people look for one this way. */
export type Mood = 'calm' | 'film' | 'fresh' | 'action';

export const MOODS: readonly { value: Mood; text: string }[] = [
  { value: 'calm', text: 'Pokojné' },
  { value: 'film', text: 'Filmové' },
  { value: 'fresh', text: 'Svieže' },
  { value: 'action', text: 'Akčné' },
];

const MOOD_OF: Record<string, Mood> = {
  'pokojna-krajina': 'calm',
  'nad-oblakmi': 'calm',
  'zlata-hodina': 'calm',
  'velke-vyhlady': 'calm',
  spomienky: 'calm',
  odhalenie: 'film',
  'filmova-drama': 'film',
  'farba-sa-vracia': 'film',
  'cisty-strih': 'film',
  'cestovatelsky-dennik': 'fresh',
  'letny-den': 'fresh',
  'mesto-a-stavby': 'fresh',
  'miniaturny-svet': 'fresh',
  album: 'fresh',
  fpv: 'action',
  showreel: 'action',
  'speed-ramp': 'action',
  energia: 'action',
  'do-rytmu': 'action',
  negativ: 'action',
};

const middle = ({ tempo }: Pick<Template, 'tempo'>) => (tempo[0] + tempo[1]) / 2;

/** A style that somebody made tells it by its tempo. */
export function moodOf(template: Pick<Template, 'id' | 'tempo'>): Mood {
  const beats = middle(template);
  return MOOD_OF[template.id] ?? (beats < 92 ? 'calm' : beats < 112 ? 'fresh' : 'action');
}

/** How long the pictures of a small sample of a style stay, in milliseconds:
 * its own run of lengths, only faster, so that a few seconds tell it. */
export function sampleCuts(template: Pick<Template, 'acts' | 'tempo'>): number[] {
  const beat = 60_000 / middle(template);
  return template.acts.flatMap((act) => {
    const shown = act.peak ? 4 : act.beats.length > 1 ? 2 : 1;
    return Array.from({ length: shown }, (_, n) => {
      const beats = act.beats[n % act.beats.length] ?? 4;
      return Math.round(Math.min(1500, Math.max(260, beats * beat * 0.34)));
    });
  });
}
