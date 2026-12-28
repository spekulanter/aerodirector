// The interface without the app: data from the demo folder or painted
// landscapes, a director that follows a script and an export that only counts.

import { useCallback } from 'react';
import type { RunDirector } from '../ai/Director.tsx';
import type { Activity } from '../ai/activity.ts';
import type { RunExport } from '../export/ExportDialog.tsx';
import { planDemo } from '../film/demoPlan.ts';
import { trim } from '../film/edit.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { fromEngine } from '../film/fromEngine.ts';
import type { EngineScreen, Loaded } from '../film/fromEngine.ts';
import { filmFrames } from '../film/model.ts';
import type { Template, Track } from '../film/model.ts';
import type { Wish } from '../quick/MakePanel.tsx';
import { clockText } from '../player/clock.ts';

export async function loadDemo(): Promise<Loaded> {
  try {
    const answer = await fetch('/demo/screen.json');
    if (answer.ok) return fromEngine((await answer.json()) as EngineScreen, 'Jar na dedine', (path) => path);
  } catch {
    // No demo folder; painted landscapes do.
  }
  const { sample } = await import('../film/sample.ts');
  return sample();
}

const wait = (ms: number, stop: AbortSignal) =>
  new Promise<void>((done, fail) => {
    if (stop.aborted) fail(new Error('stopped'));
    const timer = setTimeout(done, ms);
    stop.addEventListener('abort', () => {
      clearTimeout(timer);
      fail(new Error('stopped'));
    });
  });

export function chooseTrack(wish: Wish, tracks: Track[], template: Template): Track | null {
  if (wish.music === 'none') return null;
  const own = tracks.find((t) => t.file === wish.music);
  if (own) return own;
  const middle = (template.tempo[0] + template.tempo[1]) / 2;
  const away = (t: Track) => Math.abs(t.bpm - middle);
  return [...tracks].filter((t) => t.bpm > 0).sort((a, b) => away(a) - away(b))[0] ?? null;
}

export function useDemoDirector(): RunDirector {
  const { apply, shots, videos, tracks, templates, video, film } = useFilm();
  return useCallback<RunDirector>(
    async (request, report, stop) => {
      const step = async (tool: string, ms: number, count: number | null, pictures = 0) => {
        const base: Activity = { tool, done: false, ok: true, pictures: 0, count: null, error: null };
        report(base);
        await wait(ms, stop);
        report({ ...base, done: true, count, pictures });
      };
      const wants = request.toLocaleLowerCase('sk');
      if (/skr[aá]ť/.test(wants)) {
        await step('get_project', 500, null);
        const first = film.clips[0];
        const source = first && video(first.video);
        if (first && source) {
          apply('Kratší začiatok', (f) => trim(f, first.id, 'end', -Math.round(first.frames / 3), source), { by: 'ai' });
        }
        await step('edit_film', 700, 1);
        await step('look_at_film', 900, null, 8);
        await step('check_film', 600, 0);
        return 'Začiatok je o tretinu kratší a prvý strih stále padne na dobu. Titulok ostal čitateľný.';
      }
      const lively = /energi|rýchl|živ/.test(wants);
      const template = templates.find((t) => t.id === (lively ? 'energia' : 'odhalenie')) ?? templates[0]!;
      const found = /(\d+)\s*[- ]?\s*s/.exec(wants);
      const seconds = found ? Number(found[1]) : /pokojn/.test(wants) ? 30 : lively ? 20 : 36;
      await step('guide', 500, null);
      await step('look_at_footage', 1600, shots.length, 30);
      await step('look_at_footage', 1200, 8, 32);
      await step('note_shots', 700, 8);
      const music = chooseTrack({ template: null, seconds, title: '', music: 'auto' }, tracks, template);
      const order = { template, seconds, title: film.titles[0]?.text ?? film.name, music, variant: lively ? 1 : 0 };
      const made = planDemo(film, order, shots, videos);
      apply('Film od režiséra', () => made, { by: 'ai' });
      await step('make_film', 900, made.clips.length);
      await step('look_at_film', 1300, null, 9);
      await step('check_film', 700, 0);
      return `Hotovo. Film má ${clockText(filmFrames(made), made.rate)} a drží sa štýlu ${template.name}. Najsilnejší záber som dal na vrchol hudby. Ak chceš iný začiatok, napíš mi.`;
    },
    [apply, shots, videos, tracks, templates, video, film],
  );
}

export const demoExport: RunExport = async (size, progress, stop) => {
  for (let percent = 0; percent <= 100; percent += 4) {
    progress(percent);
    await wait(90, stop);
  }
  return `Jar na dedine ${size}.mp4`;
};

