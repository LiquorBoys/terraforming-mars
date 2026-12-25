# The plays of a generation (`scripts/turn.js`)

`turn.js` is on branch `turn-solver` (checkout `~/tm-claude-spike/lab/wt-turn`), not on `main` and not wired
into `tm.js`. The bot that plays by it and the tools that measured it are here, in `bot/`.

## What it answers

Of everything that can be played this generation, which set, in which order, is worth most, counting what the
cards kept back will be worth next generation and whether next generation's money can pay for them?

- In the last generation (by `endgame.js`'s `stage`) the question is VP and `endgame.js` answers it; `turn`
  hands over and `turnplan` prints the `endgame` text.
- Before that every play has a net at `value.js`'s prices for this seat now: `valueCard` for a card the server
  lists as playable (and for one whose only missing requirement is a tag that an earlier play of the same turn
  brings), `valueAction` for a card action, unit prices for standard projects and conversions, the colony
  tables for the best trade, 5 VP less 8 M€ for a claimable milestone, `endgame.js`'s verdicts for awards.
- A card not played now is not lost. Next generation it nets what `value.js` says with one production phase
  fewer, in today's money (its cost counts 1/1.15 while money still compounds), times 0.9 that it gets played
  as planned, times the chance its requirement window is still open, less a margin of 2 M€ (`holdMargin`).
  What exists only now has no "later": an action, a trade, a milestone a rival can claim, the last steps of a
  track, an award slot more rivals want than are left.
- Money kept is worth its face, which is what "M€ now" means in `value.js`, and more only through what it lets
  next generation's hand do: the plan is a knapsack over two generations (this one's cash and metals; next
  one's with income added), searched exhaustively: every subset of up to 13 cash-bound plays, and for each the
  best subset of up to 8 held cards next generation. Past those sizes the least urgent plays are held unsearched
  and the result says so (`cut`).
- Order: what a rival can take away first (the milestone a rival can claim, a conversion or project on a track
  with no more steps left than the rivals' heat or plants already pay for, a contested award slot, a card whose
  window is closing), then a card that completes a milestone (with the instruction to claim at the next action),
  conversions, then cards that bring tags or stock before the cards that count them.

`turn(view, db, effects, opts)` returns `{plays, worth, later, held, cash, cashFor, cut, last, ledger, greedy,
gain}`; `turnText` the twelve lines; `worthPlayingNow(view, db)` the pass guard's list: plays of the plan that
are cards or actions the server lists, valued with more than low confidence, netting at least `guardMargin`
(5 M€). `ledger` has one row per priced decision (played now, planned for next generation, held) for scoring
after the game. The price model can be replaced (`opts.model`), which is how the tests do their sums by hand.

## Measured with bots

`bot/policy-turn.mjs` is the advised bot with the choice of plays handed to `turn` (the last generation stays
with `endgame.js`, as in the advised bot; the bot's tempo bonus per terraforming step is passed to `turn` so
both sides want the game to end equally fast). `bot/turn-match.mjs` plays each deal twice at a four-player
table, turn/advised/turn/advised and swapped; `bot/turn-report.mjs` prints the table. Both sides read the same
`value.js`. Run on 2026-12-24 with `TM_SKILL_SCRIPTS` pointing at the `turn-solver` checkout.

| Run | Deals | Turn minus advised, VP per seat | TR | Cards | Cities | Greeneries | Milestones | Awards |
|---|---|---|---|---|---|---|---|---|
| The same code after merging `main` with the recalibrated `value.js` (`e97ba19b2`), seeds 8600 to 8899 | 300 | **+0.73 ± 0.24** | +0.99 ± 0.12 | +0.54 ± 0.16 | +0.32 ± 0.09 | -0.12 ± 0.06 | -0.04 ± 0.12 | -0.96 ± 0.13 |
| The code as committed (`dcc0b4940`), seeds 8300 to 8599 | 300 | **+0.89 ± 0.28** | +0.70 ± 0.13 | +1.02 ± 0.19 | +0.23 ± 0.12 | -0.12 ± 0.06 | +0.08 ± 0.13 | -1.02 ± 0.14 |
| One commit earlier (no race mark on track cards, no slot pricing for awards), seeds 8000 to 8299 | 300 | +0.91 ± 0.26 | +1.06 ± 0.13 | +0.81 ± 0.17 | +0.31 ± 0.11 | -0.13 ± 0.06 | -0.16 ± 0.13 | -0.99 ± 0.14 |
| As committed, awards left to the advised bot's own rule, seeds 9000 to 9149 | 150 | +0.35 ± 0.38 | +0.32 ± 0.18 | +0.48 ± 0.24 | +0.07 ± 0.16 | -0.57 ± 0.10 | -0.36 ± 0.17 | +0.40 ± 0.18 |

± is one standard error over deals. In the second row the turn seats won 58% ± 3 of deals on points and played
1.1 more cards a game; games ran 9.4 generations (8.4 with the recalibrated prices). `turn` took 1.64 ms a call
(46,580 calls; 17 ms for the slowest of 40 saved positions); a game took 6.3 s. The three runs of 300 are on
different deals and agree: together +0.84 ± 0.15. The figures quoted below are the second row's.

What that says:
- **It beats taking the highest net first by about 0.8 VP a game against these bots**, three standard errors
  out on each of three separate sets of 300 deals. Small, and of the size the model itself predicts: by its own prices
  the plan is worth 2.8 M€ a generation more than highest-net-first, about 26 M€ or 2 VP a game, and outside
  awards the turn seats gained 1.9.
- **Where the two differ.** At the first menu of a generation the plan's set differed from highest-net-first
  in 59% of 8,413 seat-generations. Of the plays it kept back that greedy would have made, 70% were because the
  cash went to other plays (usually several cheaper ones in place of the one with the highest net), 15% because
  their cash does more next generation, and almost none because the card itself is worth more later (the 2 M€
  margin stops that). Before the margin one card was held five generations running for half a megacredit a
  generation; the 60 deals played that way came out at -0.06 ± 0.74, which is too few to say the margin is
  what made the difference.
- **Awards cost it a point.** `turn` funds an award only on `endgame.js`'s verdict `fund` (a lead that holds
  for the generations left); the advised bot funds on any lead in the last three generations and takes the
  slots. Pricing the slot by how many rivals want one did not change that (-1.02 against -0.99). Funding by the
  advised bot's rule instead won the award points back (+0.40) and lost more elsewhere (greeneries -0.57,
  milestones -0.36): +0.35 ± 0.38 in all, not distinguishable from +0.89 ± 0.28. So the verdicts are not
  shown to be wrong; against bots that never contest a lead, waiting simply buys other things.
- Both sides are the same model, so this measures the search, not the prices. A wrong price is wrong for both.

## What is not modelled

- More than one generation ahead. A card is compared with itself one generation later, every generation again.
- Cards not yet drawn. Next generation's knapsack holds only what is in hand now; money beyond that is worth its
  face, which stands for `value.js`'s assumption that it can be reinvested at 15% a generation.
- Rivals' reactions, attacks, and anything about the board beyond the best greenery space's own cities.
- Discounts and triggers that a play of this turn would switch on for the next play of the same turn (the cost
  of each card is the server's figure at the start), and card resources moved between cards.
- Requirements other than tags that an earlier play of the same turn would meet (a track raised by the first
  card that the second needs).
- Several uses of the same standard project in one plan: each call offers one asteroid, one greenery, and so on;
  the next call offers the next.
- The 8 M€ for the claim after a card that completes a milestone is named in the line but not reserved.
