# Claude seat lab

Tools and evidence for making the Claude seat play better, from two sprints (2026-12-21 and 2026-12-23/24).
Nothing in this directory runs in real games: what was finished and tested is on `main`, and this branch
(`seat-lab`) carries the rest so that it is versioned and off the one machine it was written on.
`FINDINGS.md` says what was learned. The agenda for continuing is the memory file `tm-seat-backlog.md` on Seir.

## What is here

| Piece | State |
|---|---|
| `audits/<game>.md`, `.json` | Six games Claude played on Opus, audited one agent per game: the costliest decisions with evidence, and the tooling that would have prevented each. |
| `VALUE.md` | The card valuation model (`scripts/value.js` in the skill, on `main`): weights, data, what is not modelled, how to regenerate after an upstream merge. `tools/extract-card-effects.ts` builds `references/card-effects.json` from the engine. |
| `ENDGAME.md` | The end-game solver (`scripts/endgame.js`, on `main`) and its comparison with three recorded final generations. |
| `bot/` | No-LLM players over the game's HTTP API: `protocol.mjs` (a legal answer to every prompt), `policy-simple.mjs`, `policy-advised.mjs` (follows value.js, place.js and endgame.js exactly), `arena.mjs` (many games, results table, an open seat for an outside player), `tune.mjs` (self-play search over weights). Tests: `../tests/labBot.spec.ts`. |
| `arena/` and `ARENA.md` | A real Claude seat through the production supervisor and sandbox against a local server (`claude-seat.sh`), and a paired comparison of two skill directories on identical deals (`ab.sh`, `ab-table.mjs`). |
| `lean/` | A variant of the skill without the Analyst and Planner subagents: `SKILL.md`, the patch from the skill it was cut from, and `CHANGES.md` with what was removed and the author's doubts. Under test, not adopted. |
| `tools/`, `tests/`, `briefs/` | Scratch scripts, shell checks used on the local server, and the instructions the agents were given. |

## Running things on Seir

- Local server: `~/tm-claude-spike/lab/tools/server.sh start | stop | status | wipe`, never any other way.
  Its saves live on a 6 GB capped disk image and it evicts finished games from memory; both were added after
  failures (a full machine disk on 2026-12-21; a server that would have died near 4 GB of memory on 12-23).
- Bots: `node bot/arena.mjs --games 200 --players 4 --policies advised,advised,simple,simple --rotations 2 --procs 2`.
- One real seat: `arena/claude-seat.sh <label> <player url> <skill dir>`.
- A comparison: `AB_BOTS=advised arena/ab.sh <name> <skill dir A> <skill dir B> <seeds...>`, then
  `node arena/ab-table.mjs ~/tm-claude-spike/lab/arena/runs/<name>/results.jsonl`. A pair of games takes about
  fifteen minutes and 6 to 8 points of the five-hour usage window.
- Usage: `~/tm-claude-spike/lab/tools/usage.sh` prints both allowance windows.
