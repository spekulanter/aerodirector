// Named One Tap templates: a saved combination of the creative controls the
// One Tap form offers (style, pacing, transition). localStorage-backed and
// framework-free so it can be tested with `node --test` like recentProjects.ts.
//
// Stored shape: { version: 1, templates: [{ id, name, style, pacing, transition }] }.
// Built-in templates are never stored; they are code defaults with `builtin:` ids
// that cannot be renamed or deleted. Duration is deliberately not part of a
// template: it depends on the project, not on the look of the edit.
import type { OneTapPacing, OneTapStyle } from '../bindings';
import type { OneTapTransitionPreset } from './oneTapTransitionIntegration';

const STORAGE_KEY = 'aerodirector:oneTapTemplates';
export const TEMPLATE_SCHEMA_VERSION = 1;
export const MAX_USER_TEMPLATES = 20;
export const MAX_NAME_LENGTH = 40;

export interface OneTapTemplateSettings {
  style: OneTapStyle;
  pacing: OneTapPacing;
  transition: OneTapTransitionPreset;
}

export interface OneTapTemplate extends OneTapTemplateSettings {
  id: string;
  name: string;
  builtin: boolean;
  /** Optional one-line description of the use case — built-ins only. */
  description?: string;
}

const STYLES: readonly OneTapStyle[] = ['Cinematic', 'Highlight'];
const PACINGS: readonly OneTapPacing[] = ['Relaxed', 'Balanced', 'Fast'];
const TRANSITIONS: readonly OneTapTransitionPreset[] = ['NONE', 'FADE_SHORT', 'FADE_MEDIUM', 'FADE_LONG'];

export const BUILTIN_TEMPLATES: readonly OneTapTemplate[] = [
  { id: 'builtin:highlight-reel', name: 'Highlight reel', style: 'Highlight', pacing: 'Fast', transition: 'NONE', builtin: true,
    description: 'Quick cuts, no transitions — sports, montages, energy reels.' },
  { id: 'builtin:cinematic-slow', name: 'Cinematic slow', style: 'Cinematic', pacing: 'Relaxed', transition: 'FADE_LONG', builtin: true,
    description: 'Long fades at relaxed pace — narrative, documentary, travel films.' },
  { id: 'builtin:balanced-fade', name: 'Balanced with fades', style: 'Highlight', pacing: 'Balanced', transition: 'FADE_SHORT', builtin: true,
    description: 'Moderate pace with short fades — a versatile all-rounder.' },
  { id: 'builtin:travel-story', name: 'Travel story', style: 'Cinematic', pacing: 'Balanced', transition: 'FADE_MEDIUM', builtin: true,
    description: 'Medium fades between scenic clips — vlogs, trip recaps.' },
  { id: 'builtin:talking-head', name: 'Talking head', style: 'Highlight', pacing: 'Balanced', transition: 'NONE', builtin: true,
    description: 'Clean hard cuts, no transitions — tutorials, presentations, podcasts.' },
  { id: 'builtin:social-highlights', name: 'Social highlights', style: 'Highlight', pacing: 'Fast', transition: 'FADE_SHORT', builtin: true,
    description: 'Fast cuts with short fades — reels, TikToks, stories.' },
  { id: 'builtin:event-recap', name: 'Event recap', style: 'Highlight', pacing: 'Relaxed', transition: 'FADE_MEDIUM', builtin: true,
    description: 'Relaxed pace with medium fades — weddings, conferences, parties.' },
  { id: 'builtin:product-showcase', name: 'Product showcase', style: 'Cinematic', pacing: 'Relaxed', transition: 'FADE_SHORT', builtin: true,
    description: 'Elegant cinematic look with subtle fades — demos, promos.' },
];

export type TemplateResult<T = OneTapTemplate> = { ok: true; value: T } | { ok: false; message: string };

interface StoredTemplate extends OneTapTemplateSettings {
  id: string;
  name: string;
}

type Loaded = { templates: StoredTemplate[]; newerVersion: boolean };

function isSettings(v: Record<string, unknown>): boolean {
  return (
    STYLES.includes(v.style as OneTapStyle) &&
    PACINGS.includes(v.pacing as OneTapPacing) &&
    TRANSITIONS.includes(v.transition as OneTapTransitionPreset)
  );
}

export function normalizeName(name: string): string {
  return name.trim().replace(/\s+/g, ' ').slice(0, MAX_NAME_LENGTH);
}

function sameName(a: string, b: string): boolean {
  return a.toLocaleLowerCase() === b.toLocaleLowerCase();
}

// Never throws: corrupt JSON, wrong shapes and invalid entries degrade to the
// valid subset. A newer `version` than this build understands is reported so
// writes can refuse instead of clobbering data a newer build saved.
function load(): Loaded {
  let raw: string | null = null;
  try {
    raw = typeof localStorage !== 'undefined' ? localStorage.getItem(STORAGE_KEY) : null;
  } catch {
    return { templates: [], newerVersion: false };
  }
  if (raw === null) return { templates: [], newerVersion: false };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { templates: [], newerVersion: false };
  }
  if (typeof parsed !== 'object' || parsed === null) return { templates: [], newerVersion: false };
  const doc = parsed as { version?: unknown; templates?: unknown };
  if (typeof doc.version !== 'number') return { templates: [], newerVersion: false };
  if (doc.version > TEMPLATE_SCHEMA_VERSION) return { templates: [], newerVersion: true };
  if (doc.version !== TEMPLATE_SCHEMA_VERSION || !Array.isArray(doc.templates)) return { templates: [], newerVersion: false };

  const out: StoredTemplate[] = [];
  const ids = new Set<string>();
  for (const item of doc.templates as unknown[]) {
    if (typeof item !== 'object' || item === null) continue;
    const e = item as Record<string, unknown>;
    if (typeof e.id !== 'string' || e.id === '' || e.id.startsWith('builtin:') || ids.has(e.id)) continue;
    if (typeof e.name !== 'string' || !isSettings(e)) continue;
    const name = normalizeName(e.name);
    if (name === '' || out.some((t) => sameName(t.name, name))) continue;
    ids.add(e.id);
    out.push({ id: e.id, name, style: e.style as OneTapStyle, pacing: e.pacing as OneTapPacing, transition: e.transition as OneTapTransitionPreset });
    if (out.length === MAX_USER_TEMPLATES) break;
  }
  return { templates: out, newerVersion: false };
}

function persist(templates: StoredTemplate[]): TemplateResult<null> {
  try {
    if (typeof localStorage === 'undefined') return { ok: false, message: 'Template storage is unavailable.' };
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: TEMPLATE_SCHEMA_VERSION, templates }));
    return { ok: true, value: null };
  } catch {
    return { ok: false, message: 'Could not save templates (storage full or blocked).' };
  }
}

const NEWER_MESSAGE = 'Saved templates were written by a newer version of the app and are left untouched.';

// Built-ins first, then the user's templates in saved order.
export function listTemplates(): OneTapTemplate[] {
  return [...BUILTIN_TEMPLATES, ...load().templates.map((t) => ({ ...t, builtin: false }))];
}

export function getTemplate(id: string): OneTapTemplate | undefined {
  return listTemplates().find((t) => t.id === id);
}

function nameError(name: string, others: readonly { name: string }[]): string | null {
  if (name === '') return 'Enter a template name.';
  if (others.some((t) => sameName(t.name, name))) return 'A template with that name already exists.';
  return null;
}

function newId(existing: readonly { id: string }[]): string {
  let id: string;
  do {
    id = `tpl-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  } while (existing.some((t) => t.id === id));
  return id;
}

export function saveTemplate(rawName: string, settings: OneTapTemplateSettings): TemplateResult {
  const loaded = load();
  if (loaded.newerVersion) return { ok: false, message: NEWER_MESSAGE };
  const name = normalizeName(rawName);
  const err = nameError(name, [...BUILTIN_TEMPLATES, ...loaded.templates]);
  if (err !== null) return { ok: false, message: err };
  if (loaded.templates.length >= MAX_USER_TEMPLATES) return { ok: false, message: `You can keep at most ${MAX_USER_TEMPLATES} templates.` };
  if (!isSettings({ ...settings })) return { ok: false, message: 'Invalid template settings.' };
  const created: StoredTemplate = {
    id: newId(loaded.templates),
    name,
    style: settings.style,
    pacing: settings.pacing,
    transition: settings.transition,
  };
  const saved = persist([...loaded.templates, created]);
  return saved.ok ? { ok: true, value: { ...created, builtin: false } } : saved;
}

export function renameTemplate(id: string, rawName: string): TemplateResult {
  if (id.startsWith('builtin:')) return { ok: false, message: 'Built-in templates cannot be renamed.' };
  const loaded = load();
  if (loaded.newerVersion) return { ok: false, message: NEWER_MESSAGE };
  const target = loaded.templates.find((t) => t.id === id);
  if (target === undefined) return { ok: false, message: 'Template not found.' };
  const name = normalizeName(rawName);
  const err = nameError(name, [...BUILTIN_TEMPLATES, ...loaded.templates.filter((t) => t.id !== id)]);
  if (err !== null) return { ok: false, message: err };
  const renamed = { ...target, name };
  const saved = persist(loaded.templates.map((t) => (t.id === id ? renamed : t)));
  return saved.ok ? { ok: true, value: { ...renamed, builtin: false } } : saved;
}

export function deleteTemplate(id: string): TemplateResult<null> {
  if (id.startsWith('builtin:')) return { ok: false, message: 'Built-in templates cannot be deleted.' };
  const loaded = load();
  if (loaded.newerVersion) return { ok: false, message: NEWER_MESSAGE };
  if (!loaded.templates.some((t) => t.id === id)) return { ok: false, message: 'Template not found.' };
  return persist(loaded.templates.filter((t) => t.id !== id));
}

// The settings the form should adopt when a template is applied. Pure on
// purpose: OneTap.tsx feeds these into the same style/pacing/transition state
// the radio buttons use, so an applied template drives exactly the same
// planner arguments and post-plan transition edit as picking them by hand.
export function templateSettings(t: OneTapTemplateSettings): OneTapTemplateSettings {
  return { style: t.style, pacing: t.pacing, transition: t.transition };
}

export function settingsMatch(a: OneTapTemplateSettings, b: OneTapTemplateSettings): boolean {
  return a.style === b.style && a.pacing === b.pacing && a.transition === b.transition;
}

// --- Export / Import (portable JSON) ---

export const EXPORT_SCHEMA_VERSION = 1;

/** Portable template document — no ids, no builtin flag. */
export interface OneTapTemplateExport {
  version: number;
  exportedAt: string;
  templates: { name: string; style: OneTapStyle; pacing: OneTapPacing; transition: OneTapTransitionPreset }[];
}

/** Serialize user templates to a portable JSON string. */
export function exportTemplatesJson(): string {
  const user = load().templates;
  const doc: OneTapTemplateExport = {
    version: EXPORT_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    templates: user.map((t) => ({
      name: t.name,
      style: t.style,
      pacing: t.pacing,
      transition: t.transition,
    })),
  };
  return JSON.stringify(doc, null, 2);
}

/** Result of importing templates. */
export interface ImportResult {
  imported: number;
  skipped: number;
  total: number;
}

type ImportDoc = { version?: unknown; templates?: unknown };

/** Validate and import templates from a JSON string. Merges with existing. */
export function importTemplatesJson(json: string): TemplateResult<ImportResult> {
  const loaded = load();
  if (loaded.newerVersion) return { ok: false, message: NEWER_MESSAGE };

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    return { ok: false, message: 'Invalid JSON file.' };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { ok: false, message: 'Invalid template file format.' };
  }
  const doc = parsed as ImportDoc;
  if (typeof doc.version !== 'number') {
    return { ok: false, message: 'Missing template file version.' };
  }
  if (doc.version > EXPORT_SCHEMA_VERSION) {
    return { ok: false, message: 'This file was created by a newer version of the app.' };
  }
  if (doc.version !== EXPORT_SCHEMA_VERSION || !Array.isArray(doc.templates)) {
    return { ok: false, message: 'Unsupported template file version.' };
  }

  const existing = [...BUILTIN_TEMPLATES, ...loaded.templates];
  const toImport: StoredTemplate[] = [];
  let skipped = 0;

  for (const item of doc.templates as unknown[]) {
    if (typeof item !== 'object' || item === null) { skipped++; continue; }
    const e = item as Record<string, unknown>;
    if (typeof e.name !== 'string' || !isSettings(e)) { skipped++; continue; }
    const name = normalizeName(e.name);
    if (name === '') { skipped++; continue; }
    if (existing.some((t) => sameName(t.name, name)) || toImport.some((t) => sameName(t.name, name))) {
      skipped++;
      continue;
    }
    toImport.push({
      id: newId([...loaded.templates, ...toImport]),
      name,
      style: e.style as OneTapStyle,
      pacing: e.pacing as OneTapPacing,
      transition: e.transition as OneTapTransitionPreset,
    });
  }

  const remaining = MAX_USER_TEMPLATES - loaded.templates.length;
  const accepted = toImport.slice(0, Math.max(0, remaining));
  if (toImport.length > accepted.length) {
    skipped += toImport.length - accepted.length;
  }
  if (accepted.length === 0 && skipped > 0) {
    return { ok: false, message: 'No new templates to import (all duplicates or invalid).' };
  }

  const saved = persist([...loaded.templates, ...accepted]);
  if (!saved.ok) return saved;
  return { ok: true, value: { imported: accepted.length, skipped, total: loaded.templates.length + accepted.length } };
}
