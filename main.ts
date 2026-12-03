// Nonogram solver: exact line solving (DP over block placements) to a fixed
// point, probing with agreement (each unknown cell tried both ways; a value
// that contradicts is ruled out, and cells both trials agree on are set),
// then depth-first search that probes again at every node.
//
// Any grid satisfying every clue scores full points, so a trial that reaches
// a full solution is taken at once. Deterministic by construction: no
// wall-clock reads, no unseeded randomness, fixed iteration orders, and all
// work is capped by deterministic counts (line solves and search nodes),
// never by time. Two runs on the same input produce byte-identical output.
//
// Input:  /input/<id>/puzzle.txt — "<width> <height>", then one line of block
//         lengths per row (top to bottom), then one per column (left to
//         right); an empty clue is "0".
// Output: /output/<id>/solution.txt — one line per row, '#' filled, '.' empty.
//
// Local run: MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const U = 0; // unknown
const E = 1; // empty
const F = 2; // filled

// ---------------------------------------------------------------------------
// Puzzle parsing
// ---------------------------------------------------------------------------

interface Puzzle {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
}

function clueLine(s: string): number[] {
  const t = s.trim();
  if (t === '0' || t === '') return [];
  return t.split(/\s+/).map(Number);
}

function parsePuzzle(text: string): Puzzle {
  const lines = text.split('\n').filter((l) => l.length > 0);
  const parts = lines[0]!.trim().split(/\s+/);
  const width = Number(parts[0]);
  const height = Number(parts[1]);
  const rows: number[][] = [];
  const cols: number[][] = [];
  for (let r = 0; r < height; r++) rows.push(clueLine(lines[1 + r]!));
  for (let c = 0; c < width; c++) cols.push(clueLine(lines[1 + height + c]!));
  return { width, height, rows, cols };
}

// ---------------------------------------------------------------------------
// Whole-grid solver: exact line DP + propagation + probing + DFS
// ---------------------------------------------------------------------------

type PropResult = 'solved' | 'stalled' | 'contradiction';

interface Scratch {
  pre: Uint8Array;
  suf: Uint8Array;
  prefE: Int32Array;
  prefF: Int32Array;
  canFill: Uint8Array;
}

class Solver {
  width: number;
  height: number;
  rows: number[][];
  cols: number[][];
  nodes = 0;
  work = 0;
  nodeBudget: number;
  workBudget: number;
  probeMaxDepth: number;
  // scratch, reused across calls (sequential, never nested live)
  lineBuf: Int8Array;
  beforeBuf: Int8Array;
  queue: number[];
  inQueue: Uint8Array;
  scratch: Scratch;

  constructor(p: Puzzle, nodeBudget: number, workBudget: number, probeMaxDepth: number) {
    this.width = p.width;
    this.height = p.height;
    this.rows = p.rows;
    this.cols = p.cols;
    this.nodeBudget = nodeBudget;
    this.workBudget = workBudget;
    this.probeMaxDepth = probeMaxDepth;
    const maxLen = Math.max(p.width, p.height);
    let maxBlocks = 0;
    for (const cl of [...p.rows, ...p.cols]) {
      if (cl.length > maxBlocks) maxBlocks = cl.length;
    }
    this.lineBuf = new Int8Array(maxLen);
    this.beforeBuf = new Int8Array(maxLen);
    this.queue = [];
    this.inQueue = new Uint8Array(p.width + p.height);
    this.scratch = {
      pre: new Uint8Array((maxBlocks + 1) * (maxLen + 1)),
      suf: new Uint8Array((maxBlocks + 1) * (maxLen + 1)),
      prefE: new Int32Array(maxLen + 1),
      prefF: new Int32Array(maxLen + 1),
      canFill: new Uint8Array(maxLen),
    };
  }

  // Exact line solver. known (length n) is mutated with forced cells.
  // pre[j][p]: blocks 0..j-1 can be placed within cells [0,p), every covered
  // cell not known-empty and every uncovered cell in [0,p) not known-filled.
  // suf[j][p]: blocks j..m-1 can be placed within cells [p,n) under the
  // same rules. A cell is possibly filled iff some block has a feasible
  // start covering it; possibly empty iff some split leaves it in a gap.
  // Returns false on contradiction, true otherwise. O(m*n). One work unit.
  private solveLine(known: Int8Array, blocks: number[]): boolean {
    this.work++;
    const n = known.length;
    const m = blocks.length;
    const W = n + 1;
    const { pre, suf, prefE, prefF, canFill } = this.scratch;
    for (let i = 0; i < n; i++) {
      prefE[i + 1] = prefE[i] + (known[i] === E ? 1 : 0);
      prefF[i + 1] = prefF[i] + (known[i] === F ? 1 : 0);
    }
    const noE = (a: number, b: number): boolean => prefE[b] - prefE[a] === 0;

    // pre[0][p]: no filled cell in [0,p).
    pre[0] = 1;
    for (let p = 1; p <= n; p++) pre[p] = pre[p - 1] && known[p - 1] !== F ? 1 : 0;
    for (let j = 1; j <= m; j++) {
      const len = blocks[j - 1]!;
      const base = j * W;
      const prev = (j - 1) * W;
      for (let p = 0; p <= n; p++) {
        let v = 0;
        if (p > 0 && pre[base + p - 1] && known[p - 1] !== F) {
          v = 1; // cell p-1 empty, blocks 0..j-1 already inside [0,p-1)
        } else {
          const s = p - len;
          if (s >= 0 && noE(s, p)) {
            if (j - 1 === 0) {
              if (pre[s]) v = 1;
            } else if (s >= 1 && pre[prev + s - 1] && known[s - 1] !== F) {
              v = 1; // separator cell s-1 empty before block j-1
            }
          }
        }
        pre[base + p] = v;
      }
    }
    if (!pre[m * W + n]) return false; // no placement at all: contradiction

    // suf[m][p]: no filled cell in [p,n).
    suf[m * W + n] = 1;
    for (let p = n - 1; p >= 0; p--) {
      suf[m * W + p] = suf[m * W + p + 1] && known[p] !== F ? 1 : 0;
    }
    for (let j = m - 1; j >= 0; j--) {
      const len = blocks[j]!;
      const base = j * W;
      const next = (j + 1) * W;
      for (let p = n; p >= 0; p--) {
        let v = 0;
        if (p < n && suf[base + p + 1] && known[p] !== F) {
          v = 1; // cell p empty, blocks j..m-1 inside [p+1,n)
        } else {
          const e = p + len;
          if (e <= n && noE(p, e)) {
            if (j + 1 === m) {
              if (suf[m * W + e]) v = 1;
            } else if (e < n && suf[next + e + 1] && known[e] !== F) {
              v = 1; // separator cell e empty after block j
            }
          }
        }
        suf[base + p] = v;
      }
    }

    // Feasible starts per block; mark every cell some feasible block covers.
    canFill.fill(0, 0, n);
    for (let j = 0; j < m; j++) {
      const len = blocks[j]!;
      const prevBase = j * W;
      const nextBase = (j + 1) * W;
      for (let s = 0; s + len <= n; s++) {
        const e = s + len;
        if (!noE(s, e)) continue;
        const preOk =
          j === 0
            ? pre[s] === 1
            : s >= 1 && pre[prevBase + s - 1] === 1 && known[s - 1] !== F;
        if (!preOk) continue;
        const sufOk =
          j + 1 === m
            ? suf[m * W + e] === 1
            : e < n && suf[nextBase + e + 1] === 1 && known[e] !== F;
        if (!sufOk) continue;
        for (let i = s; i < e; i++) canFill[i] = 1;
      }
    }

    // A cell is possibly empty iff some split of the blocks leaves it in a gap.
    for (let i = 0; i < n; i++) {
      if (known[i] !== U) continue;
      let canEmpty = 0;
      for (let j = 0; j <= m; j++) {
        if (pre[j * W + i] === 1 && suf[j * W + i + 1] === 1) {
          canEmpty = 1;
          break;
        }
      }
      const fill = canFill[i] === 1;
      if (!fill && !canEmpty) return false; // cell fits no placement
      if (fill && !canEmpty) known[i] = F;
      else if (canEmpty && !fill) known[i] = E;
    }
    return true;
  }

  private readLine(grid: Int8Array, id: number): Int8Array {
    const { width, height } = this;
    const buf = this.lineBuf;
    if (id < height) {
      const r = id;
      for (let c = 0; c < width; c++) buf[c] = grid[r * width + c]!;
    } else {
      const c = id - height;
      for (let r = 0; r < height; r++) buf[r] = grid[r * width + c]!;
    }
    return buf;
  }

  private lineLength(id: number): number {
    return id < this.height ? this.width : this.height;
  }

  private lineClues(id: number): number[] {
    return id < this.height ? this.rows[id]! : this.cols[id - this.height]!;
  }

  // Propagate forced cells to a fixed point. Mutates grid. `seed` is the
  // set of lines to start from: null means all of them (fresh grid), or
  // just the lines through a newly assumed cell (the rest of the grid is
  // already at a fixed point there). Stops early as 'stalled' when the
  // work budget is spent.
  private propagate(grid: Int8Array, seed: number[] | null): PropResult {
    const { width, height } = this;
    const q = this.queue;
    const inQ = this.inQueue;
    q.length = 0;
    inQ.fill(0);
    if (seed === null) {
      for (let i = 0; i < width + height; i++) {
        q.push(i);
        inQ[i] = 1;
      }
    } else {
      for (const i of seed) {
        if (!inQ[i]) {
          q.push(i);
          inQ[i] = 1;
        }
      }
    }
    let unknown = 0;
    for (let i = 0; i < grid.length; i++) if (grid[i] === U) unknown++;
    let head = 0;
    while (head < q.length) {
      if (this.work > this.workBudget) return 'stalled';
      const id = q[head++]!;
      inQ[id] = 0;
      const len = this.lineLength(id);
      const buf = this.readLine(grid, id);
      this.beforeBuf.set(buf.subarray(0, len));
      // Solve only the view of the line's actual length: the scratch buffer
      // is max(width,height) long, and stale cells past it corrupt the DP.
      const ok = this.solveLine(buf.subarray(0, len), this.lineClues(id));
      if (!ok) return 'contradiction';
      const isRow = id < height;
      for (let i = 0; i < len; i++) {
        if (buf[i] === this.beforeBuf[i]) continue;
        unknown--;
        if (isRow) {
          grid[id * width + i] = buf[i]!;
          const cid = height + i;
          if (!inQ[cid]) {
            q.push(cid);
            inQ[cid] = 1;
          }
        } else {
          const r = i;
          const c = id - height;
          grid[r * width + c] = buf[i]!;
          if (!inQ[r]) {
            q.push(r);
            inQ[r] = 1;
          }
        }
      }
      if (unknown === 0) return 'solved';
    }
    return unknown === 0 ? 'solved' : 'stalled';
  }

  // Probing: line solving, then each unknown cell tried filled and empty.
  // A value that contradicts is ruled out (the other trial's grid is taken);
  // a trial that solves is taken at once (any valid grid scores full
  // points); cells both trials agree on are set. Repeats passes until a
  // full pass moves nothing. Returns 'stalled' when the work budget runs
  // out mid-probe (the caller treats it as still stuck).
  private probe(grid: Int8Array, seed: number[] | null): PropResult {
    let st = this.propagate(grid, seed);
    if (st !== 'stalled') return st;
    const { width, height } = this;
    for (let moved = true; moved; ) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (this.work > this.workBudget) return 'stalled';
        if (grid[cell] !== U) continue;
        const r = Math.floor(cell / width);
        const c = cell % width;
        const seeds = [r, height + c];
        const trialF = grid.slice();
        trialF[cell] = F;
        const stF = this.propagate(trialF, seeds);
        if (stF === 'solved') {
          grid.set(trialF);
          return 'solved';
        }
        const trialE = grid.slice();
        trialE[cell] = E;
        const stE = this.propagate(trialE, seeds);
        if (stE === 'solved') {
          grid.set(trialE);
          return 'solved';
        }
        if (stF === 'contradiction' && stE === 'contradiction') {
          return 'contradiction';
        }
        if (stF === 'contradiction') {
          grid.set(trialE);
          moved = true;
          continue;
        }
        if (stE === 'contradiction') {
          grid.set(trialF);
          moved = true;
          continue;
        }
        // Both stalled: set the cells both trials agree on.
        const agreed: number[] = [];
        for (let i = 0; i < grid.length; i++) {
          if (
            grid[i] === U &&
            trialF[i] !== U &&
            trialF[i] === trialE[i]
          ) {
            grid[i] = trialF[i]!;
            agreed.push(i);
          }
        }
        if (agreed.length > 0) {
          moved = true;
          const seeds2: number[] = [];
          const seen = new Uint8Array(width + height);
          for (const i of agreed) {
            const rr = Math.floor(i / width);
            const cc = i % width;
            if (!seen[rr]) {
              seen[rr] = 1;
              seeds2.push(rr);
            }
            if (!seen[height + cc]) {
              seen[height + cc] = 1;
              seeds2.push(height + cc);
            }
          }
          const st2 = this.propagate(grid, seeds2);
          if (st2 !== 'stalled') return st2;
        }
      }
    }
    return 'stalled';
  }

  // The branch cell: first unknown cell of the line with the fewest
  // unknown cells (ties: lowest line id). Deterministic.
  private pickBranchCell(grid: Int8Array): number {
    const { width, height } = this;
    let best = -1;
    let bestCount = Number.POSITIVE_INFINITY;
    for (let r = 0; r < height; r++) {
      let n = 0;
      let first = -1;
      for (let c = 0; c < width; c++) {
        if (grid[r * width + c] === U) {
          n++;
          if (first < 0) first = r * width + c;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    for (let c = 0; c < width; c++) {
      let n = 0;
      let first = -1;
      for (let r = 0; r < height; r++) {
        if (grid[r * width + c] === U) {
          n++;
          if (first < 0) first = r * width + c;
        }
      }
      if (n > 0 && n < bestCount) {
        bestCount = n;
        best = first;
      }
    }
    return best;
  }

  private search(grid: Int8Array, seed: number[] | null, depth: number): boolean {
    this.nodes++;
    if (this.nodes > this.nodeBudget || this.work > this.workBudget) {
      return false;
    }
    const st =
      depth <= this.probeMaxDepth
        ? this.probe(grid, seed)
        : this.propagate(grid, seed);
    if (st === 'contradiction') return false;
    if (st === 'solved') return true;
    const cell = this.pickBranchCell(grid);
    if (cell < 0) return true;
    const r = Math.floor(cell / this.width);
    const c = cell % this.width;
    for (const val of [F, E]) {
      const next = grid.slice();
      next[cell] = val;
      if (this.search(next, [r, this.height + c], depth + 1)) {
        grid.set(next);
        return true;
      }
      if (this.nodes > this.nodeBudget || this.work > this.workBudget) {
        return false;
      }
    }
    return false;
  }

  solve(): { grid: Int8Array; solved: boolean; nodes: number; work: number } {
    const grid = new Int8Array(this.width * this.height);
    const solved = this.search(grid, null, 0);
    return { grid, solved, nodes: this.nodes, work: this.work };
  }
}

// Verify a completed grid satisfies every clue exactly.
function verify(p: Puzzle, grid: Int8Array): boolean {
  const { width, height } = p;
  const cluesOf = (cells: number[]): number[] => {
    const out: number[] = [];
    let run = 0;
    for (const v of cells) {
      if (v === F) run++;
      else if (run > 0) {
        out.push(run);
        run = 0;
      }
    }
    if (run > 0) out.push(run);
    return out;
  };
  const same = (a: number[], b: number[]): boolean =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  for (let r = 0; r < height; r++) {
    const cells: number[] = [];
    for (let c = 0; c < width; c++) cells.push(grid[r * width + c]!);
    if (!same(cluesOf(cells), p.rows[r]!)) return false;
  }
  for (let c = 0; c < width; c++) {
    const cells: number[] = [];
    for (let r = 0; r < height; r++) cells.push(grid[r * width + c]!);
    if (!same(cluesOf(cells), p.cols[c]!)) return false;
  }
  return true;
}

function gridText(p: Puzzle, grid: Int8Array): string {
  const lines: string[] = [];
  for (let r = 0; r < p.height; r++) {
    let s = '';
    for (let c = 0; c < p.width; c++) {
      s += grid[r * p.width + c] === F ? '#' : '.';
    }
    lines.push(s);
  }
  return lines.join('\n') + '\n';
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

export { Solver, parsePuzzle, verify, gridText };

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
const NODE_BUDGET = 2000;
// Work (line solves) is the deterministic proxy for time: the whole set
// shares one pool so a hard puzzle cannot eat the run's time budget.
// Per-puzzle caps by size tier, and a global pool across the set.
const GLOBAL_WORK_POOL = 500000;
function sizeWorkBudget(p: Puzzle): number {
  const side = Math.max(p.width, p.height);
  if (side <= 30) return 10000;
  if (side <= 50) return 400000;
  return 40000;
}
const PROBE_MAX_DEPTH = 100;
const DEBUG = process.env.NG_DEBUG === '1';

function main(): void {
  let remaining = GLOBAL_WORK_POOL;
  for (const id of readdirSync(I).sort()) {
    const puzzle = parsePuzzle(readFileSync(join(I, id, 'puzzle.txt'), 'utf8'));
    const budget = Math.min(sizeWorkBudget(puzzle), remaining);
    const solver = new Solver(puzzle, NODE_BUDGET, budget, PROBE_MAX_DEPTH);
    const { grid, solved, nodes, work } = solver.solve();
    remaining -= work;
    if (remaining < 0) remaining = 0;
    const ok = solved && verify(puzzle, grid);
    if (DEBUG) {
      let unknown = 0;
      for (let i = 0; i < grid.length; i++) if (grid[i] === U) unknown++;
      process.stderr.write(
        `${id} ${puzzle.width}x${puzzle.height} solved=${ok} nodes=${nodes} work=${work} budget=${budget} remaining=${remaining} unknown=${unknown}\n`,
      );
    }
    // A format-valid grid is always written, even when the search ran out of
    // budget: unknown cells stay empty, which scores 0 on that instance but
    // keeps the instance answered in the stated format.
    void ok;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), gridText(puzzle, grid));
  }
}

if (
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
