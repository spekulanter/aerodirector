import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { open, studio } from '../shell/stage.testing.tsx';

const guide = () => screen.getByRole('dialog', { name: 'Sprievodca' });
const helper = async (user: Awaited<ReturnType<typeof open>>) => {
  await user.click(screen.getByRole('button', { name: 'Pomocník (F1)' }));
  return screen.getByRole('dialog', { name: 'Pomocník' });
};

test('each screen is shown around once, the first time it is seen', async () => {
  const user = await open(undefined, true);
  expect(await screen.findByRole('dialog', { name: 'Sprievodca' })).toHaveTextContent('1 z 7');
  expect(within(guide()).getByRole('heading')).toHaveTextContent('Zábery');
  await user.click(screen.getByRole('button', { name: 'Ďalej' }));
  expect(within(guide()).getByRole('heading')).toHaveTextContent('Film');
  await user.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}');
  expect(guide()).toHaveTextContent('7 z 7');
  await user.click(screen.getByRole('button', { name: 'Rozumiem' }));
  expect(screen.queryByRole('dialog')).toBeNull();

  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  expect(within(guide()).getByRole('heading')).toHaveTextContent('Knižnica');
  await user.keyboard('{Escape}');
  await user.click(screen.getByRole('radio', { name: 'Rýchly strih' }));
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('the keys of the film rest while somebody is shown around', async () => {
  const user = await open(undefined, true);
  await screen.findByRole('dialog', { name: 'Sprievodca' });
  await user.keyboard('{Control>}a{/Control}{Delete}');
  await user.click(screen.getByRole('button', { name: 'Preskočiť' }));
  expect(within(screen.getByRole('region', { name: 'Film' })).getAllByRole('button', { name: /^Záber/ })).toHaveLength(7);
});

test('the helper finds how something is done and leads there', async () => {
  const user = await open();
  const window = await helper(user);
  await user.type(within(window).getByRole('searchbox'), 'spomalit zaber');
  await user.click(within(window).getByRole('button', { name: 'Spomaliť alebo zrýchliť záber' }));
  expect(window).toHaveTextContent('Posuň Rýchlosť');
  await user.click(within(window).getByRole('button', { name: 'Ukáž mi to' }));
  // It is done in the Studio, with a clip chosen.
  expect(screen.getByRole('radio', { name: 'Štúdio' })).toBeChecked();
  const steps = screen.getByRole('dialog', { name: 'Spomaliť alebo zrýchliť záber' });
  expect(steps).toHaveTextContent('1 z 2');
  await user.click(within(steps).getByRole('button', { name: 'Ďalej' }));
  const side = screen.getByRole('region', { name: 'Vlastnosti' });
  expect(within(side).getByRole('slider', { name: /Rýchlosť/ })).toBeInTheDocument();
  await user.click(within(steps).getByRole('button', { name: 'Rozumiem' }));
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('F1 opens the helper, and every part says what it is for', async () => {
  const user = await studio();
  await user.keyboard('{F1}');
  await user.click(screen.getByRole('button', { name: /^Čo je čo/ }));
  const map = screen.getByRole('dialog', { name: 'Čo je čo' });
  await user.hover(within(map).getByRole('button', { name: 'Zvuky strihu' }));
  expect(within(map).getByRole('status')).toHaveTextContent('presne na strihoch');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a question without an answer goes to the director', async () => {
  const user = await studio();
  const window = await helper(user);
  await user.type(within(window).getByRole('searchbox'), 'xyzxyz');
  expect(window).toHaveTextContent('Taký návod tu nie je.');
  await user.click(within(window).getByRole('button', { name: 'Spýtať sa na to režiséra' }));
  expect(within(screen.getByRole('region', { name: 'Režisér' })).getByText('xyzxyz')).toBeInTheDocument();
});

test('parts of the screen are pulled larger and stay so', async () => {
  const user = await studio();
  const room = document.querySelector<HTMLElement>('.workspace')!;
  const edge = () => screen.getByRole('separator', { name: 'Šírka ľavej časti' });
  // The test browser has no layout: every part begins at nothing.
  fireEvent.pointerDown(edge(), { button: 0, clientX: 300, clientY: 200 });
  fireEvent.pointerMove(window, { clientX: 420, clientY: 200 });
  expect(room.style.getPropertyValue('--left')).toBe('120px');
  fireEvent.pointerUp(window, { clientX: 420, clientY: 200 });

  edge().focus();
  await user.keyboard('{ArrowRight}');
  await waitFor(() => expect(room.style.getPropertyValue('--left')).toBe('16px'));
  // Each mode has its own sizes.
  await user.click(screen.getByRole('radio', { name: 'Rýchly strih' }));
  expect(room.style.getPropertyValue('--left')).toBe('');
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  expect(room.style.getPropertyValue('--left')).toBe('16px');
  await user.dblClick(edge());
  expect(room.style.getPropertyValue('--left')).toBe('');
});
