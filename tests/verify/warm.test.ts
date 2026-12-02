import { it, expect } from 'vitest';
import { parsePattern } from '../../src/parser/parse';
import { buildModel } from '../../src/geometry/pipeline';

const T = 'Doll\nArm\nRnd 1: 6 sc in MR (6)\nRnds 2-4: sc around (6)\nFasten off.\nBody\nRnd 1: 6 sc in MR (6)\nRnd 2: inc x6 (12)\nRnds 3-6: sc around (12)\nFasten off.\nArm\nRnd 1: 6 sc in MR (6)\nRnds 2-4: sc around (6)\nFasten off.';
it('node keys are unique (warm start can tell pieces apart)', () => {
  const m = buildModel(parsePattern(T), { tension: 'normal' });
  const keys = m.graph.nodes.map((n) => n.key);
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  expect(dup).toEqual([]);
});
