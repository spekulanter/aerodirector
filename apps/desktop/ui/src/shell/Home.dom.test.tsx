import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { FilmCard } from '../film/engine.ts';
import { Home } from './Home.tsx';
import './stage.testing.tsx';

const moments = [
  { url: 'more.mp4', from: 1500, length: 9000, speed: 100 },
  { url: 'les.mp4', from: 0, length: 2000, speed: 50 },
  { url: 'most.mp4', from: 400, length: 3000, speed: 100 },
];
const card = (id: string, name: string, more: Partial<FilmCard> = {}): FilmCard => ({
  id, name, shots: 3, milliseconds: 14_000, changed: Date.now(), picture: `${id}.jpg`, moments: [], ...more,
});
const films = [card('a', 'Leto pri vode', { moments }), card('b', 'Tatry'), card('c', 'Nad mestom')];
const about = { app: null, going: false, trouble: null, look: () => Promise.resolve(), update: () => {}, automatic: () => {}, installFfmpeg: () => {} };

function home(props: Partial<Parameters<typeof Home>[0]> = {}) {
  const done = { onOpen: vi.fn(), onVideos: vi.fn(), onFolder: vi.fn(), onFile: vi.fn(), onSettings: vi.fn() };
  const shown = render(<Home films={films} over={false} busy={false} into={false} about={about} {...done} {...props} />);
  return { ...done, again: (now: Partial<Parameters<typeof Home>[0]>) => shown.rerender(<Home films={films} over={false} busy={false} into={false} about={about} {...done} {...props} {...now} />) };
}
const name = () => screen.getByRole('heading', { level: 1 }).textContent;
const inLens = () => [...document.querySelectorAll('.lens-glass video')].map((v) => v.getAttribute('src'));

// Somebody who does not mind movement.
beforeEach(() => vi.stubGlobal('matchMedia', () => ({ matches: true })));
afterEach(() => vi.useRealTimers());

test('a click shows another film in the middle, the next one opens it', async () => {
  const user = userEvent.setup();
  const { onOpen } = home();
  expect(name()).toBe('Leto pri vode');
  const others = screen.getByRole('region', { name: 'Tvoje filmy' });
  await user.click(within(others).getByRole('button', { name: /^Tatry/ }));
  expect(name()).toBe('Tatry');
  expect(onOpen).not.toHaveBeenCalled();
  await user.keyboard('{ArrowRight}');
  expect(name()).toBe('Nad mestom');
  await user.keyboard('{ArrowRight}{ArrowLeft}');
  expect(name()).toBe('Tatry');
  await user.click(screen.getByRole('button', { name: 'Otvoriť film' }));
  await user.click(within(others).getByRole('button', { name: /^Tatry/ }));
  expect(onOpen.mock.calls).toEqual([['b'], ['b']]);
});

test('a new film is asked for in the middle, and videos can be let go anywhere', async () => {
  const user = userEvent.setup();
  const { onFolder, onVideos, again } = home();
  await user.click(screen.getByRole('button', { name: 'Nový film' }));
  expect(name()).toBe('Nový film');
  await user.click(screen.getByRole('button', { name: 'Vybrať priečinok' }));
  await user.click(screen.getByRole('button', { name: 'Vybrať videá' }));
  expect([onFolder.mock.calls.length, onVideos.mock.calls.length]).toEqual([1, 1]);
  await user.keyboard('{Escape}');
  expect(name()).toBe('Leto pri vode');
  again({ over: true });
  expect(name()).toBe('Pusti ich sem');
  again({ over: false });
  expect(name()).toBe('Leto pri vode');
});

test('without films only a new one is offered, and one film needs no list', () => {
  home({ films: [] });
  expect(name()).toBe('Z letu film');
  expect(screen.queryByRole('button', { name: 'Späť k filmom' })).not.toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Tvoje filmy' })).not.toBeInTheDocument();
});

test('the lens plays the clips of the film one after another and leaves out a lost one', () => {
  vi.useFakeTimers();
  home();
  const videos = () => [...document.querySelectorAll('.lens-glass video')];
  const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
  fireEvent.playing(videos()[0]!);
  // The ring is the film: an arc for every clip, the played one stands out.
  expect([...document.querySelectorAll('.lens .ring')].map((r) => r.classList.contains('now'))).toEqual([true, false, false]);
  wait(3600);
  expect(inLens()).toEqual(['more.mp4#t=1.500', 'les.mp4#t=0.000']);
  fireEvent.error(videos()[1]!);
  expect(inLens().at(-1)).toBe('most.mp4#t=0.400');
  fireEvent.playing(videos().at(-1)!);
  wait(900);
  expect(inLens()).toEqual(['most.mp4#t=0.400']);
  // Around again, without the lost one.
  wait(2200);
  expect(inLens().at(-1)).toBe('more.mp4#t=1.500');
});

test('the clip in the lens stays the same during the flight into the film', () => {
  vi.useFakeTimers();
  const { again } = home();
  fireEvent.playing(document.querySelector('.lens-glass video')!);
  again({ into: true });
  act(() => vi.advanceTimersByTime(5000));
  expect(inLens()).toEqual(['more.mp4#t=1.500']);
});
