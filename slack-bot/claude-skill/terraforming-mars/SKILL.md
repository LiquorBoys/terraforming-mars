---
name: terraforming-mars
description: Play or advise on Terraforming Mars in the open-source browser app (terraforming-mars.herokuapp.com or any self-hosted github.com/terraforming-mars/terraforming-mars instance). Use when the user shares a TM game/player URL (…/player?id=p…, …/game?id=g…, …/spectator?id=s…), asks you to play a seat, play along, take a turn, or advise on Terraforming Mars moves/strategy.
version: 1.0.0
---

# Terraforming Mars — play along or play a seat

You drive the game through its JSON API with `scripts/tm.sh` (a Node CLI). The player id in the URL is the only
credential — no login, no cookies. The browser (claude-in-chrome) is for *showing* the game to the user and for
screenshots; don't play by clicking unless the API path is broken.

Why not the javascript tool: the Chrome extension truncates JS output at ~1000 chars and blocks any output containing
`=`. The CLI has neither problem. (`scripts/tm.js` still works pasted into the page as a fallback; it defines `window.TM`.)

## Invocation

`/terraforming-mars <url> [play|advise|watch]`

- **play** (default for a `/player?id=p…` URL the user says is yours to control): you make every decision for that
  seat and submit it. Narrate with detailed reasoning after each move (see "User preferences").
- **advise**: the URL is the user's own seat. Read state and recommend moves with reasons; submit **only** when the
  user says "do it". Never act on their seat unasked.
- **watch**: spectator (`s…`) or game (`g…`) URL — commentary/analysis only (`/api/spectator`, `/api/game`).
- Multiple player URLs = you control several seats (e.g. a test game against yourself). Switch per call with the
  bare player id as first arg.

If the mode is ambiguous, ask once.

## Cost rules (read first)

Measured on the 2026-10-04 session (3 games in one session, ~$220 at list price):
78% of the cost was the session re-reading its own context. Cache hits were already ~99.8%; the cost is
**context size × number of model calls**, not cache misses. The context never compacted (1M window) and grew
linearly to 755k, so game 3 paid ~3× per call for games 1-2's leftovers.

1. **One game per session, Sonnet, 200k window.** Start the game in a fresh session with `claude --model sonnet`
   (plain `sonnet`, not `sonnet[1m]`: the 200k window auto-compacts, which caps the per-call re-read). `/clear`
   before the next game. Don't set `model:` in this skill's frontmatter: it switches models per turn, and every
   switch rewrites the whole context into a cold cache. If the session isn't on Sonnet, tell the user once.
2. **State lives in files, not in context.** The plan file, `tree.json` and `passed.md` hold everything a
   compaction would lose. After a compaction, re-read the plan, not the references.
3. **Every wake-up is a full context re-read: budget ~3 wakes per gen.** The default loop is `autopilot` on a
   decision tree (next section): drafting, buying and routine turns run with no model call. Game 4 (2026-10-11) cost
   $33 at 390k average context because each draft pick, each turn and each finished watcher woke the model
   (~15-30 wakes per gen). `wait` and `waitturn` return GO only when the server requires an answer from this seat,
   so they hold through a draft while the others pick (the open "change your selection" prompt does not count).
   One background watcher at a time; no "check again" calls, and no polling `pending` in a loop.
   **Never `sleep` to wait for the table.** People are waiting on us, and with a game clock (Escape Velocity)
   our clock runs the whole time a prompt of ours sits open. After every draft pick and every purchase, chain
   `waitturn 120` in the same command (`tm.sh P pick "X" | tail -3; tm.sh P waitturn 120 | tail -2; tm.sh P
   pending | head -12`): it returns the moment the next pack or prompt exists. In the 2026-11-22 game a fixed
   `sleep 60` after each pick cost the table about 19 minutes.
4. **Keep output small.** Use `--compact` on `brief`/`turn`. Read references once, by section (`Read` with
   offset/limit), never whole `strategy.md` mid-game. Never `Read` scripts during a game.
5. **Measure.** After each game run `node scripts/cost.js <session.jsonl>` and put the cost in `report.md`.

## Decision tree + autopilot (default loop)
The plan is executable AND self-checking. `cache/live/<dir>/tree.json` holds three layers; `tm.sh <pid> autopilot
<tree.json> 3000` (background) plays it with no model calls and re-tests the plan after EVERY game change (rivals'
turns included), so any turn that changes what we should do wakes us, and quiet turns cost nothing.
1. **goals** (long + short term): each a guard that must stay true, e.g. final-VP projection vs best rival, award
   lead > each rival's one-gen swing, "first city by ~40% of the game", "3 VP cards in hand by N-3". A goal turning
   false = `GOAL AT RISK` -> re-plan (change route, not just the next move).
2. **assume**: what the current route relies on (rival cash below X, a track still open, a contested space free,
   a pool card still unseen). Broken = `ASSUMPTION BROKEN`.
3. **rules / draft / buy**: this gen's moves in priority order, plus **watchCards**: the specific cards (rivals'
   likely hands from `rivals`, pool cards from `synergy`) that would flip a goal if played (`EVENT: red played X`).
Plan from all cards in play and acquirable, every time the tree is (re)written: `synergy` (our payoffs/unlocks,
each card in play / passed / unseen, chance an unseen card reaches our draft), `rivals` (each rival's VP mix, engines
in play incl. VP-per-resource accumulators, top tags, cards we passed them that fit their tags), `races`, `clock`,
`board`. Draft `want` = cards that serve a goal (the plan's hunt themes, checked with `synergy`); `deny` = cards that
break one of ours or feed a rival's engine shown by `rivals`. On a wake read `<tree>.snap.md` (exit reason, every
goal's status, rivals' log since the tree started), not the full log; fix the layer that failed and restart.
```json
{"until": 8,
 "draft": {"want": ["Lake Marineris", "Birds"], "deny": ["Magnetic Field Generators:promo"], "else": "first"},
 "buy":   {"cards": ["Lake Marineris"], "max": 2, "keep": 23},
 "rules": [
  {"id": "plants",  "when": "pl >= 8", "do": [["greenery", "44|35"]], "repeat": true},
  {"id": "lake",    "when": "temp >= 0 && oceans <= 8 && mc >= 18", "do": [["play", "Lake Marineris"], ["space", "13|37|53"]]},
  {"id": "unmi",    "when": "done('lake') || done('plants')", "do": [["action", "United Nations Mars Initiative"]]},
  {"id": "camps",   "when": "true", "do": [["action", "Refugee Camps"]]},
  {"id": "grnSP",   "when": "mc >= 23 && o2 < 14", "do": [["sp", "Greenery"], ["space", "44|35|20"]]},
  {"id": "pass",    "when": "mc < 14", "do": [["pass"]]}],
 "goals":  [{"id": "cultivator", "desc": "lead > red's free plants swing", "ok": "grn > opp.red.grn + Math.floor((opp.red.pl + opp.red.plp) / 8)"},
            {"id": "pace", "desc": "VP not behind best rival by > 5", "ok": "vp >= maxOpp('vp') - 5"}],
 "assume": [{"id": "ocean-open", "ok": "oceans <= 8"}, {"id": "red-poor", "ok": "opp.red.mc < 46"}],
 "watchCards": ["Mangrove", "Tundra Farming", "Luna Metropolis"],
 "wake": ["funded", "claimed"]}
```
- Rules: first true guard that hasn't run this gen runs as a `batch` (repeat:true = may run again). Put contested
  plays (last track steps, contested spaces, awards) first. Space lists use `a|b|c` fallbacks. Guard vars: gen phase
  temp o2 oceans venus tr mc st ti pl en he mcp hand played tags grn cities pending steps vp acts done(id)
  maxOpp(key) opp.<color>.{mc,vp,tr,pl,plp,he,mcp,hand,grn,cities,cards,tags}.
- Exits (the only wake-ups): `GOAL AT RISK`, `ASSUMPTION BROKEN`, `EVENT` (rival funded/claimed/played a watched
  card), `NEEDS DECISION` (no rule/draft/buy/discard answer; a tree's `"discard": [names, most willing first]` answers
  the off-turn Pluto colony-bonus discard), `NEW GEN` (past `until`), `FOLLOW-UP`/`UNKNOWN PROMPT`,
  `BATCH STOPPED`, `STOPPED`. A tree whose goal is already false refuses to start: re-plan first.
  On a wake: read only the exit summary (+ `turn --compact` if needed), fix or extend the tree, restart autopilot.
- **Stopping one**: `tm.sh <pid> autopilot-stop`. The running autopilot exits with `STOPPED` at its next poll (a
  second or two; a rule already running finishes first). A launched tree keeps playing until it exits, and rewriting
  `tree.json` does not change it: run `autopilot-stop` and read the exit summary BEFORE launching a replacement.
- A rule's `["pay", ...]` step answers only a payment prompt. `play`, `sp` and `action` pay by themselves (give the
  payment as their last argument), so a pay step with no payment prompt open is skipped and the batch goes on.
- When to think: write the tree at gen start (after the gen-start routine), then only on wakes. Judgement goes into the
  tree's guards (prices per VP, clock, rival swings), so most turns cost nothing. Pivot moments (award funding,
  last-gen order, a race) still deserve a manual turn: leave them out of the tree so it wakes there.
- `until` = last gen whose draft/buy the tree covers: write next gen's `draft`/`buy` before passing (until = next gen), so the draft runs while we sleep; that gen's action phase wakes us if no rule matches. Before any tile rule, put
  the placement ranking into the space fallbacks: every tile prompt (`pending` after a city, greenery, ocean or special tile
  is started) now opens with `RANKED`, the legal spaces scored in M€-equivalents with reasons, best first. Take the top
  space unless you can name what the ranking cannot see (a rival's next move, a card in hand that needs the spot).
- **Every action card needs a rule.** When a blue card with an action is played, add an `["action", "Card"]` rule for it to the tree in the same turn. A `["pass"]` rule reached while something is still on offer (a card action, a trade the fleet can make, plants or heat that convert, a milestone to claim) stops the autopilot and names it. `--force` written into a tree is ignored, because a tree is written before anyone knows what will be left: when the autopilot stops this way, do what is worth doing and then run `pass`, or `pass --force` as its own command if skipping is the decision.
- Mechanics the tree must respect: `sell` uses an action (2 per turn); a tile next to oceans refunds 2 M€ per ocean
  (count it when sizing a chain); 8 plants -> `greenery <space>`; `pick` with no names buys nothing.

**Board tool (no browser)**: `tm.sh <pid> board` prints the ASCII map, our tiles, rivals' tiles by color, the top greenery spots touching our tiles (our cities touched, ocean refund, bonus), city spots with no adjacent city ranked by a one-space gap to our cities (the gap greenery touches two cities = 2 VP), and open ocean slots. `board <id> ...` prints one adjacency line per space (bonus, oceans, cities/greeneries by owner, empty land). The board is a static graph (every official map is the same 61-hex grid, ids 03-63; tm.js fills x/y from the id when the API omits them) saved once per map to `cache/maps/<board>.json` as nodes {type, bonus, x, y, nbrs}; only tiles change, and they come from the state we already fetch. Run it before EVERY tile placement and in dead time; never use screenshots to read the board.

## Start gate (do ALL of these, in order, before the first game action; say "gate done" in the narration)
1. Session model is Sonnet (tell the user once if not); one game per session.
2. Read `references/playbook.md` (under 70 lines; each line is a principle with the driver command that checks it and its record over the audited games); write the plan file with "Playbook applied".
3. `races`, `ma`, `clock`: note every opponent's corp + forced first action, who can reach each milestone first and how soon.
   `clock` ends with THIS TABLE'S HISTORY: the last generation from the pace of the recorded games (steps closed per
   player, growing each generation) and of this one, with the chance of each. Fewer players finish later: about 8 or
   9 generations with five, 10 or 11 with three. Plan on that line, not the capacity one, which runs late; production
   bought after its ENGINE CUTOFF does not pay back.
4. Loop from here: write `tree.json` (stocks !! flag = first rule; contested plays next; trades priced net of fee) and run `autopilot`; on each wake: `races` if a race is live, `brief` before any placement/SP not already in the tree, act or fix the tree, narrate. Research phase: budget cards + plays + one trade per fleet. Last 2 gens: count rivals' hands/cash as last-gen VP and plan for the whole hand to be played.
5. Opponent hand size + cash is the hidden-VP/award-flip risk: re-check before funding any award or relying on a lead.

**The gen-start routine is recurring, and tm.sh says when it is due.** The first time the seat acts in a new generation,
tm.sh prints a `=== GENERATION N has started ===` block ahead of its output on the first three commands of that
generation, listing the routine: `races`, `clock`, rewrite the ROLLING SCHEDULE (next section), `synergy` once per draft
pack, and `endgame` in the last two generations. Answer any open prompt first and do the routine while the table drafts.
Play the card that unlocks a contested milestone first: in the 2026-10-11 game the gen-start check was skipped for 3 gens
and a rival took a milestone we had built the corp around. Whenever our action menu is open, tm.sh also appends any
`stocks` `!!` flag as STOCK ALERTS. These notices are printed above the command's result; when one was printed the
output ends with a single line `[notice above: ...]` naming it (before the refusal, when the result is one): when
that line is in your `tail`, do what it names.

## Rolling schedule (the fix for deciding only on the current gen)
At setup and at EVERY gen start, rewrite the plan file's "ROLLING SCHEDULE": (1) cash forecast per remaining gen (TR + production, no new buys), total MC to allocate; (2) the outlets with current price per VP (caps and contested ones marked); (3) the phase (build / tiles / convert) and its end gen; (4) VP checkpoints vs the target and vs each rival's projection; (5) the 2-3 biggest decisions due in the next 3 gens. Before any play or buy ask: what does this do to the schedule (cash in later gens, an outlet it uses or blocks, a race it enters)? A play that is good only locally (like trading idle stock) fails this question. Update the schedule when the forecast changes, and keep every number you forecast (last generation, final VP, counts aimed for) in the plan file with the generation it was made in: `report.md` sets them beside what happened.

## Setup (once per session)

0. **The playbook is binding, and it is short.** Read `references/playbook.md`: the principles that audits of our
   games support, grouped by moment of the game (opening, draft, purchase, action phase, awards and milestones, last
   two generations), then the ones on trial. Each line says when it applies, what to do, why, which driver command
   or guard already checks it, and in brackets its ledger: how often the situation came up in audited games, how
   often we did it, and the estimated VP either way. Where a line names a driver command, running that command at
   that moment is how the principle is followed. In the plan file (section "Playbook applied", see Game plan) write
   one line for each principle this setup triggers, by id, as a concrete commitment for THIS game; re-mark each
   ON TRACK / AT RISK / DROPPED at every gen start. You may go against a principle when you can name what it cannot
   see: write the reason at the time, and say so in `report.md`. Never edit the playbook: after the game you write
   `report.md` ("After the game") and a separate audit updates the ledger. (`playbook.json` beside it is the
   auditor's copy with every case behind each ledger; do not read it during a game.)
1. Then read `references/strategy.md` sections 0, 2, 3
   (and 7 for expansions in this game) and `references/combos.md` (marquee combos, stock converters, hunt themes)
   before the first decision. Re-read 4-5 as the game reaches midgame/endgame. `references/api.md` is the raw API spec — only
   needed when a builder command doesn't cover an input.
2. `scripts/tm.sh <player-url> brief` — saves the seat (host + id in `cache/session.json`) and prints everything.
   First run downloads the card DB to `cache/cards-<host>.json` (997 cards: cost, tags, requirements, VP, text).
3. Optionally show the game: `tabs_context_mcp` → `tabs_create_mcp` → `navigate` to the player URL. The page
   auto-refreshes after API moves. Screenshots only when the user asks; the board comes from `board`.
4. Note the game options (expansions, board name, WGT = gameOptions.solarPhaseOption, draft, undo) and any special
   space types on this board (map legend, e.g. Hollandia `d` deflection zone): they change strategy. On the official
   Amazonis Planitia the tracks end at 14 C, 18% oxygen and 11 oceans (Venus 33%); `brief`, `clock`, `stocks`,
   `endgame` and the autopilot's `steps` count against the board's own maxima, and the first line of `brief` says so.
   A tree guard that tests the end of a track (`o2 < 14`, `oceans <= 8`) must use that board's numbers.
5. Write the game plan (next section) during the corporation / initial-cards step, before submitting `initial`.
6. **Read every opponent's corporation (mandatory, before our first action).** As soon as corps are revealed
   (prelude phase), run `cards "<each opponent corp>"` and note in the plan file each one's effect and forced first
   action (Poseidon/Aridor/Celestic/Vitor/... free colonies, tiles, cards, award funding) and what races it wins.
   Re-check before any milestone/award/colony race. Our own forced first action also consumes one of our 2 actions.

## Game plan (written once at setup, revised only when things change)

Milestones and awards are usually **randomized** in our games, so never assume a board's default set or anything
online about "Tharsis milestones". `ma` prints this game's actual milestones/awards with descriptions (pulled from the
live server's client bundle, so they always match the deployed version) and current scores per player.

At the initial-cards step (phase `research`, pending `initialCards`), before choosing:
1. Run `ma`, `map`, and `brief`. For each corp option, score it against *this* game: which milestones it can
   realistically reach and by when, which awards it is likely to lead, which expansions/colonies it uses.
2. Check for milestones claimable on turn 1 (e.g. Minimalist ≤2 cards in hand: buy ≤2 initial cards and claim
   immediately, especially as first player). Let that cap the number of cards you buy.
   Choose corp + preludes + cards with that in mind (a milestone reachable in the first half of the expected game is worth ~5 VP for 8 M€ —
   a real tiebreaker between corps).
3. Write `cache/plans/<spectatorId>-<color>.md` (`plan` prints the exact path) with:
   - game facts: players, expansions, board, draft/undo, colonies in play;
   - **game-length forecast**: "expected last gen = N (range L..H)", copied from `clock`'s THIS TABLE'S HISTORY line
     (it counts the players, WGT and this game's measured steps per gen). The **engine cutoff gen** is `clock`'s ENGINE
     CUTOFF line (the last gen with production phases enough after it to pay back) and sets the pivot gen to TR/VP. Every production, engine or long-horizon buy is checked against the cutoff. Update the
     forecast at each generation start and keep the old ones, with their generation: they go in `report.md`;
   - milestone targets (ordered, with the tag/resource counts needed and a target generation), and ones to deny;
   - award candidates to fund later and what to accumulate for them. Rank by STRUCTURAL lead (an engine only we
     have feeds the metric) over current count; generic metrics everyone grows are contested in 4-5P;
   - engine plan (production/tag focus), key cards to look for in drafts, city/greenery areas on the map;
   - **Long-horizon arc**: target final VP from `clock`'s WINNING SCORE line (what the league's winners scored at
     the forecast length), VP budget by source (TR share, card VP, board, awards,
     milestones) with the gen each must start scoring, and the gen the engine stops growing. Re-check at every gen
     start: projected VP vs the best rival (their cards, hand, awards), and where the gap closes. Income with no
     VP outlet by its gen is wasted: plan outlets (VP cards, accumulators, awards, board) 2-3 gens ahead;
   - **hunt themes** (from `synergy` + combos.md): which pieces we hold or start with (tags, hosts, steel/Ti stock) and
     which payoffs/converters to draft for, as a list (lines `- Card — why`) edited only on events (a piece
     drafted/played/passed, a theme dies);
   - **subgoals** (3-6): target gen, what each unlocks, progress, who competes (their distance, income toward it,
     turn order → projected winner of each race). Re-rank at every generation start
     (drop ones an opponent has locked up or the clock has made too slow, add newly opened ones);
   - opponent notes (filled in once their corps are known);
   - **Playbook applied**: one line per playbook principle this setup triggers, by its id, as a
     concrete, checkable commitment with a target expressed as a share of the expected game (recompute with `clock`), e.g. "`city-early`: first city by ~40% of the expected game, greeneries right after",
     "`stock-needs-sink`: Ti → space VP cards; steel → Space Elevator + building VP cards". Deviating from one later is
     allowed only with a written reason in the plan file or the turn narration, repeated in `report.md`.

Revisit (`plan`, then edit the file) only at generation start (research phase) **and** only if something changed: a
milestone got claimed, an award got funded, an opponent is racing you for a target, you drew a pivot card, or the
game clock moved faster/slower than expected. Otherwise follow the plan — no re-analysis every draft pick.

Invoke the helper as **one plain command by full path**: `~/.claude/skills/terraforming-mars/scripts/tm.sh <pid> <cmd> …`
(the wrapper adds `--use-system-ca`, needed behind TLS-inspecting corporate proxies, and hides Node cert warnings).
The user's permission allow rule is `Bash(*/terraforming-mars/scripts/tm.sh *)`. Commands wrapped in `cd … &&`
chains, `for` loops or pipes don't match it, and auto mode may block them as "Create Public Surface" (moves post to
a public server). So make one call per action, and batch through parallel tool calls, not shell loops.

## The loop

```
brief            -> read state + PENDING INPUT
decide           -> strategy.md heuristics; `cards "X"` for full text of any card; `map` for the board
act              -> a builder command (below); its output shows the NEXT pending input
repeat until output says "no input pending" -> `wait` (blocks until GO/END; default 540 s)
```

- Every successful command prints the next pending input, so chain follow-ups (tile placement, target choice)
  without re-running `brief`.
- **Every turn** (the driver's STOCK ALERTS line calls this "Main agent per turn"): on GO, `turn` (state + log + pending), and
  **run `stocks` EVERY turn: any `!!` flag (8+ plants, NO SINK) is the FIRST action** (greenery before any card, trade
  or blue action) unless the narration states a written reason that beats the expected loss (rivals removed 2
  of our 8 plants the turn we deferred; the reason we gave was a trade we could have paid for in M€). **Attack/removal cards**
  (asteroids, comets): before playing, check that a target with the resource exists (`brief` opponents); if there is none, value the
  card without its attack and don't pay for the attack. `races` when a decision touches it. **Trade check, every turn before choosing actions** (fleets
  are an action source; in the 2026-10-11 game ours sat idle for 5 gens while rivals took Luna 13 and Triton):
  for each colony in the pending "Trade with a colony tile" list, value = track value [x] in M€ terms (Luna/MC
  as is, Pluto cards ~3 M€ each, Ti 3, steel 2, energy/heat per what we can use, Europa prod MC permanent) minus the
  fee (9 M€, 3 energy or 3 Ti; Cryo-Sleep/Rim Freighters discounts). **Value energy/heat/plants only if we can still
  convert them in time**: steps left on that track (temp/O2) minus what rivals will raise before our next action
  (the first player rotates; if we act late, assume the track moves), and energy/heat arrive as stock only after
  production, so they convert next gen at the earliest. If the track may close first, value them at ~0 (Callisto
  13 energy with temp 5 steps from max, blue +8 heat/gen and us last = wasted). List the best 2 with net value, compare against
  the best card play per action, and say so in the narration. Take the trade first if it nets ≥ ~4 M€ or a
  rival is likely to take that track before our next turn (check who is before us in turn order and which
  colonies they own); keep ≥ 9 M€ (or 3 energy / 3 Ti) in reserve for it when the plan allows. Also price
  `Build Colony` (17) when a track we trade on has no colony of ours. Decide, execute with one guarded `batch`, then narrate. For a
  predictable turn while opponents act, you may write a guarded go.sh (template:
  scripts/go.template.sh: guard each step on what its value depends on, answer every follow-up, end after any draw)
  and run `scripts/autogo.sh <id> <liveDir>` in the background. Re-check the premise (actions left, target still
  open, rival not yet qualified) before running anything pre-planned; if it broke, decide fresh.
- Draft picks: read the pack's `MODEL` summary and `»` lines, then `synergy "<pack cards>"` once per pack. `pick` records
  the cards we pass (gen, recipient, names) in `cache/live/<dir>/passed.md`, and `rivals` reads them back as each
  rival's likely hand.
- Watchers stay model-free: `waitturn`/`wait`/`prewatch` in the background (one at a time; `watch` only when
  the user wants live commentary). No poll loop on `pending`: `waitturn` holds through a draft.
- After the game: stop any running watcher, run `scripts/cost.js`, write `report.md` ("After the game").
- **Mechanical checks (no model):** `tm.sh <id> stocks` lists every stockpile with its VP sink and flags NO SINK and
  8+ plants; `tm.sh <id> races` lists all corps with their forced first actions and every open milestone/award as
  distance-to-threshold and our rank/margin. Run `races` before any race and `stocks` at the last 2 research phases
  and before passing; they are the enforcement points for playbook `stock-needs-sink` and `milestone-first`.
- `ERROR: …` means the server rejected it and **state is unchanged** — fix and resend.
- Waiting on humans can take minutes. Use `wait 540` in the foreground for short waits; for long ones run
  `tm.sh <pid> wait 3000` with `run_in_background: true` and you'll be notified when it's your turn. Don't poll in a
  tight loop.
- Before a non-trivial decision re-run `brief` (opponents may have changed the board/milestones since).
- `log 30` shows what opponents did recently.

## Commands

State: `brief [--nohand] [--noopp]`, `pending`, `map`, `board [id ...]`, `log [n] | log gen <N> | log all`, `cards "A" "B"`,
`brief` also lists RIVAL CARDS THAT REACT TO WHAT ANYONE DOES (count them before a city, greenery, ocean or tag play) and marks
hand cards held two or more generations. `endgame` (most VP buyable now, in order; last two generations), `awards` (fund / wait / never per award),
`stocks` (every stockpile + its VP sink, NO SINK / 8+ plants flags), `races` (all corps with forced first actions,
open milestones as distance-to-threshold, awards with our rank/margin and the next funding price), `rivals` (per rival: VP mix,
engines in play, top tags, the cards we passed them that are likely in hand), `ma` (milestones/awards with
descriptions + scores), `clock` (game-end forecast from the table's pace: the chance of each last generation, the winning score for that length, the engine cutoff; per-player capacity as a check), `synergy` (payoffs for our tags, tag-req unlocks, resource links, steel/Ti sinks)
and `synergy "A" "B" …` (what in the remaining pool links to those cards: one call per draft pack), `plan` (game plan file path/contents), `seats`, `wait [sec]`, `use <url>`, `refreshdb`
(re-download card + milestone/award data after the server is redeployed)
`--compact` (any command: ~25% shorter brief, card text cut to 90 chars, opp tableaus as counts, one-line colonies;
default output is unchanged for scripts that grep it), `turn [n]` (turn.sh STATE/LOG/PENDING in one process).
Watchers (one long-lived process each; poll the tiny `/api/waitingfor` endpoint, full state only on change):
`waitturn [maxSec] [ms]` (GO when the server requires our answer, GAME END, or TIMEOUT), `prewatch <color> [maxSec] [ms]` (used by prewatch.sh),
`watch [maxSec] [ms]` (EVENT + new log lines on any change, or GO), `autopilot-stop` (stops this seat's running autopilot), `watch-go <go.json> [maxSec] [ms] [--decline-offers]`
(waits for "Take your first/next action", then runs the batch steps in go.json in-process; other prompts -> UNKNOWN
PROMPT -> manual; exit 3 = no go.json). `batch` steps: `[cmd,args…]`, `["if-pending","re",cmd,…]`, `["guard","js expr"]`
(vars gen phase temp o2 oceans venus tr mc st ti pl en he mcp hand pending).

Main menu:
| Command | Does |
|---|---|
| `play "Card" ['{"steel":2,"megacredits":5}']` | Play a project card. Omit payment → auto: steel on building tags, titanium on space tags, rest M€ |
| `sp "City"` / `"Greenery"` / `"Aquifer"` / `"Asteroid:SP"` / `"Power Plant:SP"` / `"Air Scrapping"` / `"Build Colony"` | Standard project (also answers "Select your first standard project" prompts) |
| `action "Card"` | Blue card action (then answer its follow-up) |
| `claim "Milestone"` / `fund "Award"` | Milestone / award (fund may be followed by a `pay` prompt). `fund` refuses an award you do not currently lead and shows the standings; if you can overtake and hold it, say how and run `fund "Award" --force` as its own command. `races` says when a milestone is claimable now (claim it as the FIRST action if a rival can too), when it is simply buyable (Gambler), and which awards you lead with a slot left. |
| `heat` / `greenery <spaceId>` | 8 heat → temperature / 8 plants → greenery |
| `trade "Colony" [feeText]` | Trade; feeText matches the fee option ("M€", "energy", "titanium"); default first |
| `sell "A" "B"` / `pass` / `endturn` / `undo` | `sell` refuses a card that can be played right now for VP (`--force` as its own command to sell anyway). `pass` refuses while a card action, a trade, a plant or heat conversion or a claimable milestone is still on offer, and names them; do them, or run `pass --force` as its own command. A `["pass"]` step in a batch or tree stops the batch the same way (BATCH STOPPED), and `--force` is ignored there |
| `menu <titleRegex> ['<innerJson>']` | Any other menu option (Turmoil delegate, CEO action…) |

Follow-ups (pending input is itself the prompt): `space <id>`, `pick "A" "B"` (card choice, draft, research buy,
prelude to play — `pick` with no names = select none), `amount <n>`, `player <color>`, `resource <name>`, `option`,
`or <i> ['<inner>']`, `colony "Name"`, `party "Name"`, `delegate <color|NEUTRAL>`, `pay <mc|json|auto>` (only for a `<payment>`
prompt; the prompt prints what `auto` sends: metals it allows, less what a card in hand needs), `initial '{"corp":"X","preludes":["A","B"],"projects":["C"]}'`, `send '<raw InputResponse json>'` (see api.md §4).
Every prompt's first line ends `— answer: <command>`. Given an `or` that is not the action menu (the final greenery,
a card's either/or), `space`, `pick`, `player`, `resource`, `amount`, `colony` and `pay` go into its one option of that
type. In a batch or tree, follow-up steps find their prompts in either order (St. Joseph asks for payment only when
steel could pay), and a follow-up step whose prompt never came stops the batch instead of reaching the action menu.

Reading the render: `[i]` = index in an `or`, `&i` = part of an `and`, `DISABLED` = can't be chosen now.
Legal spaces come annotated: `24(4,3) ocean bonus:heat+heat | adj ocean×1(+2mc), MYcity×1, emptyLand×4` — the server
already filtered legality, so just pick the best.

## User preferences (confirmed by the user)

- **Draft:** pick by delta (our gain + denial to the receiving opponent). Hate-draft whenever the denial clearly
  outweighs our best own option.
- **Attacks:** only for big, lasting swings against the leader (permanently removes several VP) and only with a card
  worth playing anyway. No spite cycles. Forced removal choices (e.g. Comet) are simulated per strategy.md §-1.5.
  (Research note, pending user decision: top-player data shows cheap attacks bundled with value score about average.)
- **Narration:** detailed reasoning: what we did, the main alternatives, and why. Write it **after** submitting
  the move so it doesn't run the game clock, and keep heavy analysis off-clock (analyse while opponents act).
- **Models / cost:** Sonnet (the session model), one game per session (see Cost rules).

## The numbers in the prompts (read these before deciding)

Six audited games showed where the points went: cards mispriced in drafts and purchases, milestones and awards
not priced, and the end of the game arriving sooner than planned. The driver now prints the arithmetic at the
moment of choosing. Use it first; overrule it when you can name what it cannot see.

- **Draft packs and purchases** carry a `MODEL` summary and a `»` line under each card: its net worth to us in M€
  (worth minus the cost to buy and play), whether we can play it now and what is missing if not, and in a draft
  what it nets the player who receives the rest of the pack, with the reason when it is high (`!!` when they gain
  clearly more than we do). A card we will not buy is still a good pick if it is the one that seat wants. The
  model is an estimate: hand-rated for cards with unusual text, blind to combinations in hand and to the board.
  When the purchase is submitted the driver prints `DRAFTED AND NOT BOUGHT this generation: ...` with each card's
  model net, and `brief` keeps the count (`drafted and not bought so far: 7 of 16 picks`). A pick that is not
  bought was worth only what it denied a rival; if the count climbs, draft what you will buy.
- **The opening prompt** prices each corporation and prelude (`» model: worth ~N M€`), and opens with `MILESTONES THIS
  OFFER BUILDS TOWARD` when the offer covers at least half of a milestone that counts tags or card types: one line
  per milestone with what each offered corporation, prelude and card would supply. Discard one of those cards only
  after saying why that milestone is out of reach.
- **The hand** in `brief` carries the same `»` line per card, plus `IN HAND SINCE GEN n` for cards held two
  generations or more.
- **Tile prompts** open with `RANKED`: the legal spaces scored, best first.
- **`clock`** ends with THIS TABLE'S HISTORY, the WINNING SCORE for that length and the ENGINE CUTOFF. These players
  finish in 7 to 12 generations (8 or 9 with five players, 10 or 11 with three). When the driver prints `!! LAST GENERATION` or `!! ONE MORE GENERATION`, run
  `endgame`: it lists, in order, the most VP that what we hold can buy now, and in the generation before last it
  compares spending with banking. Nothing that only raises production is worth buying from there.
- **`awards`** gives fund, wait or never per award with what it pays us and each rival; `races` says when a
  milestone can be claimed now (claim first if a rival can too) or simply bought.
- **`THESIS` and `RIVAL` lines** (opening, draft packs, `brief`): most plans are a bet that some count will be large
  (tags of a kind, cities, colonies, resources on a card), held by cards that pay per count. The driver names the
  count, the cards we hold that pay for it, how many we should expect to end with if we pursue it and if we do not
  (deck arithmetic: what is left unseen, what a seat is shown per generation, what we can pay for), what the paying
  card is then worth and in which generation to play it, and what each further card of that kind adds beyond its
  own net. A `RIVAL` line is the same for another player, and is what a card is worth to them. A card that pays per
  count is usually worth holding until the count is in: the line says when. `THESIS ... failing` means stop paying.
- **`BUY ADVICE`** (in every purchase prompt): the offered cards solved as a whole: which to buy so that each one is
  played before the forecast end without starving a better play, and for each card left out the reason (`NOT ...:
  not played by gen 8`, `only by displacing ...`). Buy a card on a `NOT` line only if you can say what the line
  missed. `buy-advice --corp X --prelude Y` reruns it for a corporation you are weighing at the opening.
- **`price-plan`**: write the rolling schedule in the plan file as a block opened by ```` ```plan name ```` with lines such as
  `gen 4: Sponsors; sp city; action Birds; trade Luna (energy); claim Builder` and run `price-plan`: cash by
  generation, VP by source at the end, and the first play that cannot be paid for or is not yet playable are
  computed, not estimated. Two candidate lines: two named blocks and `price-plan --compare A B`. It does not see
  rivals or cards not yet drawn; it runs about 5 VP low six generations out and is off by 10 VP or more per
  generation of error in the game's length, so read its `if the game ends a generation sooner` line.
- **`turnplan`** (any generation before the last): this generation's plays in order with each one's net, what to
  hold and why, and what the cash left over is for. It puts first what a rival can take away. Run it at the start
  of the action phase; depart from it when you can name what it cannot see (a rival's hand, a card not yet drawn).
- **Refusals** (`NOT PASSED`, `NOT FUNDED`, `NOT SOLD`) name what is being left on the table. Do it, or decide
  against it and repeat the command with `--force` as a command of its own; `--force` inside a batch or an
  autopilot tree is ignored.
  `pass` is also refused while `awards` says FUND for an award whose fee you hold, or said it earlier this
  generation and you still lead (spending the metal Miner counts turns FUND into WAIT), and in the last
  generation on a WAIT you lead: the pass is your last action.
- **Payments keep what a held card needs.** `play` without a payment, and `pay auto`, pay in M€ rather than spend
  the steel, titanium or heat a card in hand needs when production would not refill it; the result says what was kept.

## Decision guidance (summary — details in strategy.md)

**Plans expire fast** (strategy.md "Plans expire fast"): in 4-5P the board shifts several times between our turns.
Every plan is conditional on written assumptions; re-check them against the log right before acting.

**Start from strategy.md §-1 "The win model".** Judge every choice by expected final-VP margin over the best
opponent across the whole game, given the forecast game length. Never by what it does this turn or this
generation. `references/playbook.md` holds the principles the audited games support, each with its record.

- Scale to player count (strategy.md §-1.10). Typical length with Prelude: 2P ~11, 3P 9-10, 4P 8-9, 5P 7-8 gens
  (WGT shortens it). 2P: build engines longer; 4-5P: only fast payback once about a quarter of the expected game has passed.
- Count generations left before every buy/play: production pays ~1× its value per remaining generation; TR = 1 VP +
  1 M€/gen; 1 VP ≈ 4 M€ early, ~10 M€ late. Expect good opponents to end the game a gen early: keep a VP buffer.
- Economy phase (roughly the first 40-50% of the expected game in 2-3P, the first ~25% in 4-5P; always from the live `clock`): production (plant prod is the best buy), discounts, early colonies;
  card draw only if it pays back. Then shift to TR and VP (cards under ~10 M€/VP). Last 1-2 gens: stop buying cards
  you can't play; convert everything to VP.
- Non-TR VP decides 3P+ games: greeneries next to cities, animal/microbe VP cards, milestones, awards.
- Only 3 milestones get claimed, total. Compare everyone's distance to every unclaimed milestone (and turn order);
  once 2 are gone, only chase the last one if you'll get there first. Otherwise value plays on their own merits.
- Milestones: 8 M€ = 5 VP is cheap only if our engine reaches the requirement anyway ("on-engine"). Price the path
  for off-engine ones (off-plan buys + displaced plan VP + race risk); often skip them. Claim on-engine ones the moment you qualify
  (`!` in the brief) and can pay, before opponents. Awards: scored only at game end, and a funded award scores for whoever leads at the end (rivals included) and becomes a target. Fund early only when the lead is clear:
  it survives each rival's maximum one-gen gain on that metric (their corp, tableau, cash and hand, not a formula) and we budget the cost of defending it.
  Otherwise wait and fund in the LAST gen once the standing is locked. Two games lost awards we had paid for (a +7 production card; a tile-heavy corp with saved cash). In 2-player games only 1st place scores an award.
- Draft: before passing, check whether any card in the pack advances an opponent toward an OPEN milestone we race or a live
  award we lead (hate-draft candidate). `pick` logs what we passed and to whom in `passed.md`; `rivals` shows it.
- Draft: it's multiplayer — value every pick as a delta (my gain + what the receiving opponent would gain). Know
  each opponent's corp/tags/milestone-award races; hate-draft combo pieces and cards that hurt us (strategy.md §6). Unmet requirements aren't disqualifying:
  estimate whether we'll get the tags from future drafts, given which tags opponents collect. Global min-requirements
  open up over time, so draft high-value endgame cards and let them reshape the plan (Penguins → push oceans).
- Draft packs: run `synergy "<each pack card>"` once per pack (prebuilt index, no reasoning card by card) and value a
  card by the links it has to our tableau and hunt themes plus what it would complete for the receiver. A piece of a live
  theme outranks a higher standalone card; a payoff for tags we don't have is worth only as much as the odds of
  getting the tags. For unmet global requirements, compare waiting for the draft with the printed SP route.
- Research phase: 3 M€ per card. Budget the gen's spend as cards + plays + **one trade per fleet (9 M€/3 energy/3 Ti reserve)** together; price trade enablers (Cryo-Sleep, Trade Envoys, colony cards) by trades we'll really make, and in the draft treat them as engine parts. Buy only cards you expect to play within ~2 gens; in the draft, also hate-draft
  cards that would be huge for the opponent.
- Placement: cities where 3+ greeneries (anyone's) will realistically surround them, ideally where two players'
  greeneries meet; greeneries next to your cities; ocean adjacency +2 M€ each; grab placement bonuses.
- Colonies: build early (Pluto near-default), trade every gen at the highest `[x]` value, before opponents.
- Tempo: often take 1 action per turn to keep information and react; take 2 when the second is contested.
- **Closing plan (write it in the plan file at gen N-3, N = forecast last gen)**: per rival, projected final VP = now + last-gen cash/price + hand VP + converters, from observed behaviour; our conversion capacity vs the gap; VP outlet list with caps (spots, cards in hand, TR steps left); production buys stop at N-4; card pipeline of 3+ cheap VP cards by N-3; compare every late buy by VP per M€ and keep the full table of outlets. If projected behind, say so and change plan (deny, slow tracks, hate-draft), not just spend.
- Last generation checklist: strategy.md §5.3 — greenery conversion, heat, standard-project VP (greenery 23 if it
  also bumps oxygen/city VP), awards, VP cards, then pass. Leftover M€ is worthless at the end.
- Game end flow (verified): after everyone passes in the generation where all globals are maxed, final production
  runs, then each player gets `"Place any final greenery from plants"` → `greenery <id>` (or `or 1` to skip). Then
  `wait` returns `END`, and `brief` shows `phase end` and the final VP breakdown for everyone. Post the result, then
  write `report.md` (next section).

## After the game: `report.md`

The last thing you do in a game is write `report.md` in the game's live directory (`cache/live/<dir>/report.md`; a
session's context note may name another path). It is evidence for a separate auditor, who checks it against the
game log, not a verdict: do NOT edit the playbook, do not write lessons or rules for next time, and do not tidy
what you thought with what you know now. Where you do not know what happened, say so; the auditor has the log.
Take the numbers from the plan file and `brief`, not from memory. Name the game by its name and date and the
players by colour; never write a player, game or spectator id. At most about 80 lines:

1. **Result**: final VP and place for every player (from `brief`), and our VP by source.
2. **Plan**: the plan at setup in three lines (corporation, engine, where the VP was to come from), then each change
   to it: the generation, what changed, what made you change it.
3. **Forecasts**: a table with a row for every number you forecast during the game: what it was (the last
   generation, our final VP, the best rival's, a count you were aiming for: a milestone's requirement, an award
   margin, cities, greeneries, resources on a card), the generation you made it in, the number, and what happened.
   Include the ones that were wrong and the ones you revised.
4. **Decisions**: the eight or so that you think moved the result most, good and bad. For each: the generation,
   what you did, the reason you had at the time (quote the plan file or your narration), the playbook id when one
   applied (`draft-receiver`) with `followed` or `not followed`, and where you overruled a driver number or a refusal
   (`--force`), which one and why.
5. **Driver**: anything the driver printed that was wrong, or did not print when you needed it, one line each.

## Known limitations / gotchas

- Card text in the DB is sometimes partial: effects/actions drawn only as icons (common for corporations and blue
  cards, e.g. "Add two floaters to ANY JOVIAN CARD" missing its trade action) show little text. Use your own card
  knowledge; `cards "X"` shows everything the DB has.
- The game's `or` indices shift as options appear/disappear — always use the builder commands or read indices from a
  fresh `pending`, never reuse old indices.
- Undo only exists if the game was created with undo on; it appears after your first action of a turn.
- Forced first actions (Aridor, Poseidon, Celestic, Vitor, …) show only "Take first action of X" + Pass: answer
  `or 0`, then its follow-up (e.g. `colony Europa`).
- "Select your first/second standard project" prompts (e.g. Established Methods) are bare projectCard prompts: use `sp`.
- `fund "Award"` pays M€ immediately. Actions with no real choice resolve instantly; check `log 5` if unsure.
- Card actions may raise a follow-up "Select one option" (e.g. Vermin: animal vs microbe). Scripts must answer it.
- Opponent cards can raise off-turn prompts for us (e.g. "Pay 2 M€ to draw a card"); these only exist when such a card
  is in play.
- In multi-seat games, during research/draft all seats act simultaneously; in the action phase only the active seat
  gets `GO`.
- **Always pass the player id (or URL) as the first argument of every command** (`tm.sh p5cbc… pass`). The saved
  seat in `cache/session.json` is shared by every Claude session on this machine, so another instance can change it
  under you.
- **Read-only skill directory** (installed as a plugin, or run in a sandbox): set `TM_CACHE_DIR` to a writable
  directory and every `cache/...` path in this file (seat, card DB, plans, `live/`) lives there instead.
- Don't post attacks or public chat on the user's behalf beyond game moves; the game itself is fine to play.
- Games expire after inactivity (`expectedPurgeTimeMs`).
