import { COLORS } from '../model/dictionary';

/**
 * Yarn roles and colour changes written in a pattern.
 *
 * A yarn is named either by a real colour ("white", "light blue") or by a role: "MC", "CC",
 * "CC1", "C2", "Color A", "Yarn B", "Body color". Roles are declared in the materials list
 * ("Color A: red", "MC (main colour): brown", "C1 white, C2 red", "Yarn A Black (pupil)",
 * "Body color: worsted weight (4)") and referred to in the instructions ("with CC:", "Change to
 * body color.", "sc in next 3 sts with A", "Rnd 3 (B):").
 *
 * Inside a row, every colour clause is replaced by a marker token the row grammar reads:
 *   `@yN` sets the yarn of the stitches that follow it,
 *   `@pN` (postfix: "3 dc red", "sc in white") colours the phrase just before it and those after it,
 * where N indexes the yarn ids returned with the text. A change "in last st" / "at end of rnd"
 * only takes effect from the next row on (`deferred`).
 */

/** A role reference as written: key is what yarn ids are made from, label what the user sees. */
export interface RoleRef { key: string; label: string }

export const COLOR_NAMES = Object.keys(COLORS).sort((a, b) => b.length - a.length);
const COLOR_ALT = COLOR_NAMES.map((c) => c.replace(/ /g, '\\s+')).join('|');

/** Words before "color" that are not a role ("the next color", "a new colour"). */
const NOT_ROLE = /^(?:next|new|same|first|second|third|other|previous|last|each|any|that|this|the|a|an|your|one|original|old|desired|matching|different|of|in|with|to|and|or|chosen|working|current|yarn|one's|its|their)$/i;

/** Role words, longest first: "colour A", "yarn B", "CC1", "C2", "MC", "CC", "main colour", "<word> colour". */
const ROLE_SRC = String.raw`(?:colou?r|yarn)\s+(?:[A-H]|[1-9])(?![A-Za-z0-9])|CC[1-9](?![A-Za-z0-9])|C[1-9](?![A-Za-z0-9])|MC(?![A-Za-z0-9])|CC(?![A-Za-z0-9])|(?:main|contrast(?:ing)?)\s+colou?r\b|[a-z]+\s+colou?r\b`;
/** A reference to a yarn: a role, a colour name, or (uppercase) a bare letter A–H. */
const REF_SRC = String.raw`(?:${ROLE_SRC}|(?:${COLOR_ALT})(?![a-z])|[A-H](?![A-Za-z0-9]))`;

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** What a role phrase stands for, or undefined when it is not a role (a colour name, "next color"). */
export function roleOf(text: string): RoleRef | undefined {
  const t = text.trim().replace(/\s+/g, ' ');
  const lower = t.toLowerCase();
  let m: RegExpExecArray | null;
  if ((m = /^(?:colou?r|yarn) ([a-h1-9])$/i.exec(t))) return { key: `color ${m[1].toLowerCase()}`, label: `${cap(t.split(' ')[0].toLowerCase())} ${m[1].toUpperCase()}` };
  if (/^[A-H]$/.test(t)) return { key: `color ${lower}`, label: `Color ${t}` };
  if ((m = /^(cc|c)([1-9])$/i.exec(t))) return { key: lower, label: t.toUpperCase() };
  if (/^(?:mc|main colou?r)$/i.test(t)) return { key: 'mc', label: 'MC' };
  if (/^(?:cc|contrast(?:ing)? colou?r)$/i.test(t)) return { key: 'cc', label: 'CC' };
  if ((m = /^([a-z]+) colou?r$/i.exec(t))) {
    if (NOT_ROLE.test(m[1]) || COLORS[lower] || COLORS[m[1].toLowerCase()]) return undefined;
    return { key: `${m[1].toLowerCase()} color`, label: `${cap(m[1].toLowerCase())} color` };
  }
  return undefined;
}

/** The colour named first in a text ("Gold or Dark yellow" → gold). */
export function colorFirst(s: string): string | undefined {
  const t = s.toLowerCase();
  let best: string | undefined, at = Infinity;
  for (const c of COLOR_NAMES) {
    const m = new RegExp(`\\b${c}\\b`).exec(t);
    if (m && m.index < at) { at = m.index; best = c; }
  }
  return best;
}

export interface Declaration { role: RoleRef; hint?: string }

/**
 * Yarn roles a materials line declares: "Color A: red", "MC (main colour): brown",
 * "C1 white, C2 red", "Yarn A Black (pupil)", "Body color: worsted weight (4)",
 * "Color B: Color represents feet, tail, and ears.", "Color A (red)".
 */
export function readDeclarations(line: string): Declaration[] {
  const out: Declaration[] = [];
  const body = line.replace(/^\s*(?:[-•*·]\s*)?(?:yarns?|colou?rs?)\s*:\s*(?=\S)/i, '');
  // a materials line is short and starts with the role; a sentence that mentions one is not a declaration
  for (const seg of body.split(/[,;]|\band\b/)) {
    const m = new RegExp(String.raw`^\s*(?:[-•*·]\s*)?(${ROLE_SRC})\s*(\([^)]*\))?\s*([:=\-–—]\s*)?(.*)$`, 'i').exec(seg);
    if (!m) continue;
    const role = roleOf(m[1]);
    if (!role) continue;
    const paren = m[2] ?? '', sep = m[3], rest = m[4] ?? '';
    const hint = colorFirst(paren) ?? colorFirst(rest.replace(/\([^)]*\)/g, ' '));
    // "<word> color" and "Colour 1" need a ":" to be a declaration (not "Body color yarn ..." prose);
    // MC/CC/C1/Color A also count when a colour or a bracket follows ("C1 white", "MC (main colour)")
    const generic = /\s+colou?r$/i.test(m[1].trim()) && !/^(?:colou?r|yarn)\s/i.test(m[1].trim());
    if (generic && !sep && !(paren && !rest.trim())) continue;
    if (!generic && !sep && !paren && !hint && rest.trim()) continue;
    if (/^(?:colou?r|yarn)\s/i.test(m[1].trim()) && !sep && !paren && !hint && rest.trim()) continue;
    if (out.some((d) => d.role.key === role.key)) continue;
    out.push({ role, hint });
    // a role declaration covers the whole segment; later segments are only roles if they start with one
  }
  return out;
}

export interface Marked {
  /** the text with every colour clause replaced by @yN / @pN tokens */
  text: string;
  /** yarn ids, indexed by the tokens */
  yarns: string[];
  /** a change that takes effect after this row ("change to green in last st", "at end of rnd") */
  deferred?: string;
  /** any colour clause was found */
  found: boolean;
  /** the colour was only ended ("fasten off CC"), the piece goes on */
  ended: boolean;
}

/** Resolve a reference as written to a yarn id; undefined when it is not one. */
export type Resolver = (ref: string) => string | undefined;

const ATTRIB = String.raw`(?:\s+yarn)?(?:\s*\((?![^)]*\d)[^)]*\))?`;
const R = `(${REF_SRC})${ATTRIB}`;
const STITCH_WORD = String.raw`(?:\d|sc|hdc|dc|tr|dtr|inc|dec|ch|sl\b|slst|single|double|half|treble|\(|\[|\*)`;

/**
 * Replace the colour clauses of one instruction with marker tokens (see the module comment).
 * `letters` allows bare letters ("with A", "[B]") as references.
 */
export function markYarns(input: string, resolve: Resolver, letters: boolean): Marked {
  const yarns: string[] = [];
  let deferred: string | undefined;
  let found = false, ended = false;
  const ok = (ref: string): string | undefined => {
    const r = ref.trim();
    if (/^[A-H]$/.test(r) && !letters) return undefined;
    if (/^[a-h]$/.test(r)) return undefined;
    return resolve(r);
  };
  const token = (kind: 'y' | 'p', id: string) => { found = true; yarns.push(id); return ` @${kind}${yarns.length - 1} `; };
  let s = input;
  // carrying and dropping yarns: nothing to model ("drop A", "do not cut MC", "carry CC loosely inside")
  s = s.replace(new RegExp(String.raw`\b(?:do\s+not|don['’]t|without)\s+(?:cut(?:ting)?|break(?:ing)?|fasten(?:ing)?\s+off)\s+(?:the\s+)?(?:${R}|yarns?|either\s+colou?r)`, 'gi'), (m0, ref) => (ref === undefined || ok(ref) ? ((found = true), ' ') : m0));
  s = s.replace(new RegExp(String.raw`\b(?:drop(?:ping)?|carry(?:ing)?)\s+(?:the\s+)?${R}(?:\s+(?:loosely\s+)?(?:inside|behind|along|at\s+the\s+back|in\s+the\s+back))?`, 'gi'), (m0, ref) => (ok(ref) ? ((found = true), ' ') : m0));
  s = s.replace(/\b(?:carry|carrying)\s+(?:the\s+)?(?:unused|other)\s+(?:colou?r|yarn)[^,;.]*/gi, () => ((found = true), ' '));
  // "fasten off CC", "fasten off and secure CC", "cut A": that yarn ends, the piece goes on
  s = s.replace(new RegExp(String.raw`\b(?:fasten\s+off|f\/o)(?:\s+and\s+(?:secure|weave\s+in))?\s+(?:the\s+)?${R}|\b(?:cut|break)\s+(?:the\s+)?${R}`, 'gi'), (m0, a, b) => {
    const ref = a ?? b;
    if (!ok(ref)) return m0;
    found = true; ended = true;
    return ' ';
  });
  // "Rnd 3 (B):", "R2 (C2)" at the start, "[A] sc 3, [B] sc 1" anywhere
  s = s.replace(new RegExp(String.raw`^\s*[(\[]\s*(${REF_SRC})\s*[)\]]\s*[:.,\-–—]?`), (m0, ref) => { const id = ok(ref); return id ? token('y', id) : m0; });
  s = s.replace(new RegExp(String.raw`\[\s*(${REF_SRC})\s*\]`, 'g'), (m0, ref) => { const id = ok(ref); return id ? token('y', id) : m0; });
  // "change to CC", "switching to white with the final YO of the second SC", "Chg to C2",
  // "change to green in last st" (from the next row on), "change color to pink"
  const LAST = String.raw`(?:\s+(?:with|on|in|at|during)\s+(?:the\s+)?(?:final|last)\s+(?:yo|yarn\s*over|loop|pull[\s-]*through)(?:\s+of\s+(?:the\s+)?[a-z0-9 ]*?(?=[,;.)]|$))?)?`;
  const DEFER = String.raw`(\s+(?:in|on|at|with)\s+(?:the\s+)?(?:last|final)\s+(?:st|stitch|sc|dc|hdc|tr|sts)\b|\s+at\s+(?:the\s+)?end\s+of\s+(?:the\s+|this\s+)?(?:rnd|round|row)\b|\s+for\s+(?:the\s+)?next\s+(?:rnd|round|row)\b)?`;
  s = s.replace(new RegExp(String.raw`\b(?:change|changing|switch|switching|swap|swapping|chg)\s+(?:colou?rs?\s+|yarns?\s+)?(?:back\s+)?to\s+(?:the\s+)?(?:new\s+)?${R}${LAST}${DEFER}`, 'gi'), (m0, ref, defer) => {
    const id = ok(ref);
    if (!id) return m0;
    if (defer) { found = true; deferred = id; return ' '; }
    return token('y', id);
  });
  // "attach white", "Attach Color B in any corner", "join with a standing sc", "pull up a loop of Color C"
  s = s.replace(new RegExp(String.raw`\b(?:attach|join|rejoin|pull\s+up\s+a\s+loop\s+(?:of|with|in))\s+(?:the\s+)?(?:new\s+)?${R}(?:\s+(?:with|using)\s+(?:a\s+)?standing\s+(sc|hdc|dc|tr|single crochet|double crochet|half double crochet))?((?:\s+(?:in|to|into)\s+(?:any|one\s+of\s+the|the\s+same|a)\s+(?:[a-z0-9-]+\s+){0,3}?(?:sts?|stitch(?:es)?|sps?|spaces?|corners?)\b)?)`, 'gi'), (m0, ref, standing, where: string) => {
    const id = ok(ref);
    if (!id) return m0;
    const space = /\b(?:sp|space|spaces|sps|corner)\b/i.test(where ?? '');
    const at = where ? (space ? ' in next sp' : ' in next st') : '';
    const st = standing ? ({ 'single crochet': 'sc', 'double crochet': 'dc', 'half double crochet': 'hdc' } as Record<string, string>)[standing.toLowerCase()] ?? standing : '';
    // attaching in a corner space: the yarn is pulled up in that space and the round starts there
    if (st) return `${token('y', id)} ${st}${at}`;
    return `${token('y', id)}${space ? ' sl st in next sp' : ''}`;
  });
  // "join with a standing sc in any st" (the new colour named elsewhere): a plain first stitch
  s = s.replace(/\bjoin\s+(?:with\s+)?(?:a\s+)?standing\s+(sc|hdc|dc|tr)\b(\s+in\s+(?:any|one\s+of\s+the)\s+(?:[a-z0-9-]+\s+){0,3}?(?:sts?|stitch(?:es)?|sps?|spaces?|corners?)\b)?/gi, (_m, st, where) => `${st}${where ? (/\b(?:sp|space|corner)/i.test(where) ? ' in next sp' : ' in next st') : ''}`);
  // "pick up B"
  s = s.replace(new RegExp(String.raw`\bpick(?:ing)?\s+up\s+(?:the\s+)?${R}`, 'gi'), (m0, ref) => { const id = ok(ref); return id ? token('y', id) : m0; });
  // prefix at the start of a clause: "With CC: inc x10", "With red, 2 sc", "In body color, 6 sc", "using A sc 3"
  s = s.replace(new RegExp(String.raw`(^|[,;:.(\[]\s*|\b(?:and|then)\s+)(?:with|in|using|use|work(?:ing)?\s+(?:in|with))\s+(?:the\s+)?${R}\s*(?:[:,]\s*|(?=\s+${STITCH_WORD}))`, 'gi'), (m0, pre, ref) => {
    // "in MC" is a magic circle, unless it opens the clause with a comma or colon ("In MC, …")
    const id = ok(ref);
    if (!id) return m0;
    if (/^mc$/i.test(ref.trim()) && /^\s*in\b/i.test(m0.slice(pre.length)) && !/[:,]\s*$/.test(m0)) return m0;
    return `${pre}${token('y', id)}`;
  });
  // postfix after a stitch phrase: "sc in next 3 sts with A", "2 sc in red", "3 dc red", "inc white"
  s = s.replace(new RegExp(String.raw`(\b(?:sc|hdc|dc|tr|dtr|inc|dec|st|sts|stitch(?:es)?|ch|slst|sl\s*st)\b)(\s+(?:with|in|using)\s+|\s+)(?:the\s+)?${R}(?=\s*(?:[,;)\]]|$|x\s*\d|×|\*|\.|\s+(?:and|then)\b|\s+[(\[]?\d+\s*(?:x|times)\b))`, 'gi'), (m0, st, via: string, ref: string) => {
    const r = ref.trim();
    if (/^mc$/i.test(r) && /\bin\b/i.test(via)) return m0; // "6 sc in MC": a magic circle
    if (/^[A-H]$/.test(r) && !via.trim()) return m0; // "3 dc A"? too easy to misread
    if (!via.trim() && !COLORS[r.toLowerCase().replace(/\s+/g, ' ')] && !roleOf(r)) return m0;
    const id = ok(ref);
    if (!id) return m0;
    return `${st}${token('p', id)}`;
  });
  return { text: s, yarns, deferred, found, ended };
}

/**
 * A whole line that only names a yarn: "In color B:", "Change to body color.", "Chg to C2",
 * "Change to CC at end of rnd; do not cut MC.", "attach white", "Attach Color B in any corner.",
 * "With MC:", "Make 2, start in white yarn:". Returns the yarn, or null when the line says more.
 */
export function yarnLine(line: string, resolve: Resolver, letters: boolean): { id: string; quantity?: number; attach: boolean } | null {
  let t = line.trim();
  let quantity: number | undefined;
  const q = /^(?:make|x)\s*(\d+)\s*[,:]?\s*/i.exec(t);
  if (q) { quantity = +q[1]; t = t.slice(q[0].length); }
  t = t.replace(/^(?:start(?:ing)?|begin(?:ning)?|work(?:ing)?)\s+(?=in|with|using)/i, '');
  // bare "In body color:" / "With MC" / "Using white yarn" / "In white:"
  const bare = new RegExp(String.raw`^(?:in|with|using|use)\s+(?:the\s+)?${R}(?:\s+colou?r)?\s*[:.]?\s*$`, 'i').exec(t);
  if (bare) {
    const id = /^[A-H]$/.test(bare[1].trim()) && !letters ? undefined : resolve(bare[1].trim());
    return id ? { id, quantity, attach: false } : null;
  }
  const m = markYarns(t, resolve, letters);
  if (!m.found || (!m.yarns.length && !m.deferred)) return null;
  const rest = m.text.replace(/@[yp]\d+/g, ' ').toLowerCase()
    .replace(/\b(?:and|then|now|the|a|yarn|colou?r|new|rotate|turn|work|your|it|here|sl\s*st|slst|in|next|sp|st|skip|\d+|sts?|on|of|end|rnd|round|row|this|time|loosely)\b/g, ' ')
    .replace(/[\s.,;:!()\-–—]+/g, '');
  if (rest) return null;
  return { id: m.yarns[m.yarns.length - 1] ?? m.deferred!, quantity, attach: /\b(?:attach|join|rejoin|pull\s+up)\b/i.test(t) };
}

/** A yarn named in a heading: "Ears: Make in color B", "Back legs: In body color. Make 2",
 *  "Back Feet: Make 2 in color B", "Tail: Start in color B, …", "Body (grey)". */
export function headingYarn(line: string, resolve: Resolver): { id: string; at: number } | undefined {
  const m = new RegExp(String.raw`(?:^|[:,.(]\s*|\s)(?:make\s+\d*\s*|start(?:ing)?\s+)?(?:in|with|using)\s+(?:the\s+)?${R}`, 'i').exec(line);
  if (m) {
    const id = /^[A-H]$/.test(m[1].trim()) ? undefined : resolve(m[1].trim());
    if (id) return { id, at: m.index };
  }
  return undefined;
}

/** Default colours for roles the pattern gives no colour: distinct from each other and from named yarns. */
export const ROLE_PALETTE = ['#e8a87c', '#f2a7c3', '#3b6fb6', '#f4d03f', '#4f9d58', '#8e5bb5', '#f3f1ec', '#7a4b2a', '#222222', '#e67e22', '#2a8c8c', '#c0392b'];
