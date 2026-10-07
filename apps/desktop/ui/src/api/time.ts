import { ExactTime } from './types';

export const FLICKS_PER_SECOND = 705600000n;

export function formatSeqTime(flicks: string, fpsNum: number, fpsDen: number): string {
  const f = BigInt(flicks);
  // frames = flicks / (FLICKS_PER_SECOND * fpsDen / fpsNum)
  // Simplified: frames = (f * BigInt(fpsNum)) / (FLICKS_PER_SECOND * BigInt(fpsDen))
  const frames = (f * BigInt(fpsNum)) / (FLICKS_PER_SECOND * BigInt(fpsDen));
  const fps = Math.round(fpsNum / fpsDen);
  
  const totalSeconds = Number(frames) / fps;
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = Math.floor(totalSeconds % 60);
  const ff = Number(frames) % fps;
  
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}:${ff.toString().padStart(2, '0')}`;
}
