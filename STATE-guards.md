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

## 4-6: pending
