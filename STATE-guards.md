# STATE: audit guards (branch audit-guards, from seat-1228)

Items from the 2026-12-27 audits (ROC = residual-optics-current, EFL = erratic-fusion-link). Pure logic in
`scripts/guards.js` (new module, to merge cleanly); tests in `slack-bot/tests/skillGuards.spec.ts`; fixtures in
`tests/fixtures/guards/` (spectator snapshots turned into the seat's view by `lab/guards-scratch/mkview.js`, names
replaced by colours). Scratch scripts (firing counts, fixture builders) in `lab/guards-scratch/`, not in the repo.

## 1. Pass guard for a fundable award (done)
- `guards.js` `fundUndone`, `fundRecord`; tm.js `T.awardVerdicts` (calls `endgame.js` `awardVp(view)` unchanged,
  records each FUND seen this generation in `cache/fund-<pid>.json`), called by `awards`, `turnplan`, the
  generation-start TURNPLAN block and the pass guard.
- Refuses when the menu offers the award, the fee is in hand, and the verdict is FUND now, or was FUND earlier this
  generation and is now WAIT (we still lead alone).
- Finding: at the recorded ROC gen 4 pass the verdict itself was WAIT (Miner 3 to 1: the seat had spent 4 of the 8
  metal on a trade fee and Titan Shuttles after `awards` said FUND). A guard on the current verdict alone fires 0
  times in both games (every pass snapshot WAIT or NEVER, `fund-fire.js`). The remembered-FUND branch fires once:
  ROC gen 4 (right: final metal orange 6, blue 3). EFL: 0 (Tourist FUND in gen 11 was funded).
- Decision recorded here, not a rule: the remembered branch is my extension of "the verdict the awards command
  prints"; it uses the same function's earlier output, never a second opinion.

## 2. Card prompts over cards in hand print the model (done)
- `guards.js` `handModel` (value.js `handLines`, the line `brief` prints), called from tm.js `T.render` case 'card'
  when no other model applies, the prompt is not a blue-card action list, and every card is in hand.
- A card whose only non-cash gap is a production a standard project buys (energy: Power Plant, price from the open
  menu, else 11) gets "the Power Plant standard project (11 M€) buys it; card and project together net X".
- Header: lowest and highest net; "(discard the lowest unless a plan needs it)" on a discard.
- Recorded ROC #342: lowest is Minority Refuge (-2); Domed Crater reads +11 (seat discarded it). In the two
  transcripts only the 3 ROC Pluto prompts are card prompts over hand cards (prelude and add-resource prompts are not).

## 1b. Last-generation WAIT (done, after merging seat-1228 with lastgen-arith)
- `fundUndone` also refuses on a last-generation WAIT (verdict carries `last`) while we lead alone and hold the fee.
  Firing: 0 in both games (ROC gen 10: slots full; EFL gen 11: behind on Tourist at the start, 5 M€ at the pass).

## 3. Payment reserve (done)
- `guards.js` `stockNeeds` (card-effects `reserveUnits` + a small BESPOKE table read from engine `bespokeCanPlay`,
  e.g. Shipment to Earth steel 3 plants 3), `heldNeeds`, `protectPay`, `stockGaps`.
- tm.js: `T.autoPay` (play without a payment) and new `pay auto` / bare `pay` at a payment prompt protect a need
  met now that one production phase would not refill, when M€ cover it; result first line `OK (paid in M€ to keep
  ...)`; the payment prompt prints `pay auto: {...} (...)`. Explicit payment JSON is never overridden.
- turn.js: a held card short of stock names it (`waiting on needs 3 steel (have 2, steel production 0)`) and is
  not put in next generation's budget when production will not refill it.
- Would have acted: ROC #298 (cathedral; keeps 1 steel, Shipment stays playable). Not at #391 (explicit JSON; by
  then already short, so no protection by design). EFL: no held card with a stock need.

## 4. City in TURNPLAN (done)
- `guards.js` `cityPlan`: best city space by place.js `scoreSpaces` over `endgame.js` `slots().city`; VP now
  (greeneries beside it) and later (place.js look-ahead part / its `vpLater`) priced at value.js `U.vp`, plus
  place.js bonus/rebate/M&A parts in M€, plus value.js `U.megacreditsProd`; against the menu's City price.
- turn.js: the SP city item is priced by it ("standard project city at 56"), with FIRST when a rival not passed
  holds the price and the space already touches our greeneries; a positive, threatened city left out of the plan
  gets its own `CITY:` line.
- Finding: at these prices the city nets positive at every generation start with 25 M€ in both games (EFL gens 2-11:
  +5 to +37; ROC gens 2-10: +8 to +30; `city-fire.js`). "Only when positive" filters nothing; the knapsack decides,
  and the separate line needs a rival threat. The old generic price (u.city + prod) was 18.6 M€ at EFL gen 2 and 22.8
  at gen 5, below the 25 M€ price, and 32.6 by gen 9: that is why TURNPLAN listed no city through the middle game. Unverified: whether place.js's greenery
  look-ahead (~4 VP at gen 2 with 1 greenery) is calibrated; it dominates the early figures.

## 5. BUY ADVICE own margin and price (done)
- plan.js `buyAdvice` adds `best.own` (best set's worth minus the same set without the card; both subsets are
  already rolled out); `buyAdviceText` header: `BUY k of n at <cardCost> M€ a card: X (own margin +2.1) -> whole
  hand's plan +14.3 M€ now ...; +2.1 over buying nothing`.
- playbook.json buy-by-net `when` points at the printed price (`M€ a card`), driverText adds "M€ a card",
  "own margin"; playbook.md re-rendered (--check clean). The `cardBuy` number (3, rules) stays.
- Recorded ROC gen 6, hand approximated from the transcript: own margin +2.1 against a whole-plan +14.3 (today's
  code; the recorded +45 was on the older forecast).

## 6. Smaller wishes
- Done: `board` prints `EXPOSED` empty land (no adjacent city) beside 2+ of our greeneries (EFL E1 wish).
- Already done on seat-1228 by others: `player <color>`, `space` inside an or, `pick` at a project-card prompt
  naming `play`, cathedral RANKED, endgame refusing an action it cannot pay (canact.js).
- Left (others' areas or not mechanical): autopilot taking a one-space prompt (autopilot prompts); RANKED for a
  funded award (tile ranking); awards' last-generation bound (award advice); one TAKE line for own net + denial
  (draft prompt builder); Red Ships priced from the board (valuation); `clock` capacity in every » line (forecast);
  the opening prompt's card price before the corporation is chosen (prompt builders); a warning when an explicit
  payment JSON spends reserved steel (mine, not built: the prompt now prints `pay auto`).

## Verification
- Everything ran as CLI against the stub server or as direct calls on recorded states (snapshots + transcript).
  Nothing ran against the local game server or a live game.
