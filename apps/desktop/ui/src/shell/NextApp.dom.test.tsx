import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest';
import { EngineError } from '../film/engine.ts';
import { DEMO_APP, demoEngine, loadDemo } from './demo.ts';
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
  HTMLDialogElement.prototype.showModal = function open(this: HTMLDialogElement) {
    this.open = true;
  };
});
afterEach(cleanup);
afterAll(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function open() {
  const user = userEvent.setup();
  render(<NextApp engine={demoEngine(await loadDemo())} />);
  await user.click(await screen.findByRole('button', { name: 'Pokračovať' }));
  return user;
}

const clips = () => within(screen.getByRole('region', { name: 'Film' })).getAllByRole('button', { name: /^Záber/ });

test('one button makes a film in the chosen style and undo brings the old one back', async () => {
  const user = await open();
  expect(clips()).toHaveLength(7);
  await user.click(await screen.findByRole('radio', { name: 'Energia' }));
  await user.click(screen.getByRole('radio', { name: '15 s' }));
  await user.click(screen.getByRole('button', { name: 'Vytvoriť nanovo' }));
  await waitFor(() => expect(clips()[0]).not.toHaveAccessibleName(/hmla nad lesom, 5,2 s/));
  await user.click(screen.getByRole('button', { name: /^Späť/ }));
  await waitFor(() => expect(clips()).toHaveLength(7));
  expect(clips()[0]).toHaveAccessibleName('Záber 1: hmla nad lesom, 5,2 s');
});

test('a chosen clip can be made longer, locked and removed', async () => {
  const user = await open();
  clips()[1]!.focus();
  await user.keyboard('{Enter}');
  const tools = screen.getByRole('toolbar', { name: 'Vybraný záber' });
  await user.click(within(tools).getByRole('button', { name: 'Dlhší o 0,5 s' }));
  expect(clips()[1]).toHaveAccessibleName(/3,1 s$/);
  // What a person changed is theirs; the AI may have it back.
  await user.click(await within(tools).findByRole('button', { name: 'Odomknúť pre AI' }));
  expect(within(tools).getByRole('button', { name: /^Zamknúť/ })).toBeInTheDocument();
  await user.click(within(tools).getByRole('button', { name: 'Odstrániť z filmu' }));
  expect(clips()).toHaveLength(6);
});

test('the director works in the open and all its changes go back at once', async () => {
  const user = await open();
  await user.type(screen.getByRole('textbox', { name: 'Správa pre režiséra' }), 'skráť začiatok{Enter}');
  await waitFor(() => expect(screen.getByText('Kontrola prešla')).toBeInTheDocument(), { timeout: 5000 });
  expect(clips()[0]).toHaveAccessibleName(/3,5 s$/);
  await user.click(await screen.findByRole('button', { name: 'Vrátiť tieto zmeny' }));
  await waitFor(() => expect(clips()[0]).toHaveAccessibleName(/5,2 s$/));
  expect(screen.queryByRole('button', { name: 'Vrátiť tieto zmeny' })).not.toBeInTheDocument();
}, 10_000);

test('the studio shows the same film and changes the look of a clip', async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  const timeline = screen.getByRole('region', { name: 'Časová os' });
  const third = within(timeline).getByRole('button', { name: /^Záber 3: chata pri lese/ });
  third.focus();
  await user.keyboard('{Enter}');
  const panel = screen.getByRole('region', { name: 'Vlastnosti' });
  expect(within(panel).getByRole('heading', { name: 'chata pri lese' })).toBeInTheDocument();
  await user.click(within(panel).getByRole('radio', { name: 'Farby' }));
  await user.click(within(panel).getByRole('radio', { name: 'Temné' }));
  expect(within(panel).getByRole('radio', { name: 'Temné' })).toBeChecked();
  await user.keyboard('{Control>}z{/Control}');
  await waitFor(() => expect(within(panel).getByRole('radio', { name: 'Ako z kamery' })).toBeChecked());
});

test('several clips are copied, changed and removed together', async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  const timeline = screen.getByRole('region', { name: 'Časová os' });
  const shots = () => within(timeline).getAllByRole('button', { name: /^Záber/ });
  const first = shots()[0]!;
  first.focus();
  await user.keyboard('{Control>}a{/Control}');
  expect(screen.getByText(/označené 7/)).toBeInTheDocument();
  await user.keyboard('{Control>}d{/Control}');
  expect(shots()).toHaveLength(14);
  const panel = screen.getByRole('region', { name: 'Vlastnosti' });
  expect(within(panel).getByRole('heading', { name: '7 záberov' })).toBeInTheDocument();
  await user.click(within(panel).getByRole('radio', { name: 'Temné' }));
  await user.keyboard('{Delete}');
  expect(shots()).toHaveLength(7);
});

test('own work is asked about before a new film replaces it', async () => {
  const user = await open();
  clips()[1]!.focus();
  await user.keyboard('{Enter}');
  await user.click(screen.getByRole('button', { name: 'Dlhší o 0,5 s' }));
  await user.click(screen.getByRole('button', { name: 'Vytvoriť nanovo' }));
  const question = await screen.findByRole('dialog', { name: 'Nahradiť aj tvoje úpravy?' });
  await user.click(within(question).getByRole('button', { name: 'Nechať film tak' }));
  expect(clips()[1]).toHaveAccessibleName(/3,1 s$/);
});

test('one model directs, and the choice of who does what is kept', async () => {
  const user = await open();
  await user.click(await screen.findByRole('button', { name: /GPT/ }));
  const box = screen.getByRole('dialog', { name: 'Kto čo robí' });
  const jobs = (name: string) => within(box).getByRole('radiogroup', { name });
  await user.click(within(jobs('Kontrola')).getByRole('radio', { name: 'GPT' }));
  await user.click(within(box).getByRole('button', { name: 'Zavrieť' }));
  await user.click(screen.getByRole('button', { name: 'Skontrolovať film' }));
  await user.click(await screen.findByRole('button', { name: 'Uprav podľa toho' }, { timeout: 4000 }));
  expect(screen.getByText(/^Uprav film podľa týchto pripomienok/)).toBeInTheDocument();
}, 10_000);

test('ElevenLabs makes music only when it is chosen and has a key', async () => {
  const user = await open();
  const music = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Hudba' });
  await screen.findByRole('group', { name: 'Nová od GPT' });
  await user.click(screen.getByRole('button', { name: /GPT/ }));
  const box = screen.getByRole('dialog', { name: 'Kto čo robí' });
  expect(within(box).queryByLabelText('Kľúč ElevenLabs')).not.toBeInTheDocument();
  await user.click(within(within(box).getByRole('radiogroup', { name: 'Hudba' })).getByRole('radio', { name: 'ElevenLabs' }));
  const key = within(box).getByLabelText('Kľúč ElevenLabs');
  expect(key).toHaveAttribute('type', 'password');
  // A wrong key is refused and nothing is kept.
  await user.type(key, 'zle{Enter}');
  await waitFor(() => expect(screen.getByText(/tento kľúč neprijal/)).toBeInTheDocument());
  expect(within(box).queryByRole('button', { name: 'Odstrániť' })).not.toBeInTheDocument();
  await user.clear(key);
  await user.type(key, 'sk_stand_in_0123{Enter}');
  await waitFor(() => expect(within(box).getByText(/Kľúč je uložený, minuté 12 % kreditov/)).toBeInTheDocument());
  // It is never shown again.
  expect(key).toHaveValue('');
  await user.click(within(box).getByRole('button', { name: 'Zavrieť' }));
  expect(screen.getByRole('group', { name: 'Nová od ElevenLabs' })).toBeInTheDocument();
  await user.selectOptions(music(), 'Vlastnými slovami…');
  const order = screen.getByRole('dialog', { name: 'Nová hudba od ElevenLabs' });
  expect(within(order).getByRole('spinbutton', { name: 'Dĺžka v sekundách' })).toHaveAttribute('max', '600');
});

test('an export says what it will be and ends with a file', async () => {
  const user = await open();
  await user.click(screen.getByRole('button', { name: 'Exportovať' }));
  const box = screen.getByRole('dialog', { name: /^Export/ });
  await user.click(within(box).getByRole('radio', { name: /^Reels/ }));
  expect(await within(box).findByText(/1080 × 1920/)).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Exportovať' }));
  expect(await within(box).findByText('Film je hotový', undefined, { timeout: 6000 })).toBeInTheDocument();
}, 10_000);

test('an opening carries the name of the film and is taken away again', async () => {
  const user = await open();
  const intro = () => screen.getByRole('combobox', { name: 'Intro' });
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Intro' }), 'Nálet');
  await waitFor(() => expect(clips()).toHaveLength(8));
  expect(intro()).toHaveValue('nalet');
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  await user.click(screen.getByRole('radio', { name: 'Intro' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  expect(within(library).getByRole('button', { name: /^Nálet/ })).toHaveAttribute('aria-pressed', 'true');
  await user.click(within(library).getByRole('button', { name: /^Odlet/ }));
  const timeline = screen.getByRole('region', { name: 'Časová os' });
  const shots = () => within(timeline).getAllByRole('button', { name: /^Záber/ });
  await waitFor(() => expect(shots()).toHaveLength(9));
  expect(shots()[0]).toHaveAccessibleName('Záber 1: Nálet');
  expect(shots()[8]).toHaveAccessibleName('Záber 9: Odlet');
  await user.click(within(library).getByRole('button', { name: 'Bez intra' }));
  await waitFor(() => expect(shots()).toHaveLength(8));
});

const studio = async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  return user;
};

test('a caption is added with an animation, which can be changed later', async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  await user.click(screen.getByRole('radio', { name: 'Nápisy' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  await user.click(within(library).getByRole('button', { name: 'Písanie' }));
  const panel = screen.getByRole('region', { name: 'Vlastnosti' });
  expect(within(panel).getByRole('heading', { name: 'Nápis' })).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Písanie' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(within(panel).getByRole('button', { name: 'Dopad' }));
  expect(within(library).getByRole('button', { name: 'Dopad' })).toHaveAttribute('aria-pressed', 'true');
});

test('the timeline shows what is done to a clip, and a mark opens its settings', async () => {
  const user = await studio();
  const timeline = screen.getByRole('region', { name: 'Časová os' });
  const third = () => within(timeline).getByRole('button', { name: /^Záber 3:/ });
  await user.click(third());
  const panel = screen.getByRole('region', { name: 'Vlastnosti' });
  await user.selectOptions(within(panel).getByRole('combobox', { name: 'Priebeh rýchlosti' }), 'Zrýchľuje');
  await user.selectOptions(within(panel).getByRole('combobox', { name: 'Pohyb obrazu' }), 'Priblížiť');
  await user.selectOptions(within(panel).getByRole('combobox', { name: 'Efekt' }), 'Snový svit');
  await user.click(within(panel).getByRole('radio', { name: 'Prechod' }));
  await user.selectOptions(within(panel).getByRole('combobox', { name: /^Prechod/ }), 'Švih doľava');
  expect(third()).toHaveAccessibleName(/, prechod Švih doľava, rýchlosť Zrýchľuje, pohyb obrazu Priblížiť, efekt Snový svit$/);
  await user.click(within(third()).getByTitle('Efekt: Snový svit'));
  expect(within(panel).getByRole('combobox', { name: 'Efekt' })).toBeInTheDocument();
  await user.click(within(third()).getByTitle('Prechod: Švih doľava'));
  expect(within(panel).getByRole('combobox', { name: /^Prechod/ })).toHaveValue('whip_left');
});

test('a caption gets a font, a size, a colour and the day of filming', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Nápisy' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  await user.click(within(library).getByRole('radio', { name: 'Písaný rukou' }));
  const panel = screen.getByRole('region', { name: 'Vlastnosti' });
  expect(within(panel).getByRole('radio', { name: 'Písaný rukou' })).toBeChecked();
  await user.click(within(panel).getByRole('radio', { name: 'Plagát' }));
  expect(within(panel).getByRole('radio', { name: 'Plagát' })).toBeChecked();
  await user.click(within(panel).getByRole('radio', { name: 'Zlatá' }));
  expect(within(panel).getByRole('radio', { name: 'Zlatá' })).toBeChecked();
  fireEvent.change(within(panel).getByRole('slider', { name: 'Veľkosť' }), { target: { value: '150' } });
  expect(within(panel).getByRole('slider', { name: 'Veľkosť' })).toHaveValue('150');
  const day = within(panel).getAllByRole('button', { name: /2026$/ })[0]!;
  await user.click(day);
  expect(within(panel).getByRole('textbox', { name: 'Druhý riadok' })).toHaveValue(day.textContent);
  // Alone it is a small caption of its own.
  const titles = () => within(screen.getByRole('region', { name: 'Časová os' })).queryAllByRole('button', { name: /2026/ });
  expect(titles()).toHaveLength(0);
  await user.click(within(library).getAllByRole('button', { name: /2026$/ })[0]!);
  await waitFor(() => expect(titles()).toHaveLength(1));
});

test('an own opening is added, renamed and deleted, a built-in one is hidden', async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  await user.click(screen.getByRole('radio', { name: 'Intro' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  await user.click(await within(library).findByRole('button', { name: 'Pridať z videa' }));
  const made = await screen.findByRole('dialog', { name: 'Nové intro z videa' });
  expect(within(made).getByRole('textbox', { name: 'Názov' })).toHaveValue('Moja titulka');
  await user.click(within(made).getByRole('button', { name: 'Uložiť' }));
  await user.click(await within(library).findByRole('button', { name: 'Upraviť Moja titulka' }, { timeout: 3000 }));
  const window = screen.getByRole('dialog', { name: 'Upraviť intro' });
  const name = within(window).getByRole('textbox', { name: 'Názov' });
  await user.clear(name);
  await user.type(name, 'Leto');
  await user.click(within(window).getByRole('button', { name: 'Uložiť' }));
  await user.click(await within(library).findByRole('button', { name: 'Upraviť Leto' }));
  await user.click(screen.getByRole('button', { name: 'Zmazať' }));
  await user.click(screen.getByRole('button', { name: 'Naozaj zmazať' }));
  await waitFor(() => expect(within(library).queryByRole('button', { name: 'Upraviť Leto' })).not.toBeInTheDocument());

  await user.click(within(library).getByRole('button', { name: 'Upraviť Svetlo' }));
  await user.click(screen.getByRole('button', { name: 'Skryť z ponuky' }));
  await user.click(await within(library).findByRole('button', { name: 'Ukázať skryté (1)' }));
  expect(await within(library).findByRole('button', { name: 'Upraviť Svetlo' })).toBeInTheDocument();
}, 10_000);

const soundsOnLane = () => within(screen.getByRole('region', { name: 'Časová os' })).queryAllByRole('button', { name: /^Zvuk:/ });

test('the AI finds what can be heard, and only the chosen sounds are made', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Zvuky' }));
  await user.click(screen.getByRole('button', { name: 'Nájsť zvuky vo filme' }));
  const found = await screen.findByRole('region', { name: 'Navrhnuté zvuky' }, { timeout: 4000 });
  expect(within(found).getAllByRole('checkbox')).toHaveLength(3);
  expect(soundsOnLane()).toHaveLength(0);
  await user.click(within(found).getByRole('checkbox', { name: /Zvon v diaľke/ }));
  await user.click(within(found).getByRole('button', { name: 'Vyrobiť 2 zvuky' }));
  await waitFor(() => expect(soundsOnLane().length).toBeGreaterThanOrEqual(2), { timeout: 6000 });
  // What was not chosen is still on offer.
  expect(within(screen.getByRole('region', { name: 'Navrhnuté zvuky' })).getAllByRole('checkbox')).toHaveLength(1);
  soundsOnLane()[0]!.focus();
  await user.keyboard('{Enter}');
  expect(screen.getByRole('slider', { name: 'Stíšiť pod ním hudbu' })).toBeInTheDocument();
  const before = soundsOnLane().length;
  await user.click(within(screen.getByRole('region', { name: 'Vlastnosti' })).getByRole('button', { name: 'Odstrániť' }));
  await waitFor(() => expect(soundsOnLane().length).toBeLessThan(before));
}, 15_000);

test('the music is cut where the player stands and one part is silenced', async () => {
  const user = await studio();
  const parts = () => within(screen.getByRole('region', { name: 'Časová os' })).getAllByRole('button', { name: /^Hudba:/ });
  expect(parts()).toHaveLength(1);
  parts()[0]!.focus();
  await user.keyboard('{Enter}');
  await user.keyboard('{Shift>}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{ArrowRight}{/Shift}s');
  await waitFor(() => expect(parts()).toHaveLength(2));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Čo hrá' }), 'Ticho');
  await waitFor(() => expect(parts()[1]).toHaveAccessibleName(/^Hudba: Ticho, od 3/));
  await user.click(screen.getByRole('button', { name: 'Spojiť s predošlým' }));
  await waitFor(() => expect(parts()).toHaveLength(1));
});

test('a suggestion for the music changes nothing until it is taken', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Hudba' }));
  await user.click(screen.getByRole('button', { name: 'Navrhnúť úpravy hudby' }));
  const ideas = await screen.findByRole('region', { name: 'Návrhy úprav' }, { timeout: 4000 });
  const points = () => screen.queryAllByRole('button', { name: /^Hlasitosť hudby/ });
  expect(points()).toHaveLength(0);
  await user.click(within(ideas).getAllByRole('button', { name: 'Použiť' })[0]!);
  await waitFor(() => expect(points().length).toBeGreaterThan(1));
  await user.click(within(ideas).getByRole('button', { name: 'Nechať tak' }));
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Návrhy úprav' })).not.toBeInTheDocument());
}, 10_000);

test('the music breathes in before a cut, and every step can be taken back', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Zvuky' }));
  const accents = screen.getByRole('region', { name: 'Zvuky strihu' });
  await user.click(await within(accents).findByRole('button', { name: 'Nádych pred dropom' }));
  await waitFor(() => expect(soundsOnLane().length).toBeGreaterThanOrEqual(2));
  const before = soundsOnLane().length;
  await user.click(within(accents).getByRole('button', { name: 'Trblietanie' }));
  await waitFor(() => expect(soundsOnLane()).toHaveLength(before + 1));
  // The one just added is chosen and can be put a little beside its cut.
  expect(screen.getByRole('slider', { name: 'Posun od strihu' })).toBeInTheDocument();
  expect(screen.getAllByTitle('Tlmená hudba')).toHaveLength(1);
  await user.click(screen.getByRole('button', { name: /Ctrl\+Z/ }));
  await waitFor(() => expect(soundsOnLane()).toHaveLength(before));
}, 10_000);

const graphicsOnLane = () => within(screen.getByRole('region', { name: 'Časová os' })).queryAllByRole('button', { name: /^Grafika/ });

test('a mark is put on a place, follows it, is written over and removed', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Grafika' }));
  await user.click(screen.getByRole('button', { name: /^Značka s názvom/ }));
  await waitFor(() => expect(graphicsOnLane()).toHaveLength(1));
  const text = screen.getByRole('textbox', { name: 'Text' });
  await user.clear(text);
  await user.type(text, 'Kostol');
  await waitFor(() => expect(graphicsOnLane()[0]).toHaveAccessibleName(/Kostol/));
  expect(screen.getByRole('checkbox', { name: 'Držať sa miesta, keď sa dron hýbe' })).toBeChecked();
  await user.click(within(screen.getByRole('region', { name: 'Vlastnosti' })).getByRole('button', { name: 'Odstrániť' }));
  await waitFor(() => expect(graphicsOnLane()).toHaveLength(0));
  await user.click(screen.getByRole('button', { name: /Ctrl\+Z/ }));
  await waitFor(() => expect(graphicsOnLane()).toHaveLength(1));
  expect(graphicsOnLane()[0]).toHaveAccessibleName(/Kostol/);
}, 10_000);

test('a mark deleted while it is still being followed comes back with one step', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Grafika' }));
  await user.click(screen.getByRole('button', { name: /^Špendlík/ }));
  await waitFor(() => expect(graphicsOnLane()).toHaveLength(1));
  await user.click(within(screen.getByRole('region', { name: 'Vlastnosti' })).getByRole('button', { name: 'Odstrániť' }));
  await waitFor(() => expect(graphicsOnLane()).toHaveLength(0));
  await user.click(screen.getByRole('button', { name: /Ctrl\+Z/ }));
  await waitFor(() => expect(graphicsOnLane()).toHaveLength(1));
}, 10_000);

test('the speed of a clip is drawn by hand', async () => {
  const user = await studio();
  within(screen.getByRole('region', { name: 'Časová os' })).getByRole('button', { name: /^Záber 2:/ }).focus();
  await user.keyboard('{Enter}');
  await user.selectOptions(screen.getByRole('combobox', { name: 'Priebeh rýchlosti' }), 'Vlastná krivka');
  const points = await screen.findAllByRole('slider', { name: /^Rýchlosť v bode/ });
  expect(points).toHaveLength(9);
  const before = points[4]!.getAttribute('aria-valuetext');
  points[4]!.focus();
  await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}');
  await waitFor(() => expect(screen.getAllByRole('slider', { name: /^Rýchlosť v bode/ })[4]!.getAttribute('aria-valuetext')).not.toBe(before));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Priebeh rýchlosti' }), 'Rovnomerne');
  expect(screen.queryByRole('slider', { name: /^Rýchlosť v bode/ })).not.toBeInTheDocument();
});

test('a kind of music chooses a style that suits it, and the film waits for the track', async () => {
  const user = await open();
  await user.click(await screen.findByRole('radio', { name: 'Energia' }));
  await user.selectOptions(screen.getByRole('combobox', { name: 'Hudba' }), 'Pokojná príroda');
  const style = await screen.findByRole('radio', { name: /^Zlatá hodina/ });
  await waitFor(() => expect(screen.getAllByText('K hudbe').length).toBeGreaterThan(0));
  expect(style).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Vytvoriť nanovo' }));
  expect(await screen.findByRole('button', { name: 'Čaká na hudbu…' })).toBeDisabled();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Vytvoriť nanovo' })).toBeEnabled(), { timeout: 8000 });
}, 15_000);

const NEWER = { version: '0.3.0', notes: '### Pridané\n- **Mapa letu**\n\n---\nWindows', bytes: 40_000_000, done: null, ready: false, trouble: null };

test('a new version is offered at the start, fetched and installed with one click', async () => {
  const user = userEvent.setup();
  const engine = demoEngine(await loadDemo(), { ...DEMO_APP, newer: NEWER });
  const install = vi.spyOn(engine, 'installUpdate');
  render(<NextApp engine={engine} />);
  const card = await screen.findByRole('complementary', { name: 'Nová verzia' });
  await user.click(within(card).getByRole('button', { name: 'Čo je nové' }));
  const about = screen.getByRole('dialog', { name: 'O appke' });
  expect(within(about).getByText('Mapa letu')).toBeInTheDocument();
  expect(within(about).queryByText('Windows')).not.toBeInTheDocument();
  await user.click(within(about).getByRole('button', { name: 'Zavrieť' }));
  await user.click(within(card).getByRole('button', { name: 'Aktualizovať' }));
  expect(await within(card).findByRole('progressbar')).toBeInTheDocument();
  await waitFor(() => expect(install).toHaveBeenCalledTimes(1), { timeout: 5000 });
}, 10_000);

test('an update waits for work that still goes on', async () => {
  const user = userEvent.setup();
  const engine = demoEngine(await loadDemo(), { ...DEMO_APP, newer: { ...NEWER, ready: true } });
  engine.fetchUpdate = engine.about;
  engine.installUpdate = () => Promise.reject(new EngineError('update_busy', ''));
  render(<NextApp engine={engine} />);
  await user.click(await screen.findByRole('button', { name: 'Aktualizovať' }));
  expect(await screen.findByText(/Najprv nechaj dokončiť/)).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Aktualizovať' })).toBeEnabled();
});

test('without the internet the start stays quiet, a copy outside the installation never looks by itself', async () => {
  const engine = demoEngine(await loadDemo(), { ...DEMO_APP, installed: false });
  const look = vi.spyOn(engine, 'lookForUpdate').mockRejectedValue(new EngineError('update_unreachable', ''));
  const user = userEvent.setup();
  render(<NextApp engine={engine} />);
  await user.click(await screen.findByRole('button', { name: 'Verzia 0.2.0' }));
  expect(look).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: 'Skontrolovať novú verziu' }));
  expect(await screen.findByText(/GitHub sa neozýva/)).toBeInTheDocument();
  expect(screen.queryByText('Máš najnovšiu verziu.')).not.toBeInTheDocument();
});

test('a missing FFmpeg is said at the start, not at the first video', async () => {
  const user = userEvent.setup();
  render(<NextApp engine={demoEngine(await loadDemo(), { ...DEMO_APP, has_ffmpeg: false })} />);
  await user.click(await screen.findByRole('button', { name: 'Nainštalovať FFmpeg' }));
  await waitFor(() => expect(screen.queryByText('Chýba program FFmpeg')).not.toBeInTheDocument(), { timeout: 5000 });
}, 10_000);
