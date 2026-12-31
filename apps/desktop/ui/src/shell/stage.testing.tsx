// What the tests of the screens share: a browser without graphics, sound and
// layout, and the way into a film.

import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, vi } from 'vitest';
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
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue();
  Element.prototype.scrollIntoView = () => undefined;
  HTMLDialogElement.prototype.showModal = function open(this: HTMLDialogElement) {
    this.open = true;
  };
});
afterEach(() => {
  cleanup();
  // How a film was left, and what new ones begin with.
  localStorage.clear();
});
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

export async function open(only?: 'gpt' | 'claude') {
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
