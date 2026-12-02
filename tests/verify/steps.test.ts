import { it, expect } from 'vitest';
import { parsePattern } from '../../src/parser/parse';
const T = 'Head\nRnd 1: 6 sc in MR (6)\nRnd 2: inc x6 (12)\nRnds 3-6: sc around (12)\nRnd 7: dec x6 (6)\nFasten off.\nEar (make 2)\nRnd 1: 6 sc in MR (6)\nRnd 2: sc around (6)\nFasten off, leaving a long tail.\nAssembly\n1. Stuff the head firmly.\n2. Sew the ears to the head between Rnds 3 and 5.';
it('numbered assembly steps are read as assembly, not as rounds of a new piece', () => {
  const p = parsePattern(T);
  expect(p.pieces.map((q) => q.name)).toEqual(['Head', 'Ear']);
  expect(p.seams).toHaveLength(1);
  expect(p.seams[0]).toMatchObject({ rowA: 3, rowB: 5 });
  expect(p.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
});
it('"1. 6 sc in MR (6)" numbered rounds still work', () => {
  const p = parsePattern('1. 6 sc in MR (6)\n2. inc x6 (12)');
  expect(p.pieces[0].rows.map((r) => r.computedCount)).toEqual([6, 12]);
});
