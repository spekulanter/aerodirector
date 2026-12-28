import { useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { Button, Segment } from '../ui/parts.tsx';
import { t } from '../i18n/sk.ts';
import { FilmStrip } from './FilmStrip.tsx';
import { Styles } from './Styles.tsx';

export interface Wish {
  template: string | null;
  seconds: number;
  title: string;
  /** A track of the library, or `auto`, `compose`, `none`. */
  music: string;
}

const LENGTHS = ['15', '30', '60', '90', '180'] as const;

/** Everything below the picture in the quick mode: the film, its style and the
 * one button. */
export function MakePanel({
  wish,
  onWish,
  onMake,
  busy,
}: {
  wish: Wish;
  onWish: (wish: Wish) => void;
  onMake: () => void;
  busy: boolean;
}) {
  const { film, tracks } = useFilm();
  const [own, setOwn] = useState(false);
  const length = String(wish.seconds) as (typeof LENGTHS)[number];
  return (
      <section className="make" aria-label="Rýchly strih">
        <FilmStrip />
        <Styles value={wish.template} onChange={(template) => onWish({ ...wish, template })} />
        <div className="make-bar">
          <div className="field row">
            <span>{t.length}</span>
            <Segment
              label={t.length}
              value={own || !LENGTHS.includes(length) ? 'own' : length}
              onChange={(value) => {
                setOwn(value === 'own');
                if (value !== 'own') onWish({ ...wish, seconds: Number(value) });
              }}
              options={[
                ...LENGTHS.map((l) => ({ value: l as string, text: Number(l) < 100 ? `${l} s` : `${Number(l) / 60} min` })),
                { value: 'own', text: 'Iná' },
              ]}
            />
            {(own || !LENGTHS.includes(length)) && (
              <input
                type="number"
                min={5}
                max={600}
                value={wish.seconds}
                aria-label="Dĺžka v sekundách"
                onChange={(e) => onWish({ ...wish, seconds: Number(e.target.value) })}
              />
            )}
          </div>
          <label className="field row">
            <span>{t.music}</span>
            <select value={wish.music} onChange={(e) => onWish({ ...wish, music: e.target.value })}>
              <option value="auto">{t.autoMusic}</option>
              <option value="compose">{t.composeMusic}</option>
              <option value="none">{t.noMusic}</option>
              {tracks.map((track) => (
                <option key={track.file} value={track.file}>
                  {track.file.replace(/\.\w+$/, '')}
                </option>
              ))}
            </select>
          </label>
          <label className="field row grow">
            <span>{t.title}</span>
            <input
              type="text"
              maxLength={60}
              placeholder={t.titleHint}
              value={wish.title}
              onChange={(e) => onWish({ ...wish, title: e.target.value })}
            />
          </label>
          <Button tone={wish.template === null ? 'ai' : 'main'} icon={<Sparkles />} onClick={onMake} disabled={busy}>
            {busy ? 'Skladá film…' : film.clips.length > 0 ? t.remakeFilm : t.makeFilm}
          </Button>
        </div>
      </section>
  );
}
