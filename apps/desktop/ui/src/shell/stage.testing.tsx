// What the tests of the screens share: a browser without graphics, sound and
// layout, and the way into a film.

import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, beforeEach, vi } from 'vitest';
import { keepHelped } from '../help/places.ts';
import { DEMO_APP, demoEngine, loadDemo } from './demo.ts';
import { NextApp } from './NextApp.tsx';

beforeAll(() => {
  // The test browser has no graphics, no sound and no layout.
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  // A pointer is a mouse here, with a button and a place.
  vi.stubGlobal('PointerEvent', class extends MouseEvent {});
  vi.stubGlobal('fetch', () => Promise.reject(new Error('no demo folder')));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue();
  // Every video can be opened and lasts eight seconds.
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(function load(this: HTMLMediaElement) {
    queueMicrotask(() => this.dispatchEvent(new Event('loadedmetadata')));
  });
  vi.spyOn(HTMLMediaElement.prototype, 'duration', 'get').mockReturnValue(8);
  vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(640);
  Element.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.showModal = function open(this: HTMLDialogElement) {
    this.open = true;
  };
});
// Most tests are about people who know the app: nobody shows them around.
beforeEach(() => (['quick', 'studio'] as const).forEach(keepHelped));
afterEach(() => {
  cleanup();
  // How a film was left, and what new ones begin with.
  localStorage.clear();
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The test browser has no layout: everything is as wide as 1000 pixels. */
export function wide() {
  return vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, right: 1000, width: 1000, top: 0, bottom: 60, height: 60, x: 0, y: 0, toJSON: () => null });
}

/** Drags something from the library over the film and lets it go there; the
 * film is a thousand pixels long. */
export function drag(thing: HTMLElement, x: number) {
  const layout = wide();
  fireEvent.pointerDown(thing, { button: 0, clientX: 5, clientY: 500 });
  fireEvent.pointerMove(window, { clientX: x, clientY: 30 });
  fireEvent.pointerUp(window, { clientX: x, clientY: 30 });
  layout.mockRestore();
}

/** `fresh` is somebody who sees the app for the first time. */
export async function open(only?: 'gpt' | 'claude', fresh = false) {
  if (fresh) localStorage.clear();
  const user = userEvent.setup();
  render(<NextApp engine={demoEngine(await loadDemo(), DEMO_APP, only)} />);
  await user.click(await screen.findByRole('button', { name: 'Pokračovať' }));
  return user;
}

export const clips = () => within(screen.getByRole('region', { name: 'Film' })).getAllByRole('button', { name: /^Záber/ });

export const studio = async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  return user;
};
