export function removeAtIndex(paths: string[], index: number): string[] {
  if (index < 0 || index >= paths.length) return paths;
  return [...paths.slice(0, index), ...paths.slice(index + 1)];
}

export function addUnique(existing: string[], incoming: string[]): string[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing);
  const result = [...existing];
  for (const p of incoming) {
    if (!seen.has(p)) {
      seen.add(p);
      result.push(p);
    }
  }
  return result;
}

export function fileDisplayName(fullPath: string): string {
  return fullPath.split(/[\\/]/).pop() || fullPath;
}
