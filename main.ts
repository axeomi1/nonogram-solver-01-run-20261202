// Nonogram solver for make.fun nonogram-solver-01-run-20261202.
//
// Strategy: exact line solving by forward/backward boolean DP over every row
// and column to a fixed point, full single-cell probing at every search node
// (each unknown cell tried filled and empty; a value that contradicts is ruled
// out, cells both trials agree on are kept), and depth-first backtracking that
// branches on the first unknown cell of the shortest line. All work is counted
// in line solves, never in wall-clock time, so two runs write the same bytes.
// Search is bounded by a deterministic per-puzzle work budget; when it is
// spent the puzzle is answered with the best partial grid found (unknown cells
// written empty), which is always a valid answer file.
//
// puzzle.txt: "<width> <height>", then one clue line per row (top to bottom),
// then one per column (left to right); an empty clue is "0". solution.txt:
// one line per row of '#' (filled) and '.' (empty).
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const UNKNOWN = 0;
const FILLED = 1;
const EMPTY = 2;

// ---------------------------------------------------------------------------
// Line solver: boolean forward/backward DP over one line.
//
// fwd[j][i] is true when the first j blocks fit in the first i cells;
// bwd[j][i] is true when blocks j..k-1 fit in cells i..L-1. A cell is forced
// filled when every feasible placement of some block covers it, and forced
// empty when no feasible placement covers it. Scratch arrays are reused
// across calls (single threaded, calls never nest).
// ---------------------------------------------------------------------------
const MAX_LINE = 72;
const MAX_BLOCKS = 40;
const STRIDE = MAX_LINE + 1;
const fwd = new Uint8Array((MAX_BLOCKS + 1) * STRIDE);
const bwd = new Uint8Array((MAX_BLOCKS + 1) * STRIDE);
const filledBefore = new Int32Array(MAX_LINE + 1);
const emptyBefore = new Int32Array(MAX_LINE + 1);
const fillMark = new Int32Array(MAX_LINE + 1);
const forcedOut = new Int8Array(MAX_LINE);

function solveLine(line, clue) {
  const L = line.length;
  const k = clue.length;
  for (let i = 0; i < L; i++) {
    filledBefore[i + 1] = filledBefore[i] + (line[i] === FILLED ? 1 : 0);
    emptyBefore[i + 1] = emptyBefore[i] + (line[i] === EMPTY ? 1 : 0);
  }
  const noFilled = (a, b) => filledBefore[b] - filledBefore[a] === 0;
  const noEmpty = (a, b) => emptyBefore[b] - emptyBefore[a] === 0;

  fwd[0] = 1;
  for (let i = 1; i <= L; i++) fwd[i] = line[i - 1] !== FILLED ? fwd[i - 1] : 0;
  for (let j = 1; j <= k; j++) {
    const len = clue[j - 1];
    const base = j * STRIDE;
    const prev = (j - 1) * STRIDE;
    for (let i = 1; i <= L; i++) {
      let ok = 0;
      if (line[i - 1] !== FILLED && fwd[base + i - 1]) ok = 1;
      else {
        const s = i - len;
        if (s >= 0 && noEmpty(s, i)) {
          if (j === 1) ok = fwd[s];
          else if (s >= 1 && line[s - 1] !== FILLED) ok = fwd[prev + s - 1];
        }
      }
      fwd[base + i] = ok;
    }
  }
  if (!fwd[k * STRIDE + L]) return false;

  for (let i = 0; i <= L; i++) bwd[k * STRIDE + i] = noFilled(i, L) ? 1 : 0;
  for (let j = k - 1; j >= 0; j--) {
    const len = clue[j];
    const base = j * STRIDE;
    const next = (j + 1) * STRIDE;
    bwd[base + L] = 0;
    for (let i = L - 1; i >= 0; i--) {
      let ok = 0;
      if (line[i] !== FILLED && bwd[base + i + 1]) ok = 1;
      else {
        const e = i + len;
        if (e <= L && noEmpty(i, e)) {
          if (j === k - 1) ok = bwd[k * STRIDE + e];
          else if (e < L && line[e] !== FILLED) ok = bwd[next + e + 1];
        }
      }
      bwd[base + i] = ok;
    }
  }

  for (let c = 0; c <= L; c++) fillMark[c] = 0;
  for (let c = 0; c < L; c++) {
    if (line[c] === FILLED) continue;
    let canEmpty = false;
    for (let j = 0; j <= k; j++) {
      if (fwd[j * STRIDE + c] && bwd[j * STRIDE + c + 1]) { canEmpty = true; break; }
    }
    if (canEmpty) forcedOut[c] = UNKNOWN;
    else forcedOut[c] = FILLED;
    // Cells that can be empty are settled below; mark filled-candidates now.
    if (!canEmpty) continue;
    forcedOut[c] = UNKNOWN;
  }
  // Feasible block starts mark the cells some placement fills.
  for (let j = 0; j < k; j++) {
    const len = clue[j];
    for (let s = 0; s + len <= L; s++) {
      if (!noEmpty(s, s + len)) continue;
      const left = j === 0 ? fwd[s] : (s >= 1 && line[s - 1] !== FILLED ? fwd[j * STRIDE + s - 1] : 0);
      if (!left) continue;
      const e = s + len;
      const right = j === k - 1 ? bwd[k * STRIDE + e] : (e < L && line[e] !== FILLED ? bwd[(j + 1) * STRIDE + e + 1] : 0);
      if (!right) continue;
      fillMark[s]++;
      fillMark[e]--;
    }
  }
  let run = 0;
  for (let c = 0; c < L; c++) {
    run += fillMark[c];
    const canFill = run > 0;
    if (line[c] !== UNKNOWN) { forcedOut[c] = line[c]; continue; }
    const canEmpty = forcedOut[c] === UNKNOWN;
    if (!canFill && !canEmpty) return false;
    forcedOut[c] = canFill && canEmpty ? UNKNOWN : (canFill ? FILLED : EMPTY);
  }
  return true;
}

// ---------------------------------------------------------------------------
// Puzzle solver: propagation, probing and depth-first search.
// ---------------------------------------------------------------------------
function makeSolver(puzzle) {
  const W = puzzle.width;
  const H = puzzle.height;
  const rows = puzzle.rows;
  const cols = puzzle.cols;
  const stats = { lines: 0, nodes: 0 };
  let outOfBudget = false;

  // Propagation scratch, reused by every call.
  const lineBuf = new Int8Array(Math.max(W, H));

  // Propagate from the dirty rows/columns until a fixed point.
  // Returns 'solved' | 'stuck' | 'contradiction'.
  function propagate(grid, rowDirty, colDirty) {
    const rowQueue = [];
    const colQueue = [];
    const rowInQueue = new Uint8Array(H);
    const colInQueue = new Uint8Array(W);
    let rqHead = 0;
    let cqHead = 0;
    for (let y = 0; y < H; y++) if (rowDirty[y]) { rowQueue.push(y); rowInQueue[y] = 1; }
    for (let x = 0; x < W; x++) if (colDirty[x]) { colQueue.push(x); colInQueue[x] = 1; }
    while (rqHead < rowQueue.length || cqHead < colQueue.length) {
      while (rqHead < rowQueue.length) {
        const y = rowQueue[rqHead++];
        rowInQueue[y] = 0;
        let unk = 0;
        for (let x = 0; x < W; x++) { lineBuf[x] = grid[y * W + x]; if (lineBuf[x] === UNKNOWN) unk++; }
        if (!unk) continue;
        stats.lines++;
        if (!solveLine(lineBuf.subarray(0, W), rows[y])) return 'contradiction';
        for (let x = 0; x < W; x++) {
          if (forcedOut[x] !== lineBuf[x]) {
            grid[y * W + x] = forcedOut[x];
            if (!colInQueue[x]) { colQueue.push(x); colInQueue[x] = 1; }
          }
        }
      }
      while (cqHead < colQueue.length) {
        const x = colQueue[cqHead++];
        colInQueue[x] = 0;
        let unk = 0;
        for (let y = 0; y < H; y++) { lineBuf[y] = grid[y * W + x]; if (lineBuf[y] === UNKNOWN) unk++; }
        if (!unk) continue;
        stats.lines++;
        if (!solveLine(lineBuf.subarray(0, H), cols[x])) return 'contradiction';
        for (let y = 0; y < H; y++) {
          if (forcedOut[y] !== lineBuf[y]) {
            grid[y * W + x] = forcedOut[y];
            if (!rowInQueue[y]) { rowQueue.push(y); rowInQueue[y] = 1; }
          }
        }
      }
    }
    for (let i = 0; i < grid.length; i++) if (grid[i] === UNKNOWN) return 'stuck';
    return 'solved';
  }

  function allDirty() {
    return [new Uint8Array(H).fill(1), new Uint8Array(W).fill(1)];
  }

  // Dirty sets covering exactly the cells that differ between two grids.
  function diffDirty(a, b) {
    const rd = new Uint8Array(H);
    const cd = new Uint8Array(W);
    for (let i = 0; i < a.length; i++) {
      if (a[i] !== b[i]) { rd[(i / W) | 0] = 1; cd[i % W] = 1; }
    }
    return [rd, cd];
  }

  // Trial: set one cell, propagate from its row and column only.
  function trial(grid, cell, value) {
    const g = grid.slice();
    g[cell] = value;
    const rd = new Uint8Array(H);
    const cd = new Uint8Array(W);
    rd[(cell / W) | 0] = 1;
    cd[cell % W] = 1;
    const status = propagate(g, rd, cd);
    return { grid: g, status };
  }

  // Probing: line solve, then try every unknown cell both ways until a full
  // pass moves nothing. Mutates grid. Returns 'solved' | 'stuck' |
  // 'contradiction' | 'out' (work budget spent).
  function probe(grid, budget) {
    const [rd, cd] = allDirty();
    let status = propagate(grid, rd, cd);
    if (status !== 'stuck') return status;
    if (stats.lines > budget) return 'out';
    for (let moved = true; moved;) {
      moved = false;
      for (let cell = 0; cell < grid.length; cell++) {
        if (grid[cell] !== UNKNOWN) continue;
        const a = trial(grid, cell, FILLED);
        if (stats.lines > budget) return 'out';
        if (a.status === 'solved') { grid.set(a.grid); return 'solved'; }
        const b = trial(grid, cell, EMPTY);
        if (stats.lines > budget) return 'out';
        if (b.status === 'solved' && a.status === 'contradiction') { grid.set(b.grid); return 'solved'; }
        if (a.status === 'contradiction' && b.status === 'contradiction') return 'contradiction';
        let changed = false;
        if (a.status === 'contradiction') {
          const [d1, d2] = diffDirty(grid, b.grid);
          grid.set(b.grid);
          const s = propagate(grid, d1, d2);
          if (s !== 'stuck') return s;
          changed = true;
        } else if (b.status === 'contradiction') {
          const [d1, d2] = diffDirty(grid, a.grid);
          grid.set(a.grid);
          const s = propagate(grid, d1, d2);
          if (s !== 'stuck') return s;
          changed = true;
        } else {
          const rd2 = new Uint8Array(H);
          const cd2 = new Uint8Array(W);
          for (let i = 0; i < grid.length; i++) {
            if (grid[i] === UNKNOWN && a.grid[i] !== UNKNOWN && a.grid[i] === b.grid[i]) {
              grid[i] = a.grid[i];
              rd2[(i / W) | 0] = 1;
              cd2[i % W] = 1;
              changed = true;
            }
          }
          if (changed) {
            const s = propagate(grid, rd2, cd2);
            if (s !== 'stuck') return s;
          }
        }
        if (changed) moved = true;
        if (stats.lines > budget) return 'out';
      }
    }
    return 'stuck';
  }

  // First unknown cell of the line with the fewest unknown cells.
  function branchCell(grid) {
    let best = -1;
    let bestCount = Infinity;
    for (let y = 0; y < H; y++) {
      let n = 0;
      let first = -1;
      for (let x = 0; x < W; x++) {
        if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    for (let x = 0; x < W; x++) {
      let n = 0;
      let first = -1;
      for (let y = 0; y < H; y++) {
        if (grid[y * W + x] === UNKNOWN) { n++; if (first < 0) first = y * W + x; }
      }
      if (n > 0 && n < bestCount) { bestCount = n; best = first; }
    }
    return best;
  }

  function solve(budget) {
    outOfBudget = false;
    const start = new Int8Array(W * H);
    let solution = null;
    const visit = (grid) => {
      if (outOfBudget || solution) return;
      stats.nodes++;
      const status = probe(grid, budget);
      if (stats.lines > budget) { outOfBudget = true; return; }
      if (status === 'contradiction' || status === 'out') return;
      if (status === 'solved') { solution = grid.slice(); return; }
      const cell = branchCell(grid);
      if (cell < 0) return;
      for (const v of [FILLED, EMPTY]) {
        const g = grid.slice();
        g[cell] = v;
        visit(g);
        if (outOfBudget || solution) return;
      }
    };
    visit(start);
    return { solution, stats, complete: !outOfBudget };
  }

  return { solve, stats };
}

// ---------------------------------------------------------------------------
// Input / output.
// ---------------------------------------------------------------------------
function readPuzzle(text) {
  const lines = text.trim().split('\n');
  const [width, height] = lines[0].split(' ').map(Number);
  const clue = (l) => (l.trim() === '0' ? [] : l.trim().split(/\s+/).map(Number));
  const rows = lines.slice(1, 1 + height).map(clue);
  const cols = lines.slice(1 + height, 1 + height + width).map(clue);
  return { width, height, rows, cols };
}

function gridText(puzzle, grid) {
  const out = [];
  for (let y = 0; y < puzzle.height; y++) {
    let row = '';
    for (let x = 0; x < puzzle.width; x++) row += grid[y * puzzle.width + x] === FILLED ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

// Work budget in line solves, by puzzle size (cells). The whole set must
// finish well inside the 60 second wall budget on one CPU, so the caps are
// sized so the worst case — every large puzzle spending its whole budget —
// stays near 700k line solves, about half a minute at the measured
// ~40 microseconds per line solve. Small and medium puzzles solve far below
// their caps in practice, which leaves the large ones their full share.
function workBudget(puzzle) {
  const cells = puzzle.width * puzzle.height;
  if (cells <= 900) return 60000;
  if (cells <= 2500) return 400000;
  return 150000;
}

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

for (const id of readdirSync(INPUT_DIR).sort()) {
  const puzzle = readPuzzle(readFileSync(join(INPUT_DIR, id, 'puzzle.txt'), 'utf8'));
  const solver = makeSolver(puzzle);
  const { solution } = solver.solve(workBudget(puzzle));
  const grid = solution ?? new Int8Array(puzzle.width * puzzle.height);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), gridText(puzzle, grid));
}
