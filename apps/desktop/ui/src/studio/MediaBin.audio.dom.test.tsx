/// <reference types="vitest/globals" />
import { act, render } from '@testing-library/react';
import { MediaBin, isAudioOnly, formatSrcDuration } from './MediaBin';
import type { MediaDescriptor } from '../bindings';

function videoMedia(id: string): MediaDescriptor {
  return {
    id,
    original_path: `/footage/${id}.mov`,
    proxy_path: null,
    frame_rate: { num: 24, den: 1 },
    time_base: { num: 1, den: 24 },
    frame_count: 48,
    duration: { ticks: '0', time_base: { num: 1, den: 24 } },
    resolution: { width: 1920, height: 1080 },
    has_audio: false,
    dji_summary: null,
    srt_path: null,
  } as unknown as MediaDescriptor;
}

function audioMedia(id: string, filename: string, durationSecs: number): MediaDescriptor {
  return {
    id,
    original_path: `/audio/${filename}`,
    proxy_path: `/proxies/${id}.wav`,
    frame_rate: { num: 0, den: 1 },
    time_base: { num: 1, den: 48000 },
    frame_count: 0,
    duration: { ticks: String(durationSecs * 48000), time_base: { num: 1, den: 48000 } },
    resolution: { width: 0, height: 0 },
    has_audio: true,
    dji_summary: null,
    srt_path: null,
  } as unknown as MediaDescriptor;
}

function flushEffects() {
  return new Promise((r) => setTimeout(r, 0));
}

describe('isAudioOnly', () => {
  it('returns true for zero-dimension media with audio', () => {
    expect(isAudioOnly({ resolution: { width: 0, height: 0 }, has_audio: true })).toBe(true);
  });

  it('returns false for video media with dimensions', () => {
    expect(isAudioOnly({ resolution: { width: 1920, height: 1080 }, has_audio: true })).toBe(false);
  });

  it('returns false for zero-dimension media without audio', () => {
    expect(isAudioOnly({ resolution: { width: 0, height: 0 }, has_audio: false })).toBe(false);
  });
});

describe('formatSrcDuration', () => {
  it('formats 1 second at 48kHz', () => {
    expect(formatSrcDuration({ ticks: '48000', time_base: { num: 1, den: 48000 } })).toBe('00:00:01');
  });

  it('formats 90 seconds', () => {
    expect(formatSrcDuration({ ticks: '4320000', time_base: { num: 1, den: 48000 } })).toBe('00:01:30');
  });

  it('formats 1 hour', () => {
    expect(formatSrcDuration({ ticks: '172800000', time_base: { num: 1, den: 48000 } })).toBe('01:00:00');
  });

  it('returns 00:00:00 for zero ticks', () => {
    expect(formatSrcDuration({ ticks: '0', time_base: { num: 1, den: 48000 } })).toBe('00:00:00');
  });

  it('returns 00:00:00 for zero denominator', () => {
    expect(formatSrcDuration({ ticks: '48000', time_base: { num: 1, den: 0 } })).toBe('00:00:00');
  });
});

describe('MediaBin audio display', () => {
  it('shows audio icon and badge for audio-only items', async () => {
    const audio = audioMedia('a1', 'track.wav', 5);
    const { container } = render(
      <MediaBin media={[audio]} selectedId="a1" onPick={() => {}} />,
    );
    await act(async () => { await flushEffects(); });

    const icon = container.querySelector('.MediaItem-audio-icon');
    expect(icon).toBeTruthy();
    expect(icon?.textContent).toBe('🎵');

    const badge = container.querySelector('.MediaItem-audio-badge');
    expect(badge).toBeTruthy();
    expect(badge?.textContent).toBe('Audio');
  });

  it('does not show thumbnail for audio-only items', async () => {
    const audio = audioMedia('a1', 'track.wav', 5);
    const { container } = render(
      <MediaBin media={[audio]} selectedId="a1" onPick={() => {}} />,
    );
    await act(async () => { await flushEffects(); });

    const thumb = container.querySelector('.MediaItem-thumb');
    expect(thumb).toBeNull();
  });

  it('shows duration for audio items from SrcTime', async () => {
    const audio = audioMedia('a1', 'track.wav', 90);
    const { container } = render(
      <MediaBin media={[audio]} selectedId="a1" onPick={() => {}} />,
    );
    await act(async () => { await flushEffects(); });

    const subs = container.querySelectorAll('.MediaItem-sub');
    const durationLine = subs[0]?.textContent ?? '';
    expect(durationLine).toContain('00:01:30');
    expect(durationLine).toContain('Audio');
  });

  it('does not show resolution or framerate for audio items', async () => {
    const audio = audioMedia('a1', 'track.wav', 5);
    const { container } = render(
      <MediaBin media={[audio]} selectedId="a1" onPick={() => {}} />,
    );
    await act(async () => { await flushEffects(); });

    const text = container.textContent ?? '';
    expect(text).not.toContain('0×0');
    expect(text).not.toContain('frames');
    expect(text).not.toContain('fps');
  });

  it('shows thumbnail and video info for video items', async () => {
    const video = videoMedia('v1');
    const { container } = render(
      <MediaBin media={[video]} selectedId="v1" onPick={() => {}} />,
    );
    await act(async () => { await flushEffects(); });

    const thumb = container.querySelector('.MediaItem-thumb');
    expect(thumb).toBeTruthy();

    const audioIcon = container.querySelector('.MediaItem-audio-icon');
    expect(audioIcon).toBeNull();

    const audioBadge = container.querySelector('.MediaItem-audio-badge');
    expect(audioBadge).toBeNull();
  });

  it('adds audio class to audio items', async () => {
    const audio = audioMedia('a1', 'track.wav', 5);
    const { container } = render(
      <MediaBin media={[audio]} selectedId="a1" onPick={() => {}} />,
    );
    await act(async () => { await flushEffects(); });

    const item = container.querySelector('[role="option"]');
    expect(item?.classList.contains('audio')).toBe(true);
  });

  it('does not add audio class to video items', async () => {
    const video = videoMedia('v1');
    const { container } = render(
      <MediaBin media={[video]} selectedId="v1" onPick={() => {}} />,
    );
    await act(async () => { await flushEffects(); });

    const item = container.querySelector('[role="option"]');
    expect(item?.classList.contains('audio')).toBe(false);
  });

  it('renders mixed audio and video items correctly', async () => {
    const items = [
      videoMedia('v1'),
      audioMedia('a1', 'track.wav', 30),
      videoMedia('v2'),
    ];
    const { container } = render(
      <MediaBin media={items} selectedId="a1" onPick={() => {}} />,
    );
    await act(async () => { await flushEffects(); });

    const options = container.querySelectorAll('[role="option"]');
    expect(options.length).toBe(3);

    // Items sorted alphabetically: track.wav, v1.mov, v2.mov
    // Audio item (track.wav) is first after sort
    const audioItem = options[0];
    expect(audioItem.querySelector('.MediaItem-audio-icon')).toBeTruthy();
    expect(audioItem.querySelector('.MediaItem-thumb')).toBeNull();

    // Video items should have thumbnails
    expect(options[1].querySelector('.MediaItem-thumb')).toBeTruthy();
    expect(options[1].querySelector('.MediaItem-audio-icon')).toBeNull();
    expect(options[2].querySelector('.MediaItem-thumb')).toBeTruthy();
    expect(options[2].querySelector('.MediaItem-audio-icon')).toBeNull();
  });
});
