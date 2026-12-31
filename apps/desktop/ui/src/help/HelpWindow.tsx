import { useState } from 'react';
import { ChevronDown, Clapperboard, Footprints, MousePointerClick, ScanSearch, Settings } from 'lucide-react';
import { useCrew } from '../ai/crew.tsx';
import type { Section } from '../settings/SettingsWindow.tsx';
import { Button } from '../ui/parts.tsx';
import { Window } from '../ui/Window.tsx';
import { findTasks, HELP } from './places.ts';
import type { Task } from './places.ts';

function HowTo({ task, open, onOpen, onShow, onSettings }: {
  task: Task;
  open: boolean;
  onOpen: () => void;
  onShow: () => void;
  onSettings: (section: Section) => void;
}) {
  const { settings } = task;
  return (
    <li className={open ? 'open' : ''}>
      <button type="button" aria-expanded={open} onClick={onOpen}>
        <span>{task.ask}</span>
        <ChevronDown />
      </button>
      {open && (
        <div>
          <ol>
            {task.steps.map((step) => (
              <li key={step.do}>{step.do}</li>
            ))}
          </ol>
          {settings ? (
            <Button tone="main" icon={<Settings />} onClick={() => onSettings(settings)}>
              Otvoriť nastavenia
            </Button>
          ) : (
            <Button tone="main" icon={<MousePointerClick />} onClick={onShow}>
              Ukáž mi to
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** Questions a person has: what is what, and how something is done. */
export function HelpWindow({
  onWalk,
  onExplain,
  onTask,
  onAsk,
  onSettings,
  onClose,
}: {
  onWalk: () => void;
  onExplain: () => void;
  onTask: (task: Task) => void;
  /** Null while the director works. */
  onAsk: ((question: string) => void) | null;
  onSettings: (section: Section) => void;
  onClose: () => void;
}) {
  const { card } = useCrew();
  const [text, setText] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const found = findTasks(text);
  const asked = text.trim();
  const list = (tasks: Task[]) => (
    <ul className="how-to">
      {tasks.map((task) => (
        <HowTo
          key={task.id}
          task={task}
          open={open === task.id}
          onOpen={() => setOpen(open === task.id ? null : task.id)}
          onShow={() => onTask(task)}
          onSettings={onSettings}
        />
      ))}
    </ul>
  );
  return (
    <Window title="Pomocník" className="help" onClose={onClose}>
      <div className="help-ways">
        <button type="button" onClick={onWalk}>
          <Footprints />
          <strong>Previesť obrazovkou</strong>
          <span>Pár krokov, čo je na čo a odkiaľ začať.</span>
        </button>
        <button type="button" onClick={onExplain}>
          <ScanSearch />
          <strong>Čo je čo</strong>
          <span>Ukáž myšou na ktorúkoľvek časť obrazovky.</span>
        </button>
      </div>
      <label className="field">
        <span>Čo chceš spraviť?</span>
        <input type="search" value={text} placeholder="napríklad spomaliť záber" onChange={(e) => setText(e.target.value)} />
      </label>
      {asked ? (
        <>
          {found.length > 0 ? list(found) : <p className="hint">Taký návod tu nie je.</p>}
          {card && onAsk && (
            <Button tone="ai" icon={<Clapperboard />} onClick={() => onAsk(asked)}>
              Spýtať sa na to režiséra
            </Button>
          )}
        </>
      ) : (
        <>
          {HELP.groups.map((group, i) => (
            <section key={group}>
              <h3>{group}</h3>
              {list(HELP.tasks.filter((task) => task.group === i))}
            </section>
          ))}
          <section>
            <h3>Klávesové skratky</h3>
            <dl className="keys">
              {HELP.keys.map(([key, does]) => (
                <div key={key}>
                  <dt>{key}</dt>
                  <dd>{does}</dd>
                </div>
              ))}
            </dl>
          </section>
        </>
      )}
    </Window>
  );
}
