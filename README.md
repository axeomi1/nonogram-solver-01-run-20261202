# Nonogram Solver — nonogram-solver-01-run-20261202

[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/axeomi1/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/axeomi1/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

Entry for make.fun bounty **Build the best nonogram solver, 2 December 2026**
(`nonogram-solver-01-run-20261202`, $150, ends 2026-12-04 20:00 CST).
See the bounty on [make.fun](https://make.fun/bounty/nonogram-solver-01-run-20261202).

One program answers all 10 instances of a set in a single run:
`node main.ts` reads `/input/<id>/puzzle.txt` and writes
`/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

## How it works

1. **Line solving** — every row and column is solved exactly by a
   forward/backward boolean DP over its block placements, to a fixed point.
   The DP uses reused scratch arrays, so a line solve costs about
   20 microseconds.
2. **Probing** — at every search node, each unknown cell is tried filled
   and empty (propagating from its row and column only). A value that
   contradicts is ruled out; cells both trials agree on are kept.
3. **Backtracking** — depth-first search branching on the first unknown
   cell of the shortest line, filled first.

All work is counted in line solves, never in wall-clock time, so two runs
write the same bytes. Search is bounded by a deterministic per-puzzle work
budget (60k line solves for small puzzles, 400k for medium, 150k for large);
when it is spent, the puzzle is answered with the partial grid found so far
(unknown cells written empty), which is always a valid answer file.

Practice set: **600,000 / 1,000,000** (6 of 10 puzzles solved; the four
60–70-cell puzzles resist line solving and probing almost entirely, so they
are answered partial within budget). The house baseline (line-guess 1.0.0)
scores 200,000 on the same set.

## Run locally

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Node 22, standard library only, no network, no dependencies.
