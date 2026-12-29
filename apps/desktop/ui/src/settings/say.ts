import type { Notice } from '../film/FilmProvider.tsx';

/** Tells something inside the settings, which work without an open film. */
export type Say = (notice: Pick<Notice, 'text' | 'tone'>) => void;
