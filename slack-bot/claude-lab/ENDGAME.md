# End-game conversion solver

`../claude-skill/terraforming-mars/scripts/endgame.js`: for what the seat holds right now, the most VP it can
buy this generation and how. Pure functions of the player view, the client card data and
`references/card-effects.json`; no I/O beyond loading that file. Not wired into `tm.js` (see "Wiring").

## What it found in the recorded games

The seat's position at its first action of the last generation, rebuilt for three games
(`tools/endgame/fixture.js`: resources, tags, hand, rivals and awards from the driver's `brief` output in the
transcript; board, tableau and card resources from the league record rewound over that generation). "Claude"
is what the seat's own actions bought that generation, counted from the game log the way the solver counts
(TR, card VP, greenery tiles, city adjacency, awards funded).

| Game, generation | M€ at start | Claude bought | Solver | Difference | What differs |
|---|---|---|---|---|---|
| dense-plasma-source, 9 | 42 (+12 in titanium) | 9 VP | 13 VP | +4 | Imported Hydrogen as well as Large Convoy (each an ocean with plants on it: two greeneries, not one), then the Io trade for 8 heat and a second temperature step. Claude spent 21 M€ on GHG Producing Bacteria, Atalanta Planitia Lab, Red Ships and a Search For Life reveal for 2 VP, and passed holding Imported Hydrogen. |
| rarefied-neutron-signal, 9 | 46 | 14 VP | 15 VP | +1 | Greenery standard project beside two own cities (3 VP) where Claude bought Earth Catapult (2 VP) with the same 23 M€. The rest is identical: Contractor, the Miranda trade onto Penguins, the Penguins action. |
| silent-quartz-unit, 10 | 56 | 15 VP | 18 VP | +3 | Two greenery standard projects beside own cities (4 and 3 VP) where Claude played Ganymede Colony, Omnicourt and Quantum Communications (4 VP for 36 M€) and Symbiotic Fungus (3 M€, nothing). |

The audits in `audits/` reach the same substitutions independently (dense E6: the Io trade; rarefied E8: the
greenery project instead of Earth Catapult; silent: greenery at 49 instead of Ganymede Colony and Omnicourt).

Read the size of this honestly: 1 to 4 VP per game, 8 VP over three. The seat ended those games 13, 12 and
32 VP behind the winner, so choosing better at the start of the last generation recovers about a tenth to a
third of the gap, no more. In all three Claude did spend its money (6, 0 and 3 M€ left at the pass); the loss
is in what it bought, at 9 to 12 M€ per VP where a greenery beside its own cities cost 6 to 8.

What the table does not show:
- The fixtures are reconstructions. Only rarefied had the action menu in the transcript, so only there are
  cards marked playable by the server; in the other two every card is `sure: false`.
- dense depends on rivals: 13 VP assumes blue's 16 heat raise the temperature twice before our heat (they
  did convert twice, later that generation); with no rival steps the plan gives 12. Yellow took the Io trade
  after Claude's second turn, so it had to be bought by then.
- dense's last generation began with 16 steps left, which this table's history reads as "one or two more
  generations" (it ended at once 1 time in 8). With that reading the solver buys 11 VP now, keeps its cards,
  and the lookahead says to bank Large Convoy for a generation that never came. The stage call is the weak
  point, not the arithmetic.
- silent: red's Vermin reached 10 animals when Claude placed a city, costing 1 VP per city (6 for Claude).
  The solver knows nothing of rivals' cards; it avoided the city here for price reasons only.
- The other three games were not rebuilt. erratic and orbital show the start of the last generation only in
  pieces (an autopilot had already played cards before the first full state dump); volatile's last generation
  ran on Titan Shuttles and Cloud Tourism, whose actions are hand-written in the engine and not in the effects
  file, so the solver would have been comparing against a hand it cannot value.

## Calling it

```js
const E = require('./endgame.js');           // T.v = player view, T.db = Map of client cards
E.endgame(T)                                 // text: plan, or plan + lookahead, or "too early", by E.stage(T.v)
E.solve(view, db, effects, opts)             // {plan, vp, net, left, marginal, skipped, assumes, exact, last, stage}
E.options(view, db, effects)                 // [{id, what, cost, payWith, vp, tr, sideEffects, constraints, sure}]
E.lookahead(view, db, effects)               // spend now against bank, per big item; production payback
E.priceOfVp(view)                            // number: cheapest M€ per VP from a standard project now
E.stillBuyable(view, db)                     // at most 5 lines of certain VP on sale now; [] when none
E.sellWarnings(view, names, db)              // lines for cards about to be sold that are playable for VP
E.awardVp(view)   E.awardText(view)          // per fundable award: our VP, rivals', price, slots, verdict
E.stage(view)                                // {stage: 'last' | 'penultimate' | 'earlier', left, text}
```
`opts`: `last` (count the greenery placed after the final production, allow selling cards; default from
`stage`), `immediate` (our actions before any rival moves; default 2 minus actions taken when the menu is
up, else 0), `rivalSteps` ({temperature, oxygen, oceans, venus} the rivals will take; default what their
heat and plants pay for), `rivalWeight` (how much a rival's award VP counts against ours; default 1),
`maxNodes`.

### Wiring (for whoever edits `tm.js`)
- `case 'endgame': out = require('./endgame.js').endgame(T, {force: a.includes('--force')}); break;`
- `case 'awards': out = require('./endgame.js').awardText(T.v); break;`
- pass guard: when `E.stage(T.v).stage === 'last'`, print `E.stillBuyable(T.v, T.db)` and refuse while it is
  non-empty. Each line is affordable alone and certain; the lines are not a plan (after the first is bought
  the next may no longer apply), so re-run after each action.
- `sell`: print `E.sellWarnings(T.v, names, T.db)` before selling.

## What it models, and what it assumes

- Cards the server marks playable (and cards a step of the plan makes playable: a global requirement met or
  broken by an earlier step, a tag from an earlier card), at `calculatedCost`, steel on building tags and
  titanium on space tags at the seat's values, static VP, VP per tag and per resource, TR, track raises with
  their bonus steps (oxygen 8% gives a temperature step, 0 °C an ocean, Venus 16% a TR; Amazonis Planitia's
  longer tracks), tiles with placement bonuses and the 2 M€ per adjacent ocean, CrediCor's and Standard
  Technology's rebates. Five hand-written cards are supplemented by hand (`EXTRA` in the source).
- Standard projects at the menu's prices, conversions (plants needed read from the menu or the tableau),
  milestones, awards, blue-card actions with declarative effects, trades and colony builds that bring
  spendable resources or scoring card resources, selling patents to reach a price (last generation only).
- Greenery goes to the legal space with most own cities adjacent, then fewest rival cities; the k-th greenery
  of a plan takes the k-th best space of the board as it is now. A city in the plan opens up to three spaces
  beside it for later greeneries.
- Rivals convert the heat and plants they hold as soon as our current turn ends, and take those steps.
- Awards: scored on the standings shown, with the engine's tie rules (all tied for first score 5 and nobody
  is second; all tied for second score 2; no second place with two players). A lead holds if it is at least
  10% of the leading score (at least 1) per generation left. `fund` when it holds, `wait` when it is thinner
  (in the last generation the plan funds it as its last step), `never` when a rival gets as much or more.
- The stage comes from `clock.js`'s `tableForecast`, or is `last` whenever 4 steps or fewer remain now.

## Known wrong or missing

- Search is exact up to about 70 M€ with an eleven-card hand (0.6 s at 56 M€, 1.4 s at 70). At 90 M€ and
  above with such a hand it stops at 200,000 states, retries on the best-ratio options, says "not proven
  best" and takes about 4 seconds.
- Not modelled: cards drawn during the plan, rivals' attacks (plant removal) and triggered cards (Vermin,
  Pets, Arctic Algae), our own triggered cards (Optimal Aerobraking, Viral Enhancers, Decomposers), discounts
  that change mid-plan (the menu's `calculatedCost` is taken as fixed), floaters or microbes as payment,
  actions written by hand in the engine (they are listed as "actions not modelled").
- `stillBuyable` vouches for the VP of a greenery or city space by its own reading of the board (land,
  beside own tile, no city beside a city), not the server's list of legal spaces.
- `lookahead` is two greedy stages, not a joint optimum, and assumes exactly one more generation.
- `clock.js` counts steps on the standard tracks; on official Amazonis Planitia it will undercount.

## Checks

- `tests/skillEndgame.spec.ts`: 50 tests with values worked by hand (asteroid plus greenery against two
  asteroids on one remaining step; steel only on the building card; an award that gives the rival 5 and us 2;
  requirements met and broken by earlier steps; tie rules; the guards) and the three recorded positions.
  Sixteen deliberate bugs were run against it; all sixteen failed at least one test.
- `tools/endgame/live.mjs`: four bot games on the local server, the solver run at 215 real action menus
  with no error; for 96 moves the bot then made, the forecast TR matched the server's every time. One VP
  forecast was wrong (Space Port Colony counts its own colony) and is fixed. The space named for a plant
  conversion was among the server's legal spaces both times that could be checked, which is thin.
