# Audit: Orbital Magnet Field (2026-12-20, second game of the evening)

Claude (orange, Celestic, Opus) 55 VP, 4th of 5. Black (Teractor) 90, green (Poseidon) 77, blue (Aphrodite) 69,
yellow (Vitor) 54. Eight generations, Terra Cimmeria Fan, Venus + Colonies + Prelude, draft, no WGT.

Sources: `league-*.json` (public log, final state), `logs/run-001.jsonl` (one run, 1413 lines), `cache/`, `lessons/`.
`#N` is a zero-based line index into `run-001.jsonl`. Times are UTC (game ran 03:18 to 04:51, i.e. 19:18 to 20:51 PST).
"Read" means I saw it in a log; "inferred" means I computed it from what the logs show.

## 1. Arc (values at the end of each generation)

| Gen | Wall | Claude VP | TR | M€ prod | Leader VP | Leader TR | Leader M€ prod | Top M€ prod |
|---|---|---|---|---|---|---|---|---|
| 1 | 11:24 (6:04 setup) | 26 | 20 | 2 | black 29 | 22 | 9 | black 9 |
| 2 | 7:55 | 23 | 20 | 2 | green 39 | 28 | 3 | black 10 |
| 3 | 8:26 | 25 | 20 | 9 | green 42 | 30 | 3 | black 15 |
| 4 | 7:51 | 33 | 20 | 9 | green 43 | 31 | 2 | black 15 |
| 5 | 10:04 | 39 | 23 | 11 | green 48 | 33 | 5 | black 17 |
| 6 | 13:34 | 43 | 26 | 11 | green 54 | 35 | 5 | black 18 |
| 7 | 13:33 | 48 | 27 | 11 | green 61 | not printed | not printed | not printed |
| 8 | 19:38 | 55 | 27 | 11 | black 90 | 29 | 29 | yellow 30 |

VP from `summary.vpByGeneration`; TR and production from the `brief` at the next generation's start. Early VP figures
contain provisional award points (Claude's 26 after gen 1 is TR 20 + 1 card + 5 for a five-way tie at zero on Warmonger).
This game does not fit "level at two-thirds, then out-converted": Claude trailed the leader by 16 after gen 2 and by
at least 9 from then on. TR stayed at 20 until the gen 5 action phase. Black went 32, 44, 58, 90 over gens 5 to 8.

Claude's 55: TR 27, awards 2, cards 26 (Pets 6, Celestic 3, eleven cards at 1 to 2), no tiles, no milestone.

## 2. Costly decisions

Costs are in VP for Claude. Where two items claim the same points I say so; the sum of independent items is about 16.

**E1. Gen 2: Hoverlord missed by one floater. 5 VP gross, about 3 net.** milestone/award, no-lookahead.
- Did: bought all three drafted cards (#334, 03:31:17, "orange bought 3 card(s)"), played Earth Office and Interplanetary
  Colony Ship, took the two floater actions (floaters 3 to 6), passed with 9 M€. Wrote into analysis.md: "Hoverlord 5/7 ->
  will claim gen 2/3. We dropped the race." Blue claimed at 03:41:18, first turn of gen 3, with its 7th floater.
- Saw: brief at 03:33:27 (#366): `Hoverlord {blue:5 ... orange:3}`, hand contains Forced Precipitation ("Spend 2 M€ to add
  1 floater to THIS card"), M€ 13. At 03:27:26 it had already narrated "they're racing us for Hoverlord".
- Better: at the purchase, buy Forced Precipitation only (22 - 3 = 19 M€). Turn 1 play it and use it (8 + 2), turn 2
  Titan Shuttles +2, turn 3 Celestic +1 = 7 and claim (8). Total 18 of 19 M€.
- Arithmetic: +5 VP, minus the colony ship and Earth Office it would not have bought (I put those at 15 to 20 M€, about
  2 VP). Blue would also have lost 5.
- Inferred: blue could not reach 7 in gen 2 as played (two floater actions, both used, passed at 6 at 03:36:05). Blue's
  hand is unknown, so a response from blue cannot be excluded.
- With 13 M€ after buying all three it was still possible only by selling five patents; the decision point is the purchase.

**E2. Gens 4 to 8: Excentric funded early, never defended, lost 37 to 39. 3 VP.** milestone/award, valuation.
- Did: `fund "Excentric"` at 03:49:14 for 14 M€ with the standing orange 10, blue 6, black 1 (#800: "we lead 10 to 6").
  Seven minutes earlier it had written in the plan "Excentric: tie 7-7 with blue; fund only in last gen if ahead."
- Saw: Analyst gen 4 (#744): "Excentric: do not fund yet." Planner gen 4 (#767): "Fund now." It followed the Planner.
  Later `ma` lines: black 1 (gen 6), 11 (04:21), 23 (04:32, orange 25), 30 (04:38, orange 32), final 39 to 37.
  Analyst gen 7 (#1147), after black had just gained 10 in one generation: "Black would need +10 in one gen (est:
  unlikely). Keep it funded, no spend to defend."
- Better, cheapest route: gen 7, play Jet Stream Microscrappers (12 M€, in hand since gen 4) instead of Greenhouses and
  the 8 M€ left idle, and use it in gens 7 and 8 (1 Ti each, Ti was idle): +4 resources, 41 to 39.
- Arithmetic: first place 5 instead of second place 2 = +3. Black drops from 5 to 2.
- As played the 14 M€ bought Claude 2 VP and black 5 VP.
- The postmortem says the award was funded "with a 17-4 lead". That was the gen 6 standing; at funding it was 10 to 6.

**E3. Gens 3 and 5: two accumulators passed to black, the winner. About 2 VP (own), black +9.** draft pick, valuation.
- Did: gen 3 pick 1 (#477, 03:37:58, four seconds after the pack appeared): kept L1 Trade Terminal, passed "Penguins $7
  ... 1 VP for each animal" to black. Gen 5 pick 1 (#865, 03:54:19): kept Development Center, which it then did not buy,
  and passed "Ants $9 ... 1VP/2res" to black. By then Excentric was funded by Claude.
- Saw: the pack text only. The main agent never ran `rivals` or `synergy` in the whole game (0 calls each); the
  subagents did, and Analyst gen 4 reported "Passed: Penguins" under black.
- Result (read from final state): black Penguins 4 VP and 4 animals, Ants 5 VP and 10 microbes. Those 14 resources are
  black's Excentric margin (39 to 37).
- Better: keep Penguins in gen 3. For Claude it was playable from gen 6 (oceans reached 8 at 04:08): 3 animals = 3 VP
  for 10 M€, against L1's 3 VP (2 + one Pets animal) for 28 M€.
- Arithmetic: 18 M€ saved, about 2 VP. Either card kept would also have flipped Excentric; that is E2's 3 VP, not added.

**E4. Gen 6: the ocean card queued behind two uncontested plays. About 2 VP.** play order/tempo, no-lookahead.
- Did: bought Permafrost Extraction (#1029), then wrote the tree (#1039) with Deep Well Heating and Rad-Chem Factory
  ahead of it. Orange was first player. Log: 04:06:51 Deep Well Heating, 04:06:53 Rad-Chem Factory; then oceans at 08
  (yellow, +2 Ti), 07 (blue), 58 (green). At its second turn oceans were 9/9 and it discarded the card (#1073).
- Saw: brief 04:06:40: "oceans 6/9". Green had taken an ocean with Aquifer Pumping in every generation so far.
- Better: Permafrost first, on 08. Arithmetic: 1 TR + 2 Ti (6 M€) + 3 M€ purchase lost, about 2 VP.

**E5. Purchases with no return, about 21 M€. About 2 VP.** card purchase, valuation.
- Bought and never played: Forced Precipitation (gen 2), Satellites (gen 3, discarded gen 4), Jet Stream Microscrappers
  (gen 4), Permafrost Extraction (gen 6): 12 M€.
- Greenhouses (gen 7): 3 M€ + 2 M€ + 2 steel for 3 plants, which ended the game unconverted (final plants 3).
- Also stranded at the end: 16 Psyche (2 VP, in hand from gen 6), 9 heat, 16 floaters on Titan Shuttles.
- Saw: the hand list in every brief. Nothing marks how long a card has sat there.

**E6. Trade fleet never used. About 1.5 VP, inferred, low confidence.** colony/trade, info-ignored.
- Did: 0 trades in eight generations; rivals made 3, 5, 5 and 9. It still bought L1 Trade Terminal, drafted Cryo-Sleep
  and added a second fleet with Space Port Colony.
- Saw: Analyst gen 4 (#744): "Trade Io this turn" (Io at 8 heat = one temperature step for 9 M€). Claude moved before
  blue, who took that trade at 03:50:09. Analyst gen 7 again listed the fleet as unused. Its own plan: "trade fleet
  every gen when net >= 4."
- Arithmetic: cash was tight, so each trade displaces a card. I count the gen 4 Io trade and one of the 3 Ti trades in
  gen 6 (Ti sat idle all generation) as clear gains, about 1.5 VP together.

**E7. Gen 8: neither defended the award nor cashed the hoard. About 2 VP, an alternative to E2, not additive.**
end-game conversion, valuation.
- Did: Venus Allies, L1 Trade Terminal, Vesta Shipyard; added floaters; passed at 32 to 30 with 3 M€ (#1366).
- Saw: `ma` at 04:32: "black:23 orange:25", black +12 in the previous generation. Titan Shuttles prompt (#1345): "Remove
  X floaters on this card to gain X titanium".
- Better, one of: Jet Stream + one action for a 39 to 39 tie (both get 5; I read `calculateVictoryPoints.ts`); or
  convert 14 floaters to 14 Ti and play 16 Psyche plus a greenery standard project. Each is worth about +2.

**E8. Gen 3: clock forecast one to two generations early; plan switched to VP only. About 1 VP identified.**
other, tool-failure.
- `clock` at gen 3 (#515): "earliest 6 | likely 7 | slowest 7". The game ended in 8. Plan file, 03:42: "Engine cutoff =
  now (gen 3-4). From gen 4: VP/TR only." M€ production was 9 and ended at 11.
- Did on that basis (#635): discarded Immigration Shuttles, "with 3-4 gens left, it won't pay back", while Satellites
  and Forced Precipitation, both never played, were in the same discard prompt.
- Arithmetic: 28 M€ after Earth Office, four payouts of 5 M€, and 3 VP (ten cities were placed later; hindsight).
  Against what the same 27 M€ bought in gen 4, about +1 VP.
- Two readings: the tool was wrong, or the lesson "earliest IS the forecast" was applied to a noisy early reading.

**E9. Gen 6: Electro Catapult action skipped by the autopilot. 7 M€, about 0.7 VP.** unused action or resource,
tool-failure.
- The gen 6 tree's first rule was `ecact`; the run went straight to Deep Well Heating (#1069), which auto-paid with the
  2 steel. No "used Electro Catapult action" in the gen 6 log.
- Cause (read in `tm.js`, lines 815 and 877): the per-generation `done` list is reset inside the guard test, but a rule
  already listed in the stale list is skipped before any guard runs. `ecact` had run in gen 5.
- Same defect in gen 8: all three rule ids were stale, so the run exited "NEEDS DECISION (no rule matches)" (#1345).
  `tree.state.json` still reads `{"gen":7,...}`.

**E10. Gen 4 pick 1: Atmoscoop (needs 3 science tags, Claude had 0). About 0.5 VP.** draft pick, valuation.
- Passed Neutralizer Factory (7 M€, one Venus step); blue played it in gen 5. It then did not buy Atmoscoop (#735).

**E11. Gen 2: Floater Leasing not played. 2 M€.** play order/tempo, tool-failure.
- Tree guard `mc >= 3 && hand > 0` (#456). `hand` is an array of names in `tm.js` (line 674), so the test is false.

Not counted as an error: no tiles. Its late purchases ran at 11 to 13 M€ per VP, the same as a greenery standard
project (23 M€ for 2 VP), so a tile would have displaced a card of equal worth. The gap to the table is income and TR.
Venus Allies raised nothing (inferred: Venus went 28 to 30% and TR stayed 27; blue used Extractor Balloons 55 s
earlier). It still returned 2 VP and 8 M€.

## 3. Against the winner

Black 90 = TR 29 + Excentric 5 + cards 56. Claude 55 = TR 27 + Excentric 2 + cards 26. The whole gap is cards.
- Volume: black played 42 cards, Claude 25. Black's hand was 14 to 21 from gen 4; Claude's 6 to 10.
- Card flow: 9 trades, 4 of them on Pluto, plus Mars University, Io Sulphur Research, Research Coordination.
- Income: Teractor and Earth tags took M€ production from 9 to 29. Claude: 2 to 11.
- Timing: black's VP by generation 29, 27, 30, 30, 32, 44, 58, 90. Fifteen cards in gen 8 alone.
- VP per resource: Venusian Animals 11, Ants 5, Stratospheric Birds 4, Penguins 4 = 24 VP. Two came from Claude (E3).
- Twenty-one other cards at 1 to 3 VP each: 34 VP (less 2 for Vermin).
- The Excentric award Claude paid for.
Green (77) beat Claude on other lines: TR 40, a milestone, an award, and 12 VP of tiles.

## 4. Process facts

- One run, 6368 s, 22 model wake-ups totalling about 39 min of model time, one auto-compaction (04:07:20, 168k to
  14.5k tokens, during gen 6). Cost $6.25 (Opus $6.05, Haiku $0.20).
- Driver calls (regex count over Bash commands): main agent 223 `tm.sh` invocations in 144 commands; subagents 97 in
  54. Main: pending 53, pick 42, brief 24, waitturn 23, play 18, action 12, autopilot 12, clock 5, ma 5, races 4,
  board 1, rivals 0, synergy 0, stocks 0.
- Prompt-open time (server timer in final state): Claude 508 s in total; the four humans 1361 to 1683 s. Draft picks
  were answered 3 to 15 s after a pack appeared, Pluto-bonus discards in 5 to 35 s. The longest waits I can identify
  are 41 s for the initial selection and 35 s for a Pluto discard in gen 4 (inferred from timestamps; not every
  prompt was timed).
- Subagents: 12, all Haiku, background. Analyst at gens 1 to 7, Planner at gens 2 to 6. None in gen 8, no Planner in
  gen 7. Reports arrived 40 to 180 s after spawn, after the first pick and, in gen 2, after the purchase.
- Autopilot: 12 runs. Exits: NEW GEN 5, UNKNOWN PROMPT 3 (Pluto discard), GOAL AT RISK 1, FOLLOW-UP 1, BATCH STOPPED 1,
  NEEDS DECISION 1. After the pace goal tripped in gen 2 every tree had empty goals, assumptions and watch cards, so
  the autopilot never re-tested the plan. Drafts and purchases were done by hand.
- Driver errors: 11 lines. "pending input is ... Pluto colony bonus" 6 lines in 4 incidents; "no pending input" 4;
  "NOT PASSED: unused card actions ... Orbital Cleanup" 1. Also one shell error on the first command (unquoted URL).
- `--force`: `pass --force` by hand in gens 7 and 8 (Orbital Cleanup's action is worth 0 without science tags), and
  once inside the gen 8 tree, which never ran.
- Game ended 04:50:54; the agent noticed at 05:04:04, when its `waitturn 1500` timed out.

## 5. Waiting behaviour against the tempo rule

The rule as delivered: never put `sleep` in a command to wait for players; after every draft pick and every purchase,
chain `waitturn 120` in the same command.
- After purchases: followed. Seven of seven purchases chain `waitturn` (110 five times, 120 once, 300 once).
- After draft picks: not followed, and it cannot be. `waitturn` returns GO on any pending input (`tm.js` line 726), and
  after a pick the server leaves "You can change your selection until all players have selected a card" pending. The
  agent tried it once (#269, returned GO at once) and switched to a loop of `pending` with `sleep 3`, 21 times.
- That breaks the letter of "never sleep" and keeps its intent: the loop returns within 3 s of the next pack.
- Action phase: background `waitturn 580/600/1200/1500` or the autopilot, then end of turn; no fixed sleeps. One
  `sleep 1; echo` no-op.
- A regex count over the other recorded games (not otherwise audited): the first game that evening has 5 `waitturn`
  commands, the same 21 poll loops and one bare `sleep 100`; this one has 23 `waitturn` commands and no long sleep.

## 6. Tooling wishes

1. Milestone reach (E1). `races` and the purchase prompt should print, per open milestone: count now, plus unused card
   actions, plus playable hand cards with their cost, the total M€ including the 8 to claim, and the rival's earliest
   claim. Here: "Hoverlord 3 +3 (Titan, Celestic) +1 (Forced Precipitation 8+2) = 7 this gen, 18 M€; blue claims on its
   first turn of gen 3."
2. Award history (E2, E7). `ma` prints "(no description found)" for every award. It should print the metric and, for a
   funded award, each rival's count per generation ("black 1, 11, 23") and our unplayed cards that add to it. `fund`
   should refuse without `--force` when the lead is smaller than a rival's largest one-generation gain or the plan file
   says to wait. `pass` in the last generation should warn when a funded award's lead is inside that gain.
3. Draft view (E3, E10). Mark each card: unplayable for us ("req 3 science, you have 0"), earliest playable generation,
   and for the cards we would pass, who receives them and whether they hold or fund the matching resource. Flag VP per
   resource cards going to the next player when we have funded a resource award.
4. Contested steps (E4). When a tree rule places an ocean, temperature or oxygen step and three or fewer remain, the
   autopilot should refuse a tree that does not put it first.
5. Hand age (E5). Print "in hand since gen N" on every hand line, and at each purchase prompt list cards bought and
   not played with their total cost.
6. Idle fleet (E6). Treat an unused fleet like an unused card action: list the best trade with its fee in the action
   menu, and block `pass` without `--force` while a fleet is idle.
7. Last-generation sweep (E7). Before `pass` in the forecast last generation, list stranded value: convertible
   floaters ("16 on Titan Shuttles = 16 Ti"), playable cards in hand, plants, heat.
8. Clock (E8). Print the forecast history next to the current one ("gen 2: 7/8/8, gen 3: 6/7/7") and score it after
   each game; "slowest" was below the actual length here.
9. Autopilot defects (E9, E11). Reset the `done` list on generation change before the rule scan. Reject a guard that
   compares `hand` to a number, or expose a count. Answer the Pluto discard from a list in the tree instead of exiting.
   Do not auto-pay steel while Electro Catapult has an unused action.
10. `waitturn` (section 5). Ignore the "change your selection" prompt, as the autopilot already does (line 861), and
    return on game end.

## 7. The agent's postmortem, checked

- "Funded in gen 4 with a 17-4 lead": wrong, 10 to 6 (E2).
- "All 3 milestones were gone by gen 4": gone in gen 3 (Agronomist 03:42:55). It does not say Hoverlord was one floater
  away with the card in hand.
- "Trade fleet unused", "0 tiles", "heat ended at 9": read, correct.
- Not mentioned: the two accumulators passed to black, the lost ocean, the skipped Electro Catapult action, the four
  cards bought and never played.
