# Audit: Rarefied Neutron Signal (2026-12-06)

Claude (orange, PolderTECH Dutch + Biosphere Support + Colony Trade Hub) finished 4th of 4 with 70 VP
against 82 (yellow, Teractor), 81 (black, Spire), 80 (blue, Sagitta). Nine generations, 63 minutes.

Sources: the public game log (`league-…json`), the run transcript (`logs/run-001.jsonl`, line numbers
given as `#n`), `cache/`, `lessons/`, and the server source for card and milestone texts. Times are UTC
as logged. Every "better play" below is arithmetic on the recorded state, not a replay: rivals'
responses are not modelled. Items marked *inferred* rest on a reconstruction rather than on a line I read.

## Verdict on the placing

Ties are broken on M€ (blue ended with 64, black 53, Claude 44), so Claude needed a net swing of 11
against blue, 12 against black, 13 against yellow.

- **No single in-game decision was worth that.** The largest tactical items are 2 to 3 VP each.
  Own-side gains I can defend sum to about +6 (gen 6 purchases +3, Magnetic Shield +2 net, gen 9
  greenery +1); rival-side, the gen 4 draft pick was worth 1 to 5 off blue and a gen 8 pick 1 more.
  All of them together give Claude about 76 against blue at 74 to 78: third place only in the best case.
- **One setup decision probably was enough, and it is the least certain item** (*inferred*). The
  opening ten cards held two of the four power tags V. Electrician needs; both were discarded 29
  seconds into the game. With them kept, the power tags that later appeared (Power Plant in gen 1,
  Power Infrastructure in the gen 4 draft) put Claude at 4 on its first turn of gen 4, 16 seconds
  of game time before blue claimed that milestone. That is +5 for Claude and −5 for blue, which alone
  is 75 to 75 with blue ahead on M€; the same cards give 4 energy a generation for the trade fleet
  that otherwise sat idle. Likely third, not provable.
- The shape of the loss: Claude led or tied for the lead through gen 6, was 2 behind after gen 7, and
  scored +16 in the last two generations against +26, +30 and +34. Its M€ production stood at +8 from
  gen 3 to gen 7 while yellow's went from +12 to +34.

## 1. Arc (state at the end of each generation)

| Gen | Claude VP / TR / M€ prod | Yellow (winner) VP / TR / M€ prod | Table leader | Claude rank |
|---|---|---|---|---|
| 1 | 26 / 22 / +0 | 21 / 21 / +6 | Claude 26 | 1 |
| 2 | 28 / 22 / +4 | 23 / 22 / +12 | Claude 28 | 1 |
| 3 | 33 / 23 / +8 | 25 / 23 / +12 | Claude 33 | 1 |
| 4 | 34 / 24 / +8 | 32 / 24 / +15 | blue 35 | 2 |
| 5 | 41 / 27 / +8 | 36 / 28 / +18 | Claude, blue 41 | 1= |
| 6 | 47 / 27 / +8 | 43 / 32 / +27 | Claude 47 | 1 |
| 7 | 54 / 30 / +9 | 56 / 38 / +34 | yellow 56 | 2 |
| 8 | 57 / 31 / +13 | 67 / 40 / +40 | yellow 67 | 3 |
| 9 | 70 / 31 / +13 | 82 / 44 / +41 | yellow 82 | 4 |

VP is `vpByGeneration`; TR and production are from the driver's `brief` at the next research phase.
Claude's 47 after gen 6 includes the 5 for Urbanist, funded that generation. Cash at research, gens
2 to 9: Claude 29, 37, 31, 35, 37, 35, 41, 44; yellow 29, 35, 54, 55, 58, 61, 79, 84. Claude spent to
between 0 and 11 M€ every generation, so the problem was never unspent cash.

## 2. Costly decisions

Ordered by estimated cost. "Cost" is VP for Claude unless it says "off blue".

**E1. Setup (gen 1): both power-tag cards discarded; plan named a milestone it held 1/4 of.** *Inferred.*
- Did: `initial '{"corp":"PolderTECH Dutch","preludes":["Biosphere Support","Colony Trade Hub"],
  "projects":["Trans-Neptune Probe","Aqueduct Systems"]}'` at 23:59:32, 29 s after the first `brief`
  (#26). Plan file: "Milestones: Agronomist (4 plant tags) primary; Terran (5 earth) secondary".
- Could see: `ma` listed "V. Electrician: Have 4 power tags in play" (#12); the offered ten included
  Giant Space Mirror $17 [power,space] (+3 energy production) and Power Supply Consortium $5 [power]
  (#9). It held one plant tag (Biosphere Support) and no plant card. Colony Trade Hub's 2 titanium
  pay 6 of the Mirror's 17. The first Analyst was spawned after the choice (00:01:35), although the
  skill's start gate puts it before; the other three seats took until 00:02:53.
- Better: keep Giant Space Mirror and Power Supply Consortium (6 M€). Power Plant arrived through
  Aqueduct Systems in gen 1; Teslaract [power] was in gen 3 pack 1; Power Infrastructure [power] in
  gen 4 pack 2. Mirror + Power Plant + Consortium + Power Infrastructure is 4 tags for 30 M€ of plays
  plus the 8 M€ claim, on Claude's gen 4 turn at 00:16:34; blue claimed at 00:16:50.
- Cost: 5 (milestone), and 5 off blue, who would have had none. Displaced plays (Trans-Neptune Probe,
  the Aquifer Pumping card) cost 1 to 3 back; 4 energy a generation funds a trade every generation.
- Category: card purchase (initial keep). Cause: info-ignored. Caveat: at setup only two of the four
  tags were in view; the other two are known from what came later.

**E2. Gen 6: House Printing and Urban Decomposers instead of a Greenery standard project.**
- Did: bought and played both (13 + 9 = 22 M€) for 1 VP, +1 steel production and +1 plant production.
  The steel production paid 2 steel into later plays; Claude ended with 4 steel unspent.
- Could see: its own plan file (gen 4): "Outlets: Aquifer Pumping ocean 8MC/TR … greenery SP 23";
  oxygen at 8% with 6 steps left; space 28 open next to its city 36 and ocean 37.
- Better: Greenery SP on 28 for 23 M€ (2 back for the ocean): +1 TR, +1 VP, +1 for city 36, and
  PolderTECH's bonus plant. 3 VP against 1. Contractor still holds at 11 building tags against 10.
- Cost: 2. Category: card purchase. Cause: valuation.

**E3. Gen 6: Rotator Impacts bought and played, never activated; Aquifer Pumping left idle.**
- Did: `pick "House Printing" "Rotator Impacts" "Urban Decomposers"`, then `play "Rotator Impacts"`
  (3 + 6 M€). The game log has no "orange used Rotator Impacts action" line in gens 6 to 9. The trees
  for gens 6 to 8 put the `rot` rule last behind `mc >= 6`, and cash was always gone by then.
- Could see: Aquifer Pumping in its tableau (8 M€: ocean, +1 TR, placement bonus, +1 energy from
  the corporation), 4 oceans left. The card was used in gens 4 and 7 only, of the four generations it
  could have been; yellow's Ice Asteroid and Aquifer SP took the rest.
- Better: the Aquifer action that turn (Claude was first player, oceans at 5/9): +1 TR and 2 plants
  for 8 M€ against 9 M€ for nothing. Urbanist 8 + Aquifer 8 + Greenery SP 23 = 39 fits the 41 M€ it
  had with the Luna bonus and the ocean refund.
- Cost: 1. Category: unused action or resource. Cause: valuation. This is checklist item 6 in its own
  lessons file ("a card we draft, buy and play and then never activate"), repeated.

**E4. Gen 4 draft, pick 2: took Artificial Lake, passed blue the card that completed V. Electrician.**
- Did: `pick "Artificial Lake"` at 00:15:05, six seconds after the pack appeared, passing Heat
  Trappers [power] and Power Infrastructure [power] to blue. Artificial Lake needs −6 °C (it was
  −28 °C) and was not bought ("gen4 buy-skip: Artificial Lake"). Log: "blue played Power
  Infrastructure" 00:16:48, "blue claimed V. Electrician milestone" 00:16:50.
- Could see: only the gen 3 Analyst's "V. Electrician (4): yellow 2, blue 2". Blue went to 3 with
  Sterling Vents at 00:13:53. The main thread ran `races` twice at setup and not again until gen 8;
  the subagents' `races` at 00:14:56 showed "blue 3 (-1)". The gen 4 Analyst's "Suggested pick: Power
  Infrastructure" arrived at 00:15:30, 25 s after the pick.
- Better: Power Infrastructure. The pack held two power tags, so blue could still take Heat Trappers
  (−1 VP, and it would have had to cut its own heat production from 2 to 0) and claim.
- Cost: 1 to 5 off blue; I book 2. If blue declined Heat Trappers, yellow (3 with its wild tag) would
  have reached 4 in gen 5. Category: draft pick. Cause: info-missing.

**E5. Gen 7 to 8: Magnetic Shield drafted, not bought, then planned around as if held.**
- Did: `pick "Magnetic Shield"` (pick 1, to deny yellow), then `pick "Jovian Embassy" "Supercapacitors"`
  at research, so the Shield was discarded. At 00:38:20 it took Deep Well Heating first from a pack
  with Large Convoy, and 5 s later told the Planner "We hold Magnetic Shield (needs 3 power tags; we
  have 2 + Deep Well Heating just drafted = 3)". The Planner replied "We do not hold Magnetic Shield."
- Could see: the buy list showed "Magnetic Shield $24 [space] req:powertag>=3 — Raise your TR 4 steps"
  next to Supercapacitors [power]; its tags line read power1. `brief` at 00:39:15 listed HAND (2):
  Space Port, Earth Catapult.
- Better: pay the 3 M€ (holding Supercapacitors' play to gen 8 covers it). Deep Well Heating then
  makes 3 power tags in gen 8 and the Shield is 4 TR for 24 M€, 6 M€ per VP against 11.5 for Earth
  Catapult.
- Cost: 4 gross, 2 net of the 23 M€ play it displaces. Category: card purchase. Cause: info-ignored.

**E6. Gen 2 draft, pick 2: Terraforming Ganymede taken and never bought.** *Partly inferred.*
- Did: `pick "Terraforming Ganymede"` ($33), passing AI Central and Toll Station; bought only
  Colonizer Training Camp. Blue played AI Central in gen 7 (1 VP, 2 cards a generation for three
  generations); black played Toll Station in gen 6 ("black gained 8megacredits", production).
- Better: either card as a denial pick, or Toll Station for itself (+2 or +3 M€ production then).
- Cost: about 2 relative to blue and black together. Category: draft pick. Cause: valuation.
- Pattern: 11 of the 24 picks in gens 2 to 9 were never bought (also Lake Marineris, Optimal
  Aerobraking, Artificial Lake, Big Asteroid, Freyja Biodomes, Magnetic Shield, Space Mirrors, and
  all three in gen 9). A pick that will not be bought is free to spend on denial.

**E7. Gen 8 draft, pick 3: Space Mirrors over Neutralizer Factory.**
- Did: `pick "Space Mirrors"`, not bought. Blue played Neutralizer Factory in gen 9 for 7 M€ (+1 TR).
- Could see: "Neutralizer Factory $7 [venus] req:venus>=10 — Increase the Venus track 1 step", Venus
  at 10%. At 10 M€ with the purchase it was the cheapest TR on offer to Claude that generation.
- Cost: 1 off blue. Category: draft pick. Cause: valuation.

**E8. Gen 9: Earth Catapult instead of a Greenery standard project.**
- Did: tree rule `{"id":"cat","when":"mc >= 23","do":[["play","Earth Catapult"]]}`: 23 M€, 2 VP.
- Could see: the final-greenery prompt lists "27 … adj MYcity×2" and "34 … adj MYcity×2"; both were
  open all generation. The gen 8 Planner had priced the project at "about 23 MC/VP", ignoring
  adjacency. Claude held 7 plants.
- Better: Greenery SP on 34 (1 + 2 cities = 3 VP), whose bonus plant makes 8 and a second greenery on
  27 (3 VP) in the action phase: 6 VP against the 5 it got from the Catapult plus the final greenery.
- Cost: 1. Category: end-game conversion. Cause: valuation.

**E9. Gen 8: a running autopilot could not be stopped or re-read.**
- Did: launched a tree whose first rule was Space Port (00:40:29), read the Planner's report four
  seconds later, wrote a new tree funding Contractor first, then found `pkill` blocked and no stop
  file: "The old autopilot can't be stopped, so it will play Space Port as originally planned."
- Cost: about 0. Space Port's city scored 2 and Contractor was funded in gen 9 at the same 14 M€.
  The same mechanism in gen 6 (Planner's "take oceans first" arrived at 00:26:54, tree launched at
  00:25:57) is part of E2 and E3. Category: time/process. Cause: tool-failure.

**E10. All game: decisions were made before the information arrived.**
- Draft picks went in 3 to 8 s after each pack appeared; Analyst and Planner reports took 40 to 153 s.
  The Planner reached the main thread after the first action turn in gens 5, 6 and 8. `analysis.md`
  was last written in gen 2 ("Analyst report saved mentally", gen 6), so every later subagent read a
  gen 2 file. The main thread never ran `synergy` or `stocks`, and `races` not between setup and gen 8.
- Claude's server clock was 474 s; the other seats used 1077, 1231 and 1649 s. There was time.
- Cost: none directly; it is the mechanism behind E1, E4 and E5. Category: time/process. Cause: info-ignored.

Not errors, though they look like candidates: 0 milestones beyond E1 (Tropicalist stood at 2/3 with
10 M€ in gen 1, oceans are unowned, and black placed its third tile two turns later); the idle fleet (Luna net +3 M€ at the
9 M€ fee, and rivals ahead in turn order took it in four generations of five); waiting until gen 9
for Miranda (3 animals once beats 2 + 1 for two fees); Large Convoy in gen 8 (it would have cost the
building tags that held Contractor).

## 3. Against the winner

Yellow 82 to Claude 70: TR +13, milestone +5, cards +7, awards −8, cities −3, greenery −2.
- **TR 44 against 31.** Six oxygen steps from the Ironworks action, paid in energy (gens 2 to 7).
  Seven Asteroid standard projects in gens 6 to 9 (98 M€). Four oceans (Ice Asteroid, two Aquifer SPs).
- **The cash for that**: M€ production +6 after gen 1 and +41 at the end, on Earth-tag cards at
  Teractor's −3; five trades paid with 3 energy each, three of them on Luna for 15, 18 and 18 M€.
- **Terran** claimed in gen 4 on tags its corporation already wanted.
- Black: 38 card VP, +17 in each of the last two generations. Blue: +24 in gen 9 from a 13-card
  hand (AI Central, Restricted Area, Mars University draws) and roughly 100 M€ of in-generation income.
- Claude's two awards (Urbanist gen 6 for 8 M€, Contractor gen 9 for 14 M€) were its best purchases:
  10 VP for 22 M€, and each rival still took 2 from them.

## 4. Process facts

- Driver calls: 199 in the main thread (pending 47, pick 35, brief 31, waitturn 18, play 13, space 10,
  autopilot 9, board 6, races 4, log 4), 78 in subagents. Counted by pattern over Bash commands.
- Wall time per generation: 517, 229, 199, 255, 331, 316, 511, 506, 937 s. Run 4715 s, $5.58.
- Prompts open: action turns answered 0 to 11 s after the previous seat's last logged action;
  the end-of-gen-7 energy-to-heat prompt about 9 s; final greenery 11 s. Server clock 474 s.
- Passed early: 4.2 minutes before the end of gen 8 and 10.5 minutes before the end of gen 9, with
  0 M€ both times. 73 actions against 101, 123 and 139.
- Subagents: 14, all Haiku, background. Analyst at every generation start (9), Planner in gens 4 to 8.
- Driver errors in the main thread: 4 `ERROR` (payment prompt before `space`, gen 7; `play` when it
  was not its turn, gen 8; `pass` after autopilot had passed, gen 9; `space 27` at final greenery,
  which wants `greenery 27`). Two autopilot exits on `UNKNOWN PROMPT` (gen 7 production, gen 9 final
  greenery). Subagents: 5 `unknown command` (`brief --compact` four times, `log gen 4`).
- `NOT PASSED`: none. `--force`: none.
- Autopilot: 9 launches, one per generation, about 24 rule executions including all 9 passes. Goals
  were a single loose guard (`vp >= maxOpp('vp') - 8`, loosened to −10 in gen 8); `assume` and
  `watchCards` were empty every time. Every exit I could read was `NEW GEN` or `UNKNOWN PROMPT`
  (gens 3 and 4 were read through `tail -4`, which cut the exit line).
- 25 draft polling loops used `sleep 5`, because `waitturn` returns at once on the optional
  "change your selection" prompt. One context compaction at 00:46:49 (33 s, 168k to 13k tokens).
- Runner: `supervisor.out` ends with `waitturn: command not found` at `run-seat.sh` line 149.

## 5. Tooling wishes

1. **Setup view (E1)**: under each milestone print what the offered corporation, preludes and cards
   supply, e.g. "V. Electrician 4 power: offered 2 (Giant Space Mirror, Power Supply Consortium)",
   "Agronomist 4 plant: offered 1". Refuse `initial` when the plan file names a milestone for which
   held plus kept tags are under half, unless `--force`.
2. **Draft view (E4, E6, E7)**: annotate each card from live state. Own side: "req temp −6, now −28:
   11 steps". Rival side, for the seat the pack goes to: "[power] → blue 3/4 V. Electrician: completes
   it". Refuse a pick of a card that is unplayable now when a passed card completes a milestone.
3. **Research prompt (E5)**: after the buy, print "NOT BOUGHT, discarded: Magnetic Shield, Air Raid".
   For a gated card print the gap counting the same purchase: "3 power tags: have 1, +1 with
   Supercapacitors, 1 short". Put the hand in the generation-start block.
4. **Budget line at research (E2, E3)**: list owned actions and standard projects at their real price
   for this board, "Aquifer Pumping 8 M€ → 1 TR + bonus, 4 oceans left, one use per generation",
   "Greenery SP 23 → space 28: TR + 1 + 1 city = 3 VP", and mark any offered card whose VP per M€ is
   worse than an idle one.
5. **`pass` guard (E3)**: name every action unused this generation even when it is unaffordable at
   that moment, and add "never used since played in gen N".
6. **Outlet table in `stocks` (E8)**: price the Greenery SP at the best legal space with adjacency
   and the corporation bonus, "34: 1 + 2 cities = 3 VP; +1 plant makes 8". Add "plants after final
   production: 7 + 3 = 10, one final greenery"; the gen 9 Analyst called that stock stranded.
7. **Autopilot (E9)**: a stop command or stop file, and a re-read of `tree.json` before each turn.
   Refuse to start while a subagent spawned this generation is still running, or say so.
8. **Generation-start block (E10)**: print the `races` change since the last generation, "blue
   V. Electrician 2 → 3 (Sterling Vents)", so the main thread does not depend on a report that
   lands after the picks. A `waitturn` mode that ignores the optional re-selection prompt.
9. **`ma`**: all six award descriptions printed "(no description found)". The server has them
   (Urbanist: "Have the most VP from city tile adjacencies on Mars"). Urbanist went unfunded for two
   generations on "metric unknown"; it cost nothing here because nobody else funded.

## 6. Its own postmortem, checked

- "Rotator Impacts was used only a few times": false, zero times.
- "Aquifer Pumping lost its value once oceans were maxed in gen 8": oceans were full in gen 7
  (00:37:38), and the card had sat unused in gens 5 and 6.
- "Magnetic Shield was drafted in gen 7 but not bought": true; it omits that gen 8's first pick and
  Planner prompt assumed the card was in hand.
- "The cause was the economy … +13 vs +40": the figures are right. The new principle it folded in,
  "M€ production first, even for plant corps", does not follow from this game: the packs it saw
  offered little M€ production beyond what it took (Food Factory, +4, in gen 5 is the one it
  declined), and the identifiable losses are a milestone route discarded at setup and about 6 VP of
  conversion.
- "Both awards were funded on a structural lead … and held": true.
