import { it, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { parsePattern } from '../../src/parser/parse';
const counts = (t: string) => parsePattern(t).pieces.map((p) => p.rows.map((r) => `${r.computedCount}:${r.status}`));
it('"ch 1 and turn" is the turn, not a stitch the next row works into', () => {
  expect(counts('Ch 11.\nRow 1: sc in 2nd ch from hook and in each ch across, ch 1 and turn (10)\nRow 2: sc across, ch 1 and turn. (10)\nRow 3: sc across (10)'))
    .toEqual([['10:ok', '10:ok', '10:ok']]);
});
it('"join new yarn and sc around" keeps the stitches and is not a round join', () => {
  const p = parsePattern('Rnd 1: 6 sc in MR (6)\nRnd 2: inc x6 (12)\nRnd 3: join new yarn and sc in each st around (12)');
  const r = p.pieces[0].rows[2];
  expect(r.join).toBe(false);
  expect(r.stitchTypes).toEqual(Array(12).fill('sc'));
  expect(r.status).toBe('ok');
});
it('US hdc2tog / dc2tog are decreases', () => {
  expect(counts('Rnd 1: 6 sc in MR (6)\nRnd 2: inc x6 (12)\nRnd 3: (hdc, hdc2tog) x4 (8)\nRnd 4: dc2tog x4 (4)')).toEqual([['6:ok', '12:ok', '8:ok', '4:ok']]);
});
it('the terms named first win', () => {
  expect(parsePattern('This pattern uses US terms. A UK terms version is also available.\nRnd 1: 6 sc in MR (6)').terms).toBe('US');
  expect(parsePattern('Written in UK terms (US terms in brackets).\nRnd 1: 6 dc in MR (6)').terms).toBe('UK');
});
const strip = (p: ReturnType<typeof parsePattern>) => JSON.stringify({ pieces: p.pieces.map((q) => ({ n: q.name, q: q.quantity, c: q.construction, f: q.finish, s: q.stuffing, r: q.rows.map((r) => [r.label, r.computedCount, r.status, r.yarnId]) })), seams: p.seams.map((s) => [s.piece, s.host, s.hint, s.rowA, s.rowB]), d: p.diagnostics.map((d) => [d.line, d.code]), terms: p.terms });
for (const f of readdirSync(new URL('../../fixtures/', import.meta.url)).filter((f) => f.endsWith('.txt'))) {
  const t = readFileSync(new URL(`../../fixtures/${f}`, import.meta.url), 'utf8');
  it(`no-break spaces read like spaces: ${f}`, () => expect(strip(parsePattern(t.replace(/ /g, ' ')))).toBe(strip(parsePattern(t))));
}
