import { useEffect, useState } from 'react';
import { FolderOpen } from 'lucide-react';
import type { FilmFolder } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import type { Engine } from '../film/engine.ts';
import { troubleText } from '../i18n/sk.ts';
import { ACCENTS, EFFECTS, keepUsual, LENGTHS, lengthText, PACES, usual } from '../quick/wish.ts';
import type { Usual } from '../quick/wish.ts';
import { Button, Segment } from '../ui/parts.tsx';
import type { Say } from './say.ts';

function Folder({ engine, say }: { engine: Engine; say: Say }) {
  const [now, setNow] = useState<FilmFolder | null>(null);
  useEffect(() => {
    engine.folder().then(setNow, () => undefined);
  }, [engine]);
  const refused = (error: unknown) => say({ text: troubleText(codeOf(error)), tone: 'warn' });
  const move = (path: string | null) =>
    engine.setFolder(path).then((next) => {
      setNow(next);
      say({ text: 'Nové filmy sa budú ukladať sem. Doterajšie ostali na svojom mieste a v úvode ich vidíš ďalej.' });
    }, refused);
  return (
    <section aria-label="Kam sa ukladajú filmy">
      <h3>Kam sa ukladajú</h3>
      <p className="hint">Každý film má vlastný priečinok, sú v ňom aj hotové videá z exportu. Ukladá sa sám po každej zmene.</p>
      <p className="folder-path" title={now?.path}>
        <FolderOpen />
        <span>{now?.path ?? ' '}</span>
      </p>
      <div className="panel-buttons">
        <Button
          disabled={!now}
          onClick={() => void engine.pickFolder().then((path) => (path === null ? undefined : move(path)), refused)}
        >
          Zmeniť priečinok
        </Button>
        <Button tone="quiet" disabled={!now} onClick={() => now && void engine.reveal(now.path).catch(refused)}>
          Ukázať vo Windows
        </Button>
        {now && !now.usual && (
          <Button tone="quiet" onClick={() => void move(null)}>
            Vrátiť pôvodný
          </Button>
        )}
      </div>
    </section>
  );
}

/** Settings of films: their folder, and what every new one begins with. */
export function FilmsPanel({ engine, say }: { engine: Engine; say: Say }) {
  const [now, setNow] = useState(usual);
  const set = (values: Partial<Usual>) => {
    const next = { ...now, ...values };
    setNow(next);
    keepUsual(next);
  };
  return (
    <>
      <Folder engine={engine} say={say} />
      <section aria-label="Nový film">
        <h3>S čím začne nový film</h3>
        <p className="hint">Len predvolené hodnoty, v každom filme ich môžeš zmeniť.</p>
        <div className="usual">
          <span>Dĺžka</span>
          <Segment
            label="Dĺžka"
            value={String(now.seconds)}
            options={LENGTHS.map((l) => ({ value: l as string, text: lengthText(l) }))}
            onChange={(seconds) => set({ seconds: Number(seconds) })}
          />
          <span>Tempo</span>
          <Segment label="Tempo" value={now.pace} options={PACES} onChange={(pace) => set({ pace })} />
          <span>Efekty</span>
          <Segment label="Efekty" value={now.effects} options={EFFECTS} onChange={(effects) => set({ effects })} />
          <span>Zvuky strihu</span>
          <Segment label="Zvuky strihu" value={now.accents} options={ACCENTS} onChange={(accents) => set({ accents })} />
          <label htmlFor="usual-sign-off">Podpis na konci</label>
          <input
            id="usual-sign-off"
            type="text"
            maxLength={60}
            placeholder="napríklad tvoje meno"
            value={now.signOff}
            onChange={(e) => set({ signOff: e.target.value })}
          />
        </div>
        <label className="switch">
          <input type="checkbox" checked={now.date} onChange={(e) => set({ date: e.target.checked })} />
          <span>Ukázať vo filme dátum natočenia</span>
        </label>
      </section>
    </>
  );
}
