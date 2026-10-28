import type { EditRequest, MediaDescriptor } from '../bindings.ts';
import { formatId, nextId } from '../api/ids.ts';
import { frameToExactTime, parseFrameRate } from '../api/time.ts';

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
    
    // For audio files (frame_count=0), use duration instead of frame_count
    const isAudio = m.frame_count === 0 && m.has_audio;
    const sourceOut = isAudio
      ? { num: m.duration.ticks, den: `${m.duration.time_base.den}` }
      : frameToExactTime(BigInt(m.frame_count), rate);
    
    requests.push({
      type: 'append',
      clip_id: clipId,
      media_id: m.id,
      source_in: frameToExactTime(0n, rate),
      source_out: sourceOut,
    });
  }
  return requests;
}
