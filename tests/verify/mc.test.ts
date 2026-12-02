import { it, expect } from 'vitest';
import { parsePattern } from '../../src/parser/parse';
it('"with MC" (main colour) after a heading does not start a new piece', () => {
  const p = parsePattern('Hat\nRnd 1: 6 sc in MR (6)\nRnd 2: inc x6 (12)\nRnd 3: (sc, inc) x6 (18)\nBrim\nRnd 4: with MC, sc around (18)\nRnd 5: sc around (18)');
  expect(p.pieces.length).toBe(1);
  expect(p.pieces[0].rows.map((r) => r.computedCount)).toEqual([6, 12, 18, 18, 18]);
});
it('"6 sc in MC" and "MC, 6 sc" still mean a magic circle', () => {
  for (const r1 of ['Rnd 1: 6 sc in MC (6)', 'Rnd 1: MC, 6 sc (6)']) {
    const p = parsePattern(r1 + '\nRnd 2: inc x6 (12)');
    expect(p.pieces[0].start.kind).toBe('magic-ring');
    expect(p.pieces[0].rows.map((r) => r.status)).toEqual(['ok', 'ok']);
  }
});
