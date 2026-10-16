export function computeWindowTitle(
  filename: string | null,
  dirty: boolean,
): string {
  if (!filename) return 'AeroDirector';
  if (dirty) return `${filename} • unsaved — AeroDirector`;
  return `${filename} — AeroDirector`;
}
