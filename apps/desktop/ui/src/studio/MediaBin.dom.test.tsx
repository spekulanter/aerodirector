/// <reference types="vitest/globals" />
import { act, render } from '@testing-library/react';
import { MediaBin } from './MediaBin';
import type { MediaDescriptor } from '../bindings';

function media(id: string): MediaDescriptor {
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

const ITEMS = [media('m1'), media('m2'), media('m3')];

function fireKey(target: Element, key: string) {
  target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
}

function flushEffects() {
  return new Promise((r) => setTimeout(r, 0));
}

describe('MediaBin DOM behavior', () => {
  it('has a tabbable entry point when selectedId is null', () => {
    const { container } = render(
      <MediaBin media={ITEMS} selectedId={null} onPick={() => {}} />,
    );
    const firstItem = container.querySelector('[role="option"]') as HTMLElement;
    expect(firstItem).toBeTruthy();
    expect(firstItem.tabIndex).toBe(0);
  });

  it('moves DOM focus to the next item after ArrowDown', async () => {
    let picked: string | null = null;
    const { container, rerender } = render(
      <MediaBin
        media={ITEMS}
        selectedId="m1"
        onPick={(id) => { picked = id; }}
      />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const firstItem = container.querySelector('[role="option"]') as HTMLElement;
    firstItem.focus();
    expect(document.activeElement).toBe(firstItem);

    await act(async () => {
      fireKey(listbox, 'ArrowDown');
      await flushEffects();
    });

    expect(picked).toBe('m2');

    // Re-render with updated selection to simulate parent honoring onPick
    rerender(
      <MediaBin
        media={ITEMS}
        selectedId="m2"
        onPick={(id) => { picked = id; }}
      />,
    );
    await act(async () => {
      await flushEffects();
    });

    // After re-render, DOM focus must be on the newly selected item
    const options = container.querySelectorAll('[role="option"]');
    expect(document.activeElement).toBe(options[1]);
  });

  it('moves DOM focus backward after ArrowUp', async () => {
    let picked: string | null = null;
    const { container, rerender } = render(
      <MediaBin
        media={ITEMS}
        selectedId="m2"
        onPick={(id) => { picked = id; }}
      />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const options = container.querySelectorAll('[role="option"]');
    (options[1] as HTMLElement).focus();

    await act(async () => {
      fireKey(listbox, 'ArrowUp');
      await flushEffects();
    });
    expect(picked).toBe('m1');

    rerender(
      <MediaBin
        media={ITEMS}
        selectedId="m1"
        onPick={(id) => { picked = id; }}
      />,
    );
    await act(async () => {
      await flushEffects();
    });

    const updatedOptions = container.querySelectorAll('[role="option"]');
    expect(document.activeElement).toBe(updatedOptions[0]);
  });

  it('focuses first item after ArrowDown from null selection', async () => {
    let picked: string | null = null;
    const { container, rerender } = render(
      <MediaBin
        media={ITEMS}
        selectedId={null}
        onPick={(id) => { picked = id; }}
      />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const firstItem = container.querySelector('[tabindex="0"]') as HTMLElement;
    expect(firstItem).toBeTruthy();
    firstItem.focus();

    await act(async () => {
      fireKey(listbox, 'ArrowDown');
      await flushEffects();
    });
    expect(picked).toBe('m1');

    rerender(
      <MediaBin
        media={ITEMS}
        selectedId="m1"
        onPick={(id) => { picked = id; }}
      />,
    );
    await act(async () => {
      await flushEffects();
    });

    const options = container.querySelectorAll('[role="option"]');
    expect(document.activeElement).toBe(options[0]);
  });

  it('moves DOM focus to the clicked option', async () => {
    const { container } = render(
      <MediaBin media={ITEMS} selectedId="m1" onPick={() => {}} />,
    );

    const options = container.querySelectorAll('[role="option"]');
    const firstItem = options[0] as HTMLElement;
    firstItem.focus();
    expect(document.activeElement).toBe(firstItem);

    await act(async () => {
      (options[2] as HTMLElement).click();
      await flushEffects();
    });

    expect(document.activeElement).toBe(options[2]);
    expect((options[0] as HTMLElement).tabIndex).toBe(-1);
    expect((options[2] as HTMLElement).tabIndex).toBe(0);
  });

  it('only the effective-tab item has tabIndex 0', () => {
    const { container } = render(
      <MediaBin media={ITEMS} selectedId="m2" onPick={() => {}} />,
    );
    const options = container.querySelectorAll('[role="option"]');
    expect((options[0] as HTMLElement).tabIndex).toBe(-1);
    expect((options[1] as HTMLElement).tabIndex).toBe(0);
    expect((options[2] as HTMLElement).tabIndex).toBe(-1);
  });

  it('sets aria-selected correctly on each option', () => {
    const { container } = render(
      <MediaBin media={ITEMS} selectedId="m2" onPick={() => {}} />,
    );
    const options = container.querySelectorAll('[role="option"]');
    expect(options[0].getAttribute('aria-selected')).toBe('false');
    expect(options[1].getAttribute('aria-selected')).toBe('true');
    expect(options[2].getAttribute('aria-selected')).toBe('false');
  });

  it('displays correct duration for one-second boundary (25 frames at 25fps)', async () => {
    const oneSecondMedia = {
      ...media('one-sec'),
      frame_count: 25,
      frame_rate: { num: 25, den: 1 },
    };
    const { container } = render(
      <MediaBin media={[oneSecondMedia]} selectedId="one-sec" onPick={() => {}} />,
    );
    await act(async () => {
      await flushEffects();
    });
    const subtitles = container.querySelectorAll('.MediaItem-sub');
    const durationLine = subtitles[0]?.textContent ?? '';
    expect(durationLine).toContain('00:00:01:00');
    expect(durationLine).toContain('1920×1080');
  });

  it('Home key jumps to first item and calls onPick', async () => {
    let picked: string | null = null;
    const { container, rerender } = render(
      <MediaBin
        media={ITEMS}
        selectedId="m3"
        onPick={(id) => { picked = id; }}
      />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const options = container.querySelectorAll('[role="option"]');
    (options[2] as HTMLElement).focus();

    await act(async () => {
      fireKey(listbox, 'Home');
      await flushEffects();
    });
    expect(picked).toBe('m1');

    rerender(
      <MediaBin
        media={ITEMS}
        selectedId="m1"
        onPick={(id) => { picked = id; }}
      />,
    );
    await act(async () => {
      await flushEffects();
    });

    const updatedOptions = container.querySelectorAll('[role="option"]');
    expect(document.activeElement).toBe(updatedOptions[0]);
  });

  it('End key jumps to last item and calls onPick', async () => {
    let picked: string | null = null;
    const { container, rerender } = render(
      <MediaBin
        media={ITEMS}
        selectedId="m1"
        onPick={(id) => { picked = id; }}
      />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const options = container.querySelectorAll('[role="option"]');
    (options[0] as HTMLElement).focus();

    await act(async () => {
      fireKey(listbox, 'End');
      await flushEffects();
    });
    expect(picked).toBe('m3');

    rerender(
      <MediaBin
        media={ITEMS}
        selectedId="m3"
        onPick={(id) => { picked = id; }}
      />,
    );
    await act(async () => {
      await flushEffects();
    });

    const updatedOptions = container.querySelectorAll('[role="option"]');
    expect(document.activeElement).toBe(updatedOptions[2]);
  });

  it('Home/End from null selection jumps to first/last item', async () => {
    let picked: string | null = null;
    const { container, rerender } = render(
      <MediaBin
        media={ITEMS}
        selectedId={null}
        onPick={(id) => { picked = id; }}
      />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const firstItem = container.querySelector('[tabindex="0"]') as HTMLElement;
    firstItem.focus();

    await act(async () => {
      fireKey(listbox, 'End');
      await flushEffects();
    });
    expect(picked).toBe('m3');

    rerender(
      <MediaBin
        media={ITEMS}
        selectedId="m3"
        onPick={(id) => { picked = id; }}
      />,
    );
    await act(async () => {
      await flushEffects();
    });

    const options = container.querySelectorAll('[role="option"]');
    expect(document.activeElement).toBe(options[2]);
  });

  it('Enter on focused option invokes onPick with the selected media id', async () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={ITEMS} selectedId="m2" onPick={onPick} />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const options = container.querySelectorAll('[role="option"]');
    (options[1] as HTMLElement).focus();
    expect(document.activeElement).toBe(options[1]);

    await act(async () => {
      fireKey(listbox, 'Enter');
      await flushEffects();
    });

    expect(onPick).toHaveBeenCalledOnce();
    expect(onPick).toHaveBeenCalledWith('m2');
  });

  it('Space on focused option invokes onPick with the selected media id', async () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={ITEMS} selectedId="m3" onPick={onPick} />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const options = container.querySelectorAll('[role="option"]');
    (options[2] as HTMLElement).focus();
    expect(document.activeElement).toBe(options[2]);

    await act(async () => {
      fireKey(listbox, ' ');
      await flushEffects();
    });

    expect(onPick).toHaveBeenCalledOnce();
    expect(onPick).toHaveBeenCalledWith('m3');
  });

  it('Enter with null selection does not invoke onPick', async () => {
    const onPick = vi.fn();
    const { container } = render(
      <MediaBin media={ITEMS} selectedId={null} onPick={onPick} />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const firstItem = container.querySelector('[role="option"]') as HTMLElement;
    firstItem.focus();

    await act(async () => {
      fireKey(listbox, 'Enter');
      await flushEffects();
    });

    expect(onPick).not.toHaveBeenCalled();
  });

  it('Escape clears an existing selection', async () => {
    const onClearSelection = vi.fn();
    const { container } = render(
      <MediaBin media={ITEMS} selectedId="m1" onPick={() => {}} onClearSelection={onClearSelection} />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const firstItem = container.querySelector('[role="option"]') as HTMLElement;
    firstItem.focus();
    await act(async () => {
      fireKey(listbox, 'Escape');
      await flushEffects();
    });

    expect(onClearSelection).toHaveBeenCalledOnce();
  });

  it('Escape does not clear when nothing is selected', async () => {
    const onClearSelection = vi.fn();
    const { container } = render(
      <MediaBin media={ITEMS} selectedId={null} onPick={() => {}} onClearSelection={onClearSelection} />,
    );

    const listbox = container.querySelector('[role="listbox"]') as HTMLElement;
    const firstItem = container.querySelector('[role="option"]') as HTMLElement;
    firstItem.focus();
    await act(async () => {
      fireKey(listbox, 'Escape');
      await flushEffects();
    });

    expect(onClearSelection).not.toHaveBeenCalled();
  });
});
