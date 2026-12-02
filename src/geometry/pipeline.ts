import type { Pattern } from '../model/types';
import { buildGraph, type GEdge, type StitchGraph } from '../graph/build';
import { computeSizing, type Sizing, type UserMaterials } from './sizing';
import { isStandaloneContainer, isUpright, seed, type MarkerAnchor } from './seed';
import { triangulate } from './mesh';
import type { SolverInput } from './solver';

export interface Model {
  pattern: Pattern;
  sizing: Sizing;
  graph: StitchGraph;
  tris: Uint32Array;
  triPiece: Uint16Array;
  /** Triangles under a chain space (a granny square's holes): kept for normals, not drawn. */
  holes: Uint8Array;
  markers: MarkerAnchor[];
  solverInput: SolverInput;
}

const STIFF = { yarn: 1, into: 1, ring: 0.6, join: 0.7, seam: 0.5 } as const;
/** How hard stuffed yarn resists stretching (1 = rigid). Lower = looser yarn, rounder stuffed shapes. */
const STRETCH_GIVE = 0.3;

/**
 * A motif with the same number of corners (3 to 8) on every round that has any (a granny square, a
 * hexagon) is blocked to that polygon, not to a circle.
 */
function motifCorners(rows: { corners?: number[]; anchors: number[]; nodes: number[] }[]): (number[] | undefined)[] | undefined {
  const ks = new Set(rows.filter((r) => r.corners).map((r) => r.corners!.length));
  if (ks.size !== 1) return undefined;
  const k = [...ks][0];
  if (k < 3 || k > 8) return undefined;
  const out: (number[] | undefined)[] = rows.map((r) => r.corners);
  // rounds without corner groups of their own (the first round into the ring, a plain border) take
  // their corners from the round worked into them, or from the round they are worked into
  for (let pass = 0; pass < rows.length; pass++) {
    let changed = false;
    for (let i = 0; i < rows.length; i++) {
      if (out[i]) continue;
      const above = out[i + 1];
      if (above) {
        const cs = [...new Set(above.map((c) => rows[i + 1].anchors[c]).filter((a) => a >= 0))].sort((a, b) => a - b);
        if (cs.length === k) { out[i] = cs; changed = true; continue; }
      }
      const below = out[i - 1];
      if (below) {
        const A = rows[i].anchors;
        const cs = below.map((c) => { let best = 0, d = Infinity; A.forEach((a, j) => { if (a >= 0 && Math.abs(a - c) < d) { d = Math.abs(a - c); best = j; } }); return best; });
        if (new Set(cs).size === k) { out[i] = cs.sort((a, b) => a - b); changed = true; }
      }
    }
    if (!changed) break;
  }
  return out;
}

/**
 * A stalk: four or more rounds in a row of at most 8 stitches each (a pompom's stem, an antenna, a
 * stalk). A tube that narrow takes no stuffing and stands out stiffly (often with a wire in it)
 * instead of folding up: each stitch is braced to the one two rounds below it.
 */
function stalkOf(graph: StitchGraph, pi: StitchGraph['instances'][number]): { nodes: number[]; brace: GEdge[] } {
  const rows = pi.rows.filter((r) => r.row > 0);
  const nodes: number[] = [], brace: GEdge[] = [];
  if (pi.stuffed === 0 || pi.piece.construction === 'rows') return { nodes, brace };
  let i = 0;
  while (i < rows.length) {
    let j = i;
    while (j < rows.length && rows[j].nodes.length <= 8 && rows[j].nodes.length >= 4) j++;
    if (j - i >= 4) {
      const run = rows.slice(i, j);
      for (const r of run) nodes.push(...r.nodes);
      // stitch-by-stitch: round k+2's stitch j above round k's stitch j (same count all the way)
      for (let k = 0; k + 2 < run.length; k++) {
        const a = run[k].nodes, b = run[k + 2].nodes;
        if (a.length !== b.length) continue;
        a.forEach((id, q) => brace.push({ a: id, b: b[q], kind: 'into', rest: graph.nodes[run[k + 1].nodes[q]].h + graph.nodes[b[q]].h }));
      }
    }
    i = Math.max(j, i + 1);
  }
  return { nodes, brace };
}

/** A flat piece worked in rounds (a coaster, a granny square): its closed rounds, for rounding out
 *  (or squaring up), without the slip stitches each round starts with to move across the round
 *  below: those lie on the round below, not on this one. */
function roundsOf(graph: StitchGraph, pi: StitchGraph['instances'][number]): { rings?: number[][]; ringCorners?: (number[] | undefined)[]; ringR?: number[] } {
  if (!pi.flat || pi.piece.flatten || pi.piece.construction === 'rows' || pi.stuffed !== 0 || pi.piece.base) return {};
  const rows = pi.rows.filter((r) => r.closed && r.row > 0);
  const nodes = graph.nodes;
  const lead = rows.map((r) => {
    let k = 0;
    while (k < r.nodes.length - 1 && nodes[r.nodes[k]].type === 'slst') k++;
    return k === r.nodes.length - 1 ? 0 : k;
  });
  const rings = rows.map((r, i) => r.nodes.slice(lead[i]));
  const cs = motifCorners(rows)?.map((c, i) => c?.map((j) => j - lead[i]).filter((j) => j >= 0));
  return {
    rings,
    ringCorners: cs,
    ringR: rings.map((r) => r.reduce((a, id) => a + nodes[id].w, 0) / (2 * Math.PI)),
  };
}

/**
 * The rounds a stuffed piece is measured round to tell when it is full: its widest rounds (the narrower
 * ones lie flat and bunched at the ends, or are held out by wider rounds next to them, however full
 * the piece is), with the length of yarn in each.
 */
function girthsOf(graph: StitchGraph, pi: StitchGraph['instances'][number]): { nodes: number[]; rest: number }[] | undefined {
  if (pi.stuffed === 0) return undefined;
  // (an open piece, a snout or a head left open at the neck, is held by the edge it is sewn on by,
  // which keeps its length whatever the stuffing does, and the rounds next to that edge with it:
  // those say nothing about how full it is)
  const all = pi.rows.filter((r) => r.row > 0);
  const upTo = pi.piece.finish === 'closed' ? all.length : all.length - 3;
  const rows = all.filter((r, i) => i < upTo && r.closed && r.nodes.length >= 6);
  const most = Math.max(0, ...rows.map((r) => r.nodes.length));
  const out = rows.filter((r) => r.nodes.length >= most * 0.95).map((r) => ({ nodes: r.nodes, rest: r.nodes.slice(1).reduce((a, id) => a + graph.nodes[id].w, 0) }));
  return out.length >= (pi.piece.finish === 'closed' ? 1 : 2) ? out : undefined;
}

/** Parse result → sized stitch graph → seeded positions → solver input. */
export function buildModel(pattern: Pattern, user: UserMaterials, warm?: Map<string, [number, number, number]>): Model {
  const sizing = computeSizing(pattern, user);
  const graph = buildGraph(pattern, sizing);
  const s = seed(graph, pattern, sizing.w);
  const { tris, triPiece, holes } = triangulate(graph);

  // warm start: reuse solved positions for stitches that did not change
  if (warm && warm.size) {
    // how far each kept stitch moved from its seed while it was solved
    const off = new Map<number, [number, number, number]>();
    graph.nodes.forEach((n) => {
      const q = warm.get(n.key);
      if (q && Number.isFinite(q[0]) && Number.isFinite(q[1]) && Number.isFinite(q[2])) off.set(n.id, [q[0] - s.pos[n.id * 3], q[1] - s.pos[n.id * 3 + 1], q[2] - s.pos[n.id * 3 + 2]]);
    });
    if (off.size > graph.nodes.length * 0.3) {
      // a new stitch (rows 31-35 added to a 30-row panel) moves with what it is worked into, or
      // with the stitch made before it. Left at its seed, it lands over the solved rows (the solver
      // recentres the piece, the seed doesn't) and the panel folds there into a flap at the edge.
      const from = new Map<number, number[]>();
      for (const e of graph.edges) if (e.kind === 'into' || e.kind === 'yarn') (from.get(e.b) ?? from.set(e.b, []).get(e.b)!).push(e.a);
      const mean = (ids: number[]): [number, number, number] | undefined => {
        const o = ids.map((id) => off.get(id)).filter((v) => !!v);
        return o.length ? [0, 1, 2].map((k) => o.reduce((a, v) => a + v[k], 0) / o.length) as [number, number, number] : undefined;
      };
      for (const pi of graph.instances) {
        const fallback = mean(pi.nodeIds);
        if (!fallback) continue; // a whole new piece: placed by its own seed
        for (const id of [...pi.nodeIds].sort((a, b) => a - b)) {
          if (off.has(id)) continue;
          off.set(id, mean(from.get(id) ?? []) ?? fallback);
        }
      }
      graph.nodes.forEach((n) => {
        const o = off.get(n.id);
        if (o) for (let k = 0; k < 3; k++) s.pos[n.id * 3 + k] += o[k];
      });
    }
  }

  const stalks = graph.instances.map((pi) => stalkOf(graph, pi));
  // a flattened piece (an ear) is two layers sewn together: stiff enough to stand out from where it
  // is sewn instead of lying down on the head. Each stitch is braced to the one two rounds below.
  const parentOf = new Map<number, { a: number; rest: number }>();
  for (const e of graph.edges) if (e.kind === 'into' && !parentOf.has(e.b)) parentOf.set(e.b, { a: e.a, rest: e.rest });
  for (const pi of graph.instances) {
    if (!pi.piece.flatten || pi.stuffed > 0) continue;
    const mine = new Set(pi.nodeIds);
    const brace: GEdge[] = [];
    for (const id of pi.nodeIds) {
      const b = parentOf.get(id), a = b && parentOf.get(b.a);
      if (b && a && mine.has(a.a)) brace.push({ a: a.a, b: id, kind: 'into', rest: (a.rest + b.rest) * 0.95 });
    }
    // pressed flat, its front and back layers lie against each other: tie each stitch of a round to
    // the one facing it on the other layer. Held only by the pull towards its plane, a small pouch
    // (a bee's wing) puffed back up into a lumpy ball as the smoothing evened it out.
    const n = s.planeNormals.get(pi);
    if (n) for (const r of pi.rows) {
      if (r.row <= 0 || r.nodes.length < 4) continue;
      const c = [0, 1, 2].map((k) => r.nodes.reduce((t, id) => t + s.pos[id * 3 + k], 0) / r.nodes.length);
      const at = (id: number) => [0, 1, 2].map((k) => s.pos[id * 3 + k] - c[k]);
      const off = (id: number) => { const v = at(id); return v[0] * n[0] + v[1] * n[1] + v[2] * n[2]; };
      const dm = Math.max(1e-6, ...r.nodes.map((id) => Math.abs(off(id))));
      const front = r.nodes.filter((id) => off(id) > dm * 0.2), back = r.nodes.filter((id) => off(id) < -dm * 0.2);
      const flatAt = (id: number) => { const v = at(id), d = off(id); return [v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d]; };
      for (const id of front) {
        const p = flatAt(id);
        let best = -1, bd = Infinity;
        for (const q of back) { const v = flatAt(q); const d = (v[0] - p[0]) ** 2 + (v[1] - p[1]) ** 2 + (v[2] - p[2]) ** 2; if (d < bd) { bd = d; best = q; } }
        if (best >= 0) brace.push({ a: id, b: best, kind: 'join', rest: Math.hypot(graph.nodes[id].h * 0.6, Math.sqrt(bd)) });
      }
    }
    stalks.push({ nodes: [], brace });
  }
  // fastened off and closed: the tail through the last round's front loops draws it together, so
  // tie each of its stitches to the one opposite, short, or the end stays a wide hole that the
  // last stitches have to stretch across like spokes
  const cinch: typeof graph.edges = [];
  for (const pi of graph.instances) {
    const last = pi.rows[pi.rows.length - 1];
    if (pi.piece.finish !== 'closed' || !last?.closed || last.nodes.length < 3 || last.nodes.length > 12) continue;
    const L = last.nodes, n = L.length, half = n >> 1;
    for (let j = 0; j < (n % 2 ? n : half); j++) cinch.push({ a: L[j], b: L[(j + half) % n], kind: 'join', rest: graph.nodes[L[j]].w * 1.3 });
  }
  const sticks = s.seamEdges.filter((e) => e.stick !== undefined);
  // a stitch held on the surface by a stick is already sewn there: a second, shorter seam between
  // the same two stitches fights the stick's clearance (the seam pulls the host out to the stitch,
  // the stick pushes the stitch back off), and the pair walks outward frame after frame, dragging
  // the host with it. A bow tie sewn to a doll's chest tipped the whole doll forward this way.
  const held = new Set(sticks.filter((e) => e.stick! > 0).map((e) => `${e.a}:${e.b}`));
  const seams = s.seamEdges.filter((e) => e.stick === undefined && !held.has(`${e.a}:${e.b}`) && !held.has(`${e.b}:${e.a}`));
  // a flattened piece's first round is pressed flat round its ring too: the ring drawn tight holds
  // it in a circle half as wide as the pressed round, and the round bunches up into lumps there
  const pressed = new Set<number>();
  for (const pi of graph.instances) if (pi.piece.flatten && pi.stuffed === 0 && pi.centre !== undefined) pressed.add(pi.centre);
  const spokes = graph.edges.map((e) => {
    if (e.kind !== 'ring' || !pressed.has(e.a)) return e;
    const d = Math.hypot(s.pos[e.a * 3] - s.pos[e.b * 3], s.pos[e.a * 3 + 1] - s.pos[e.b * 3 + 1], s.pos[e.a * 3 + 2] - s.pos[e.b * 3 + 2]);
    return { ...e, rest: Math.max(e.rest, d) };
  });
  const all = [...spokes, ...cinch, ...seams, ...stalks.flatMap((q) => q.brace)];
  const stick = new Float32Array(sticks.length * 3);
  sticks.forEach((e, i) => stick.set([e.a, e.b, e.stick!], i * 3));
  const beside = new Float32Array(sticks.length * 3);
  sticks.forEach((e, i) => { if (e.beside) beside.set(e.beside, i * 3); });
  const stuffedNode = new Uint8Array(graph.nodes.length);
  for (const pi of graph.instances) if (pi.stuffed > 0) for (const id of pi.nodeIds) stuffedNode[id] = 1;
  // the open edge of a stuffed piece is sewn to something (a head, a lid): it keeps its length
  for (const pi of graph.instances) {
    if (pi.stuffed > 0 && pi.piece.finish !== 'closed') for (const id of pi.rows[pi.rows.length - 1]?.nodes ?? []) stuffedNode[id] = 0;
  }
  // the chain between two legs (the crotch) is a bridge, not stuffed fabric: it keeps its length,
  // which keeps the legs apart. Bunched up, it lets them close in and the body above twists.
  for (const pi of graph.instances) for (const id of pi.baseChains ?? []) stuffedNode[id] = 0;
  // a stalk is too narrow to take stuffing: it keeps its length instead of bunching up
  for (const q of stalks) for (const id of q.nodes) stuffedNode[id] = 0;
  // a cluster worked into a chain space (a granny square's 3 dc) stands side by side along the
  // space, not all on one point: the farther ones reach the space from a little way along it, so
  // their tie to the one point that stands for the space may be longer than the stitch is tall
  // (held to one length, the cluster's tops sit on an arc round the space and the sides scallop)
  const spaceKids = new Map<number, number>();
  for (const e of graph.edges) if (e.kind === 'into' && graph.nodes[e.a].type === 'ch') spaceKids.set(e.a, (spaceKids.get(e.a) ?? 0) + 1);
  const edges = new Float32Array(all.length * 5);
  const give = new Float32Array(all.length);
  all.forEach((e, i) => {
    if (e.kind === 'into' && (spaceKids.get(e.a) ?? 0) >= 3 && !stuffedNode[e.b]) {
      give[i] = 1;
      edges.set([e.a, e.b, e.rest * 1.6, STIFF.into, 1 / 1.6], i * 5);
      return;
    }
    // stuffed fabric: the yarn gives a little under pressure instead of staying fully stretched
    give[i] = (e.kind === 'yarn' || e.kind === 'into') && stuffedNode[e.a] && stuffedNode[e.b] ? STRETCH_GIVE : 1;
    const slack = (e.kind === 'yarn' || e.kind === 'into') && stuffedNode[e.a] && stuffedNode[e.b] ? 0.7 : 1;
    edges.set([e.a, e.b, e.rest, STIFF[e.kind], slack], i * 5);
  });
  const fixed = new Uint8Array(graph.nodes.length);
  const wrapped = (pi: (typeof graph.instances)[number]) => pi.stuffed === 0 && pi.piece.construction === 'rows' && pattern.seams.some((q) => q.piece === pi.piece.id && q.hint === 'wrap');
  // a hat's brim: rounds after a front-loop round, the last much wider than the fold
  const brimOf = (pi: (typeof graph.instances)[number]) => {
    if (pi.stuffed > 0 || pi.piece.construction === 'rows') return undefined;
    const rs = pi.rows.filter((r) => r.row > 0 && r.nodes.length);
    for (let k = rs.length - 1; k >= Math.max(1, rs.length - 4); k--) {
      if (rs[k].loop === 'FLO' && rs[rs.length - 1].nodes.length >= rs[k].nodes.length * 1.4) {
        const rings = rs.slice(k + 1).map((r) => r.nodes);
        return { top: rs[0].nodes, fold: rs[k].nodes, rings, radius: rings.map((r) => r.reduce((a, id) => a + graph.nodes[id].w, 0) / (2 * Math.PI) * 0.92) };
      }
    }
    return undefined;
  };
  // each stuffed piece's stitches into the round below (how tall its rounds stand)
  const rise = new Map<(typeof graph.instances)[number], number[]>();
  {
    const own = new Map<number, (typeof graph.instances)[number]>();
    for (const pi of graph.instances) if (pi.stuffed > 0) for (const id of pi.nodeIds) own.set(id, pi);
    all.forEach((e, i) => {
      const pi = own.get(e.a);
      if (e.kind !== 'into' || !pi || own.get(e.b) !== pi || !(give[i] < 1) || !(e.rest > 0)) return;
      (rise.get(pi) ?? rise.set(pi, []).get(pi)!).push(i);
    });
  }
  const instances = graph.instances.map((pi) => {
    let h = 0;
    for (const id of pi.nodeIds) h += graph.nodes[id].h;
    const crease: number[] = [];
    for (const r of pi.rows) if (r.loop !== 'both') crease.push(...r.nodes);
    const planeNormal = s.planeNormals.get(pi) ?? [0, 1, 0];
    // a flattened cup (ears) is a pouch: two layers of fabric, front and back, a yarn apart.
    // Remember which layer each stitch is on (from the squashed seed) so they don't merge.
    let side: number[] | undefined;
    if (pi.piece.flatten) {
      const c = [0, 0, 0];
      for (const id of pi.nodeIds) for (let k = 0; k < 3; k++) c[k] += s.pos[id * 3 + k] / pi.nodeIds.length;
      const d = pi.nodeIds.map((id) => (s.pos[id * 3] - c[0]) * planeNormal[0] + (s.pos[id * 3 + 1] - c[1]) * planeNormal[1] + (s.pos[id * 3 + 2] - c[2]) * planeNormal[2]);
      const dm = Math.max(1e-6, ...d.map(Math.abs));
      side = d.map((x) => (Math.abs(x) < dm * 0.2 ? 0 : Math.sign(x)));
    }
    return {
      nodeIds: pi.nodeIds,
      stuffed: pi.stuffed,
      // a flat circle worked in rounds (a coaster): every closed round, for rounding out
      brim: brimOf(pi),
      ...roundsOf(graph, pi),
      girths: girthsOf(graph, pi),
      rise: rise.get(pi),
      stalk: stalks[graph.instances.indexOf(pi)].nodes.length ? stalks[graph.instances.indexOf(pi)].nodes : undefined,
      // (and a strip wrapped round something, a veil or a collar, hangs from where it is tied)
      // (lightly: it hangs off a small part, a bun, that would topple under a skirt's weight)
      drape: pi.piece.base && !isUpright(pi) && pi.stuffed === 0 ? 0.04 : wrapped(pi) ? 0.012 : 0,
      closed: pi.piece.finish === 'closed',
      // a basket stands on its base: the base sits flat instead of bulging down under it
      shape: isStandaloneContainer(pattern, pi.piece) ? { ...pi.piece.shape, flatBottom: true } : pi.piece.shape,
      // a strip wrapped round something (a collar, a scarf, a veil) is bent round it, not flat
      flat: pi.flat && !wrapped(pi),
      side,
      planeNormal,
      hAvg: h / Math.max(1, pi.nodeIds.length),
      crease,
    };
  });
  const solverInput: SolverInput = {
    pos: s.pos, edges, tris, triPiece, instances,
    smoothing: Math.min(0.35, 0.08 * sizing.stiffness),
    fixed,
    give,
    stick,
    beside,
  };
  return { pattern, sizing, graph, tris, triPiece, holes, markers: s.markers, solverInput };
}
