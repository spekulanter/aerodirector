import { useState } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { DirectorState } from '../ai/Director.tsx';
import type { MusicOrder } from '../ai/MusicWindow.tsx';
import { addTitle, changeTitle } from '../film/edit.ts';
import type { TitleAnimation, TitleStyle } from '../film/model.ts';
import { Animations } from './Animations.tsx';
import { EffectsTab } from './Effects.tsx';
import { IntrosTab } from './Intros.tsx';
import { MusicTab } from './Music.tsx';
import { SoundsTab } from './Sounds.tsx';
import { ShotList } from '../quick/ShotList.tsx';
import { Segment } from '../ui/parts.tsx';
import { t, titleStyles } from '../i18n/sk.ts';

function TitleTab() {
  const { apply, clock, select, selected, film } = useFilm();
  const chosen = film.titles.find((title) => title.id === selected);
  const add = (style: TitleStyle, animation: TitleAnimation = 'own') =>
    apply('Pridať nápis', (f) => {
      const made = addTitle(f, clock.frame, style, animation);
      if (made) select(made.id);
      return made?.film ?? null;
    });
  const animate = (animation: TitleAnimation) => {
    if (chosen) apply('Animácia nápisu', (f) => changeTitle(f, chosen.id, { animation }));
    else add('cinematic', animation);
    clock.seek(chosen?.at ?? clock.frame);
    clock.play();
  };
  return (
    <div className="library-body">
      <p className="hint">Názov, miesto, dátum alebo ľubovoľný text. Vloží sa tam, kde stojí prehrávač, a naraz ich môže byť viac.</p>
      <div className="title-cards">
        {(Object.keys(titleStyles) as TitleStyle[]).map((style) => (
          <button key={style} type="button" className={`face ${style}`} disabled={film.clips.length === 0} onClick={() => add(style)}>
            <b>Leto pri vode</b>
            <span>{titleStyles[style]}</span>
          </button>
        ))}
      </div>
      <h3>{chosen ? `Animácia nápisu ${chosen.text}` : 'Nápis s animáciou'}</h3>
      <Animations
        style={chosen?.style ?? 'cinematic'}
        value={chosen?.animation ?? null}
        disabled={film.clips.length === 0}
        onChoose={animate}
      />
    </div>
  );
}

export function Library({
  director,
  onBring,
  onMusic,
}: {
  director: DirectorState;
  onBring: (paths: string[]) => void;
  onMusic: (order?: MusicOrder) => void;
}) {
  const { tracks, shelfReady, film } = useFilm();
  // A film without music and nothing to choose from: that comes first.
  const silent = shelfReady && tracks.length === 0 && film.clips.length > 0;
  const [tab, setTab] = useState<'shots' | 'music' | 'sounds' | 'titles' | 'effects' | 'intros'>(silent ? 'music' : 'shots');
  return (
    <aside className="library" aria-label={t.library}>
      <Segment
        label={t.library}
        value={tab}
        onChange={setTab}
        options={[
          { value: 'shots', text: t.shots },
          { value: 'music', text: t.music },
          { value: 'sounds', text: t.sounds },
          { value: 'titles', text: t.titles },
          { value: 'effects', text: 'Efekty' },
          { value: 'intros', text: 'Intro' },
        ]}
      />
      {tab === 'shots' && <ShotList onBring={onBring} />}
      {tab === 'music' && <MusicTab director={director} onMusic={onMusic} />}
      {tab === 'sounds' && <SoundsTab director={director} />}
      {tab === 'titles' && <TitleTab />}
      {tab === 'effects' && <EffectsTab />}
      {tab === 'intros' && <IntrosTab />}
    </aside>
  );
}

