import type { SrtImportReport } from '../bindings';

const FLICKS_PER_MS = 705_600;

/** `m:ss.mmm` for a sequence time in flicks (display only). */
export function formatCaptionTime(flicks: number): string {
  const totalMs = Math.round(flicks / FLICKS_PER_MS);
  const ms = totalMs % 1000;
  const totalSeconds = Math.floor(totalMs / 1000);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60);
  return `${m}:${String(s).padStart(2, '0')}.${String(ms).padStart(3, '0')}`;
}

/** One-line success summary, mentioning anything the import had to adjust. */
export function describeSrtImport(report: SrtImportReport): string {
  const noun = report.imported === 1 ? 'caption' : 'captions';
  const notes: string[] = [];
  if (report.trimmed_overlaps > 0) notes.push(`${report.trimmed_overlaps} shortened to avoid overlap`);
  if (report.merged > 0) notes.push(`${report.merged} merged into a simultaneous caption`);
  if (report.skipped_empty > 0) notes.push(`${report.skipped_empty} empty skipped`);
  const tail = notes.length > 0 ? ` (${notes.join(', ')})` : '';
  return `Imported ${report.imported} ${noun}${tail}. Undo removes them all.`;
}
