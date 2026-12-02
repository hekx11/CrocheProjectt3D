/**
 * An in-page colour picker for yarns, used instead of the browser's own <input type="color">
 * (which opens the operating system's dialog on Windows). It has named yarn swatches, a shade
 * area with a hue bar, and a hex box. Everything works with mouse, touch and keyboard.
 */

/** Hue 0–360, saturation and value 0–1. */
export interface Hsv { h: number; s: number; v: number }

const HEX = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** '#abc', 'abc', '#aabbcc' or 'aabbcc' → '#aabbcc'; anything else → null. */
export function normalizeHex(s: string): string | null {
  const m = HEX.exec(s.trim());
  if (!m) return null;
  let h = m[1].toLowerCase();
  if (h.length === 3) h = h.replace(/./g, (c) => c + c);
  return `#${h}`;
}

export function hexToHsv(hex: string): Hsv {
  const n = normalizeHex(hex) ?? '#000000';
  const r = parseInt(n.slice(1, 3), 16) / 255, g = parseInt(n.slice(3, 5), 16) / 255, b = parseInt(n.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b), d = max - Math.min(r, g, b);
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h = (h * 60 + 360) % 360;
  }
  return { h, s: max ? d / max : 0, v: max };
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const f = (k: number) => {
    const x = (k + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(x, 4 - x, 1));
  };
  return `#${[f(5), f(3), f(1)].map((c) => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
}

/** Yarn colours offered as swatches, in the order they are shown (light to dark, then by hue). */
export const YARN_SWATCHES: [name: string, hex: string][] = [
  ['White', '#f3f1ec'], ['Cream', '#efe6cf'], ['Beige', '#d9c3a0'], ['Skin', '#f3d2b5'], ['Peach', '#f6c1a1'],
  ['Tan', '#c49a6c'], ['Camel', '#c8955a'], ['Brown', '#7a4b2a'], ['Dark brown', '#6b4024'],
  ['Light pink', '#f7c6d6'], ['Pink', '#f2a7c3'], ['Coral', '#f08070'], ['Red', '#c0392b'], ['Burgundy', '#7b1f2e'],
  ['Orange', '#e67e22'], ['Mustard', '#d9a62a'], ['Yellow', '#f4d03f'], ['Pale yellow', '#f6e08a'],
  ['Mint', '#a8e6cf'], ['Light green', '#a6d38a'], ['Green', '#4f9d58'], ['Dark green', '#2f6b3a'], ['Teal', '#2a8c8c'],
  ['Turquoise', '#3fbfbf'], ['Light blue', '#9cc7ec'], ['Blue', '#3b6fb6'], ['Navy', '#22315a'],
  ['Lilac', '#c8a2d8'], ['Purple', '#8e5bb5'], ['Gold', '#d4a62a'], ['Silver', '#c0c0c0'],
  ['Light grey', '#c9c9c9'], ['Grey', '#8d8d8d'], ['Dark grey', '#5b5f63'], ['Charcoal', '#3a3a3a'], ['Black', '#222222'],
];

export function swatchName(hex: string): string | undefined {
  const n = normalizeHex(hex);
  return YARN_SWATCHES.find(([, c]) => c === n)?.[0];
}

export interface ColorPicker {
  el: HTMLElement;
  /** Show this colour, unless it is already the one shown (so a drag keeps its hue on greys). */
  set(hex: string): void;
}

const clamp = (x: number) => Math.min(1, Math.max(0, x));
const pct = (x: number) => `${(x * 100).toFixed(2)}%`;

/** Builds a picker. onChange fires on every change while dragging, with a '#rrggbb' colour. */
export function createColorPicker(label: string, onChange: (hex: string) => void, onDone?: () => void): ColorPicker {
  const el = document.createElement('div');
  el.className = 'cpick';
  el.setAttribute('role', 'group');
  el.setAttribute('aria-label', `Choose the colour of ${label}`);
  el.innerHTML = `
    <div class="cpick-swatches" role="listbox" aria-label="Yarn colours">
      ${YARN_SWATCHES.map(([n, c]) => `<button type="button" role="option" class="cpick-swatch" data-hex="${c}" style="--c:${c}" title="${n}" aria-label="${n}" aria-selected="false"></button>`).join('')}
    </div>
    <div class="cpick-sv" role="slider" tabindex="0" aria-label="Shade: lighter or darker, softer or brighter"><div class="cpick-thumb"></div></div>
    <div class="cpick-hue" role="slider" tabindex="0" aria-label="Hue" aria-valuemin="0" aria-valuemax="360"><div class="cpick-thumb"></div></div>
    <div class="cpick-foot">
      <span class="cpick-chip" aria-hidden="true"></span>
      <label class="cpick-hex"><span class="sr-only">Hex colour code</span><input type="text" inputmode="text" maxlength="7" spellcheck="false" autocomplete="off" /></label>
      <span class="cpick-name muted small"></span>
      <button type="button" class="btn soft cpick-done">Done</button>
    </div>`;

  const sv = el.querySelector<HTMLElement>('.cpick-sv')!;
  const hue = el.querySelector<HTMLElement>('.cpick-hue')!;
  const input = el.querySelector<HTMLInputElement>('.cpick-hex input')!;
  const chip = el.querySelector<HTMLElement>('.cpick-chip')!;
  const name = el.querySelector<HTMLElement>('.cpick-name')!;
  const swatches = [...el.querySelectorAll<HTMLButtonElement>('.cpick-swatch')];

  let hsv: Hsv = { h: 0, s: 0, v: 1 };
  let current = '';

  const paint = () => {
    el.style.setProperty('--hue', `hsl(${hsv.h} 100% 50%)`);
    el.style.setProperty('--pick', current);
    const svThumb = sv.firstElementChild as HTMLElement, hueThumb = hue.firstElementChild as HTMLElement;
    svThumb.style.left = pct(hsv.s);
    svThumb.style.top = pct(1 - hsv.v);
    hueThumb.style.left = pct(hsv.h / 360);
    sv.setAttribute('aria-valuetext', `${Math.round(hsv.s * 100)}% colourful, ${Math.round(hsv.v * 100)}% bright`);
    hue.setAttribute('aria-valuenow', String(Math.round(hsv.h)));
    chip.style.background = current;
    if (document.activeElement !== input) input.value = current;
    const n = swatchName(current);
    name.textContent = n ?? '';
    for (const b of swatches) b.setAttribute('aria-selected', String(b.dataset.hex === current));
  };

  const commit = (next: Hsv, exact?: string) => {
    hsv = next;
    const hex = exact ?? hsvToHex(hsv);
    const changed = hex !== current;
    current = hex;
    paint();
    if (changed) onChange(hex);
  };

  const drag = (area: HTMLElement, move: (x: number, y: number) => void) => {
    const at = (e: PointerEvent) => {
      const r = area.getBoundingClientRect();
      move(clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height));
    };
    area.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      area.focus();
      area.setPointerCapture(e.pointerId);
      at(e);
    });
    area.addEventListener('pointermove', (e) => { if (area.hasPointerCapture(e.pointerId)) at(e); });
  };
  drag(sv, (x, y) => commit({ ...hsv, s: x, v: 1 - y }));
  drag(hue, (x) => commit({ ...hsv, h: Math.min(359.9, x * 360) }));

  const step = (e: KeyboardEvent) => (e.shiftKey ? 0.1 : 0.02);
  sv.addEventListener('keydown', (e) => {
    const d = step(e);
    const moves: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, d], ArrowDown: [0, -d] };
    const m = moves[e.key];
    if (!m) return;
    e.preventDefault();
    commit({ ...hsv, s: clamp(hsv.s + m[0]), v: clamp(hsv.v + m[1]) });
  });
  hue.addEventListener('keydown', (e) => {
    const d = (e.shiftKey ? 30 : 5) * ({ ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 } as Record<string, number>)[e.key];
    if (!d) return;
    e.preventDefault();
    commit({ ...hsv, h: (hsv.h + d + 360) % 360 });
  });

  el.querySelector('.cpick-swatches')!.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLButtonElement>('.cpick-swatch');
    if (b) commit(hexToHsv(b.dataset.hex!), b.dataset.hex!);
  });

  const fromInput = () => {
    const n = normalizeHex(input.value);
    input.classList.toggle('bad', !n && input.value.trim() !== '');
    if (n && n !== current) commit(hexToHsv(n), n);
  };
  input.addEventListener('input', fromInput);
  input.addEventListener('change', () => { fromInput(); input.value = current; input.classList.remove('bad'); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); onDone?.(); } });

  el.querySelector('.cpick-done')!.addEventListener('click', () => onDone?.());
  el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); onDone?.(); } });

  return {
    el,
    set(hex: string) {
      const n = normalizeHex(hex);
      if (!n || n === current) return;
      hsv = hexToHsv(n);
      current = n;
      paint();
    },
  };
}
