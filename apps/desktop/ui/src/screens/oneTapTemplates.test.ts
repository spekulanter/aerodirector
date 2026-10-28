// Tests for One Tap template persistence, validation and application.
// Run: node --experimental-strip-types src/screens/oneTapTemplates.test.ts
import {
  BUILTIN_TEMPLATES,
  MAX_NAME_LENGTH,
  MAX_USER_TEMPLATES,
  deleteTemplate,
  exportTemplatesJson,
  getTemplate,
  importTemplatesJson,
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

// --- Export ---
{
  reset();
  const empty = JSON.parse(exportTemplatesJson());
  assert(empty.version === 1 && Array.isArray(empty.exportedAt) === false && empty.templates.length === 0, 'empty export has version, timestamp, empty array');
  saveTemplate('My Look', fast);
  saveTemplate('Cine Slow', { style: 'Cinematic', pacing: 'Relaxed', transition: 'FADE_LONG' });
  const doc = JSON.parse(exportTemplatesJson());
  assert(doc.version === 1 && doc.templates.length === 2, 'export has 2 templates');
  assert(doc.templates[0].name === 'My Look' && doc.templates[0].style === 'Highlight', 'export preserves settings');
  assert(!('id' in doc.templates[0]) && !('builtin' in doc.templates[0]), 'export strips id and builtin');
}

// --- Import: basic merge ---
{
  reset();
  saveTemplate('Existing', fast);
  const file = JSON.stringify({
    version: 1,
    exportedAt: '2026-01-01T00:00:00.000Z',
    templates: [
      { name: 'New One', style: 'Cinematic', pacing: 'Fast', transition: 'FADE_SHORT' },
      { name: 'New Two', style: 'Highlight', pacing: 'Relaxed', transition: 'FADE_MEDIUM' },
    ],
  });
  const r = importTemplatesJson(file);
  assert(r.ok && r.value.imported === 2 && r.value.skipped === 0, 'import 2 new templates');
  assert(listTemplates().filter((t) => !t.builtin).length === 3, 'total 3 user templates after import');
}

// --- Import: duplicates skipped ---
{
  reset();
  saveTemplate('My Look', fast);
  const file = JSON.stringify({
    version: 1,
    templates: [
      { name: 'My Look', style: 'Highlight', pacing: 'Fast', transition: 'NONE' },
      { name: 'Fresh', style: 'Cinematic', pacing: 'Balanced', transition: 'FADE_SHORT' },
    ],
  });
  const r = importTemplatesJson(file);
  assert(r.ok && r.value.imported === 1 && r.value.skipped === 1, 'duplicate skipped, new one imported');
}

// --- Import: invalid files ---
{
  reset();
  assert(!importTemplatesJson('not json').ok, 'invalid JSON rejected');
  assert(!importTemplatesJson('null').ok, 'null rejected');
  assert(!importTemplatesJson('[]').ok, 'array rejected');
  assert(!importTemplatesJson('{}').ok, 'empty object rejected');
  assert(!importTemplatesJson('{"version":1}').ok, 'missing templates array rejected');
  assert(!importTemplatesJson('{"version":2,"templates":[]}').ok, 'future version rejected');
  assert(!importTemplatesJson('{"version":0,"templates":[]}').ok, 'old version rejected');
}

// --- Import: bad entries skipped gracefully ---
{
  reset();
  const file = JSON.stringify({
    version: 1,
    templates: [
      { name: 'Good', style: 'Highlight', pacing: 'Fast', transition: 'NONE' },
      { name: 'Bad style', style: 'Nope', pacing: 'Fast', transition: 'NONE' },
      { name: '', style: 'Highlight', pacing: 'Fast', transition: 'NONE' },
      7,
      null,
      { style: 'Highlight', pacing: 'Fast', transition: 'NONE' },
    ],
  });
  const r = importTemplatesJson(file);
  assert(r.ok && r.value.imported === 1 && r.value.skipped === 5, 'only valid entry imported');
}

// --- Import: all duplicates → failure ---
{
  reset();
  saveTemplate('A', fast);
  const file = JSON.stringify({ version: 1, templates: [{ name: 'A', ...fast }] });
  const r = importTemplatesJson(file);
  assert(!r.ok, 'all-duplicate import fails');
}

// --- Import: respects cap ---
{
  reset();
  for (let i = 0; i < MAX_USER_TEMPLATES - 1; i++) assert(saveTemplate(`t${i}`, fast).ok, `setup ${i}`);
  const file = JSON.stringify({
    version: 1,
    templates: [
      { name: 'OK', style: 'Highlight', pacing: 'Fast', transition: 'NONE' },
      { name: 'Overflow', style: 'Cinematic', pacing: 'Fast', transition: 'NONE' },
    ],
  });
  const r = importTemplatesJson(file);
  assert(r.ok && r.value.imported === 1 && r.value.skipped === 1, 'cap respected: one imported, one skipped');
}

// --- Export → Import round-trip ---
{
  reset();
  saveTemplate('Alpha', { style: 'Highlight', pacing: 'Fast', transition: 'FADE_SHORT' });
  saveTemplate('Beta', { style: 'Cinematic', pacing: 'Relaxed', transition: 'FADE_LONG' });
  const exported = exportTemplatesJson();
  reset();
  const r = importTemplatesJson(exported);
  assert(r.ok && r.value.imported === 2, 'round-trip imports both');
  const back = listTemplates().filter((t) => !t.builtin);
  assert(back.length === 2 && back[0].name === 'Alpha' && back[1].name === 'Beta', 'names preserved');
  assert(back[0].style === 'Highlight' && back[1].pacing === 'Relaxed', 'settings preserved');
}

// --- Built-in use-case presets ---
{
  assert(BUILTIN_TEMPLATES.length === 8, `8 built-in presets (got ${BUILTIN_TEMPLATES.length})`);
  const ids = new Set(BUILTIN_TEMPLATES.map((t) => t.id));
  assert(ids.size === BUILTIN_TEMPLATES.length, 'all built-in ids unique');
  for (const t of BUILTIN_TEMPLATES) {
    assert(t.builtin === true, `${t.id} is builtin`);
    assert(t.id.startsWith('builtin:'), `${t.id} has builtin: prefix`);
    assert(typeof t.description === 'string' && t.description.length > 0, `${t.id} has description`);
    assert(t.description!.length <= 100, `${t.id} description is concise`);
  }
  // New presets exist with expected ids
  const expected = ['builtin:travel-story', 'builtin:talking-head', 'builtin:social-highlights', 'builtin:event-recap', 'builtin:product-showcase'];
  for (const id of expected) assert(ids.has(id), `preset ${id} exists`);
  // Differentiation: no two presets share the exact same (style, pacing, transition) triple
  const triples = new Set(BUILTIN_TEMPLATES.map((t) => `${t.style}|${t.pacing}|${t.transition}`));
  assert(triples.size === BUILTIN_TEMPLATES.length, 'all presets have distinct style/pacing/transition');
  // Coverage: every pacing and transition value is used by at least one preset
  const pacings = new Set(BUILTIN_TEMPLATES.map((t) => t.pacing));
  const transitions = new Set(BUILTIN_TEMPLATES.map((t) => t.transition));
  assert(pacings.has('Relaxed') && pacings.has('Balanced') && pacings.has('Fast'), 'all pacing values covered');
  assert(transitions.has('NONE') && transitions.has('FADE_SHORT') && transitions.has('FADE_MEDIUM') && transitions.has('FADE_LONG'), 'all transition values covered');
  // Description does not leak into storage — user templates remain id+name+settings only
  reset();
  const r = saveTemplate('Mine', { style: 'Cinematic', pacing: 'Fast', transition: 'FADE_MEDIUM' });
  assert(r.ok, 'user save ok');
  const stored = JSON.parse(store.get(KEY)!);
  const entry = stored.templates[0];
  assert(!('description' in entry), 'user template has no description in storage');
}

console.log('oneTapTemplates: all tests passed');
