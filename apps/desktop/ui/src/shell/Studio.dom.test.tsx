import { screen, waitFor, within } from '@testing-library/react';
import { expect, test } from 'vitest';
import { drag, open, studio } from './stage.testing.tsx';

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

test('new music takes the place of the old one, which stays to be taken back', async () => {
  const user = await studio();
  const playing = () => within(screen.getByRole('region', { name: 'Časová os' })).getByRole('button', { name: /^Hudba:/ });
  const before = playing().getAttribute('aria-label');
  await user.click(screen.getByRole('radio', { name: 'Hudba' }));
  const order = async (mood: string) => {
    await user.click(screen.getByRole('radio', { name: 'Zložiť novú' }));
    await user.click(within(screen.getByRole('group', { name: 'Nálada' })).getByRole('button', { name: mood }));
    await user.click(screen.getByRole('button', { name: 'Zložiť hudbu' }));
  };
  await user.click(screen.getByRole('radio', { name: 'Zložiť novú' }));
  await user.click(screen.getByRole('radio', { name: 'Appka' }));
  await order('Radostná');
  expect(await screen.findByText('Skladá sa nová hudba')).toBeInTheDocument();
  const made = screen.getByRole('region', { name: 'Hudba tohto filmu' });
  const rows = () => within(made).queryAllByRole('listitem');
  await waitFor(() => expect(rows()).toHaveLength(1), { timeout: 4000 });
  await waitFor(() => expect(within(rows()[0]!).getByText('Hrá vo filme')).toBeInTheDocument());
  expect(playing().getAttribute('aria-label')).not.toBe(before);

  // The choices are still there; this one only joins the list.
  await user.click(screen.getByRole('radio', { name: 'Zložiť novú' }));
  expect(screen.getByRole('button', { name: 'Radostná' })).toHaveAttribute('aria-pressed', 'true');
  await user.click(screen.getByRole('checkbox', { name: /^Hneď ju dať do filmu/ }));
  await order('Pokojná');
  const list = () => within(screen.getByRole('region', { name: 'Hudba tohto filmu' })).queryAllByRole('listitem');
  await waitFor(() => expect(list()).toHaveLength(2), { timeout: 4000 });
  const first = playing().getAttribute('aria-label');
  const other = within(screen.getByRole('region', { name: 'Hudba tohto filmu' })).getByRole('button', { name: /^Dať do filmu/ });
  await user.click(other);
  await waitFor(() => expect(playing().getAttribute('aria-label')).not.toBe(first));
  // One step back and the one before plays again.
  await user.click(screen.getByRole('button', { name: /Ctrl\+Z/ }));
  await waitFor(() => expect(playing().getAttribute('aria-label')).toBe(first));
}, 20_000);

test('several pieces are made at once, and the cuts go to the beats of the music', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Hudba' }));
  await user.click(screen.getByRole('button', { name: /^Zladiť strihy/ }));
  expect(await screen.findByText(/^(Na údere je \d+ z \d+|Všetky strihy)/)).toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: 'Zložiť novú' }));
  await user.click(screen.getByRole('radio', { name: 'GPT' }));
  expect(screen.getByText(/^GPT uvidí malé obrázky záberov/)).toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: 'Appka' }));
  const many = screen.getByRole('radiogroup', { name: 'Koľko skladieb naraz' });
  await user.click(within(many).getByRole('radio', { name: '2' }));
  const use = screen.getByRole('checkbox', { name: /^Prvú hneď dať do filmu/ });
  if (!(use as HTMLInputElement).checked) await user.click(use);
  await user.click(screen.getByRole('button', { name: 'Zložiť 2 skladby' }));
  const made = await screen.findByRole('region', { name: 'Hudba tohto filmu' });
  await waitFor(() => expect(within(made).queryAllByRole('listitem')).toHaveLength(2), { timeout: 8000 });
  // Only the first of them goes into the film.
  await waitFor(() => expect(within(made).getAllByText('Hrá vo filme')).toHaveLength(1));
}, 20_000);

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
  await user.click(screen.getByRole('radio', { name: 'Zvuky strihu' }));
  const accents = screen.getByRole('region', { name: 'Zvuky strihu' });
  await user.click(await within(accents).findByRole('button', { name: /^Pridať nádych na strih/ }));
  await waitFor(() => expect(soundsOnLane().length).toBeGreaterThanOrEqual(2));
  const before = soundsOnLane().length;
  drag(within(accents).getByRole('button', { name: 'Trblietanie' }), 400);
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
  drag(screen.getByRole('button', { name: /^Značka s názvom/ }), 400);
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
  drag(screen.getByRole('button', { name: /^Špendlík/ }), 400);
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
  await user.click(await screen.findByRole('button', { name: 'Vytvoriť nanovo' }, { timeout: 5000 }));
  expect(await screen.findByRole('button', { name: 'Čaká na hudbu…' })).toBeDisabled();
  await waitFor(() => expect(screen.getByRole('button', { name: 'Vytvoriť nanovo' })).toBeEnabled(), { timeout: 8000 });
}, 15_000);

test('one model is enough: the app composes and offers nothing the other one would make', async () => {
  const user = await open('claude');
  const music = await screen.findByRole('combobox', { name: 'Hudba' });
  // The programs have answered once the director has a name.
  await screen.findByText('Claude Opus 2');
  await waitFor(() => expect(within(music).queryByText('Pokojná príroda')).not.toBeInTheDocument());
  await user.selectOptions(music, 'compose');
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  await user.click(screen.getByRole('radio', { name: 'Zvuky' }));
  expect(await screen.findByText(/^Nové zvuky/)).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Nájsť zvuky vo filme' })).not.toBeInTheDocument();
  await user.click(screen.getByRole('radio', { name: 'Hudba' }));
  expect(screen.getByRole('button', { name: 'Pridať vlastnú' })).toBeEnabled();
  await user.click(screen.getByRole('radio', { name: 'Zložiť novú' }));
  expect(screen.queryByRole('radiogroup', { name: 'Kto skladá' })).not.toBeInTheDocument();
  expect(screen.getByText(/^Appka skladá hneď a zadarmo/)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Nastavenia' }));
  expect(await screen.findByText(/Codex tu nie je prihlásený\. Hudbu zatiaľ skladá appka\./)).toBeInTheDocument();
});
