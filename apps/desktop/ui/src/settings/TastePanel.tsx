import { useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import type { TasteCard, TasteWish } from '../bindings.ts';
import { codeOf } from '../film/engine.ts';
import type { Engine } from '../film/engine.ts';
import { shotsText, troubleText } from '../i18n/sk.ts';
import { clockText } from '../player/clock.ts';
import { Button, IconButton } from '../ui/parts.tsx';
import type { Say } from './say.ts';
import { findingText } from './taste.ts';

const MS = { num: 1000, den: 1 };
const NOTHING: TasteWish = { on: null, pictures: null, words: null, finding: null };

/** The person's own style: films it is learnt from, and what was learnt. */
export function TastePanel({ engine, say, onTaught }: { engine: Engine; say: Say; onTaught: () => void }) {
  const [now, show] = useState<TasteCard | null>(null);
  const [words, setWords] = useState('');
  const [watching, setWatching] = useState<{ at: number; of: number } | null>(null);
  const [sure, setSure] = useState(false);
  const open = useRef(true);
  /** What is written and not kept yet. */
  const unsaved = useRef<string | null>(null);
  useEffect(() => {
    open.current = true;
    engine.taste().then(
      (card) => {
        show(card);
        setWords(card.words);
      },
      () => undefined,
    );
    return () => {
      open.current = false;
      // The window may close while the person still writes.
      if (unsaved.current !== null) engine.setTaste({ ...NOTHING, words: unsaved.current }).catch(() => undefined);
    };
  }, [engine]);

  const setNow = (card: TasteCard) => {
    show(card);
    onTaught();
  };
  const refused = (error: unknown) => say({ text: troubleText(codeOf(error)), tone: 'warn' });
  const set = (values: Partial<TasteWish>) => void engine.setTaste({ ...NOTHING, ...values }).then(setNow, refused);

  const learn = async () => {
    const films = await engine.pickVideos();
    if (films.length === 0) return;
    say({ text: '' });
    const troubles = new Set<string>();
    let learnt = 0;
    // A film on its own already fills the graphics card.
    for (const [i, film] of films.entries()) {
      if (!open.current) return;
      setWatching({ at: i + 1, of: films.length });
      try {
        setNow(await engine.learnFrom(film));
        learnt += 1;
      } catch (error) {
        troubles.add(troubleText(codeOf(error)));
      }
    }
    if (!open.current) return;
    setWatching(null);
    if (troubles.size > 0) say({ text: [...troubles].join(' '), tone: 'warn' });
    else if (learnt > 0) say({ text: 'Hotovo. V Rýchlom strihu nájdeš štýl „Môj štýl“ a AI už vie, čo máš rád.' });
  };

  if (!now) return null;
  const empty = now.films.length === 0 && now.findings.length === 0;
  return (
    <>
      <section aria-label="Filmy za vzor">
        <h3>Filmy za vzor</h3>
        <p className="hint">
          Vyber hotové filmy, s ktorými máš radosť. Appka sa v nich pozrie, aké dlhé sú zábery, ako sa spájajú a ako letí kamera. Súbory len číta.
        </p>
        {now.films.length > 0 && (
          <ul className="taste-films">
            {now.films.map((film) => (
              <li key={film.id}>
                <img src={engine.url(film.picture)} alt="" loading="lazy" />
                <span title={film.name}>{film.name}</span>
                <small>
                  {clockText(film.ms, MS)}, {shotsText(film.shots)}
                </small>
                <IconButton name={`Zabudnúť film ${film.name}`} onClick={() => void engine.forgetTaste(film.id).then(setNow, refused)}>
                  <X />
                </IconButton>
              </li>
            ))}
          </ul>
        )}
        <div className="panel-buttons">
          <Button tone={now.films.length === 0 ? 'main' : 'plain'} disabled={watching !== null} onClick={() => void learn().catch(refused)}>
            Pridať filmy
          </Button>
          {watching && (
            <span role="status" className="hint">
              Pozerá film {watching.at} z {watching.of}, dlhší trvá aj minútu…
            </span>
          )}
        </div>
      </section>

      <section aria-label="Čo appka vie">
        <h3>Čo o tebe appka vie</h3>
        <p className="hint">
          Učí sa aj z toho, čo zmeníš vo filmoch, ktoré ti vytvorila, a čo v nich pri exporte necháš. Čo nesedí, vypni.
        </p>
        {now.findings.length === 0 ? (
          <p className="taste-empty">Zatiaľ nič.</p>
        ) : (
          <div className="taste-found">
            {now.findings.map((found) => (
              <label key={found.id} className="switch">
                <input type="checkbox" checked={found.on} onChange={(e) => set({ finding: [found.id, e.target.checked] })} />
                <span>{findingText(found)}</span>
              </label>
            ))}
          </div>
        )}
      </section>

      <section aria-label="Vlastnými slovami">
        <h3>
          <label htmlFor="taste-words">Vlastnými slovami</label>
        </h3>
        <p className="hint">Prečíta si to AI pred každým filmom.</p>
        <textarea
          id="taste-words"
          rows={3}
          maxLength={600}
          placeholder="napríklad: pokojné filmy s horami, málo nápisov, nič sa nesmie triasť"
          value={words}
          onChange={(e) => {
            setWords(e.target.value);
            unsaved.current = e.target.value;
          }}
          onBlur={() => {
            unsaved.current = null;
            if (words !== now.words) set({ words });
          }}
        />
      </section>

      <label className="switch">
        <input type="checkbox" checked={now.on} onChange={(e) => set({ on: e.target.checked })} />
        <span>
          Používať môj štýl
          <small>Bez toho appka robí filmy, akoby ťa nepoznala, a nič nové sa neučí.</small>
        </span>
      </label>
      <label className="switch taste-near">
        <input type="checkbox" checked={now.pictures} disabled={!now.on} onChange={(e) => set({ pictures: e.target.checked })} />
        <span>
          Ukázať AI aj malé obrázky z prvého filmu
          <small>Jeden prehľad, z každého záberu jeden malý obrázok. Názvy filmov ani videá sa neposielajú.</small>
        </span>
      </label>
      {!empty && (
        <p className="panel-buttons">
          {sure ? (
            <>
              <span>Naozaj zabudnúť všetko?</span>
              <Button
                onClick={() =>
                  void engine.forgetTaste(null).then((card) => {
                    setNow(card);
                    setWords(card.words);
                    unsaved.current = null;
                    setSure(false);
                    say({ text: 'Zabudnuté. Tvoje filmy ostali, kde boli.' });
                  }, refused)
                }
              >
                Zabudnúť
              </Button>
              <Button tone="quiet" onClick={() => setSure(false)}>
                Nechať
              </Button>
            </>
          ) : (
            <Button tone="quiet" onClick={() => setSure(true)}>
              Zabudnúť všetko
            </Button>
          )}
        </p>
      )}
    </>
  );
}
