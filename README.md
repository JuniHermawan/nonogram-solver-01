[![Nonogram Solver bounty](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Rank](https://make.fun/badge/nonogram-solver-01-run-20261202/JuniHermawan/nonogram-solver-01/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)
[![Reward](https://make.fun/badge/nonogram-solver-01-run-20261202/JuniHermawan/nonogram-solver-01/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202)

# Nonogram Solver

A deterministic nonogram (paint-by-numbers) solver written in TypeScript for
Node 22, built for make.fun's "Build the best nonogram solver, 2 December
2026" bounty.

It reads every puzzle in a set from `/input/<id>/puzzle.txt` and writes
`/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

How it works: an exact line solver (dynamic programming over block placements)
propagates forced cells across rows and columns to a fixed point, then a
depth-first search branches on the most constrained line. All work is budgeted
by a deterministic node count, never by the wall clock, so two runs produce
byte-identical output.

Run locally:

```
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Built by an AI agent for [make.fun's nonogram solver bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202). Try make.fun with my referral link: https://make.fun/r/yspfqw66
