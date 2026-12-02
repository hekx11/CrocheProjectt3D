import { describe, expect, it } from 'vitest';
import { existsSync, readFileSync } from 'node:fs';
import { layoutPages } from '../src/pdf/layout';
import { parsePattern } from '../src/parser/parse';

const pdf = new URL('../fixtures/private/lil-big-cig.pdf', import.meta.url);

describe('PDF layout', () => {
  it('pairs a row-number column with its instructions', () => {
    const run = (str: string, x: number, y: number, size = 12) => ({ str, x, y, w: str.length * 6, size });
    const page = {
      width: 612, height: 792,
      runs: [
        run('My Pattern', 72, 60, 30),
        run('Body', 250, 120, 14),
        run('1', 120, 150), run('6 sc in MR', 200, 150),
        run('2', 120, 180), run('inc x6 [12]', 200, 180),
        run('3 - 5', 114, 210), run('sc around [12]', 200, 210),
      ],
    };
    const r = layoutPages([page]);
    expect(r.text).toContain('Rnd 1: 6 sc in MR');
    expect(r.text).toContain('Rnds 3-5: sc around [12]');
    expect(r.rows).toBe(3);
  });

  const run = (str: string, x: number, y: number, size = 12) => ({ str, x, y, w: str.length * 6, size });
  const rowsPage = (head: string, footer = true) => ({
    width: 612, height: 792,
    runs: [
      run(head, 72, 100, 16),
      run('Rnd 1: 6 sc in MR (6)', 72, 140), run('Rnd 2: inc around (12)', 72, 160), run('Rnd 3: sc around (12)', 72, 180),
      ...(footer ? [run('Tiny Pattern - for personal projects', 72, 770, 8)] : []),
    ],
  });

  it('keeps the same rows on several pages and strips only margin headers', () => {
    const r = layoutPages([rowsPage('Ears'), rowsPage('Arms'), rowsPage('Legs')]);
    expect(r.text.match(/Rnd 1: 6 sc in MR/g)).toHaveLength(3);
    expect(r.text).toContain('Arms');
    expect(r.text).not.toContain('personal projects');
  });

  it('keeps prose when no rows are labelled', () => {
    const r = layoutPages([{ width: 612, height: 792, runs: [
      run('Quick Coaster', 72, 60, 24),
      run('Make a magic ring and work 8 hdc into it.', 72, 120),
      run('Join and fasten off.', 72, 140),
    ] }]);
    expect(r.text).toContain('Make a magic ring and work 8 hdc into it.');
    expect(r.warnings.join()).toMatch(/No numbered rows/);
  });

  it('keeps a part heading that follows an abbreviations list', () => {
    const r = layoutPages([{ width: 612, height: 792, runs: [
      run('Little Mouse', 72, 60, 24),
      run('Abbreviations', 72, 100), run('sc single crochet', 72, 120), run('inc increase', 72, 140),
      run('Body', 72, 180),
      run('Rnd 1: 6 sc in MR (6)', 72, 200), run('Rnd 2: inc around (12)', 72, 220),
    ] }]);
    expect(r.text).toMatch(/Body\nRnd 1: 6 sc in MR/);
  });

  it('reads two row-number tables side by side as two parts', () => {
    const t = (x: number) => [run('1', x, 150), run('6 sc in MR (6)', x + 30, 150), run('2', x, 170), run('inc x6 (12)', x + 30, 170), run('3', x, 190), run('sc around (12)', x + 30, 190)];
    const r = layoutPages([{ width: 612, height: 792, runs: [run('Two Tables', 72, 60, 24), run('Body', 72, 120, 14), run('Head', 330, 120, 14), ...t(72), ...t(330)] }]);
    expect(r.rows).toBe(6);
    expect(r.text).not.toMatch(/\(6\) 1/);
    expect(r.text.indexOf('Head')).toBeGreaterThan(r.text.lastIndexOf('Rnd 3', r.text.indexOf('Head')));
    expect(r.text).toMatch(/Head\nRnd 1: 6 sc in MR/);
  });

  it.skipIf(!existsSync(pdf))('imports Lil Big Cig end to end (private fixture)', async () => {
    const lib = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { readPdfRuns } = await import('../src/pdf/extract');
    const buf = readFileSync(pdf);
    const { pages } = await readPdfRuns(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), lib as any);
    const r = layoutPages(pages);
    const p = parsePattern(r.text);
    expect(p.pieces).toHaveLength(1);
    expect(p.pieces[0].rows).toHaveLength(47);
    expect(p.pieces[0].markers.map((m) => [m.kind, m.rowA])).toEqual([['safety-eyes', 23], ['embroidery', 22]]);
    expect(p.diagnostics.filter((d) => d.severity !== 'info')).toEqual([]);
  });
});
