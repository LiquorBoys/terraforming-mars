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

## 3-6: pending
