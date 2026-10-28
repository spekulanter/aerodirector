import { useEffect, useState } from 'react';
import { loadWaveform } from './waveformLoader';
import { waveformSvgPath } from './waveformModel';

interface AudioWaveformProps {
  mediaId: string;
  proxyPath: string | null;
  width: number;
  height: number;
}

export function AudioWaveform({ mediaId, proxyPath, width, height }: AudioWaveformProps) {
  const [peaks, setPeaks] = useState<number[]>([]);

  useEffect(() => {
    let cancelled = false;
    setPeaks([]);
    loadWaveform(proxyPath).then((p) => {
      if (!cancelled) setPeaks(p);
    });
    return () => { cancelled = true; };
  }, [mediaId, proxyPath]);

  const d = waveformSvgPath(peaks, width, height);

  return (
    <svg
      className="AudioWaveform"
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
    >
      {d ? (
        <path d={d} fill="currentColor" />
      ) : (
        <line x1={0} y1={height / 2} x2={width} y2={height / 2} stroke="currentColor" strokeWidth={1} opacity={0.3} />
      )}
    </svg>
  );
}
