import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { EngineError } from '../film/engine.ts';
import type { News } from '../film/engine.ts';
import { DEMO_APP, demoEngine, loadDemo } from './demo.ts';
import { NextApp } from './NextApp.tsx';
import { clips } from './stage.testing.tsx';

const NEWER = { version: '0.3.0', notes: '### Pridané\n- **Mapa letu**\n\n---\nWindows', bytes: 40_000_000, done: null, ready: false, trouble: null };

test('a new version is offered at the start, fetched and installed with one click', async () => {
  const user = userEvent.setup();
  const engine = demoEngine(await loadDemo(), { ...DEMO_APP, newer: NEWER });
  const install = vi.spyOn(engine, 'installUpdate');
  render(<NextApp engine={engine} />);
  const card = await screen.findByRole('complementary', { name: 'Nová verzia' });
  await user.click(within(card).getByRole('button', { name: 'Čo je nové' }));
  const about = screen.getByRole('dialog', { name: 'Nastavenia' });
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

test('the settings say which models there are, with their versions, and what is left of each plan', async () => {
  const user = userEvent.setup();
  render(<NextApp engine={demoEngine(await loadDemo())} />);
  await user.click(await screen.findByRole('button', { name: 'Nastavenia' }));
  const box = screen.getByRole('dialog', { name: 'Nastavenia' });
  const claude = within(box).getByRole('article', { name: 'Claude' });
  await waitFor(() => expect(within(claude).getByText('Claude Code, prihlásený')).toBeInTheDocument());
  expect(within(claude).getByRole('meter', { name: 'Zostatok, 5 hodín' })).toHaveAttribute('value', '12');
  expect(within(claude).getByText(/zostáva 59 %/)).toBeInTheDocument();
  expect(within(within(box).getByRole('article', { name: 'GPT' })).getAllByRole('meter')).toHaveLength(2);
  await user.click(within(within(box).getByRole('radiogroup', { name: 'Réžia' })).getByRole('radio', { name: 'Claude' }));
  const model = within(box).getByRole('combobox', { name: 'Réžia: model' });
  expect(within(model).getByRole('option', { name: 'Bežný (Claude Opus 2)' })).toBeInTheDocument();
  expect(within(within(model).getByRole('group', { name: 'Staršie verzie' })).getAllByRole('option')).toHaveLength(1);
  // Whoever composes can be a model of its own.
  const composer = within(box).getByRole('combobox', { name: 'Hudba: model' });
  expect(within(composer).getByRole('option', { name: 'Bežný (GPT Demo 2)' })).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Zavrieť' }));
  // The director is called by the model that really works.
  await user.click(screen.getByRole('button', { name: 'Pokračovať' }));
  expect(await screen.findByRole('button', { name: /Claude Opus 2/ })).toBeInTheDocument();
});

test('a new film begins with what the person set, and the folder can be changed', async () => {
  const user = userEvent.setup();
  render(<NextApp engine={demoEngine(await loadDemo())} />);
  await user.click(await screen.findByRole('button', { name: 'Nastavenia' }));
  const box = screen.getByRole('dialog', { name: 'Nastavenia' });
  await user.click(within(box).getByRole('button', { name: 'Filmy' }));
  await user.click(await within(box).findByRole('button', { name: 'Zmeniť priečinok' }));
  expect(await within(box).findByText('demo')).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Vrátiť pôvodný' }));
  await waitFor(() => expect(within(box).queryByRole('button', { name: 'Vrátiť pôvodný' })).not.toBeInTheDocument());
  await user.click(within(within(box).getByRole('radiogroup', { name: 'Dĺžka' })).getByRole('radio', { name: '60 s' }));
  await user.type(within(box).getByRole('textbox', { name: 'Podpis na konci' }), 'Letec');
  await user.click(within(box).getByRole('button', { name: 'Zavrieť' }));
  await user.click(screen.getByRole('button', { name: 'Pokračovať' }));
  expect(await screen.findByRole('radio', { name: '60 s' })).toBeChecked();
  await user.click(screen.getByRole('button', { name: 'Viac možností' }));
  expect(screen.getByRole('textbox', { name: 'Podpis' })).toHaveValue('Letec');
});

test('a film opens the way it was left, also when the app was closed', async () => {
  const loaded = await loadDemo();
  const user = userEvent.setup();
  const first = render(<NextApp engine={demoEngine(loaded)} />);
  await user.click(await screen.findByRole('button', { name: 'Pokračovať' }));
  await user.click(await screen.findByRole('radio', { name: 'Energia' }));
  await user.click(screen.getByRole('radio', { name: 'Štúdio' }));
  await user.keyboard('{End}');
  const time = () => document.querySelector('.time')?.textContent;
  const left = time();
  expect(left).not.toMatch(/^0:00/);
  first.unmount();
  const engine = demoEngine(loaded);
  engine.waiting = () => Promise.resolve(['D:/videa/nestihnuté.mp4']);
  const bring = vi.spyOn(engine, 'bring');
  render(<NextApp engine={engine} />);
  await user.click(await screen.findByRole('button', { name: 'Pokračovať' }));
  expect(await screen.findByRole('radio', { name: 'Štúdio' })).toBeChecked();
  expect(time()).toBe(left);
  // Videos that were not ready then come now.
  expect(bring).toHaveBeenCalledWith(['D:/videa/nestihnuté.mp4']);
  await user.click(screen.getByRole('radio', { name: 'Rýchly strih' }));
  expect(await screen.findByRole('radio', { name: 'Energia' })).toBeChecked();
});

test('closing the window saves first and asks only when work would be lost', async () => {
  const user = userEvent.setup();
  const engine = demoEngine(await loadDemo());
  const heard = new Set<(news: News) => void>();
  const { listen } = engine;
  engine.listen = (hear) => {
    heard.add(hear);
    const stop = listen(hear);
    return () => {
      heard.delete(hear);
      stop();
    };
  };
  const press = (work: boolean) => act(() => [...heard].forEach((hear) => hear({ what: 'closing', work })));
  const close = vi.spyOn(engine, 'close');
  const arrange = vi.spyOn(engine, 'arrange');
  render(<NextApp engine={engine} />);
  await screen.findByRole('button', { name: 'Pokračovať' });
  press(false);
  expect(close).toHaveBeenLastCalledWith(true);
  close.mockClear();
  await user.click(screen.getByRole('button', { name: 'Pokračovať' }));
  clips()[1]!.focus();
  await user.keyboard('{Enter}{Delete}');
  press(false);
  await waitFor(() => expect(close).toHaveBeenLastCalledWith(true));
  expect(arrange.mock.invocationCallOrder[0]).toBeLessThan(close.mock.invocationCallOrder[0]!);
  close.mockClear();
  press(true);
  const question = await screen.findByRole('dialog', { name: 'Zavrieť, aj keď sa ešte pracuje?' });
  expect(close).not.toHaveBeenCalled();
  await user.click(within(question).getByRole('button', { name: 'Nechať dokončiť' }));
  expect(close).toHaveBeenLastCalledWith(false);
  expect(question).not.toBeInTheDocument();
});

test('the app learns a style from finished films and says what it knows', async () => {
  const user = userEvent.setup();
  render(<NextApp engine={demoEngine(await loadDemo())} />);
  await user.click(await screen.findByRole('button', { name: 'Pokračovať' }));
  await user.click(await screen.findByRole('button', { name: 'Môj štýl…' }));
  const box = screen.getByRole('dialog', { name: 'Nastavenia' });
  expect(await within(box).findByText('Zatiaľ nič.')).toBeInTheDocument();
  await user.click(within(box).getByRole('button', { name: 'Pridať filmy' }));
  expect(await within(box).findByText('Väčšina záberov trvá 8 s až 20 s.')).toBeInTheDocument();
  expect(within(box).getByText('2:10, 9 záberov')).toBeInTheDocument();
  const glitch = within(box).getByRole('checkbox', { name: 'Prechod „Glitch“ zvykneš dať preč (4-krát).' });
  await user.click(glitch);
  await waitFor(() => expect(glitch).not.toBeChecked());
  // The same film teaches nothing new.
  await user.click(within(box).getByRole('button', { name: 'Pridať filmy' }));
  expect(await within(box).findByText('Tento film už appka pozná.')).toBeInTheDocument();
  await user.type(within(box).getByRole('textbox', { name: 'Vlastnými slovami' }), 'viac hôr');
  await user.click(within(box).getByRole('button', { name: 'Zavrieť' }));
  const style = await screen.findByRole('radio', { name: 'Môj štýl' });
  await user.click(style);
  expect(style).toBeChecked();
  expect(screen.queryByRole('button', { name: 'Môj štýl…' })).not.toBeInTheDocument();
  // Everything can be forgotten.
  await user.click(screen.getByRole('button', { name: 'Nastavenia' }));
  await user.click(screen.getByRole('button', { name: 'Môj štýl' }));
  expect(await screen.findByRole('textbox', { name: 'Vlastnými slovami' })).toHaveValue('viac hôr');
  // Words count also when the window closes in the middle of writing.
  await user.type(screen.getByRole('textbox', { name: 'Vlastnými slovami' }), ' a jazier{Escape}');
  await user.click(await screen.findByRole('button', { name: 'Nastavenia' }));
  await user.click(within(screen.getByRole('dialog', { name: 'Nastavenia' })).getByRole('button', { name: 'Môj štýl' }));
  expect(await screen.findByRole('textbox', { name: 'Vlastnými slovami' })).toHaveValue('viac hôr a jazier');
  await user.click(screen.getByRole('button', { name: 'Zabudnúť všetko' }));
  await user.click(screen.getByRole('button', { name: 'Zabudnúť' }));
  expect(await screen.findByText('Zatiaľ nič.')).toBeInTheDocument();
});
