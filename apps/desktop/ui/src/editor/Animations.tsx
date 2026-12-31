import { useState } from 'react';
import type { TitleAnimation, TitleStyle } from '../film/model.ts';
import { titleAnimations } from '../i18n/sk.ts';
import type { Thing } from '../film/trial.ts';
import { useThing } from '../ui/drag.tsx';
import { TitleSample } from '../player/TitleLayer.tsx';

const ALL = Object.keys(titleAnimations) as TitleAnimation[];

/** Each way for letters to arrive, shown by its own name. */
export function Animations({
  style,
  font = '',
  value,
  disabled = false,
  onChoose,
  thing,
}: {
  style: TitleStyle;
  font?: string;
  value?: TitleAnimation;
  disabled?: boolean;
  /** For a title that is there already. */
  onChoose?: (animation: TitleAnimation) => void;
  /** In the library: a new title that arrives like this. */
  thing?: (animation: TitleAnimation) => Thing;
}) {
  const handle = useThing();
  const [moving, setMoving] = useState<TitleAnimation | null>(null);
  return (
    <div className="animations" role="group" aria-label="Animácia nápisu">
      {ALL.map((one) => (
        <button
          key={one}
          type="button"
          aria-label={titleAnimations[one]}
          aria-pressed={thing ? undefined : one === value}
          disabled={disabled}
          {...(thing ? handle(thing(one)) : { onClick: () => onChoose?.(one) })}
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
