import { useState, useEffect } from 'react';
import { applyEdit, mockMedia } from '../api/mock';

interface SourceMonitorProps {
  setRev: (updater: (r: number) => number) => void;
}

export function SourceMonitor({ setRev }: SourceMonitorProps) {
  const [markIn, setMarkIn] = useState<number | null>(null);
  const [markOut, setMarkOut] = useState<number | null>(null);
  useEffect(() => {
    const handleKeyDown = async (e: KeyboardEvent) => {
      if (e.key === 'i' || e.key === 'I') setMarkIn(0);
      if (e.key === 'o' || e.key === 'O') setMarkOut(30000);
      if (e.key === 'e' || e.key === 'E') {
        await applyEdit('0', {
          type: 'append',
          clip_id: Date.now().toString(),
          media_id: mockMedia[0].id,
          source_in: { num: markIn?.toString() || '0', den: '1' },
          source_out: { num: markOut?.toString() || '30000', den: '1' },
        });
        setRev((r) => r + 1);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [markIn, markOut, setRev]);
  return (
    <div className="Monitor" style={{ flex: 1, flexDirection: 'column' }}>
      Source Monitor<br />
      In: {markIn} Out: {markOut}<br />
      Press I/O to mark, E to append
    </div>
  );
}
