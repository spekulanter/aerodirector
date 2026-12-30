import { useState } from 'react';
import type { FormEvent } from 'react';
import { EyeOff, Trash2 } from 'lucide-react';
import { codeOf } from '../film/engine.ts';
import type { ReadyAbout } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Ready, TitlePlace } from '../film/model.ts';
import { megabytes, SIZE_NAME } from '../film/sizes.ts';
import { titlePlaces, troubleText } from '../i18n/sk.ts';
import { Button, Pick, Segment, Slider } from '../ui/parts.tsx';
import { Window } from '../ui/Window.tsx';

/** What the window is about: one that is there, a video, or the open film. */
export type IntroWork = { what: 'one'; one: Ready } | { what: 'video'; path: string } | { what: 'film' };

const NOWHERE = 'none';
const ROLES: { value: Ready['role']; text: string }[] = [
  { value: 'intro', text: 'Na začiatok' },
  { value: 'outro', text: 'Na koniec' },
];

function first(work: IntroWork, film: string): ReadyAbout {
  if (work.what === 'one') return { name: work.one.name, role: work.one.role, title: work.one.own?.title ?? null };
  if (work.what === 'film') return { name: film, role: 'intro', title: null };
  const name = (work.path.split(/[\\/]/).pop() ?? '').replace(/\.\w+$/, '');
  return { name, role: 'intro', title: null };
}

export function IntroWindow({ work, onClose }: { work: IntroWork; onClose: () => void }) {
  const { engine, film, refreshShelf, say } = useFilm();
  const [about, setAbout] = useState(() => first(work, film.name));
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const set = (values: Partial<ReadyAbout>) => setAbout((now) => ({ ...now, ...values }));
  const own = work.what === 'one' ? work.one.own : null;

  const act = async (done: string, what: () => Promise<void>) => {
    setBusy(true);
    try {
      await what();
      await refreshShelf();
      say({ text: done });
      onClose();
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
      setBusy(false);
    }
  };

  if (work.what === 'one' && !own) {
    const here = work.one.sizes.filter((s) => s.here);
    return (
      <Window title={work.one.name} about="Patrí k appke, preto sa nedá prepísať." onClose={onClose}>
        <p className="hint">
          Chceš ho inak? Vlož ho do prázdneho filmu, skráť ho, zrýchli, pridaj nápis alebo efekt a potom v záložke Intro zvoľ
          Uložiť film ako intro.
        </p>
        {here.length > 0 && (
          <p className="hint">
            V počítači je v {here.map((s) => `${SIZE_NAME[s.quality]} (${megabytes(s.bytes)})`).join(' a ')}. Keď ho zmažeš, filmy, v ktorých
            už je, ostanú celé a hocikedy si ho stiahneš znova.
          </p>
        )}
        <footer className="window-foot">
          <Button icon={<EyeOff />} disabled={busy} onClick={() => void act('Skryté. Vrátiš ho v záložke Intro.', () => engine.deleteReady(work.one.id))}>
            Skryť z ponuky
          </Button>
          {here.map((s) => (
            <Button
              key={s.quality}
              icon={<Trash2 />}
              disabled={busy}
              onClick={() => void act(`${work.one.name} v ${SIZE_NAME[s.quality]} je zmazané z počítača`, () => engine.removeReady(work.one.id, s.quality))}
            >
              Zmazať {SIZE_NAME[s.quality]} z počítača
            </Button>
          ))}
        </footer>
      </Window>
    );
  }

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (work.what === 'one') void act('Uložené', () => engine.changeReady(work.one.id, about));
    else void act(`${about.name} je v ponuke`, () => engine.addReady(work.what === 'video' ? work.path : null, about));
  };
  const last = Math.max(0, (own?.milliseconds ?? 10_000) - 1500) / 1000;
  return (
    <Window
      title={work.what === 'one' ? 'Upraviť intro' : work.what === 'film' ? 'Uložiť film ako intro' : 'Nové intro z videa'}
      about={work.what === 'one' ? undefined : 'Appka si spraví kópiu. Použiješ ho potom v každom filme.'}
      onClose={onClose}
    >
      <form className="intro-form" onSubmit={save}>
        <label className="field">
          <span>Názov</span>
          <input type="text" required maxLength={60} value={about.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <div className="field">
          <span>Kam patrí</span>
          <Segment label="Kam patrí" value={about.role} options={ROLES} onChange={(role) => set({ role })} />
        </div>
        {about.role === 'intro' && (
          <Pick
            label="Názov filmu v intre"
            value={about.title?.place ?? NOWHERE}
            options={[
              { value: NOWHERE, text: 'Nezobrazovať' },
              ...Object.entries(titlePlaces).map(([value, text]) => ({ value, text })),
            ]}
            onChange={(place) =>
              set({ title: place === NOWHERE ? null : { from_ms: about.title?.from_ms ?? 1500, place: place as TitlePlace } })
            }
          />
        )}
        {about.role === 'intro' && about.title && (
          <Slider
            label="Objaví sa po"
            min={0}
            max={Math.max(1, Math.floor(last * 2))}
            neutral={3}
            value={Math.round(about.title.from_ms / 500)}
            text={(halves) => `${(halves / 2).toLocaleString('sk')} s`}
            onChange={(halves) => set({ title: about.title && { ...about.title, from_ms: halves * 500 } })}
          />
        )}
        <footer className="window-foot">
          {work.what === 'one' && (
            <Button
              tone="quiet"
              icon={<Trash2 />}
              disabled={busy}
              onClick={() => (sure ? void act('Zmazané. Filmy, v ktorých je, ostali bez zmeny.', () => engine.deleteReady(work.one.id)) : setSure(true))}
            >
              {sure ? 'Naozaj zmazať' : 'Zmazať'}
            </Button>
          )}
          <Button tone="main" type="submit" disabled={busy || about.name.trim() === ''}>
            {busy ? 'Pripravuje…' : 'Uložiť'}
          </Button>
        </footer>
      </form>
    </Window>
  );
}
