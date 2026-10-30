export function removeAtIndex(paths: string[], index: number): string[] {
  if (!Number.isInteger(index) || index < 0 || index >= paths.length) return paths;
  return [...paths.slice(0, index), ...paths.slice(index + 1)];
}

export function addUnique(existing: string[], incoming: string[]): string[] {
  if (incoming.length === 0) return existing;
  const seen = new Set(existing);
  const result = [...existing];
  for (const path of incoming) {
    if (!seen.has(path)) {
      seen.add(path);
      result.push(path);
    }
  }
  return result;
}

export function fileDisplayName(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}
