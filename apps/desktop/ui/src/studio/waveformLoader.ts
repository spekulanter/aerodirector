import { isTauriEnvironment } from '../env';
import { convertFileSrc } from '@tauri-apps/api/core';
import { parseWavPeaks } from './waveformModel';

const DEFAULT_BUCKETS = 300;

const cache = new Map<string, Promise<number[]>>();

export function loadWaveform(proxyPath: string | null, buckets: number = DEFAULT_BUCKETS): Promise<number[]> {
  if (!proxyPath) return Promise.resolve([]);
  const key = `${proxyPath}:${buckets}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const promise = fetchPeaks(proxyPath, buckets).catch(() => []);
  cache.set(key, promise);
  return promise;
}

export function clearWaveformCache(): void {
  cache.clear();
}

async function fetchPeaks(proxyPath: string, buckets: number): Promise<number[]> {
  const url = isTauriEnvironment() ? convertFileSrc(proxyPath) : proxyPath;
  const resp = await fetch(url);
  if (!resp.ok) return [];
  const buf = await resp.arrayBuffer();
  return parseWavPeaks(buf, buckets);
}
