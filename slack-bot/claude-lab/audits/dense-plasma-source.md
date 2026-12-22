# Audit: Dense Plasma Source (2026-12-13)

Claude (orange, CrediCor; preludes Io Research Outpost + Mining Operations) finished 3rd of 4 with 72.
Yellow (Saturn Systems) 85, blue (EcoTec) 73, black (Morning Star Inc.) 67. Nine generations, Amazonis,
Venus + Colonies + Prelude 1/2, draft, random milestones and awards.

Sources: `league-*.json`, `logs/run-001.jsonl` (`#N` is its line number, times UTC), `cache/`, `lessons/`.
"(est)" marks arithmetic on a counterfactual, "(inferred)" a fact not read directly. Thinking blocks in
the transcript are empty, so the agent's reasons are known only where it narrated them.

## 1. Arc (end of each generation)

| Gen | Claude VP | TR | M€ prod | St/Ti prod | M€ left at pass | Leader VP | Leader TR | Leader M€ prod |
|---|---|---|---|---|---|---|---|---|
| 1 | 23 | 21 | -1 | 3/1 | 28 | black 25 | 22 | +1 |
| 2 | 26 | 21 | +2 | 3/3 | 4 | three-way 26 | 21-23 | +3/+4 |
| 3 | 28 | 23 | +4 | 3/3 | 4 | yellow, blue 30 | 21 / 22 | +8 / -3 |
| 4 | 31 | 23 | +5 | 3/3 | 4 | yellow 37 | 21 | +22 |
| 5 | 32 | 23 | +7 | 3/3 | 5 | yellow 44 | 21 | +24 |
| 6 | 45 | 27 | +9 | 3/3 | 6 | yellow 48 | 22 | +30 |
| 7 | 54 | 31 | +10 | 3/3 | 10 | yellow 54 | 23 | +32 |
| 8 | 63 | 34 | +14 | 3/4 | 0 | yellow 65 | 26 | +36 |
| 9 | 72 | 37 | +15 | 3/4 | 6 | yellow 85 | 28 | +42 |

VP gained per generation: Claude 3, 3, 2, 3, 1, 13, 9, 9, 9. Yellow 3, 3, 4, 7, 7, 4, 6, 11, 20.
Blue's last generation was +17, black's +12. Claude was level with the leader after generations 7 and 8
and lost 11 points to yellow, 8 to blue, in generation 9 alone. Global steps closed per generation:
0, 0, 2, 4, 1, 3, 3, 13, 16. The table accelerated fourfold in generation 8, and the forecast did not.

Final split, Claude vs yellow: TR 37 vs 28, milestones 0 vs 5, awards 2 vs 5, tiles 6 vs 0, cards 27 vs 47.
Against blue (one point ahead): TR 37 vs 39, milestones 0 vs 5, awards 2 vs 5, tiles 6 vs 13, cards 27 vs 11.

## 2. Costly decisions and omissions

Ordered by estimated cost in Claude's own VP. They sum to about 12 (gap: 13 to yellow, 1 to blue) but share cash, so they do not simply add.

**E1. Gambler milestone never priced. Gens 4-5. About 3 VP (5 gross; net 1 to 5).**
- Did: nothing. Milestones went to blue (C. Forester, gen 2), yellow (Tactician, gen 5, 19:03:40) and
  black (Planner, first action of gen 6, 19:11:30). Claude chased Builder and stood at 6 of 8.
- Saw: `ma` at 18:15:32 printed `Gambler: Fund 2 awards`; `races` printed `Gambler (need 2): ... 0 (-2)`
  every generation with 0/3 awards funded and `next costs 8 M€`. Every Analyst report filed it as
  "nobody close" or "all 0", i.e. as a race, not a purchase.
- Better: fund two awards (8 + 14) and claim (8) = 30 M€ for 5 VP, in gen 5 before the third slot
  went. Claude had 32 M€ at the gen-5 research phase (#458).
- Cost: +5 VP, minus about 30 M€ of the game's weakest later spending (Community Services, Technology
  Demonstration, GHG Bacteria, Atalanta Lab, Search For Life: about 3 VP) = +2 to +3 (est). It also
  takes two of three award slots, so blue's Thermalist and yellow's Constructor could not both be funded.
- Builder itself was not reachable: see "Postmortem claims checked".
- Category: milestone/award. Cause: valuation (shown, read as a race).

**E2. Io trade at the top of its track not taken. Gen 3. About 2 VP.**
- Did: `play "Spin-Inducing Asteroid" '{"titanium":3,"megacredits":7}'` then Hermetic Order (#305), passed
  with 4 M€. Fleet idle; it stayed idle for generations 2 to 9.
- Saw: Io `trade heat 13` in the gen-3 brief; the Analyst report delivered at 18:33:04 said
  "Action: Io trade (3 Ti, fleet free) before any marginal play". Claude acted at 18:34:02, first in turn order.
- Better: `trade "Io" titanium` (13 heat = 1 temperature step + 5 heat), Spin-Inducing Asteroid paid with
  16 of 21 M€, Hermetic Order later or never. Blue took the same 13 heat one generation later.
- Cost: +1 TR from gen 3 (1 VP and 6 M€ of income) and 5 heat that completes one more step by the end
  (heat left at the last turn was 3) = +2 VP, against Hermetic Order's net +2 M€ (est).
- Category: colony/trade. Cause: info-ignored (also checklist item 6, "trade fleet every gen").

**E3. Imported Hydrogen held from gen 3 to the end, never played. About 2 VP.**
- Did: drew it in gen 3 (Venus 8% bonus or Sponsored Academies; inferred from the hand at #349), kept it
  six generations. In gen 8 the last 19 M€ went to Technology Demonstration, a Search For Life reveal
  and Community Services (#887, #910).
- Saw: `stocks` listed it as a titanium sink every generation; hand shown at #829, #1026, #1052.
- Better: in gen 8 after Towing A Comet (32 M€, 3 plants): Imported Hydrogen 16 M€ on a two-plant ocean
  spot (38 or 52, both listed at #877) gives ocean TR and 3 + 2 plants = 8 plants = a second greenery
  next to the city at 49.
- Cost: ocean TR 1 + greenery 1 TR + 1 VP + 1 city VP = 4, minus Community Services' 1 VP and one
  oxygen TR lost later because oxygen maxes a step earlier = +2 (est).
- Category: unused action or resource. Cause: no-lookahead (horizon believed 2 gens longer; see E7).

**E4. Luna Metropolis passed to Saturn Systems for Hermetic Order of Mars. Gen 2, pick 1. About 1.5 VP own.**
- Did: `pick "Hermetic Order of Mars"` at 18:28:05 (#145), four seconds after the pack appeared and
  before the gen-2 Analyst started.
- Saw: card text only: `Luna Metropolis $21 [city,space,earth] 2VP`, "M€ production 1 step for each Earth tag".
- Better: Luna Metropolis. For Claude: 17 M€ net of the rebate, titanium-payable, +3 M€ production
  (two Earth tags with Advertising, plus Advertising's trigger), 2 VP. Hermetic Order gave +2 M€
  production and 0 M€ (no tiles yet).
- Cost: +2 VP for about 7 M€ more = +1.5 (est). Yellow played it in gen 4 for 17 M€: 2 VP and
  +6 M€ production (30 M€ by the end), so the swing against the winner is about 5.
- Category: draft pick. Cause: valuation.

**E5. Steel income with no sink: 10 steel at the last pass, 13 at the end. About 1.5 VP (inferred).**
- Did: took Mining Operations (2 steel production + 4 steel) with House Printing: 3 steel a generation.
  40 steel received, 27 spent. The driver printed `steel N NO SINK !!` 25 times in the main transcript.
- Saw at setup: three building cards among ten offered (House Printing, Jovian Embassy, Gyropolis).
  Later packs offered no building card with VP that Claude could play, except Teslaract in the same
  pack as Large Convoy (gen 9) and Great Dam (gen 5 pick 2, needs 4 oceans, passed for Industrial Center).
- Better: Biofuels as second prelude (10 plants and 8 energy over the game), or Great Dam as the late sink.
- Cost: half of Mining Operations' 20 steel was used. Biofuels about 4 VP against about 2.5 (est, rough).
- Category: corporation/prelude choice. Cause: valuation. Low confidence: mostly card pool.

**E6. Last-generation money went to a 2-VP chain while an Io trade and Tundra Farming sat unused. Gen 9. About 1 VP.**
- Did: with 24 M€ after the greenery: GHG Producing Bacteria 8 (for a third science tag), Atalanta
  Planitia Lab 10 (2 VP), Red Ships 2, a Search For Life reveal 1 (#1031-#1057). Passed with 6 M€
  holding Tundra Farming, Imported Hydrogen, Venus Soils, Quantum Extractor, Urbanized Area.
- Saw: Io `trade heat 8` (heat was 3 after converting); Tundra Farming 16 M€, 2 VP, playable since its
  own heat conversion took temperature to -6; `13 global steps left` at #1026.
- Better: Io trade 9 M€ (11 heat, +1 TR; yellow took it at 19:40:53, after Claude's second turn),
  then Tundra Farming 16 = 3 VP for 25 M€ instead of 2 VP for 21.
- Cost: +1 VP (est). The narration after passing: "Gen 10 draft: hunting VP cards" (#1083).
- Category: end-game conversion. Cause: tool-failure (clock said "likely 10") plus info-ignored.

**E7. Game-length forecast: own prior of 9 overwritten with the clock's 11. Gens 2-9. Root cause of E3 and E6; no separate VP.**
- Did: the plan written at 18:21 said "last gen ~9 (range 8-10)". At 18:30:08 (#224) it ran
  `sed ... 's/^Forecast: .*/Forecast: last gen ~11 (range 10-12). Engine cutoff gen 7./'`.
- Saw: `clock` "likely" by generation start: 12, 13, 13, 11, 12, 11, 11, 10. Actual: 9. The tool
  states "Production growth and our own plays are not modelled: err early". The gen-8 Analyst wrote
  "4 gens left including this one. Plan on 11"; the gen-9 Analyst wrote "Keep 23 M€ per greenery SP
  for the last two gens".
- Better: at gen-9 start: 16 steps left, 13 closed the generation before, rivals holding 152 M€,
  33 cards, 18 heat and 14 plants. Treat the "earliest 9" line as the forecast.
- Category: time/process. Cause: tool-failure.

**E8. Tundra Farming drafted over Subterranean Reservoir. Gen 8, pick 2. About 0.5 VP.**
- Did: `pick "Tundra Farming"` (#836; needs -6 °C, temperature was -14), bought for 3 M€, never played.
- Better: Subterranean Reservoir (11 M€, ocean = 1 TR at once). Yellow played it the same generation.
- Cost: 3 M€ and a pick; own gain about 0.5 VP (est), yellow -1 TR.
- Category: draft pick. Cause: info-ignored (lessons: "Unplayed cards are pure loss", requirement-gated cards late).

**E9. Search For Life: 9 M€ for three reveals. Gens 7-9. About 0.5 VP.**
- Did: bought and played it (6 M€) and paid three reveals; all missed.
- Arithmetic: 29 of 410 project cards carry a microbe tag (7%); three reveals hit 20% of the time;
  0.6 VP expected for 9 M€, about 15 M€ per VP against about 8 elsewhere. Its science tag did unlock Atalanta Lab.
- Category: card purchase. Cause: valuation.

**E10. Draft picks made before the Analyst reports. Every generation. Enabled E4; no separate VP.**
- Did: launched the Analyst at each generation start and picked 2 to 5 s after each pack appeared.
  The Analyst took 25 to 103 s. In gens 2, 8 and 9 all three picks and the purchase were done before
  its report arrived; the first pick preceded it every generation. The gen-3 hunt named a pick
  (Cutting Edge Technology) 76 s after the pick was made.
- Claude used 6.7 minutes of game clock in total; the humans used 20 to 51. There was room to wait.
- Category: time/process. Cause: no-lookahead.

**E11. Final pass chained blind to the wait. Gen 9. 0 VP here, a hazard elsewhere.**
- Did: `waitturn 900 | tail -1; pass | tail -1` (#1074, passed 19:46:25) after reading only line 3 of
  the brief (`sed -n '3p'`, #1067), which drops the header that carries the steps left.
- State at that moment (from the public log): 1 global step left. By then only 6 M€ remained, so
  nothing was lost; the allocation at 19:40-19:43 was the costly part (E6).
- 202 of 232 driver commands in the main transcript were piped through `tail`, `head`, `grep` or `sed`;
  15 Bash calls chained a wait directly to a game action.
- Category: time/process. Cause: info-ignored (the driver printed it; the agent's own filter dropped it).

### Postmortem claims checked (`lessons/lessons-log.md`, entry of 2026-12-13)
- "Builder lost by one gen ... buy/draft the missing tags the gen before": not supported. Building
  cards Claude could have had and played by the end of gen 5: its six plus Meltworks (drafted gen 4,
  not bought). That is 7 of 8. Black was first player in gen 6 and claimed at once with 12 + 4 cards.
  The only milestone in reach was Gambler (E1), which the postmortem does not mention.
- "13 steel unspent": true after final production; 10 at the last pass.
- "Clock said earliest 9, likely 10 at gen 9 start": true (#937).
- "5 playable cards" at the end: two were not playable (Urbanized Area needs energy production;
  Quantum Extractor gives no VP), and with 6 M€ none was affordable.
- Not mentioned: the idle fleet, Imported Hydrogen, Luna Metropolis, the overwritten forecast.

## 3. Against the winner

Yellow scored 85 with TR 28. Where its points came from that Claude's did not:
- **Cards, 47 vs 27.** 22 scoring cards. Two accumulators run every generation from gen 2 and gen 5
  (Jovian Lanterns 10, Stratopolis 4), Earth Elevator 4, Dawn City 3, and eighteen 1-2 VP cards.
  Yellow played 15 cards in gens 8-9 (Claude 8), many at a discount: Stanford Torus cost it 4 M€ for 2 VP.
- **Income, M€ production 42 vs 15**, already +22 after gen 4. Earth-tag payoffs (Luna Metropolis +6,
  Miranda Resort +6, Lunar Exports +5, Cartel +4) and Saturn Systems: 11 Jovian tags at the table, 7 of
  them Claude's, and those 7 paid yellow 34 M€ over the game. Not avoidable once the corporations were revealed
  without abandoning 14 VP of Jovian scoring.
- **Milestone and award, 10 vs 2.** Tactician in gen 5; Constructor funded by itself in gen 9 for 14 M€.
- **Last generation, +20 vs +9.** 65 M€ and 13 cards in hand entering gen 9, 12 patents sold at the
  end. Claude entered with 48 M€ and 3 cards.
- **Fleet.** 8 trades (black 5, blue 3, Claude 1).
- **Claude's leftovers.** Eight cards yellow played were passed to it by Claude: Luna Metropolis,
  Solarnet, Media Group, Stanford Torus, Microgravity Nutrition, Predators, Subterranean Reservoir,
  Fueled Generators. 8 card VP, 1 TR, +6 M€ production. Two were real choices (E4, E8); Stanford Torus
  (gen 6, passed for Soil Factory) was neutral for Claude and 2 VP for yellow.

Blue beat Claude by one point with C. Forester (gen 2), Thermalist funded by itself for 8 M€, five
greeneries and two cities worth 8.

## 4. What it did better than a losing agent (keep)

- **One scoring plan, held from the first minute.** Io Mining Industries and Ganymede Colony scored 7
  each on 7 Jovian tags; later Jovian cards were priced at 3 VP for 13 M€ (Saturn Surfing, Asteroid
  Mining Consortium). Ganymede Colony was held until gen 6, when the money was no longer needed for income.
- **Corporation used every time.** Eight rebates (32 M€). Advertising, 7 M€ all-in, triggered seven
  times: +7 M€ production. Advertising was played before Io Mining Industries in the same turn.
- **No idle cash or titanium.** M€ at pass: 28 (saving for a 41 M€ card), 4, 4, 4, 5, 6, 10, 0, 6.
  Titanium ended every generation but one at 0. The earlier lessons log records cash idle for six generations.
- **Cheap, uncontested TR.** Seven of the fifteen Venus steps plus the 16% bonus: 8 TR for 61 M€
  net, 36 of it paid in titanium. Final TR 37, second at the table.
- **Tiles as a cluster.** City by gen 5 on the Analyst's spot (49); all three greeneries adjacent:
  3 TR + 3 + 3 VP. Plants and heat converted on the turn they reached 8.
- **Kept pace late.** +40 VP in gens 6-9 against yellow +41, blue +37, black +34. The deficit is
  generations 1-5 (milestones, income) and generation 9.
- **Clean operation.** No rejected moves, no stalls, answers in 2 s, 6.7 minutes of clock, $4.50.
  The `pass` guard fired twice and was handled correctly both times.
- **Special Design** to play Methane From Titan at 1% oxygen two generations early; the gen-1 Ceres
  trade (9 M€ for 8 steel, spent the same generation).

## 5. Process facts

- Run: 18:15:22-19:57 UTC, 6148 s, one session, $4.50 (Opus $4.39, Haiku subagents $0.11).
- Driver calls: 234 `tm.sh` invocations written by the main agent in 110 Bash calls (polling loops
  counted once), 33 by subagents. By generation: 31, 19, 16, 21, 23, 28, 25, 29, 38.
  Main subcommands: pending 43, waitturn 41, pick 34, brief 33, play 26, pass 11, log 9, action 8,
  races 4, clock 2, trade 1, stocks 0.
- Wall time per generation (minutes): 12.7, 3.7, 5.2, 12.5, 18.3, 9.3, 6.0, 13.0, 15.3.
- Prompts open: server clock 403 s for Claude (blue 1324, yellow 1210, black 3045). In the action phase
  it moved a median 2 s (max 20 s, n = 35) after the previous player's last log line. Setup choice
  submitted 41 s after the first brief, before the first Analyst returned.
- Subagents: 9, all "Analyst" (general-purpose, Haiku), one at each generation start, 25-103 s each.
  No Planner was spawned (its prompt file was written and never used). `analysis.md` and the plan file
  were last written in gen 2.
- Driver errors: one shell error at 18:15:25 (unquoted URL, zsh glob). `NOT PASSED` twice: gen 7
  (Industrial Center, forced through, correctly) and gen 9 (Saturn Surfing, action then taken).
  `--force`: three passes (gens 5, 7, 8), skipping card actions not worth their cost. Subagents:
  two `unknown command` errors (gen 8), one shell error (gen 9).
- Autopilot: not used (`autogo`, `go.json`, `tree.json` never touched).
- The game ended at 19:51:20; a `waitturn 1200` ran to its 600 s limit and the end was noticed at 19:56:35.
  `supervisor.out` records `run-seat.sh: line 149: waitturn: command not found` (runner, not the agent).

## 6. Tooling wishes

- **E1.** `races` and `ma` should separate purchasable milestones from threshold ones and price them:
  `Gambler: BUYABLE 30 M€ (fund 8 + 14, claim 8) = 5 VP + award VP; you have 32; 1 slot left`. With one
  slot left, print who takes it and when: `black Planner 12 + up to 4 buys = claimable at its next action;
  your Builder 6/8 needs gen 6: unreachable`.
- **E2.** Put the fleet in STOCK ALERTS: `fleet 1 IDLE: Io 13 heat (track max) = 1 TR + 5 heat for
  3 Ti`. `pass` should refuse, as it does for unused card actions, while a trade is worth its fee plus 4 M€.
- **E3.** At each generation start and on `pass`, list cards held two or more generations that are
  playable now, with age and yield: `HELD 5 gens: Imported Hydrogen 16 (5 Ti pays 15): ocean TR + 3 plants
  -> 8 plants`. Refuse `pass` in the last two forecast generations while such a card is affordable.
- **E4, E8.** The draft view should print one computed line per card with the seat's own engine applied:
  `net 17 after rebate, Ti-payable, +3 M€ prod (2 Earth + Advertising), 2 VP`; `req temp >= -6: now -14,
  4 steps, playable gen 9 of forecast 9-11`; and what the receiving seat does with it:
  `-> yellow (Saturn Systems, 2 Earth tags)`.
- **E5.** At setup, print resource income against sinks on offer: `steel +2/gen: 3 building cards in the
  10 offered, 44 M€ printed`. In the draft view mark sinks: `STEEL SINK: pays 7 of 10 idle steel, 1 VP`.
- **E6, E7.** `clock` should use the measured pace (steps closed in each past generation) and rivals'
  hands, plants, heat and steel alongside SP cash, and should print a verdict, not three numbers:
  `LAST GEN LIKELY: 16 steps left, 13 closed last gen, table holds 200 M€`. In that state the turn brief
  should switch to a conversion list (every M€, titanium, heat, plant and trade with its VP), and `pass`
  should refuse while one is affordable. The plan file should keep the forecast history, so a prior of 9
  is not silently replaced by 11.
- **E9.** For draw-and-check cards print the odds: `Search For Life: 7% per reveal; 3 reveals = 20% of
  3 VP = 0.6 VP for 9 M€`.
- **E10.** On the first draft prompt of a generation, print `ANALYST RUNNING (started 2 s ago)` and have
  `pick` wait for the report or 45 s, whichever is first. Print the previous hunt list above the pack.
- **E11.** Make the last line of `waitturn`, `play` and `pass` output the one-line state
  (`GEN 9 | 1 step left | M€ 6 St 10 | hand 5`), so `| tail -1` keeps it. `pass` should refuse at 3 or
  fewer steps left unless given `--final`.
