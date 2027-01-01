// Moving through the film, transitions right on the cuts, and sound tracks
// that show where to begin.

import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { clips, drag, open, studio, wide } from './stage.testing.tsx';

const film = () => screen.getByRole('region', { name: 'Film' });
const lanes = () => screen.getByRole('region', { name: 'Časová os' });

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

test('the end of a transition is dragged on the timeline', async () => {
  const user = await studio();
  const text = () => lanes().querySelector<HTMLElement>('.blend-end')!.title;
  const before = text();
  const press = (from: number, to: number) => {
    fireEvent.pointerDown(lanes().querySelector('.blend-end')!, { button: 0, clientX: from });
    fireEvent.pointerMove(window, { clientX: to });
  };
  press(500, 100);
  // The length is shown while the person drags; the shortest one can still be seen.
  expect(lanes().querySelector('.blend-end output')).toHaveTextContent('0,1 s');
  fireEvent.pointerUp(window, { clientX: 100 });
  await waitFor(() => expect(lanes().querySelector('.blend-end output')).toBeNull());
  expect(text()).toContain('0,1 s');
  await user.click(screen.getByRole('button', { name: /^Späť/ }));
  await waitFor(() => expect(text()).toBe(before));
});

test('an effect gets a lane where it is made shorter, moved and taken away', async () => {
  const user = await studio();
  const block = () => within(lanes()).queryByRole('button', { name: /^Efekt: / });
  const count = lanes().querySelectorAll('.clip').length;
  const second = within(lanes()).getByRole('button', { name: /^Záber 2/ });
  fireEvent.pointerDown(second, { button: 0, clientX: 300 });
  fireEvent.pointerUp(window, { clientX: 300 });
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Efekt' }), 'Snový svit');
  const whole = parseFloat(block()!.style.width);
  const start = parseFloat(block()!.style.left);
  const pull = (what: Element, by: number) => {
    fireEvent.pointerDown(what, { button: 0, clientX: 500 });
    fireEvent.pointerMove(window, { clientX: 500 + by });
    fireEvent.pointerUp(window, { clientX: 500 + by });
  };
  pull(block()!.querySelector('.edge.end')!, -whole / 2);
  await waitFor(() => expect(parseFloat(block()!.style.width)).toBeLessThan(whole * 0.7));
  const short = parseFloat(block()!.style.width);
  pull(block()!, whole / 4);
  await waitFor(() => expect(parseFloat(block()!.style.left)).toBeGreaterThan(start));
  expect(parseFloat(block()!.style.width)).toBeCloseTo(short, 0);
  // The effect goes, its clip stays.
  fireEvent.keyDown(block()!, { key: 'Delete' });
  await waitFor(() => expect(block()).toBeNull());
  expect(lanes().querySelectorAll('.clip')).toHaveLength(count);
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

const library = () => screen.getByRole('complementary', { name: 'Knižnica' });
const trial = () => screen.queryByRole('group', { name: /^Ukážka:/ });
const onLane = (name: RegExp) => within(lanes()).queryAllByRole('button', { name });

test('a click on a shot only plays it, a drag puts it into the film', async () => {
  const user = await open();
  const [shot] = (await within(screen.getByRole('region', { name: 'Zábery' })).findAllByRole('button', { name: /^Záber:/ })) as [HTMLElement];
  const before = clips().length;
  await user.click(shot);
  expect(trial()).toBeInTheDocument();
  expect(clips()).toHaveLength(before);
  await user.keyboard('{Escape}');
  expect(trial()).not.toBeInTheDocument();

  drag(shot, 990);
  await waitFor(() => expect(clips()).toHaveLength(before + 1));
  expect(clips().at(-1)).toHaveAccessibleName(new RegExp(shot.getAttribute('aria-label')!.slice('Záber: '.length)));
  // Let go beside the film it changes nothing and plays nothing.
  fireEvent.pointerDown(shot, { button: 0, clientX: 5, clientY: 500 });
  fireEvent.pointerMove(window, { clientX: 400, clientY: 900 });
  fireEvent.pointerUp(window, { clientX: 400, clientY: 900 });
  expect(clips()).toHaveLength(before + 1);
  expect(trial()).not.toBeInTheDocument();
});

test('everything in the library is shown first and changes the film only when it is dragged there', async () => {
  const user = await studio();
  const tab = (name: string) => user.click(screen.getByRole('radio', { name }));
  const undo = () => screen.getByRole('button', { name: /^Späť \(|Ctrl\+Z/ });
  const looks = async (name: RegExp) => {
    await user.click(within(library()).getAllByRole('button', { name })[0]!);
    await waitFor(() => expect(trial()).toBeInTheDocument());
  };
  await tab('Intro');
  await looks(/^Nálet/);
  expect(trial()).toHaveAccessibleName('Ukážka: Nálet');
  await tab('Hudba');
  await looks(/^Pokojný let$/);
  await tab('Nápisy');
  await looks(/^Pečiatka/);
  await tab('Grafika');
  await looks(/^Značka s názvom/);
  await tab('Efekty');
  await user.click(within(library()).getByRole('radio', { name: 'Prechody' }));
  await looks(/^Švih doľava/);
  expect(undo()).toBeDisabled();

  // A transition goes on the cut it is let go at.
  drag(within(library()).getByRole('button', { name: 'Švih doľava' }), 990);
  const cuts = onLane(/^Prechod medzi záberom/);
  await waitFor(() => expect(onLane(/^Prechod medzi záberom/).at(-1)).toHaveAccessibleName(/: Švih doľava$/));
  expect(cuts.length).toBeGreaterThan(2);
  expect(trial()).not.toBeInTheDocument();
  expect(undo()).toBeEnabled();
  // An effect goes on the clip under the pointer.
  await user.click(within(library()).getByRole('radio', { name: 'Zoom' }));
  drag(within(library()).getByRole('button', { name: 'Priblížiť' }), 14);
  await waitFor(() => expect(onLane(/^Záber 1:/)[0]).toHaveAccessibleName(/pohyb obrazu Priblížiť/));
}, 15_000);

test('what is shown can be put into the film without a mouse, and the film goes on where it was', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Nápisy' }));
  const stamp = within(library()).getByRole('button', { name: 'Pečiatka' });
  stamp.focus();
  await user.keyboard('{Enter}');
  await waitFor(() => expect(trial()).toBeInTheDocument());
  const titles = onLane(/^Leto|^Výlet|2026/).length;
  await user.click(within(trial()!).getByRole('button', { name: 'Vložiť do filmu' }));
  expect(trial()).not.toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('region', { name: 'Vlastnosti' })).toHaveTextContent('Pečiatka'));
  expect(onLane(/^Leto|^Výlet|2026/).length).toBeGreaterThanOrEqual(titles);
  // Going through the film ends what is shown.
  await user.click(stamp);
  await waitFor(() => expect(trial()).toBeInTheDocument());
  await user.click(onLane(/^Záber 3:/)[0]!);
  expect(trial()).not.toBeInTheDocument();
});

test('an opening that has to be fetched says so until it is in the film', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Intro' }));
  drag(await within(library()).findByRole('button', { name: /^Roztiahnutie Fimi X8 SE/ }), 0);
  const pill = () => screen.queryByText('Pripravuje Roztiahnutie Fimi X8 SE');
  await waitFor(() => expect(pill()).toBeInTheDocument());
  expect(onLane(/^Záber 1:/)[0]).not.toHaveAccessibleName(/Roztiahnutie/);
  await waitFor(() => expect(onLane(/^Záber 1:/)[0]).toHaveAccessibleName(/Roztiahnutie/), { timeout: 6000 });
  await waitFor(() => expect(pill()).not.toBeInTheDocument());
}, 15_000);

test('the wheel moves the timeline, and with Alt brings it nearer where the pointer is', async () => {
  const user = await studio();
  const view = lanes().querySelector<HTMLElement>('.timeline-scroll')!;
  const width = () => parseFloat(lanes().querySelector<HTMLElement>('.timeline-body')!.style.width);
  Object.defineProperty(view, 'clientWidth', { value: 1000 });
  const whole = width();
  // What is under the pointer stays there.
  fireEvent.wheel(view, { deltaY: -400, altKey: true, clientX: 512 });
  await waitFor(() => expect(width()).toBeGreaterThan(whole * 1.9));
  const times = width() / whole;
  expect(view.scrollLeft).toBeCloseTo(12 + 500 * times - 512, -1);
  const there = view.scrollLeft;
  fireEvent.wheel(view, { deltaY: 120 });
  expect(view.scrollLeft).toBeCloseTo(there + 120, 0);
  // The middle button takes hold of it.
  fireEvent.pointerDown(view, { button: 1, clientX: 500 });
  fireEvent.pointerMove(window, { button: 1, clientX: 560 });
  fireEvent.pointerUp(window, { button: 1, clientX: 560 });
  expect(view.scrollLeft).toBeCloseTo(there + 60, 0);
  await user.keyboard('{Shift>}Z{/Shift}');
  await waitFor(() => expect(width()).toBe(whole));
  await user.keyboard('+');
  await waitFor(() => expect(width()).toBeGreaterThan(whole * 1.3));
  await user.click(screen.getByRole('button', { name: /^Ukázať celý film/ }));
  await waitFor(() => expect(width()).toBe(whole));
});

test('the film plays faster in both modes, by buttons and by keys', async () => {
  const user = await open();
  const speed = (name: string) => within(screen.getByRole('radiogroup', { name: 'Rýchlosť prehrávania' })).getByRole('radio', { name });
  expect(speed('1×')).toBeChecked();
  await user.click(speed('4×'));
  expect(speed('4×')).toBeChecked();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  expect(speed('4×')).toBeChecked();
  await user.keyboard('j');
  expect(speed('2×')).toBeChecked();
  // The first press plays, every other one hurries.
  await user.keyboard('ll');
  expect(speed('4×')).toBeChecked();
  expect(screen.getByRole('button', { name: /^Zastaviť/ })).toBeInTheDocument();
  await user.keyboard('k');
  expect(screen.getByRole('button', { name: /^Prehrať/ })).toBeInTheDocument();
});
