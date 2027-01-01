import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, test, vi } from 'vitest';
import { clips, drag, open, studio } from './stage.testing.tsx';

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

test('an empty film begins with a gallery of styles, which later moves above the film', async () => {
  const user = await open();
  expect(screen.queryByRole('region', { name: 'Vyber štýl filmu' })).toBeNull();
  // Large over the player, and away again.
  await user.click(screen.getByRole('button', { name: 'Ukázať všetky' }));
  await user.click(within(screen.getByRole('region', { name: 'Vyber štýl filmu' })).getByRole('button', { name: 'Späť na film' }));
  clips()[0]!.focus();
  await user.keyboard('{Control>}a{/Control}{Delete}');
  const gallery = await screen.findByRole('region', { name: 'Vyber štýl filmu' });
  // There is one place to choose a style, and nothing to go back to.
  expect(screen.getAllByRole('radio', { name: 'Zlatá hodina' })).toHaveLength(1);
  expect(within(gallery).queryByRole('button', { name: 'Späť na film' })).toBeNull();
  await user.click(within(gallery).getByRole('radio', { name: 'Akčné' }));
  expect(within(gallery).queryByRole('radio', { name: 'Zlatá hodina' })).toBeNull();
  await user.click(within(gallery).getByRole('radio', { name: 'Energia' }));
  await user.click(screen.getByRole('button', { name: 'Vytvoriť film' }));
  await waitFor(() => expect(clips().length).toBeGreaterThan(0));
  expect(screen.queryByRole('region', { name: 'Vyber štýl filmu' })).toBeNull();
  expect(screen.getByRole('radio', { name: 'Energia' })).toBeChecked();
});

test('the studio makes a whole film in a style as the quick cut does', async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  await user.click(within(library).getByRole('radio', { name: 'Štýly' }));
  await user.click(within(library).getByRole('radio', { name: 'Energia' }));
  await user.click(within(library).getByRole('radio', { name: 'Možnosti' }));
  await user.click(within(library).getByRole('radio', { name: '15 s' }));
  for (const label of ['Hudba', 'Zvuky', 'Intro', 'Záver', 'Titulok', 'Podpis']) expect(within(library).getByLabelText(label)).toBeInTheDocument();
  await user.click(within(library).getByRole('button', { name: 'Vytvoriť nanovo' }));
  const first = () => within(screen.getByRole('region', { name: 'Časová os' })).getAllByRole('button', { name: /^Záber 1/ })[0]!;
  await waitFor(() => expect(first()).not.toHaveAccessibleName(/5,2 s/));
  // The quick cut knows the same choice.
  await user.click(screen.getByRole('radio', { name: 'Rýchly strih' }));
  expect(screen.getByRole('radio', { name: 'Energia' })).toBeChecked();
  expect(screen.getByRole('radio', { name: '15 s' })).toBeChecked();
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
  // What it did is one line afterwards, and opens again.
  const steps = await screen.findByRole('button', { name: /^Hotovo, \d+ krok/ });
  expect(screen.queryByText('Kontrola prešla')).toBeNull();
  await user.click(steps);
  expect(screen.getByText('Kontrola prešla')).toBeInTheDocument();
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
  const box = screen.getByRole('dialog', { name: 'Nastavenia' });
  const jobs = (name: string) => within(box).getByRole('radiogroup', { name });
  await user.click(within(jobs('Kontrola')).getByRole('radio', { name: 'GPT' }));
  await user.click(within(box).getByRole('button', { name: 'Zavrieť' }));
  await user.click(screen.getByRole('button', { name: 'Skontrolovať film' }));
  await user.click(await screen.findByRole('button', { name: 'Uprav podľa toho' }, { timeout: 4000 }));
  expect(screen.getByText(/^Uprav film podľa týchto pripomienok/)).toBeInTheDocument();
}, 10_000);

test('ElevenLabs makes music only when it is chosen and has a key', async () => {
  const user = await open();
  await screen.findByRole('group', { name: 'Nová od GPT' });
  await user.click(screen.getByRole('button', { name: /GPT/ }));
  const box = screen.getByRole('dialog', { name: 'Nastavenia' });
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
  await user.click(screen.getByRole('button', { name: 'Zložiť hudbu' }));
  const order = screen.getByRole('dialog', { name: 'Nová hudba' });
  await user.click(within(order).getByText('Dĺžka a vrchol'));
  expect(within(order).getByRole('spinbutton', { name: 'Dĺžka v sekundách' })).toHaveAttribute('max', '600');
});

test('shots say what each choice shows, and the app composes with any instruments', async () => {
  const user = await open();
  const shots = screen.getByRole('region', { name: 'Zábery' });
  await user.click(within(shots).getByRole('radio', { name: 'Vo filme' }));
  expect(within(shots).getByText(/^Zábery, ktoré už v tomto filme sú\./)).toBeInTheDocument();
  await user.click(screen.getByRole('button', { name: 'Zložiť hudbu' }));
  const order = screen.getByRole('dialog', { name: 'Nová hudba' });
  await user.click(within(order).getByRole('radio', { name: 'Appka' }));
  expect(within(within(order).getByRole('radiogroup', { name: 'Druh hudby' })).getAllByRole('radio')).toHaveLength(9);
  // Only an AI can follow what the film shows.
  const follow = () => within(order).queryByRole('checkbox', { name: /^Skladať podľa záberov/ });
  expect(follow()).not.toBeInTheDocument();
  await user.click(within(order).getByRole('radio', { name: 'GPT' }));
  expect(follow()).toBeChecked();
  await user.click(within(order).getByRole('radio', { name: 'Appka' }));
  const chip = (name: string) => within(order).getByRole('button', { name });
  await user.click(chip('Celý orchester'));
  await user.click(chip('Zbor'));
  await user.click(chip('Veľké bubny'));
  // With drums and without them cannot both be.
  await user.click(chip('Bez bicích'));
  expect(chip('Veľké bubny')).toHaveAttribute('aria-pressed', 'false');
  expect(chip('Celý orchester')).toHaveAttribute('aria-pressed', 'true');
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

test('only length and music are asked for, and what else is set is said', async () => {
  const user = await open();
  const row = screen.getByRole('region', { name: 'Rýchly strih' });
  expect(within(row).getByRole('combobox', { name: 'Hudba' })).toBeInTheDocument();
  expect(within(row).queryByRole('radiogroup', { name: 'Tempo' })).toBeNull();
  await user.click(within(row).getByRole('button', { name: 'Viac možností' }));
  await user.click(within(within(row).getByRole('radiogroup', { name: 'Tempo' })).getByRole('radio', { name: 'Svižné' }));
  await user.click(within(row).getByRole('button', { name: 'Viac možností' }));
  expect(within(row).getByText(/^Nastavené:.*tempo svižné/)).toBeInTheDocument();
});

test('the first shot appears in the lens of the long opening', async () => {
  const user = await open();
  await user.click(screen.getByRole('button', { name: 'Viac možností' }));
  const box = await screen.findByRole('combobox', { name: 'Intro' });
  const fimi = within(box).getByRole('group', { name: 'Fimi X8 SE' });
  expect(within(fimi).getAllByRole('option').map((o) => o.textContent)).toContain('Cez objektív Fimi X8 SE (stiahne sa)');
  await user.selectOptions(box, 'Cez objektív Mini 3');
  await waitFor(() => expect(clips()).toHaveLength(8));
  expect(screen.getByRole('button', { name: 'Prechod medzi záberom 1 a 2: Cez objektív' })).toBeInTheDocument();
  // Another opening ends before the film begins.
  await user.selectOptions(screen.getByRole('combobox', { name: 'Intro' }), 'Nálet');
  await waitFor(() => expect(screen.queryByRole('button', { name: /: Cez objektív$/ })).not.toBeInTheDocument());
}, 10_000);

test('an opening leaves the name to the film and is taken away again', async () => {
  const user = await open();
  await user.click(screen.getByRole('button', { name: 'Viac možností' }));
  const intro = () => screen.getByRole('combobox', { name: 'Intro' });
  await user.selectOptions(await screen.findByRole('combobox', { name: 'Intro' }), 'Nálet');
  await waitFor(() => expect(clips()).toHaveLength(8));
  expect(intro()).toHaveValue('nalet');
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  await user.click(screen.getByRole('radio', { name: 'Intro' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  expect(within(library).getByRole('button', { name: /^Nálet Je vo filme/ })).toBeInTheDocument();
  await user.click(within(library).getByRole('radio', { name: 'Na koniec' }));
  expect(within(library).queryByRole('button', { name: /^Nálet/ })).not.toBeInTheDocument();
  drag(within(library).getAllByRole('button', { name: /^Odlet/ })[0]!, 100);
  const timeline = screen.getByRole('region', { name: 'Časová os' });
  // Nothing is written in the opening: the title starts after it.
  const px = (name: RegExp) => within(timeline).getByRole('button', { name }).style;
  await waitFor(() => expect(parseFloat(px(/^Ráno v doline/).left)).toBeGreaterThan(parseFloat(px(/^Záber 1: Nálet/).width)));
  const shots = () => within(timeline).getAllByRole('button', { name: /^Záber/ });
  await waitFor(() => expect(shots()).toHaveLength(9));
  expect(shots()[0]).toHaveAccessibleName('Záber 1: Nálet');
  expect(shots()[8]).toHaveAccessibleName('Záber 9: Odlet');
  // One that begins in the lens takes the last shot into it.
  drag(within(library).getAllByRole('button', { name: /^Z objektívu Mini 3/ })[0]!, 100);
  expect(await within(timeline).findByRole('button', { name: 'Prechod medzi záberom 8 a 9: Do objektívu' })).toBeInTheDocument();
  await user.click(within(library).getByRole('radio', { name: 'Na začiatok' }));
  await user.click(within(library).getByRole('button', { name: 'Bez intra' }));
  await waitFor(() => expect(shots()).toHaveLength(8));
}, 10_000);

test('openings are filtered by size, fetched when they are used and deleted from the computer', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Intro' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  const size = (name: RegExp) => within(library).getByRole('button', { name });
  expect(size(/^Svetlo v 2K/)).toBeEnabled();
  expect(size(/^Stiahnuť Svetlo v 4K, 20\sMB/)).toBeEnabled();

  // One that is not here comes first and is put into the film then.
  drag(within(library).getByRole('button', { name: /^Roztiahnutie Fimi X8 SE/ }), 100);
  expect(await within(library).findByText(/^Sťahuje sa Roztiahnutie Fimi X8 SE 4K/)).toBeInTheDocument();
  const timeline = screen.getByRole('region', { name: 'Časová os' });
  await waitFor(() => expect(within(timeline).getByRole('button', { name: /^Záber 1: Roztiahnutie/ })).toBeInTheDocument(), { timeout: 6000 });
  expect(size(/^Roztiahnutie Fimi X8 SE v 4K/)).toBeInTheDocument();

  await user.click(within(library).getByRole('radio', { name: '4K' }));
  expect(size(/^Stiahnuť Svetlo v 4K/)).toBeInTheDocument();
  await user.click(size(/^Upraviť Roztiahnutie Fimi X8 SE/));
  await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Zmazať 4K z počítača' }));
  await waitFor(() => expect(size(/^Stiahnuť Roztiahnutie Fimi X8 SE v 4K/)).toBeInTheDocument());
  // The film keeps it.
  expect(within(timeline).getByRole('button', { name: /^Záber 1: Roztiahnutie/ })).toBeInTheDocument();
}, 15_000);

test('a caption is added with an animation, which can be changed later', async () => {
  const user = await open();
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  await user.click(screen.getByRole('radio', { name: 'Nápisy' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  drag(within(library).getByRole('button', { name: 'Písanie' }), 300);
  const panel = screen.getByRole('region', { name: 'Vlastnosti' });
  expect(within(panel).getByRole('heading', { name: 'Nápis' })).toBeInTheDocument();
  expect(within(panel).getByRole('button', { name: 'Písanie' })).toHaveAttribute('aria-pressed', 'true');
  // Its keys are heard until somebody turns them off, and only while it is typed.
  const keys = () => within(panel).getByRole('checkbox', { name: 'Ťukanie kláves' });
  expect(keys()).toBeChecked();
  await user.click(keys());
  await user.click(within(panel).getByRole('button', { name: 'Písanie' }));
  expect(keys()).not.toBeChecked();
  await user.click(within(panel).getByRole('button', { name: 'Dopad' }));
  expect(within(panel).getByRole('button', { name: 'Dopad' })).toHaveAttribute('aria-pressed', 'true');
  expect(within(panel).queryByRole('checkbox', { name: 'Ťukanie kláves' })).not.toBeInTheDocument();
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
  drag(within(library).getByRole('button', { name: 'Písaný rukou' }), 300);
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
  drag(within(library).getAllByRole('button', { name: /2026$/ })[0]!, 700);
  await waitFor(() => expect(titles()).toHaveLength(1));
});

test('a title is saved for other films and used again', async () => {
  const user = await studio();
  await user.click(screen.getByRole('radio', { name: 'Nápisy' }));
  const library = screen.getByRole('complementary', { name: 'Knižnica' });
  drag(within(library).getByRole('button', { name: 'Pečiatka' }), 300);
  const panel = screen.getByRole('region', { name: 'Vlastnosti' });
  fireEvent.change(within(panel).getByRole('textbox', { name: 'Text' }), { target: { value: 'Moje lety' } });
  await user.click(within(panel).getByRole('button', { name: 'Uložiť k mojim titulkom' }));
  const mine = await within(library).findByRole('button', { name: /^Moje lety/ });
  expect(within(panel).getByRole('button', { name: 'V mojich titulkoch' })).toBeDisabled();
  const row = () => within(screen.getByRole('region', { name: 'Časová os' })).getAllByRole('button', { name: /Moje lety/ });
  expect(row()).toHaveLength(1);
  drag(mine, 700);
  await waitFor(() => expect(row()).toHaveLength(2));
  await user.click(within(library).getByRole('button', { name: 'Odstrániť Moje lety z mojich titulkov' }));
  await waitFor(() => expect(within(library).queryByText('Moje titulky')).toBeNull());
  expect(row()).toHaveLength(2);
});

test('colours of all shots are matched in one step and a picture is saved', async () => {
  const user = await studio();
  const undo = () => screen.getByRole('button', { name: /^Späť/ });
  expect(undo()).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Zladiť farby záberov' }));
  await screen.findByText(/farby podľa záberu/, undefined, { timeout: 3000 });
  // The AI may go on with them.
  expect(document.querySelectorAll('.clip.locked, .clip-name svg')).toHaveLength(0);
  await user.click(undo());
  expect(undo()).toBeDisabled();
  await user.click(screen.getByRole('button', { name: 'Uložiť tento obrázok z filmu' }));
  expect(await screen.findByRole('button', { name: 'Ukázať v priečinku' }, { timeout: 3000 })).toBeInTheDocument();
});

test('the first screen flies into the film and then lets go of it', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true }));
  await open();
  // The film is there at once, the way into it only lies over it.
  expect(await screen.findByRole('region', { name: 'Film' })).toBeInTheDocument();
  expect(document.querySelector('.home.into')).toHaveAttribute('inert');
  await waitFor(() => expect(document.querySelector('.home')).not.toBeInTheDocument(), { timeout: 2000 });
  vi.stubGlobal('matchMedia', undefined);
});
