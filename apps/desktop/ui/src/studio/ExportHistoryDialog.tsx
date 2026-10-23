import { useMemo } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import { ProgressBar } from '../components/ProgressBar';
import { useJobs } from '../project/jobStore';
import type { JobStatus } from '../bindings';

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
            <div style={{ wordBreak: 'break-all' }}>
              Saved to: {job.completion.path}
            </div>
          )}
          <div>Wall time: {formatWallTime(job.completion.wall_time_ms)}</div>
        </div>
      )}

      {job.state === 'Failed' && job.error && (
        <div style={{ color: 'var(--color-text-error, #f44336)' }}>
          {job.error.code}: {job.error.message}
        </div>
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
  const { jobs } = useJobs();

  const exportJobs = useMemo(
    () => Object.values(jobs)
      .filter((j) => j.kind === 'Export')
      .sort((a, b) => b.id - a.id),
    [jobs],
  );

  return (
    <Modal onClose={onClose} aria-label="Export History">
      <h2>Export History</h2>

      {exportJobs.length === 0 ? (
        <p style={{ color: 'var(--color-text-muted, #666)', textAlign: 'center', padding: '16px 0' }}>
          No exports yet. Use the Export button to start your first export.
        </p>
      ) : (
        <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
          {exportJobs.map((job) => (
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
