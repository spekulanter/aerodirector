import { useState } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { NO_EDGE, useEdges } from '../film/ready.ts';
import type { Edge } from '../film/ready.ts';
import { t } from '../i18n/sk.ts';
import { StyleCards } from '../quick/Styles.tsx';
import { lengthText, setText } from '../quick/wish.ts';
import { genreOf, MakeButton, Wishes } from '../quick/Wishes.tsx';
import type { Making } from '../quick/Wishes.tsx';
import { Segment } from '../ui/parts.tsx';

const SIDES = [
  { value: 'style', text: 'Štýl' },
  { value: 'wishes', text: 'Možnosti' },
] as const;

/** The quick cut inside the Studio: a style, its wishes and a film made from
 * them. Choosing changes nothing in the film until the button is pressed. */
export function StylesTab(making: Making) {
  const { genres, templates } = useFilm();
  const { wish, onWish, onTeach } = making;
  const [side, setSide] = useState<(typeof SIDES)[number]['value']>('style');
  const edges = useEdges();
  const edgeSet = (edge: Edge) => (wish[edge] ?? edges[edge]) !== NO_EDGE;
  const style = templates.find((template) => template.id === wish.template);
  return (
    <>
      <div className="library-body styles-tab">
        <Segment label="Nový film" value={side} onChange={setSide} options={SIDES} />
        {side === 'style' ? (
          <StyleCards headings value={wish.template} suits={genreOf(wish, genres)?.templates ?? []} onChange={(template) => onWish({ ...wish, template })} onTeach={onTeach} />
        ) : (
          <Wishes {...making} tall />
        )}
      </div>
      <footer className="styles-foot" data-help="studio-make">
        <strong>{style?.name ?? t.leaveToAi}</strong>
        <p>
          {lengthText(String(wish.seconds))}. {setText(wish, edgeSet('intro'), edgeSet('outro'))}
        </p>
        <MakeButton {...making} />
      </footer>
    </>
  );
}
