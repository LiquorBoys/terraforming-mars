# driver-prompts: state

Branch `driver-prompts` (worktree `~/tm-claude-spike/lab/wt-prompts`). Scope: `scripts/tm.js`, `scripts/driver.js`, tests.

## Diagnosis (from the two 2026-12-27 transcripts)
1. Pluto discard: off-turn `<card> "Pluto colony bonus. Select a card to discard"` (a rival traded with Pluto; we own a colony there). Autopilot falls through to UNKNOWN PROMPT with no command named. ROC tool calls #33, #57, #113.
2. SelectPlayer: `player <color>` existed; nothing in the prompt named it, `help | grep player | head -3` missed it, seat used raw send (ROC #162-165).
3. St. Joseph: card source defers payment THEN space; the payment prompt is skipped by the server when only M€ can pay (SelectPaymentDeferred.mustPayWithMegacredits). ROC #49 (steel: payment first), #100 (no steel: space only, pay skipped).
4. Final greenery: `<or> "Place any final greenery from plants"` [space, option]; `space 24` sent bare space response (EFL #177).
5. Others: see table in final report / below.

## Done
(updated as commits land)

## Half-done
