import type { Loop, Op, Span, StitchType, Target } from '../model/types';
import { COLORS } from '../model/dictionary';
import { normalize } from './normalize';

/** Result of reading one row/round instruction. */
export interface RowParse {
  ops: Op[];
  expectedCount?: { n: number; unit: string };
  colorChange?: string; // colour name
  /** the instruction named yarns (@y/@p tokens from markYarns) */
  yarnMarks?: boolean;
  join: boolean;
  turn: boolean;
  fastenOff: boolean;
  tail: boolean; // "leaving a long tail"
  close: boolean;
  stuffing?: 'light' | 'firm' | 'none';
  assumptions: string[];
  ignored: string[]; // words the grammar could not use
  unreadable: boolean;
  /** Repeat count came from "N times" after "rep from *" (could mean N or N+1). */
}

/** No row makes more stitches than the executor's guard lets through; bigger numbers are typos. */
const MAX_N = 20000;
const STITCHES = new Set(['ch', 'slst', 'sc', 'hdc', 'dc', 'tr', 'dtr', 'inc', 'dec']);
const FILLER = new Set([
  'work', 'make', 'do', 'then', 'the', 'a', 'an', 'and', 'of', 'to', 'it', 'them', 'each', 'one', 'more', 'continue',
  'all', 'way', 'stitches', 'evenly', 'total', 'together', 'round', 'rnd', 'row', 'this', 'that', 'is', 'as', 'you', 'go',
]);

type Tok = { t: string; i: number };

function tokenize(s: string): Tok[] {
  const out: Tok[] = [];
  const re = /@[yp]\d+|\d+|[a-z][a-z0-9\-']*|[()\[\],;*x]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) out.push({ t: m[0], i: m.index });
  return out;
}

/** Count units that are stitches: "(18)", "(18 sts)", "(12 dc)", "(24 sc total)", "(6 inc)". */
const STITCH_UNIT = /^(?:st|sts|stitch(?:es)?|sc|hdc|dc|tr|dtr|htr|slst|sl st|sl sts|ch|chs|chains?|inc|dec|single|double|half|treble|total|in total|around|bobbles?|puffs?|clusters?|shells?|v-sts?|bobble|popcorns?)\b/;

/** Extract the stated stitch count: [18], (18), (12 dc), (12 ch-3 loops), - 18 st */
export function extractCount(s: string): { rest: string; count?: { n: number; unit: string } } {
  // "(12 dc, 4 ch-2 spaces)": the first part is the stitch count, the rest names the spaces
  const re = /[\[({]\s*(\d+)\s*([a-z][a-z0-9\- ]*)?\s*(?:[,;]\s*\d+\s*(?:sp|loops?|ch-\d\s*sps?)\b[a-z0-9\- ]*)*\s*[\])}](?!\s*(x\b|\*|times|\d))/g;
  let last: RegExpExecArray | null = null;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const unit = (m[2] ?? '').trim();
    if (/counts|from|in |next/.test(unit)) continue;
    last = m;
  }
  if (last) {
    const unit = (last[2] ?? '').trim();
    const rest = s.slice(0, last.index) + ' ' + s.slice(last.index + last[0].length);
    // "(6 leaves)", "(8 spikes)": pieces of the round, not stitches; checked like chain loops
    const parts = unit && !STITCH_UNIT.test(unit);
    return { rest, count: { n: +last[1], unit: /loop|space|sp\b|petal|ch-/.test(unit) || parts ? 'loops' : 'st' } };
  }
  // "(40 sc and 40 ch 1's)": the stitches, not the chain spaces between them
  const both = /\((\d+)\s*(?:sc|st|sts|dc|hdc|slst|sl st)\s+and\s+\d+\s*ch[^)]*\)/.exec(s);
  if (both) return { rest: s.slice(0, both.index) + ' ' + s.slice(both.index + both[0].length), count: { n: +both[1], unit: 'st' } };
  const t = /(?:[-=:]\s*|,\s*)(\d+)\s*st\s*\.?\s*$/.exec(s);
  if (t) return { rest: s.slice(0, t.index), count: { n: +t[1], unit: 'st' } };
  return { rest: s };
}

/** Parse a normalised instruction into ops. */
export function parseRowText(raw: string, opts: { terms: 'US' | 'UK'; leadingChIsTurning: boolean; src: Span; groupsInOne?: boolean; yarns?: string[] }): RowParse {
  const res: RowParse = {
    ops: [], join: false, turn: false, fastenOff: false, tail: false, close: false,
    assumptions: [], ignored: [], unreadable: false,
  };
  let s = normalize(raw, opts.terms);
  const c = extractCount(s);
  s = c.rest;
  res.expectedCount = c.count;

  // Side notes after the instruction ("When working in the yellow stitches, …", "For all stitches
  // in blue work as usual.") are not stitches; keep their words visible as skipped.
  s = s.replace(/(^|[.]\s+)((?:when|for all|for each|if|note|make sure|remember|tip|this will|you will|you should)\b[^.]*)(?=\.|$)/g, (_m, pre, note) => {
    res.ignored.push(...note.split(/\s+/).filter((w: string) => /[a-z]{3,}/.test(w) && !/^(the|and|for|each|all|with|work|working|when|will|you|this|that|should|usual|stitches|st)$/.test(w)));
    return pre + ' ';
  });
  // --- non-stitch clauses -------------------------------------------------
  const take = (re: RegExp, fn: (m: RegExpExecArray) => void) => {
    const m = re.exec(s);
    if (m) {
      fn(m);
      s = s.slice(0, m.index) + ' , ' + s.slice(m.index + m[0].length);
      return true;
    }
    return false;
  };
  const colorNames = Object.keys(COLORS).sort((a, b) => b.length - a.length).join('|');
  take(new RegExp(`(?:change (?:color |yarn )?to|switch to|join|with|using)\\s+(${colorNames})(\\s+colou?r)?(\\s+yarn)?`), (m) => (res.colorChange = m[1]));
  // "join new yarn and sc around", "attach the yarn": the yarn is attached, the round is not joined
  take(/\b(?:join|attach)\s+(?:the\s+|a\s+|your\s+)?(?:new\s+)?(?:yarn|colou?r)\b(?:\s+(?:and|,))?/, () => {});
  take(/fasten off.*$/, (m) => {
    res.fastenOff = true;
    if (/tail|sew/.test(m[0])) res.tail = true;
    if (/close|cinch|pull tight/.test(m[0])) res.close = true;
  });
  take(/(?:do not|don't) stuff\b[^,]*/, () => (res.stuffing = 'none'));
  take(/(?:add )?stuff(?:ing|ed)?\b[^,]*/, (m) => (res.stuffing = /light/.test(m[0]) ? 'light' : 'firm'));
  // "ending with sl st in base of first ch-3": the join back into where the round began
  take(/(?:,\s*)?(?:ending with\s+)?(?:join(?:ing)?\s+(?:with\s+)?(?:a\s+)?)?slst\s+in\s+start\s+st\b[^,;]*$/, () => (res.join = true));
  // "sl st to join", "join with sl st to close the round"
  take(/(?:,\s*)?slst\s+(?:to\s+)?(?:join|close)\b(?:\s+(?:the\s+)?(?:round|rnd|ring))?/, () => (res.join = true));
  take(/(?:,\s*)?(?:ending with\s+)?(?:join(?:ing)?\s+(?:with\s+)?(?:a\s+)?)?slst\s+(?:in|to)\s+(?:the\s+)?(?:top|base|first|beg|beginning)\b[^,;]*/, () => (res.join = true));
  take(/\bjoin(?:ing)?\b(?:\s+with\s+(?:a\s+)?slst)?[^,;]*/, () => (res.join = true));
  // "7 sc, ch 1, turn": the chain at the end is the next row's turning chain, not a stitch
  take(/[,;]?\s*ch\s*\d*\s*(?:,|and|&)?\s*turn\b/, () => (res.turn = true));
  while (take(/\bturn\b/, () => (res.turn = true)));
  // "mr, 6sc": the magic ring is already the start; "36sc, slst": the slip stitch only closes the round
  take(/^\s*mr\s*[,:]\s*(?=\d)/, () => {});
  take(/[,;]\s*slst\s*$/, () => {});

  // --- "working in back loops only, …" sets the loop for the whole row -------
  let rowLoop: Loop = 'both';
  take(/^\s*(?:working\s+|work\s+)?(?:in\s+|on\s+)?(blo|flo)\b\s*(?:throughout|for this (?:round|row|rnd))?\s*(?:[,:]|(?=\d))/, (m) => (rowLoop = m[1] === 'blo' ? 'BLO' : 'FLO'));
  take(/[,;]?\s*(?:working\s+|work\s+)(blo|flo)\s*$/, (m) => (rowLoop = m[1] === 'blo' ? 'BLO' : 'FLO'));

  // --- "decrease 6 sts evenly", "6 inc evenly around", "dec evenly 6 times" --
  let evenly: { change: 'inc' | 'dec'; k: number } | null = null;
  take(/(?:(\d+)\s*)?\b(inc|dec)\s*(?:(\d+)\s*)?(?:st\s*)?(?:times\s*)?evenly(?:\s*spaced)?(?:\s*(?:around|across|over the (?:round|row)))?(?:\s*(\d+)\s*times)?/, (m) => {
    const k = +(m[1] ?? m[3] ?? m[4] ?? 0);
    if (k > 0) evenly = { change: m[2] as 'inc' | 'dec', k };
  });

  // "*inc, 1 sc in next 3 st* repeat around", "*…* rep 4 more times" (closed stars first, or the
  // open-star rule below would read "* rep around" as an empty repeat)
  s = s.replace(/\*([^*]+)\*\s*[,.]?\s*rep\s*(around|across|(\d+)\s*more times|(\d+)\s*times)?/g, (_m, body, _kind, more, times) =>
    more ? ` [ ${body} ] x ${+more + 1} ` : times ? ` [ ${body} ] x ${+times} ` : ` [ ${body} ] around `);
  // --- star repeats: *X; rep from * around / N more times / N times ------
  s = s.replace(/\*([^*]+?)[;,]?\s*rep\s*(?:from\s*)?\*?\s*(around|across|to end|(\d+)\s*more times|(\d+)\s*times)?/g, (_m, body, kind, more, times) => {
    if (more) return ` [ ${body} ] x ${+more + 1} `;
    if (times) {
      res.assumptions.push(`"repeat from * ${times} times" read as ${times} times in total`);
      return ` [ ${body} ] x ${+times} `;
    }
    return ` [ ${body} ] around `;
  });
  s = s.replace(/\*([^*]+)\*\s*(\d+)\s*times/g, ' [ $1 ] x $2 ');
  // "sc in next 2 st, inc; rep 5 more times" (no star): repeat everything before it
  if (!s.includes('*')) {
    s = s.replace(/^(.*?)[;,.]\s*rep\s*(?:from\s+(?:beg\w*|start)\s*)?(?:(\d+)\s*more times|(\d+)\s*times|(around|across))\s*[,.]?\s*$/, (_m, body, more, times, around) => {
      if (more) return ` [ ${body} ] x ${+more + 1} `;
      if (times) {
        res.assumptions.push(`"repeat ${times} times" read as ${times} times in total`);
        return ` [ ${body} ] x ${+times} `;
      }
      return ` [ ${body} ] around `;
    });
  }
  s = s.replace(/\brep\b.*$/, (m) => {
    res.ignored.push(m.trim());
    return '';
  });

  const toks = tokenize(s);
  let pos = 0;
  const peek = (k = 0) => toks[pos + k]?.t;
  const next = () => toks[pos++]?.t;
  const isNum = (t?: string) => t !== undefined && /^\d+$/.test(t);
  let lastType: StitchType | 'inc' | 'dec' | null = null;
  let nestedAround = false;
  let depth = 0;

  // the yarn named last in the row ("with CC: …"): stamped on every stitch made after it
  let curYarn: string | undefined;
  const yarnTok = (t?: string): string | undefined => (t && /^@[yp]\d+$/.test(t) ? opts.yarns?.[+t.slice(2)] : undefined);
  const mk = (type: StitchType, target: Target, loop: Loop, tension: number, consumes = 1): Op => (curYarn
    ? { kind: 'stitch', type, target, loop, tension, consumes, src: opts.src, yarn: curYarn }
    : { kind: 'stitch', type, target, loop, tension, consumes, src: opts.src });
  /** "3 dc red", "sc in next 3 sts with A": the phrase just read is in that yarn. */
  const stamp = (ops: Op[], yarn: string): Op[] => ops.map((o) =>
    o.kind === 'stitch' || o.kind === 'evenly' ? { ...o, yarn } : o.kind === 'repeat' ? { ...o, ops: stamp(o.ops, yarn) } : o);

  type Rep = number | 'around' | { leave: number; ofType?: StitchType };
  function readRep(): Rep | null {
    const t = peek();
    // "until 2 st remain", "to last 3 st", "to last st", "until 1 st left"
    if (t === 'until' || (t === 'to' && (peek(1) === 'last' || (peek(1) === 'the' && peek(2) === 'last')))) {
      let q = pos + 1;
      if (toks[q]?.t === 'the') q++;
      if (toks[q]?.t === 'last') q++;
      let leave = 1;
      if (/^\d+$/.test(toks[q]?.t ?? '')) leave = +toks[q++].t;
      if (toks[q]?.t === 'st' || toks[q]?.t === 'ch') q++;
      if (/^(remain|remaining|left|unworked)$/.test(toks[q]?.t ?? '')) q++;
      pos = q;
      return { leave };
    }
    if (t === 'x' || t === '*') {
      if (isNum(peek(1))) { pos += 2; return +toks[pos - 1].t; }
    }
    if (isNum(t) && peek(1) === 'times') { pos += 2; return +toks[pos - 2].t; }
    if (t === 'around' || t === 'across') { pos++; return 'around'; }
    return null;
  }

  function wrap(ops: Op[], rep: Rep | null): Op[] {
    if (rep === null) return ops;
    // "sc in each st around until 2 st remain": the "around" stops early
    if (typeof rep === 'object' && ops.length === 1 && ops[0].kind === 'repeat' && ops[0].times === 'around') {
      return [{ ...ops[0], times: rep }];
    }
    if (rep === 'around' && depth > 0) nestedAround = true;
    return [{ kind: 'repeat', ops, times: rep, src: opts.src }];
  }

  function parseSeq(close?: string): Op[] {
    const ops: Op[] = [];
    while (pos < toks.length) {
      const t = peek();
      if (close && t === close) { pos++; return ops; }
      if (t === ')' || t === ']') { pos++; if (!close) { res.ignored.push(t!); continue; } return ops; }
      if (t === ',' || t === ';' || t === 'and') { pos++; continue; }
      if (t!.startsWith('@')) {
        // a yarn named before the stitches it is for (a stray postfix one too)
        pos++;
        const y = yarnTok(t);
        if (y) { curYarn = y; res.yarnMarks = true; }
        continue;
      }
      let item = parseItem();
      if (item && peek()?.startsWith('@p')) {
        const y = yarnTok(next());
        if (y) { item = stamp(item, y); curYarn = y; res.yarnMarks = true; }
      }
      if (item) ops.push(...item);
      else {
        const w = next()!;
        if (!FILLER.has(w)) res.ignored.push(w);
      }
    }
    return ops;
  }

  function parseItem(): Op[] | null {
    const t = peek();
    if (t === '(' || t === '[') {
      pos++;
      depth++;
      let inner = parseSeq(t === '(' ? ')' : ']');
      depth--;
      // "(sc, ch 2, sc) in next st": the whole group goes into one stitch
      const the = peek() === 'in' && peek(1) === 'the' ? 1 : 0; // "(dc, ch 2, dc) in the next st"
      if (peek() === 'in' && /^(next|same|first|last|st|ch|sp)$/.test(peek(1 + the) ?? '') && !isNum(peek(2 + the))) {
        pos += 1 + the;
        const w = next()!;
        const space = w === 'sp' || peek() === 'sp';
        if (w !== 'st' && w !== 'ch' && w !== 'sp' && (peek() === 'st' || peek() === 'ch' || peek() === 'sp')) pos++;
        inner = intoOne(inner, w === 'same', space && w !== 'same');
        // "(3 dc, ch 2, 3 dc) in each ch-2 sp around"
      } else if (peek() === 'in' && peek(1) === 'each' && peek(2) === 'sp') {
        pos += 3;
        inner = intoOne(inner, false, true);
        if (peek() === 'around' || peek() === 'across') pos++;
        inner = [{ kind: 'repeat', ops: inner, times: 'around', src: opts.src }];
      }
      const rep = readRep();
      // the pattern's key says "(…) all in one stitch": "(1 hdc, 1 dc)", "(2 hdc)"
      if (opts.groupsInOne && t === '(' && rep === null && inner.length && inner.every((o) => o.kind === 'stitch' && o.target.kind === 'next' && o.consumes === 1) || opts.groupsInOne && t === '(' && rep === null && inner.length === 1 && inner[0].kind === 'repeat' && typeof inner[0].times === 'number' && inner[0].ops.every((o) => o.kind === 'stitch')) {
        const flat = inner.flatMap((o) => (o.kind === 'repeat' ? Array.from({ length: o.times as number }, () => o.ops).flat() : [o]));
        return intoOne(flat, false);
      }
      if (rep === 'around' && containsAround(inner)) return inner;
      return wrap(inner, rep);
    }
    if (t === 'otherside') { pos++; return [{ kind: 'other-side', src: opts.src }]; }
    if (t === 'skip' || t === 'sk') {
      pos++;
      if (peek() === 'next') pos++;
      let n = 1;
      if (isNum(peek())) n = +next()!;
      if (peek() === 'st' || peek() === 'ch') pos++;
      return [{ kind: 'skip', n, src: opts.src }];
    }
    return parsePhrase();
  }

  function parsePhrase(): Op[] | null {
    const start = pos;
    let n = 1;
    let hasN = false;
    let tension = 1;
    let loop: Loop = rowLoop;
    if (isNum(peek())) { n = Math.min(+next()!, MAX_N); hasN = true; }
    while (peek() === 'loose' || peek() === 'tight' || peek() === 'blo' || peek() === 'flo') {
      const w = next()!;
      if (w === 'loose') tension = 1.15;
      else if (w === 'tight') tension = 0.9;
      else loop = w === 'blo' ? 'BLO' : 'FLO';
    }
    let type: StitchType | 'inc' | 'dec' | null = null;
    if (peek() && STITCHES.has(peek()!)) type = next() as any;
    else if ((peek() === 'in' || (peek() === 'each' && (peek(1) === 'st' || peek(1) === 'ch'))) && lastType && lastType !== 'ch') type = lastType; // "... and (in) each ch across"
    else { pos = start; return null; }
    // "ch 3" — number after chain
    if (type === 'ch' && !hasN && isNum(peek())) { n = Math.min(+next()!, MAX_N); hasN = true; }
    if (type === 'ch' && peek() === '(' && toks[pos + 1]?.t === 'counts') {
      // "ch 3 (counts as first dc)"
      pos += 2;
      while (peek() && peek() !== ')' && !STITCHES.has(peek()!)) pos++;
      const as = STITCHES.has(peek() ?? '') ? (next() as StitchType) : 'dc';
      // "(counts as tr here and throughout)"
      while (peek() && peek() !== ')') pos++;
      if (peek() === ')') pos++;
      lastType = as;
      return [mk(as, { kind: 'next' }, loop, tension)];
    }
    // trailing loop words / tension
    const readMods = () => {
      while (peek() === 'blo' || peek() === 'flo' || peek() === 'loose' || peek() === 'tight') {
        const w = next()!;
        if (w === 'loose') tension = 1.15;
        else if (w === 'tight') tension = 0.9;
        else loop = w === 'blo' ? 'BLO' : 'FLO';
      }
    };
    readMods();

    // target
    let target: 'next' | 'same' | 'ring' | 'each' | 'from-hook' | 'none' | 'space' | 'each-space' | 'start' = type === 'ch' ? 'none' : 'next';
    let k = 1; // how many targets
    let eachOf: StitchType | undefined;
    let hook = 0;
    let around = false;
    if (peek() === 'in' || peek() === 'on' || peek() === 'at' || (peek() === 'each' && (peek(1) === 'st' || peek(1) === 'ch') && !hasN)) {
      if (peek() !== 'each') pos++;
      while (peek() === 'the' || peek() === 'a' || peek() === 'an') pos++;
      readMods();
      const w = peek();
      if (w === 'next' && peek(1) === 'sp') {
        pos += 2;
        target = 'space';
      } else if ((w === 'sp') || (w === 'first' || w === 'last') && peek(1) === 'sp') {
        pos += w === 'sp' ? 1 : 2;
        target = 'space';
      } else if (w === 'same' && peek(1) === 'sp') {
        pos += 2;
        target = 'same';
      } else if (w === 'each' && /^(sc|hdc|dc|tr)$/.test(peek(1) ?? '') && peek(2) !== 'around' && peek(2) !== 'across' && peek(2) !== 'in') {
        // "dc in each dc (on this side)": across the run of dc, up to the corner
        pos++;
        eachOf = next() as StitchType;
        target = 'each';
      } else if (w === 'each' && peek(1) === 'sp') {
        pos += 2;
        target = 'each-space';
      } else if (w === 'next') {
        pos++;
        if (isNum(peek())) k = Math.min(+next()!, MAX_N);
        if (peek() === 'st' || peek() === 'ch') pos++;
        // "sl st in next 2 dc and in …": the stitches below named by their type
        else if (/^(sc|hdc|dc|tr|slst)$/.test(peek() ?? '') && /^(,|;|and|\)|\]|\*|x)$|^$/.test(peek(1) ?? '')) pos++;
        target = 'next';
      } else if (w === 'each') {
        pos++;
        if (peek() === 'st' || peek() === 'ch') pos++;
        target = 'each';
      } else if (w === 'same') {
        pos++;
        if (peek() === 'st' || peek() === 'ch') pos++;
        target = 'same';
      } else if (w === 'start' && peek(1) === 'st') {
        pos += 2;
        target = 'start';
      } else if (w === 'mr' || w === 'ring') {
        pos++;
        target = 'ring';
      } else if (isNum(w) && toks[pos + 1]?.t === 'ch' && toks[pos + 2]?.t === 'from') {
        hook = +next()!;
        pos += 2;
        if (peek() === 'hook') pos++;
        target = 'from-hook';
      } else if (w === 'st' || w === 'ch' || w === 'first' || w === 'last' || (w === 'this' && (peek(1) === 'st' || peek(1) === 'ch'))) {
        pos++;
        if (peek() === 'st' || peek() === 'ch') pos++;
        target = 'next';
      }
      readMods();
    }
    if (peek() === 'around' || peek() === 'across') { pos++; around = true; }
    readMods();
    const rep = readRep();
    lastType = type;

    // Build one "unit" = stitches worked into a single target (or none for chains).
    const unit = (first: Target): Op[] => {
      if (type === 'inc') return [mk('sc', first, loop, tension), mk('sc', { kind: 'same' }, loop, tension)];
      if (type === 'dec') return [mk('sc', first, loop, tension, 2)];
      const st = type as StitchType;
      if (st === 'ch') return Array.from({ length: n }, () => mk('ch', { kind: 'none' }, loop, tension, 0));
      const ops: Op[] = [mk(st, first, loop, tension)];
      for (let i = 1; i < n; i++) ops.push(mk(st, { kind: 'same' }, loop, tension));
      return ops;
    };

    let ops: Op[];
    if (type === 'ch') ops = unit({ kind: 'none' });
    else if (target === 'ring') {
      // "6 sc in mr": n stitches into the ring
      if (type === 'inc' || type === 'dec') ops = repeatN(unit({ kind: 'ring' }), n);
      else ops = Array.from({ length: n }, () => mk(type as StitchType, { kind: 'ring' }, loop, tension));
    } else if (target === 'start') {
      // "2 dc in the base of the ch 4": back into the stitch the round started in
      ops = [mk(type === 'inc' || type === 'dec' ? 'sc' : (type as StitchType), { kind: 'start' }, loop, tension), ...Array.from({ length: type === 'inc' ? 1 : n - 1 }, () => mk(type === 'inc' ? 'sc' : (type as StitchType), { kind: 'same' }, loop, tension))];
    } else if (target === 'same') {
      if (type === 'inc' || type === 'dec') ops = repeatN(unit({ kind: 'same' }), n);
      else ops = Array.from({ length: n }, () => mk(type as StitchType, { kind: 'same' }, loop, tension));
    } else if (target === 'from-hook') {
      ops = unit({ kind: 'ch-from-hook', n: hook });
      if (around) ops = [...ops, { kind: 'repeat', ops: unit({ kind: 'next' }), times: 'around', src: opts.src }];
    } else if (target === 'space' || target === 'each-space') {
      // "3 dc in next ch-2 sp", "(3 dc, ch 2, 3 dc) in next sp", "sc in each ch-3 sp around"
      const u: Op[] = type === 'inc' || type === 'dec' ? unit({ kind: 'space' }) : [mk(type as StitchType, { kind: 'space' }, loop, tension), ...Array.from({ length: n - 1 }, () => mk(type as StitchType, { kind: 'same' }, loop, tension))];
      ops = target === 'each-space' || around ? [{ kind: 'repeat', ops: u, times: 'around', src: opts.src }] : u;
    } else if (target === 'each' || around) {
      // "2 dc in each st around", "sc around", "inc in each st"
      const u = type === 'inc' || type === 'dec' ? unit({ kind: 'next' }) : unit({ kind: 'next' });
      ops = [{ kind: 'repeat', ops: u, times: eachOf && !around ? { leave: 0, ofType: eachOf } : 'around', src: opts.src }];
      if (depth > 0 && !eachOf) nestedAround = true;
      if (hasN && type !== 'inc' && type !== 'dec' && n > 1) {
        /* n per target already in unit */
      }
    } else {
      // next k: "sc in next 2 st" → 2 units; "6 sc" → 6 single stitches; "2 sc in next st" → one unit of 2
      if (k > 1) ops = repeatN(unit({ kind: 'next' }), k);
      else if (hasN && (type === 'inc' || type === 'dec')) ops = repeatN(unit({ kind: 'next' }), n);
      else if (hasN && peekWasTargetNext(start)) ops = unit({ kind: 'next' });
      else if (hasN) ops = repeatN([mk(type as StitchType, { kind: 'next' }, loop, tension)], n);
      else ops = unit({ kind: 'next' });
    }
    return wrap(ops, rep);
  }

  function peekWasTargetNext(start: number): boolean {
    // true when the phrase contained "in next st" (single target) — n stitches go into one stitch
    // also "in the next st", "in last st", "in first st"
    for (let i = start; i < pos; i++) {
      if (toks[i].t !== 'in') continue;
      const j = toks[i + 1]?.t === 'the' ? i + 2 : i + 1;
      if (['next', 'st', 'last', 'first'].includes(toks[j]?.t)) return true;
    }
    return false;
  }

  function repeatN(ops: Op[], n: number): Op[] {
    return n === 1 ? ops : [{ kind: 'repeat', ops, times: n, src: opts.src }];
  }

  let ops = parseSeq();

  if (evenly) {
    // The base stitch comes from "sc around, …"; a plain pass around is replaced by the even spread.
    const e = evenly as { change: 'inc' | 'dec'; k: number };
    const base = findBase(ops);
    ops = ops.filter((o) => !(o.kind === 'repeat' && o.times === 'around'));
    ops.push({ kind: 'evenly', change: e.change, k: e.k, stitch: base?.type && base.type !== 'ch' ? base.type : 'sc', loop: base?.loop ?? rowLoop, tension: base?.tension ?? 1, src: opts.src, ...(base?.yarn ? { yarn: base.yarn } : {}) });
  }

  // A leading "ch N" in rows / joined rounds is a turning or starting chain.
  if (opts.leadingChIsTurning && ops.length && ops[0].kind === 'stitch' && ops[0].type === 'ch') {
    let n = 0;
    while (ops.length && ops[0].kind === 'stitch' && ops[0].type === 'ch') { ops.shift(); n++; }
    ops.unshift({ kind: 'turning-ch', n, src: opts.src });
  }
  if (nestedAround) res.assumptions.push('"around"/"each stitch" inside a counted repeat: read as one pass around');

  res.ops = ops;
  const meaningful = ops.some((o) => o.kind !== 'turning-ch');
  if (!meaningful && !res.colorChange && !res.yarnMarks && !res.fastenOff && !res.join && !res.turn) res.unreadable = true;
  if (!meaningful && (res.colorChange || res.yarnMarks || res.join)) res.unreadable = ops.length === 0 && !res.turn && !res.join && !res.yarnMarks && !res.colorChange;
  return res;
}

/** All stitches of a group worked into one stitch: the first takes a new stitch, the rest go into the same one. */
function intoOne(ops: Op[], same: boolean, space = false): Op[] {
  let first = !same;
  // "(2 dc, ch 2, 2 dc) in next st": counted stitches inside the group go into that one stitch too
  const flat = (list: Op[]): Op[] => list.flatMap((o) => (o.kind === 'repeat' && typeof o.times === 'number' ? Array.from({ length: o.times }, () => flat(o.ops)).flat() : [o]));
  return flat(ops).map((o) => {
    if (o.kind !== 'stitch' || o.type === 'ch') return o;
    const target: Target = first ? { kind: space ? 'space' : 'next' } : { kind: 'same' };
    first = false;
    return { ...o, target, consumes: 1 };
  });
}

function findBase(ops: Op[]): Extract<Op, { kind: 'stitch' }> | undefined {
  for (const o of ops) {
    if (o.kind === 'stitch') return o;
    if (o.kind === 'repeat') { const f = findBase(o.ops); if (f) return f; }
  }
  return undefined;
}

function containsAround(ops: Op[]): boolean {
  return ops.some((o) => o.kind === 'repeat' && (o.times === 'around' || containsAround(o.ops)));
}

// ---------------------------------------------------------------------------
// Executor: walk the previous row and produce stitches (shared by counting and graph building)

export interface ProducedStitch {
  type: StitchType;
  loop: Loop;
  tension: number;
  targets: number[]; // indices into the previous row's work order; empty for ring/none
  ring: boolean;
  isChain: boolean;
  carry?: boolean;
  /** the yarn named for this stitch in the row, if any */
  yarn?: string;
  /** Worked back along a chain made in this same row (a leaf, a spike, a petal): the index of that
   *  chain stitch in this row. Not a stitch of the row for counting. */
  onChain?: number;
}

export interface ExecResult {
  stitches: ProducedStitch[];
  leftover: number;
  overflow: number;
  turningCh: number;
}

export function execute(ops: Op[], prevCount: number, ringMode: boolean, prevTypes?: StitchType[]): ExecResult {
  const out: ProducedStitch[] = [];
  let p = 0;
  let last = -1;
  let overflow = 0;
  let turningCh = 0;
  let N = ringMode ? 0 : prevCount;
  // the order the previous row's stitches are met in; an oval's round goes back along the chain
  let order: number[] | null = null;
  let firstUsed = -1;
  const at = (q: number) => (order ? order[q] : q);
  let spike: { at: number; left: number } | null = null;

  // a pass round that runs out of stitches part way stops there ("repeat from * for each side",
  // the last corner made at the start of the round) instead of working into nothing
  let aroundDepth = 0;
  let stopPass = false;
  const run = (list: Op[], guard: { n: number }) => {
    for (const op of list) {
      if (stopPass) return;
      if (guard.n++ > 20000) return;
      if (op.kind === 'turning-ch') { turningCh += op.n; continue; }
      if (op.kind === 'skip') { p += op.n; continue; }
      if (op.kind === 'other-side') {
        // back down the other side of the chain: from the one before the last used to the first used
        const from = (last >= 0 ? last : N - 1) - 1;
        const back: number[] = [];
        for (let q = from; q >= Math.max(0, firstUsed); q--) back.push(q);
        order = [...Array.from({ length: p }, (_, q) => at(q)), ...back];
        N = order.length;
        continue;
      }
      if (op.kind === 'evenly') {
        // Spread k inc/dec over the stitches that are left, as evenly as whole stitches allow.
        const rem = ringMode ? 0 : Math.max(0, N - p);
        const per = op.change === 'inc' ? 1 : 2;
        const plain = Math.max(0, rem - op.k * per);
        const y = op.yarn ? { yarn: op.yarn } : {};
        const unit = (n: number): Op[] => [
          ...Array.from({ length: n }, (): Op => ({ kind: 'stitch', type: op.stitch, target: { kind: 'next' }, loop: op.loop, tension: op.tension, consumes: 1, src: op.src, ...y })),
          ...(op.change === 'inc'
            ? [{ kind: 'stitch', type: op.stitch, target: { kind: 'next' }, loop: op.loop, tension: op.tension, consumes: 1, src: op.src, ...y }, { kind: 'stitch', type: op.stitch, target: { kind: 'same' }, loop: op.loop, tension: op.tension, consumes: 1, src: op.src, ...y }] as Op[]
            : [{ kind: 'stitch', type: op.stitch, target: { kind: 'next' }, loop: op.loop, tension: op.tension, consumes: 2, src: op.src, ...y }] as Op[]),
        ];
        for (let i = 0; i < op.k; i++) run(unit(Math.floor(((i + 1) * plain) / op.k) - Math.floor((i * plain) / op.k)), guard);
        continue;
      }
      if (op.kind === 'repeat') {
        if (typeof op.times === 'object') {
          // "sc in each st until 2 sts remain" / "to last 3 sts"
          const stop = N - op.times.leave;
          const ofType = prevTypes ? op.times.ofType : undefined;
          let safety = 0;
          while (!ringMode && p < stop && (!ofType || prevTypes![at(p)] === ofType) && safety++ < 5000) {
            const before = p;
            run(op.ops, guard);
            if (p === before) break;
          }
          continue;
        }
        if (op.times === 'around') {
          if (ringMode) { run(op.ops, guard); continue; }
          let safety = 0;
          aroundDepth++;
          while (p < N && safety++ < 5000) {
            const before = p;
            run(op.ops, guard);
            stopPass = false;
            if (p === before) break;
          }
          aroundDepth--;
        } else for (let i = 0; i < op.times && guard.n <= 20000; i++) run(op.ops, guard);
        continue;
      }
      const st: ProducedStitch = { type: op.type, loop: op.loop, tension: op.tension, targets: [], ring: false, isChain: op.type === 'ch', carry: op.carry };
      if (op.yarn) st.yarn = op.yarn;
      const t = op.target;
      // "ch 4, sl st in 2nd ch from hook, sc in next ch, hdc in next ch": back along the chain just made
      if (t.kind === 'ch-from-hook' && out.length) {
        let run = 0;
        while (run < out.length && out[out.length - 1 - run].isChain && out[out.length - 1 - run].onChain === undefined) run++;
        if (run >= t.n) {
          spike = { at: out.length - t.n, left: run - t.n };
          st.onChain = spike.at;
          out.push(st);
          continue;
        }
      }
      if (spike && spike.left > 0 && t.kind === 'next' && op.type !== 'ch') {
        spike.at--; spike.left--;
        st.onChain = spike.at;
        out.push(st);
        continue;
      }
      spike = null;
      if (aroundDepth > 0 && !ringMode && p >= N && N > 0 && (t.kind === 'next' || t.kind === 'space') && op.type !== 'ch') { stopPass = true; return; }
      if (t.kind === 'none') { /* chain */ }
      else if (t.kind === 'ring' || (ringMode && t.kind !== 'same')) st.ring = true;
      else if (t.kind === 'start') { const q = at(0); st.targets = [q]; last = q; }
      else if (t.kind === 'same') {
        if (ringMode || last < 0) st.ring = ringMode;
        else st.targets = [last];
        if (ringMode) st.ring = true;
      } else {
        if (t.kind === 'space' && prevTypes?.includes('ch')) {
          // into the next chain space: past any stitches up to it, then the whole run of chains
          const isCh = (q: number) => prevTypes[at(q)] === 'ch';
          while (p < N && !isCh(p)) p++;
          if (p < N) {
            const run: number[] = [];
            while (p < N && isCh(p)) run.push(at(p++));
            const q = run[Math.floor((run.length - 1) / 2)];
            st.targets.push(q); last = q; if (firstUsed < 0) firstUsed = q;
          } else overflow++;
          out.push(st);
          continue;
        }
        if (t.kind === 'ch-from-hook') p = Math.max(0, t.n - 1);
        for (let c = 0; c < op.consumes; c++) {
          if (p < N) { const q = at(p); st.targets.push(q); last = q; if (firstUsed < 0) firstUsed = q; p++; }
          else { overflow++; if (N > 0) { const q = at(N - 1); st.targets.push(q); last = q; } }
        }
      }
      out.push(st);
    }
  };
  run(ops, { n: 0 });
  return { stitches: out, leftover: Math.max(0, N - p), overflow, turningCh };
}

/**
 * The pattern said "ch 3 (counts as first dc)" on an earlier round: a later round's starting chain of
 * that length counts as that stitch too, also after slip stitches that move over to a space
 * ("sl st in next 2 dc and in ch-2 sp, ch 3, (2 dc, ch 2, 3 dc) in same sp").
 */
export function chainCountsAs(ops: Op[], n: number, as: StitchType): Op[] | null {
  const out = [...ops];
  if (out[0]?.kind === 'turning-ch' && out[0].n === n) {
    out[0] = { kind: 'stitch', type: as, target: { kind: 'next' }, loop: 'both', tension: 1, consumes: 1, src: out[0].src };
    return out;
  }
  let i = 0;
  const slstOnly = (o?: Op): boolean => !!o && ((o.kind === 'stitch' && o.type === 'slst') || (o.kind === 'repeat' && o.ops.every(slstOnly)));
  while (slstOnly(out[i])) i++;
  if (i === 0) return null;
  let j = i;
  while (out[j]?.kind === 'stitch' && (out[j] as Extract<Op, { kind: 'stitch' }>).type === 'ch') j++;
  if (j - i !== n) return null;
  const src = out[i].src;
  out.splice(i, n, { kind: 'stitch', type: as, target: { kind: 'same' }, loop: 'both', tension: 1, consumes: 1, src });
  return out;
}

/**
 * Every stitch the row makes, chains and the stitches worked back along them included, as some
 * patterns count a round with a point in it ("ch 2, sc in second ch from hook" = 2). The chains
 * skipped next to the hook are the turn, not stitches, as on a foundation chain.
 */
export function countMade(r: ExecResult): number {
  let skipped = 0;
  r.stitches.forEach((s, i) => {
    if (s.onChain !== undefined && r.stitches[i - 1]?.isChain) skipped += i - 1 - s.onChain;
  });
  return r.stitches.length - skipped;
}

export function countOf(r: ExecResult, unit: string): number {
  if (unit === 'loops') {
    let loops = 0;
    let inChain = false;
    for (const s of r.stitches) {
      if (s.isChain && !inChain) loops++;
      inChain = s.isChain || s.onChain !== undefined;
    }
    return loops;
  }
  // slip stitches at the start that only move over to where the round begins are not counted
  const firstReal = r.stitches.findIndex((s) => !s.isChain && s.type !== 'slst' && s.onChain === undefined);
  return r.stitches.filter((s, i) => !s.isChain && s.onChain === undefined && !(firstReal > 0 && i < firstReal && s.type === 'slst')).length;
}
