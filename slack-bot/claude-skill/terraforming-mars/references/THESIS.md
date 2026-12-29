# Counts, payers and theses (`scripts/thesis.js`)

Most plans in this game are a bet that some count will be large, held by cards that pay per count. The seat
proposes the plan; this module does the counting: how many it will end with, what each paying card is then
worth and when to play it, what one more unit adds, what the line costs. Written 2026-12-24.

Run, read or only assumed is said where it matters. Nothing here has been used in a league game yet.

## What exists

| file | what it is |
|---|---|
| `references/payers.json` | 206 payers: every card, corporation, prelude, milestone and award of the league's expansions whose worth scales with a count. Generated; do not edit |
| `references/payer-exceptions.json` | the hand-reviewed part: 39 triggers written in a card's class, and 18 cards looked at and left out, each with the reason |
| `references/table-priors.json` | a copy of the lab's `claude-lab/priors/priors.json` (as of 2026-12-21, 14 games). Replace it when the lab rebuilds it |
| `scripts/thesis.js` | `countForecast`, `thesisFor`, `thesisLines`, `thesisReport`, `forecastRecord`; pure, no files written |
| `slack-bot/tools/build-payers.cjs` | writes `payers.json`; `--check` fails when it is stale (a test runs it) |
| `slack-bot/tools/score-forecasts.mjs` | a finished game's league record + `forecasts.jsonl` -> forecast against outcome |
| `slack-bot/tools/thesis-check.mjs` | reruns the module on the seat's recorded positions (needs the lab checkout) |
| `slack-bot/tests/skillThesis.spec.ts` | 29 tests, the arithmetic worked by hand in the comments |

`tm.js` has five added lines: a helper `T.thesis(context)` that calls `thesisReport` and appends the forecasts it
printed to `<cache>/forecasts.jsonl`, and three calls to it (the opening prompt, a draft or purchase prompt,
`brief`). A failure prints nothing.

## Payers per count

`node tools/build-payers.cjs` prints this. A payer is `{name, kind, count, scope (own | all | others), timing,
pays: {unit, amount, per}, own}`: `timing` is `once` (counted when the payer is played: Terraforming Ganymede),
`continuous` (each unit added once it is in play, or each use of its action: Saturn Systems), `end` (Io Mining
Industries), `threshold` (a milestone); `own` is the units of its own count the payer brings.

| count | payers | | count | payers |
|---|---|---|---|---|
| tag:earth | 15 | | tag:plant (and its three combinations) | 5 + 2 + 1 + 5 |
| tag:space | 12 | | tag:power | 5 |
| tag:science | 10 | | tag:microbe | 2 |
| tag:jovian | 10 | | events / space events | 6 / 3 |
| tag:building | 7 | | cities | 15 |
| tag:venus | 7 | | colonies | 12 |
| resources on the payer itself | 33 | | greeneries | 3 |
| other card resources | 8 | | a production level | 16 |
| cards of a class (20 M€ or more, with a requirement, ...) | 21 | | distinct tags | 2 |
| two tags counted together (earth+jovian, earth+venus, space+science, venus+plant), city tags | 1 each | | cities and colonies together | 1 |

The ten for Jovian tags: Terraforming Ganymede (+1 TR per tag, once), Io Mining Industries, Ganymede Colony and
Water Import From Europa (1 VP per tag at the end), Galilean Waystation (+1 M€ production per Jovian tag in play,
once), Hydrogen to Venus (a floater per tag, once), Saturn Systems (+1 M€ production per Jovian tag anyone plays),
Space Lanes (2 M€ off), the Rim Settler milestone (3 tags) and the Voyager award.

Left out on purpose, with the reason in `payer-exceptions.json`: cards paying per ocean or temperature step (a
global track), Pharmacy Union (1 TR per science tag only while it holds a disease, then 3 TR once: not linear),
Mining Guild (a matter of the board), and milestones and awards that count tiles by position, stock, TR or
Turmoil. Cards that score their own resources (Birds and 32 others) are in the table but get no thesis line:
`value.js` already prices them.

## Calling it

```js
const T = require('./thesis.js');
T.countForecast(view, 'tag:jovian', {passed})   // {now, held, pursue: {mean, dist, atLeast[0..10], byGeneration}, baseline: {...},
                                                //  supply, budget, binds: 'supply' | 'budget', assumptions}
T.thesisFor(view, {passed})                     // {theses: [{count, payers, forecast, marginal, line, net, failing}], rivals: [...]}
T.thesisLines(view, {kind: 'draft', pack, receiver, passed})   // at most six lines
T.thesisReport(view, context)                   // {lines, records}: the records are what forecasts.jsonl gets
```

`passed` is the text of the driver's `passed.md`. Options that override a parameter: `depletion`, `notTrying`,
`budgetShare`, `reaction`, `gensLeft`, `packs`, `priors` (`null`: use the defaults).

## The model

**Supply.** A seat is shown, each generation after the first, packs of 4, 3 and 2 cards and then one card it does
not choose (`src/server/Draft.ts`: four dealt, one kept, the rest passed; read in the source). In generation 1 ten
are dealt and there is no draft. With three players the last card comes back from the seat's own pack and with two
the last two do, so they are not new cards. The pool is the deck for this game's expansions (396 cards for the
league's; `GameCards.ts` rules: the module, its compatibility, promo's three removals, the banned list) less every
card the seat has seen: all tableaus, its hand, the cards dealt or drafted, the pack in front of it, and what
`passed.md` says it passed. The view shows no discards. The cards a seat sees are a draw without replacement from
that pool, so the number of count cards in a pack of s is hypergeometric. In a pack that has passed through other
hands each count card survives with the depletion factor; from every pack the seat takes one count card when there
is one. The distribution of cards taken is computed exactly over (count cards still unseen, cards taken), pack by
pack, because the pool shrinks as it goes. A card taken adds its units (a second unit with the share of two-unit
cards in the pool). Generations left come from `clock.js` `tableForecast`; a fraction of a generation mixes the two
nearest whole numbers of drafts.

**Depletion.** `table-priors.json` `depletion.laterPicksTagShare.<tag>.shrunkRatio`: the share of the deck rate at
which the tag reaches picks 2 to 4, one figure for the three positions (0.75 for Jovian: 11 cards seen where 17.8
were expected, shrunk toward 1). The file has no per-position figure with enough cards behind it. Without the file,
or for a count it does not measure (cities, colonies, classes of card), 0.8 is assumed and the line says "assumed".

**Budget.** Cash now plus income for each production phase left (TR + M€ production, growing as a typical player's
does in `value.js` `neutralContext`), plus steel and titanium at the player's rates toward the building and space
share of the cards' cost. Half of that is taken as free for the line; the rest is the allowance for everything
else. A count card costs the mean printed cost of such cards in the pool plus 3 to keep it (22.9 M€ for Jovian).
The cap applies generation by generation, so an early forecast is cash-limited before it is supply-limited. `binds`
says which limit is lower at the end. A thesis's own payers are not charged to the line: their cost is in their own
net.

**Not trying.** The cards the player plays anyway (3.25 a generation, measured) are a random draw from the pool,
thinned to the measured ratio of what players with no payer end with against chance (1.4 / 1.83 = 0.77 for Jovian,
shrunk; 0.7 assumed where not measured). Held count cards count only if their own net is not negative.

**Pricing.** Unit prices are `value.js` `unitValues` at the moment in question; nothing is priced here that
`value.js` prices. A one-shot payer (Terraforming Ganymede) is valued at each generation it could be played in, on
the expected count by then, less its cost, in M€ of now (later M€ are worth less by `value.js`'s time value), and
the best generation is kept; it is not played before the cash for it exists, nor outside a requirement's window.
An end-of-game payer keeps `value.js`'s reading with its per-count VP replaced by the forecast. A continuous payer
gains the units the line adds, each priced when it arrives. A milestone is a race: the chance the threshold is
reached in each generation times the chance a slot is still free then (from the generations in which this table's
third milestone was claimed: 3.7 on average, never after 6), times 5 VP less 8 M€, times `milestoneClaimProb`.
"Each card adds ~+N beyond its own net" is what one more unit pays across the payers, less what `value.js` already
puts in such a card's own net (it credits per-tag VP cards in play in full, held ones at half, and its listed
triggers): measured by valuing a plain card of the kind with and without the payers in the context, so it follows
`value.js` when its weights change. A discount already in play is not a payer: it is in every card's cost.

**Net.** Pursue: the payers at the pursued count less their cost, plus the extra cards the line plays at their own
net (valued without the payers, so nothing is counted twice). Without: each payer at the untried count, played only
if that nets above zero.

## What is assumed, and what is measured

| input | value | status |
|---|---|---|
| pack sizes, cards kept, deck composition | 4, 3, 2, 1; 396 cards | rule, read in `src/server/Draft.ts`, `GameCards.ts`, `PromoCardManifest.ts`; the deck size is confirmed by the priors builder against 14 end states |
| depletion at picks 2 to 4, by tag | 0.71 to 1.12 (Jovian 0.75) | measured, thin: 49 drafts of one seat; Jovian interval 0.35 to 1.09 before shrinking |
| depletion for counts that are not tags | 0.8 | assumed |
| depletion per pick position | one figure for all three | assumed equal: not enough cards to split |
| rivals taking the cards harder once the plan shows | 1.0 | assumed; measured 0.94 [0.76, 1.17], not distinguishable from 1 |
| count left to chance, by tag | 0.77 of a random draw for Jovian | measured (41 player-games with no payer) |
| the same for other counts | 0.7 | assumed |
| cards played per generation | 3.25 | measured (572 player-generations); flat over the game here, it is not (2.1 to 5.6) |
| share of cash and income free for the line | 50% | assumed. The largest unmeasured input when the budget binds |
| income growth | a typical player's | assumed (`neutralContext`) |
| every card shown is taken and played | 1.0 | assumed: it is what "pursued" means. On the two lines the seat did pursue the forecast ran +1.1 and -0.2 tags against the outcome |
| generations left | `clock.js` `tableForecast` | the table's measured pace (references/pace-prior.json); last generation off by 0.6 on average, left out of the fit |
| starting cash before a corporation is chosen | mean of the corporations on offer | assumed, said in the output |
| milestone slot still free in generation g | from 14 games | measured; the same whether none or two are already claimed (not conditioned) |
| no reshuffle of the discards | | assumed; the output says so when the draw pile is too short for the drafts left |

Every forecast carries `assumptions`, the list of the defaults it used, and the forecast log keeps it.

## Not modelled

- Cards drawn by effects, and cards bought with a second look (Mars Maths, Luna Project Office: five dealt).
- A count card nobody would play: "pursued" takes all of them. The extra cards are priced at the pool's mean own net.
- Other players' units for a payer that counts everyone's (Saturn Systems, Galilean Waystation, Pets): the thesis
  adds only the seat's own; `value.js`'s reading covers the rest as it did before.
- Cities, greeneries and colonies from standard projects, plants or first actions: only cards supply the count.
- Resources on a card, production levels, distinct tags, cards in hand: `countForecast` returns the count as it
  stands with `modelled: false`.
- Wild tags. The cost of money: a line that takes half the budget is compared at `value.js` nets, not against the
  best other use of that half.
- What a rival holds in hand: a rival's forecast is the same supply with nothing held.

## Text

One line per thesis, numbers first; at most six lines in all. At the opening and in `brief` the line carries the
payers' worth and the money; at a draft pick it is shorter and is printed only for a count the pack carries. A
thesis gets a line when pursuing it gains 3 M€ or more, or when it decides whether a payer costing 10 M€ or more is
played at all. A held payer that nets below zero at the pursued count gets the one-line alert first. A rival gets
a line when one more unit is worth 3 M€ or more to them (in `brief`), or, at a draft, when the pack carries the
count and either they receive the pack or the worth is not already in the model's own line for them.

## Terraforming Ganymede in the opening hand (run, with the installed priors)

A five-player table, generation 1, Terraforming Ganymede among the ten dealt, Ecoline and Helion on offer:

```
THESIS jovian: offered Terraforming Ganymede (+1 TR per tag). Tags now 0 (+1 held); if pursued expect 4.4 by the end (supply binds; 0.5 shown per generation, depletion 0.75), 1.2 if not; TG then worth ~77 played in generation 8 with 4.3 against 36: +19 now; each Jovian card adds ~+6 beyond its own net; needs ~77 M€ of tag cards, you will have ~346; pursue +23 against +6: +17. Without it: Terraforming Ganymede still nets +6.
```

Behind it: 386 cards unseen, 23 of them Jovian; (4 + 6 x 0.75) x 23/386 = 0.51 shown per generation; 7.06 drafts
left give 3.38 cards, 4.36 tags with its own; at least 3 with chance 0.89, at least 5 with 0.45, at least 7 with
0.09. Left to chance: 26 plays x 23/386 x 0.77 = 1.19. The budget (half of 346 M€) would buy 7.5 such cards, so the
supply binds. Played in generation 8 on 4.3 tags it is worth 76.8 M€ of that time against 33 + 3: +18.6 in M€ of
now. `value.js` nets the same card at -11.9 played at once in this opening; held to the last generation with the
2.2 tags chance gives, it nets +5.9. The whole of the gap between "the card is bad" and "the card is fine" is when it is played.

The same card in hand in generation 5 with two Jovian tags, 35 M€ and an income of 38 (22 steps left):

```
THESIS jovian: hold Terraforming Ganymede (+1 TR per tag). Tags now 2 (+1 held); if pursued expect 3.9 by the end (supply binds; 0.5 shown per generation, depletion 0.75), 2.4 if not; TG then worth ~72 played in generation 7 with 3.9 against 33: +39 now; each Jovian card adds ~+12 beyond its own net; needs ~21 M€ of tag cards, you will have ~123; pursue +39 against +32: +7. Without it: Terraforming Ganymede still nets +32.
```

The thesis is not dead: the card pays with three tags. What has shrunk is the case for buying more tags (+7).

## On the local server (run)

`claude-lab/bot/arena.mjs --games 1 --players 5 --policies open,advised,advised,advised,advised --open-seat Claude
--seed-base 7`, the open seat driven with this checkout's `tm.js`. The opening prompt (Splice, Poseidon and
Pharmacy Union on offer; Soil Bacteria among the preludes), under the milestone lines:

```
  THESIS plant+microbe: offered Soil Bacteria (+1 plant per tag). Tags now 0 (+5 held); if pursued expect 13.7 by the end (supply binds; 1.4 shown per generation, depletion 1.05), 7.6 if not; SB then worth ~38 against 0: +38; each plant/microbe card adds ~+2 beyond its own net; needs ~130 M€ of tag cards, you will have ~355; pursue +40 against +26: +14. Without it: Soil Bacteria still nets +26.
  THESIS microbe: offered Splice (+2 M€ per tag in play). Tags now 0 (+4 held); if pursued expect 8.3 by the end (supply binds; 0.6 shown per generation, depletion 0.98), 5.1 if not; Splice then worth ~76 against 0: +76; each microbe card adds ~+2 beyond its own net; needs ~59 M€ of tag cards, you will have ~351; pursue +77 against +70: +7. Without it: Splice still nets +70.
```

After taking Splice, Soil Bacteria and Ecology Experts and passing generation 1, the first draft pack of
generation 2 (Trees, Tundra Farming, Mohole Area, Open City; the pack goes to green):

```
  THESIS plant+microbe: in play Soil Bacteria (+1 plant per tag). Tags now 5 (+3 held); if pursued expect 11.2 by the end (budget binds: ~85 M€ free for it buys 7.4 cards, 7.5 on offer), 7.3 if not; each plant/microbe card adds ~+0 beyond its own net; pursue +4 against +0: +4.
  RIVAL black cities: Pets (+1 VP per 2 cities in play) in play; 1 city now, expect 2.6; each city card is worth ~+5 to them on top of the card
```

and `brief` at the same moment:

```
THESIS microbe: in play Splice (+2 M€ per tag in play). Tags now 3 (+2 held); if pursued expect 7.2 by the end (supply binds; 0.6 shown per generation, depletion 0.98), 4.6 if not; Splice pays +5 more for it; each microbe card adds ~+2 beyond its own net; needs ~38 M€ of tag cards, you will have ~170; pursue +6 against +0: +6.
THESIS plant+microbe: in play Soil Bacteria (+1 plant per tag). Tags now 5 (+3 held); if pursued expect 11.2 by the end (budget binds: ~85 M€ free for it buys 7.4 cards, 7.5 on offer), 7.3 if not; SB pays +10 more for it; each plant/microbe card adds ~+0 beyond its own net; needs ~67 M€ of tag cards, you will have ~170; pursue +4 against +0: +4.
RIVAL black cities: Pets (+1 VP per 2 cities in play) in play; 1 city now, expect 2.6; each city card is worth ~+5 to them on top of the card
RIVAL black plant+animal: Arklight (+1 VP per 2 tags) in play; 2 tags now, expect 5.8; each plant/animal card is worth ~+5 to them on top of the card (the model's line for them already counts +5 of it)
```

The pack held no microbe card, so the microbe thesis is not repeated at the pick. The plant cards in it trigger
Soil Bacteria, which `value.js` already says under each card: hence "+0 beyond its own net". `forecasts.jsonl` held six records after these
prompts, and printing a prompt again added none. A second deal (seed 11) gave an opening with Immigration
Shuttles and Saturn Surfing; its lines are of the same shape.

## On the six recorded games (run: `node tools/thesis-check.mjs`)

The positions are rebuilt from the league record, the ledger's reconstruction and the seat's transcripts, not
replayed: cash at a draft is taken as one income, a player's state is the one before the first card they played
that generation, and the hand is what the seat had bought and not yet played. One forecast per generation, at the
first pack.

The two lines the seat did pursue, both Jovian:

| game | payers | ended | forecast if pursued, by generation | if not, at the opening |
|---|---|---|---|---|
| Dense Plasma Source (the audit's Jovian plan: held from setup, 14 VP from Io Mining Industries and Ganymede Colony) | both in the opening ten, with three more Jovian cards | 7 tags; the others 0, 1, 3 | 8.6, 7.9, 8.6, 8.3, 8.0, 7.9, 7.7, 7.4 (generations 1 to 8): +1.1 on average | 5.0 |
| Volatile Matter Stream | Water Import From Europa in the opening ten | 5 tags; the others 0, 8, 3 | 5.2, 5.2, 5.1, 4.8, 4.6, 4.3, 4.8, 4.6 (generations 1 to 8): -0.2 on average | 2.1 |

In Dense Plasma Source the opening line read pursue +76 against +42 (Io Mining Industries +41, Ganymede Colony
+32 at the forecast count, each Jovian card +12 beyond its own net); the chance it gave to 7 or more tags was
0.96, to 9 or more 0.56. Late forecasts run high when a held card is never played (Volatile Matter Stream,
generations 10 to 12: 5.7 to 6.3 forecast, 5 at the end, a Jovian card still in hand).

All single-tag counts for which the seat had a payer in reach (62 forecasts in six games; most of these lines the
seat did not pursue, and the forecasts of one line are not independent):

| when | if pursued, minus outcome | if not, minus outcome |
|---|---|---|
| opening (11) | +3.9 (absolute 4.0) | +0.2 (absolute 1.8) |
| generations 2 to 4 (15) | +2.1 (2.3) | -1.1 (1.4) |
| generation 5 on (36) | +1.1 (1.5) | -0.6 (1.1) |

So the two forecasts bracket what happens: "if not" is close to unbiased for lines the seat let lie, and "if
pursued" is an upper envelope that the seat reached to within about a tag when it tried. Rivals with a payer in
play (79 forecasts, 18 player-counts): if pursued -0.1 (absolute 1.7), if not -1.6 (1.8); at first sighting -0.3
(2.0). For a rival who holds a payer the pursued figure is the better guess, and it is what the RIVAL lines print.
Six games cannot say more: the per-count samples are one to nine.

## The forecast log

Every forecast printed goes to `<cache>/forecasts.jsonl` once (the key is game, player, count, generation, kind
of prompt, packs still to come this generation, count now, units held): the forecast if pursued with its
distribution, if not, the limits (which binds, supply and budget in units, the pool, the depletion used and
whether it was measured), the generations left, and the assumptions. After the game:

```
node slack-bot/tools/score-forecasts.mjs <league record .json or .json.gz> <cache>/forecasts.jsonl
```

prints each forecast beside the count at the end, and the mean error per count for the seat's own counts and for
rivals. It was run on Dense Plasma Source with the records `thesis-check.mjs --forecasts` writes (23 forecasts).
Whether a line was pursued is not in either file: the audit has to say. The corrections it should feed are the
defaults in the table above, first the 1.0 for "every card shown is taken and played" and the 50% budget share.

## After a change

- `card-effects.json`, `card-overrides.json` or `payer-exceptions.json` changed: `node slack-bot/tools/build-payers.cjs`
  (it stops if a card with a trigger on tags or tiles is in neither list of `payer-exceptions.json`).
- The lab rebuilt its priors: copy `claude-lab/priors/priors.json` over `references/table-priors.json`.
- `value.js` weights changed: nothing to do here; the tests that pin M€ figures run only under the default weights
  (`vpEnd` 12, `reinvestRate` 0.15, `flatGens` 2) and the others are written in unit prices.
