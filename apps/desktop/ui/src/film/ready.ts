// Ready-made openings and closings: their pictures for the interface and the
// one way to put them around the film.

import { useCallback, useState } from 'react';
import { troubleText } from '../i18n/sk.ts';
import { codeOf } from './engine.ts';
import { useFilm } from './FilmProvider.tsx';
import { edgesOf } from './model.ts';
import type { Quality, Ready, Video } from './model.ts';
import { idOf, keyOf, sizeToUse } from './sizes.ts';
import type { SizeFilter } from './sizes.ts';

export type Edge = 'intro' | 'outro';
export const NO_EDGE = 'none';

const PICTURES = [0, 1, 2, 3];
export const readyPicture = (id: string, n: number) => `intros/${id}-${n}.jpg`;
export const readyPreview = (id: string) => `intros/${id}.mp4`;

/** Its own id begins like this when the person added it. */
const isOwn = (id: string) => id.startsWith('own');

export function readyPictures(video: Video | undefined, ready: Ready[]): string[] {
  if (!video || video.role === 'footage') return [];
  const own = ready.find((r) => r.id === video.name)?.own;
  // A deleted one lives on in the films that use it, without pictures.
  if (own || isOwn(video.name)) return own?.pictures ?? [];
  return PICTURES.map((n) => readyPicture(video.name, n));
}

/** Which size a film has of an opening. */
const sizeOf = (video: Video): Quality => (video.height > 1440 ? '4k' : '2k');

/** Makes sure that the video of an opening is on this computer and gives the
 * name to ask for it by, with its size. */
export function useReadyVideo() {
  const { ready, fetching } = useFilm();
  return useCallback(
    async (id: string, filter: SizeFilter = 'all') => {
      const one = ready.find((r) => r.id === idOf(id));
      const size = one ? sizeToUse(one, filter) : null;
      if (!one || !size) return id;
      const key = keyOf(one.id, size.quality);
      if (!size.here) await fetching.wait(key);
      return key;
    },
    [ready, fetching],
  );
}

export function useEdges() {
  const { film, video, desk, engine, clock, say } = useFilm();
  const videoOf = useReadyVideo();
  const [busy, setBusy] = useState<string | null>(null);
  const edges = edgesOf(film, video);
  const now = (edge: Edge) => {
    const [clip] = edges[edge];
    return clip ? (video(clip.video)?.name ?? NO_EDGE) : NO_EDGE;
  };
  const size = (edge: Edge) => {
    const [clip] = edges[edge];
    const its = clip && video(clip.video);
    return its ? sizeOf(its) : null;
  };
  const put = useCallback(
    async (edge: Edge, id: string, filter: SizeFilter = 'all') => {
      setBusy(id);
      clock.pause();
      try {
        const name = await videoOf(id, filter);
        await desk.take(() =>
          engine.edges(desk.truth.revision, edge === 'intro' ? name : null, edge === 'outro' ? name : null),
        );
        return true;
      } catch (error) {
        say({ text: troubleText(codeOf(error)), tone: 'warn' });
        return false;
      } finally {
        setBusy(null);
      }
    },
    [desk, engine, clock, say, videoOf],
  );
  return { intro: now('intro'), outro: now('outro'), size, busy, put };
}
