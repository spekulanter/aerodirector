import { Minus, Play, Plus, Trash2 } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { remove } from '../film/edit.ts';
import { addSpot, changeGraphic, dropSpot, growsPlaces, hasReach, hasText, holdPlace, isHeld, LEAST_REACH, marksPlace, SHORTEST_GRAPHIC, stretchGraphic } from '../film/graphics.ts';
import { filmFrames } from '../film/model.ts';
import type { Graphic } from '../film/model.ts';
import { filmedTexts, LEAST_SIZE, MOST_SIZE } from '../film/titles.ts';
import { graphicNames } from '../i18n/sk.ts';
import { secondsText, useFrame } from '../player/clock.ts';
import { SPOTS } from '../player/draw.ts';
import { spansOf } from '../player/graphics.ts';
import { Button, Field, Slider } from '../ui/parts.tsx';
import { Colors, Faces, OtherFont } from './Faces.tsx';

/** The second line that says more. */
const secondHint: Partial<Record<Graphic['kind'], string>> = { viewfinder: 'Text vpravo dole' };

export function GraphicPanel({ graphic }: { graphic: Graphic }) {
  const { film, video, videos, apply, clock, keepGraphic, setAim, aim } = useFilm();
  const frame = useFrame(clock);
  const spans = spansOf({ ...film, graphics: [graphic] }, video);
  const span = spans.find((s) => frame >= s.first && frame < s.first + s.count) ?? spans[0];
  const set = (values: Parameters<typeof changeGraphic>[2]) =>
    apply('Grafika', (f) => changeGraphic(f, graphic.id, values), { join: true });
  const { kind } = graphic;
  const days = filmedTexts(film, videos, span?.first ?? 0);
  const marks = marksPlace(kind);
  const inside = span ? Math.min(span.first + span.count - 1, Math.max(span.first, frame)) : frame;
  const keep = (label: string, made: Graphic) => {
    clock.pause();
    clock.seek(inside);
    void keepGraphic(label, made);
  };
  return (
    <>
      <header className="inspector-head">
        <h2>{graphicNames[kind].name}</h2>
        <p>{graphicNames[kind].about}</p>
      </header>
      <div className="inspector-body">
        {!span && <p className="hint warn">Teraz ju vo filme nevidno. Jej časť videa nie je na osi.</p>}
        {hasText(kind) && (
          <>
            <label className="field">
              <span>Text</span>
              <input type="text" maxLength={80} value={graphic.text} onChange={(e) => set({ text: e.target.value })} />
            </label>
            {kind !== 'frame' && (
              <label className="field">
                <span>{secondHint[kind] ?? 'Druhý riadok'}</span>
                <input type="text" maxLength={80} value={graphic.subtitle} onChange={(e) => set({ subtitle: e.target.value })} />
              </label>
            )}
            {days.length > 0 && kind !== 'frame' && (
              <div className="days" role="group" aria-label="Dátum natočenia do druhého riadka">
                <span>Dátum natočenia</span>
                {days.map((day) => (
                  <button key={day} type="button" aria-pressed={graphic.subtitle === day} onClick={() => set({ subtitle: day })}>
                    {day}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
        {marks && span && (
          <Field label="Miesto v obraze">
            <div className="spot-tools">
              <Button tone="quiet" onClick={() => { clock.pause(); clock.seek(inside); setAim(aim === graphic.id ? null : graphic.id); }}>
                {aim === graphic.id ? 'Zrušiť výber miesta' : 'Vybrať miesto kliknutím'}
              </Button>
              {growsPlaces(kind) && (
                <>
                  <Button tone="quiet" icon={<Plus />} disabled={graphic.spots.length >= SPOTS[kind][1]} onClick={() => keep('Pridať bod', addSpot(film, video, graphic, inside))}>
                    Pridať bod
                  </Button>
                  <Button tone="quiet" icon={<Minus />} disabled={graphic.spots.length <= SPOTS[kind][0]} onClick={() => keep('Ubrať bod', dropSpot(film, video, graphic, inside))}>
                    Ubrať bod
                  </Button>
                </>
              )}
            </div>
            <label className="field check">
              <input
                type="checkbox"
                checked={isHeld(graphic)}
                onChange={(e) => keep(e.target.checked ? 'Držať miesto' : 'Pustiť miesto', holdPlace(film, video, span, inside, e.target.checked))}
              />
              Držať sa miesta, keď sa dron hýbe
            </label>
          </Field>
        )}
        {hasReach(kind) && (
          <Slider label="Veľkosť okolo miesta" min={LEAST_REACH} max={3000} step={50} neutral={600} value={graphic.reach} text={(v) => `${Math.round(v / 50)} %`} onChange={(reach) => set({ reach })} />
        )}
        <Slider label={hasText(kind) ? 'Veľkosť textu a čiar' : 'Hrúbka'} min={LEAST_SIZE} max={MOST_SIZE} step={5} unit=" %" neutral={100} value={graphic.size} onChange={(size) => set({ size })} />
        {kind !== 'confetti' && kind !== 'spotlight' && (
          <Field label="Farba">
            <Colors value={graphic.color} onChange={(color) => set({ color })} />
          </Field>
        )}
        {hasText(kind) && (
          <>
            <Field label="Štýl písma">
              <Faces value={graphic} onChoose={({ style, font }) => set({ style, font })} />
            </Field>
            <OtherFont key={graphic.id} font={graphic.font} onChoose={(font) => set({ font })} />
          </>
        )}
        {span && (
          <Slider
            label="Trvanie"
            min={SHORTEST_GRAPHIC}
            max={Math.max(SHORTEST_GRAPHIC + 1, Math.min(filmFrames(film) - span.first, Math.max(360, span.count)))}
            neutral={120}
            value={span.count}
            text={(v) => secondsText(v, film.rate)}
            onChange={(v) => void keepGraphic('Trvanie grafiky', stretchGraphic(film, video, span, 'end', span.first + v))}
          />
        )}
      </div>
      <footer className="inspector-foot">
        {span && (
          <Button tone="quiet" icon={<Play />} onClick={() => { clock.pause(); clock.seek(Math.max(0, span.first - 10)); clock.play(); }}>
            Prehrať
          </Button>
        )}
        <Button tone="quiet" icon={<Trash2 />} onClick={() => apply('Odstrániť grafiku', (f) => remove(f, [graphic.id]))}>
          Odstrániť
        </Button>
      </footer>
    </>
  );
}
