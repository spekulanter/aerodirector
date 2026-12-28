// What the AI suggested. It is only a suggestion until the person takes it.

import { useState } from 'react';
import { Check, X } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { Button } from '../ui/parts.tsx';

/** Changes of the film to take or leave, one by one. */
export function EditIdeas({ disabled = false }: { disabled?: boolean }) {
  const { ideas, takeIdea, dropIdeas } = useFilm();
  const [taking, setTaking] = useState<number | null>(null);
  if (ideas.edits.length === 0) return null;
  return (
    <section className="ideas" aria-label="Návrhy úprav">
      <h3>Návrhy, film sa zatiaľ nezmenil</h3>
      {ideas.edits.map((idea) => (
        <article key={idea.id}>
          <strong>{idea.title}</strong>
          <p>{idea.why}</p>
          <div>
            <Button
              tone="ai"
              icon={<Check />}
              disabled={disabled || taking !== null}
              onClick={() => {
                setTaking(idea.id);
                void takeIdea(idea.id).finally(() => setTaking(null));
              }}
            >
              Použiť
            </Button>
            <Button tone="quiet" icon={<X />} disabled={taking === idea.id} onClick={() => dropIdeas(idea.id)}>
              Nechať tak
            </Button>
          </div>
        </article>
      ))}
    </section>
  );
}
