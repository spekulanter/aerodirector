import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { useProject } from '../project/store';
import { nativeApi } from '../api/native';
import type { EditRequest, TimelineClip } from '../bindings';
import { prepareGain, prepareFade, dedupCommit, FLICKS_PER_SEC } from './inspectorAudioDedup';

interface InspectorProps {
  clip: TimelineClip | null;
  onExport: () => void;
  onQuickAdjust: () => void;
  onImport: () => void;
  onOneTap: () => void;
  disabled: boolean;
}

export function Inspector({ clip, onExport, onQuickAdjust, onImport, onOneTap, disabled }: InspectorProps) {
  const { edit, state } = useProject();

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%', overflow: 'auto' }}>
      <h3>Inspector</h3>
      {clip ? (
        <>
          <div style={{ fontSize: '12px', color: 'var(--color-text-muted)', marginBottom: 'var(--space-2)' }}>
            Clip {clip.clip_id.slice(-8)}
          </div>
          <AudioSection
            key={clip.clip_id}
            clip={clip}
            edit={edit}
          />
        </>
      ) : (
        <p style={{ color: 'var(--color-text-muted)' }}>Select a clip</p>
      )}

      <BackgroundMusicSection
        bgm={state?.background_music ?? null}
        edit={edit}
      />

      <div style={{ flex: 1 }} />
      <Button primary onClick={onExport} style={{ marginTop: 'var(--space-4)', width: '100%' }}>Export</Button>
      <Button onClick={onQuickAdjust} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Quick Adjust</Button>
      <Button onClick={onOneTap} style={{ marginTop: 'var(--space-2)', width: '100%' }}>One Tap</Button>
      <Button onClick={onImport} disabled={disabled} style={{ marginTop: 'var(--space-2)', width: '100%' }}>Import Media</Button>
    </div>
  );
}

interface AudioSectionProps {
  clip: TimelineClip;
  edit: (request: EditRequest) => Promise<boolean>;
}

function AudioSection({ clip, edit }: AudioSectionProps) {
  const [gainValue, setGainValue] = useState(clip.audio_gain_db);
  const editing = useRef(false);

  // Text buffer state for number inputs. While focused, the input shows
  // whatever the user types (including intermediate "-" or "."); the
  // committed numeric value is only updated on blur or Enter.
  const [gainText, setGainText] = useState(clip.audio_gain_db.toFixed(1));
  const [fadeInText, setFadeInText] = useState((clip.audio_fade_in / FLICKS_PER_SEC).toFixed(6));
  const [fadeOutText, setFadeOutText] = useState((clip.audio_fade_out / FLICKS_PER_SEC).toFixed(6));
  const gainFocused = useRef(false);
  const fadeInFocused = useRef(false);
  const fadeOutFocused = useRef(false);

  // Track last committed values to suppress duplicate submissions from
  // rapid mouseup/blur/keyup events while the clip hasn't changed.
  const lastCommittedGain = useRef(clip.audio_gain_db);
  const lastCommittedFadeIn = useRef(clip.audio_fade_in);
  const lastCommittedFadeOut = useRef(clip.audio_fade_out);

  // Queue state lives here (keyed by clip_id) so it resets on clip change.
  const inFlight = useRef(false);
  const queue = useRef<EditRequest[]>([]);

  const drainQueue = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      while (queue.current.length > 0) {
        const next = queue.current[0];
        let ok = false;
        try {
          ok = await edit(next);
        } catch {
          ok = false;
        }
        // Always pop the head request whether it succeeded or failed.
        // A rejected edit (e.g. fade exceeding half-duration) is discarded
        // so later valid edits can proceed without waiting for Retry.
        queue.current.shift();
        if (!ok) {
          // Reset dedup tracking to the clip's authoritative values so the
          // next user edit is compared against the last known good state.
          lastCommittedGain.current = clip.audio_gain_db;
          lastCommittedFadeIn.current = clip.audio_fade_in;
          lastCommittedFadeOut.current = clip.audio_fade_out;
          continue;
        }
      }
    } finally {
      inFlight.current = false;
    }
  }, [edit, clip]);

  const applyAudioEdit = useCallback(async (request: EditRequest) => {
    queue.current.push(request);
    await drainQueue();
  }, [drainQueue]);

  // Sync local state and dedup tracking when the clip's authoritative values change externally.
  useEffect(() => {
    if (editing.current) return;
    setGainValue(clip.audio_gain_db);
    lastCommittedGain.current = clip.audio_gain_db;
    lastCommittedFadeIn.current = clip.audio_fade_in;
    lastCommittedFadeOut.current = clip.audio_fade_out;
    // Also sync text buffers when not focused.
    if (!gainFocused.current) setGainText(clip.audio_gain_db.toFixed(1));
    if (!fadeInFocused.current) setFadeInText((clip.audio_fade_in / FLICKS_PER_SEC).toFixed(6));
    if (!fadeOutFocused.current) setFadeOutText((clip.audio_fade_out / FLICKS_PER_SEC).toFixed(6));
  }, [clip.clip_id, clip.audio_gain_db, clip.audio_fade_in, clip.audio_fade_out]);

  const gainDb = clip.audio_gain_db;
  const fadeInSec = clip.audio_fade_in / FLICKS_PER_SEC;
  const fadeOutSec = clip.audio_fade_out / FLICKS_PER_SEC;
  // Duration-aware cap: fades must not exceed half the clip duration.
  const clipDurationSec = clip.duration / FLICKS_PER_SEC;
  const halfDurationSec = clipDurationSec / 2;

  const handleGainSliderChange = (newGain: number) => {
    editing.current = true;
    const safe = Number.isFinite(newGain) ? newGain : 0;
    setGainValue(safe);
    setGainText(safe.toFixed(1));
  };

  const commitGain = () => {
    const rounded = prepareGain(gainValue);
    setGainValue(rounded);
    setGainText(rounded.toFixed(1));
    editing.current = false;
    const value = dedupCommit(rounded, lastCommittedGain.current);
    if (value !== null) {
      lastCommittedGain.current = value;
      void applyAudioEdit({ type: 'set_audio_gain', clip_id: clip.clip_id, gain_db: value });
    }
  };

  const commitGainFromText = () => {
    const parsed = parseFloat(gainText);
    const rounded = prepareGain(Number.isFinite(parsed) ? parsed : gainValue);
    setGainValue(rounded);
    setGainText(rounded.toFixed(1));
    editing.current = false;
    const value = dedupCommit(rounded, lastCommittedGain.current);
    if (value !== null) {
      lastCommittedGain.current = value;
      void applyAudioEdit({ type: 'set_audio_gain', clip_id: clip.clip_id, gain_db: value });
    }
  };

  const commitFadeInFromText = () => {
    const parsed = parseFloat(fadeInText);
    const safe = Number.isFinite(parsed) ? Math.max(0, parsed) : clip.audio_fade_in / FLICKS_PER_SEC;
    const aligned = prepareFade(safe, halfDurationSec);
    setFadeInText((aligned / FLICKS_PER_SEC).toFixed(6));
    editing.current = false;
    const value = dedupCommit(aligned, lastCommittedFadeIn.current);
    if (value !== null) {
      lastCommittedFadeIn.current = value;
      void applyAudioEdit({ type: 'set_audio_fade_in', clip_id: clip.clip_id, duration: value });
    }
  };

  const commitFadeOutFromText = () => {
    const parsed = parseFloat(fadeOutText);
    const safe = Number.isFinite(parsed) ? Math.max(0, parsed) : clip.audio_fade_out / FLICKS_PER_SEC;
    const aligned = prepareFade(safe, halfDurationSec);
    setFadeOutText((aligned / FLICKS_PER_SEC).toFixed(6));
    editing.current = false;
    const value = dedupCommit(aligned, lastCommittedFadeOut.current);
    if (value !== null) {
      lastCommittedFadeOut.current = value;
      void applyAudioEdit({ type: 'set_audio_fade_out', clip_id: clip.clip_id, duration: value });
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent, commit: () => void) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      commit();
    }
  };

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Audio</h4>

      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Gain (dB)
        </label>
        <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
          <input
            type="range"
            min={-60}
            max={12}
            step={0.1}
            value={gainValue}
            onChange={(e) => handleGainSliderChange(parseFloat(e.target.value))}
            onMouseUp={commitGain}
            onKeyUp={commitGain}
            onBlur={commitGain}
            style={{ flex: 1 }}
          />
          <input
            type="text"
            inputMode="decimal"
            value={gainText}
            onChange={(e) => setGainText(e.target.value)}
            onFocus={() => { gainFocused.current = true; }}
            onBlur={() => { gainFocused.current = false; commitGainFromText(); }}
            onKeyDown={(e) => handleKeyDown(e, commitGainFromText)}
            style={{ width: '60px', fontSize: '11px' }}
          />
        </div>
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {gainDb.toFixed(1)} dB
        </div>
      </div>

      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Fade-in (seconds)
        </label>
        <input
          type="text"
          inputMode="decimal"
          value={fadeInText}
          onChange={(e) => setFadeInText(e.target.value)}
          onFocus={() => { fadeInFocused.current = true; }}
          onBlur={() => { fadeInFocused.current = false; commitFadeInFromText(); }}
          onKeyDown={(e) => handleKeyDown(e, commitFadeInFromText)}
          style={{ width: '80px', fontSize: '11px' }}
        />
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {fadeInSec.toFixed(6)}s
        </div>
      </div>

      <div style={{ marginBottom: 'var(--space-2)' }}>
        <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
          Fade-out (seconds)
        </label>
        <input
          type="text"
          inputMode="decimal"
          value={fadeOutText}
          onChange={(e) => setFadeOutText(e.target.value)}
          onFocus={() => { fadeOutFocused.current = true; }}
          onBlur={() => { fadeOutFocused.current = false; commitFadeOutFromText(); }}
          onKeyDown={(e) => handleKeyDown(e, commitFadeOutFromText)}
          style={{ width: '80px', fontSize: '11px' }}
        />
        <div style={{ fontSize: '10px', color: 'var(--color-text-muted)' }}>
          Current: {fadeOutSec.toFixed(6)}s
        </div>
      </div>
    </div>
  );
}

interface BackgroundMusicSectionProps {
  bgm: { file_path: string; volume_db: number } | null;
  edit: (request: EditRequest) => Promise<boolean>;
}

function BackgroundMusicSection({ bgm, edit }: BackgroundMusicSectionProps) {
  const [volumeValue, setVolumeValue] = useState(bgm?.volume_db ?? 0);
  const [volumeText, setVolumeText] = useState((bgm?.volume_db ?? 0).toFixed(1));
  const editing = useRef(false);
  const volumeFocused = useRef(false);
  const lastCommittedVolume = useRef(bgm?.volume_db ?? 0);

  useEffect(() => {
    if (editing.current) return;
    const v = bgm?.volume_db ?? 0;
    lastCommittedVolume.current = v;
    setVolumeValue(v);
    setVolumeText(v.toFixed(1));
  }, [bgm?.file_path, bgm?.volume_db]);

  const handlePickFile = async () => {
    const path = await nativeApi.pickAudioFilePath();
    if (!path) return;
    const vol = bgm?.volume_db ?? 0;
    await edit({ type: 'set_background_music', file_path: path, volume_db: vol });
  };

  const handleClear = async () => {
    await edit({ type: 'set_background_music', file_path: null, volume_db: 0 });
  };

  const handleVolumeSliderChange = (newVol: number) => {
    editing.current = true;
    const safe = Number.isFinite(newVol) ? newVol : 0;
    setVolumeValue(safe);
    setVolumeText(safe.toFixed(1));
  };

  const commitVolume = async () => {
    const rounded = Math.round(volumeValue * 10) / 10;
    const clamped = Math.max(-60, Math.min(12, rounded));
    setVolumeValue(clamped);
    setVolumeText(clamped.toFixed(1));
    editing.current = false;
    const value = dedupCommit(clamped, lastCommittedVolume.current);
    if (bgm && value !== null) {
      lastCommittedVolume.current = value;
      await edit({ type: 'set_background_music', file_path: bgm.file_path, volume_db: value });
    }
  };

  const commitVolumeFromText = async () => {
    const parsed = parseFloat(volumeText);
    const safe = Number.isFinite(parsed) ? parsed : volumeValue;
    const clamped = Math.max(-60, Math.min(12, Math.round(safe * 10) / 10));
    setVolumeValue(clamped);
    setVolumeText(clamped.toFixed(1));
    editing.current = false;
    const value = dedupCommit(clamped, lastCommittedVolume.current);
    if (bgm && value !== null) {
      lastCommittedVolume.current = value;
      await edit({ type: 'set_background_music', file_path: bgm.file_path, volume_db: value });
    }
  };

  const handleKeyDown = async (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      (e.target as HTMLInputElement).blur();
      await commitVolumeFromText();
    }
  };

  const fileName = bgm ? bgm.file_path.split(/[\\/]/).pop() ?? bgm.file_path : null;

  return (
    <div style={{ borderTop: '1px solid var(--color-border)', paddingTop: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
      <h4 style={{ fontSize: '13px', marginBottom: 'var(--space-2)' }}>Background Music</h4>

      {bgm ? (
        <div style={{ marginBottom: 'var(--space-2)', fontSize: '11px' }}>
          <div style={{ color: 'var(--color-text-muted)', marginBottom: '4px', wordBreak: 'break-all' }}>
            {fileName}
          </div>
          <label style={{ display: 'block', fontSize: '11px', color: 'var(--color-text-muted)', marginBottom: '2px' }}>
            Volume (dB)
          </label>
          <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
            <input
              type="range"
              min={-60}
              max={12}
              step={0.1}
              value={volumeValue}
              onChange={(e) => handleVolumeSliderChange(parseFloat(e.target.value))}
              onMouseUp={() => void commitVolume()}
              onKeyUp={() => void commitVolume()}
              onBlur={() => void commitVolume()}
              style={{ flex: 1 }}
            />
            <input
              type="text"
              inputMode="decimal"
              value={volumeText}
              onChange={(e) => setVolumeText(e.target.value)}
              onFocus={() => { volumeFocused.current = true; }}
              onBlur={() => { volumeFocused.current = false; void commitVolumeFromText(); }}
              onKeyDown={(e) => void handleKeyDown(e)}
              style={{ width: '60px', fontSize: '11px' }}
            />
          </div>
          <div style={{ fontSize: '10px', color: 'var(--color-text-muted)', marginTop: '2px' }}>
            Current: {bgm.volume_db.toFixed(1)} dB
          </div>
          <Button onClick={() => void handleClear()} style={{ marginTop: '4px', fontSize: '11px', width: '100%' }}>
            Remove
          </Button>
        </div>
      ) : (
        <Button onClick={() => void handlePickFile()} style={{ fontSize: '11px', width: '100%' }}>
          Choose audio file…
        </Button>
      )}
    </div>
  );
}
