import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyGrade, gradeTable, isNeutral, NO_ADJUST, TABLE_SIZE } from './grade.ts';
import type { ColorAdjust, Look, Rgb } from './grade.ts';

interface Row {
  clip: Partial<ColorAdjust>;
  clip_look: Look;
  film_look: Look;
  strength: number;
  out: Rgb[];
}

const kept = JSON.parse(readFileSync(new URL('./grade.vectors.json', import.meta.url), 'utf8')) as {
  colours: Rgb[];
  rows: Row[];
};

test('the live preview has the colours of the export', () => {
  assert.ok(kept.rows.length >= 18);
  for (const row of kept.rows) {
    const grade = {
      clip: { ...NO_ADJUST, ...row.clip },
      clipLook: row.clip_look,
      film: NO_ADJUST,
      filmLook: row.film_look,
      strength: row.strength,
    };
    kept.colours.forEach((colour, i) => {
      applyGrade(colour, grade).forEach((value, channel) => {
        const wanted = row.out[i]![channel]! / 10_000;
        assert.ok(
          Math.abs(value - wanted) < 0.0006,
          `${row.film_look} colour ${i} channel ${channel}: ${value} instead of ${wanted}`,
        );
      });
    });
  }
});

test('an untouched picture has an untouched table', () => {
  const plain = { clip: NO_ADJUST, clipLook: 'none', film: NO_ADJUST, filmLook: 'none', strength: 100 } as const;
  assert.ok(isNeutral(plain));
  const table = gradeTable(plain);
  assert.equal(table.length, TABLE_SIZE ** 3 * 4);
  assert.deepEqual([...table.slice(0, 4)], [0, 0, 0, 255]);
  assert.deepEqual([...table.slice(-4)], [255, 255, 255, 255]);
});
