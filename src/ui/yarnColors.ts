import type { Pattern, Yarn } from '../model/types';
import { DEFAULT_YARN_COLOR } from '../model/dictionary';
import { createColorPicker, swatchName, type ColorPicker } from './colorPicker';

/** Colours the user picked, per pattern (by title) and yarn id: { title: { yarnId: '#rrggbb' } }. */
export type ColorOverrides = Record<string, Record<string, string>>;

export const patternKey = (p: Pattern) => (p.title ?? '').trim().toLowerCase() || 'untitled';

/**
 * Put the user's picked colours on the parsed yarns. Returns the colours the pattern itself gave,
 * so a picker can show what "reset" goes back to.
 */
export function applyColorOverrides(p: Pattern, all: ColorOverrides): Map<string, string> {
  const original = new Map<string, string>();
  const mine = all[patternKey(p)] ?? {};
  for (const y of p.materials.yarns) {
    original.set(y.id, y.color);
    const c = mine[y.id];
    if (c && /^#[0-9a-f]{6}$/i.test(c)) y.color = c;
  }
  return original;
}

/** The yarns worth a picker: the ones some row, section or strand is actually worked in. */
export function yarnsInUse(p: Pattern): Yarn[] {
  const used = new Set<string>();
  for (const pc of p.pieces) {
    for (const r of pc.rows) { used.add(r.yarnId); for (const y of r.stitchYarns ?? []) used.add(y); }
    for (const s of pc.sections) if (s.yarnId) used.add(s.yarnId);
  }
  const ys = p.materials.yarns.filter((y) => used.has(y.id));
  return ys.length ? ys : p.materials.yarns.slice(0, 1);
}

const hex = (c: string | undefined) => (c && /^#[0-9a-f]{6}$/i.test(c) ? c.toLowerCase() : DEFAULT_YARN_COLOR);
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const title = (s: string) => (s === 'main' ? 'Main yarn' : s.charAt(0).toUpperCase() + s.slice(1));

/**
 * One row per yarn: its name from the pattern, a swatch button that opens the in-page colour
 * picker under the row, and a reset button when changed. The rows are only rebuilt when the set
 * of yarns changes, so typing in the pattern doesn't close an open picker.
 */
export function renderYarnColors(
  el: HTMLElement, yarns: Yarn[], original: Map<string, string>,
  onPick: (id: string, color: string | null) => void,
) {
  const sig = yarns.map((y) => `${y.id}\u0000${y.label}`).join('\u0001');
  if (el.dataset.sig !== sig) {
    el.dataset.sig = sig;
    el.innerHTML = yarns.map((y) => `
      <div class="yarn-color" data-yarn="${esc(y.id)}">
        <div class="yarn-color-row">
          <span class="yarn-color-name">${esc(title(y.label))}</span>
          <button type="button" class="yarn-swatch" aria-expanded="false" aria-label="Colour of ${esc(title(y.label))}"><span class="yarn-swatch-chip"></span><span class="yarn-swatch-hex"></span></button>
          <button type="button" class="ghost reset" title="Back to the pattern's colour" aria-label="Reset ${esc(title(y.label))} colour">↺</button>
        </div>
      </div>`).join('');
    el.querySelectorAll<HTMLElement>('.yarn-color').forEach((row) => {
      const id = row.dataset.yarn!;
      const trigger = row.querySelector<HTMLButtonElement>('.yarn-swatch')!;
      const close = () => { picker.el.hidden = true; trigger.setAttribute('aria-expanded', 'false'); trigger.focus(); };
      const picker = createColorPicker(row.querySelector('.yarn-color-name')!.textContent!, (c) => onPick(id, c), close);
      picker.el.hidden = true;
      row.append(picker.el);
      pickers.set(row, picker);
      trigger.addEventListener('click', () => {
        const open = picker.el.hidden;
        el.querySelectorAll<HTMLElement>('.yarn-color').forEach((r) => {
          pickers.get(r)!.el.hidden = true;
          r.querySelector('.yarn-swatch')!.setAttribute('aria-expanded', 'false');
        });
        if (!open) return;
        picker.el.hidden = false;
        trigger.setAttribute('aria-expanded', 'true');
        picker.el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      });
      row.querySelector('.reset')!.addEventListener('click', () => onPick(id, null));
    });
  }
  el.querySelectorAll<HTMLElement>('.yarn-color').forEach((row) => {
    const y = yarns.find((q) => q.id === row.dataset.yarn);
    if (!y) return;
    const c = hex(y.color);
    const chip = row.querySelector<HTMLElement>('.yarn-swatch-chip')!;
    chip.style.background = c;
    row.querySelector('.yarn-swatch-hex')!.textContent = swatchName(c) ?? c;
    pickers.get(row)?.set(c);
    (row.querySelector('.reset') as HTMLButtonElement).hidden = hex(original.get(y.id) ?? y.color) === c;
  });
}

const pickers = new WeakMap<HTMLElement, ColorPicker>();
