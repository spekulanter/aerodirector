// What a file can be like, and ready answers for the usual places.

import type { CodecName, ExportWish, FrameRate, QualityName, Shape } from '../bindings.ts';

export const USUAL: ExportWish = {
  shape: 'wide',
  lines: 1080,
  codec: 'h264',
  quality: 'balanced',
  megabits: null,
  frame_rate: null,
  audio_kbps: 320,
  bars: false,
};

export const READY: { id: string; name: string; about: string; wish: ExportWish }[] = [
  { id: 'web', name: 'YouTube a Facebook', about: 'Full HD, pustí sa všade', wish: USUAL },
  { id: 'tv', name: 'Televízor a archív', about: '4K v najlepšej kvalite', wish: { ...USUAL, lines: 2160, codec: 'h265', quality: 'best' } },
  { id: 'reels', name: 'Reels, Shorts, TikTok', about: 'Na výšku, orezané okolo motívu', wish: { ...USUAL, shape: 'upright', quality: 'best' } },
  { id: 'chat', name: 'Poslať v správe', about: 'Malý súbor na WhatsApp či e-mail', wish: { ...USUAL, lines: 720, quality: 'small', audio_kbps: 128 } },
];

export const SHAPES: { value: Shape; text: string; ratio: string }[] = [
  { value: 'wide', text: 'Na šírku', ratio: '16 / 9' },
  { value: 'upright', text: 'Na výšku', ratio: '9 / 16' },
  { value: 'square', text: 'Štvorec', ratio: '1 / 1' },
  { value: 'portrait', text: 'Portrét', ratio: '4 / 5' },
  { value: 'cinema', text: 'Kino', ratio: '21 / 9' },
];

export const LINES = [
  { value: '720', text: '720p' },
  { value: '1080', text: 'Full HD' },
  { value: '1440', text: '2K' },
  { value: '2160', text: '4K' },
];

export const CODECS: { value: CodecName; text: string; about: string }[] = [
  { value: 'h264', text: 'H.264', about: 'Prehrá sa úplne všade. Najistejšia voľba.' },
  { value: 'h265', text: 'H.265', about: 'Rovnaký obraz v menšom súbore a jemnejšie prechody farieb. Staršie zariadenia ho nevedia.' },
  { value: 'av1', text: 'AV1', about: 'Najmenší súbor, vhodný na YouTube. Prehrá ho len novšie zariadenie.' },
  { value: 'pro_res', text: 'ProRes', about: 'Na ďalší strih v inom programe. Súbory sú obrovské.' },
];

export const QUALITIES: { value: QualityName; text: string }[] = [
  { value: 'small', text: 'Menší súbor' },
  { value: 'balanced', text: 'Vyvážená' },
  { value: 'best', text: 'Najlepšia' },
];

export const RATES: { value: FrameRate; text: string }[] = [
  { value: '24000/1001', text: '23,976' },
  { value: '24/1', text: '24' },
  { value: '25/1', text: '25' },
  { value: '30000/1001', text: '29,97' },
  { value: '30/1', text: '30' },
  { value: '50/1', text: '50' },
  { value: '60000/1001', text: '59,94' },
  { value: '60/1', text: '60' },
];

export const SOUNDS = [
  { value: '0', text: 'Bez zvuku' },
  { value: '128', text: '128 kb/s' },
  { value: '192', text: '192 kb/s' },
  { value: '256', text: '256 kb/s' },
  { value: '320', text: '320 kb/s' },
];

const same = (a: ExportWish, b: ExportWish) => (Object.keys(USUAL) as (keyof ExportWish)[]).every((k) => a[k] === b[k]);
export const readyFor = (wish: ExportWish) => READY.find((r) => same(r.wish, wish))?.id ?? null;

const KEY = 'aerodirector.export';

/** The choice of the last time. */
export function lastWish(): ExportWish {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<ExportWish> | null;
    const wish = { ...USUAL, ...kept };
    const known =
      SHAPES.some((s) => s.value === wish.shape) &&
      CODECS.some((c) => c.value === wish.codec) &&
      QUALITIES.some((q) => q.value === wish.quality) &&
      Number.isInteger(wish.lines);
    return known ? wish : USUAL;
  } catch {
    return USUAL;
  }
}

export function keepWish(wish: ExportWish) {
  try {
    localStorage.setItem(KEY, JSON.stringify(wish));
  } catch {
    // Not kept, nothing lost.
  }
}
