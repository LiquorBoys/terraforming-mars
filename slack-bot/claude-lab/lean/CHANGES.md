# sprint2-lean: what differs from sprint2

A copy of `sprint2` with the Analyst and Planner subagents removed, for the A/B question "with the numbers in the
prompts, does the seat play as well, faster and cheaper, without them?" No strategy was added.

## Size

| File | sprint2 | sprint2-lean |
|---|---|---|
| `SKILL.md` | 457 lines, 47,473 bytes | 411 lines, 40,949 bytes (-10% lines, -14% bytes) |
| `scripts/tm.js` | 1218 lines | 1223 lines (the notice only) |
| `references/strategy.md` | 819 lines | 819 lines (one sentence) |
| `NO-SUBAGENTS`, `CHANGES.md` | absent | new |

Everything else is byte-identical (`diff -rq sprint2 sprint2-lean`).

## Removed from SKILL.md

- Cost rule 5 (subagents on Haiku, fresh per run, report caps); rule 6 "Measure" is now rule 5. The cost preamble no
  longer mentions "9 Opus subagents".
- Start gate step 4 (write `analyst-prompt.md`, spawn the first Analyst). The gate is steps 1-5, same order, same
  "gate done" convention.
- The whole "Planner agent" section.
- Setup step 6 (first Analyst at setup, the Scout/Strategist/Tactician history).
- In "The loop": the "Analyst + main agent" header, the Analyst's file specification (`analysis.md` sections,
  `hunt.md` ownership, harness write block), "Don't skip the Analyst", "When the Analyst runs", "Mark guesses".
- `analysis.md` and `hunt.md` everywhere (state files, plan file, postmortem rule, command list).
- User preferences: "every subagent on Haiku 5.5", "Analyst for games against humans".
- "The agent team exists to keep plans current off the game clock".

## Kept as a step the seat does itself, or pointed at the driver

| Work the subagents did | Where it is now |
|---|---|
| Opponents' corporations and forced first actions | Start gate 3 (`races`) and Setup step 6 (was 5b), unchanged text |
| Opponent picture each generation | `rivals`, which the tree-writing paragraph already required; added to the Commands list, where it was missing |
| Cards passed to whom | `pick` appends to `passed.md` by itself and `rivals` reads it (read in `tm.js` and `report.js`; the autopilot's draft goes through the same `pick`). The two "append to passed.md" instructions now say that |
| Races at generation start | Gen-start routine, with the 2026-10-11 evidence sentence kept |
| Plan, cash forecast, goals | "Rolling schedule" section untouched; the plan file keeps forecast, subgoals, long-horizon arc |
| "Lessons status" (was in `analysis.md`) | Setup step 0: mark each commitment ON TRACK / AT RISK / DROPPED in the plan file at generation start. The driver does not do this |
| Hunt list (was `hunt.md`) | A list inside the plan file's "hunt themes" bullet, same line format |
| Deviation reasons (were in `analysis.md`) | Plan file or narration |
| Draft rubric | The pack's `MODEL` and `»` lines plus `synergy`, and the tree's `draft` want/deny |
| Board ranking, clock, end-game VP | `board` / `RANKED`, `clock`, `endgame`: text unchanged |

The per-turn block (stocks first, attack-target check, trade check, guarded go.sh), draft, watcher and after-game
bullets were sub-bullets of the Analyst header and are now top-level bullets of "The loop", otherwise verbatim.

## Driver (`scripts/tm.js`)

Only the generation notice changed. Generation 1 says "Start gate steps 1-5". Later generations list: `races` and
`clock`; rewrite the ROLLING SCHEDULE; `synergy` once per draft pack; and, only when `endgame.js`'s `stage()` says
last or penultimate generation, `endgame`. `node --check` passes. The notice lines were run against stub game states
(generation 1; early; penultimate; last; a view that makes `stage()` throw). They have not run inside the driver
against a live game.

## Supervisor

`arena/run-seat.next.sh` is a copy of `arena/run-seat.sh` (which was not edited: seats were being launched from it)
with the Tempo paragraph's subagent sentence chosen by `[ -f "$SKILL_SRC/NO-SUBAGENTS" ]`. Tested by sourcing the
overlay lines of each script with a fake `$GAME`: without the marker the overlay is byte-identical to the live
script's (`cmp`); with `sprint2-lean` only that sentence differs. `bash -n` passes. It is ready to be swapped in.

## Remaining mentions, accounted for

- `SKILL.md` Setup step 0, one sentence: lessons files come from earlier versions; where one names an Analyst or
  Planner, do the check yourself. Needed because the lessons are binding and `lessons.md` says "Analyst + main
  agent per SKILL.md".
- `SKILL.md` "Every turn" bullet quotes "Main agent per turn", because the driver's STOCK ALERTS line points to a
  section by that name and the driver was not to change otherwise.
- `scripts/tm.js`: four code comments and the `synergy` help line (`hunt.md`). `synergy.js` still reads `hunt.md`
  and tolerates its absence. `cost.js` sums a `subagents/` directory. `autogo.sh` has "the planner" in a comment.
- `references/lessons.md` (1) and `lessons-log.md` (12): history, untouched.
- `references/strategy.md`: four hits are the Planner milestone.

## Unsure

1. **strategy.md.** The one sentence I changed ("The Analyst (SKILL.md) refreshes the picture...") describes rather
   than instructs. I changed it because it points at a SKILL.md section that no longer exists.
2. **`hunt.md`.** Moving the hunt list into the plan file switches off the `HUNT LIST` block of `synergy` (each
   hunted card as unseen / passed / in play). If that block matters, the alternative is to let the seat keep
   `hunt.md` itself; that is one sentence in the plan-file bullet.
3. **"Mark guesses" (`(est: basis)` tags)** was dropped with `analysis.md`. It guarded against a second agent's
   guesses being read as facts; the seat now writes its own notes. It could be kept for the plan's opponent notes.
4. **`synergy` in the notice.** The brief listed `races`, `clock`, the schedule and `endgame`. I kept the existing
   "synergy once per draft pack" reminder so the arms differ only in subagents.
5. **`endgame` during the research phase** is what the notice asks for in the last two generations. I have not run
   `endgame` with a draft prompt open.
6. **The Agent tool is still granted** to the lean seat (`--tools ... Agent`); only the overlay sentence and the
   skill discourage it. Count Agent calls in the lean arm's logs before comparing cost.
7. **Marker read from `$SKILL_SRC` on every start**, as briefed. A seat restarted with a different `TM_SKILL_DIR`
   would get the other arm's sentence over its original plugin copy. Reading the marker from the plugin copy
   would pin it per game.
8. **Drift warning.** `claude-seat.sh` warns when `arena/run-seat.sh` differs from `claude-runner/run-seat.sh` by
   more than the allowlist line; after the swap it will, until production takes the same change.
   `run-seat.production.diff` will also be out of date.
9. **This file and `NO-SUBAGENTS` are copied into the seat's plugin directory** with the rest of the skill, so a
   seat could read this file. Move it out before launching if that matters.
10. Left alone, already inconsistent in sprint2: the watcher bullet allows "a poll loop on `pending` during drafts"
    while cost rule 3 forbids polling `pending`.
