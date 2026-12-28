import { useState } from 'react';
import type { MusicOrder } from '../ai/MusicWindow.tsx';
import type { DirectorState } from '../ai/Director.tsx';
import { Director } from '../ai/Director.tsx';
import { Segment } from '../ui/parts.tsx';
import { t } from '../i18n/sk.ts';
import { Inspector } from './Inspector.tsx';

/** The right side of the Studio: properties, or the director. */
export function Side({
  director,
  onCrew,
  onMusic,
}: {
  director: DirectorState;
  onCrew: () => void;
  onMusic: (order: MusicOrder) => void;
}) {
  const [side, setSide] = useState<'properties' | 'director'>('properties');
  return (
    <div className="studio-side">
      <Segment
        label="Pravý panel"
        value={side}
        onChange={setSide}
        options={[
          { value: 'properties', text: t.properties },
          { value: 'director', text: director.busy ? `${t.director} pracuje` : t.director },
        ]}
      />
      {side === 'properties' ? <Inspector onMusic={onMusic} /> : <Director director={director} onCrew={onCrew} />}
    </div>
  );
}
