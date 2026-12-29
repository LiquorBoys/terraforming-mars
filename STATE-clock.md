# STATE: pace clock (branch pace-clock)

## Done
- Model (`scripts/clock.js` `paceForecast`; `tableForecast(game, players)` wraps it; `winningScore`):
  steps closed in gen 1 = players x opening; in gen g>1 = pace x players x growth x (g-1); +1/gen with WGT.
  Pace ~ gamma(mean 1, strength priorGames), updated on this game's gens >= 2. Normal approx, +0.5 continuity,
  overdispersion x mean; certain (pLast 1) at <= certainAt steps. Output: dist, pLast, median lastGen, 10/90 pct,
  expectedLastGen, left = E + 1 - gen.
- Fit (`references/pace-prior.json`, 16 games, 2026-12-28): growth 0.2628, opening 0.9722, overdispersion 1.59,
  priorGames 36.6 (pace sd 0.165), certainAt 4 (7 starts), winner 10.34 VP/gen (sd 6.9). JSON carries the games;
  tests/skillPace.spec.ts refits from them.
- Refit: `node tools/fit-pace.mjs <league dir> [--write] [--snapshots <seat game dir>...]`.
- LOO MAE (median vs real last gen): all 0.58 (old 0.71, in-sample for 14); 3p 0.10 (old 1.00); 4p 1.00 (0.95);
  5p 0.51 (0.52). Capacity "likely", 3p only: 1.9, all late. Player exponent: 0.75-1 equal, 0.5/1.25 worse.
  Updating on the game's own pace: indistinguishable from league pace alone in LOO (kept for off-support tables).
  A last-generation "closing reach" term was tried and made calibration worse: not shipped.
- Consumers: value.js gensLeftOf/thesis.js use expected phases (left-1); plan.js median; endgame.js stage on
  pLast >= 0.5 / P(end by next) >= 0.5 or <= 4 steps now; tm.js place ranking passes players; trackGen keeps
  `stepsByGenerationStart`. value.js lastGenPrior from the model. clock prints WINNING SCORE and ENGINE CUTOFF;
  "plan for the EARLIER one" replaced. SKILL.md, playbook (production-cutoff, last-gen-reading), PLAN-PRICER/TABLE/THESIS docs.
- Figure: references/pace-forecast.svg (static).
- Data check: three "amazonis p." games are standard tracks (ended 8/14/9); the brief's steps for them used long
  maxima. Only Massive Stellar Cloud is the long board. No league game had WGT.

## Open / undecided
- stage threshold 0.5 is neutral, not a measured cost asymmetry.
- 2-player and 6-player numbers are extrapolations of the player scaling.
- WGT counted as one Mars step a generation (no data); might go to Venus.
- table.js projects VP with the expected generations (concave gain table: error negligible, not distribution-averaged).
- plan.js track pace (share of open steps closed by distance from the end) unchanged; keyed on the median end.
