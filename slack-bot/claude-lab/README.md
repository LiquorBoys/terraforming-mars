# Claude seat lab

Work from one evening (2026-12-21) on making the Claude seat play better. Nothing here runs in real
games. What was finished and tested went to `main`; this branch (`seat-lab`) holds the rest, so it is
versioned and off the one machine it was written on. `FINDINGS.md` says what was learned; the agenda for
continuing is the memory file `tm-seat-backlog.md` on Seir.

## What is here, and how far each piece got

| Piece | State |
|---|---|
| `audits/<game>.md`, `.json` | Finished. One audit per game Claude played on Opus (six), each listing the costliest decisions with evidence and the tooling that would have prevented them. |
| `../claude-skill/terraforming-mars/scripts/value.js` and `references/card-effects.json` | Unfinished. The effects file (952 cards, extracted from the engine by `tools/extract-card-effects.ts`) exists. `value.js` loads and ranks cards, but cards with custom logic are valued near zero because the hand ratings (`card-overrides.json`) were never produced, and it has no tests. Do not show its numbers to the seat as it is: it rates Arctic Algae at -12. `tools/rank-cards.js` prints the ranking used to judge it. |
| `../claude-skill/terraforming-mars/scripts/endgame.js` | Unfinished. Loads; 883 lines; the agent was cut off at its first smoke test. No tests, never compared with the recorded games. |
| `bot/` | Partly working. `protocol.mjs` answers every prompt legally; 200 four-player games of random-but-legal bots finished with no stalls at about 120 games a minute (7 rejected responses in 145,177, all one card). `policy-simple.mjs` and `arena.mjs` exist; the simple policy's strength was not measured, and the policy that uses the advice modules was not written. |
| `arena/` | Partly working. Scripts to run a real Claude seat through the real supervisor against a local server (`claude-seat.sh`) and to compare two skill versions on the same seeds (`ab.sh`). The only change the supervisor needs is in `run-seat.production.diff` (strip any URL scheme, not just https, when building the sandbox's network allowlist). Whether a seat completed a run this way was not confirmed before the agent was cut off. |
| `tools/`, `tests/` | Scratch scripts: card-effects extractor, ranking, two shell checks used on the local server (`draft-wait.sh`, `guard-check.sh`), the per-generation globals of the 14 recorded games. |
| `briefs/` | The instructions the agents were given. |

## The local server, and the disk

A local game server is the repo built and started with
`LOCAL_FS_DB=1 PORT=8090 node build/src/server/server.js`. On Seir a built checkout is at
`~/tm-claude-spike/lab/server` (start it there after `mkdir -p db/files`).

**It stores the whole game after every move.** A bot game is about 725 moves and came to roughly a third
of a gigabyte; 261 games filled 130 GB and took Seir's disk to zero on 2026-12-21, which stopped
everything on the machine until the directory was deleted by hand. Before running more than a handful of
games: delete each game's saves as it finishes (`bot/scratch/purge.mjs` was a start), or put `db/` on a
size-capped volume, and check free space in the loop. Do not leave the server running unattended.
