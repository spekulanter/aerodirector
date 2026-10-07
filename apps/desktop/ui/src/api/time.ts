export const FLICKS_PER_SECOND = 705600000n;

export function formatSeqTime(flicks: number, fpsNum: number, fpsDen: number): string {
  const f = BigInt(flicks);
  const num = BigInt(fpsNum);
  const den = BigInt(fpsDen);
  
  // frames = floor(flicks × fpsNum / (705600000 × fpsDen))
  const frames = (f * num) / (FLICKS_PER_SECOND * den);
  
  // the nominal timecode base = ceil(fpsNum / fpsDen)
  const fps = (num + den - 1n) / den;
  
  const totalSeconds = frames / fps;
  const h = totalSeconds / 3600n;
  const m = (totalSeconds % 3600n) / 60n;
  const s = totalSeconds % 60n;
  const ff = frames % fps;
  
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}:${ff.toString().padStart(2, '0')}`;
}
