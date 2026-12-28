import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { NextApp } from './NextApp.tsx';

beforeAll(() => {
  // The test browser has no graphics, no sound and no layout.
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    disconnect() {}
  });
  vi.stubGlobal('fetch', () => Promise.reject(new Error('no demo folder')));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockReturnValue();
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockReturnValue();
  Element.prototype.scrollIntoView = () => undefined;
});
afterEach(cleanup);
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open() {
  const user = userEvent.setup();
  render(<NextApp />);
  await user.click(await screen.findByRole('button', { name: 'Pokračovať' }));
  return user;
}

const clips = () => within(screen.getByRole('region', { name: 'Film' })).getAllByRole('button', { name: /^Záber/ });

test('one button makes a film in the chosen style and undo brings the old one back', async () => {
  const user = await open();
  expect(clips()).toHaveLength(7);
  await user.click(screen.getByRole('radio', { name: 'Energia' }));
  await user.click(screen.getByRole('radio', { name: '15 s' }));
  await user.click(screen.getByRole('button', { name: 'Vytvoriť nanovo' }));
  const made = clips().length;
  expect(made).toBeGreaterThan(0);
  expect(clips()[0]).not.toHaveAccessibleName(/hmla nad lesom, 5,2 s/);
  await user.click(screen.getByRole('button', { name: /^Späť/ }));
  expect(clips()).toHaveLength(7);
  expect(clips()[0]).toHaveAccessibleName('Záber 1: hmla nad lesom, 5,2 s');
});

test('a chosen clip can be made longer, locked and removed', async () => {
  const user = await open();
  clips()[1]!.focus();
  await user.keyboard('{Enter}');
  const tools = screen.getByRole('toolbar', { name: 'Vybraný záber' });
  await user.click(within(tools).getByRole('button', { name: 'Dlhší o 0,5 s' }));
  expect(clips()[1]).toHaveAccessibleName(/3,1 s$/);
  await user.click(within(tools).getByRole('button', { name: /^Zamknúť/ }));
  expect(within(tools).getByRole('button', { name: 'Odomknúť pre AI' })).toBeInTheDocument();
  await user.click(within(tools).getByRole('button', { name: 'Odstrániť z filmu' }));
  expect(clips()).toHaveLength(6);
});

test('the director works in the open and all its changes go back at once', async () => {
  const user = await open();
  await user.type(screen.getByRole('textbox', { name: 'Správa pre režiséra' }), 'skráť začiatok{Enter}');
  await waitFor(() => expect(screen.getByText('Kontrola prešla')).toBeInTheDocument(), { timeout: 5000 });
  expect(clips()[0]).toHaveAccessibleName(/3,5 s$/);
  await user.click(await screen.findByRole('button', { name: 'Vrátiť tieto zmeny' }));
  expect(clips()[0]).toHaveAccessibleName(/5,2 s$/);
  expect(screen.queryByRole('button', { name: 'Vrátiť tieto zmeny' })).not.toBeInTheDocument();
}, 10_000);

test('the studio shows the same film and changes the look of a clip', async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  const timeline = screen.getByRole('region', { name: 'Časová os' });
  const third = within(timeline).getByRole('button', { name: 'Záber 3: chata pri lese' });
  third.focus();
  await user.keyboard('{Enter}');
  const panel = screen.getByRole('region', { name: 'Vlastnosti' });
  expect(within(panel).getByRole('heading', { name: 'chata pri lese' })).toBeInTheDocument();
  await user.click(within(panel).getByRole('radio', { name: 'Farby' }));
  await user.click(within(panel).getByRole('radio', { name: 'Temné' }));
  expect(within(panel).getByRole('radio', { name: 'Temné' })).toBeChecked();
  await user.keyboard('{Escape}{Control>}z{/Control}');
  third.focus();
  await user.keyboard('{Enter}');
  await user.click(within(panel).getByRole('radio', { name: 'Farby' }));
  expect(within(panel).getByRole('radio', { name: 'Ako z kamery' })).toBeChecked();
});
