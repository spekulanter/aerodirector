// The moving graphics on the timeline: every stretch of the film in which one
// is seen.

import { useState } from 'react';
import type { CSSProperties, KeyboardEvent, PointerEvent as Press } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import type { Choose } from '../film/FilmProvider.tsx';
import { isHeld, moveGraphic, shownFrame, stretchGraphic } from '../film/graphics.ts';
import type { Film, Video } from '../film/model.ts';
import { graphicNames } from '../i18n/sk.ts';
import { spansOf } from '../player/graphics.ts';
import type { Span } from '../player/graphics.ts';
import { follow } from '../ui/drag.tsx';
import type { Ruler } from './SoundLanes.tsx';

export interface GraphicRow extends Span {
  row: number;
}

/** Graphics seen at the same time lie in rows under each other. */
export function graphicRows(film: Film, video: (id: number) => Video | undefined): GraphicRow[] {
  const ends: number[] = [];
  return spansOf(film, video)
    .sort((a, b) => a.first - b.first)
    .map((span) => {
      const free = ends.findIndex((end) => end <= span.first);
      const row = free < 0 ? ends.length : free;
      ends[row] = span.first + span.count;
      return { ...span, row };
    });
}

type Part = 'all' | 'start' | 'end';

export function GraphicsLane({ ruler, rows, how }: { ruler: Ruler; rows: GraphicRow[]; how: (e: Press) => Choose }) {
  const { film, video, clock, marked, select, keepGraphic, touchedByAi } = useFilm();
  const [drag, setDrag] = useState<{ row: GraphicRow; part: Part; by: number } | null>(null);
  const { scale, pulled } = ruler;

  const press = (e: Press, row: GraphicRow, part: Part) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const { graphic, first, count } = row;
    select(graphic.id, how(e));
    const x = e.clientX;
    let by = 0;
    follow(
      (m) => {
        if (by === 0 && Math.abs(m.clientX - x) < 4) return;
        const edge = part === 'end' ? first + count : first;
        by = pulled(edge + (m.clientX - x) / scale) - edge;
        setDrag({ row, part, by });
      },
      () => {
        setDrag(null);
        if (by !== 0) {
          const made = part === 'all' ? moveGraphic(film, video, row, first + by) : stretchGraphic(film, video, row, part, (part === 'end' ? first + count : first) + by);
          void keepGraphic(part === 'all' ? 'Posunúť grafiku' : 'Trvanie grafiky', made);
        }
        const start = part === 'all' || part === 'start' ? Math.max(0, first + by) : first;
        // Show the one being worked on, with everything of it already there.
        if (clock.frame < start || clock.frame >= start + count) {
          clock.pause();
          clock.seek(shownFrame(film, { first: start, count }));
        }
      },
    );
  };
  const keys = (e: KeyboardEvent, row: GraphicRow) => {
    if (e.key !== 'Enter') return;
    select(row.graphic.id);
    clock.seek(shownFrame(film, row));
  };

  return (
    <div className="lane graphics-lane">
      {rows.map((row) => {
        const { graphic, first, count } = row;
        const mine = drag?.row.graphic.id === graphic.id && drag.row.first === first ? drag : null;
        const start = mine && mine.part !== 'end' ? first + mine.by : first;
        const end = mine && mine.part !== 'start' ? first + count + mine.by : first + count;
        const { name } = graphicNames[graphic.kind];
        return (
          <div
            key={`${graphic.id}-${first}`}
            role="button"
            tabIndex={0}
            aria-label={`Grafika: ${name}${graphic.text && ` ${graphic.text}`}`}
            className={`graphic-block ${marked.includes(graphic.id) ? 'chosen' : ''} ${touchedByAi.has(graphic.id) ? 'by-ai' : ''}`}
            style={{ left: start * scale, width: Math.max(6, (end - start) * scale), '--row': row.row } as CSSProperties}
            title={isHeld(graphic) ? `${name}, drží sa miesta v zábere` : name}
            onPointerDown={(e) => press(e, row, 'all')}
            onKeyDown={(e) => keys(e, row)}
          >
            <i className="edge start" onPointerDown={(e) => press(e, row, 'start')} />
            {graphic.text || name}
            {graphic.text && <small>{name}</small>}
            <i className="edge end" onPointerDown={(e) => press(e, row, 'end')} />
          </div>
        );
      })}
    </div>
  );
}
