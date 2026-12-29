# lastgen-arith: state

Branch `lastgen-arith` (worktree `~/tm-claude-spike/lab/wt-lastgen`, from origin/main fbffb305c, `seat-1228` merged in).
Three faults from Erratic Fusion Link (2026-12-27) plus four audit additions. All done and committed; the write-up
with the numbers is `slack-bot/claude-skill/terraforming-mars/references/LASTGEN.md`.

| # | fault | status |
|---|---|---|
| 1 | action usable without what it consumes (Venus Magnetizer) | fixed: `scripts/canact.js`, endgame/value checks |
| 2 | Red Ships valued ~+4, paid 0,0,0,1 | fixed: `value.js` LIVE (board count; league mean otherwise) |
| 3 | award FUND ignored rivals' remaining moves (Tourist) | fixed: last-generation bound + measured prior |
| a | production before the end (Kelp Farming) | fixed: `finalGreenery` counts both productions in the generation before last |
| b | stock awards before final production (Miner, Residual Optics) | fixed: read after production |
| c | RANKED and funded awards | not reproduced: place.js prices them; test pins it |
| d | cathedral prompt priced as a tile | fixed: `place.js` kind `cathedral` |

Measurement: `slack-bot/tools/measure-lastgen.cjs <league-copy>` (and `--board <game> <gen> <line>` for fixtures).
Fixture builders were one-off scripts in /tmp/lastgen (not kept); fixture JSONs say their sources.
