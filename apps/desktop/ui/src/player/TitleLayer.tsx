import { Fragment, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds } from '../film/model.ts';
import type { Title, TitleAnimation, TitlePlace, TitleStyle } from '../film/model.ts';
import { COLORS, FONTS, PLACE_SPOTS } from '../film/titles.ts';
import { arrivalAt, partsOf } from './arrive.ts';
import { useFrame } from './clock.ts';

// The same faces as in `crates/aero-render/src/titles.rs`, on a canvas 1920
// wide. Subtitle files measure letters by their full height, CSS by the em
// square; `em` is the font's own ratio of the two. Some fonts have two sets of
// heights: `drop` is how much lower, in ems, the export puts their letters.
const FACES: Record<
  TitleStyle,
  { font: string; em: number; drop: number; size: number; spacing: number; letter: number; capitals: boolean; fade: [number, number] }
> = {
  cinematic: { font: 'Marcellus', em: 0.7975, drop: 0, size: 96, spacing: 22, letter: 0.7, capitals: true, fade: [1100, 900] },
  elegant: { font: 'Gilda Display', em: 0.7819, drop: 0.046, size: 112, spacing: 2, letter: 0.52, capitals: false, fade: [900, 800] },
  bold: { font: 'Bebas Neue', em: 0.7692, drop: 0, size: 210, spacing: 6, letter: 0.4, capitals: true, fade: [120, 220] },
  caption: { font: 'Barlow', em: 0.7348, drop: 0.032, size: 46, spacing: 1, letter: 0.52, capitals: false, fade: [450, 400] },
};

type Letter = Pick<Title, 'style' | 'font' | 'size'>;

/** How large the em square of a font is inside the height a subtitle file
 * measures. Known fonts are written down; for others the browser is asked. */
const measured = new Map<string, number>();
function emOf(font: string): number {
  const known = FONTS[font]?.em ?? measured.get(font);
  if (known !== undefined) return known;
  const pen = document.createElement('canvas').getContext('2d');
  if (!pen) return 0.8;
  pen.font = `100px "${font}"`;
  const size = pen.measureText('H');
  const em = 100 / (size.fontBoundingBoxAscent + size.fontBoundingBoxDescent);
  measured.set(font, em);
  return em;
}

/** The face with the font and the size the person chose, as in the export. */
function faceOf({ style, font, size }: Letter) {
  const usual = FACES[style];
  const part = size / 100;
  if (!font) return { ...usual, size: usual.size * part, spacing: usual.spacing * part };
  const { scale, letter } = FONTS[font] ?? { scale: 100, letter: 560 };
  return { ...usual, font, em: emOf(font), drop: FONTS[font]?.drop ?? 0, size: (usual.size * part * scale) / 100, spacing: 2, letter: letter / 1000, capitals: false };
}

const wide = (pixels: number) => `${(pixels / 1920) * 100}cqw`;
/** The dark glow under a line this tall, as the export draws it: a wide soft
 * outline. */
const glow = (size: number): CSSProperties => ({
  WebkitTextStroke: `${wide(size * 0.6)} rgb(0 0 0 / 46%)`,
  filter: `blur(${wide(Math.min(60, size * 0.3) * 0.85)})`,
});

const between = (value: number) => Math.max(0, Math.min(1, value));

/** The cursor of a typed title. It takes no room, so the letters stay where
 * they are. */
const Cursor = ({ size, spacing }: { size: number; spacing: number }) => (
  <i className="title-cursor">
    <b
      style={{
        left: wide(Math.max(0, size * 0.06 - spacing)),
        width: wide(Math.max(3, Math.floor(size * 0.05))),
        height: wide(size * 0.66),
        bottom: wide(-size * 0.07),
      }}
    />
  </i>
);

/** The letters of an animation the person chose. */
function Letters({
  text,
  animation,
  size,
  spacing,
  at,
  length,
}: {
  text: string;
  animation: TitleAnimation;
  size: number;
  spacing: number;
  at: number;
  length: number;
}) {
  const parts = partsOf(text, animation);
  const now = arrivalAt(animation, parts.length, at, length);
  const p = between(at / now.ready);
  const style: CSSProperties = {};
  let frame: CSSProperties = {};
  if (p < 1) {
    if (animation === 'focus') {
      style.opacity = between(at / ((now.ready * 2) / 3));
      style.filter = `blur(${wide(Math.min(60, size / 4) * 0.85 * (1 - p ** 0.6))})`;
    } else if (animation === 'slam') {
      style.opacity = between(at / (now.ready / 3));
      style.transform = `scale(${1 + 0.6 * (1 - p ** 0.3)})`;
    } else if (animation === 'rise') {
      style.transform = `translateY(${105 * (1 - p) ** 3}%)`;
      frame = { clipPath: 'inset(-20% -10% -5%)' };
    } else if (animation === 'wipe') {
      const edge = -5 + 115 * p ** 0.7;
      style.maskImage = `linear-gradient(90deg, #000 ${edge - 5}%, transparent ${edge}%)`;
    }
  }
  return (
    <>
      <i className="title-halo" style={{ ...glow(size), opacity: now.halo }}>
        {text}
      </i>
      <i className="title-frame" style={frame}>
        <i className="title-letters" style={style}>
          {parts.length === 1 && animation !== 'typing'
            ? text
            : parts.map((letter, i) => (
                <Fragment key={i}>
                  <i style={{ opacity: now.parts[i] }}>{letter}</i>
                  {now.cursor === i && <Cursor size={size} spacing={spacing} />}
                </Fragment>
              ))}
        </i>
      </i>
    </>
  );
}

/** By which point the main line is held. */
const PLACES: Record<TitlePlace, { hold: string; origin: string }> = {
  center: { hold: 'translate(-50%, -50%)', origin: 'center' },
  lower_center: { hold: 'translate(-50%, -100%)', origin: 'bottom' },
  lower_left: { hold: 'translateY(-100%)', origin: 'left bottom' },
  upper_left: { hold: 'none', origin: 'left top' },
};

type Shown = Letter & Pick<Title, 'text' | 'subtitle' | 'place' | 'spot' | 'animation' | 'color'>;

function TitleView({ title, at, length, id }: { title: Shown; at: number; length: number; id?: string }) {
  const face = faceOf(title);
  const text = face.capitals ? title.text.toLocaleUpperCase('sk') : title.text;
  const width = Math.max(1, text.length) * (face.size * face.letter + face.spacing);
  const shrink = Math.min(1, (1920 * 0.82) / width);
  const size = Math.max(16, face.size * shrink);
  const caption = title.style === 'caption';
  const part = title.size / 100;
  const usualSub = (caption ? 32 : Math.min(46, Math.max(30, (size * 0.36) / part))) * part;
  const subSpace = caption ? 1 : 6;
  const subWidth = Math.max(1, title.subtitle.length) * (usualSub * 0.52 + subSpace);
  const subSize = Math.max(16, usualSub * Math.min(1, (1920 * 0.82) / subWidth));
  const fadeIn = Math.min(face.fade[0], length / 3);
  const fadeOut = Math.min(face.fade[1], length / 3);
  const leaving = (length - at) / fadeOut;
  const letters: CSSProperties = {
    fontFamily: `"${face.font}"`,
    fontSize: wide(size * face.em),
    lineHeight: wide(size),
    letterSpacing: wide(face.spacing * shrink),
    color: COLORS.find((c) => c.value === title.color)?.css,
  };
  const own = title.animation === 'own';
  const place = PLACES[title.place];
  const { x, y } = title.spot ?? PLACE_SPOTS[title.place];
  /** Below the point that holds the main line. */
  const below = { center: size * 0.62 + subSize, lower_center: subSize + 14, lower_left: subSize + 14, upper_left: size + 10 }[title.place];
  const held = (lower: number): CSSProperties => ({
    left: `${x / 100}%`,
    top: `calc(${y / 100}% + ${wide(lower)})`,
    transform: place.hold,
  });
  letters.transformOrigin = place.origin;
  let late = fadeIn / 2;
  if (own) {
    const drift = title.style === 'cinematic' ? 1 + (at / length) * 0.34 : 1;
    const push = title.style === 'bold' ? 1 + 0.12 * Math.max(0, 1 - at / 420) ** 2 : 1;
    const slide = Math.max(0, 1 - at / (fadeIn * 2));
    const offset =
      title.style === 'elegant' ? `0, ${wide(16 * slide)}` : title.style === 'caption' ? `${wide(-24 * slide)}, 0` : '0, 0';
    letters.letterSpacing = wide(face.spacing * shrink * drift);
    letters.transform = `translate(${offset}) scale(${push})`;
  } else {
    const parts = partsOf(text, title.animation).length;
    late = arrivalAt(title.animation, parts, at, length).ready * 0.75;
  }
  return (
    <div className="title-place" data-title={id} style={{ opacity: between(own ? Math.min(at / fadeIn, leaving) : leaving) }}>
      <div style={held(size * face.em * face.drop)}>
        <strong style={letters}>
          {own ? (
            <>
              <i className="title-halo" style={glow(size)}>
                {text}
              </i>
              <i className="title-letters">{text}</i>
            </>
          ) : (
            <Letters text={text} animation={title.animation} size={size} spacing={face.spacing * shrink} at={at} length={length} />
          )}
        </strong>
      </div>
      {title.subtitle && (
        <div style={held(below + subSize * FACES.caption.em * FACES.caption.drop)}>
          <span
            style={{
              fontSize: wide(subSize * FACES.caption.em),
              lineHeight: wide(subSize),
              letterSpacing: wide(subSpace),
              opacity: between((at - late) / fadeIn),
            }}
          >
            <i className="title-halo" style={glow(subSize)}>
              {title.subtitle}
            </i>
            <i className="title-letters">{title.subtitle}</i>
          </span>
        </div>
      )}
    </div>
  );
}

export function TitleLayer() {
  const { film, clock } = useFilm();
  const frame = useFrame(clock);
  return (
    <div className="titles" aria-hidden="true">
      {film.titles
        .filter((t) => t.decor === 'none' && frame >= t.at && frame < t.at + t.frames)
        .map((t) => (
          <TitleView
            key={t.id}
            id={t.id}
            title={t}
            at={milliseconds(frame - t.at, film.rate)}
            length={milliseconds(t.frames, film.rate)}
          />
        ))}
    </div>
  );
}

const SAMPLE = 2600;
/** Letters on a button are at most this tall. */
const SAMPLE_LETTERS: Record<TitleStyle, number> = { cinematic: 20, elegant: 24, bold: 29, caption: 20 };

/** Canvas width at which the text fits a button. */
function sampleWidth(text: string, style: TitleStyle, font: string): number {
  const face = faceOf({ style, font, size: 100 });
  const long = text.length * (face.size * face.letter + face.spacing);
  return Math.min((SAMPLE_LETTERS[style] / FACES[style].size) * 1920, (112 / long) * 1920);
}

/** A title on a button: it stands still, and moves while `moving`. */
export function TitleSample({
  text,
  style,
  font = '',
  animation,
  moving,
}: {
  text: string;
  style: TitleStyle;
  font?: string;
  animation: TitleAnimation;
  moving: boolean;
}) {
  const [at, setAt] = useState(SAMPLE / 2);
  const start = useRef(0);
  useEffect(() => {
    if (!moving) return;
    start.current = performance.now();
    let next = 0;
    const draw = () => {
      setAt((performance.now() - start.current) % SAMPLE);
      next = requestAnimationFrame(draw);
    };
    next = requestAnimationFrame(draw);
    return () => {
      cancelAnimationFrame(next);
      setAt(SAMPLE / 2);
    };
  }, [moving]);
  return (
    <div className="title-sample" aria-hidden="true">
      <div style={{ width: sampleWidth(text, style, font) }}>
        <TitleView title={{ text, style, font, animation, place: 'center', spot: null, subtitle: '', size: 100, color: 'white' }} at={at} length={SAMPLE} />
      </div>
    </div>
  );
}
