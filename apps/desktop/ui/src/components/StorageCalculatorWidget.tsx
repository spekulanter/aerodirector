import { useState, useMemo } from 'react';
import {
  storageForBitrate,
  recordingTime,
  transferTime,
  formatBytes,
  formatDuration,
  parseDuration,
  BITRATE_PRESETS,
} from '../api/storageCalc';

type Tab = 'storage' | 'time' | 'transfer';

const styles = {
  overlay: {
    position: 'fixed' as const,
    bottom: 16,
    right: 16,
    zIndex: 9999,
    fontFamily: 'system-ui, -apple-system, sans-serif',
  },
  collapsed: {
    background: '#1e1e1e',
    color: '#e0e0e0',
    border: '1px solid #444',
    borderRadius: 6,
    padding: '6px 12px',
    cursor: 'pointer',
    fontSize: 12,
    display: 'flex' as const,
    alignItems: 'center' as const,
    gap: 6,
  },
  expanded: {
    background: '#1e1e1e',
    color: '#e0e0e0',
    border: '1px solid #444',
    borderRadius: 8,
    padding: 16,
    width: 330,
    fontSize: 13,
  },
  header: {
    display: 'flex' as const,
    justifyContent: 'space-between' as const,
    alignItems: 'center' as const,
    marginBottom: 10,
  },
  title: { fontWeight: 600, fontSize: 14 },
  closeBtn: {
    background: 'none', border: 'none', color: '#888',
    cursor: 'pointer', fontSize: 16, padding: '2px 6px', lineHeight: 1,
  },
  tabs: {
    display: 'flex' as const, gap: 4, marginBottom: 12,
  },
  tab: (active: boolean) => ({
    flex: 1, padding: '5px 0', fontSize: 11, textAlign: 'center' as const,
    background: active ? '#3a3a3a' : '#2d2d2d',
    color: active ? '#fff' : '#888',
    border: 'none', borderRadius: 4, cursor: 'pointer',
  }),
  fieldGroup: { marginBottom: 8 },
  label: { display: 'block' as const, fontSize: 11, color: '#888', marginBottom: 2 },
  input: {
    width: '100%', background: '#2d2d2d', border: '1px solid #555',
    borderRadius: 4, color: '#e0e0e0', padding: '6px 8px', fontSize: 13,
    fontFamily: 'monospace', boxSizing: 'border-box' as const,
  },
  select: {
    width: '100%', background: '#2d2d2d', border: '1px solid #555',
    borderRadius: 4, color: '#e0e0e0', padding: '6px 8px', fontSize: 13,
  },
  result: {
    background: '#2d2d2d', border: '1px solid #555', borderRadius: 4,
    padding: '8px 10px', fontSize: 15, fontFamily: 'monospace',
    textAlign: 'center' as const, marginTop: 10,
  },
  error: { color: '#e57373', fontSize: 11, marginTop: 4 },
};

export function StorageCalculatorWidget() {
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('storage');
  const [bitrate, setBitrate] = useState('10');
  const [durationStr, setDurationStr] = useState('1:00');
  const [availableStr, setAvailableStr] = useState('64');
  const [availableUnit, setAvailableUnit] = useState<'GB' | 'TB'>('GB');
  const [bandwidthStr, setBandwidthStr] = useState('100');
  const [presetIdx, setPresetIdx] = useState(-1);

  const applyPreset = (idx: number) => {
    setPresetIdx(idx);
    if (idx >= 0 && idx < BITRATE_PRESETS.length) {
      setBitrate(String(BITRATE_PRESETS[idx].Mbps));
    }
  };

  const storageResult = useMemo(() => {
    if (tab !== 'storage') return null;
    const mbps = Number(bitrate);
    const secs = parseDuration(durationStr);
    if (!Number.isFinite(mbps) || mbps <= 0 || secs === null || secs <= 0) return null;
    return formatBytes(storageForBitrate(mbps, secs));
  }, [tab, bitrate, durationStr]);

  const timeResult = useMemo(() => {
    if (tab !== 'time') return null;
    const mbps = Number(bitrate);
    const val = Number(availableStr);
    if (!Number.isFinite(mbps) || mbps <= 0 || !Number.isFinite(val) || val <= 0) return null;
    const multiplier = availableUnit === 'TB' ? 1e12 : 1e9;
    return formatDuration(recordingTime(mbps, val * multiplier));
  }, [tab, bitrate, availableStr, availableUnit]);

  const transferResult = useMemo(() => {
    if (tab !== 'transfer') return null;
    const storageVal = Number(bitrate);
    const secs = parseDuration(durationStr);
    const bw = Number(bandwidthStr);
    if (!Number.isFinite(storageVal) || storageVal <= 0 || secs === null || secs <= 0) return null;
    if (!Number.isFinite(bw) || bw <= 0) return null;
    const bytes = storageForBitrate(storageVal, secs);
    return formatDuration(transferTime(bytes, bw));
  }, [tab, bitrate, durationStr, bandwidthStr]);

  const hasInputError = (result: string | null, inputs: (string | null)[]) =>
    result === null && inputs.some((v) => v !== null && v.trim() !== '');

  if (!open) {
    return (
      <div style={styles.overlay}>
        <button
          type="button" style={styles.collapsed}
          onClick={() => setOpen(true)}
          aria-label="Open storage calculator" title="Storage Calculator"
        >
          <span aria-hidden="true">💾</span>
          <span>Storage Calc</span>
        </button>
      </div>
    );
  }

  return (
    <div style={styles.overlay}>
      <div style={styles.expanded} role="dialog" aria-label="Storage Calculator">
        <div style={styles.header}>
          <span style={styles.title}>Storage Calculator</span>
          <button type="button" style={styles.closeBtn} onClick={() => setOpen(false)} aria-label="Close">✕</button>
        </div>

        <div style={styles.tabs} role="tablist">
          {(['storage', 'time', 'transfer'] as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} style={styles.tab(tab === t)} onClick={() => setTab(t)}>
              {t === 'storage' ? 'Storage' : t === 'time' ? 'Rec. Time' : 'Transfer'}
            </button>
          ))}
        </div>

        <div style={styles.fieldGroup}>
          <label style={styles.label} htmlFor="sc-bitrate">Bitrate (Mbps)</label>
          <input id="sc-bitrate" type="text" inputMode="decimal" value={bitrate}
            onChange={(e) => { setBitrate(e.target.value); setPresetIdx(-1); }} />
        </div>

        <div style={styles.fieldGroup}>
          <label style={styles.label} htmlFor="sc-preset">Preset</label>
          <select id="sc-preset" style={styles.select} value={presetIdx}
            onChange={(e) => applyPreset(Number(e.target.value))}>
            <option value={-1}>Custom</option>
            {BITRATE_PRESETS.map((p, i) => (
              <option key={p.label} value={i}>{p.label} — {p.Mbps} Mbps</option>
            ))}
          </select>
        </div>

        {tab === 'storage' && (
          <div style={styles.fieldGroup}>
            <label style={styles.label} htmlFor="sc-duration">Duration</label>
            <input id="sc-duration" type="text" placeholder="1:00 or 300s" value={durationStr}
              onChange={(e) => setDurationStr(e.target.value)} />
            {storageResult !== null ? (
              <div style={styles.result} role="status" aria-live="polite">{storageResult}</div>
            ) : hasInputError(null, [bitrate, durationStr]) ? (
              <div style={styles.error} role="alert">Enter valid bitrate and duration</div>
            ) : null}
          </div>
        )}

        {tab === 'time' && (
          <>
            <div style={styles.fieldGroup}>
              <label style={styles.label} htmlFor="sc-available">Available Space</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <input id="sc-available" type="text" inputMode="decimal" style={{ ...styles.input, flex: 1 }}
                  value={availableStr} onChange={(e) => setAvailableStr(e.target.value)} />
                <select style={{ ...styles.select, width: 60 }}
                  value={availableUnit} onChange={(e) => setAvailableUnit(e.target.value as 'GB' | 'TB')}>
                  <option value="GB">GB</option>
                  <option value="TB">TB</option>
                </select>
              </div>
            </div>
            {timeResult !== null ? (
              <div style={styles.result} role="status" aria-live="polite">{timeResult}</div>
            ) : hasInputError(null, [bitrate, availableStr]) ? (
              <div style={styles.error} role="alert">Enter valid bitrate and space</div>
            ) : null}
          </>
        )}

        {tab === 'transfer' && (
          <>
            <div style={styles.fieldGroup}>
              <label style={styles.label} htmlFor="sc-duration-t">File Size (via bitrate × duration)</label>
              <input id="sc-duration-t" type="text" placeholder="1:00" value={durationStr}
                onChange={(e) => setDurationStr(e.target.value)} />
            </div>
            <div style={styles.fieldGroup}>
              <label style={styles.label} htmlFor="sc-bandwidth">Network Bandwidth (Mbps)</label>
              <input id="sc-bandwidth" type="text" inputMode="decimal" value={bandwidthStr}
                onChange={(e) => setBandwidthStr(e.target.value)} />
            </div>
            {transferResult !== null ? (
              <div style={styles.result} role="status" aria-live="polite">{transferResult}</div>
            ) : hasInputError(null, [bitrate, durationStr, bandwidthStr]) ? (
              <div style={styles.error} role="alert">Enter valid bitrate, duration, and bandwidth</div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}
