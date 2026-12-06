// Rubik's Cube solver for make.fun's "Build the best Rubik's Cube solver, 6 December 2026".
//
// Herbert Kociemba's two-phase algorithm, implemented here from scratch in
// TypeScript: a cubie cube model, the standard twist / flip / slice /
// permutation coordinates, BFS pruning tables, and an iterative-deepening
// search that keeps hunting for shorter solutions inside a fixed node budget
// (deterministic: it counts nodes, never the clock, so two runs agree).
//
// Two extra ideas on top of plain two-phase, both cheap and deterministic:
//   1. Solve the inverse cube too. A solution T for the inverse, inverted,
//      solves the original in the same number of moves, but the two-phase
//      search explores a different tree there, so it often finds a shorter one.
//   2. If the best solution is still long (>= 20 moves), retry in a few
//      whole-cube orientations (a different choice of U/D axis changes the
//      search completely) and keep the shortest of all attempts.
//
// Scoring (per cube, par = scramble length - 2, i.e. 14..16): a solution of
// `moves` earns 200 + 800 * min(1, par/moves)^2, so every move saved counts.
// The house baseline answers with its first solution of at most 22 moves;
// this solver spends its whole node budget looking for shorter ones.
//
// Usage: node main.ts (Node 22, no dependencies). Reads every cube under
// $MAKEFUN_INPUT_DIR (default /input), writes $MAKEFUN_OUTPUT_DIR/<id>/solution.txt.
// Wall budget for a set of 10 is 60 s; the fixed node budgets below keep a run
// around 35 s on this machine, and each cube's answer is written as soon as
// it is found, then overwritten only by a shorter one.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---------------------------------------------------------------- cube model
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR. A move number is face * 3 + power (0 quarter,
// 1 half, 2 counter-quarter); the half-turn metric counts each as one move.
const URF = 0, UFL = 1, ULB = 2, UBR = 3, DFR = 4, DLF = 5, DBL = 6, DRB = 7;
const UR = 0, UF = 1, UL = 2, UB = 3, DR = 4, DF = 5, DL = 6, DB = 7, FR = 8, FL = 9, BL = 10, BR = 11;

interface BasicMove { cp: number[]; co: number[]; ep: number[]; eo: number[]; }

// The six face turns as cubie permutations and orientation changes (the
// standard Kociemba move definitions, as in every two-phase implementation).
const BASIC: BasicMove[] = [
  { cp: [UBR, URF, UFL, ULB, DFR, DLF, DBL, DRB], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UB, UR, UF, UL, DR, DF, DL, DB, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [DFR, UFL, ULB, URF, DRB, DLF, DBL, UBR], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [FR, UF, UL, UB, BR, DF, DL, DB, DR, FL, BL, UR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [UFL, DLF, ULB, UBR, URF, DFR, DBL, DRB], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [UR, FL, UL, UB, DR, FR, DL, DB, UF, DF, BL, BR], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [URF, UFL, ULB, UBR, DLF, DBL, DRB, DFR], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [UR, UF, UL, UB, DF, DL, DB, DR, FR, FL, BL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, ULB, DBL, UBR, DFR, UFL, DLF, DRB], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [UR, UF, BL, UB, DR, DF, FL, DB, FR, UL, DL, BR], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [URF, UFL, UBR, DRB, DFR, DLF, ULB, DBL], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [UR, UF, UL, BR, DR, DF, DL, BL, FR, FL, UB, DB], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

const f = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET: number[][] = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET: number[][] = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

class Cube {
  cp: number[]; co: number[]; ep: number[]; eo: number[];
  constructor(o?: Cube) {
    this.cp = o ? o.cp.slice() : [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = o ? o.co.slice() : [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = o ? o.ep.slice() : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = o ? o.eo.slice() : [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  clone(): Cube { return new Cube(this); }
  cornerMultiply(m: BasicMove): Cube {
    const cp = new Array(8); const co = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp; this.co = co;
    return this;
  }
  edgeMultiply(m: BasicMove): Cube {
    const ep = new Array(12); const eo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep; this.eo = eo;
    return this;
  }
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  apply(moves: number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
  toFacelets(): string {
    const out = new Array(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_COLOR[this.cp[i]][n];
    for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_COLOR[this.ep[i]][n];
    return out.join('');
  }
  /** The inverse cube: this * inverse() is solved. */
  inverse(): Cube {
    const inv = new Cube();
    for (let i = 0; i < 8; i++) { inv.cp[this.cp[i]] = i; inv.co[this.cp[i]] = (3 - this.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { inv.ep[this.ep[i]] = i; inv.eo[this.ep[i]] = this.eo[i]; }
    return inv;
  }
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
/** The inverse of a move sequence: reversed, each move inverted. */
function invertMoves(moves: number[]): number[] {
  return moves.slice().reverse().map((m) => {
    const face = (m / 3) | 0; const p = m % 3;
    return face * 3 + (p === 0 ? 2 : p === 2 ? 0 : 1);
  });
}

// ---------------------------------------------------------------- coordinates
// The two-phase search works in small integer coordinates instead of on the
// whole cube: twist (corner orientation, 3^7), flip (edge orientation, 2^11),
// the slice coordinate (which 4 of the 12 edges sit in the middle slice,
// C(12,4) = 495, times the 24 permutations of those 4), and permutation
// coordinates for the corners and the two edge groups. Each coordinate has a
// get (cube -> index) and a set (index -> cube), and a move table built by
// applying every move to every index once.

const cnk = (n: number, k: number): number => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) { s *= i; s /= j; }
  return s;
};
const factorial = (n: number): number => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const rotateLeft = (a: number[], l: number, r: number): void => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotateRight = (a: number[], l: number, r: number): void => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

interface Coord {
  get(cube: Cube): number;
  set(cube: Cube, index: number): Cube;
}

/** Lehmer-code + combination index for a run of cubies (corners or edges). */
function permutationIndex(corners: boolean, start: number, end: number, fromEnd = false): Coord {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array(maxOur + 1).fill(0);
  return {
    set(cube: Cube, index: number): Cube {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name] as number[];
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) { rotateRight(our, 0, j); k--; }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = cnk(maxAll - j, x + 1);
          if (a - c >= 0) { perm[j] = our[maxOur - x]; a -= c; x--; }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = cnk(j, x + 1);
          if (a - c >= 0) { perm[j] = our[x]; a -= c; x--; }
        }
      }
      return cube;
    },
    get(cube: Cube): number {
      const perm = cube[name] as number[];
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0; let b = 0; let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) { rotateLeft(our, 0, j); k++; }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD: Record<string, Coord> = {
  twist: {
    set(cube: Cube, twist: number): Cube {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube: Cube, flip: number): Cube {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const cornerParity = (cube: Cube): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- tables
const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

const PARITY_MOVE: number[][] = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** Moves allowed after a move of face f (no face twice running, opposite
 * faces only in the order U D, R L, F B). Index 6 means "no previous move". */
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let face = 0; face < 6; face++) if (last === 6 || (face !== last && face !== last - 3)) for (let p = 0; p < 3; p++) out.push(face * 3 + p);
  return Int8Array.from(out);
});
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) => Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))));

interface Tables {
  twist: Int32Array; flip: Int32Array; FRtoBR: Int32Array;
  URFtoDLF: Int32Array; URtoDF: Int32Array; URtoUL: Int32Array; UBtoDF: Int32Array;
  merge: Int32Array;
  sliceTwist: Uint8Array; sliceFlip: Uint8Array;
  sliceURFtoDLFParity: Uint8Array; sliceURtoDFParity: Uint8Array;
}
let T: Tables | null = null;

function moveTable(corners: boolean, coord: string, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORD[coord].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        (cube as unknown as Record<string, (m: BasicMove) => Cube>)[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORD[coord].get(cube);
      }
      (cube as unknown as Record<string, (m: BasicMove) => Cube>)[apply](BASIC[j]);
    }
  }
  return table;
}

/** BFS distances from 0 over `moves`, following `next`. Queue-based. */
function pruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = [0];
  let head = 0;
  while (head < queue.length) {
    const i = queue[head++];
    const d = table[i] + 1;
    for (const m of moves) {
      const j = next(i, m);
      if (table[j] === 255) { table[j] = d; queue.push(j); }
    }
  }
  return table;
}

/** Builds every table once (about a second). */
function initTables(): Tables {
  if (T) return T;
  const twist = moveTable(true, 'twist', N_TWIST);
  const flip = moveTable(false, 'flip', N_FLIP);
  const FRtoBR = moveTable(false, 'FRtoBR', N_FRtoBR);
  const URFtoDLF = moveTable(true, 'URFtoDLF', N_URFtoDLF);
  const URtoDF = moveTable(false, 'URtoDF', N_URtoDF);
  const URtoUL = moveTable(false, 'URtoUL', N_URtoUL);
  const UBtoDF = moveTable(false, 'UBtoDF', N_UBtoDF);
  const merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let v = 0;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) { v = -1; break; }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = v === -1 ? -1 : COORD.URtoDF.get(b);
    }
  }
  const all = Array.from({ length: 18 }, (_, m) => m);
  const sliceTwist = pruningTable(N_SLICE1 * N_TWIST, all, (i, m) => {
    const slice = i % N_SLICE1;
    const tw = (i / N_SLICE1) | 0;
    return twist[tw * 18 + m] * N_SLICE1 + ((FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  const sliceFlip = pruningTable(N_SLICE1 * N_FLIP, all, (i, m) => {
    const slice = i % N_SLICE1;
    const fl = (i / N_SLICE1) | 0;
    return flip[fl * 18 + m] * N_SLICE1 + ((FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  const sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (URFtoDLF[c * 18 + m] * N_SLICE2 + FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  const sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = ((i / 2 / N_SLICE2) | 0);
    return (URtoDF[c * 18 + m] * N_SLICE2 + FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  T = { twist, flip, FRtoBR, URFtoDLF, URtoDF, URtoUL, UBtoDF, merge, sliceTwist, sliceFlip, sliceURFtoDLFParity, sliceURtoDFParity };
  return T;
}

// ---------------------------------------------------------------- the search
// Phase 1 by iterative deepening into the subgroup <U, D, R2, F2, L2, B2>
// (all corners and edges oriented, middle-slice edges in the slice), then for
// each phase-1 prefix phase 2 inside the moves left, each phase-2 run optimal
// for its prefix (it tries depths from the pruning lower bound upward). The
// search keeps every shorter solution it finds until `nodes` are spent, so a
// bigger budget can only shorten the answer, never lengthen it.

interface SolveOpts { maxLength?: number; nodes?: number; first?: boolean; }

function solve(cube: Cube, opts: SolveOpts = {}): { moves: number[] | null; nodes: number } {
  const t = initTables();
  const maxLength = opts.maxLength ?? 22;
  const nodes = opts.nodes ?? Infinity;
  const first = opts.first ?? false;
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;

  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(t.sliceFlip[N_SLICE1 * flip + slice], t.sliceTwist[N_SLICE1 * twist + slice]);
  const dist2 = (urtodf: number, urftodlf: number, frtobr: number, parity: number): number =>
    Math.max(t.sliceURtoDFParity[(N_SLICE2 * urtodf + frtobr) * 2 + parity], t.sliceURFtoDLFParity[(N_SLICE2 * urftodlf + frtobr) * 2 + parity]);

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number): boolean {
    if (++spent > nodes) { stop = true; return false; }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, t.URtoDF[urtodf * 18 + m], t.URFtoDLF[urftodlf * 18 + m], t.FRtoBR[frtobr * 18 + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = t.URFtoDLF[urftodlf * 18 + m];
      frtobr = t.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = t.URtoUL[urtoul * 18 + m];
      ubtodf = t.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = t.merge[urtoul * 336 + ubtodf];
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodes) { stop = true; return; }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, t.flip[flip * 18 + m], t.twist[twist * 18 + m], (t.FRtoBR[slice * 24 * 18 + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------- orientations
// The 24 whole-cube rotations, as facelet-string rewrites: the rotated string
// s' has s'[j] = FACES[rho[face of s[src[j]]]]. face[new face] = the old face
// that ends up there, so a move on new face F' is a move on old face face[F'].
// (Generated from the cube's 3D geometry; the group they form was checked to
// have exactly 24 elements, and every rotated solve maps back to a solution
// of the original cube.)
const ROTATIONS = [
  { src: [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53], rho: [0,1,2,3,4,5], face: [0,1,2,3,4,5] },
  { src: [53,52,51,50,49,48,47,46,45,11,14,17,10,13,16,9,12,15,0,1,2,3,4,5,6,7,8,18,19,20,21,22,23,24,25,26,42,39,36,43,40,37,44,41,38,35,34,33,32,31,30,29,28,27], rho: [2,1,3,5,4,0], face: [5,1,0,2,4,3] },
  { src: [2,5,8,1,4,7,0,3,6,18,19,20,21,22,23,24,25,26,36,37,38,39,40,41,42,43,44,33,30,27,34,31,28,35,32,29,45,46,47,48,49,50,51,52,53,9,10,11,12,13,14,15,16,17], rho: [0,5,1,3,2,4], face: [0,2,4,3,5,1] },
  { src: [17,16,15,14,13,12,11,10,9,20,23,26,19,22,25,18,21,24,2,5,8,1,4,7,0,3,6,36,37,38,39,40,41,42,43,44,51,48,45,52,49,46,53,50,47,29,32,35,28,31,34,27,30,33], rho: [2,0,1,5,3,4], face: [1,2,0,4,5,3] },
  { src: [8,7,6,5,4,3,2,1,0,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,35,34,33,32,31,30,29,28,27,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26], rho: [0,4,5,3,1,2], face: [0,4,5,3,1,2] },
  { src: [26,25,24,23,22,21,20,19,18,38,41,44,37,40,43,36,39,42,8,7,6,5,4,3,2,1,0,45,46,47,48,49,50,51,52,53,15,12,9,16,13,10,17,14,11,27,28,29,30,31,32,33,34,35], rho: [2,4,0,5,1,3], face: [2,4,0,5,1,3] },
  { src: [6,3,0,7,4,1,8,5,2,45,46,47,48,49,50,51,52,53,9,10,11,12,13,14,15,16,17,29,32,35,28,31,34,27,30,33,18,19,20,21,22,23,24,25,26,36,37,38,39,40,41,42,43,44], rho: [0,2,4,3,5,1], face: [0,5,1,3,2,4] },
  { src: [44,43,42,41,40,39,38,37,36,47,50,53,46,49,52,45,48,51,6,3,0,7,4,1,8,5,2,9,10,11,12,13,14,15,16,17,24,21,18,25,22,19,26,23,20,33,30,27,34,31,28,35,32,29], rho: [2,3,4,5,0,1], face: [4,5,0,1,2,3] },
  { src: [29,32,35,28,31,34,27,30,33,53,52,51,50,49,48,47,46,45,44,43,42,41,40,39,38,37,36,6,3,0,7,4,1,8,5,2,26,25,24,23,22,21,20,19,18,17,16,15,14,13,12,11,10,9], rho: [3,5,4,0,2,1], face: [3,5,4,0,2,1] },
  { src: [42,39,36,43,40,37,44,41,38,6,3,0,7,4,1,8,5,2,24,21,18,25,22,19,26,23,20,15,12,9,16,13,10,17,14,11,33,30,27,34,31,28,35,32,29,47,50,53,46,49,52,45,48,51], rho: [1,3,2,4,0,5], face: [4,0,2,1,3,5] },
  { src: [51,48,45,52,49,46,53,50,47,0,1,2,3,4,5,6,7,8,42,39,36,43,40,37,44,41,38,24,21,18,25,22,19,26,23,20,35,34,33,32,31,30,29,28,27,11,14,17,10,13,16,9,12,15], rho: [1,5,3,4,2,0], face: [5,0,4,2,3,1] },
  { src: [36,37,38,39,40,41,42,43,44,24,21,18,25,22,19,26,23,20,33,30,27,34,31,28,35,32,29,17,16,15,14,13,12,11,10,9,47,50,53,46,49,52,45,48,51,6,3,0,7,4,1,8,5,2], rho: [5,3,1,2,0,4], face: [4,2,3,1,5,0] },
  { src: [38,41,44,37,40,43,36,39,42,33,30,27,34,31,28,35,32,29,47,50,53,46,49,52,45,48,51,11,14,17,10,13,16,9,12,15,6,3,0,7,4,1,8,5,2,24,21,18,25,22,19,26,23,20], rho: [4,3,5,1,0,2], face: [4,3,5,1,0,2] },
  { src: [20,23,26,19,22,25,18,21,24,27,28,29,30,31,32,33,34,35,38,41,44,37,40,43,36,39,42,47,50,53,46,49,52,45,48,51,8,7,6,5,4,3,2,1,0,15,12,9,16,13,10,17,14,11], rho: [4,5,0,1,2,3], face: [2,3,4,5,0,1] },
  { src: [11,14,17,10,13,16,9,12,15,29,32,35,28,31,34,27,30,33,20,23,26,19,22,25,18,21,24,38,41,44,37,40,43,36,39,42,2,5,8,1,4,7,0,3,6,51,48,45,52,49,46,53,50,47], rho: [4,0,2,1,3,5], face: [1,3,2,4,0,5] },
  { src: [47,50,53,46,49,52,45,48,51,35,34,33,32,31,30,29,28,27,11,14,17,10,13,16,9,12,15,20,23,26,19,22,25,18,21,24,0,1,2,3,4,5,6,7,8,42,39,36,43,40,37,44,41,38], rho: [4,2,3,1,5,0], face: [5,3,1,2,0,4] },
  { src: [15,12,9,16,13,10,17,14,11,2,5,8,1,4,7,0,3,6,51,48,45,52,49,46,53,50,47,42,39,36,43,40,37,44,41,38,29,32,35,28,31,34,27,30,33,20,23,26,19,22,25,18,21,24], rho: [1,0,5,4,3,2], face: [1,0,5,4,3,2] },
  { src: [45,46,47,48,49,50,51,52,53,42,39,36,43,40,37,44,41,38,35,34,33,32,31,30,29,28,27,26,25,24,23,22,21,20,19,18,11,14,17,10,13,16,9,12,15,0,1,2,3,4,5,6,7,8], rho: [5,4,3,2,1,0], face: [5,4,3,2,1,0] },
  { src: [24,21,18,25,22,19,26,23,20,8,7,6,5,4,3,2,1,0,15,12,9,16,13,10,17,14,11,51,48,45,52,49,46,53,50,47,27,28,29,30,31,32,33,34,35,38,41,44,37,40,43,36,39,42], rho: [1,2,0,4,5,3], face: [2,0,1,5,3,4] },
  { src: [9,10,11,12,13,14,15,16,17,51,48,45,52,49,46,53,50,47,29,32,35,28,31,34,27,30,33,44,43,42,41,40,39,38,37,36,20,23,26,19,22,25,18,21,24,2,5,8,1,4,7,0,3,6], rho: [5,0,4,2,3,1], face: [1,5,3,4,2,0] },
  { src: [18,19,20,21,22,23,24,25,26,15,12,9,16,13,10,17,14,11,27,28,29,30,31,32,33,34,35,53,52,51,50,49,48,47,46,45,38,41,44,37,40,43,36,39,42,8,7,6,5,4,3,2,1,0], rho: [5,1,0,2,4,3], face: [2,1,3,5,4,0] },
  { src: [35,34,33,32,31,30,29,28,27,44,43,42,41,40,39,38,37,36,26,25,24,23,22,21,20,19,18,8,7,6,5,4,3,2,1,0,17,16,15,14,13,12,11,10,9,53,52,51,50,49,48,47,46,45], rho: [3,4,2,0,1,5], face: [3,4,2,0,1,5] },
  { src: [33,30,27,34,31,28,35,32,29,26,25,24,23,22,21,20,19,18,17,16,15,14,13,12,11,10,9,2,5,8,1,4,7,0,3,6,53,52,51,50,49,48,47,46,45,44,43,42,41,40,39,38,37,36], rho: [3,2,1,0,5,4], face: [3,2,1,0,5,4] },
  { src: [27,28,29,30,31,32,33,34,35,17,16,15,14,13,12,11,10,9,53,52,51,50,49,48,47,46,45,0,1,2,3,4,5,6,7,8,44,43,42,41,40,39,38,37,36,26,25,24,23,22,21,20,19,18], rho: [3,1,5,0,4,2], face: [3,1,5,0,4,2] }
];

// ---------------------------------------------------------------- driver
// Fixed node budgets (deterministic: no clock, no randomness anywhere, so
// two runs on the same set write identical solutions).
const DIRECT_NODES = 20000000;
const INVERSE_NODES = 20000000;
const ROTATION_NODES = 10000000;
/** Whole-cube orientations to retry when the best solution is still long. */
const EXTRA_ROTATIONS = [1, 2, 3, 4, 5, 6];
/** Below this length, extra orientations are not worth their nodes. */
const ROTATION_THRESHOLD = 20;

function rotateFacelets(s: string, r: { src: number[]; rho: number[] }): string {
  const out = new Array(54);
  for (let j = 0; j < 54; j++) out[j] = FACES[r.rho[FACES.indexOf(s[r.src[j]])]];
  return out.join('');
}

function solveCube(facelets: string, onBetter: (moves: number[]) => void): number[] | null {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) return null;
  let best: number[] | null = null;
  const consider = (moves: number[] | null): void => {
    if (moves && (best === null || moves.length < best.length) && cube.clone().apply(moves).isSolved()) {
      best = moves;
      onBetter(moves);
    }
  };
  // 1. The cube itself.
  consider(solve(cube, { maxLength: 22, nodes: DIRECT_NODES }).moves);
  // 2. The inverse cube: a solution there, inverted, solves this cube.
  const inv = solve(cube.inverse(), { maxLength: 22, nodes: INVERSE_NODES }).moves;
  if (inv) consider(invertMoves(inv));
  // 3. A few other orientations, only while the answer is still long.
  if (best === null || best.length >= ROTATION_THRESHOLD) {
    for (const ri of EXTRA_ROTATIONS) {
      if (best !== null && best.length < ROTATION_THRESHOLD) break;
      const rot = ROTATIONS[ri];
      const rc = Cube.fromFacelets(rotateFacelets(facelets, rot));
      if (rc === null) continue;
      const { moves } = solve(rc, { maxLength: 22, nodes: ROTATION_NODES });
      if (!moves) continue;
      consider(moves.map((m) => {
        const face = (m / 3) | 0; const p = m % 3;
        return rot.face[face] * 3 + p;
      }));
    }
  }
  // Last resort: a first solution of at most 24 moves, if nothing above
  // found one at all (should not happen: 20M nodes is far past the first
  // solution on every cube seen, but an unsolved cube scores 0 either way,
  // and a valid answer keeps the set's gate green).
  if (best === null) {
    const { moves } = solve(cube, { maxLength: 24, nodes: 50000000, first: true });
    if (moves) consider(moves);
  }
  return best;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
for (const id of readdirSync(I).sort()) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  // Write each improvement at once, so a wall-budget kill still leaves the
  // best solution found so far for every cube already attempted.
  mkdirSync(join(O, id), { recursive: true });
  const write = (moves: number[]): void => {
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  };
  const moves = solveCube(facelets, write);
  if (moves === null) writeFileSync(join(O, id, 'solution.txt'), '\n');
}
