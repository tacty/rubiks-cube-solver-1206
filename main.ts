// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
//
// One program, Node 22, built-ins only. It reads every /input/<id>/cube.txt
// (a 54-letter facelet string, Kociemba order U R F D L B) and writes a
// solving move string to /output/<id>/solution.txt, half-turn metric.
//
// Method: Herbert Kociemba's two-phase algorithm, implemented here from the
// published description (coordinates, move tables and pruning tables built
// at run time, iterative-deepening search). Phase 1 drives the cube into
// the subgroup <U, D, R2, F2, L2, B2>; phase 2 finishes inside it.
//
// The same cube is searched from six views: the three choices of which
// axis plays the U/D role, each also as its inverse cube. A view that is
// awkward for one axis is often short for another, so six modest searches
// beat one long one. Budgets are counted search nodes, never the clock,
// so two runs write the same bytes. The total node pool is capped well
// inside the 60 s wall: a previous run at roughly half the wall locally
// timed out on the final set, so this one targets a third of it.
//
// No network, no clock reads, no randomness.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ------------------------------------------------------------------ cube model
//
// A cube as cubies: cp/co are the 8 corners, ep/eo the 12 edges.
// Corner slots: 0 URF, 1 UFL, 2 ULB, 3 UBR, 4 DFR, 5 DLF, 6 DBL, 7 DRB.
// Edge slots:   0 UR, 1 UF, 2 UL, 3 UB, 4 DR, 5 DF, 6 DL, 7 DB,
//               8 FR, 9 FL, 10 BL, 11 BR.
// A quarter turn of a face sends the cubie at slot P[i] to slot i and adds
// O[i] to its orientation (corners mod 3, edges mod 2). Faces in U R F D L B
// order.

const FACE_NAMES = 'URFDLB';

const CP = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const CO = [
  [0, 0, 0, 0, 0, 0, 0, 0], // U
  [2, 0, 0, 1, 1, 0, 0, 2], // R
  [1, 2, 0, 0, 2, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 1, 2, 0, 0, 2, 1, 0], // L
  [0, 0, 1, 2, 0, 0, 2, 1], // B
];
const EP = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const EO = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // U
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // R
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0], // F
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // D
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], // L
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1], // B
];

interface Cubies {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function solvedCubies(): Cubies {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

// Scratch space for quarterTurn: the search replays phase-1 paths often,
// so a turn must not allocate.
const SCR_CP = new Array<number>(8);
const SCR_CO = new Array<number>(8);
const SCR_EP = new Array<number>(12);
const SCR_EO = new Array<number>(12);

/** Applies one clockwise quarter turn of face f to c, in place. */
function quarterTurn(c: Cubies, f: number): void {
  const p = CP[f];
  const o = CO[f];
  for (let i = 0; i < 8; i++) {
    SCR_CP[i] = c.cp[p[i]];
    SCR_CO[i] = (c.co[p[i]] + o[i]) % 3;
  }
  const q = EP[f];
  const e = EO[f];
  for (let i = 0; i < 12; i++) {
    SCR_EP[i] = c.ep[q[i]];
    SCR_EO[i] = (c.eo[q[i]] + e[i]) % 2;
  }
  for (let i = 0; i < 8; i++) {
    c.cp[i] = SCR_CP[i];
    c.co[i] = SCR_CO[i];
  }
  for (let i = 0; i < 12; i++) {
    c.ep[i] = SCR_EP[i];
    c.eo[i] = SCR_EO[i];
  }
}

/** Applies move m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter). */
function applyMove(c: Cubies, m: number): void {
  const f = (m / 3) | 0;
  const times = (m % 3) + 1;
  for (let k = 0; k < times; k++) quarterTurn(c, f);
}

/** The inverse cube: solving it and reversing the moves solves c. */
function inverseCube(c: Cubies): Cubies {
  const inv = solvedCubies();
  for (let i = 0; i < 8; i++) {
    inv.cp[c.cp[i]] = i;
    inv.co[c.cp[i]] = (3 - c.co[i]) % 3;
  }
  for (let i = 0; i < 12; i++) {
    inv.ep[c.ep[i]] = i;
    inv.eo[c.ep[i]] = c.eo[i];
  }
  return inv;
}

// ------------------------------------------------------- facelet string input
//
// Facelet index = face*9 + position (row-major, faces U R F D L B).
// Corner slots list their three facelets in U/D-first order; edge slots
// list their two. Colour names use the same slot order as the cubies.

const CORNER_SLOTS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_SLOTS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const CORNER_FACELETS = [
  [8, 9, 20], // URF: U9 R1 F3
  [6, 18, 38], // UFL: U7 F1 L3
  [0, 36, 47], // ULB: U1 L1 B3
  [2, 45, 11], // UBR: U3 B1 R3
  [29, 26, 15], // DFR: D3 F9 R7
  [27, 44, 24], // DLF: D1 L9 F7
  [33, 53, 42], // DBL: D7 B9 L7
  [35, 17, 51], // DRB: D9 R9 B7
];
const EDGE_FACELETS = [
  [5, 10], // UR
  [7, 19], // UF
  [3, 37], // UL
  [1, 46], // UB
  [32, 16], // DR
  [28, 25], // DF
  [30, 43], // DL
  [34, 52], // DB
  [23, 12], // FR
  [21, 41], // FL
  [50, 39], // BL
  [48, 14], // BR
];

function cubeFromFacelets(s: string): Cubies | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACE_NAMES[i]) return null;
  const c = solvedCubies();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    const fl = CORNER_FACELETS[i];
    let ori = 0;
    while (ori < 3 && s[fl[ori]] !== 'U' && s[fl[ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const a = s[fl[ori]];
    const b = s[fl[(ori + 1) % 3]];
    const d = s[fl[(ori + 2) % 3]];
    let j = -1;
    for (let k = 0; k < 8; k++) {
      const name = CORNER_SLOTS[k];
      if (name[0] === a && name[1] === b && name[2] === d) {
        j = k;
        break;
      }
    }
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
  for (let i = 0; i < 12; i++) {
    const fl = EDGE_FACELETS[i];
    const a = s[fl[0]];
    const b = s[fl[1]];
    let j = -1;
    let o = 0;
    for (let k = 0; k < 12; k++) {
      const name = EDGE_SLOTS[k];
      if (name[0] === a && name[1] === b) {
        j = k;
        o = 0;
        break;
      }
      if (name[0] === b && name[1] === a) {
        j = k;
        o = 1;
        break;
      }
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ------------------------------------------------------------------ views
//
// A view rotates the whole cube so a different axis is U/D, then renames
// colours so the centres are standard again. Facelet geometry (position
// and outward normal, from the slot names) gives the rotation permutation
// directly; a solution move on the rotated face maps back to the original
// face that rotated into it, with the same power.

const AXIS: Record<string, number[]> = {
  R: [1, 0, 0],
  L: [-1, 0, 0],
  U: [0, 1, 0],
  D: [0, -1, 0],
  F: [0, 0, 1],
  B: [0, 0, -1],
};

function slotPos(name: string): number[] {
  const p = [0, 0, 0];
  for (const ch of name) {
    const a = AXIS[ch];
    p[0] += a[0];
    p[1] += a[1];
    p[2] += a[2];
  }
  return p;
}

const FACELET_POS: number[][] = new Array(54);
const FACELET_NORMAL: number[][] = new Array(54);
for (let i = 0; i < 6; i++) {
  FACELET_POS[9 * i + 4] = AXIS[FACE_NAMES[i]];
  FACELET_NORMAL[9 * i + 4] = AXIS[FACE_NAMES[i]];
}
CORNER_SLOTS.forEach((name, i) => {
  for (const idx of CORNER_FACELETS[i]) {
    FACELET_POS[idx] = slotPos(name);
    FACELET_NORMAL[idx] = AXIS[FACE_NAMES[(idx / 9) | 0]];
  }
});
EDGE_SLOTS.forEach((name, i) => {
  for (const idx of EDGE_FACELETS[i]) {
    FACELET_POS[idx] = slotPos(name);
    FACELET_NORMAL[idx] = AXIS[FACE_NAMES[(idx / 9) | 0]];
  }
});
const FACELET_BY_GEOM = new Map<string, number>();
for (let i = 0; i < 54; i++) {
  FACELET_BY_GEOM.set(FACELET_POS[i].join(',') + '|' + FACELET_NORMAL[i].join(','), i);
}

// Rotations as [axis, sign] per output component: identity; about the
// F/B axis (R becomes U); about the R/L axis (U becomes F).
const ROTATIONS: [number, number][][] = [
  [
    [0, 1],
    [1, 1],
    [2, 1],
  ],
  [
    [1, -1],
    [0, 1],
    [2, 1],
  ],
  [
    [0, 1],
    [2, -1],
    [1, 1],
  ],
];

interface View {
  cube: Cubies;
  /** faceMap[face in the view] = original face index. */
  faceMap: number[];
  inverse: boolean;
}

function rotatedView(s: string, rot: [number, number][]): { cube: Cubies; faceMap: number[] } {
  const apply = (v: number[]): number[] => [
    rot[0][1] * v[rot[0][0]],
    rot[1][1] * v[rot[1][0]],
    rot[2][1] * v[rot[2][0]],
  ];
  const out = new Array<string>(54);
  const rename = new Array<string>(6); // original face -> colour name in view
  const faceMap = new Array<number>(6); // view face -> original face
  for (let i = 0; i < 54; i++) {
    const dest = FACELET_BY_GEOM.get(
      apply(FACELET_POS[i]).join(',') + '|' + apply(FACELET_NORMAL[i]).join(','),
    ) as number;
    out[dest] = s[i];
    if (i % 9 === 4) {
      const origFace = (i / 9) | 0;
      const viewFace = (dest / 9) | 0;
      rename[origFace] = FACE_NAMES[viewFace];
      faceMap[viewFace] = origFace;
    }
  }
  const renamed = out.map((ch) => rename[FACE_NAMES.indexOf(ch)]).join('');
  const cube = cubeFromFacelets(renamed);
  if (cube === null) throw new Error('rotated view is not a cube');
  return { cube, faceMap };
}

/** The six views of one cube: three axes, each plain and inverted. */
function viewsOf(s: string): View[] {
  const views: View[] = [];
  for (const rot of ROTATIONS) {
    const { cube, faceMap } = rotatedView(s, rot);
    views.push({ cube, faceMap, inverse: false });
    views.push({ cube: inverseCube(cube), faceMap, inverse: true });
  }
  return views;
}

/** Maps a solution found in a view back to moves on the original cube. */
function mapBack(view: View, sol: number[]): number[] {
  let moves = sol;
  if (view.inverse) {
    moves = sol
      .slice()
      .reverse()
      .map((m) => {
        const f = (m / 3) | 0;
        const p = m % 3;
        return f * 3 + (p === 1 ? 1 : 2 - p);
      });
  }
  return moves.map((m) => view.faceMap[(m / 3) | 0] * 3 + (m % 3));
}

// ------------------------------------------------------------------ combinatorics

function binom(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

/** Lehmer rank of p[start..start+n), a permutation up to a constant offset. */
function lehmerRank(p: number[], start: number, n: number): number {
  let v = 0;
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let j = i + 1; j < n; j++) if (p[start + j] < p[start + i]) d++;
    v = v * (n - i) + d;
  }
  return v;
}

/** Inverse: permutation of 0..n-1 with the given Lehmer rank. */
function lehmerUnrank(v: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const d = (v / f) | 0;
    v = v % f;
    out.push(avail.splice(d, 1)[0]);
  }
  return out;
}

// ------------------------------------------------------------------ coordinates
//
// Phase 1: twist (corner orientation, 2187), flip (edge orientation, 2048),
// slicePos (which 4 of the 12 edge slots hold the UD-slice edges FR FL BL
// BR, as a combination index, 495; solved is 494).
// Phase 2: cornerPerm (40320), edgeUDPerm (permutation of the 8 non-slice
// edges over the 8 UD slots, 40320), slicePerm (permutation of the 4 slice
// edges over the 4 slice slots, 24).

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_SLICE = 495;
const N_SLICE_PERM = 24;
const N_PERM = 40320;

function twistOf(c: Cubies): number {
  let v = 0;
  for (let i = 0; i < 7; i++) v = 3 * v + c.co[i];
  return v;
}

function flipOf(c: Cubies): number {
  let v = 0;
  for (let i = 0; i < 11; i++) v = 2 * v + c.eo[i];
  return v;
}

function slicePosOf(c: Cubies): number {
  let idx = 0;
  let k = 0;
  for (let i = 0; i < 12; i++) {
    if (c.ep[i] >= 8) {
      idx += binom(i, k + 1);
      k++;
    }
  }
  return idx;
}

function cornerPermOf(c: Cubies): number {
  return lehmerRank(c.cp, 0, 8);
}

function edgeUDPermOf(c: Cubies): number {
  return lehmerRank(c.ep, 0, 8);
}

function slicePermOf(c: Cubies): number {
  return lehmerRank(c.ep, 8, 4);
}

function setTwist(c: Cubies, v: number): void {
  let sum = 0;
  for (let i = 6; i >= 0; i--) {
    c.co[i] = v % 3;
    v = (v / 3) | 0;
    sum += c.co[i];
  }
  c.co[7] = (3 - (sum % 3)) % 3;
}

function setFlip(c: Cubies, v: number): void {
  let sum = 0;
  for (let i = 10; i >= 0; i--) {
    c.eo[i] = v % 2;
    v = (v / 2) | 0;
    sum += c.eo[i];
  }
  c.eo[11] = (2 - (sum % 2)) % 2;
}

function setSlicePos(c: Cubies, v: number): void {
  const pos: number[] = [];
  let rest = v;
  for (let k = 3; k >= 0; k--) {
    let p = k;
    while (binom(p + 1, k + 1) <= rest) p++;
    pos.push(p);
    rest -= binom(p, k + 1);
  }
  pos.reverse();
  const slotIsSlice = new Array<boolean>(12).fill(false);
  for (const p of pos) slotIsSlice[p] = true;
  let sliceEdge = 8;
  let plainEdge = 0;
  for (let i = 0; i < 12; i++) {
    c.ep[i] = slotIsSlice[i] ? sliceEdge++ : plainEdge++;
  }
}

function setCornerPerm(c: Cubies, v: number): void {
  c.cp = lehmerUnrank(v, 8);
}

function setEdgeUDPerm(c: Cubies, v: number): void {
  const p = lehmerUnrank(v, 8);
  for (let i = 0; i < 8; i++) c.ep[i] = p[i];
  for (let i = 8; i < 12; i++) c.ep[i] = i;
}

function setSlicePerm(c: Cubies, v: number): void {
  const p = lehmerUnrank(v, 4);
  for (let i = 0; i < 8; i++) c.ep[i] = i;
  for (let i = 0; i < 4; i++) c.ep[8 + i] = 8 + p[i];
}

// ------------------------------------------------------------------ tables

type Getter = (c: Cubies) => number;
type Setter = (c: Cubies, v: number) => void;

/** table[coord * 18 + m] = coord after move m, via representative cubes. */
function buildMoveTable(get: Getter, set: Setter, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  for (let v = 0; v < size; v++) {
    for (let f = 0; f < 6; f++) {
      const rep = solvedCubies();
      set(rep, v);
      for (let p = 0; p < 3; p++) {
        quarterTurn(rep, f);
        table[v * 18 + f * 3 + p] = get(rep);
      }
    }
  }
  return table;
}

/**
 * Breadth-first distances over a pair coordinate a * sizeB + b, where each
 * component moves by its own move table. 255 means unreachable (used for
 * parity-locked phase-2 states).
 */
function buildPruneTable(
  sizeA: number,
  sizeB: number,
  moves: number[],
  tableA: Int32Array,
  tableB: Int32Array,
  solvedIdx: number,
): Uint8Array {
  const size = sizeA * sizeB;
  const table = new Uint8Array(size).fill(255);
  const queue = new Int32Array(size);
  let head = 0;
  let tail = 0;
  table[solvedIdx] = 0;
  queue[tail++] = solvedIdx;
  while (head < tail) {
    const cur = queue[head++];
    const d = table[cur] + 1;
    const a = (cur / sizeB) | 0;
    const b = cur % sizeB;
    const aBase = a * 18;
    const bBase = b * 18;
    for (const m of moves) {
      const nxt = tableA[aBase + m] * sizeB + tableB[bBase + m];
      if (table[nxt] === 255) {
        table[nxt] = d;
        queue[tail++] = nxt;
      }
    }
  }
  return table;
}

/** Phase 2 moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const ALL_MOVES = Array.from({ length: 18 }, (_, i) => i);

/**
 * Moves allowed after a move of face `last` (6 = none yet): never the same
 * face twice running, and of an opposite pair only in U-then-D / R-then-L /
 * F-then-B order, so no sequence can be shortened by merging neighbours.
 */
function allowedAfter(moves: number[], last: number): Int8Array {
  if (last === 6) return Int8Array.from(moves);
  return Int8Array.from(
    moves.filter((m) => {
      const f = (m / 3) | 0;
      return f !== last && !(last >= 3 && f === last - 3);
    }),
  );
}

const NEXT1: Int8Array[] = [];
const NEXT2: Int8Array[] = [];
for (let last = 0; last < 7; last++) {
  NEXT1.push(allowedAfter(ALL_MOVES, last));
  NEXT2.push(allowedAfter(MOVES2, last));
}

const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

const MOVE_NAMES = Array.from(
  { length: 18 },
  (_, m) => FACE_NAMES[(m / 3) | 0] + ['', '2', "'"][m % 3],
);

interface Tables {
  twistMv: Int32Array;
  flipMv: Int32Array;
  sliceMv: Int32Array;
  cornerMv: Int32Array;
  edgeUDMv: Int32Array;
  slicePermMv: Int32Array;
  pruneTS: Uint8Array;
  pruneFS: Uint8Array;
  pruneCP: Uint8Array;
  pruneEP: Uint8Array;
}

function buildTables(): Tables {
  const twistMv = buildMoveTable(twistOf, setTwist, N_TWIST);
  const flipMv = buildMoveTable(flipOf, setFlip, N_FLIP);
  const sliceMv = buildMoveTable(slicePosOf, setSlicePos, N_SLICE);
  const cornerMv = buildMoveTable(cornerPermOf, setCornerPerm, N_PERM);
  const edgeUDMv = buildMoveTable(edgeUDPermOf, setEdgeUDPerm, N_PERM);
  const slicePermMv = buildMoveTable(slicePermOf, setSlicePerm, N_SLICE_PERM);
  const solvedSlice = 494;
  const pruneTS = buildPruneTable(N_TWIST, N_SLICE, ALL_MOVES, twistMv, sliceMv, solvedSlice);
  const pruneFS = buildPruneTable(N_FLIP, N_SLICE, ALL_MOVES, flipMv, sliceMv, solvedSlice);
  const pruneCP = buildPruneTable(N_PERM, N_SLICE_PERM, MOVES2, cornerMv, slicePermMv, 0);
  const pruneEP = buildPruneTable(N_PERM, N_SLICE_PERM, MOVES2, edgeUDMv, slicePermMv, 0);
  return { twistMv, flipMv, sliceMv, cornerMv, edgeUDMv, slicePermMv, pruneTS, pruneFS, pruneCP, pruneEP };
}

// ------------------------------------------------------------------ search

/**
 * Two-phase search for one cube in one view. Returns the shortest move
 * list found within maxLength moves and nodeBudget counted search nodes,
 * or null. Stops early once a solution of stopAt moves or fewer is in
 * hand. Deterministic: the budget is counted nodes, never elapsed time.
 */
function solveCube(
  t: Tables,
  cube: Cubies,
  maxLength: number,
  nodeBudget: number,
  stopAt: number,
): number[] | null {
  const flip0 = flipOf(cube);
  const twist0 = twistOf(cube);
  const slice0 = slicePosOf(cube);
  const { twistMv, flipMv, sliceMv, cornerMv, edgeUDMv, slicePermMv } = t;
  const { pruneTS, pruneFS, pruneCP, pruneEP } = t;

  const path = new Int8Array(64);
  const after = solvedCubies();
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stopped = false;

  function phase2(depth: number, togo: number, corner: number, edge: number, sliceP: number, last: number): boolean {
    if (++spent > nodeBudget) {
      stopped = true;
      return false;
    }
    if (pruneCP[corner * N_SLICE_PERM + sliceP] > togo) return false;
    if (pruneEP[edge * N_SLICE_PERM + sliceP] > togo) return false;
    if (togo === 0) return true;
    const next = NEXT2[last];
    const cBase = corner * 18;
    const eBase = edge * 18;
    const sBase = sliceP * 18;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          cornerMv[cBase + m],
          edgeUDMv[eBase + m],
          slicePermMv[sBase + m],
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stopped) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    // Replay the phase-1 path on the real cube: the edgeUD/slicePerm move
    // tables are only valid for phase-2 moves, so the phase-2 coordinates
    // must be read off the cube the path actually produces.
    for (let i = 0; i < 8; i++) {
      after.cp[i] = cube.cp[i];
      after.co[i] = cube.co[i];
    }
    for (let i = 0; i < 12; i++) {
      after.ep[i] = cube.ep[i];
      after.eo[i] = cube.eo[i];
    }
    for (let i = 0; i < d1; i++) applyMove(after, path[i]);
    const corner = cornerPermOf(after);
    const edge = edgeUDPermOf(after);
    const sliceP = slicePermOf(after);
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = Math.max(
      pruneCP[corner * N_SLICE_PERM + sliceP],
      pruneEP[edge * N_SLICE_PERM + sliceP],
    );
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, corner, edge, sliceP, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (bestLen <= stopAt) stopped = true;
        return;
      }
      if (stopped) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodeBudget) {
      stopped = true;
      return;
    }
    if (pruneFS[flip * N_SLICE + slice] > togo) return;
    if (pruneTS[twist * N_SLICE + slice] > togo) return;
    if (togo === 0) {
      // In the subgroup, and the last phase-1 move must not itself be a
      // phase-2 move (that solution belongs to a shorter phase 1).
      if (depth === 0 || !IN_MOVES2[path[depth - 1]]) startPhase2(depth);
      return;
    }
    const next = NEXT1[last];
    const fBase = flip * 18;
    const tBase = twist * 18;
    const sBase = slice * 18;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        flipMv[fBase + m],
        twistMv[tBase + m],
        sliceMv[sBase + m],
        (m / 3) | 0,
      );
      if (stopped) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stopped; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6);
  }
  return best;
}

// ------------------------------------------------------------------ driver
//
// Stage 1: every cube, six views, at most 20 moves, 2M nodes a view.
// Stage 2: cubes still at 20 or more get a second pass aimed one move
// shorter, sharing a fixed node pool so the worst case stays bounded no
// matter how the set falls. A cube no view solves in stage 1 falls back
// to longer targets on the plain view, accepting the first solution.
//
// Measured on the practice set (kit grade-local, process driver,
// 2026-12-07): score 705,768 with each execution at roughly 11.5 s of
// the 60 s wall — about a fifth, inside the one-third ceiling the
// 2026-11-29 final-grade timeout taught us to keep.

const STAGE1_BUDGET = 2000000;
const STAGE2_POOL = 192000000;
const STAGE2_MAX_PER_VIEW = 8000000;

function solveSet(t: Tables, facelets: string[]): number[][] {
  const allViews = facelets.map(viewsOf);
  const best: (number[] | null)[] = facelets.map(() => null);

  for (let i = 0; i < facelets.length; i++) {
    for (const view of allViews[i]) {
      const sol = solveCube(t, view.cube, 20, STAGE1_BUDGET, 18);
      if (sol !== null) {
        const moves = mapBack(view, sol);
        if (best[i] === null || moves.length < (best[i] as number[]).length) best[i] = moves;
      }
      if (best[i] !== null && (best[i] as number[]).length <= 17) break;
    }
    if (best[i] === null) {
      const plain = allViews[i][0];
      for (const target of [21, 22, 24]) {
        const sol = solveCube(t, plain.cube, target, STAGE1_BUDGET, target);
        if (sol !== null) {
          best[i] = mapBack(plain, sol);
          break;
        }
      }
    }
  }

  const longIdx = best
    .map((b, i) => (b !== null && b.length >= 20 ? i : -1))
    .filter((i) => i >= 0);
  if (longIdx.length > 0) {
    const perView = Math.min(
      STAGE2_MAX_PER_VIEW,
      Math.floor(STAGE2_POOL / (6 * longIdx.length)),
    );
    for (const i of longIdx) {
      const target = (best[i] as number[]).length - 1;
      for (const view of allViews[i]) {
        const sol = solveCube(t, view.cube, target, perView, target - 1);
        if (sol !== null) {
          const moves = mapBack(view, sol);
          if (moves.length < (best[i] as number[]).length) best[i] = moves;
        }
        if ((best[i] as number[]).length <= target - 1) break;
      }
    }
  }

  // Never leave a cube unanswered: an empty answer at least stays in format.
  return best.map((b) => b ?? []);
}

// The harness mounts the set at /input and takes answers from /output.
// The two environment overrides exist only so the same file can be run
// against the kit's practice set outside the sandbox; unset, they are
// exactly those mounts, and nothing in the search reads them.
const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const tables = buildTables();
const ids = readdirSync(INPUT_DIR).sort();
const facelets = ids.map((id) =>
  readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim(),
);
const solutions = solveSet(tables, facelets);
ids.forEach((id, i) => {
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(
    join(OUTPUT_DIR, id, 'solution.txt'),
    solutions[i].map((m) => MOVE_NAMES[m]).join(' ') + '\n',
  );
});
