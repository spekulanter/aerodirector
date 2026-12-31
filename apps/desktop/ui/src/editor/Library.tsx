import { useState } from 'react';
import type { ReactNode } from 'react';
import { AudioLines, Clapperboard, Film as FilmIcon, MapPin, Music, Sparkles, Type } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { DirectorState } from '../ai/Director.tsx';
import type { MusicOrder } from '../ai/MusicWindow.tsx';
import { addTitle, changeTitle } from '../film/edit.ts';
import type { LibraryPart, Title, TitleAnimation, TitleStyle } from '../film/model.ts';
import { clipAt, filmFrames } from '../film/model.ts';
import { decorated, filmedTexts, THEMES } from '../film/titles.ts';
import type { Decor } from '../film/titles.ts';
import { Animations } from './Animations.tsx';
import { Decors } from './Decors.tsx';
import { Faces } from './Faces.tsx';
import { EffectsTab } from './Effects.tsx';
import { GraphicsTab } from './Graphics.tsx';
import { IntrosTab } from './Intros.tsx';
import { MusicTab } from './Music.tsx';
import { SoundsTab } from './Sounds.tsx';
import { ShotList } from '../quick/ShotList.tsx';
import { t, titleStyles } from '../i18n/sk.ts';

function TitleTab() {
  const { apply, clock, select, selected, film, videos, shot } = useFilm();
  // Titles with decorations come in a way of their own.
  const plain = film.titles.find((title) => title.id === selected && title.decor === 'none');
  const days = filmedTexts(film, videos);
  const add = (style: TitleStyle, animation: TitleAnimation = 'own', more: Partial<Title> = {}, at = clock.frame) =>
    apply('Pridať nápis', (f) => {
      const made = addTitle(f, at, style, animation, more);
      if (made) select(made.id);
      return made?.film ?? null;
    });
  const picture = shot(clipAt(film, clock.frame)?.clip.shot ?? film.clips[0]?.shot ?? null)?.pictures[1];
  const decorate = (decor: Decor) => {
    const more = decorated(decor, film, videos);
    // Closing titles go to the end by themselves.
    const last = decor.id === 'credits' ? addTitle(film, filmFrames(film), decor.style, 'own', more) : null;
    const at = last?.film.titles.find((title) => title.id === last.id)?.at ?? clock.frame;
    add(decor.style, 'own', more, at);
    clock.seek(at);
    clock.play();
  };
  const animate = (animation: TitleAnimation) => {
    if (plain) apply('Animácia nápisu', (f) => changeTitle(f, plain.id, { animation }));
    else add('cinematic', animation);
    clock.seek(plain?.at ?? clock.frame);
    clock.play();
  };
  return (
    <div className="library-body">
      <p className="hint">Titulok sa vloží tam, kde stojí prehrávač. Text zmeníš vpravo a myšou ho v obraze posunieš, kam chceš.</p>
      <h3>Titulky s ozdobami</h3>
      <Decors picture={picture} disabled={film.clips.length === 0} onChoose={decorate} />
      <h3>Jednoduché nápisy</h3>
      <div className="title-cards">
        {(Object.keys(titleStyles) as TitleStyle[]).map((style) => (
          <button key={style} type="button" className={`face ${style}`} disabled={film.clips.length === 0} onClick={() => add(style)}>
            <b>Leto pri vode</b>
            <span>{titleStyles[style]}</span>
          </button>
        ))}
      </div>
      <h3>Tematické písma</h3>
      <Faces
        value={null}
        only={THEMES.filter((theme) => theme.font)}
        disabled={film.clips.length === 0}
        onChoose={({ style, font }) => add(style, 'own', { font })}
      />
      {days.length > 0 && (
        <div className="days">
          <span>Dátum natočenia</span>
          {days.map((day) => (
            <button key={day} type="button" disabled={film.clips.length === 0} onClick={() => add('caption', 'typing', { text: day })}>
              {day}
            </button>
          ))}
        </div>
      )}
      <h3>{plain ? `Animácia nápisu ${plain.text}` : 'Nápis s animáciou'}</h3>
      <Animations
        style={plain?.style ?? 'cinematic'}
        font={plain?.font}
        value={plain?.animation ?? null}
        disabled={film.clips.length === 0}
        onChoose={animate}
      />
    </div>
  );
}

const PARTS: { value: LibraryPart; text: string; icon: ReactNode }[] = [
  { value: 'shots', text: t.shots, icon: <FilmIcon /> },
  { value: 'music', text: t.music, icon: <Music /> },
  { value: 'sounds', text: t.sounds, icon: <AudioLines /> },
  { value: 'titles', text: t.titles, icon: <Type /> },
  { value: 'graphics', text: 'Grafika', icon: <MapPin /> },
  { value: 'effects', text: 'Efekty', icon: <Sparkles /> },
  { value: 'intros', text: 'Intro', icon: <Clapperboard /> },
];

export function Library({
  director,
  onBring,
  onMusic,
}: {
  director: DirectorState;
  onBring: (paths: string[]) => void;
  onMusic: (order?: MusicOrder) => void;
}) {
  const { tracks, shelfReady, film, library, openLibrary } = useFilm();
  // A film without music and nothing to choose from: that comes first.
  const silent = shelfReady && tracks.length === 0 && film.clips.length > 0;
  const [first] = useState<LibraryPart>(silent ? 'music' : 'shots');
  const tab = library ?? first;
  return (
    <aside className="library" aria-label={t.library} data-help="library">
      <div className="rail" role="radiogroup" aria-label={t.library}>
        {PARTS.map((part) => (
          <button
            key={part.value}
            type="button"
            role="radio"
            aria-checked={part.value === (tab === 'accents' ? 'sounds' : tab)}
            onClick={() => openLibrary(part.value)}
          >
            {part.icon}
            {part.text}
          </button>
        ))}
      </div>
      {tab === 'shots' && <ShotList onBring={onBring} />}
      {tab === 'music' && <MusicTab director={director} onMusic={onMusic} />}
      {(tab === 'sounds' || tab === 'accents') && <SoundsTab director={director} part={tab} />}
      {tab === 'titles' && <TitleTab />}
      {tab === 'graphics' && <GraphicsTab />}
      {tab === 'effects' && <EffectsTab />}
      {tab === 'intros' && <IntrosTab />}
    </aside>
  );
}

