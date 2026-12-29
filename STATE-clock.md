# STATE: pace clock (branch pace-clock)

## Done
- Pace model in `scripts/clock.js` (`paceForecast`, `tableForecast` now wraps it, `winningScore`); fitted numbers in
  `references/pace-prior.json`; refit + validation: `node tools/fit-pace.mjs <league dir> [--write] [--snapshots <seat game dir>...]`.
- Fit (16 games, 2026-12-28): growth 0.2628 steps/player/gen per gen, opening 0.972 steps/player in gen 1,
  overdispersion 1.59, pace sd between games 0.165 (priorGames 36.6), certainAt 4 (7 starts), winner 10.34 VP/gen (sd 6.9).
- LOO MAE of last gen (median): new 0.58 vs old table 0.71 (in-sample for 14 games); 3p 0.10 vs 1.00; 4p 1.00 vs 0.95; 5p 0.51 vs 0.52.
  Capacity "likely" on the two 3p games: MAE 1.9, bias +1.9 (21 starts).
- Data check: three "amazonis p." games are standard tracks (ended 8/14/9); the brief's steps for them used long maxima.
  Only Massive Stellar Cloud is the long board. No league game had WGT on.

## Half-done / next
- consumers (value.js, thesis.js, plan.js, endgame.js stage, tm.js trackGen + place ranking), SKILL.md, playbook, tests.
