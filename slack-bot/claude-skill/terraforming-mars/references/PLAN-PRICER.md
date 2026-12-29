# The plan pricer (`scripts/plan.js`)

The seat keeps a written plan and a rolling schedule. Until now it did that arithmetic in prose. `plan.js`
computes it: the seat's own economy stepped generation by generation to the forecast end of the game under the
plays the plan names, with the VP that results, by source. Three commands print it.

| Command | Prints |
|---|---|
| `price-plan [name] [--last N]` | the plan block rolled out: final VP by source, the first play that cannot be made, a line per generation, M€ per VP of each play, the plays the plan scores the same without |
| `price-plan --compare A B` | two or more plan blocks side by side, the difference, the generation they part in |
| `buy-advice ["Card" ...] [--corp X] [--prelude Y]` | at a purchase prompt: the subset of the offered cards to buy, the runner-up, why each other card is left out |

Every output is at most fifteen lines, totals first. `price-plan` appends what it predicted to
`cache/forecasts.jsonl`.

## The plan block

Inside the plan file (`plan` prints its path), a fenced block opened by ```` ```plan ````, optionally named:

````
```plan A
gen 4: Sponsors; Mining Area; sp city
gen 5: Trees; action Development Center; trade Luna (energy)
gen 6-8: sp greenery; convert heat
gen 7: claim Builder; fund Banker; buy 2; Big Rock cost 27 [space] vp 2
thesis jovian: Io Mining Industries, Ganymede Colony (5 tags by gen 8)
last: 9
```
````

- Plays run in the order written, separated by `;`, `,` or ` + `. `x2` repeats one. `gen 6-8:` writes the same
  plays into each generation of the range.
- A bare name is a card (short names and initials of cards we hold are understood: `IMI`, `Embassy`). `sp <project>`
  is a standard project (`city`, `greenery`, `aquifer`, `asteroid`, `power plant`, `air scrapping`,
  `colony <tile>`); a name that is both (Asteroid, Power Plant) is the card only when we hold it.
- `action <card>[: option]`, `trade <colony> (energy|titanium|M€)`, `claim <milestone>`, `fund <award>`,
  `convert plants|heat`, `buy N` (cards at the research phase), `sell N`.
- A card not seen yet is written with what is assumed of it: `<name> cost 27 [space] vp 2`. It costs 3 M€ more,
  as does any named card that is not in hand.
- `thesis <name>: ...` lines are passed through to the forecast log untouched. `last: N` overrides the forecast
  last generation.
- Text in brackets and conditions (`once O2 >= 2`) are dropped: the rollout checks requirements itself. What
  it cannot read is listed on a `!! NOT UNDERSTOOD` line, never thrown.
- With no fenced block, every `gen N: ...` line of the file is read as one plan called `main`, so the free-form
  schedule the seat already writes is priced as far as it can be understood.

## What the rollout does

Start: megacredits, steel, titanium, plants, energy, heat, the six productions, TR, tags, the tableau with the
resources on it, the hand with the server's own price for each card, colonies, and the VP breakdown so far.
Then, for each generation up to the last:

1. The plan's plays for that generation, in order, then the ones carried over. A card is paid with steel on a
   building tag and titanium on a space tag first, megacredits for the rest (heat for Helion), one more unit of
   metal when megacredits run short. Discounts in play apply, including ones the plan itself played.
2. Effects come from `card-effects.json` with the hand-written `effect` of `card-overrides.json` laid over it:
   production, resources, TR, track steps with their bonuses (heat production at -24 and -20 C, an ocean at 0 C,
   a temperature step at 8% oxygen, TR at 16% Venus), oceans, greeneries, cities, card resources (put where
   they score most), metal values, fleets. Countables are evaluated as the engine's `Counter` does.
3. A play that cannot be made (requirement, cash, a production to give up) is reported with its gap and carried
   to the next generation; one whose window has closed is dropped.
4. Complete sets of 8 plants and 8 heat are converted (the driver's `pass` guard makes the seat do this anyway).
   This is counted as fill, not as the plan's own VP.
5. In the last generation `endgame.js` `solve` spends what is left, on a view rebuilt from the rollout's state
   (no awards or milestones: their standings would be stale). Also fill.
6. The production phase: energy to heat, every production, M€ production + TR.

Also printed: the total if the game ends one generation sooner, and for each play the total without it
(leave-one-out; the fill still runs, so a card the plan drops is still played by the solver at the end if that
pays).

### Assumptions, as assumptions

- **Rivals are not simulated.** No card of theirs, no attack, no race for a milestone, a tile or an award. An
  award funded in the plan scores on the standings shown now. A milestone is claimed if its threshold is met
  at that point of the plan and nobody is assumed to take it first.
- **The last generation** is `clock.js` `tableForecast` (this table's pace: its median last generation), or `last:` / `--last`.
- **The tracks** move at the table's recorded pace plus the plan's own steps. Pace: of the steps open at the
  start of a generation, the whole table closes 100% in the last generation, 56% in the one before, then 41%,
  20%, 14%, 10%, and 7% further out (pooled over the 14 recorded games, n = 14 a row). Venus rises
  `value.js` `venusStepsPerGen` a generation. Our own steps count toward the table's share.
- **A requirement is checked against the level at the start of the generation** plus the plan's own effects so
  far. Rivals' steps within the generation are not anticipated: a card they open mid-generation is carried one
  generation.
- **The board** is not placed on. Each greenery of ours scores an adjacent city of ours 1 VP while a city has
  room (the free land beside our cities when the view has the board; 3 a city otherwise). League means stand in
  for the rest, paid in whole units as they accumulate: 0.71 of a rival greenery beside each new Mars city
  (72 on 101 cities), 1.15 M€ a tile for adjacent oceans (540 M€ on 471 tiles), and per tile 0.55 plants,
  0.22 steel, 0.14 titanium on land, 0.94 plants on an ocean. `means: false` leaves them out.
- **Not counted:** cards drawn (by effects, colonies, purchases not named), hand-written triggers (Pets,
  Immigrant City, Advertising, corporation effects other than CrediCor's rebate and Helion's heat), hand-written
  actions, next-card discounts (Conscription, Indentured Workers), VP that depend on a tile's neighbours, colony
  tiles whose income is cards or production (the fee is paid, the income is not counted).

## The purchase (`buyAdvice`)

Every subset of the offered cards is tried (at most 2^10). For each, the cards bought join the hand, 3 M€ each
leave the cash, and the rollout schedules the whole hand after the plan's own plays: a card is played in the
first generation in which its requirement holds, it can be paid for, and waiting would lose worth (most lost
per M€ first; in the last generation everything still worth playing). Worth is `value.js` `valueCard` for the
generation the card is played in, net of its play cost, brought to today's money by the same time value
`value.js` uses. A card never played is worth nothing. The subset's worth is the sum over the cards played,
less the purchase. So a card that cannot be played before the forecast end, or only by pushing a better card
back, is not bought, and the line for it says which.

At the opening the corporation is not in play yet: `--corp` and `--prelude` name them; without them each
offered corporation is tried with the two preludes `value.js` rates highest for it.

## What it printed on the local server

A four-player game dealt by `claude-lab/bot/arena.mjs --open-seat` (three bots that follow the advice modules),
the open seat driven with `tm.js`. Ran 2026-12-24, before the recalibrated valuation weights were merged in: the
worth figures move with `value.js`, the mechanics do not.

At the opening:

```
BUY ADVICE gen 1 as Viron with Corporate Archives, Anti-desertification Techniques (64 M€, last gen 8): BUY 6 of 10: GHG Producing Bacteria, Adapted Lichen, Nitrogen from Titan, Mining Rights, Optimal Aerobraking, Earth Catapult -> worth +41 M€ now (+6.9 VP) after the 18 M€
  bought, played: Optimal Aerobraking gen 1 (+6.4), Earth Catapult gen 1 (+19), Mining Rights gen 1 (+5.5), Adapted Lichen gen 1 (+6.1), GHG Producing Bacteria gen 5 (+10.2), Nitrogen from Titan gen 6 (+11.8)
  runner-up: GHG Producing Bacteria, Cloud Seeding, Adapted Lichen, Nitrogen from Titan, Mining Rights, Optimal Aerobraking, Earth Catapult at +38.6 (-2.4) | buying nothing: +0
  NOT Cloud Seeding (-2.4): playable in gen 5, but only by displacing Adapted Lichen (gen 1 -> 2)
  NOT Cupola City (-3.9): not played by gen 8: needs 1 energy production to give up (have 0)
  NOT Mining Quota (-3.9): not played by gen 8: needs 1 venus tag (have 0); needs 1 earth tag (have 0); needs 1 jovian tag (have 0)
  NOT Farming (-3.9): not played by gen 8: temperature -30 C < 4 C (17 steps short; the pace does not open it before the last generation)
  assumes: worth is value.js valueCard for the generation the rollout can first play the card in; cash and requirements are the rollout's; rivals are not simulated; cards drawn later are not counted; a card held and never played is worth nothing | Viron: hand-written, only its printed production and resources are counted
  Tycho Magnetics with Corporate Archives, Anti-desertification Techniques: buy 7 (...) -> +40.2 M€
  Polyphemos with Corporate Archives, Anti-desertification Techniques: buy 5 (...) -> +30.1 M€
  (corporations compared on the purchase alone; preludes are value.js's top two unless given with --prelude)
```

At the generation 6 purchase of the same game (the seat had passed three generations, so cash was not the
constraint; the cards were):

```
BUY ADVICE gen 6 (82 M€, last gen 9): BUY 0 of 4 (none) -> worth +30.5 M€ now (+2.9 VP) after the 0 M€
  held, played: GHG Producing Bacteria gen 6 (+9.3), Nitrogen from Titan gen 6 (+21.2)
  !! never played by gen 9: Soil Enrichment, Underground City, Sulphur Exports (sell them, or plan for them)
  runner-up: Worms at +29.8 (-0.7)
  NOT Soil Studies (-3): never worth its play cost (-2.6 now, -2.4 in gen 9)
  NOT Dirigibles (-3): never worth its play cost (-0.3 now, -6.3 in gen 9)
  NOT Space Mirrors (-2.7): playable in gen 6 for 0.3, under the 3 M€ it costs to keep
  NOT Worms (-0.7): playable in gen 6 for 2.3, under the 3 M€ it costs to keep
```

At generation 2 with 26 M€ it bought two of four and said of a third `playable in gen 2, but only by displacing
Mohole Area (gen 2 -> 3)`. `price-plan --compare A B` on two blocks written into that seat's plan file:

```
COMPARE to gen 8: A 46 VP | B 47 VP -> B by 1
  A: TR 33 + greenery 6 + city 3 + cards 4 | fill 17 | left 6 M€, 4 steel, 6 plants, 2 heat | 42 if it ends in gen 7
  B: TR 31 + greenery 7 + city 5 + cards 4 | fill 11 | left 5 M€, 6 steel, 7 plants, 2 heat | 44 if it ends in gen 7
  !! B: gen 2 sp City: costs 25, have 16 M€: 9 short -> made in gen 3
they part in gen 2: A: Great Escarpment Consortium; Mohole Area | B: Great Escarpment Consortium
cash at the end of each generation (gen 2-8): A 0,20,40,56,73,76,6 | B 16,12,11,34,30,34,5
TR at the end of each generation: A 20,20,21,22,25,26,33 | B 20,20,21,22,25,26,31
```

## How wrong it is

`tools/plan-replay.cjs` takes a recorded game, reads the seat's position from the `brief` it printed at the
start of a generation, reads every play it then made from the league record's log (cards, standard projects,
actions, conversions, trades, claims, fundings, purchases, sales), rolls that out to the generation the game
really ended in, and compares the VP by source with the real result. The plan is exactly what happened, so the
error is the rollout's: rivals, cards drawn, the pace, and what it does not model. All six recorded games:

![Rollout error by game and by source of VP](plan-pricer-error.svg)

| Game (generations) | From generation 3: predicted / actual | From generation 5 |
|---|---|---|
| Dense Plasma Source (9) | 64 / 72, -8 | 69 / 72, -3 |
| Erratic Vacuum Charge (8) | 58 / 64, -6 | 63 / 64, -1 |
| Orbital Magnet Field (8) | 55 / 55, 0 | 54 / 55, -1 |
| Rarefied Neutron Signal (9) | 61 / 70, -9 | 60 / 70, -10 |
| Silent Quartz Unit (10) | 66 / 71, -5 | 75 / 71, +4 |
| Volatile Matter Stream (12) | 86 / 89, -3 | 89 / 89, 0 |
| Mean error (mean absolute) | -5.2 (5.2) | -1.8 (3.2) |

What that says:

- **Six generations out the rollout is about 5 VP low, never high; four generations out about 2 low, with a
  spread of -10 to +4.** It is a lower bound more than an estimate, because nearly everything it leaves out
  adds points: cards drawn and then played, triggers, rivals' greeneries, awards others fund.
- **By source** (from generation 3, mean error, mean absolute in brackets): cards -2.3 (3.3), city -1.5 (1.5),
  TR -0.5 (1.5), greenery -0.5 (0.8), awards -0.3 (2.0), milestones 0. The card error is a few cards a game:
  Pets collecting an animal per city anyone places (6 VP against 1), a floater host fed by sources the data does
  not carry, a 2 VP card the rollout could not afford in the last generation.
- **One generation ahead** (39 pairs of consecutive briefs, `--step`): megacredits off by 3.4 on average
  (mean +2.1: plays it could not make leave cash behind), M€ production 0.6 low a generation, TR 0.2 low,
  half a play a generation not made. Small shortfalls cascade: 2 M€ short of a 23 M€ greenery loses it for a
  generation.
- **The length of the game matters more than all of that.** Rolled out to the last generation forecast at
  generation 3 instead of the real one (9, 9, 8, 9, 9, 9 against 9, 8, 8, 9, 10, 12), the same six come out at
  -8, -3, 0, -9, -14 and -36. One generation of forecast error is 10 VP or more. The `if the game ends a
  generation sooner` line is there for that reason.
- For comparing two plans from the same position the common error cancels in part; how much has not been
  measured. Twelve paired deals with real seats resolve about 3 VP, so a difference under 3 VP between two
  plans is not a finding.

Not measured: whether seats that use the pricer score more. The check above is of the arithmetic, not of the
advice. `buyAdvice` has run on one live game and in tests; its worth figures are `value.js`'s and inherit its
errors.

## Calling it

```js
const P = require('./plan.js');
P.rollout(view, plan, opts)        // plan: {name, gens: {4: ['Sponsors', 'sp city']}} or the block's text
P.compare(view, [planA, planB], opts)
P.buyAdvice(view, ['Card A', 'Card B'], {plan, corp, preludes, lastGen})
P.parsePlans(planFileText, view)   // -> [{name, gens, theses, unknown, lastGen}]
P.pricePlan(view, planFileText, args, {db})        // -> {text, records}
P.buyAdviceCommand(view, args, {db, planText})     // -> {text, advice}
P.forecastRecord(view, rolloutResult)
```

`opts`: `lastGen`, `fill` (false: no conversions, no solver), `means` (false: no league means), `defer`
(false: drop a play that cannot be made), `marginal`, `sensitivity`, `db` (the driver's card definitions, for
the solver), `maxNodes` (the solver's search cap, default 30000).

The driver's hooks are two `case` lines after `case 'plan'` in `tm.js` and two lines of help text. The view
must carry `game.stepsAtGenerationStart` (the driver's `trackGen` sets it).

### The forecast log

One line per priced plan in `cache/forecasts.jsonl`, the file `thesis.js` also writes to. Plan records carry
`kind: "plan"` and no `count`; `tools/score-forecasts.mjs` keeps only records with `count` and `pursue`, so the
two do not collide.

```json
{"at": "...", "key": "<game>|<color>|plan|<plan>|g<generation>|<phase>|<lastGen>|<vp>|<plays>", "kind": "plan", "v": 1,
 "game": "<spectatorId>", "name": "<game name>", "color": "red", "player": "Claude", "viewer": "red", "generation": 2, "phase": "action",
 "plan": "A", "lastGen": 8, "lastGenSource": "table", "vp": 46,
 "vpBySource": {"terraformRating": 33, "milestones": 0, "awards": 0, "greenery": 6, "city": 3, "victoryPoints": 4},
 "vpPlan": 29, "vpFill": 17, "cashByGen": {"2": {"before": 20, "after": 0}}, "trByGen": {"2": 20},
 "playGen": {"Mohole Area": 2, "sp:greenery": 7, "sp:greenery#2": 8}, "unplayed": [], "theses": []}
```

After the game: `node tools/plan-replay.cjs --score <league record> <forecasts.jsonl>` sets each record beside
the end state (VP total and by source, the last generation, the generation of each card play).

### Re-running the checks

```
cd slack-bot
npx vitest run tests/skillPlan.spec.ts                               # 47 tests, values worked by hand
node tools/plan-replay.cjs <lab>/games <lab>/league-copy [--gen 5]    # the table above
node tools/plan-replay.cjs <lab>/games <lab>/league-copy --step       # one generation ahead
```

Fifty-one deliberate bugs put into `plan.js` one at a time (pace, payment, discounts, requirements, track
bonuses, sets, milestone and award prices, deferral, the knapsack's cost and discounting, the parser) all fail
the spec.

## For SKILL.md (not edited here: another branch is changing it)

- Rolling schedule: "Write the schedule as a ```` ```plan ```` block and run `price-plan`; the cash forecast,
  the VP by source and the first play that cannot be made are computed, not estimated. Two candidate lines: two
  named blocks and `price-plan --compare A B`."
- Research phase: "At every purchase prompt run `buy-advice` before `pick`. A card on a `NOT` line is bought
  only with a written reason."
- The plan pricer is low by about 5 VP six generations out and is wrong by 10 VP or more per generation of
  error in the game's length: read the `if the game ends a generation sooner` line.
