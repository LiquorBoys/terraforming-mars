# driver-prompts: state

Branch `driver-prompts` (worktree `~/tm-claude-spike/lab/wt-prompts`). Scope: `scripts/tm.js`, `scripts/driver.js`, tests.

## Diagnosis (from the two 2026-12-27 transcripts)
1. Pluto discard: off-turn `<card> "Pluto colony bonus. Select a card to discard"` (a rival traded with Pluto; we own a colony there). Autopilot falls through to UNKNOWN PROMPT with no command named. ROC tool calls #33, #57, #113.
2. SelectPlayer: `player <color>` existed; nothing in the prompt named it, `help | grep player | head -3` missed it, seat used raw send (ROC #162-165).
3. St. Joseph: card source defers payment THEN space; the payment prompt is skipped by the server when only M€ can pay (SelectPaymentDeferred.mustPayWithMegacredits). ROC #49 (steel: payment first), #100 (no steel: space only, pay skipped).
4. Final greenery: `<or> "Place any final greenery from plants"` [space, option]; `space 24` sent bare space response (EFL #177).
5. Others: see table in final report / below.

## Done
- driver.js: `route`, `answerHint`, `commandFor`, `batchStep`, `discardPick` (pure; unit-tested).
- tm.js: follow-up commands go through `route` (descend into a non-menu or; refuse with the answering command);
  new `resource`; `player`/`resource` check the offered list; prompts' first line ends `— answer: ...`;
  batch reorders/stops follow-up steps via `batchStep`; autopilot answers discards from `tree.discard` or stops
  with NEEDS DECISION (discard) naming `pick`.
- SKILL.md: two short paragraphs (follow-ups, discard list).
- tests/skillPrompts.spec.ts: tm.js run against a stub server with the recorded prompts (17 tests; 12 fail on
  origin/main's tm.js).
- Live (local server, one 3-player bot game, open seat driven by tm.js): final greenery `space <id>` x2 and
  `player <color>` x1 answered OK; St. Joseph, Pluto and resource prompts did not occur live.

## Half-done / not done
- Nothing half-done. Not attempted: making `pick` at a top-level projectCard prompt play the card (it now
  refuses naming `play`).

## Other errors in the transcripts (seat's, not fixed)
ROC #20 rule for an action already used; #54 rule playing a disabled card; #89 `play` while a follow-up or was
open (output cut by tail); #132 command with no prompt open; #164 `raw` (no such command).
EFL #20, #62 command with no prompt open; #104 `greenery` while an attack or was open.
