import { describe, expect, it } from 'vitest';
import { parsePattern } from '../src/parser/parse';
import { buildModel } from '../src/geometry/pipeline';
import { applyColorOverrides, patternKey, yarnsInUse } from '../src/ui/yarnColors';

const TWO_TONE = `Striped Ball
Rnd 1: 6 sc in MR (6)
Rnd 2: Inc around (12)
Change to white.
Rnd 3: Sc around (12)
Change color to pink.
Rnd 4: Sc around (12)
`;

describe('yarn colour picker', () => {
  it('lists the yarns the pattern is worked in', () => {
    const p = parsePattern(TWO_TONE);
    const ids = yarnsInUse(p).map((y) => y.id);
    expect(ids).toContain('white');
    expect(ids).toContain('pink');
  });

  it('applies picked colours for this pattern only, and remembers the originals', () => {
    const p = parsePattern(TWO_TONE);
    const orig = applyColorOverrides(p, { [patternKey(p)]: { pink: '#123456' }, other: { white: '#000000' } });
    expect(p.materials.yarns.find((y) => y.id === 'pink')!.color).toBe('#123456');
    expect(p.materials.yarns.find((y) => y.id === 'white')!.color).toBe(orig.get('white'));
    expect(orig.get('pink')).not.toBe('#123456');
  });

  it('ignores a stored colour that is not a hex colour', () => {
    const p = parsePattern(TWO_TONE);
    const orig = applyColorOverrides(p, { [patternKey(p)]: { pink: 'url(x)' } });
    expect(p.materials.yarns.find((y) => y.id === 'pink')!.color).toBe(orig.get('pink'));
  });

  it('tags every stitch with its yarn, so the 3D view can recolour it in place', () => {
    const p = parsePattern(TWO_TONE);
    applyColorOverrides(p, { [patternKey(p)]: { white: '#00ff00' } });
    const m = buildModel(p, { tension: 'normal' });
    const white = m.graph.nodes.filter((n) => n.yarn === 'white' && !n.virtual);
    expect(white.length).toBe(12);
    for (const n of white) expect(n.color).toBe('#00ff00');
    expect(m.graph.nodes.filter((n) => n.yarn === 'pink' && !n.virtual).length).toBe(12);
  });
});

describe('in-page colour picker maths', () => {
  it('normalises hex codes people type', async () => {
    const { normalizeHex } = await import('../src/ui/colorPicker');
    expect(normalizeHex('#ABC')).toBe('#aabbcc');
    expect(normalizeHex(' f2a7c3 ')).toBe('#f2a7c3');
    expect(normalizeHex('#12345')).toBeNull();
    expect(normalizeHex('pink')).toBeNull();
  });

  it('round-trips every yarn swatch through hue/shade', async () => {
    const { hexToHsv, hsvToHex, YARN_SWATCHES } = await import('../src/ui/colorPicker');
    for (const [, c] of YARN_SWATCHES) expect(hsvToHex(hexToHsv(c))).toBe(c);
    expect(hexToHsv('#ff0000')).toEqual({ h: 0, s: 1, v: 1 });
    expect(hsvToHex({ h: 120, s: 1, v: 1 })).toBe('#00ff00');
    expect(hsvToHex({ h: 240, s: 0, v: 0.5 })).toBe('#808080');
  });

  it('offers each swatch colour once', async () => {
    const { YARN_SWATCHES } = await import('../src/ui/colorPicker');
    expect(new Set(YARN_SWATCHES.map(([, c]) => c)).size).toBe(YARN_SWATCHES.length);
  });
});
