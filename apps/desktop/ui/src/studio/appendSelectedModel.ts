import type { EditRequest, MediaDescriptor } from '../bindings';
import { formatId, nextId } from '../api/ids';
import { frameToExactTime, parseFrameRate } from '../api/time';

export function buildAppendRequests(
  selectedIds: Set<string>,
  media: MediaDescriptor[],
  existingClipIds: Iterable<string>,
): EditRequest[] {
  const selected = media.filter((m) => selectedIds.has(m.id));
  if (selected.length === 0) return [];

  const requests: EditRequest[] = [];
  let counter = nextId('clp', existingClipIds);
  for (const m of selected) {
    const rate = parseFrameRate(`${m.frame_rate.num}/${m.frame_rate.den}`);
    if (!rate) continue;
    const clipId = formatId('clp', counter);
    counter += 1n;
    requests.push({
      type: 'append',
      clip_id: clipId,
      media_id: m.id,
      source_in: frameToExactTime(0n, rate),
      source_out: frameToExactTime(BigInt(m.frame_count), rate),
    });
  }
  return requests;
}
