import { it, expect } from 'vitest';
import { parsePattern } from '../../src/parser/parse';
import { buildModel } from '../../src/geometry/pipeline';
const B = 'Rnd 1: 6 sc in MR (6)\nRnd 2: inc x6 (12)\nRnd 3: (sc, inc) x6 (18)\nRnds 4-6: sc around (18)\nRnd 7: (sc, dec) x6 (12)\nRnd 8: dec x6 (6)\nFasten off.';
for (const note of ['The bear is about 20 cm tall. Insert the eyes later.', 'It is 12 cm wide. In the end, stuff it.']) {
  it(`prose "${note}" does not zero the stitch size`, () => {
    const p = parsePattern('Bear\n' + note + '\n' + B);
    for (const m of [p.materials.finishedLength, p.materials.finishedWidth, p.materials.finishedDiameter]) if (m) expect(Number.isFinite(m.value)).toBe(true);
    const { sizing } = buildModel(p, { tension: 'normal' });
    expect(sizing.w).toBeGreaterThan(1);
    expect(sizing.h).toBeGreaterThan(1);
  });
}
it('finished size with an unreadable main piece falls back instead of Infinity', () => {
  const { sizing } = buildModel(parsePattern('Diameter: 5 cm\nRnd 1: foo bar\nRnd 2: baz'), { tension: 'normal' });
  expect(Number.isFinite(sizing.w)).toBe(true);
});
it('a real finished size still fits', () => {
  const { sizing } = buildModel(parsePattern('Height: 10 cm\nDiameter: 6 cm\n' + B), { tension: 'normal' });
  expect(sizing.source).toMatch(/fitted/);
});
