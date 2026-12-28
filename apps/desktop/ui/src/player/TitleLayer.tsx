import { useFilm } from '../film/FilmProvider.tsx';
import { milliseconds } from '../film/model.ts';
import type { Title, TitleStyle } from '../film/model.ts';
import { useFrame } from './clock.ts';

// The same faces as in `crates/aero-render/src/titles.rs`, on a canvas 1920
// wide. Subtitle files measure letters by their full height, CSS by the em
// square; `em` is the font's own ratio of the two.
const FACES: Record<
  TitleStyle,
  { font: string; em: number; size: number; spacing: number; letter: number; capitals: boolean; fade: [number, number] }
> = {
  cinematic: { font: 'Marcellus', em: 0.7975, size: 96, spacing: 22, letter: 0.7, capitals: true, fade: [1100, 900] },
  elegant: { font: 'Gilda Display', em: 0.7819, size: 112, spacing: 2, letter: 0.52, capitals: false, fade: [900, 800] },
  bold: { font: 'Bebas Neue', em: 0.7692, size: 210, spacing: 6, letter: 0.4, capitals: true, fade: [120, 220] },
  caption: { font: 'Barlow', em: 0.7348, size: 46, spacing: 1, letter: 0.52, capitals: false, fade: [450, 400] },
};

const wide = (pixels: number) => `${(pixels / 1920) * 100}cqw`;

function TitleView({ title, at, length }: { title: Title; at: number; length: number }) {
  const face = FACES[title.style];
  const text = face.capitals ? title.text.toLocaleUpperCase('sk') : title.text;
  const width = Math.max(1, text.length) * (face.size * face.letter + face.spacing);
  const shrink = Math.min(1, (1920 * 0.82) / width);
  const fadeIn = Math.min(face.fade[0], length / 3);
  const fadeOut = Math.min(face.fade[1], length / 3);
  const opacity = Math.max(0, Math.min(1, at / fadeIn, (length - at) / fadeOut));
  const late = Math.max(0, Math.min(1, (at - fadeIn / 2) / fadeIn, (length - at) / fadeOut));
  const drift = title.style === 'cinematic' ? 1 + (at / length) * 0.34 : 1;
  const push = title.style === 'bold' ? 1 + 0.12 * Math.max(0, 1 - at / 420) ** 2 : 1;
  const slide = Math.max(0, 1 - at / (fadeIn * 2));
  const offset =
    title.style === 'elegant' ? `0, ${wide(16 * slide)}` : title.style === 'caption' ? `${wide(-24 * slide)}, 0` : '0, 0';
  const size = Math.max(24, face.size * shrink);
  return (
    <div className={`title-place ${title.place}`} style={{ opacity }}>
      <div className="title-shade" />
      <strong
        style={{
          fontFamily: `"${face.font}"`,
          fontSize: wide(size * face.em),
          lineHeight: wide(size),
          letterSpacing: wide(face.spacing * shrink * drift),
          transform: `translate(${offset}) scale(${push})`,
        }}
      >
        {text}
      </strong>
      {title.subtitle && (
        <span
          style={{
            fontSize: wide((title.style === 'caption' ? 32 : Math.min(46, Math.max(30, size * 0.36))) * 0.7348),
            letterSpacing: wide(title.style === 'caption' ? 1 : 6),
            opacity: late,
          }}
        >
          {title.subtitle}
        </span>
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
        .filter((t) => frame >= t.at && frame < t.at + t.frames)
        .map((t) => (
          <TitleView
            key={t.id}
            title={t}
            at={milliseconds(frame - t.at, film.rate)}
            length={milliseconds(t.frames, film.rate)}
          />
        ))}
    </div>
  );
}
