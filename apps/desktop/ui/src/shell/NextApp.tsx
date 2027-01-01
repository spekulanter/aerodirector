import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { composer, CrewProvider, useCrew } from '../ai/crew.tsx';
import { Director, useDirector } from '../ai/Director.tsx';
import { MusicWindow } from '../ai/MusicWindow.tsx';
import { anyNumber, PLAIN_WISH } from '../ai/MusicForm.tsx';
import type { MusicOrder } from '../ai/MusicForm.tsx';
import { Library } from '../editor/Library.tsx';
import { Side } from '../editor/Side.tsx';
import type { SideName } from '../editor/Side.tsx';
import { Timeline } from '../editor/Timeline.tsx';
import { ExactWindow } from '../export/ExactWindow.tsx';
import { ExportWindow } from '../export/ExportWindow.tsx';
import { remove } from '../film/edit.ts';
import { codeOf, EngineError } from '../film/engine.ts';
import type { Engine, FilmCard, Screen } from '../film/engine.ts';
import { FilmProvider, OnStage, useFilm } from '../film/FilmProvider.tsx';
import type { Notice } from '../film/FilmProvider.tsx';
import { clipAt } from '../film/model.ts';
import type { Genre } from '../film/model.ts';
import { leastHeard, suited } from '../film/tracks.ts';
import { Explain } from '../help/Explain.tsx';
import { HelpWindow } from '../help/HelpWindow.tsx';
import { helped, keepHelped, placeOf, tourOf } from '../help/places.ts';
import type { Step } from '../help/places.ts';
import { Walk } from '../help/Walk.tsx';
import { useReadyVideo } from '../film/ready.ts';
import { allDays } from '../film/titles.ts';
import { troubleText, videosText, whoNames } from '../i18n/sk.ts';
import { Player } from '../player/Player.tsx';
import { Transport } from '../player/Transport.tsx';
import { TrialBar } from '../player/TrialBar.tsx';
import { ClipTools } from '../quick/ClipTools.tsx';
import { MakePanel } from '../quick/MakePanel.tsx';
import { StyleGallery } from '../quick/Styles.tsx';
import { ANY_GENRE, genreOf, possible } from '../quick/Wishes.tsx';
import type { Making } from '../quick/Wishes.tsx';
import { ShotList } from '../quick/ShotList.tsx';
import { usual } from '../quick/wish.ts';
import type { Wish } from '../quick/wish.ts';
import { SettingsWindow } from '../settings/SettingsWindow.tsx';
import type { Section } from '../settings/SettingsWindow.tsx';
import { DraggedThing } from '../ui/drag.tsx';
import { Button, IconButton } from '../ui/parts.tsx';
import { Window } from '../ui/Window.tsx';
import { useAbout } from './About.tsx';
import type { About } from './About.tsx';
import { Edges } from './Edges.tsx';
import { Home } from './Home.tsx';
import { FLIGHT, lively } from './Lens.tsx';
import { keepLeft, leftAt } from './left.ts';
import type { Left } from './left.ts';
import { TopBar } from './TopBar.tsx';
import type { Mode } from './TopBar.tsx';
import '../theme/theme.css';

function useKeys(onExport: () => void, onHelp: () => void) {
  const { clock: ofFilm, film, undo, redo, marked, mark, apply, select, copy, pasteCopied, duplicate, cut, trial, tryOut } = useFilm();
  // The keys go through what the player shows.
  const clock = trial?.clock ?? ofFilm;
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : document.body;
      if (target.closest('input:not([type="range"]), textarea, select, dialog')) return;
      const key = e.key.toLowerCase();
      const away = () => apply('Odstrániť', (f) => remove(f, marked));
      if (e.ctrlKey || e.metaKey) {
        if (key === 'z' && !e.shiftKey) undo();
        else if (key === 'y' || (key === 'z' && e.shiftKey)) redo();
        else if (key === 'e' && film.clips.length > 0) onExport();
        else if (key === 'a') mark(film.clips.map((c) => c.id));
        else if (key === 'c' && marked.length > 0) copy();
        else if (key === 'x' && marked.length > 0) {
          copy();
          away();
        } else if (key === 'v') pasteCopied();
        else if (key === 'd') duplicate();
        else return;
      } else if (key === 'f1') onHelp();
      else if (key === ' ') clock.toggle();
      else if (key === 'k') clock.pause();
      // What is tried out always plays at its own speed.
      else if (key === 'j' && !trial) clock.hurry(-1);
      else if (key === 'l' && !trial) {
        if (clock.playing) clock.hurry(1);
        else clock.play();
      } else if (key === 'arrowleft') clock.seek(clock.frame - (e.shiftKey ? 15 : 1));
      else if (key === 'arrowright') clock.seek(clock.frame + (e.shiftKey ? 15 : 1));
      else if (key === 'home') clock.seek(0);
      else if (key === 'end') clock.seek(Infinity);
      else if (key === 's') cut();
      else if ((key === 'delete' || key === 'backspace') && marked.length > 0) away();
      else if (key === 'escape' && trial) void tryOut(null);
      else if (key === 'escape') select(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [clock, film, undo, redo, marked, mark, apply, select, copy, pasteCopied, duplicate, cut, trial, tryOut, onExport, onHelp]);
}

/** Videos were moved or a disk is not connected. */
function Missing() {
  const { missing, engine, desk, say } = useFilm();
  if (missing.length === 0) return null;
  const find = async () => {
    const folder = await engine.pickFolder();
    if (!folder) return;
    const found = await engine.findVideos(folder);
    await desk.reload(false);
    say(
      found > 0
        ? { text: `Nájdené: ${videosText(found)}.` }
        : { text: 'V tomto priečinku tie videá nie sú.', tone: 'warn' },
    );
  };
  return (
    <div className="missing" role="alert">
      <span>
        {videosText(missing.length)} nie {missing.length === 1 ? 'je' : 'sú'} na svojom mieste. Strihať sa dá, exportovať nie.
      </span>
      <Button onClick={() => void find().catch(() => say({ text: troubleText('io'), tone: 'warn' }))}>Nájsť v priečinku</Button>
    </div>
  );
}

function Notices() {
  const { notice, say } = useFilm();
  return notice && <NoticeView notice={notice} onClose={() => say(null)} />;
}

function NoticeView({ notice, onClose }: { notice: Notice; onClose: () => void }) {
  return (
    <div className={`notice ${notice.tone ?? ''}`} role="status">
      <span>{notice.text}</span>
      {notice.action && (
        <Button
          tone="quiet"
          onClick={() => {
            notice.action?.run();
            onClose();
          }}
        >
          {notice.action.text}
        </Button>
      )}
      <IconButton name="Zavrieť" onClick={onClose}>
        <X />
      </IconButton>
    </div>
  );
}

type Open = 'export' | 'exact' | 'music' | 'help' | 'explain' | null;

/** Steps somebody is led through; without a title it is the first walk. */
interface Led {
  id: string;
  title: string | null;
  steps: Step[];
}

function Workspace({
  bring,
  again,
  left,
  onHome,
  onSettings,
}: {
  bring: string[];
  /** The film was opened again and still waits for these videos. */
  again: boolean;
  left: Left | undefined;
  onHome: () => void;
  onSettings: (section: Section) => void;
}) {
  const { engine, clock, film, desk, videos, tracks, templates, genres, whenMade, say, selected, select, openPart, openLibrary, trial } = useFilm();
  const videoOf = useReadyVideo();
  const { card } = useCrew();
  const day = allDays(videos);
  const [mode, setMode] = useState<Mode>(left?.mode ?? 'quick');
  const [open, setOpen] = useState<Open>(null);
  const [order, setOrder] = useState<MusicOrder>({});
  const [exporting, setExporting] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  /** The film is made as soon as its new music is there. */
  const [waiting, setWaiting] = useState(false);
  /** Own work in the film that a new film would throw away. */
  const [atStake, setAtStake] = useState(0);
  const variant = useRef(0);
  const [wished, setWish] = useState<Wish>({
    template: film.clips.length > 0 ? 'odhalenie' : null,
    title: film.titles[0]?.text ?? '',
    music: 'auto',
    intro: null,
    outro: null,
    ...usual(),
    ...left?.wish,
  });
  // The next time the film opens the same way.
  const { id } = desk.truth;
  useEffect(() => {
    let last = '';
    const keep = () => {
      const now = { mode, at: clock.frame, wish: wished };
      const text = JSON.stringify(now);
      if (text !== last) keepLeft(id, now);
      last = text;
    };
    keep();
    const every = setInterval(keep, 3000);
    return () => {
      clearInterval(every);
      keep();
    };
  }, [id, mode, wished, clock]);
  const wish = possible(wished, card);
  const director = useDirector();
  const openExport = useCallback(() => setOpen('export'), []);
  const close = () => setOpen(null);
  const orderMusic = (wanted: MusicOrder = {}) => {
    setOrder(wanted);
    setOpen('music');
  };
  const openHelp = useCallback(() => setOpen('help'), []);
  useKeys(openExport, openHelp);

  const [side, setSide] = useState<SideName>('properties');
  const [led, setLed] = useState<Led | null>(null);
  const walk = (through: Mode) => setLed({ id: through, title: null, steps: tourOf(through) });
  // Each screen is shown around once, when it is seen for the first time.
  useEffect(() => {
    if (helped(mode) || led || open) return;
    keepHelped(mode);
    walk(mode);
  }, [mode]);
  /** Opens what a step speaks about. */
  const show = (step: Step) => {
    const place = placeOf(step.place);
    if (place && !place.in.includes(mode)) setMode(place.in[0]!);
    if (step.place === 'director' || step.place === 'side') setSide(step.place === 'side' ? 'properties' : 'director');
    const { library, part, clip } = step.open ?? {};
    if (library) openLibrary(library);
    if (part) openPart(part);
    if (clip === false) select(null);
    if (clip && !film.clips.some((c) => c.id === selected)) select(clipAt(film, clock.frame)?.clip.id ?? null);
  };

  const take = useCallback(
    (paths: string[]) => {
      if (paths.length === 0) return;
      engine.bring(paths).catch((e: unknown) => say({ text: troubleText(codeOf(e)), tone: 'warn' }));
    },
    [engine, say],
  );
  // The videos a new film was started with, once.
  const brought = useRef(false);
  useEffect(() => {
    if (brought.current) return;
    brought.current = true;
    take(bring);
    if (again && bring.length > 0) say({ text: 'Pridávam videá, ktoré sa minule nestihli pripraviť.' });
  }, [bring, again, take, say]);
  useEffect(
    () =>
      engine.listen((news) => {
        if (news.what === 'dropped') take(news.paths);
      }),
    [engine, take],
  );

  const genre = genreOf(wish, genres);
  const direct = () => {
    setSide('director');
    const parts = [`Sprav ${wish.seconds}-sekundový film${wish.title ? ` s názvom ${wish.title}` : ''}. Štýl vyber podľa záberov.`];
    if (wish.pace !== 'style') parts.push(wish.pace === 'calm' ? 'Nech má pokojné tempo a dlhšie zábery.' : 'Nech je svižný, s krátkymi zábermi.');
    if (wish.effects !== 'style') parts.push(wish.effects === 'none' ? 'Len čisté strihy, bez efektov.' : 'Použi viac efektov: prechody, zmeny rýchlosti a pohyb obrazu.');
    if (wish.music === 'none') parts.push('Bez hudby.');
    else if (wish.music === 'compose') parts.push('Hudbu zlož novú.');
    else if (genre) parts.push(`Najprv daj cez make_music zložiť novú hudbu, žáner ${genre.id}, a film nastrihaj na ňu.`);
    else if (wish.music === ANY_GENRE) parts.push('Najprv daj cez make_music zložiť novú hudbu, žáner vyber podľa záberov a iný než naposledy, a film nastrihaj na ňu.');
    else if (wish.music !== 'auto') parts.push(`Použi skladbu ${wish.music}.`);
    if (wish.intro && wish.intro !== 'none') parts.push(`Na začiatok daj intro ${wish.intro}.`);
    if (wish.outro && wish.outro !== 'none') parts.push(`Na koniec daj záver ${wish.outro}.`);
    if (wish.accents === 'none') parts.push('Bez zvukov strihu.');
    if (wish.accents === 'full') parts.push('Použi výrazné zvuky strihu.');
    if (day && wish.date) parts.push(`${wish.title ? 'Pod názov' : 'Na začiatok malým písmom'} daj dátum natočenia „${day}“.`);
    if (wish.title.trim() && wish.decor) parts.push(`Vzhľad titulku (title_decor) nech je ${wish.decor}.`);
    if (wish.signOff.trim()) parts.push(`Na konci nech je podpis „${wish.signOff.trim()}“.`);
    director.ask(parts.join(' '));
  };
  /** New music first: the film is cut to its beats and its high point. */
  const makeWithNewMusic = async (kind: Genre) => {
    const acts = templates.find((t) => t.id === wish.template)?.acts ?? [];
    const share = acts.slice(0, Math.max(0, acts.findIndex((a) => a.peak))).reduce((sum, a) => sum + a.share, 0);
    const who = composer(card) ?? 'gpt';
    const seconds = Math.min(who === 'gpt' ? 180 : 600, Math.max(10, wish.seconds + 3));
    setWaiting(true);
    try {
      const job = await engine.music({
        ...PLAIN_WISH,
        genre: kind.id,
        draw: anyNumber(),
        seconds,
        peak: Math.min(seconds - 1, Math.round((wish.seconds * (share || 60)) / 100)),
        name: `${wish.title || film.name} ${kind.name}`,
      });
      say({ text: `${whoNames[who]} skladá hudbu, trvá to asi dve minúty. Film sa potom zloží sám.` });
      whenMade(job, (file) => setMade(file));
    } catch (error) {
      say({ text: troubleText(codeOf(error)), tone: 'warn' });
      setWaiting(false);
    }
  };
  const make = async (replace_own: boolean, newTrack: string | null = null) => {
    if (wish.template === null) return direct();
    const kind = wish.music === ANY_GENRE ? leastHeard(suited(genres, wish.template), tracks.map((t) => t.file), film.name) : genre;
    if (kind && !newTrack) return makeWithNewMusic(kind);
    const { template } = wish;
    // Nothing starts again from a track that is gone.
    const music = newTrack ?? (tracks.some((t) => t.file === wish.music) || !wish.music.includes('.') ? wish.music : 'auto');
    setMaking(true);
    setAtStake(0);
    const { signOff, date, decor, ...rest } = wish;
    try {
      const intro = rest.intro && (await videoOf(rest.intro));
      const outro = rest.outro && (await videoOf(rest.outro));
      await desk.take(() =>
        engine.make({ ...rest, intro, outro, subtitle: (date && day) || '', title_decor: decor, sign_off: signOff, template, music, variant: variant.current, replace_own }),
      );
      variant.current += 1;
      if (wish.music === 'auto' && tracks.length === 0) {
        const action = { text: 'Pridať hudbu', run: () => setMode('studio') };
        say({ text: 'Film je bez hudby, tvoja knižnica je zatiaľ prázdna.', action });
      }
    } catch (error) {
      if (codeOf(error) === 'own_changes') setAtStake(Number((error as EngineError).message) || 1);
      else say({ text: troubleText(codeOf(error)), tone: 'warn' });
    } finally {
      setMaking(false);
    }
  };
  // Undefined while nobody waits, null when no track came.
  const [made, setMade] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    if (made === undefined) return;
    setMade(undefined);
    setWaiting(false);
    if (!made) return;
    setWish((w) => ({ ...w, music: made }));
    void make(false, made);
    // Once for every new track, with the wish as it is then.
  }, [made]);

  /** All styles over the picture: in an empty film, or when asked for. */
  const [gallery, setGallery] = useState(false);
  const empty = film.clips.length === 0;
  const choosing = mode === 'quick' && !trial && (empty || gallery);
  useEffect(() => {
    if (!gallery) return;
    clock.pause();
    const leave = (e: KeyboardEvent) => e.key === 'Escape' && setGallery(false);
    window.addEventListener('keydown', leave);
    return () => window.removeEventListener('keydown', leave);
  }, [gallery, clock]);
  const forFilm: Making = {
    wish,
    onWish: setWish,
    onMake: () => {
      setGallery(false);
      void make(false);
    },
    onMusic: () => orderMusic(),
    onTeach: () => onSettings('taste'),
    busy: director.busy || making || waiting,
    waiting,
  };

  return (
    <div className={`workspace in-${mode}`}>
      <TopBar
        mode={mode}
        onMode={setMode}
        onHome={() => {
          if (director.busy) say({ text: troubleText('busy'), tone: 'warn' });
          else void desk.flush().finally(onHome);
        }}
        onHelp={openHelp}
        onSettings={() => onSettings('ai')}
        onExport={openExport}
      />
      {mode === 'quick' ? <ShotList onBring={take} /> : <Library director={director} making={forFilm} onBring={take} onMusic={orderMusic} />}
      {/* One player for both modes: switching does not stop the film. */}
      <main className="stage" data-help={choosing ? undefined : 'player'}>
        <Missing />
        <OnStage>
          <Player />
        </OnStage>
        {trial ? (
          <TrialBar key={trial.thing.key} trial={trial} />
        ) : (
          <Transport onExact={videos.length > 0 && film.clips.length > 0 ? () => setOpen('exact') : null}>
            {mode === 'quick' && <ClipTools onStudio={() => setMode('studio')} />}
          </Transport>
        )}
        {choosing && (
          <StyleGallery
            value={wish.template}
            suits={genre?.templates ?? []}
            onChange={(template) => setWish({ ...wish, template })}
            onTeach={forFilm.onTeach}
            onClose={empty ? null : () => setGallery(false)}
          />
        )}
      </main>
      {mode === 'quick' ? (
        <MakePanel {...forFilm} onStyles={empty || choosing ? null : () => setGallery(true)} />
      ) : (
        <Timeline />
      )}
      {mode === 'quick' ? (
        <Director director={director} onCrew={() => onSettings('ai')} />
      ) : (
        <Side side={side} onSide={setSide} director={director} onCrew={() => onSettings('ai')} onMusic={orderMusic} />
      )}
      <Edges mode={mode} />
      {open === 'help' && (
        <HelpWindow
          onWalk={() => {
            close();
            walk(mode);
          }}
          onExplain={() => setOpen('explain')}
          onTask={(task) => {
            close();
            setLed({ id: task.id, title: task.ask, steps: task.steps });
          }}
          onAsk={
            director.busy
              ? null
              : (question) => {
                  close();
                  setSide('director');
                  director.ask(question);
                }
          }
          onSettings={(section) => {
            close();
            onSettings(section);
          }}
          onClose={close}
        />
      )}
      {open === 'explain' && <Explain mode={mode} onClose={close} />}
      {led && <Walk key={led.id} steps={led.steps} title={led.title} onShow={show} onClose={() => setLed(null)} />}
      {open === 'export' && <ExportWindow job={exporting} onJob={setExporting} onClose={close} />}
      {open === 'exact' && <ExactWindow onClose={close} />}
      {open === 'music' && <MusicWindow order={order} onClose={close} />}
      {atStake > 0 && (
        <Window
          title="Nahradiť aj tvoje úpravy?"
          about={`Vo filme ${atStake === 1 ? 'je 1 úprava, ktorú si spravil' : `sú úpravy na ${atStake} miestach, ktoré si spravil`} ručne. Nový film ich nahradí, vrátiť sa dá cez Späť.`}
          onClose={() => setAtStake(0)}
        >
          <footer className="answers">
            <Button onClick={() => setAtStake(0)}>Nechať film tak</Button>
            <Button tone="main" onClick={() => void make(true)}>
              Nahradiť všetko
            </Button>
          </footer>
        </Window>
      )}
      <Notices />
      <DraggedThing />
    </div>
  );
}

/** A fault in one screen never leaves an empty window. */
class Safe extends Component<{ children: ReactNode }, { broken: boolean }> {
  override state = { broken: false };
  static getDerivedStateFromError() {
    return { broken: true };
  }
  override render() {
    if (!this.state.broken) return this.props.children;
    return (
      <div className="broken" role="alert">
        <h1>Táto obrazovka spadla</h1>
        <p>Film je uložený v poslednej podobe pred chybou.</p>
        <Button tone="main" onClick={() => this.setState({ broken: false })}>
          Otvoriť znova
        </Button>
      </div>
    );
  }
}

interface OpenFilm {
  /** Another number is another film, so nothing of the old one stays. */
  id: number;
  screen: Screen;
  bring: string[];
  again: boolean;
  left: Left | undefined;
}

function Rooms({ engine }: { engine: Engine }) {
  const [films, setFilms] = useState<FilmCard[] | null>(null);
  const [now, setNow] = useState<OpenFilm | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  /** The first screen flies into the film while that one gets ready under it. */
  const [into, setInto] = useState(false);
  useEffect(() => {
    if (!into) return;
    const timer = setTimeout(() => setInto(false), FLIGHT);
    return () => clearTimeout(timer);
  }, [into]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const count = useRef(0);
  const about: About = useAbout(engine);
  const [settings, setSettings] = useState<Section | null>(null);
  const [taught, setTaught] = useState(0);

  /** `bring` are the videos of a new film; one that is opened again knows
   * itself what it still waits for. */
  const show = useCallback(async (find: () => Promise<Screen>, bring: string[] | null = null, flight = false) => {
    setBusy(true);
    setNotice(null);
    try {
      const screen = await find();
      const waiting = bring ?? (await engine.waiting().catch(() => []));
      count.current += 1;
      setInto(flight && lively());
      setNow({ id: count.current, screen, bring: waiting, again: bring === null, left: leftAt(screen.id) });
    } catch (error) {
      setNotice({ text: troubleText(codeOf(error)), tone: 'warn' });
    } finally {
      setBusy(false);
    }
  }, [engine]);
  const start = useCallback(
    async (pick: () => Promise<string[]>) => {
      const paths = await pick();
      if (paths.length > 0) await show(() => engine.create(paths), paths);
    },
    [engine, show],
  );

  /** The window was asked to close while something still goes on. */
  const [closing, setClosing] = useState(false);
  const home = now === null;
  useEffect(
    () =>
      engine.listen((news) => {
        if (news.what !== 'closing') return;
        if (news.work) setClosing(true);
        // An open film answers itself, when it is saved.
        else if (home) void engine.close(true);
      }),
    [engine, home],
  );
  useEffect(() => {
    if (!home) return;
    engine.films().then(setFilms, () => setFilms([]));
    return engine.listen((news) => {
      if (news.what === 'over') setOver(news.over);
      if (news.what === 'dropped') void start(() => Promise.resolve(news.paths));
    });
  }, [engine, home, start]);

  const stay = () => {
    setClosing(false);
    void engine.close(false);
  };
  const settingsWindow = settings && (
    <SettingsWindow engine={engine} about={about} start={settings} onTaught={() => setTaught((n) => n + 1)} onClose={() => setSettings(null)} />
  );
  const question = closing && (
    <Window
      title="Zavrieť, aj keď sa ešte pracuje?"
      about="Export alebo práca AI, ktorá teraz beží, by sa prerušila. Film je uložený."
      onClose={() => stay()}
    >
      <footer className="answers">
        <Button onClick={() => void engine.close(true)}>Zavrieť aj tak</Button>
        <Button tone="main" onClick={() => stay()}>
          Nechať dokončiť
        </Button>
      </footer>
    </Window>
  );
  return (
    <>
      {now && (
        <Safe key={now.id}>
          <FilmProvider engine={engine} first={now.screen} at={now.left?.at} taught={taught}>
            <Workspace bring={now.bring} again={now.again} left={now.left} onHome={() => setNow(null)} onSettings={setSettings} />
          </FilmProvider>
        </Safe>
      )}
      {films && (home || into) && (
        <Home
          films={films}
          over={over}
          busy={busy}
          into={into}
          onOpen={(id) => void show(() => engine.open(id), null, true)}
          onVideos={() => void start(engine.pickVideos)}
          onFolder={() => void start(async () => [await engine.pickFolder()].filter((p) => p !== null))}
          onFile={() =>
            void engine.pickFilm().then(async (path) => {
              if (path !== null) await show(() => engine.open(path));
            })
          }
          onSettings={setSettings}
          about={about}
        />
      )}
      {settingsWindow}
      {question}
      {home && notice && <NoticeView notice={notice} onClose={() => setNotice(null)} />}
    </>
  );
}

/** `engine` is null until it is there. */
export function NextApp({ engine }: { engine: Engine | null }) {
  useEffect(() => {
    document.documentElement.lang = 'sk';
    document.documentElement.classList.add('next');
    return () => document.documentElement.classList.remove('next');
  }, []);
  const room = useMemo(
    () =>
      engine && (
        <CrewProvider engine={engine}>
          <Rooms engine={engine} />
        </CrewProvider>
      ),
    [engine],
  );
  return <div className="next-root">{room}</div>;
}
