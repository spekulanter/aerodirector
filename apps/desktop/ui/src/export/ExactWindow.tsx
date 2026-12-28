import { useEffect, useState } from 'react';
import { codeOf } from '../film/engine.ts';
import { useFilm } from '../film/FilmProvider.tsx';
import { troubleText } from '../i18n/sk.ts';
import { Window } from '../ui/Window.tsx';

/** The film as the export makes it, in a small size. */
export function ExactWindow({ onClose }: { onClose: () => void }) {
  const { engine, desk } = useFilm();
  const [percent, setPercent] = useState(0);
  const [video, setVideo] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  useEffect(() => {
    let gone = false;
    const wait = async () => {
      await desk.flush();
      while (!gone) {
        const film = await engine.exact();
        if (gone) return;
        setPercent(film.percent);
        if (film.path !== null) {
          setVideo(engine.url(film.path));
          return;
        }
        // The app waits by itself; this only keeps a quick answer from racing.
        await new Promise((done) => setTimeout(done, 200));
      }
    };
    wait().catch((error: unknown) => setTrouble(codeOf(error)));
    return () => {
      gone = true;
    };
  }, [engine, desk]);
  return (
    <Window title="Presný náhľad" about="Takto bude film vyzerať po exporte, len v menšom rozlíšení." className="exact" onClose={onClose}>
      {trouble ? (
        <p className="hint warn">{troubleText(trouble)}</p>
      ) : video ? (
        <video src={video} controls autoPlay />
      ) : (
        <div className="export-progress">
          <progress max={100} value={percent} />
          <span>{percent} %</span>
        </div>
      )}
    </Window>
  );
}
