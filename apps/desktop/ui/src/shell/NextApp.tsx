import { Component, useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { Director, useDirector } from '../ai/Director.tsx';
import { Library } from '../editor/Library.tsx';
import { Side } from '../editor/Side.tsx';
import { Timeline } from '../editor/Timeline.tsx';
import { ExportDialog } from '../export/ExportDialog.tsx';
import { planDemo } from '../film/demoPlan.ts';
import { remove, split } from '../film/edit.ts';
import { FilmProvider, useFilm } from '../film/FilmProvider.tsx';
import type { Loaded } from '../film/fromEngine.ts';
import { Player } from '../player/Player.tsx';
import { Transport } from '../player/Transport.tsx';
import { ClipTools } from '../quick/ClipTools.tsx';
import { MakePanel } from '../quick/MakePanel.tsx';
import type { Wish } from '../quick/MakePanel.tsx';
import { ShotList } from '../quick/ShotList.tsx';
import { chooseTrack, demoExport, loadDemo, useDemoDirector } from './demo.ts';
import { shotsText } from '../i18n/sk.ts';
import { Button } from '../ui/parts.tsx';
import { Home } from './Home.tsx';
import { TopBar } from './TopBar.tsx';
import type { Mode } from './TopBar.tsx';
import '../theme/theme.css';

function useKeys(onExport: () => void) {
  const { clock, undo, redo, selected, apply, select, video } = useFilm();
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest('input:not([type="range"]), textarea, select, dialog')) return;
      const key = e.key.toLowerCase();
      if (e.ctrlKey || e.metaKey) {
        if (key === 'z' && !e.shiftKey) undo();
        else if (key === 'y' || (key === 'z' && e.shiftKey)) redo();
        else if (key === 'e') onExport();
        else return;
      } else if (key === ' ') clock.toggle();
      else if (key === 'arrowleft') clock.seek(clock.frame - (e.shiftKey ? 15 : 1));
      else if (key === 'arrowright') clock.seek(clock.frame + (e.shiftKey ? 15 : 1));
      else if (key === 'home') clock.seek(0);
      else if (key === 'end') clock.seek(Infinity);
      else if (key === 's') apply('Rozdeliť záber', (f) => split(f, clock.frame, video));
      else if ((key === 'delete' || key === 'backspace') && selected) apply('Odstrániť', (f) => remove(f, [selected]));
      else if (key === 'escape') select(null);
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [clock, undo, redo, selected, apply, select, video, onExport]);
}

function Workspace({ onHome }: { onHome: () => void }) {
  const { film, apply, shots, videos, tracks, templates } = useFilm();
  const [mode, setMode] = useState<Mode>('quick');
  const [exporting, setExporting] = useState(false);
  const [variant, setVariant] = useState(0);
  const [wish, setWish] = useState<Wish>({
    template: film.template ?? 'odhalenie',
    seconds: 30,
    title: film.titles[0]?.text ?? '',
    music: 'auto',
  });
  const director = useDirector(useDemoDirector());
  const openExport = useMemo(() => () => setExporting(true), []);
  useKeys(openExport);

  const make = () => {
    if (wish.template === null) {
      director.ask(`Sprav ${wish.seconds}-sekundový film${wish.title ? ` s názvom ${wish.title}` : ''}. Štýl vyber podľa záberov.`);
      return;
    }
    const template = templates.find((t) => t.id === wish.template);
    if (!template) return;
    const music = chooseTrack(wish, tracks, template);
    apply('Vytvoriť film', (f) =>
      planDemo(f, { template, seconds: wish.seconds, title: wish.title, music, variant }, shots, videos),
    );
    setVariant((v) => v + 1);
  };

  return (
    <div className={`workspace in-${mode}`}>
      <TopBar mode={mode} onMode={setMode} onHome={onHome} onExport={openExport} />
      {mode === 'quick' ? <ShotList /> : <Library />}
      {/* One player for both modes: switching does not stop the film. */}
      <main className="stage">
        <Player />
        <Transport>{mode === 'quick' && <ClipTools onStudio={() => setMode('studio')} />}</Transport>
      </main>
      {mode === 'quick' ? (
        <MakePanel wish={wish} onWish={setWish} onMake={make} busy={director.busy} />
      ) : (
        <Timeline />
      )}
      {mode === 'quick' ? <Director director={director} /> : <Side director={director} />}
      {exporting && <ExportDialog run={demoExport} onClose={() => setExporting(false)} />}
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

export function NextApp() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [home, setHome] = useState(true);
  useEffect(() => {
    document.documentElement.lang = 'sk';
    document.documentElement.classList.add('next');
    void loadDemo().then(setLoaded);
    return () => document.documentElement.classList.remove('next');
  }, []);
  if (!loaded) return <div className="next-root" />;
  const { film, shots } = loaded;
  const picture = (n: number) => {
    const clip = film.clips[n];
    return shots.find((s) => s.id === clip?.shot)?.pictures[1];
  };
  const others = [...shots].filter((s) => s.rating === 0 && s.quality > 90);
  if (home) {
    return (
      <div className="next-root">
        <Home
          films={[
            { id: 'now', name: film.name, about: `${shotsText(film.clips.length)}, upravené dnes`, picture: picture(4) },
            { id: 'a', name: 'Dvor a stavba', about: '1:12, pred týždňom', picture: others[2]?.pictures[1] },
            { id: 'b', name: 'Dvor zhora', about: '0:45, v novembri', picture: others[9]?.pictures[2] },
          ]}
          onOpen={() => setHome(false)}
          onNew={() => setHome(false)}
        />
      </div>
    );
  }
  return (
    <div className="next-root">
      <Safe>
        <FilmProvider loaded={loaded}>
          <Workspace onHome={() => setHome(true)} />
        </FilmProvider>
      </Safe>
    </div>
  );
}
