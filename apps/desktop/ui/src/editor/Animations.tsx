import { useState } from 'react';
import type { TitleAnimation, TitleStyle } from '../film/model.ts';
import { titleAnimations } from '../i18n/sk.ts';
import { TitleSample } from '../player/TitleLayer.tsx';

const ALL = Object.keys(titleAnimations) as TitleAnimation[];

/** Each way for letters to arrive, shown by its own name. */
export function Animations({
  style,
  font = '',
  value,
  disabled = false,
  onChoose,
}: {
  style: TitleStyle;
  font?: string;
  value: TitleAnimation | null;
  disabled?: boolean;
  onChoose: (animation: TitleAnimation) => void;
}) {
  const [moving, setMoving] = useState<TitleAnimation | null>(null);
  return (
    <div className="animations" role="group" aria-label="Animácia nápisu">
      {ALL.map((one) => (
        <button
          key={one}
          type="button"
          aria-label={titleAnimations[one]}
          aria-pressed={one === value}
          disabled={disabled}
          onClick={() => onChoose(one)}
          onPointerEnter={() => setMoving(one)}
          onPointerLeave={() => setMoving(null)}
          onFocus={() => setMoving(one)}
          onBlur={() => setMoving(null)}
        >
          <TitleSample text={titleAnimations[one]} style={style} font={font} animation={one} moving={moving === one} />
        </button>
      ))}
    </div>
  );
}
