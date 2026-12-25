# Card valuation (`scripts/value.js`)

A number in megacredits next to every card: what it is worth to a given player now, against what it costs.
Pure CommonJS, no dependencies, no printing, no state. Not wired into `tm.js` yet.

## Calling it

```js
const V = require('./value.js');
const ctx = V.contextFromView(view);                 // us; V.contextFor(view, 'black') for anyone else
V.valueCard('Advanced Alloys', ctx)                  // {value, cost, net, parts: [{what, value}], confidence, note, costParts, reasons}
V.valueLine('Advanced Alloys', ctx)                  // 'worth ~22 now (metal 20, tags 2) vs cost 9+3: +10 | conf med'
V.valueAction('Underground Detonations', ctx)        // one use now: {value, cost, net, usable, worth, ...}
V.draftLines(view, packNames, receiverColor)         // [{name, line, us, them, playable, gaps, reasons}]
V.handLines(view, {heldSince: {Trees: 1}})           // [{name, line, value, playable, gaps, verdict}]
V.neutralContext({generation: 2})                    // a typical player, for rankings and tests
```

- `cost` is the play cost after the player's discounts plus the 3 M€ to keep the card, unless it is in
  `ctx.hand` or `{buy: false}` is passed. `net = value - cost`.
- `confidence`: `high` (declarative card, nothing estimated), `med` (something estimated, a requirement to
  wait for, or a hand-rated card), `low` (effects the data and ratings do not cover; four project cards remain, all of which place Turmoil delegates).
- `valueAction(...).worth` is the flag for a pass guard: usable now and netting at least 1 M€.
- `handLines` takes the server's word when the pending menu has "Play project card": a card listed there is
  playable and is valued as playable now, one left out is not (`verdict: 'server'`). Hand costs are the view's
  `calculatedCost`. Without that menu the line ends "(estimate)". Draft cards are always the module's own reading.
- Tag requirements count wild tags as the engine does: all of them toward a single requirement, one per
  missing tag when a card has several.
- A draft line reads `Stratopolis: us +6 (worth ~31 vs 22+3), needs 2 science, have 1 | black +28: hosts their
  floaters (Dirigibles) !!`. `!!` means the receiver nets at least 4 more than we do. The receiver's part is printed only when the card
  matters to them; `them` is in the entry either way.

## The model

Everything is priced in megacredits held now, with `g` = production phases still to come (0 in the last
generation). `g` comes from `clock.js` `tableForecast(view.game).left - 1`, which needs
`view.game.stepsAtGenerationStart` from the driver (the server reports no history during a game); without it
the steps left now are used and `ctx.gensLeftSource` is `table-now`.

- **Money has a time value.** 1 M€ held with `j` phases left is worth `m(j) = 1.15^max(0, j-2)` M€ of the final
  generation: it can be reinvested at 15% a generation until two generations from the end.
- **A VP is worth 12 M€ at the end**, so `12 / m(g)` now: 5.2 with 8 phases left, 7.9 with 5, 12 with 2.
- **One step of M€ production** pays 1 M€ in each remaining phase: `sum m(i) / m(g)`. **TR** is a VP plus that.
- Everything else by what it converts to: 8 heat to a temperature step, 8 plants to a greenery (VP, TR while
  oxygen is open, placement bonus), steel and titanium at 0.8 and 0.9 of face value, a drawn card 3.5.
  Conversions made later are weighted by the chance the track is still open then.
- **Actions**: one use a generation, the current one included, each weighted by how often such an action really
  gets used (measured: by what the action is for and whether a use costs a resource; table below). A two-step
  action (add resources, spend resources) is priced by its cycle; a card that turns its resources into something
  is also credited a little for the resources other cards and colonies send it. Uses that give up production or
  raise a global are capped by the production the player has and by a 35% share of the steps left.
- **Discounts** are priced by the cards the holder still has to play: the measured number a player plays in a
  generation rises from 2.3 with six phases left to 5.2 in the last one.
- **Requirements**: an unmet one delays the card (global tracks at the pace they must close; 1.2 generations
  per missing tag); the card is valued at that later time, discounted, times 0.9 per generation waited. A
  closed window is worth 0.
- **Tags**: a small baseline per tag, plus what the context shows: tableau cards that trigger on the tag,
  cards scoring per tag, held cards whose requirement the tag brings closer.
- **Milestones and awards** (only with a context built from a view): a card that completes an open
  milestone is credited (5 VP - 8 M€) x 0.6; one that passes an award leader 3 VP x 0.7 if funded. Only for the
  40 milestones and 33 awards whose score is a plain count of something the card adds (`MA_RULES`, each read
  from its class): sets, distinct kinds, maxima and board positions are never credited.

Unit values for a typical player (M€ now):

| unit | 8 left | 5 left | 2 left | 0 left |
|---|---|---|---|---|
| VP | 5.2 | 7.9 | 12 | 12 |
| TR | 9.8 | 11.5 | 14 | 12 |
| +1 M€ / steel / titanium production | 4.6 / 7.4 / 12.6 | 3.6 / 5.8 / 9.7 | 2 / 3.2 / 5.4 | 0 |
| +1 plant / energy / heat production | 12.0 / 7.2 / 5.4 | 10.5 / 5.6 / 4.6 | 5.8 / 2.3 / 2.5 | 0 |
| 1 plant / energy / heat | 1.9 / 1.6 / 1.0 | 2.4 / 1.7 / 1.2 | 3.2 / 2.0 / 1.5 | 1.6 / 0.6 / 0 |
| ocean / greenery / city tile | 14.3 / 17.1 / 15.7 | 16 / 21.5 / 22.1 | 18.5 / 28.1 / 32 | 4.5 / 14.1 / 23 |

## Weights

All in `WEIGHTS` at the top of `value.js`, each with a comment saying where its value comes from; nothing else
is tunable. Since 2026-12-24 a weight is either **measured** (its comment cites the figure and n) or a **guess**
(a reasoned default nothing in the record can check).

`node claude-lab/ledger/weights-drift.mjs` (after `build-ledger.mjs`) prints every measurable weight beside the
current measurement, its n, and the value the evidence supports; a line marked DRIFT is a default more than two
standard errors and 10% away from what the games say. It also lists the hand ratings with three or more plays
against what those plays returned. Run it when games have accumulated; nothing needs rereading.

How a measurement moves a weight: `new = old + w x (measured - old)`, `w = n / (n + k)`,
`k = (sd of one observation / 30% of the old value)^2`. A steady figure seen often replaces the guess; a noisy
one seen a few times barely moves it. `n` counts cards, players or games, never generation-slots.

### Measured (14 games, 2,070 card rows; ledger of 2026-12-24)

| weight | was | now | measured | n |
|---|---|---|---|---|
| `oceanBonus` | 2.5 | 4.5 | 4.68 M€ logged with the tile | 48 cards placing one ocean |
| `cityBonus` | 2 | 3.2 | 3.60 | 60 cards placing one city |
| `greeneryBonus` | 1.5 | 2.1 | 3.26 (sd 2.3, so it moves little) | 13 |
| `specialTileBonus` | 2 | 4.1 | 4.56 | 56 |
| `cityVpEarly`, `cityVpGens` | 2.2 over 4 phases | 2.4 over 2 | 2.42 VP with 4+ phases left; 2.56 / 2.50 / 3.00 with 1 / 2 / 3 | 33; 9 / 8 / 4 cities |
| `cityVpLate` | 1.2 | 1.65 | 1.80 VP for a city placed in the last generation | 10 |
| `cardsPlayedByPhasesLeft` (was `cardsPlayedPerGen` 3) | 3 flat | 5.2, 4.2, 3.75, 3.3, 2.65, 2.4, 2.35 | 5.58, 4.32, 3.80, 3.34, 2.63, 2.37, 2.34 cards with 0, 1, ... 6+ phases left | 14 games each |
| `discountHolderBoost` | none | 1.25 | 1.28: a discount holder plays that many times the cards others play at the same point | 47 holders |
| `actionUseLater` (was `actionUseProb` 0.85) | 0.85 | free / paid: VP resource 0.96 / 0.90, track 0.75 / 0.57, other 0.92 / 0.75 | 0.96 / 0.90, 0.74 / 0.56, 0.92 / 0.75 of later generations used | 61 / 18, 20 / 30, 118 / 51 cards |
| `actionUseFirstGen` | 1 | free 0.95, paid 0.76 | 0.95, 0.75 used in the generation played | 242, 114 cards |
| `converterInflowPerGen` | none | floater 0.25, microbe 0.2 | 0.53 and 0.45 a generation reach a converter from other cards and colonies; half is credited | 51, 18 cards |
| `tempClosesEarly` | 0.2 | 0.1 | 0.08 of a game left when temperature closes (oceans close first here) | 14 games; also `priors/PRIORS.md` |
| `venusStepsPerGen` | 1.2 | 1.4 | 1.44 | 14 games |
| `tradesPerGen` | 0.8 | 0.52 | 0.51 per player-generation (an upper bound per fleet) | 14 games |
| `coloniesPerGenPerPlayer`, `citiesPerGenPerPlayer` | 0.25, 0.30 | 0.14, 0.27 | 0.13, 0.27 | 14 games |
| `actionUseProb` (hand-written actions, feeders) | 0.85 | 0.85 | 0.85 per card (0.88 without the Claude seat, 0.54 for it alone) | 339 cards |
| `tagAffinity` | 1.5 | 1.5 | 1.12 to 2.12 by tag, mean 1.56: an upper bound, so not moved | 10 tags (`priors/`) |
| `lastGenPrior` | 8.5 | 8.5 | 8.71 (median 8.5), within one s.e. | 14 games |

"Paid" means some option of the action spends a standard resource. The split matters more than the kind: the
actions skipped are the ones that cost M€, metal or energy each time, and track-raisers stop when the track closes.

Hand ratings re-rated because every effect of the card is in the log (`card-overrides.json`, each reason cites
the plays): Red Ships 23.0 rated against 10.0 realized (6 plays), Hospitals 32.9 / 23.1 (4), Public Plans
13.4 / 18.2 (9), Mining Rights 8.3 / 12.5 (4), Robotic Workforce 10.9 / 6.4 (8), Standard Technology 12.5 / 7.5
(5), Insulation 7.6 / 0.5 (3), Venus Orbital Survey 6.9 / 2.5 (5), Pets 19.5 / 27.9 (7), Venusian Animals
28.8 / 46.9 (6, moved half-way), Urbanized Area 20.3 / 26.7 (3). A rating may now give `v0`, the worth when played
in the last generation, for cards that pay per use.

What the calibration did to the ledger's own gaps (M€ a card, realized minus predicted): discounts +4.9 to
+0.1 (96 rows), city tiles +3.2 to +0.1 (115), ocean bonus +3.1 to +1.0 (70), greenery and special tiles +2.7 to
+0.9 (61), VP hosts with an action +1.7 to +0.9 (104). Still open: actions that raise a track and cost a
resource realize 27.1 against 18.5 predicted (35 rows; cause not isolated), and hosts fed only by triggers 31.8
against 26.6 (28 rows of 7 cards, two of them re-rated).

Checked in bot play (2026-12-24): `advised` bots following the calibrated model against the same bots on the
model before it, two of each at a table of four, 300 deals each played twice with the seats swapped
(`bot/arena.mjs --rotations 2`): 69.7 VP against 68.1, a difference of +1.66 ± 0.25 a seat (one difference per
deal), first place 27% against 23%. The bots were tuned to the old weights, so this is a floor on the gain for
them and says nothing about the seat.

### Still guesses

| weight | value | from |
|---|---|---|
| `reinvestRate`, `flatGens` | 0.15, 2 | printed cards sell 1 M€ production for about 4.5 M€ with the card bought; at 0.15 such a card breaks even in generation 2 |
| `vpEnd` | 12 | the standard projects: greenery 23 for VP + TR, asteroid 14 for a TR. The ledger prices both columns with it, so it cannot test it; `priors/` measures 6.7 M€ a VP as an average over a last generation, which is not the marginal price |
| `card`, `steelUse`, `titaniumUse`, `plantUse`, `heatUse` | 3.5, 0.8, 0.9, 0.9, 0.85 | prices; the ledger uses them on both sides |
| `delayProbPerGen`, `gensPerMissingTag`, `missingTagProb` | 0.9, 1.2, 0.9 | the hand is not recorded, so how long a card waited is unknown |
| `typicalMetalProd`, `metalBonusPerGen` | steel 2, titanium 1.5; 0.5 each | prices Advanced Alloys for a player with no production yet (3 plays in the ledger: 20.2 realized, 15.3 predicted) |
| `actionTrackShare` | 0.35 | only Aquifer Pumping (2 plays) speaks to it |
| `milestoneClaimProb`, `awardFundedProb`, `awardUnfundedProb` | 0.6, 0.7, 0.15 | the audits; `priors/` has the funder first or tied in 68% of 38 awards, a different event |
| `tag` baselines, `unlockTag`, `resourceVp`, `colonyBase`, `colonyPerGen`, `tradeNet` | | no realized counterpart in the log |
| hand ratings without a complete log | 176 of 187 | a lower bound only: `weights-drift.mjs` lists the 46 with three or more plays. None is under its bound by two s.e. except Sponsored Academies, Established Methods and Kaguya Tech, where what the log misses is a cost |

## Data

- `references/card-effects.json`: 962 cards, extracted from the engine. Schema: `briefs/card-effects.SCHEMA.md`.
  524 are in the friends' modules: 330 fully declarative, 7 declarative with a hand-written legality check,
  187 with hand-written effects (`customLevel: "effect"`).
- `references/card-overrides.json`: one entry for each of those 187. `{v8, v5, v2, reason}` is the gross value
  (tags and cost excluded, requirement met) for a typical player with 8, 5 and 2 phases left. 127 entries also
  carry `effect: {onPlay, action, ...}`, the card rewritten in the effects schema; the formula then runs on that
  instead, so the context counts, with `extra8/5/2` for what the effect cannot say. `act8/5/2` is the net of
  one use of a hand-written action; `resourceWorth` the M€ of one resource on the card.
- `references/ma-effects.json`: each milestone's threshold and each award's description, with the tags it
  counts where its class counts tags (found by reading `Tag.X` in the source: a heuristic).

After an upstream merge (rebuild `~/tm-claude-spike/lab/server` first):

```
cd ~/tm-claude-spike/lab/server
npx tsx ../branch/slack-bot/claude-lab/tools/extract-card-effects.ts      # writes card-effects.json and ma-effects.json
cd ../branch/slack-bot
node claude-lab/tools/check-overrides.cjs claude-skill/terraforming-mars/references/card-overrides.json
npx vitest run tests/skillValue.spec.ts     # fails if a custom card of the friends' modules has no rating
node claude-lab/tools/rank-cards.cjs 40     # the acceptance listing: top and bottom 40, early and late
```

The extractor reads the engine in the directory it is run from. New custom cards need an entry in
`card-overrides.json`; the spec names them. `check-overrides.cjs` lists entries whose `effect` and hand numbers
disagree by more than 5 M€ or 30%.

## Not modelled

- Opponents' hands, and anything about what the table will do except the pace of the global tracks.
- Board position: a city is 2.4 VP early and 1.65 in the last generation wherever it goes; ocean and greenery bonuses are averages.
  `place.js` knows the board.
- Colonies beyond flat figures (a colony 5 M€ plus 1.2 a generation, a trade nets 4).
- Cash: `net` does not ask whether the card can be paid for (`handLines` and `draftLines` say so in words).
- Combinations inside the hand, except tag requirements. Two cards that only work together are each valued alone.
- Turmoil, Moon, Underworld, Pathfinders effects: value 0 and `low` confidence.
- Triggers are hand-listed (`TRIGGERS`, 22 tableau cards). A custom card not in it gives no tag synergy.
- Awards and milestones that are not a plain count (sets, distinct kinds, maxima, positions): never credited.
- A rating in `card-overrides.json` without an `effect` is for a typical player and ignores the context
  (Robotic Workforce is worth the same whatever buildings are in play).

## Known disagreement with common opinion

Cheap VP accumulators rank high early (Refugee Camps and Security Fleet are in the top ten at generation 2).
The arithmetic is not a double count: Security Fleet from generation 2 of an 8.5-generation game is about 6.4
fighters for 15 M€ and 6.4 titanium, 5.3 M€ a VP, against 12 at the end; by the same accounting it nets about
as many VP as Earth Catapult. It follows from `vpEnd`: at 8 they fall to +3 and +1 while Earth Catapult stays at +12. The audits point the
same way (two accumulators passed to the winner in Orbital Magnet Field were worth 9 VP to them).
AI Central is not near the top for a player with one science tag: it waits about two generations of a short game.
With three science tags it is +8.
