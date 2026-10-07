// Canonical typed ids: `<prefix>_<16 lowercase hex digits>` (aero-core/src/ids.rs).
// All values are BigInt-backed; no floating point.

export type IdPrefix = 'prj' | 'trk' | 'clp' | 'med' | 'dft' | 'grt' | 'tsk' | 'txn' | 'brn';

const HEX = /^[0-9a-f]{16}$/;

export function formatId(prefix: IdPrefix, value: bigint): string {
  if (value < 0n || value > 0xffffffffffffffffn) {
    throw new RangeError('id value out of u64 range');
  }
  return `${prefix}_${value.toString(16).padStart(16, '0')}`;
}

export function parseId(id: string): { prefix: string; value: bigint } | null {
  const at = id.indexOf('_');
  if (at <= 0) return null;
  const prefix = id.slice(0, at);
  const hex = id.slice(at + 1);
  if (!HEX.test(hex)) return null;
  return { prefix, value: BigInt(`0x${hex}`) };
}

export function isCanonicalId(id: string, prefix: IdPrefix): boolean {
  const parsed = parseId(id);
  return parsed !== null && parsed.prefix === prefix;
}

// The fixed MVP magnetic video track (aero-core/src/model.rs: V1 = TrackId(1)).
export const TRACK_V1 = formatId('trk', 1n);

// Next free id of a prefix: max existing canonical id + 1, so fresh ids never
// collide with clips already in the project.
export function nextId(prefix: IdPrefix, existing: Iterable<string>, first = 1n): bigint {
  let max = 0n;
  for (const id of existing) {
    const parsed = parseId(id);
    if (parsed && parsed.prefix === prefix && parsed.value > max) max = parsed.value;
  }
  return max > 0n ? max + 1n : first;
}
