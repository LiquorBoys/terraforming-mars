# lastgen-arith: state

Branch `lastgen-arith` (worktree `~/tm-claude-spike/lab/wt-lastgen`, from origin/main fbffb305c).
Three faults from Erratic Fusion Link (2026-12-27). Scratch scripts in /tmp/lastgen (not committed).

| # | fault | status |
|---|---|---|
| 1 | action usable without what it consumes (Venus Magnetizer, 0 energy prod) | fixed, tests pin it (commit below) |
| 2 | Red Ships action valued ~+4, paid 0,0,0,1 | investigating |
| 3 | award FUND ignored rivals' remaining moves (Tourist) | not started |

## Findings so far
- 1: `endgame.js` `actionOptions` records `fx.prod` of an action but `apply` never checks it against production;
  `value.js` `canPay` checks `spend` only. With the menu up the server's list filters tableau actions, but not
  the action of a card the plan plays first (Venus Magnetizer was in hand) nor any off-menu run.
- 2: Red Ships yield = cities and special tiles (anyone's) adjacent to an ocean. Erratic boards at the start of
  gens 8-11 (snapshots): 0, 0, 0, 1; log: gained 0, 0, 0, 1. Override act2 = 4, v0 = 4.
