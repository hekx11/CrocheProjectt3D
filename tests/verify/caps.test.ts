import { it, expect } from 'vitest';
import { parsePattern } from '../../src/parser/parse';
import { buildModel } from '../../src/geometry/pipeline';
const timed = (t: string, build = false) => { const t0 = Date.now(); const p = parsePattern(t); if (build) buildModel(p, { tension: 'normal' }); return Date.now() - t0; };
it('huge "x N" repeat does not hang', () => expect(timed('Rnd 1: 6 sc in MR (6)\nRnd 2: (sc, inc) x 9999999999 (12)')).toBeLessThan(3000), 20000);
it('huge count into the ring does not hang', () => expect(timed('Rnd 1: 99999999 sc in MR (6)')).toBeLessThan(3000), 20000);
it('huge row range does not throw', () => expect(() => parsePattern('Rnd 1: 6 sc in MR (6)\nRnds 2-200000: sc around (6)')).not.toThrow(), 20000);
it('huge foundation chain does not hang the graph', () => expect(timed('Ch 99999999.\nRow 1: sc across (5)', true)).toBeLessThan(5000), 20000);
it('huge quantity does not hang the graph', () => expect(timed('Toy\nEar (make 100000)\nRnd 1: 6 sc in MR (6)', true)).toBeLessThan(5000), 20000);
