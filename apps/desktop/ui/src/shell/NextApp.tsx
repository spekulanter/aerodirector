import { Component, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { composer, CrewProvider, useCrew } from '../ai/crew.tsx';
import { CrewWindow } from '../ai/CrewWindow.tsx';
import { Director, useDirector } from '../ai/Director.tsx';
import { MusicWindow } from '../ai/MusicWindow.tsx';
import type { MusicOrder } from '../ai/MusicWindow.tsx';
import { Library } from '../editor/Library.tsx';
import { Side } from '../editor/Side.tsx';
import { Timeline } from '../editor/Timeline.tsx';
import { ExactWindow } from '../export/ExactWindow.tsx';
import { ExportWindow } from '../export/ExportWindow.tsx';
import { remove } from '../film/edit.ts';
import { codeOf, EngineError } from '../film/engine.ts';
import type { Engine, FilmCard, Screen } from '../film/engine.ts';
import { FilmProvider, useFilm } from '../film/FilmProvider.tsx';
import type { Notice } from '../film/FilmProvider.tsx';
import type { Genre } from '../film/model.ts';
import { allDays } from '../film/titles.ts';
import { troubleText, videosText, whoNames } from '../i18n/sk.ts';
import { Player } from '../player/Player.tsx';
import { Transport } from '../player/Transport.tsx';
import { ClipTools } from '../quick/ClipTools.tsx';
import { genreOf, MakePanel } from '../quick/MakePanel.tsx';
import type { Wish } from '../quick/MakePanel.tsx';
import { ShotList } from '../quick/ShotList.tsx';
import { DraggedShot } from '../ui/drag.tsx';
import { Button, IconButton } from '../ui/parts.tsx';
import { Window } from '../ui/Window.tsx';
import { useAbout } from './About.tsx';
import { Home } from './Home.tsx';
import { TopBar } from './TopBar.tsx';
import type { Mode } from './TopBar.tsx';
import '../theme/theme.css';

function useKeys(onExport: () => void) {
  const { clock, film, undo, redo, marked, mark, apply, select, copy, pasteCopied, duplicate, cut } = useFilm();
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
      } else if (key === ' ') clock.toggle();
      else if (key === 'arrowleft') clock.seek(clock.frame - (e.shiftKey ? 15 : 1));
      else if (key === 'arrowright') clock.seek(clock.frame + (e.shiftKey ? 15 : 1));
      else if (key === 'home') clock.seek(0);
      else if (key === 'end') clock.seek(Infinity);
      else if (key === 's') cut();
      else if ((key === 'delete' || key === 'backspace') && marked.length > 0) away();
      else if (key === 'escape') select(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [clock, film, undo, redo, marked, mark, apply, select, copy, pasteCopied, duplicate, cut, onExport]);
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

type Open = 'export' | 'exact' | 'crew' | 'music' | null;

function Workspace({ bring, onHome }: { bring: string[]; onHome: () => void }) {
  const { engine, film, desk, videos, tracks, templates, genres, whenMade, say } = useFilm();
  const { card } = useCrew();
  const day = allDays(videos);
  const [mode, setMode] = useState<Mode>('quick');
  const [open, setOpen] = useState<Open>(null);
  const [order, setOrder] = useState<MusicOrder>({});
  const [exporting, setExporting] = useState<number | null>(null);
  const [making, setMaking] = useState(false);
  /** The film is made as soon as its new music is there. */
  const [waiting, setWaiting] = useState(false);
  /** Own work in the film that a new film would throw away. */
  const [atStake, setAtStake] = useState(0);
  const variant = useRef(0);
  const [wish, setWish] = useState<Wish>({
    template: film.clips.length > 0 ? 'odhalenie' : null,
    seconds: 30,
    title: film.titles[0]?.text ?? '',
    date: false,
    music: 'auto',
    pace: 'style',
    effects: 'style',
    accents: 'style',
    signOff: '',
    intro: null,
    outro: null,
  });
  const director = useDirector();
  const openExport = useCallback(() => setOpen('export'), []);
  const close = () => setOpen(null);
  const orderMusic = (wanted: MusicOrder = {}) => {
    setOrder(wanted);
    setOpen('music');
  };
  useKeys(openExport);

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
  }, [bring, take]);
  useEffect(
    () =>
      engine.listen((news) => {
        if (news.what === 'dropped') take(news.paths);
      }),
    [engine, take],
  );

  const genre = genreOf(wish, genres);
  const direct = () => {
    const parts = [`Sprav ${wish.seconds}-sekundový film${wish.title ? ` s názvom ${wish.title}` : ''}. Štýl vyber podľa záberov.`];
    if (wish.pace !== 'style') parts.push(wish.pace === 'calm' ? 'Nech má pokojné tempo a dlhšie zábery.' : 'Nech je svižný, s krátkymi zábermi.');
    if (wish.effects !== 'style') parts.push(wish.effects === 'none' ? 'Len čisté strihy, bez efektov.' : 'Použi viac efektov: prechody, zmeny rýchlosti a pohyb obrazu.');
    if (wish.music === 'none') parts.push('Bez hudby.');
    else if (wish.music === 'compose') parts.push('Hudbu zlož novú.');
    else if (genre) parts.push(`Najprv daj cez make_music zložiť novú hudbu, žáner ${genre.id}, a film nastrihaj na ňu.`);
    else if (wish.music !== 'auto') parts.push(`Použi skladbu ${wish.music}.`);
    if (wish.intro && wish.intro !== 'none') parts.push(`Na začiatok daj intro ${wish.intro}.`);
    if (wish.outro && wish.outro !== 'none') parts.push(`Na koniec daj záver ${wish.outro}.`);
    if (wish.accents === 'none') parts.push('Bez zvukov strihu.');
    if (wish.accents === 'full') parts.push('Použi výrazné zvuky strihu.');
    if (day && wish.date) parts.push(`${wish.title ? 'Pod názov' : 'Na začiatok malým písmom'} daj dátum natočenia „${day}“.`);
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
        genre: kind.id,
        brief: '',
        seconds,
        peak: Math.min(seconds - 1, Math.round((wish.seconds * (share || 60)) / 100)),
        like: null,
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
    if (genre && !newTrack) return makeWithNewMusic(genre);
    const { template } = wish;
    // Nothing starts again from a track that is gone.
    const music = newTrack ?? (tracks.some((t) => t.file === wish.music) || !wish.music.includes('.') ? wish.music : 'auto');
    setMaking(true);
    setAtStake(0);
    const { signOff, date, ...rest } = wish;
    try {
      await desk.take(() =>
        engine.make({ ...rest, subtitle: (date && day) || '', sign_off: signOff, template, music, variant: variant.current, replace_own }),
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

  return (
    <div className={`workspace in-${mode}`}>
      <TopBar
        mode={mode}
        onMode={setMode}
        onHome={() => {
          if (director.busy) say({ text: troubleText('busy'), tone: 'warn' });
          else void desk.flush().finally(onHome);
        }}
        onExport={openExport}
      />
      {mode === 'quick' ? <ShotList onBring={take} /> : <Library director={director} onBring={take} onMusic={orderMusic} />}
      {/* One player for both modes: switching does not stop the film. */}
      <main className="stage">
        <Missing />
        <Player />
        <Transport onExact={videos.length > 0 && film.clips.length > 0 ? () => setOpen('exact') : null}>
          {mode === 'quick' && <ClipTools onStudio={() => setMode('studio')} />}
        </Transport>
      </main>
      {mode === 'quick' ? (
        <MakePanel
          wish={wish}
          onWish={setWish}
          onMake={() => void make(false)}
          onMusic={() => orderMusic()}
          busy={director.busy || making || waiting}
          waiting={waiting}
        />
      ) : (
        <Timeline />
      )}
      {mode === 'quick' ? (
        <Director director={director} onCrew={() => setOpen('crew')} />
      ) : (
        <Side director={director} onCrew={() => setOpen('crew')} onMusic={orderMusic} />
      )}
      {open === 'export' && <ExportWindow job={exporting} onJob={setExporting} onClose={close} />}
      {open === 'exact' && <ExactWindow onClose={close} />}
      {open === 'crew' && <CrewWindow onClose={close} />}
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
      <DraggedShot />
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
}

function Rooms({ engine, onOldLook }: { engine: Engine; onOldLook: (() => void) | null }) {
  const [films, setFilms] = useState<FilmCard[] | null>(null);
  const [now, setNow] = useState<OpenFilm | null>(null);
  const [over, setOver] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const count = useRef(0);
  const about = useAbout(engine);

  const show = useCallback(async (find: () => Promise<Screen>, bring: string[] = []) => {
    setBusy(true);
    setNotice(null);
    try {
      const screen = await find();
      count.current += 1;
      setNow({ id: count.current, screen, bring });
    } catch (error) {
      setNotice({ text: troubleText(codeOf(error)), tone: 'warn' });
    } finally {
      setBusy(false);
    }
  }, []);
  const start = useCallback(
    async (pick: () => Promise<string[]>) => {
      const paths = await pick();
      if (paths.length > 0) await show(() => engine.create(paths), paths);
    },
    [engine, show],
  );

  const home = now === null;
  useEffect(() => {
    if (!home) return;
    engine.films().then(setFilms, () => setFilms([]));
    return engine.listen((news) => {
      if (news.what === 'over') setOver(news.over);
      if (news.what === 'dropped') void start(() => Promise.resolve(news.paths));
    });
  }, [engine, home, start]);

  if (now) {
    return (
      <Safe key={now.id}>
        <FilmProvider engine={engine} first={now.screen}>
          <Workspace bring={now.bring} onHome={() => setNow(null)} />
        </FilmProvider>
      </Safe>
    );
  }
  if (!films) return null;
  return (
    <>
      <Home
        films={films}
        over={over}
        busy={busy}
        onOpen={(id) => void show(() => engine.open(id))}
        onVideos={() => void start(engine.pickVideos)}
        onFolder={() => void start(async () => [await engine.pickFolder()].filter((p) => p !== null))}
        onFile={() =>
          void engine.pickFilm().then(async (path) => {
            if (path !== null) await show(() => engine.open(path));
          })
        }
        onOldLook={onOldLook}
        about={about}
      />
      {notice && <NoticeView notice={notice} onClose={() => setNotice(null)} />}
    </>
  );
}

/** `engine` is null until it is there. */
export function NextApp({ engine, onOldLook = null }: { engine: Engine | null; onOldLook?: (() => void) | null }) {
  useEffect(() => {
    document.documentElement.lang = 'sk';
    document.documentElement.classList.add('next');
    return () => document.documentElement.classList.remove('next');
  }, []);
  const room = useMemo(
    () =>
      engine && (
        <CrewProvider engine={engine}>
          <Rooms engine={engine} onOldLook={onOldLook} />
        </CrewProvider>
      ),
    [engine, onOldLook],
  );
  return <div className="next-root">{room}</div>;
}
