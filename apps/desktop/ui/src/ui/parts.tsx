// Small pieces every screen shares.

import { useEffect, useRef } from 'react';
import type { ButtonHTMLAttributes, ReactNode, Ref } from 'react';
import { Star } from 'lucide-react';
import { applyGrade, NO_ADJUST } from '../player/grade.ts';
import type { Look } from '../player/grade.ts';

type Tone = 'plain' | 'main' | 'ai' | 'quiet';

export function Button({
  tone = 'plain',
  icon,
  children,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: Tone; icon?: ReactNode; ref?: Ref<HTMLButtonElement> }) {
  return (
    <button type="button" className={`button ${tone} ${className}`} {...rest}>
      {icon}
      {children && <span>{children}</span>}
    </button>
  );
}

/** A button with only an icon; its name is read aloud and shown on hover. */
export function IconButton({
  name,
  children,
  active = false,
  className = '',
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { name: string; active?: boolean }) {
  return (
    <button
      type="button"
      className={`icon-button ${active ? 'active' : ''} ${className}`}
      aria-label={name}
      title={name}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Segment<T extends string>({
  label,
  value,
  options,
  onChange,
  big = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; text: string; title?: string }[];
  onChange: (value: T) => void;
  big?: boolean;
}) {
  return (
    <div className={`segment ${big ? 'big' : ''}`} role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          title={o.title}
          onClick={() => onChange(o.value)}
        >
          {o.text}
        </button>
      ))}
    </div>
  );
}

export function Slider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = '',
  neutral = 0,
  text,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  /** Double click returns here. */
  neutral?: number;
  /** How the value reads, when a number with a unit does not say it. */
  text?: (value: number) => string;
  onChange: (value: number) => void;
}) {
  const part = (v: number) => ((v - min) / (max - min)) * 100;
  const from = Math.min(part(value), part(Math.max(min, neutral)));
  const to = Math.max(part(value), part(Math.max(min, neutral)));
  return (
    <label className="slider" onDoubleClick={() => onChange(neutral)}>
      <span>{label}</span>
      <output className={value === neutral ? 'rest' : ''}>
        {text ? text(value) : `${value > 0 && min < 0 ? '+' : ''}${String(value).replace('.', ',')}${unit}`}
      </output>
      <span className="slider-track">
        <i style={{ left: `${from}%`, width: `${to - from}%` }} />
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          aria-label={label}
          aria-valuetext={text?.(value)}
          onChange={(e) => onChange(Number(e.target.value))}
        />
      </span>
    </label>
  );
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span>{label}</span>
      {children}
    </div>
  );
}

export function Pick<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; text: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.text}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Stars({ value, onChange }: { value: number; onChange?: (value: number) => void }) {
  if (!onChange) {
    if (value === 0) return null;
    return (
      <span className="stars" role="img" aria-label={`${value} z 5`}>
        {Array.from({ length: value }, (_, i) => (
          <Star key={i} />
        ))}
      </span>
    );
  }
  return (
    <span className="stars choose" role="radiogroup" aria-label="Hodnotenie">
      {[1, 2, 3, 4, 5].map((n) => (
        <button
          key={n}
          type="button"
          role="radio"
          aria-checked={n === value}
          aria-label={`${n} z 5`}
          className={n <= value ? 'on' : ''}
          onClick={(e) => {
            e.stopPropagation();
            if (n !== value) onChange(n);
          }}
        >
          <Star />
        </button>
      ))}
    </span>
  );
}

/** A picture in the colours of a look, computed like the film itself. */
export function Graded({
  src,
  look,
  strength = 100,
  width = 176,
  height = 99,
}: {
  src: string | undefined;
  look: Look;
  strength?: number;
  width?: number;
  height?: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!src) return;
    let gone = false;
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => {
      const context = canvas.current?.getContext('2d', { willReadFrequently: true });
      if (gone || !context) return;
      context.drawImage(image, 0, 0, width, height);
      if (look === 'none') return;
      const pixels = context.getImageData(0, 0, width, height);
      const { data } = pixels;
      const grade = { clip: NO_ADJUST, clipLook: 'none', film: NO_ADJUST, filmLook: look, strength } as const;
      for (let i = 0; i < data.length; i += 4) {
        const c = applyGrade([data[i]! / 255, data[i + 1]! / 255, data[i + 2]! / 255], grade);
        data[i] = c[0] * 255;
        data[i + 1] = c[1] * 255;
        data[i + 2] = c[2] * 255;
      }
      context.putImageData(pixels, 0, 0);
    };
    image.src = src;
    return () => {
      gone = true;
    };
  }, [src, look, strength, width, height]);
  return <canvas ref={canvas} width={width} height={height} className="graded" aria-hidden="true" />;
}
