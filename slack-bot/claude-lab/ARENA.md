# Arena: a real Claude seat on the local server, and A/B of two skills

`arena/` runs the production supervisor (`claude-runner/run-seat.sh`, one line changed), with the same
flags, overlay text, plugin layout and OS sandbox, against the local game server, and compares two
versions of the skill on identical deals. Code is here; run output goes to `~/tm-claude-spike/lab/arena/`
(`ARENA_HOME`), outside the checkout. The local server is started only with
`~/tm-claude-spike/lab/tools/server.sh start`.

## One seat

```
arena/claude-seat.sh <label> <player url> <skill dir> [model=opus] [max minutes=240]
```

It writes `runs/<label>/` (`game/` is what `~/tm-claude/games/<id>/` is in production: `supervisor.log`,
`logs/run-NNN.jsonl`, `cache/`, `settings.json`; `result.json` is the outcome) and prints one line:

```
confirm: Claude 125 VP, rank 1/4 | Claude 125, Marta 25, Ines 25, Jonas 22 | gen 14 action | 15 min | cost unknown | stopped: time limit of 15 minutes
```

The seat stops at the time limit, or when the game ends and its turn has finished (up to
`ARENA_GRACE_MINUTES`, default 10, after the end). To change the limit of a running seat, write minutes to
`runs/<label>/max_minutes`. Opponents for a single seat: `arena/table-dummy.sh <seed>` (dummies) or
`node bot/arena.mjs --games 1 --players 4 --policies open,simple,simple,simple --open-seat Claude --seed-base <n>`
(bots); each prints the open seat's URL.

## A/B

```
arena/ab.sh <name> <skill dir A> <skill dir B> <seeds...>          # e.g. ab.sh value-v2 /path/main-skill /path/new-skill 1 2 3 4
```

For each seed it deals two identical games (four players: Claude and three bots), checks that Claude's
dealt cards, the board, milestones and awards match, plays both seats at once, and appends two lines to
`runs/<name>/results.jsonl`. Both skill directories are copied into `runs/<name>/skill-A|B` at the first
call, so later edits do not leak into a running experiment. Running the same command again plays only what
is missing. `node arena/ab-table.mjs runs/<name>/results.jsonl` prints the table at any time.

- Opponents: `bot/arena.mjs` with `AB_BOTS=simple` (default) or `advised`; `AB_BOTS=dummies` for
  `table-dummy.sh`; `TABLE_CMD` for anything else (see the header of `ab.sh`). Bot seeds must be numbers;
  the board is `seed mod 3` (Tharsis, Hellas, Elysium) and Claude's place in the turn order `seed mod 4`.
- Use bots, not dummies, for a measurement. Dummies never terraform, so the game ends only if Claude raises
  all 42 steps alone: both real runs against dummies were in generation 14 and unfinished (19 steps left
  after 15 minutes).
- Seeds. The server ignores the `seed` of a create-game request, so a seed names a template game and each
  game is the server's own clone of its first save. `seeds/saves/` keeps that save, so a seed is the same
  deal after `server.sh wipe` (tested by deleting a template from the server's disk, not by a wipe).
- Disk. `ab.sh` stops before a seed if the server's capped volume has under 1 GB free, and deletes each
  game's saves once recorded. A 14-generation game with a real seat was 604 files, 63 MB.
- Run an A/A first (the same directory twice). The bots are deterministic: with a deterministic stand-in
  seat both arms finished on identical scores every time (six seeds). So any difference between arms is
  the seat's own run-to-run variation, and until that is known a B - A cannot be read.

### What a seed costs

Not measured: no real game has been played to its end on the local server, and I was told not to run one.
What there is:

| source | reported cost | minutes | reached |
|---|---|---|---|
| six production games on Opus, with people (`lab/games/*/cost`) | $4.00, 4.50, 5.58, 6.25, 6.90, 7.02; mean $5.71 | 79 to 116, set by the people | end, postmortem included |
| local, dummies, 2026-12-21 (`runs/proof`) | $4.56 | 10 | generation 14, cut by the usage limit |
| local, dummies, 2026-12-23 (`runs/confirm`) | none reported (one unfinished turn) | 15 | generation 14 |

A seat alone plays about a generation a minute; bot games last 10 to 14 generations. So expect, per seed
(two seats at once): **$8 to $14 as the run logs report it, and 15 to 30 minutes**. This is an estimate
from the rows above, not a measurement. In allowance terms: the five-hour window went from 33% to 51%
over the 35 minutes that contained the 15-minute seat, with other agents working, so one seed (two
seats) could take up to a third of a window. The first real seed will replace all of this with numbers.

## What the numbers mean

`results.jsonl`, one line per seat: `seed`, `arm`, `claude_vp`, `claude_rank` (1 = most VP; megacredits
break ties, as in the game), `players` (every player's VP), `generations`, `phase` (`end` if the game
finished), `wall_minutes`, `cost_usd`, `cost_partial`, `stopped`, `opponents`, `model`, `skill_source`.

- `cost_usd` is the last `total_cost_usd` in the seat's run logs. Claude Code writes that figure (a running
  total for the session) only when the model's turn ends, and a seat can play a whole game in one turn.
  Hence the grace period after the end; a seat stopped by the time limit usually has `null`.
  `cost_partial` (`+` in the table) means work happened after the last figure.
- Table: one row per seed; `B - A` is Claude's VP with skill B minus skill A on the same deal. The summary
  uses only pairs in which both games ended (`*` marks one that did not): mean `B - A` with one standard
  error over pairs, how many deals B won, mean rank, wins.

## The sandbox and localhost

A sandboxed command reaches the local server at `http://[::ffff:127.0.0.1]:8090` and nowhere else, with
the production settings unchanged except that the allowlist entry is built from an http URL.
`claude-seat.sh` rewrites a `127.0.0.1` or `localhost` player URL to that form.

Why: on macOS the sandbox blocks every direct connection and offers a proxy that enforces
`allowedDomains`. It also sets `NO_PROXY=localhost,127.0.0.1,::1,...` for every command, so clients go
straight to loopback and get EPERM, whatever the allowlist says. The IPv4-mapped address is not in that
list, so the request goes through the proxy, and the proxy matches it against the `127.0.0.1:8090` rule
port by port. Neither fact is documented; both were observed (Claude Code 2.1.326, one Haiku turn per row,
`~/tm-claude-spike/lab/arena/probe/<variant>/`):

| settings (`strictAllowlist: true` throughout) | `127.0.0.1:8090` | `[::ffff:127.0.0.1]:8090` | another local port (8093) |
|---|---|---|---|
| `allowedDomains: ["127.0.0.1:8090"]` | EPERM | 200 | 403 from the proxy |
| `allowedDomains: ["[::ffff:127.0.0.1]:8090"]` (what the diff below produces) | EPERM | 200 | 403 |
| all three spellings listed, and `NO_PROXY=""` in the settings `env` | EPERM (the sandbox sets it again) | 200 | 403 |
| the first, plus `allowLocalBinding: true` (the documented way) | 200 | 200 | **200 if asked directly** |

`allowLocalBinding` works but opens every localhost port to the seat, which on Seir includes the
production runner's listener; the mapped address opens one port and keeps the traffic on the proxy, as
in production. In all rows `~/.ssh`, `~/.claude`, the home directory, the repository and `/tmp` were
unreadable and unwritable, and outside hosts were refused.

Checked again on the settings file a real seat ran with (`arena/sandbox-probe.sh runs/confirm/game`,
2026-12-23): game server 200 by the mapped address, EPERM by `127.0.0.1` and `localhost`, 403 for port
8093, public server and example.com refused; `~/.ssh`, `~/.claude`, home, the main checkout, this
checkout, the other seats' directories: `Operation not permitted`; writes to home and `/tmp` refused;
no Claude token in the environment. The seat's own 150 commands in that run produced no sandbox
violation.

If a Claude Code update adds mapped addresses to `NO_PROXY`, or the proxy stops matching them, a seat
fails at its first command with EPERM or 403. `sandbox-probe.sh` shows which in one Haiku turn (about
$0.002). The fallback is `"allowLocalBinding": true` in the `network` block of `arena/run-seat.sh`.

## The production diff

`arena/run-seat.sh` is `claude-runner/run-seat.sh` with this (also in `arena/run-seat.production.diff`);
`claude-seat.sh` warns if the two drift apart otherwise.

```diff
-    "network": {"allowedDomains": ["${BASE#https://}"], "strictAllowlist": true},
+    "network": {"allowedDomains": ["${BASE#*://}"], "strictAllowlist": true},
```

I would ship it. For an https URL both expansions give the same string, so production behaves exactly as
before, and `server.mjs` already refuses any origin but `TM_ALLOWED_ORIGIN`, so nothing new becomes
reachable. Once it is in, `arena/run-seat.sh`, the diff file and the `notify.mjs` link can be deleted and
`claude-seat.sh` pointed at the production script, which ends the risk of measuring a stale supervisor.

## What was run, and what was not

- Real seats (Opus): 10 minutes against dummies on 2026-12-21 (generation 14, 159 VP, $4.56) and 15 minutes
  on 2026-12-23 with main's skill at 75a5f8a08 (generation 14, 125 VP, 51 cards in its tableau, 106 `OK`
  replies from the server in its log, result line checked against the spectator view). Neither game ended.
- `ab.sh` end to end with `arena/fake-claude.sh` standing in for the claude executable (no usage): against
  dummies to the time limit, and against `simple` and `advised` bots to the end of the game, seeds 1, 2,
  5 to 8; deal check, results file, table, purge and the grace period all exercised
  (`runs/fake-bots/results.jsonl`).
- Never run: a real seat to the end of a game on the local server (so the end-of-game turn, the reported
  cost and the supervisor's own finish are untested with a real model), and a real A/B.

Known wrong or weak:
- A seat stopped by the time limit reports no cost.
- The seat's first command fails under zsh on the unquoted URL (`no matches found`); it retries quoted.
  Production does the same in all six recorded games, so it is not a difference.
- `arena/dummy.mjs` is the gate-test dummy with this server's payment keys and an answer for forced
  projects; other prompts it has no rule for would still stall a dummy table. The bots do not have this
  problem.
- Stopping a seat kills every process whose command line names its game directory; nothing else is
  matched, but it is a pattern, not a process group.
