import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { useJobs, isClearableExport } from '../project/jobStore';
import { nativeApi } from '../api/native';
import type { JobStatus } from '../bindings';

type StatusFilter = 'All' | 'Active' | 'Completed' | 'Failed';

const STATUS_FILTERS: { label: string; value: StatusFilter }[] = [
  { label: 'All', value: 'All' },
  { label: 'Active', value: 'Active' },
  { label: 'Completed', value: 'Completed' },
  { label: 'Failed', value: 'Failed' },
];

function matchesFilter(state: JobStatus['state'], filter: StatusFilter): boolean {
  switch (filter) {
    case 'All': return true;
    case 'Active': return state === 'Queued' || state === 'Running';
    case 'Completed': return state === 'Done';
    case 'Failed': return state === 'Failed' || state === 'Cancelled';
  }
}

interface ExportHistoryDialogProps {
  onClose: () => void;
}

function formatWallTime(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const min = Math.floor(totalSec / 60);
  const sec = totalSec % 60;
  return min > 0 ? `${min}m ${sec}s` : `${sec}s`;
}

function stateLabel(state: JobStatus['state']): string {
  switch (state) {
    case 'Queued': return 'Queued';
    case 'Running': return 'Running';
    case 'Done': return 'Completed';
    case 'Failed': return 'Failed';
    case 'Cancelled': return 'Cancelled';
  }
}

function stateColor(state: JobStatus['state']): string {
  switch (state) {
    case 'Done': return 'var(--color-text-success, #4caf50)';
    case 'Failed': return 'var(--color-text-error, #f44336)';
    case 'Cancelled': return 'var(--color-text-muted, #999)';
    case 'Running': return 'var(--color-text-info, #2196f3)';
    case 'Queued': return 'var(--color-text-muted, #999)';
  }
}

function ExportJobRow({ job }: { job: JobStatus }) {
  const progress = useMemo(() => {
    if (job.percent !== null) return job.percent;
    if (job.frames_done !== null && job.total_frames !== null && job.total_frames > 0) {
      return (job.frames_done / job.total_frames) * 100;
    }
    return null;
  }, [job.percent, job.frames_done, job.total_frames]);

  const revealPath = job.state === 'Done' && job.completion?.path ? job.completion.path : null;
  const [revealStatus, setRevealStatus] = useState<'idle' | 'revealed' | 'failed'>('idle');
  const revealTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const revealGenRef = useRef(0);

  const errorMessage = job.state === 'Failed' && job.error ? `${job.error.code}: ${job.error.message}` : null;
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const copyGenRef = useRef(0);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (revealTimerRef.current !== null) clearTimeout(revealTimerRef.current);
      if (copyTimerRef.current !== null) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleReveal = async () => {
    if (!revealPath) return;
    if (revealTimerRef.current !== null) {
      clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
    const thisGen = ++revealGenRef.current;
    try {
      await nativeApi.revealInExplorer(revealPath);
      if (mountedRef.current && revealGenRef.current === thisGen) setRevealStatus('revealed');
    } catch {
      if (mountedRef.current && revealGenRef.current === thisGen) setRevealStatus('failed');
    }
    if (mountedRef.current && revealGenRef.current === thisGen) {
      revealTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setRevealStatus('idle');
        revealTimerRef.current = null;
      }, 2000);
    }
  };

  const handleCopyError = async () => {
    if (!errorMessage) return;
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    const thisGen = ++copyGenRef.current;
    try {
      await navigator.clipboard.writeText(errorMessage);
      if (mountedRef.current && copyGenRef.current === thisGen) setCopyStatus('copied');
    } catch {
      if (mountedRef.current && copyGenRef.current === thisGen) setCopyStatus('failed');
    }
    if (mountedRef.current && copyGenRef.current === thisGen) {
      copyTimerRef.current = setTimeout(() => {
        if (mountedRef.current) setCopyStatus('idle');
        copyTimerRef.current = null;
      }, 2000);
    }
  };

  return (
    <div style={{
      padding: '8px 0',
      borderBottom: '1px solid var(--color-border, #eee)',
      fontSize: '12px',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
        <span style={{ fontWeight: 600 }}>Export #{job.id}</span>
        <span style={{ color: stateColor(job.state), fontWeight: 500 }}>
          {stateLabel(job.state)}
        </span>
      </div>

      {job.state === 'Running' && progress !== null && (
        <ProgressBar progress={progress} />
      )}

      {job.state === 'Done' && job.completion && (
        <div style={{ color: 'var(--color-text-muted, #666)', lineHeight: '1.6' }}>
          {job.completion.path && (
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ wordBreak: 'break-all', flex: 1 }}>
                Saved to: {job.completion.path}
              </span>
              {revealPath && (
                <button
                  onClick={handleReveal}
                  aria-label={
                    revealStatus === 'revealed' ? 'Folder opened' :
                    revealStatus === 'failed' ? 'Could not open folder' :
                    'Show in folder'
                  }
                  title="Show in folder"
                  style={{
                    padding: '2px 8px',
                    fontSize: '11px',
                    fontWeight: 500,
                    borderRadius: '4px',
                    border: `1px solid ${
                      revealStatus === 'failed' ? 'var(--color-text-error, #f44336)' :
                      revealStatus === 'revealed' ? 'var(--color-text-success, #4caf50)' :
                      'var(--color-border, #ccc)'
                    }`,
                    background: revealStatus === 'failed' ? 'var(--color-bg-error, #ffebee)' :
                      revealStatus === 'revealed' ? 'var(--color-bg-success, #e8f5e9)' : 'transparent',
                    color: revealStatus === 'failed' ? 'var(--color-text-error, #f44336)' :
                      revealStatus === 'revealed' ? 'var(--color-text-success, #4caf50)' :
                      'var(--color-text, #111)',
                    cursor: 'pointer',
                    whiteSpace: 'nowrap',
                    flexShrink: 0,
                  }}
                >
                  {revealStatus === 'revealed' ? '✓ Opened' :
                   revealStatus === 'failed' ? '✗ Failed' :
                   'Show in folder'}
                </button>
              )}
            </div>
          )}
          <div aria-live="polite" style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0,0,0,0)' }}>
            {revealStatus === 'revealed' ? 'Folder opened' :
             revealStatus === 'failed' ? 'Could not open folder' : ''}
          </div>
          <div>Wall time: {formatWallTime(job.completion.wall_time_ms)}</div>
        </div>
      )}

      {job.state === 'Failed' && job.error && (
        <>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
            <div style={{ color: 'var(--color-text-error, #f44336)', flex: 1, wordBreak: 'break-word' }}>
              {job.error.code}: {job.error.message}
            </div>
            {errorMessage && (
              <button
                onClick={handleCopyError}
                aria-label={
                  copyStatus === 'copied' ? 'Error copied to clipboard' :
                  copyStatus === 'failed' ? 'Could not copy error' :
                  'Copy error message'
                }
                title="Copy error"
                style={{
                  padding: '2px 8px',
                  fontSize: '11px',
                  fontWeight: 500,
                  borderRadius: '4px',
                  border: `1px solid ${
                    copyStatus === 'failed' ? 'var(--color-text-error, #f44336)' :
                    copyStatus === 'copied' ? 'var(--color-text-success, #4caf50)' :
                    'var(--color-border, #ccc)'
                  }`,
                  background: copyStatus === 'failed' ? 'var(--color-bg-error, #ffebee)' :
                    copyStatus === 'copied' ? 'var(--color-bg-success, #e8f5e9)' : 'transparent',
                  color: copyStatus === 'failed' ? 'var(--color-text-error, #f44336)' :
                    copyStatus === 'copied' ? 'var(--color-text-success, #4caf50)' :
                    'var(--color-text, #111)',
                  cursor: 'pointer',
                  whiteSpace: 'nowrap',
                  flexShrink: 0,
                }}
              >
                {copyStatus === 'copied' ? '✓ Copied' :
                 copyStatus === 'failed' ? '✗ Failed' :
                 'Copy'}
              </button>
            )}
          </div>
          <div aria-live="polite" style={{ position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0,0,0,0)' }}>
            {copyStatus === 'copied' ? 'Error copied to clipboard' :
             copyStatus === 'failed' ? 'Could not copy error' : ''}
          </div>
        </>
      )}

      {job.state === 'Cancelled' && (
        <div style={{ color: 'var(--color-text-muted, #999)' }}>
          Export was cancelled by the user.
        </div>
      )}

      {job.state === 'Queued' && (
        <div style={{ color: 'var(--color-text-muted, #999)' }}>
          Waiting to start...
        </div>
      )}
    </div>
  );
}

export function ExportHistoryDialog({ onClose }: ExportHistoryDialogProps) {
  const { jobs, clearCompletedExports } = useJobs();
  const [filter, setFilter] = useState<StatusFilter>('All');
  const [confirmingClear, setConfirmingClear] = useState(false);

  const exportJobs = useMemo(
    () => Object.values(jobs)
      .filter((j) => j.kind === 'Export')
      .sort((a, b) => b.id - a.id),
    [jobs],
  );

  const filteredJobs = useMemo(
    () => (filter === 'All' ? exportJobs : exportJobs.filter((j) => matchesFilter(j.state, filter))),
    [exportJobs, filter],
  );

  const filterCounts = useMemo(() => {
    const counts: Record<StatusFilter, number> = { All: exportJobs.length, Active: 0, Completed: 0, Failed: 0 };
    for (const j of exportJobs) {
      if (j.state === 'Queued' || j.state === 'Running') counts.Active++;
      else if (j.state === 'Done') counts.Completed++;
      else counts.Failed++;
    }
    return counts;
  }, [exportJobs]);

  const clearableCount = useMemo(
    () => exportJobs.filter(isClearableExport).length,
    [exportJobs],
  );

  useEffect(() => {
    if (clearableCount === 0) setConfirmingClear(false);
  }, [clearableCount]);

  const handleClearClick = () => {
    if (confirmingClear) {
      clearCompletedExports();
      setFilter('All');
      setConfirmingClear(false);
    } else {
      setConfirmingClear(true);
    }
  };

  const handleFilterChange = (value: StatusFilter) => {
    setFilter(value);
    setConfirmingClear(false);
  };

  return (
    <Modal onClose={onClose} aria-label="Export History">
      <h2>Export History</h2>

      {exportJobs.length > 0 && (
        <div style={{ display: 'flex', gap: '4px', marginBottom: '8px', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: '4px', flex: 1 }}>
            {STATUS_FILTERS.map((f) => (
              <button
                key={f.value}
                onClick={() => handleFilterChange(f.value)}
                aria-pressed={filter === f.value}
                style={{
                  padding: '4px 10px',
                  fontSize: '11px',
                  fontWeight: filter === f.value ? 600 : 400,
                  borderRadius: '4px',
                  border: '1px solid var(--color-border, #ccc)',
                  background: filter === f.value ? 'var(--color-bg-active, #e0e7ff)' : 'transparent',
                  color: filter === f.value ? 'var(--color-text, #111)' : 'var(--color-text-muted, #666)',
                  cursor: 'pointer',
                }}
              >
                {f.label} ({filterCounts[f.value]})
              </button>
            ))}
          </div>
          {clearableCount > 0 && (
            <button
              onClick={handleClearClick}
              aria-label={confirmingClear
                ? `Confirm clearing ${clearableCount} completed export${clearableCount !== 1 ? 's' : ''}`
                : `Clear ${clearableCount} completed export${clearableCount !== 1 ? 's' : ''}`}
              style={{
                padding: '4px 10px',
                fontSize: '11px',
                fontWeight: 500,
                borderRadius: '4px',
                border: confirmingClear
                  ? '1px solid var(--color-text-error, #f44336)'
                  : '1px solid var(--color-border, #ccc)',
                background: confirmingClear ? 'var(--color-bg-error, #ffebee)' : 'transparent',
                color: confirmingClear ? 'var(--color-text-error, #f44336)' : 'var(--color-text-muted, #666)',
                cursor: 'pointer',
                whiteSpace: 'nowrap',
              }}
            >
              {confirmingClear ? 'Confirm Clear' : `Clear (${clearableCount})`}
            </button>
          )}
        </div>
      )}

      {exportJobs.length === 0 ? (
        <p style={{ color: 'var(--color-text-muted, #666)', textAlign: 'center', padding: '16px 0' }}>
          No exports yet. Use the Export button to start your first export.
        </p>
      ) : filteredJobs.length === 0 ? (
        <p style={{ color: 'var(--color-text-muted, #666)', textAlign: 'center', padding: '16px 0' }}>
          No {filter.toLowerCase()} exports.
        </p>
      ) : (
        <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
          {filteredJobs.map((job) => (
            <ExportJobRow key={job.id} job={job} />
          ))}
        </div>
      )}

      <div className="Modal-actions">
        <Button onClick={onClose}>Close</Button>
      </div>
    </Modal>
  );
}
