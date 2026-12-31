// Moving through the film, transitions right on the cuts, and sound tracks
// that show where to begin.

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { clips, open, studio } from './stage.testing.tsx';

const film = () => screen.getByRole('region', { name: 'Film' });
const lanes = () => screen.getByRole('region', { name: 'Časová os' });

/** The test browser has no layout: everything is as wide as 1000 pixels. */
function wide() {
  return vi
    .spyOn(Element.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, right: 1000, width: 1000, top: 0, bottom: 60, height: 60, x: 0, y: 0, toJSON: () => null });
}

test('dragging over the strip moves through the film and leaves the clips where they are', async () => {
  await open();
  const layout = wide();
  const lengths = () => clips().map((c) => c.style.flexGrow);
  const before = lengths();
  const where = () => film().querySelector<HTMLElement>('.strip-clips .strip-head')!.style.left;
  fireEvent.pointerDown(clips()[1]!, { button: 0, clientX: 200 });
  await waitFor(() => expect(parseFloat(where())).toBeCloseTo(20, 0));
  fireEvent.pointerMove(window, { clientX: 700 });
  await waitFor(() => expect(parseFloat(where())).toBeCloseTo(70, 0));
  // The time is shown while the person drags.
  expect(film().querySelector('.strip-head output')).toHaveTextContent(/:/);
  fireEvent.pointerUp(window, { clientX: 700 });
  await waitFor(() => expect(film().querySelector('.strip-head output')).toBeNull());
  expect(lengths()).toEqual(before);
  layout.mockRestore();
});

test('dragging that begins on a transition button moves through the film too', async () => {
  await open();
  const layout = wide();
  const where = () => film().querySelector<HTMLElement>('.strip-clips .strip-head')!.style.left;
  const cut = within(film()).getAllByRole('button', { name: /^Prechod medzi záberom/ })[0]!;
  fireEvent.pointerDown(cut, { button: 0, clientX: 300 });
  fireEvent.pointerMove(window, { clientX: 800 });
  await waitFor(() => expect(parseFloat(where())).toBeCloseTo(80, 0));
  fireEvent.pointerUp(window, { clientX: 800 });
  expect(screen.queryByRole('dialog', { name: 'Prechod' })).not.toBeInTheDocument();
  layout.mockRestore();
});

test('the grip of a clip carries it to another place', async () => {
  const user = await open();
  await user.click(clips()[0]!);
  // Others cannot be carried away by accident.
  expect(film().querySelectorAll('.strip-grip')).toHaveLength(1);
  const layout = wide();
  const looks = () => clips().map((c) => c.style.backgroundImage + c.style.flexGrow);
  const before = looks();
  expect(before[0]).not.toBe(before.at(-1));
  fireEvent.pointerDown(clips()[0]!.querySelector('.strip-grip')!, { button: 0, clientX: 5 });
  fireEvent.pointerMove(window, { clientX: 999 });
  fireEvent.pointerUp(window, { clientX: 999 });
  await waitFor(() => expect(looks().at(-1)).toBe(before[0]));
  expect(looks()).toHaveLength(before.length);
  layout.mockRestore();
});

test.each(['Rýchly strih', 'Štúdio'])('a transition is put on a cut with two clicks: %s', async (mode) => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: mode }));
  const cuts = () => within(mode === 'Štúdio' ? lanes() : film()).getAllByRole('button', { name: /^Prechod medzi záberom/ });
  expect(cuts().length).toBeGreaterThan(2);
  await user.click(cuts()[0]!);
  const window = screen.getByRole('dialog', { name: 'Prechod' });
  await user.click(within(window).getByRole('radio', { name: 'Do rytmu' }));
  await waitFor(() => expect(cuts()[0]).toHaveAccessibleName('Prechod medzi záberom 1 a 2: Do rytmu'));
  expect(within(window).getByRole('slider', { name: 'Dĺžka prechodu' })).toBeInTheDocument();
  await user.click(within(window).getByRole('button', { name: 'Použiť na všetky strihy' }));
  await waitFor(() => expect(cuts().every((c) => c.getAttribute('aria-label')!.endsWith('Do rytmu'))).toBe(true));
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog', { name: 'Prechod' })).not.toBeInTheDocument();
}, 10_000);

test('empty sound tracks are there from the start and lead to their sounds', async () => {
  const user = await studio();
  await user.click(within(lanes()).getByRole('button', { name: /^Pridať zvuky k videu/ }));
  const own = screen.getByRole('region', { name: 'Vlastný zvuk' });
  await user.click(within(own).getByRole('button', { name: 'Auto' }));
  expect(within(own).getByRole('textbox')).toHaveValue('Auto prejde po asfaltovej ceste zľava doprava');
  expect(within(own).getByRole('button', { name: 'Vyrobiť zvuk' })).toBeEnabled();
  await user.click(within(lanes()).getByRole('button', { name: /^Zvuky na strihoch/ }));
  expect(screen.getByRole('region', { name: 'Zvuky strihu' })).toBeInTheDocument();
  await user.click(within(lanes()).getByRole('button', { name: 'Pridať hudbu' }));
  expect(screen.getByRole('button', { name: 'Navrhnúť úpravy hudby' })).toBeInTheDocument();
});
