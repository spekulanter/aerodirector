import { ChevronLeft, ChevronRight, Lock, LockOpen, Minus, Plus, SlidersHorizontal, Trash2 } from 'lucide-react';
import { useFilm } from '../film/FilmProvider.tsx';
import { change, move, remove, trim } from '../film/edit.ts';
import { secondsText } from '../player/clock.ts';
import { IconButton } from '../ui/parts.tsx';

/** What the quick mode can do with the chosen clip. The rest is in the Studio. */
export function ClipTools({ onStudio }: { onStudio: () => void }) {
  const { film, selected, video, apply } = useFilm();
  const clip = film.clips.find((c) => c.id === selected);
  const source = clip && video(clip.video);
  if (!clip || !source) return null;
  const longer = (tenths: number) => {
    const by = Math.round((tenths * film.rate.num) / (film.rate.den * 10));
    apply('Zmeniť dĺžku', (f) => trim(f, clip.id, 'end', by, source));
  };
  const index = film.clips.indexOf(clip);
  return (
    <div className="clip-tools" role="toolbar" aria-label="Vybraný záber">
      <IconButton name="Presunúť skôr" disabled={index === 0} onClick={() => apply('Presunúť záber', (f) => move(f, [clip.id], index - 1))}>
        <ChevronLeft />
      </IconButton>
      <IconButton
        name="Presunúť neskôr"
        disabled={index === film.clips.length - 1}
        onClick={() => apply('Presunúť záber', (f) => move(f, [clip.id], index + 2))}
      >
        <ChevronRight />
      </IconButton>
      <IconButton name="Kratší o 0,5 s" onClick={() => longer(-5)}>
        <Minus />
      </IconButton>
      <span>{secondsText(clip.frames, film.rate)}</span>
      <IconButton name="Dlhší o 0,5 s" onClick={() => longer(5)}>
        <Plus />
      </IconButton>
      <IconButton
        name={clip.protected ? 'Odomknúť pre AI' : 'Zamknúť, aby ho AI nemenila'}
        active={clip.protected}
        onClick={() => apply('Zámok', (f) => change(f, clip.id, { protected: !clip.protected }))}
      >
        {clip.protected ? <Lock /> : <LockOpen />}
      </IconButton>
      <IconButton name="Upraviť v Štúdiu" onClick={onStudio}>
        <SlidersHorizontal />
      </IconButton>
      <IconButton name="Odstrániť z filmu" onClick={() => apply('Odstrániť záber', (f) => remove(f, [clip.id]))}>
        <Trash2 />
      </IconButton>
    </div>
  );
}
