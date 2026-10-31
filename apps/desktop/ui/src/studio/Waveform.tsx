// Audio waveform drawn from peak values (0..255): a mirrored shape, stretched
// to its box. `from`/`to` pick the part of the peaks to show (0..1).
interface WaveformProps {
  peaks: readonly number[];
  from?: number;
  to?: number;
  className?: string;
}

export function waveformPoints(peaks: readonly number[], from: number, to: number): string {
  const n = peaks.length;
  if (n === 0) return '';
  const start = Math.max(0, Math.min(n - 1, Math.floor(from * n)));
  const end = Math.max(start + 1, Math.min(n, Math.ceil(to * n)));
  const slice = peaks.slice(start, end);
  const top: string[] = [];
  const bottom: string[] = [];
  slice.forEach((p, i) => {
    const h = (p / 255) * 48;
    top.push(`${i},${(50 - h).toFixed(1)}`);
    bottom.push(`${i},${(50 + h).toFixed(1)}`);
  });
  return [...top, ...bottom.reverse()].join(' ');
}

export function Waveform({ peaks, from = 0, to = 1, className }: WaveformProps) {
  const points = waveformPoints(peaks, from, to);
  if (points === '') return null;
  const count = points.split(' ').length / 2;
  return (
    <svg className={className} viewBox={`0 0 ${Math.max(1, count - 1)} 100`} preserveAspectRatio="none" aria-hidden="true">
      <polygon points={points} fill="currentColor" />
    </svg>
  );
}
