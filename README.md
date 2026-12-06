# rubiks-cube-solver-1206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tacty/rubiks-cube-solver-1206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/tacty/rubiks-cube-solver-1206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for make.fun's
"Build the best Rubik's Cube solver, 6 December 2026" bounty
($150 in USDC): it reads each `/input/<id>/cube.txt` (a 54-letter facelet
string) and writes a solving move string to `/output/<id>/solution.txt`.

Referral code: `kwg9khhh`

## How it works

One program, Node 22, built-ins only (`node:fs`, `node:path`), no network,
no clock, no randomness — the same bytes come out every run:

1. **Cube model**: the facelet string is parsed into a cubie cube
   (corners + edges with orientations), using the six face turns' standard
   permutation/orientation tables.
2. **Two-phase search** (Kociemba's algorithm, implemented here from the
   published description): phase 1 drives the cube into the subgroup
   `<U, D, R2, F2, L2, B2>`, tracked by twist (2187), flip (2048) and
   slice (495) coordinates with breadth-first pruning tables built at run
   time. Phase 2 finishes inside the subgroup, tracked by corner
   permutation (40320), UD-edge permutation (40320) and slice permutation
   (24), again with pruning tables built at run time.
3. **Six views**: the same cube is searched with each of the three axes
   playing the U/D role, and each of those also as its inverse cube. A
   view that is awkward for one axis is often short for another, so six
   modest searches beat one long one.
4. **Budgeting**: stage 1 gives every view 2M counted nodes at a 20-move
   cap; cubes still at 20 or more share a fixed second-stage node pool
   aimed one move shorter. Budgets are counted nodes, never elapsed time,
   and the total pool keeps the run near a fifth of the 60 s wall.

## Practice-set result (kit grade-local, process driver, run twice)

- Score **705,768** (house baseline two-phase 1.0.0, run locally: 585,405)
- All 10 instances solved; solution lengths 19, 20, 19, 19, 19, 19, 20,
  19, 20, 16 — average **18.9 moves** vs par 14–16
- Runtime about 12 s for the set (wall budget is 60 s), tables included;
  both executions byte-identical
