# Brief: audit one recorded Terraforming Mars game played by the Claude seat

An unattended Claude agent plays one seat ("Claude", colour orange) in Terraforming Mars games against a group
of human friends, through a command-line driver. It plays from a playbook: a short list of principles, each with a
ledger of how often it applied in audited games, how often the seat followed it, and the estimated VP either way
(`slack-bot/claude-skill/terraforming-mars/references/playbook.json`; `playbook.md` beside it is what the seat reads).
The seat does not judge its own games. After each one it writes `report.md`, and an audit, this one, decides what
happened and what it was worth. You audit ONE game. Your output is the only thing that moves the ledger, so a
number you cannot support is worse than no number. Everything is read-only except the two output files.

## Material (in the game directory you are given)
- `league-<slug>.summary.json`: the final result. Players with `corps`, `vp`, `vpParts` (TR, milestones, awards,
  greenery, city, cards), `vpByGeneration`, `tr`, production, `cards` (tableau), and the game's `awards` and
  `milestones`. `league-<slug>.json`: `{summary, log, final}`; `log` has one entry per generation, each the public
  game log (`{message: "${0} played ${1}", data: [{type, value}], timestamp}`); `final` is the end state.
- `logs/run-*.jsonl`: Claude Code stream-json transcripts of the seat's session: its narration, its tool calls
  (the driver, `tm.sh <playerId> <command> ...`), and the driver's output (briefs, prompts, draft packs with the
  model's `»` lines, refusals). They are megabytes: do not read them whole. Write a small node script that prints
  a chronological digest (timestamp, narration, command, the first few hundred characters of each result), read
  that, then zoom in on the moments that matter.
- `report.md`: what the seat wrote after the game: its plan and how it changed, every number it forecast beside
  what it thinks happened, and the decisions it thinks mattered, each with the reason it had and a playbook id.
  Treat every line as a claim to check. `cache/`: the plan file and autopilot trees it wrote during the game.
  (Games before 2026-12-24 have no `report.md`; they have `lessons/`, the seat's old postmortem. Check that the
  same way.)
- The playbook, and the skill the seat follows (`SKILL.md`; `scripts/tm.js` is the driver). Read a principle's
  `when`, `do` and `enforcedBy` before you tag anything with it. Card texts: from the transcripts (the driver
  prints them) or `src/server/cards/`, never from memory.

## What to do, in this order
1. **Facts first, before you read `report.md`.** From the league record and the transcripts only: the final
   scores and VP by source for every player; per generation, Claude's VP, TR and production against the leader's;
   who claimed each milestone and when, and Claude's count at that moment; who funded each award, when, and the
   final standings; cards drafted, bought, played and never played; trades and card actions per player; the last
   generation the driver forecast at each generation start; clock time used. These go in `facts`.
2. **Check the report against the facts.** One entry per claim that matters: the claim, what the record shows.
   For every forecast in the report, find the number the seat really wrote at the time (the plan file, the
   narration) and the outcome. A forecast the seat reports but never made at the time is a finding too.
3. **The decisions.** The 8 to 15 that cost the most, and the ones that were right and mattered. For each:
   - the generation, and what it did (the log line or the command);
   - what it could see at that moment (what the driver had printed), and the stronger play that was available;
   - `category`: draft pick | card purchase | play order/tempo | unused action or resource | tile placement |
     milestone/award | standard project | end-game conversion | colony/trade | heat/plant conversion |
     corporation/prelude choice | time/process | other;
   - `cause`: info-missing (the driver did not show what was needed) | info-ignored (shown, not used) | valuation
     (wrong worth or wrong arithmetic) | no-lookahead | tool-failure | rules;
   - the regret, in VP, with the arithmetic in one line.
   Judge by what was knowable at the time. A play that was right on the information and lost to a hidden hand is
   not an error; say so and leave it out, or record it as a good decision.
4. **Tag each decision with the playbook.**
   - `principle`: the id of the one principle whose `when` describes this moment most exactly, or `null` when
     none does (a driver fault is `null`). Do not stretch a principle to fit: an untagged decision is reported and
     tells us what the playbook does not cover.
   - `applies`: `true` only if the situation in `when` can be shown from the log or the driver's output.
   - `followed`: whether the seat did what `do` says, whatever came of it.
   - `vp`: what following the principle was worth at this decision, your estimate, in VP, net of what the
     alternative play would have displaced. Positive when following it gained that much or not following it lost
     it; **negative when following it cost** (that is how a bad principle shows); `null` when you cannot estimate,
     or when the cost is already counted in another decision (say which in `vpNote`). VP that went to a rival
     rather than out of Claude's score: add `"vpBasis": "relative"`, and say where that rival and Claude stood
     (the driver's `RACE` line, if the transcript has it): a rival's gain costs Claude a place only if they were
     racing, and the ledger reports relative VP apart for that reason.
   - Go the other way as well: for every active and trial principle, look for the moments its `when` arose in
     this game, and record the ones where the seat followed it (`"kind": "good"`). A ledger fed only with errors
     says every principle is never followed.
   - When the report tags a decision with an id, check the tag and the `followed` it claims; record
     disagreements under `reportChecks`.
5. **Propose a new principle only with evidence**: a decision in this game worth 1 VP or more that no principle
   covers, written as `new` on that decision in place of `principle`: an `id`, the `moment` (opening | draft |
   purchase | action | awards | endgame), a `when` concrete enough for the next auditor to check against a log, a
   `do`, a one-line `why` in arithmetic, any threshold as a named number with where it comes from (`numbers`, and
   `{name}` in the text), and `enforcedBy` if the driver already prints or refuses something. Look in the
   playbook's `retired` list first: an idea retired there needs new evidence and a new id. At most two a game. It
   goes on trial; it becomes active only if a second game supports it (the thresholds are in
   `tools/playbook-update.mjs`).
6. **Against the winner**: where the winner's points came from that Claude's did not.
7. **Process facts**: driver calls by command, wall time per generation, how long its prompts sat open, driver
   errors and refusals (`ERROR`, `NOT PASSED`, `NOT FUNDED`, `NOT SOLD`) and what it did about each, every use of
   `--force`, autopilot launches, cost.
8. **Tooling wishes**: for each top error, the concrete thing the driver could have printed or refused at that
   moment. Mechanical and specific, not "think harder".

Check claims against the logs. Mark anything inferred rather than read. If two readings are possible, say so.
Name the game by its name and date and players by colour: no player, game or spectator id anywhere in the output
(the tool refuses one).

## Output
- `<game dir>/audit.md`, at most 250 lines: the arc, the decisions, the report check, the winner, process.
- `<game dir>/audit.json`, in the shape `slack-bot/tools/playbook-update.mjs` takes:

```json
{
  "game": {"name": "Erratic Vacuum Charge", "date": "2026-12-20", "generations": 8, "players": 5,
           "seat": {"color": "orange", "corp": "...", "preludes": ["...", "..."]}},
  "result": {"claudeVp": 64, "rank": 5, "of": 5, "winnerVp": 79},
  "facts": {"final": "...", "vpParts": "...", "arc": [{"gen": 1, "claude": {"vp": 28, "tr": 21}, "vpLeader": {"color": "yellow", "vp": 37}}],
            "milestones": "...", "awards": "..."},
  "forecasts": [{"what": "last generation", "madeInGen": 3, "forecast": "9", "actual": 8, "source": "plan file, #217"}],
  "reportChecks": [{"claim": "no colony track ever beat the 9 M€ fee", "finding": "false for Luna in gen 3 (10 + 2 against 9)"}],
  "decisions": [
    {"id": "E1", "kind": "error", "gen": 3, "category": "draft pick", "cause": "info-missing",
     "what": "one or two sentences: what it did and what came of it",
     "better": "the stronger play", "arithmetic": "one line", "evidence": "log lines and transcript line numbers",
     "toolingWish": "what the driver should print or refuse",
     "principle": "draft-receiver", "applies": true, "followed": false, "vp": 8, "vpBasis": "relative"},
    {"id": "N1", "kind": "good", "gen": 3, "what": "...", "principle": "city-early", "applies": true, "followed": true, "vp": null},
    {"id": "E9", "kind": "error", "gen": 6, "what": "...", "principle": null, "vp": 0.7},
    {"id": "E4", "kind": "error", "gen": 6, "what": "...", "applies": true, "followed": false, "vp": 2,
     "new": {"id": "contested-first", "moment": "action", "when": "...", "do": "...", "why": "...",
             "numbers": [{"name": "fewLeft", "value": 3, "source": "this audit; a judgment"}], "enforcedBy": "nothing"}}
  ],
  "winnerDid": ["..."],
  "process": {"driverCalls": {}, "driverErrors": {}, "forceUses": {}, "costUsd": 4},
  "caveats": ["..."]
}
```

  `decisions[].what` is copied into the playbook as the evidence, so it must stand alone: what was done and what
  came of it, in a sentence or two, with numbers. `gen` is a generation or a range (`"5-8"`, `"all"`).
- Before you finish, run `node slack-bot/tools/playbook-update.mjs <game dir>/audit.json --dry-run` from the
  repository root and fix what it refuses. `--dry-run` writes nothing: you do not apply your own audit. Put its
  output at the end of `audit.md`.
- Your final reply: ten lines at most. The five decisions with the largest `vp`, each with its principle id and
  whether it was followed; any principle you propose; the two file paths.

A worked example in this shape: `slack-bot/claude-lab/audits/playbook/erratic-vacuum-charge.json`.

## What happens next (not your job)
A person reads `audit.md`, then runs the tool without `--dry-run`. It appends one evidence entry per tagged
decision, recomputes every ledger, moves principles on trial (active after two games and +3 VP; retired at -3 VP,
or after six audited games on trial), and rewrites `playbook.md`. Applying the same game again replaces what it
contributed, so a corrected audit can be re-applied.
