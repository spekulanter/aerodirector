import { LoaderCircle } from 'lucide-react';
import { describe } from '../ai/activity.ts';
import type { DirectorState } from '../ai/Director.tsx';
import { troubleText } from '../i18n/sk.ts';
import { Button } from '../ui/parts.tsx';

/** What the AI is doing for this panel, or what came of it. */
export function Progress({ director, about }: { director: DirectorState; about: 'sounds' | 'music' }) {
  const talk = director.talks.at(-1);
  if (!talk || talk.about !== about) return null;
  if (talk.running) {
    const step = talk.log.at(-1);
    return (
      <p className="progress" role="status">
        <LoaderCircle className="turning" />
        <span>{step ? describe(step) : 'Rozmýšľa…'}</span>
        <Button tone="quiet" onClick={director.stop}>
          Zastaviť
        </Button>
      </p>
    );
  }
  if (talk.trouble) return <p className="hint warn">{troubleText(talk.trouble)}</p>;
  return talk.reply ? <p className="hint">{talk.reply}</p> : null;
}
