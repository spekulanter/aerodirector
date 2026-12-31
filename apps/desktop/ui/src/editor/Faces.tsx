import { useState } from 'react';
import type { CSSProperties } from 'react';
import type { Title } from '../film/model.ts';
import { COLORS, FONTS, isFontName, THEMES } from '../film/titles.ts';
import type { Theme } from '../film/titles.ts';
import type { Thing } from '../film/trial.ts';
import { useThing } from '../ui/drag.tsx';

/** Its letters are about as tall as those of the other tiles. */
const themeFont = (font: string): CSSProperties | undefined =>
  font ? { fontFamily: `"${font}"`, fontSize: Math.round(((FONTS[font]?.scale ?? 100) * (FONTS[font]?.em ?? 0.8) * 20) / 100) } : undefined;

/** Whether this computer has the font: text in it is as wide as in no other. */
function hasFont(font: string): boolean {
  const pen = document.createElement('canvas').getContext('2d');
  if (!pen) return true;
  const width = (families: string) => {
    pen.font = `72px ${families}`;
    return pen.measureText('Letný deň mmmWWWiii 0123').width;
  };
  return ['monospace', 'serif'].some((other) => width(`"${font}", ${other}`) !== width(other));
}

/** The themes as buttons, each in its own font. */
export function Faces({
  value,
  only = THEMES,
  disabled = false,
  onChoose,
  thing,
}: {
  value?: Pick<Title, 'style' | 'font'>;
  only?: Theme[];
  disabled?: boolean;
  /** For a title that is there already. */
  onChoose?: (theme: Theme) => void;
  /** In the library: a new title in this font. */
  thing?: (theme: Theme) => Thing;
}) {
  const handle = useThing();
  return (
    <div className="faces" role={thing ? 'group' : 'radiogroup'} aria-label="Štýl písma">
      {only.map((theme) => (
        <button
          key={theme.id}
          type="button"
          {...(thing
            ? handle(thing(theme))
            : { role: 'radio', 'aria-checked': theme.style === value?.style && theme.font === value.font, onClick: () => onChoose?.(theme) })}
          className={theme.font ? 'face theme' : `face ${theme.style}`}
          style={themeFont(theme.font)}
          disabled={disabled}
        >
          {theme.name}
        </button>
      ))}
    </div>
  );
}

/** Any other font of this computer, by its name. */
export function OtherFont({ font, onChoose }: { font: string; onChoose: (font: string) => void }) {
  const own = font !== '' && !THEMES.some((t) => t.font === font);
  const [name, setName] = useState(own ? font : '');
  const [missing, setMissing] = useState(false);
  const choose = () => {
    const wanted = name.trim();
    if (!wanted || wanted === font) return;
    const there = isFontName(wanted) && hasFont(wanted);
    setMissing(!there);
    if (there) onChoose(wanted);
  };
  return (
    <details open={own}>
      <summary>Iné písmo z počítača</summary>
      <form
        className="other-font"
        onSubmit={(e) => {
          e.preventDefault();
          choose();
        }}
      >
        <input
          type="text"
          aria-label="Názov písma"
          maxLength={64}
          value={name}
          placeholder="napríklad Verdana"
          onChange={(e) => {
            setName(e.target.value);
            setMissing(false);
          }}
          onBlur={choose}
        />
      </form>
      <p className="hint">
        {missing
          ? 'Toto písmo v počítači nie je. Názov nájdeš v nastaveniach Windows v časti Písma.'
          : 'Napíš názov písma, ktoré máš nainštalované. Na inom počítači ho treba mať tiež.'}
      </p>
    </details>
  );
}

export function Colors({ value, onChange }: { value: Title['color']; onChange: (color: Title['color']) => void }) {
  return (
    <div className="colors" role="radiogroup" aria-label="Farba nápisu">
      {COLORS.map((color) => (
        <button
          key={color.value}
          type="button"
          role="radio"
          aria-checked={color.value === value}
          aria-label={color.name}
          title={color.name}
          style={{ background: color.css }}
          onClick={() => onChange(color.value)}
        />
      ))}
    </div>
  );
}
