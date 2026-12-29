import { useState } from 'react';
import type { ReactNode } from 'react';
import { Clapperboard, Info, Sparkles } from 'lucide-react';
import { CrewPanel } from '../ai/CrewPanel.tsx';
import type { Engine } from '../film/engine.ts';
import { AboutPanel } from '../shell/About.tsx';
import type { About } from '../shell/About.tsx';
import { Window } from '../ui/Window.tsx';
import { FilmsPanel } from './FilmsPanel.tsx';
import type { Say } from './say.ts';

export type Section = 'ai' | 'films' | 'about';

const SECTIONS: { id: Section; name: string; icon: ReactNode }[] = [
  { id: 'ai', name: 'AI', icon: <Sparkles /> },
  { id: 'films', name: 'Filmy', icon: <Clapperboard /> },
  { id: 'about', name: 'O appke', icon: <Info /> },
];

/** Everything that is the same for all films. Opens with and without one. */
export function SettingsWindow({ engine, about, start, onClose }: { engine: Engine; about: About; start: Section; onClose: () => void }) {
  const [section, setSection] = useState(start);
  const [told, say] = useState<Parameters<Say>[0] | null>(null);
  const go = (next: Section) => {
    say(null);
    setSection(next);
  };
  return (
    <Window title="Nastavenia" className="settings" onClose={onClose}>
      <div className="settings-room">
        <nav aria-label="Časti nastavení">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" aria-current={s.id === section ? 'page' : undefined} onClick={() => go(s.id)}>
              {s.icon}
              <span>{s.name}</span>
              {s.id === 'about' && about.app?.newer && <i title="Vyšla nová verzia" />}
            </button>
          ))}
        </nav>
        <div className="settings-panel" key={section}>
          {section === 'ai' && <CrewPanel say={say} />}
          {section === 'films' && <FilmsPanel engine={engine} say={say} />}
          {section === 'about' && <AboutPanel about={about} />}
        </div>
      </div>
      <p className={`settings-told ${told?.tone ?? ''}`} role="status">
        {told?.text}
      </p>
    </Window>
  );
}
