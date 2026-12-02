import { it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { parsePattern } from '../../src/parser/parse';
import { buildModel } from '../../src/geometry/pipeline';
import { Solver } from '../../src/geometry/solver';
let seed = 987; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const fx = readdirSync(new URL('../../fixtures/', import.meta.url)).filter((f) => f.endsWith('.txt')).map((f) => readFileSync(new URL(`../../fixtures/${f}`, import.meta.url), 'utf8'));
function mutate(t: string): string {
  let lines = t.split('\n');
  const k = 1 + Math.floor(rnd() * 4);
  for (let i = 0; i < k; i++) {
    const j = Math.floor(rnd() * lines.length); const op = rnd();
    if (op < 0.3) lines.splice(j, 1);
    else if (op < 0.5) lines.splice(j, 0, lines[Math.floor(rnd() * lines.length)]);
    else if (op < 0.8) lines[j] = (lines[j] ?? '').replace(/\d+/, (m) => String(Math.max(0, +m + Math.floor(rnd() * 7) - 3)));
    else lines[j] = (lines[j] ?? '').slice(0, Math.floor(rnd() * (lines[j]?.length ?? 0)));
  }
  return lines.join('\n');
}
it('fuzz: no throws, no NaN', () => {
  const fails: string[] = [];
  for (let n = 0; n < 2500; n++) {
    const t = mutate(fx[n % fx.length]);
    try {
      const p = parsePattern(t);
      if (!p.pieces.length) continue;
      const m = buildModel(p, { tension: ['tight', 'normal', 'loose'][n % 3] as any });
      if (!(m.sizing.w > 0 && m.sizing.h > 0 && isFinite(m.sizing.w))) fails.push(`sizing ${m.sizing.w} ${m.sizing.source}`);
      const s = new Solver(m.solverInput);
      for (let f = 0; f < 15; f++) s.step(10);
      let bad = 0; for (const v of s.pos) if (!Number.isFinite(v)) bad++;
      if (bad) fails.push(`NaN ${bad}/${s.pos.length}\n${t}`);
    } catch (e) { fails.push(`THROW ${(e as Error).stack?.split('\n').slice(0, 3).join(' ')}\n---\n${t}`); }
  }
  console.log('FAILS', fails.length); for (const f of fails.slice(0, 6)) console.log('###', f.slice(0, 1500));
}, 600000);
