// Ready-made openings and closings: their pictures for the interface and the
// one way to put them around the film.

import { useCallback, useState } from 'react';
import { troubleText } from '../i18n/sk.ts';
import { codeOf } from './engine.ts';
import { useFilm } from './FilmProvider.tsx';
import { edgesOf } from './model.ts';
import type { Video } from './model.ts';

export type Edge = 'intro' | 'outro';
export const NO_EDGE = 'none';

const PICTURES = [0, 1, 2, 3];
export const readyPicture = (id: string, n: number) => `intros/${id}-${n}.jpg`;
export const readyPreview = (id: string) => `intros/${id}.mp4`;

export function readyPictures(video: Video | undefined): string[] {
  return video && video.role !== 'footage' ? PICTURES.map((n) => readyPicture(video.name, n)) : [];
}

export function useEdges() {
  const { film, video, desk, engine, clock, say } = useFilm();
  const [busy, setBusy] = useState<string | null>(null);
  const edges = edgesOf(film, video);
  const now = (edge: Edge) => {
    const [clip] = edges[edge];
    return clip ? (video(clip.video)?.name ?? NO_EDGE) : NO_EDGE;
  };
  const put = useCallback(
    async (edge: Edge, id: string) => {
      setBusy(id);
      clock.pause();
      try {
        await desk.take(() =>
          engine.edges(desk.truth.revision, edge === 'intro' ? id : null, edge === 'outro' ? id : null),
        );
        return true;
      } catch (error) {
        say({ text: troubleText(codeOf(error)), tone: 'warn' });
        return false;
      } finally {
        setBusy(null);
      }
    },
    [desk, engine, clock, say],
  );
  return { intro: now('intro'), outro: now('outro'), busy, put };
}
