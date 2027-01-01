import { useState } from 'react';
import type { ReactNode } from 'react';
import { AudioLines, Clapperboard, Film as FilmIcon, MapPin, Music, Palette, Sparkles, Type, X } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { DirectorState } from '../ai/Director.tsx';
import type { MusicOrder } from '../ai/MusicForm.tsx';
import { addTitle } from '../film/edit.ts';
import type { Film, LibraryPart, OwnTitle, TitleStyle } from '../film/model.ts';
import { clipAt, filmFrames, musicSpan, toFrames } from '../film/model.ts';
import { decorated, DECORS, filmedTexts, inThisFilm, THEMES } from '../film/titles.ts';
import type { Decor } from '../film/titles.ts';
import type { Thing } from '../film/trial.ts';
import { Animations } from './Animations.tsx';
import { Decors } from './Decors.tsx';
import { Faces } from './Faces.tsx';
import { EffectsTab } from './Effects.tsx';
import { GraphicsTab } from './Graphics.tsx';
import { IntrosTab } from './Intros.tsx';
import { MusicTab } from './Music.tsx';
import { SoundsTab } from './Sounds.tsx';
import { StylesTab } from './StylesTab.tsx';
import { ShotList } from '../quick/ShotList.tsx';
import type { Making } from '../quick/Wishes.tsx';
import { t, titleAnimations, titleStyles } from '../i18n/sk.ts';
import { useThing } from '../ui/drag.tsx';
import { IconButton } from '../ui/parts.tsx';

function TitleTab() {
  const { apply, clock, select, film, video, videos, shot, ownTitles, keepTitle } = useFilm();
  const handle = useThing();
  const days = filmedTexts(film, videos);
  const picture = shot(clipAt(film, clock.frame)?.clip.shot ?? film.clips[0]?.shot ?? null)?.pictures[1];
  const none = film.clips.length === 0;
  /** A new title in the film that begins about there. */
  type Make = (f: Film, at: number) => { film: Film; id: string } | null;
  const thingOf = (key: string, name: string, make: Make): Thing => {
    const placeIn = (made: ReturnType<Make>) => made?.film.titles.find((title) => title.id === made.id);
    return {
      key: `title:${key}`,
      name,
      lands: 'time',
      look: () => {
        // On the footage: an opening has no words.
        const made = make(film, Math.max(clock.frame, musicSpan(film, video).from));
        const title = placeIn(made);
        return made && title ? { film: made.film, from: title.at, to: title.at + title.frames } : null;
      },
      put: ({ frame }) => {
        let at = frame;
        apply('Pridať nápis', (f) => {
          const made = make(f, frame);
          const title = placeIn(made);
          if (!made || !title) return null;
          select(made.id);
          // By its middle all of it has arrived.
          at = title.at + Math.floor(title.frames / 2);
          return made.film;
        });
        clock.seek(at);
      },
    };
  };
  const simple = (style: TitleStyle) => thingOf(`style:${style}`, titleStyles[style], (f, at) => addTitle(f, at, style));
  const decorate = (decor: Decor) =>
    // Closing titles go to the end by themselves.
    thingOf(`decor:${decor.id}`, decor.name, (f, at) => addTitle(f, decor.id === 'credits' ? filmFrames(f) : at, decor.style, 'own', decorated(decor, f, videos)));
  const own = (title: OwnTitle) =>
    thingOf(`own:${title.text}`, title.text, (f, at) => {
      const { ms, ...rest } = inThisFilm(title, f, videos);
      return addTitle(f, at, rest.style, rest.animation, { ...rest, frames: toFrames(ms / 1000, f.rate) });
    });
  return (
    <div className="library-body">
      <p className="hint">Klikni a titulok sa ukáže vo filme. Potiahni ho na časovú os a vpravo mu zmeníš text, v obraze ho myšou posunieš.</p>
      {ownTitles.length > 0 && (
        <>
          <h3>Moje titulky</h3>
          <div className="title-cards own">
            {ownTitles.map((title) => (
              <div key={title.text}>
                <button type="button" className={`face ${title.style}`} disabled={none} {...handle(own(title))}>
                  <b style={title.font ? { fontFamily: `"${title.font}"` } : undefined}>{title.text}</b>
                  <span>{DECORS.find((d) => d.id === title.decor)?.name ?? titleStyles[title.style]}</span>
                </button>
                <IconButton name={`Odstrániť ${title.text} z mojich titulkov`} onClick={() => void keepTitle(title.text)}>
                  <X />
                </IconButton>
              </div>
            ))}
          </div>
        </>
      )}
      <h3>Titulky s ozdobami</h3>
      <Decors picture={picture} disabled={none} thing={decorate} />
      <h3>Jednoduché nápisy</h3>
      <div className="title-cards">
        {(Object.keys(titleStyles) as TitleStyle[]).map((style) => (
          <button key={style} type="button" className={`face ${style}`} disabled={none} {...handle(simple(style))}>
            <b>Leto pri vode</b>
            <span>{titleStyles[style]}</span>
          </button>
        ))}
      </div>
      <h3>Tematické písma</h3>
      <Faces
        only={THEMES.filter((theme) => theme.font)}
        disabled={none}
        thing={({ id, name, style, font }) => thingOf(`font:${id}`, name, (f, at) => addTitle(f, at, style, 'own', { font }))}
      />
      {days.length > 0 && (
        <div className="days">
          <span>Dátum natočenia</span>
          {days.map((day) => (
            <button key={day} type="button" disabled={none} {...handle(thingOf(`day:${day}`, day, (f, at) => addTitle(f, at, 'caption', 'typing', { text: day })))}>
              {day}
            </button>
          ))}
        </div>
      )}
      <h3>Nápis s animáciou</h3>
      <Animations
        style="cinematic"
        disabled={none}
        thing={(animation) => thingOf(`way:${animation}`, titleAnimations[animation], (f, at) => addTitle(f, at, 'cinematic', animation))}
      />
    </div>
  );
}

const PARTS: { value: LibraryPart; text: string; icon: ReactNode }[] = [
  { value: 'shots', text: t.shots, icon: <FilmIcon /> },
  { value: 'styles', text: 'Štýly', icon: <Palette /> },
  { value: 'music', text: t.music, icon: <Music /> },
  { value: 'sounds', text: t.sounds, icon: <AudioLines /> },
  { value: 'titles', text: t.titles, icon: <Type /> },
  { value: 'graphics', text: 'Grafika', icon: <MapPin /> },
  { value: 'effects', text: 'Efekty', icon: <Sparkles /> },
  { value: 'intros', text: 'Intro', icon: <Clapperboard /> },
];

export function Library({
  director,
  making,
  onBring,
  onMusic,
}: {
  director: DirectorState;
  /** A whole film made for somebody, as in the quick cut. */
  making: Making;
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
      <div className="library-part">
        {tab === 'shots' && <ShotList onBring={onBring} />}
        {tab === 'styles' && <StylesTab {...making} />}
        {tab === 'music' && <MusicTab director={director} onMusic={onMusic} />}
        {(tab === 'sounds' || tab === 'accents') && <SoundsTab director={director} part={tab} />}
        {tab === 'titles' && <TitleTab />}
        {tab === 'graphics' && <GraphicsTab />}
        {tab === 'effects' && <EffectsTab />}
        {tab === 'intros' && <IntrosTab />}
      </div>
    </aside>
  );
}

