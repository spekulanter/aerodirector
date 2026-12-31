// Ready-made openings and closings: their pictures for the interface and the
// one way to put them around the film.

import { useCallback, useState } from 'react';
import { troubleText } from '../i18n/sk.ts';
import { codeOf } from './engine.ts';
import { useFilm } from './FilmProvider.tsx';
import { edgesOf } from './model.ts';
import type { Film, Quality, Ready, Video } from './model.ts';
import { idOf, keyOf, sizeToUse } from './sizes.ts';
import type { SizeFilter } from './sizes.ts';
import { lookAtVideo } from './trial.ts';
import type { Look } from './trial.ts';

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

/** Seconds a video lasts, or null when this window cannot play it. */
function lengthOf(url: string): Promise<number | null> {
  return new Promise((done) => {
    const video = document.createElement('video');
    const end = (seconds: number | null) => {
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      done(seconds);
    };
    const timer = setTimeout(() => end(null), 5000);
    // Without the right decoder only its sound would play.
    video.onloadedmetadata = () => end(video.videoWidth > 0 && Number.isFinite(video.duration) ? video.duration : null);
    video.onerror = () => end(null);
    video.preload = 'metadata';
    video.src = url;
    video.load();
  });
}

let big: Promise<boolean> | undefined;
/** Whether this computer plays the whole videos without effort. They are HEVC
 * with 60 pictures a second, which not every Windows can show. */
const playsBig = () =>
  (big ??= Promise.resolve(
    navigator.mediaCapabilities?.decodingInfo({
      type: 'file',
      video: { contentType: 'video/mp4; codecs="hvc1.1.6.L153.B0"', width: 3840, height: 2160, bitrate: 8_000_000, framerate: 60 },
    }),
  ).then(
    (can) => can !== undefined && can.supported && can.smooth && can.powerEfficient,
    () => false,
  ));

/** What the player shows of an opening: its whole video when that is here, or
 * the small one that comes with the program. */
export async function lookAtReady(film: Film, one: Ready): Promise<Look | null> {
  const whole = one.file && (await playsBig()) ? one.file : null;
  for (const url of [whole, one.own?.preview ?? readyPreview(one.id)]) {
    const long = url && (await lengthOf(url));
    if (url && long) return lookAtVideo(film, one.id, one.role, url, long);
  }
  return null;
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
  const { film, video, desk, engine, clock, say, tryOut } = useFilm();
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
      void tryOut(null);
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
    [desk, engine, clock, say, videoOf, tryOut],
  );
  return { intro: now('intro'), outro: now('outro'), size, busy, put };
}
