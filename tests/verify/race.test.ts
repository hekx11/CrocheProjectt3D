import { it, expect } from 'vitest';
import { parsePattern } from '../../src/parser/parse';
import { buildModel } from '../../src/geometry/pipeline';
import { Solver } from '../../src/geometry/solver';

// Mirrors main.ts rememberPositions(): model = the NEW model, lastPos = a frame of the OLD (smaller) model,
// which happens when the user edits again before the first frame of the new job arrives.
const small = 'Rnd 1: 6 sc in MR (6)\nRnd 2: inc x6 (12)';
const big = 'Rnd 1: 6 sc in MR (6)\nRnd 2: inc x6 (12)\nRnd 3: (sc, inc) x6 (18)\nRnds 4-8: sc around (18)';
it('stale lastPos from a previous job poisons the warm start with NaN', () => {
  const a = buildModel(parsePattern(small), { tension: 'normal' });
  const s = new Solver(a.solverInput); for (let i = 0; i < 20; i++) s.step(10);
  const lastPos = s.pos.slice(); // last frame of job A
  const b = buildModel(parsePattern(big), { tension: 'normal' }); // job B posted, no frame yet
  // user types again: rebuild() -> rememberPositions() with model=b, lastPos=A's frame
  const warm = new Map<string, [number, number, number]>();
  for (const n of b.graph.nodes) warm.set(n.key, [lastPos[n.id * 3], lastPos[n.id * 3 + 1], lastPos[n.id * 3 + 2]]);
  const c = buildModel(parsePattern(big + '\nRnd 9: sc around (18)'), { tension: 'normal' }, warm);
  let bad = 0; for (const v of c.solverInput.pos) if (!Number.isFinite(v)) bad++;
  const s2 = new Solver(c.solverInput); for (let i = 0; i < 50; i++) s2.step(10);
  let bad2 = 0; for (const v of s2.pos) if (!Number.isFinite(v)) bad2++;
  console.log('nonfinite seed', bad, 'after solve', bad2, 'of', s2.pos.length);
  expect(bad).toBe(0);
});
