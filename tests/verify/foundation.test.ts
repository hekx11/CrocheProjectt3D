import { it, expect } from 'vitest';
import { parsePattern } from '../../src/parser/parse';

it('reads the usual first row worked along a starting chain', () => {
  const p = parsePattern('Row 1: ch 11, sc in 2nd ch from hook and each ch across (10)\nRow 2: ch 1, turn, sc across (10)');
  expect(p.pieces[0].rows[0].computedCount).toBe(10);
});
