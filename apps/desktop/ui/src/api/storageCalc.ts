export const BITRATE_PRESETS: ReadonlyArray<{ label: string; Mbps: number }> = [
  { label: '1080p30 H.264', Mbps: 10 },
  { label: '1080p60 H.264', Mbps: 20 },
  { label: '4K30 H.265', Mbps: 45 },
  { label: '4K60 H.265', Mbps: 80 },
  { label: '4K ProRes 422', Mbps: 880 },
  { label: '6K ProRes 422', Mbps: 1960 },
];

export function megabitsToBytes(megabits: number): number {
  if (!Number.isFinite(megabits) || megabits < 0) return 0;
  return megabits * 125000;
}

export function storageForBitrate(mbps: number, seconds: number): number {
  if (!Number.isFinite(mbps) || !Number.isFinite(seconds) || mbps < 0 || seconds < 0) return 0;
  return megabitsToBytes(mbps * seconds);
}

export function recordingTime(mbps: number, availableBytes: number): number {
  if (!Number.isFinite(mbps) || mbps <= 0) return 0;
  if (!Number.isFinite(availableBytes) || availableBytes < 0) return 0;
  return (availableBytes * 8) / (mbps * 1_000_000);
}

export function transferTime(bytes: number, bandwidthMbps: number): number {
  if (!Number.isFinite(bytes) || bytes < 0) return 0;
  if (!Number.isFinite(bandwidthMbps) || bandwidthMbps <= 0) return 0;
  return bytes / (bandwidthMbps * 125000);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes === 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, i);
  return `${val < 10 ? val.toFixed(2) : val < 100 ? val.toFixed(1) : val.toFixed(0)} ${units[i]}`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0s';
  if (seconds === 0) return '0s';
  if (seconds < 1) return `${Math.round(seconds * 1000)}ms`;
  if (seconds < 60) return `${seconds.toFixed(1)}s`;
  const totalMin = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  if (totalMin < 60) return `${totalMin}m ${s.toString().padStart(2, '0')}s`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h ${m.toString().padStart(2, '0')}m`;
}

export function parseDuration(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;

  const hms = /^(\d+):(\d{1,2}):(\d{1,2})$/.exec(s);
  if (hms) {
    const h = Number(hms[1]);
    const m = Number(hms[2]);
    const sec = Number(hms[3]);
    if (m >= 60 || sec >= 60) return null;
    return (h * 3600 + m * 60 + sec);
  }

  const ms = /^(\d+):(\d{1,2})$/.exec(s);
  if (ms) {
    const m = Number(ms[1]);
    const sec = Number(ms[2]);
    if (sec >= 60) return null;
    return m * 60 + sec;
  }

  const plain = /^(\d+(?:\.\d+)?)\s*(s|sec|m|min|h|hr)?$/i.exec(s);
  if (plain) {
    const val = Number(plain[1]);
    const unit = (plain[2] || 's').toLowerCase();
    if (!Number.isFinite(val) || val < 0) return null;
    if (unit === 'h' || unit === 'hr') return val * 3600;
    if (unit === 'm' || unit === 'min') return val * 60;
    return val;
  }

  return null;
}
