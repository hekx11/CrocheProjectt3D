import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parsePattern } from '../src/parser/parse';
import { buildModel } from '../src/geometry/pipeline';
import { COLORS } from '../src/model/dictionary';
import { yarnsInUse } from '../src/ui/yarnColors';
import type { Pattern } from '../src/model/types';

// Original synthetic patterns only (docs: research on colour changes, section 7).

const fx = (name: string) => readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
const yarn = (p: Pattern, id: string) => p.materials.yarns.find((y) => y.id === id);
/** Each stitch's yarn in a row (1-based row index), as the 3D view gets it. */
const stitches = (p: Pattern, row: number, piece = 0) => {
  const r = p.pieces[piece].rows[row - 1];
  return r.stitchYarns ?? Array.from({ length: r.computedCount }, () => r.yarnId);
};
/** Run-length form: "cc×10 mc×20". */
const runs = (ys: string[]) => {
  const out: string[] = [];
  let i = 0;
  while (i < ys.length) {
    let j = i;
    while (j < ys.length && ys[j] === ys[i]) j++;
    out.push(`${ys[i]}×${j - i}`);
    i = j;
  }
  return out.join(' ');
};
const warnings = (p: Pattern) => p.diagnostics.filter((d) => d.severity !== 'info');

describe('yarn declarations with role names', () => {
  it('reads MC/CC with colours in brackets or after a colon', () => {
    const p = parsePattern(`Test\nMC (main colour): brown\nCC (contrast colour): cream\nRnd 1: With MC, 6 sc in MR (6)\n`);
    expect(yarn(p, 'mc')).toMatchObject({ label: 'MC', color: COLORS.brown, role: true });
    expect(yarn(p, 'cc')).toMatchObject({ label: 'CC', color: COLORS.cream });
  });

  it('reads numbered roles, several on one line', () => {
    const p = parsePattern(`Test\nYarn: C1 white, C2 red\nCC1: black\nCC2: blue\nRnd 1: 6 sc in MR (6)\n`);
    expect(yarn(p, 'c1')?.color).toBe(COLORS.white);
    expect(yarn(p, 'c2')?.color).toBe(COLORS.red);
    expect(yarn(p, 'cc1')?.color).toBe(COLORS.black);
    expect(yarn(p, 'cc2')?.color).toBe(COLORS.blue);
  });

  it('reads Color A..D, Colour A, Yarn A Black (pupil) and Color A (red)', () => {
    const p = parsePattern(`Test\nColour A (red)\nYarn B Green (iris)\nColor C: Cherry Red\nColor D\nRnd 1: 6 sc in MR (6)\n`);
    expect(yarn(p, 'color a')).toMatchObject({ label: 'Colour A', color: COLORS.red });
    expect(yarn(p, 'color b')).toMatchObject({ label: 'Yarn B', color: COLORS.green });
    expect(yarn(p, 'color c')?.color).toBe(COLORS.red);
    // "Yarn B Green" is the role, not a separate green yarn
    expect(yarn(p, 'green')).toBeUndefined();
  });

  it('gives roles without a colour distinct palette colours the user can change', () => {
    const p = parsePattern(`Test\nBody color: worsted weight (4)\nColor B: Color represents feet, tail, and ears.\nColor C\nRnd 1: 6 sc in MR (6)\n`);
    const ids = p.materials.yarns.map((y) => y.id);
    expect(ids).toEqual(['body color', 'color b', 'color c']);
    const colors = p.materials.yarns.map((y) => y.color);
    expect(new Set(colors).size).toBe(3);
    for (const c of colors) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(p.materials.weight).toBe(4);
    expect(p.lines.slice(1, 4).map((l) => l.kind)).toEqual(['material', 'material', 'material']);
    // the first role is the yarn the pattern starts in
    expect(p.pieces[0].rows[0].yarnId).toBe('body color');
  });
});

describe('colour changes between rows and pieces', () => {
  it('changes to a role on its own line: "Change to body color.", "Change to CC", "Chg to C2"', () => {
    const p = parsePattern(`Test\nBody color: tan\nColor B: pink\nCC: white\nC2: red
Rnd 1: 6 sc in MR (6)
Change to color B.
Rnd 2: inc x6 (12)
Change to body color.
Rnd 3: sc around (12)
Change to CC
Rnd 4: sc around (12)
Chg to C2
Rnd 5: sc around (12)
`);
    expect(p.pieces[0].rows.map((r) => r.yarnId)).toEqual(['body color', 'color b', 'body color', 'cc', 'c2']);
    expect(warnings(p)).toEqual([]);
  });

  it('starts a piece in a role: "In color B:", "Ears: Make in color B", "Back Feet: Make 2 in color B", "Tail: Start In color B, …"', () => {
    const p = parsePattern(`Critter\nBody color: tan\nColor B: pink

Body
Rnd 1: 6 sc in MR (6)
Rnd 2: inc x6 (12)
Fasten off.

Front legs: Make 2
In color B:
Rnd 1: 5 sc in MR (5)
Change to body color.
Rnd 2: sc around (5)
Fasten off.

Ears: Make in color B
Rnd 1: 6 sc in MR (6)
Fasten off.

Back Feet: Make 2 in color B
Rnd 1: 6 sc in MR (6)
Fasten off.

Back legs: In body color. Make 2
Rnd 1: 6 sc in MR (6)
Fasten off.

Tail: Start In color B, place a marker every 10 sts to keep track of rnds.
Rnd 1: 4 sc in MR (4)
Fasten off.
`);
    const by = (n: string) => p.pieces.find((q) => q.name === n)!;
    expect(p.pieces.map((q) => [q.name, q.quantity])).toEqual([['Body', 1], ['Front legs', 2], ['Ears', 1], ['Back Feet', 2], ['Back legs', 2], ['Tail', 1]]);
    expect(by('Body').rows[0].yarnId).toBe('body color');
    expect(by('Front legs').rows.map((r) => r.yarnId)).toEqual(['color b', 'body color']);
    expect(by('Ears').rows[0].yarnId).toBe('color b');
    expect(by('Back Feet').rows[0].yarnId).toBe('color b');
    expect(by('Back legs').rows[0].yarnId).toBe('body color');
    expect(by('Tail').rows[0].yarnId).toBe('color b');
  });

  it('reads a colour tag after the round label: "Rnd 3 (B):", "R2 (C2)"', () => {
    const p = parsePattern(`Test\nColor A: white\nColor B: red\nC2: blue
Rnd 1: 6 sc in MR (6)
R2 (C2) inc x6 (12)
Rnd 3 (B): (sc, inc) x6 (18)
`);
    expect(p.pieces[0].rows.map((r) => r.yarnId)).toEqual(['color a', 'c2', 'color b']);
    expect(p.pieces[0].rows.map((r) => r.computedCount)).toEqual([6, 12, 18]);
  });

  it('attaches a new colour: "attach white", "Attach Color B in any corner", and "fasten off A" does not end the piece', () => {
    const p = parsePattern(`Test\nColor A: yellow\nColor B: pink
Rnd 1: With A, 6 sc in MR. Fasten off A. (6)
Attach white.
Rnd 2: inc x6 (12)
Rnd 3: Attach Color B in any st, (sc, inc) x6 (18)
`);
    expect(p.pieces.length).toBe(1);
    expect(p.pieces[0].rows.map((r) => r.yarnId)).toEqual(['color a', 'white', 'color b']);
    expect(p.pieces[0].rows.map((r) => r.computedCount)).toEqual([6, 12, 18]);
  });

  it('changes "in last st" from the next round on', () => {
    const p = parsePattern(`Test
Rnd 1: In pink, 6 sc in MR (6)
Rnd 2: inc around, change to green in last st (12)
Rnd 3: (sc, inc) x6 (18)
`);
    expect(p.pieces[0].rows.map((r) => r.yarnId)).toEqual(['pink', 'pink', 'green']);
  });

  it('starts a round with a standing stitch in the new colour', () => {
    const p = parsePattern(`Test
Rnd 1: In pink, 6 sc in MR (6)
Rnd 2: Join white with a standing sc in any st, sc in same st, inc x5 (12)
`);
    const r = p.pieces[0].rows[1];
    expect(r.yarnId).toBe('white');
    expect(r.computedCount).toBe(12);
    expect(r.join).toBe(false);
  });
});

describe('colour changes in the middle of a round', () => {
  it('"With CC: inc x10; with MC: inc x6 (32)"', () => {
    const p = parsePattern(`Test\nMC: grey\nCC: white
Rnd 1: With MC, 8 sc in MR (8)
Rnd 2: inc x8 (16)
Rnd 3: With CC: inc x10; with MC: inc x6 (32)
`);
    expect(runs(stitches(p, 3))).toBe('cc×20 mc×12');
    expect(warnings(p)).toEqual([]);
  });

  it('"With red, 2 sc in next st, switching to white with the final YO of the second SC"', () => {
    const p = parsePattern(`Test
Rnd 1: In white, 8 sc in MR (8)
Rnd 2: *With red, 2 sc in next st, switching to white with the final YO of the second SC, 2 sc in next st; rep from * around (16)
`);
    expect(runs(stitches(p, 2))).toBe('red×2 white×2 red×2 white×2 red×2 white×2 red×2 white×2');
  });

  it('"(3 dc red, switch to white, 3 dc white) x8"', () => {
    const p = parsePattern(`Test
Rnd 1: In white, 12 dc in MR (12)
Rnd 2: (3 dc red, switch to white, 3 dc white) x4 (24)
`);
    // into the 12 dc of round 1: 3 dc into 3 stitches, in turn
    const p2 = parsePattern(`Test
Rnd 1: In white, 24 dc in MR (24)
Rnd 2: (3 dc red, switch to white, 3 dc white) x4 (24)
`);
    expect(runs(stitches(p2, 2))).toBe('red×3 white×3 red×3 white×3 red×3 white×3 red×3 white×3');
    expect(p.pieces[0].rows[1].stitchYarns?.filter((y) => y === 'red').length).toBe(12);
  });

  it('"sc in next 3 sts with A, sc in next st with B" and "(2 sc in red, sc in white) x6"', () => {
    const p = parsePattern(`Test\nColor A: blue\nColor B: yellow
Rnd 1: 6 sc in MR (6)
Rnd 2: inc x6 (12)
Rnd 3: (sc in next 3 sts with A, sc in next st with B) x3 (12)
`);
    expect(runs(stitches(p, 3))).toBe('color a×3 color b×1 color a×3 color b×1 color a×3 color b×1');
    const q = parsePattern(`Test
Rnd 1: 6 sc in MR (6)
Rnd 2: inc x6 (12)
Rnd 3: (sc, inc) x6 (18)
Rnd 4: (2 sc in red, sc in white) x6 (18)
`);
    expect(runs(stitches(q, 4))).toBe(Array.from({ length: 6 }, () => 'red×2 white×1').join(' '));
  });

  it('"drop A, pick up B" and "[A]" tags', () => {
    const p = parsePattern(`Test\nColor A: black\nColor B: white
Rnd 1: With A, 6 sc in MR (6)
Rnd 2: [A] inc x3, [B] inc x3 (12)
Rnd 3: 6 sc, drop A, pick up B, 6 sc (12)
`);
    expect(runs(stitches(p, 2))).toBe('color a×6 color b×6');
    expect(stitches(p, 3)).toEqual([...Array(6).fill('color b')].concat(Array(6).fill('color b')));
    const q = parsePattern(`Test\nColor A: black\nColor B: white
Rnd 1: With A, 6 sc in MR (6)
Rnd 2: inc x6 (12)
Rnd 3: with A: 6 sc, drop A, pick up B, 6 sc (12)
`);
    expect(runs(stitches(q, 3))).toBe('color a×6 color b×6');
  });

  it('carries each stitch\'s yarn into the 3D graph, and lists every yarn used for the picker', () => {
    const p = parsePattern(fx('colour-face-patch.txt'));
    const m = buildModel(p, { tension: 'normal' });
    const row6 = m.graph.nodes.filter((n) => n.row === 6 && !n.virtual);
    expect(row6.slice(0, 10).every((n) => n.yarn === 'cc' && n.color === yarn(p, 'cc')!.color)).toBe(true);
    expect(row6.slice(10).every((n) => n.yarn === 'mc' && n.color === yarn(p, 'mc')!.color)).toBe(true);
    expect(yarnsInUse(p).map((y) => y.id)).toEqual(['mc', 'cc']);
  });
});

describe('unknown colour roles', () => {
  it('warns on the line that names a role the materials never list, and still gives it a colour', () => {
    const text = fx('colour-banded-mouse.txt').replace('Band color: white\n', '');
    const p = parsePattern(text);
    const band = yarn(p, 'band color')!;
    expect(band).toBeTruthy();
    expect(band.color).toMatch(/^#[0-9a-f]{6}$/);
    expect(new Set(p.materials.yarns.map((y) => y.color)).size).toBe(p.materials.yarns.length);
    const w = warnings(p).filter((d) => d.code === 'unknown-yarn');
    expect(w.length).toBe(1);
    expect(text.split('\n')[w[0].line]).toBe('Change to band color.');
    expect(p.lines.some((l) => l.status === 'unreadable')).toBe(false);
    expect(p.pieces[0].rows[8].yarnId).toBe('band color');
  });

  it('does not read "a" or a magic circle "MC" as a yarn', () => {
    const p = parsePattern(`Test\nRnd 1: 6 sc in MC (6)\nRnd 2: join with a sl st, ch 1, inc x6, join (12)\n`);
    expect(p.pieces[0].rows.map((r) => r.computedCount)).toEqual([6, 12]);
    expect(p.materials.yarns.map((y) => y.id)).toEqual(['main']);
    expect(p.pieces[0].rows.every((r) => !r.stitchYarns)).toBe(true);
  });
});

describe('colour fixtures (research test patterns T1-T6)', () => {
  it('T1 peppermint: 8 wedges, half red and half white in every round, the boundary moving round', () => {
    const p = parsePattern(fx('colour-peppermint.txt'));
    expect(warnings(p)).toEqual([]);
    expect(p.pieces[0].rows.map((r) => r.computedCount)).toEqual([8, 16, 24, 32, 40, 48]);
    for (let k = 1; k <= 6; k++) {
      const ys = stitches(p, k);
      expect(ys.filter((y) => y === 'color a').length).toBe(4 * k);
      expect(ys.filter((y) => y === 'color b').length).toBe(4 * k);
    }
    expect(runs(stitches(p, 2))).toBe('color a×2 color b×2 color a×2 color b×2 color a×2 color b×2 color a×2 color b×2');
    // round 4 starts with 2 white stitches: the wedges lean round by one stitch a round (the swirl)
    expect(runs(stitches(p, 4)).startsWith('color b×2 color a×4 color b×4 ')).toBe(true);
    expect(yarn(p, 'color a')!.color).toBe(COLORS.red);
    expect(yarn(p, 'color b')!.color).toBe(COLORS.white);
  });

  it('T2 striped ball: red, one black round, then white', () => {
    const p = parsePattern(fx('colour-striped-ball.txt'));
    expect(warnings(p)).toEqual([]);
    const ys = p.pieces[0].rows.map((r) => r.yarnId);
    expect(ys).toEqual([...Array(7).fill('mc'), 'cc1', ...Array(6).fill('cc2')]);
    expect([yarn(p, 'mc')!.color, yarn(p, 'cc1')!.color, yarn(p, 'cc2')!.color]).toEqual([COLORS.red, COLORS.black, COLORS.white]);
    expect(p.pieces[0].finish).toBe('closed');
  });

  it('T3 face patch: sts 1-10 cream in rounds 6-10, everything else brown', () => {
    const p = parsePattern(fx('colour-face-patch.txt'));
    expect(warnings(p)).toEqual([]);
    for (let k = 1; k <= 14; k++) {
      const exp = k >= 6 && k <= 10 ? 'cc×10 mc×20' : `mc×${p.pieces[0].rows[k - 1].computedCount}`;
      expect(runs(stitches(p, k))).toBe(exp);
    }
    expect(p.pieces[0].finish).toBe('closed');
    expect(p.pieces[0].markers.some((m) => m.kind === 'safety-eyes')).toBe(true);
  });

  it('T4 granny square: one solid colour per round, attached in a corner', () => {
    const p = parsePattern(fx('colour-granny-square.txt'));
    expect(warnings(p)).toEqual([]);
    expect(p.pieces.length).toBe(1);
    expect(p.pieces[0].rows.map((r) => r.yarnId)).toEqual(['color a', 'color b', 'color c', 'color d']);
    expect(p.pieces[0].rows.every((r) => !r.stitchYarns)).toBe(true);
    expect(p.pieces[0].rows.map((r) => r.stitchTypes!.filter((t) => t === 'dc').length)).toEqual([12, 24, 36, 48]);
  });

  it('T5 beach ball: six gores in rounds 3-9 and white caps', () => {
    const p = parsePattern(fx('colour-beach-ball.txt'));
    expect(warnings(p)).toEqual([]);
    const order = ['mc', 'cc1', 'cc2', 'cc3', 'cc4', 'cc5'];
    for (let k = 3; k <= 9; k++) {
      const per = p.pieces[0].rows[k - 1].computedCount / 6;
      expect(runs(stitches(p, k))).toBe(order.map((y) => `${y}×${per}`).join(' '));
    }
    for (const k of [1, 2, 10, 11]) expect(new Set(stitches(p, k))).toEqual(new Set(['mc']));
  });

  it('T6 banded mouse: tan with a white band, pink ears, paws and tail', () => {
    const p = parsePattern(fx('colour-banded-mouse.txt'));
    expect(warnings(p)).toEqual([]);
    const body = p.pieces[0].rows.map((r) => r.yarnId);
    expect(body).toEqual([...Array(8).fill('body color'), ...Array(4).fill('band color'), ...Array(8).fill('body color')]);
    const by = (n: string) => p.pieces.find((q) => q.name.toLowerCase().startsWith(n))!;
    expect(new Set(by('ears').rows.map((r) => r.yarnId))).toEqual(new Set(['color b']));
    expect(by('front legs').rows.map((r) => r.yarnId)).toEqual(['color b', 'color b', 'band color', 'band color', 'band color']);
    expect(new Set(by('tail').rows.map((r) => r.yarnId))).toEqual(new Set(['color b']));
    expect([yarn(p, 'body color')!.color, yarn(p, 'color b')!.color, yarn(p, 'band color')!.color]).toEqual([COLORS.tan, COLORS.pink, COLORS.white]);
  });
});
