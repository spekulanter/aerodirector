// Tests for One Tap template persistence, validation and application.
// Run: node --experimental-strip-types src/screens/oneTapTemplates.test.ts
import {
  BUILTIN_TEMPLATES,
  MAX_NAME_LENGTH,
  MAX_USER_TEMPLATES,
  deleteTemplate,
  getTemplate,
  listTemplates,
  renameTemplate,
  saveTemplate,
  settingsMatch,
  templateSettings,
} from './oneTapTemplates.ts';
import { applyOneTapTransition } from './oneTapTransitionIntegration.ts';
import type { TimelineClip } from '../bindings.ts';

function assert(cond: boolean, what: string) {
  if (!cond) throw new Error(`FAILED: ${what}`);
}

const KEY = 'aerodirector:oneTapTemplates';
const store = new Map<string, string>();
let throwOnSet = false;
Object.defineProperty(globalThis, 'localStorage', {
  configurable: true,
  value: {
    getItem: (k: string): string | null => store.get(k) ?? null,
    setItem: (k: string, v: string): void => {
      if (throwOnSet) throw new Error('quota');
      store.set(k, v);
    },
  },
});
const reset = () => { store.clear(); throwOnSet = false; };
const user = () => listTemplates().filter((t) => !t.builtin);
const fast = { style: 'Highlight', pacing: 'Fast', transition: 'FADE_SHORT' } as const;

// --- Defaults ---
reset();
assert(listTemplates().length === BUILTIN_TEMPLATES.length, 'empty store lists only built-ins');
assert(BUILTIN_TEMPLATES.length >= 2 && listTemplates().every((t) => t.builtin), 'built-ins flagged');

// --- Save + persist across "launches" (fresh read of the raw store) ---
{
  reset();
  const r = saveTemplate('  My   look ', fast);
  assert(r.ok && r.value.name === 'My look' && !r.value.builtin, 'save trims/collapses name');
  const stored = JSON.parse(store.get(KEY)!);
  assert(stored.version === 1 && stored.templates.length === 1, 'versioned schema written');
  const back = user();
  assert(back.length === 1 && settingsMatch(back[0], fast), 'settings round-trip');
  assert(r.ok && getTemplate(r.value.id)?.name === 'My look', 'getTemplate finds user template');
}

// --- Name validation ---
{
  reset();
  assert(!saveTemplate('   ', fast).ok, 'blank name rejected');
  assert(saveTemplate('A', fast).ok, 'first save ok');
  assert(!saveTemplate('a', fast).ok, 'duplicate name (case-insensitive) rejected');
  assert(!saveTemplate(BUILTIN_TEMPLATES[0].name.toUpperCase(), fast).ok, 'built-in name reserved');
  const long = saveTemplate('x'.repeat(100), fast);
  assert(long.ok && long.value.name.length === MAX_NAME_LENGTH, 'long name clamped');
  reset();
  for (let i = 0; i < MAX_USER_TEMPLATES; i++) assert(saveTemplate(`t${i}`, fast).ok, `save ${i}`);
  assert(!saveTemplate('overflow', fast).ok, 'cap enforced');
}

// --- Rename / delete ---
{
  reset();
  const a = saveTemplate('A', fast);
  const b = saveTemplate('B', { style: 'Cinematic', pacing: 'Relaxed', transition: 'NONE' });
  assert(a.ok && b.ok, 'setup');
  if (!a.ok || !b.ok) throw new Error('unreachable');
  assert(renameTemplate(a.value.id, 'A2').ok && user()[0].name === 'A2', 'rename keeps id/order');
  assert(!renameTemplate(a.value.id, 'b').ok, 'rename to existing name rejected');
  assert(renameTemplate(a.value.id, 'a2').ok, 'rename to own name (case change) allowed');
  assert(!renameTemplate('missing', 'Z').ok, 'rename unknown rejected');
  assert(!renameTemplate(BUILTIN_TEMPLATES[0].id, 'Z').ok, 'built-in rename rejected');
  assert(!deleteTemplate(BUILTIN_TEMPLATES[0].id).ok, 'built-in delete rejected');
  assert(deleteTemplate(a.value.id).ok && user().length === 1 && user()[0].id === b.value.id, 'delete removes only target');
  assert(!deleteTemplate(a.value.id).ok, 'delete twice rejected');
}

// --- Corrupt / foreign storage never throws and never loads bad entries ---
{
  for (const raw of ['not json', 'null', '[]', '{"version":"1"}', '{"version":1}', '{"version":0,"templates":[]}']) {
    reset();
    store.set(KEY, raw);
    assert(user().length === 0, `bad payload ignored: ${raw}`);
  }
  reset();
  store.set(KEY, JSON.stringify({
    version: 1,
    templates: [
      { id: 'ok', name: 'Good', ...fast },
      { id: 'ok', name: 'Dup id', ...fast },
      { id: 'builtin:x', name: 'Spoof', ...fast },
      { id: 'bad1', name: 'Bad style', style: 'Nope', pacing: 'Fast', transition: 'NONE' },
      { id: 'bad2', name: 'Bad pacing', style: 'Highlight', pacing: 'Warp', transition: 'NONE' },
      { id: 'bad3', name: 'Bad transition', style: 'Highlight', pacing: 'Fast', transition: 'WIPE' },
      { id: 'bad4', name: '  ', ...fast },
      { id: 'bad5', name: 'good', ...fast },
      7,
      null,
    ],
  }));
  assert(user().length === 1 && user()[0].id === 'ok', 'only valid, unique entries survive');
  // A write self-heals the payload.
  assert(saveTemplate('Next', fast).ok && JSON.parse(store.get(KEY)!).templates.length === 2, 'write rewrites cleaned list');
}

// --- Newer schema version is left untouched ---
{
  reset();
  const future = JSON.stringify({ version: 2, templates: [{ id: 'x', name: 'Future', extra: true }] });
  store.set(KEY, future);
  assert(user().length === 0, 'future version not interpreted');
  assert(!saveTemplate('N', fast).ok && !renameTemplate('x', 'Y').ok && !deleteTemplate('x').ok, 'writes refused on future version');
  assert(store.get(KEY) === future, 'future payload not overwritten');
}

// --- Storage failure is reported, not thrown ---
{
  reset();
  throwOnSet = true;
  const r = saveTemplate('A', fast);
  assert(!r.ok, 'quota error surfaced as failure');
  throwOnSet = false;
  assert(user().length === 0, 'nothing persisted after failure');
}

// --- Application: a template changes the real inputs, not just labels ---
{
  const builtinFast = getTemplate('builtin:highlight-reel')!;
  const builtinCine = getTemplate('builtin:cinematic-slow')!;
  const a = templateSettings(builtinFast);
  const b = templateSettings(builtinCine);
  assert(a.style !== b.style && a.pacing !== b.pacing, 'built-ins differ in planner args (style, pacing)');
  assert(!('id' in a) && !('name' in a), 'applied settings carry only creative fields');
  const clip = (n: number, t: number): TimelineClip => ({
    clip_id: `c${n}`, media_id: `m${n}`, sequence_start: n * 100, duration: 100,
    source_in: { num: '0', den: '1' }, source_out: { num: '100', den: '1' },
    protected: false, audio_gain_db: 0, audio_fade_in: 0, audio_fade_out: 0, transition_in_frames: t,
  } as unknown as TimelineClip);
  const clips = [clip(0, 0), clip(1, 0), clip(2, 0)];
  assert(applyOneTapTransition(clips, a.transition, 24).length === 0, 'NONE template leaves clips untouched');
  const reqs = applyOneTapTransition(clips, b.transition, 24);
  assert(reqs.length === 2 && reqs.every((r) => r.type === 'set_transition' && r.frames === 48), 'Long fade template yields set_transition edits on clips 2..n');
}

console.log('oneTapTemplates: all tests passed');
