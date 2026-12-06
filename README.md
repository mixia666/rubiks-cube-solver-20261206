# Rubik's Cube Solver

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mixia666/rubiks-cube-solver-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/mixia666/rubiks-cube-solver-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A 3x3x3 Rubik's Cube solver built for the [make.fun](https://make.fun) bounty
**“Build the best Rubik's Cube solver, 6 December 2026”**
(rubiks-cube-solver-01-run-20261206, $150 in rewards, 50 paid places) — see the
bounty page at https://make.fun/bounty/rubiks-cube-solver-01-run-20261206.
It answers a set of 10 scrambled cubes in one run, as short as it can make
the solutions in the half-turn metric.

## What it does

`main.ts` (Node 22, standard library only) reads every cube under
`$MAKEFUN_INPUT_DIR` (default `/input`), solves it, and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` for each one. Each cube is a random
16–18 move scramble, scored against par (scramble length − 2, i.e. 14–16):
a solution earns `200 + 800 * min(1, par/moves)^2` points, so every move
saved counts.

The solver is Herbert Kociemba's two-phase algorithm, implemented from
scratch here: a cubie cube model, the standard twist / flip / slice /
permutation coordinates, BFS pruning tables, and an iterative-deepening
search that keeps hunting for shorter solutions inside a fixed node budget
(deterministic — it counts nodes, never the clock, so two runs agree).

On top of plain two-phase, two cheap deterministic ideas:

1. **Solve the inverse cube too.** A solution for the inverse, inverted,
   solves the original in the same number of moves — but the two-phase
   search explores a different tree there, so it often finds a shorter one.
2. **Retry in other orientations.** If the best solution is still long
   (≥ 20 moves), the cube is re-solved in a few whole-cube orientations (a
   different choice of U/D axis changes the search completely) and the
   shortest of all attempts wins.

## Results (local, kit practice set)

| | |
|---|---|
| Practice set score (kit scorer) | **712,089 / 1,000,000** |
| Mean solution length | 19.1 moves (par 14–16) |
| Best single cube | 16 moves (par 15) |
| Runtime, 10 cubes | ~38 s of the 60 s wall budget |
| Determinism | two runs write byte-identical solutions |

For comparison, the house baseline (its first solution of at most 22 moves)
scores about 585,000 on the same practice set. A second, freshly drawn set
of 10 random cubes scored 744,200, so the solver generalises rather than
fitting the practice set.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

No dependencies, no network, no configuration. Node 22 or newer.

## License

MIT — see [LICENSE](LICENSE).
