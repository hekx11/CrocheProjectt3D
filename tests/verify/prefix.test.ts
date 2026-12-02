import { it, expect } from 'vitest';
import { parsePattern } from '../../src/parser/parse';
it('a count written before the repeat: "6x inc", "6 x (sc, inc)"', () => {
  for (const [r, n] of [['6x inc', 12], ['6 x inc', 12], ['3 x (sc, inc)', 9], ['3x [sc, inc]', 9]] as const) {
    const p = parsePattern(`Rnd 1: 6 sc in MR (6)\nRnd 2: ${r} (${n})`);
    expect([r, p.pieces[0].rows[1].computedCount, p.pieces[0].rows[1].status]).toEqual([r, n, 'ok']);
  }
});
