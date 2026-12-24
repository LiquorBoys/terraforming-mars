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
- **Actions**: one use a generation, the current one included, each later use at 0.85. A two-step action
  (add resources, spend resources) is priced by its cycle. Uses that give up production or raise a global are
  capped by the production the player has and by a 35% share of the steps left.
- **Requirements**: an unmet one delays the card (global tracks at the pace they must close; 1.2 generations
  per missing tag); the card is valued at that later time, discounted, times 0.9 per generation waited. A
  closed window is worth 0.
- **Tags**: a small baseline per tag, plus what the context shows: tableau cards that trigger on the tag,
  cards scoring per tag, held cards whose requirement the tag brings closer.
- **Milestones and awards** (only with a context built from a view): a card that completes an open
  milestone is credited (5 VP - 8 M€) x 0.6; one that passes an award leader 3 VP x 0.7 if funded.

Unit values for a typical player (M€ now):

| unit | 8 left | 5 left | 2 left | 0 left |
|---|---|---|---|---|
| VP | 5.2 | 7.9 | 12 | 12 |
| TR | 9.8 | 11.5 | 14 | 12 |
| +1 M€ / steel / titanium production | 4.6 / 7.4 / 12.6 | 3.6 / 5.8 / 9.7 | 2 / 3.2 / 5.4 | 0 |
| +1 plant / energy / heat production | 11.6 / 6.7 / 4.9 | 10.2 / 5.1 / 4.1 | 5.7 / 1.9 / 2.1 | 0 |
| 1 plant / energy / heat | 1.9 / 1.6 / 1.0 | 2.3 / 1.7 / 1.2 | 3.1 / 2.0 / 1.5 | 1.5 / 0.6 / 0 |
| ocean / greenery / city tile | 12.3 / 16.5 / 13.4 | 14 / 20.9 / 19.4 | 16.5 / 27.5 / 22.4 | 2.5 / 13.5 / 16.4 |

## Weights

All in `WEIGHTS` at the top of `value.js`, each with a comment saying where its default comes from; nothing
else is tunable. The ones that move the ranking most:

| weight | default | from |
|---|---|---|
| `reinvestRate`, `flatGens` | 0.15, 2 | printed cards sell 1 M€ production for about 4.5 M€ with the card bought; at 0.15 such a card breaks even in generation 2 |
| `vpEnd` | 12 | the standard projects: greenery 23 for VP + TR, asteroid 14 for a TR. This table closes 9 or more steps in its last generation, so that is the price actually paid |
| `card` | 3.5 | 3 M€ to keep a researched card |
| `cardsPlayedPerGen` | 3 | 25 to 30 project cards over a game; prices every discount |
| `actionUseProb` | 0.85 | the seat left an action or its resource unused seven times in six audited games |
| `delayProbPerGen` | 0.9 | games here end a generation earlier than a capacity forecast says, one time in three |
| `typicalMetalProd` | steel 2, titanium 1.5 | prices Advanced Alloys for a player with no production yet |
| `milestoneClaimProb`, `awardFundedProb` | 0.6, 0.7 | the audits: milestones lost by one step or left unclaimed with the cash in hand |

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
- Board position: a city is 2.2 VP early and 1.2 late wherever it goes; ocean and greenery bonuses are averages.
  `place.js` knows the board.
- Colonies beyond flat figures (a colony 5 M€ plus 1.2 a generation, a trade nets 4).
- Cash: `net` does not ask whether the card can be paid for (`handLines` and `draftLines` say so in words).
- Combinations inside the hand, except tag requirements. Two cards that only work together are each valued alone.
- Turmoil, Moon, Underworld, Pathfinders effects: value 0 and `low` confidence.
- Triggers are hand-listed (`TRIGGERS`, 22 tableau cards). A custom card not in it gives no tag synergy.
- Awards and milestones that do not count tags, events, cards, cities, metal or M€ production, or card resources.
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
