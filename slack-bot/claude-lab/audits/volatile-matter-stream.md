# Audit: Volatile Matter Stream (2026-12-06)

Claude: orange, Nirgal Enterprises, 89 VP, 4th of 4 (black 122, yellow 106, blue 104). Twelve generations,
Amazonis, Venus + Colonies + Prelude, draft. One run (`logs/run-001.jsonl`), one context compaction (gen 10).

Sources: public log and end state in `league-volatile-matter-stream.json`; driver output and narration in the
transcript, which holds no thinking text (132 of 133 blocks empty), so every *why* is inferred from narration
and the autopilot trees. Card texts are as the driver printed them; option order, award definitions and the
tie rule were read from `~/src/terraforming-mars/src/server`. VP costs are estimates and not additive.

## 1. The reported problem: action cards played and not used

```
public log, "X used Y action":  X = used that generation   . = in play, not used
card                      played  1  2  3  4  5  6  7  8  9 10 11 12   used
Titan Shuttles            G1      X  X  X  X  X  X  X  X  X  X  X  X   12/12
Electro Catapult          G3            .  X  X  X  X  X  X  X  X  X    9/10
Water Import From Europa  G4               .  .  X  .  .  .  .  .  .    1/9
Local Shading             G5                  X  X  X  X  X  X  X  .    7/8
Floater Technology        G6                     X  .  .  X  X  X  X    5/7
Asteroid Hollowing        G9                              .  X  X  X    3/4
Cloud Tourism             G9                              X  X  X  X    4/4
Titan Air-scrapping       G10                                X  X  X    3/3
Livestock                 G12                                      X    1/1
used / in play, per gen:  1/1 1/1 1/2 2/3 3/4 5/5 3/5 3/5 5/7 7/8 7/8 7/9   = 45/58 (78%)
trade fleet (1 ship)              .  .  .  .  .  .  .  .  .  .  X  X    2/12
```

Same count for the table: blue 54/68 (79%), black 48/55 (87%), yellow 38/39 (97%). Trades: blue 7, yellow 6,
black 6, Claude 2. The raw rate hides the difference: most of the humans' misses are cards that had gone dead
(blue's Jet Stream Microscrappers and Rotator Impacts, black's Forced Precipitation, after Venus maxed in
gen 8). Without actions that could no longer do anything (my classification, inferred), Claude skipped 9 live
actions of 54, blue 5 of 59, black 2 of 50, yellow 1 of 39. The players are right.

| skipped | state at the time | why (from the trees) | cost |
|---|---|---|---|
| Water Import G4 G5 G7 G8 G9 | oceans 3-4 of 9 until G9; M€ at pass 3, 0, 6, 8, 4 | ocean rule was last before `pass` in each tree, absent in G9; cash went first | E8 |
| Water Import G10-12, Local Shading G12 | ninth ocean placed 23:25:22, before Claude's first G10 action; 11 floaters | moot | 0 |
| Electro Catapult G3 | 3 plants, 0 steel after paying for the card | guard `done('cat') && st >= 1` did not test plants | 7 M€ |
| Floater Technology G7 G8 | Titan Shuttles could take the floater (1 Ti) | guard `done('cloud')`; Cloud Tourism was not played | 2 Ti |
| Asteroid Hollowing G9 | card paid with all 4 Ti; action needs 1 | E10 | 1 VP |

Three things the count does not show, and they cost more than the skips:
- **Actions used into a store that scores nothing.** Local Shading was activated 7 times; each time the tree
  chose option 1, "Add 1 floater to this card", never option 0, "Remove 1 floater to increase M€ production 1
  step". It ended with 11 floaters (7 own, 2 Stratospheric Expedition, 1 Floater Technology, 1 colony bonus):
  0 VP, 0 M€. Titan Shuttles ended with 4 floaters never turned into titanium, beside 4 titanium in stock.
- **An action card held in hand.** Cloud Tourism (1 VP per 3 floaters; action: add a floater) was drawn in G5
  (22:48:08) and played in G9 (23:20:32), with Titan Shuttles (+2 floaters a generation to any Jovian card)
  in play throughout. It then made 8 VP in four generations.
- **The trade fleet**, idle ten generations with a Titan colony and a 5-6 plant Ganymede trade open in G5-G8.

The pass guard did not help. That day's driver refused `pass` only outside the autopilot and only for actions
enabled at that moment; five of twelve passes went through trees. It fired once (G11), for Water Import with
nine oceans placed, read through `| tail -1` as "To pass anyway: pass --force". `pass --force` was used five
times (G4, G5, G9, G11, G12); at none was a live action still affordable, so the flag was habit, not cause.

## 2. The arc (end of each generation)

| gen | Claude VP | TR | M€ prod | leader | VP | TR | M€ prod | gap |
|---|---|---|---|---|---|---|---|---|
| 1 | 23 | 22 | +2 | yellow | 25 | 23 | +1 | -2 |
| 2 | 28 | 22 | +2 | Claude; next blue | 27 | 20 | -2 | +1 |
| 3 | 29 | 22 | +7 | blue | 30 | 21 | +4 | -1 |
| 4 | 36 | 22 | +9 | Claude; others 33 (black) | 33 | 29 | +6 | +3 |
| 5 | 40 | 23 | +8 | blue | 41 | 28 | +4 | -1 |
| 6 | 41 | 24 | +12 | blue | 45 | 31 | +4 | -4 |
| 7 | 48 | 24 | +15 | blue, black | 52 | 35, 36 | +4, +5 | -4 |
| 8 | 53 | 24 | +15 | black | 61 | 37 | +7 | -8 |
| 9 | 61 | 27 | +20 | black | 74 | 39 | +6 | -13 |
| 10 | 67 | 29 | +25 | black | 86 | not printed | not printed | -19 |
| 11 | 78 | 32 | +27 | black | 99 | 41 | not printed | -21 |
| 12 | 89 | 35 | +35 | black | 122 | 41 | +5 | -33 |

Level through G6 on two free milestones (10 VP by G4). TR moved from 22 to 24 in eight generations while M€
production went to +15. At the end of G8 Claude's income was 39 (24 + 15), black's 44 (37 + 7), blue's 42
(38 + 4): the production cards bought no income advantage, and the rivals' income was also VP. From G9 on
Claude gained 36 VP, black 61, yellow 53, blue 44. It ended with +35 M€ production, which scores nothing, and
with 9 M€, 4 Ti, 2 steel, 8 heat, and 4 + 11 floaters on Titan Shuttles and Local Shading, all unconverted.

## 3. The costly decisions, by estimated cost, tagged `[category | cause]`

**E1. G2: Hoverlord lost to action order. 5 VP, and 5 to blue.** `[milestone/award | no-lookahead]`
- Did: first turn Moss + Artificial Photosynthesis (22:28:26). Tree for the rest: `claim C. Forester`,
  `action Titan Shuttles`, `claim Hoverlord`. Autopilot ran the first two at 22:29:49-51. Blue used Jet Stream
  Microscrappers (22:29:07, 4 floaters), built a Titan colony (22:30:17, 7), claimed at 22:30:19. Autopilot:
  `rule hover: ERROR at claim: option not available`.
- Saw: 5 floaters on Titan Shuttles since G1; `races` 22:28:17: Hoverlord us 5, blue 2; Analyst: "Titan action
  (+2) gets us to 7, then claim (2 actions)"; both claims cost 0 (Nirgal).
- Better: first G2 turn = Titan Shuttles action + claim Hoverlord (no card, no M€). C. Forester was safe: blue
  and black stayed at 2 plant production all generation. 15 milestone VP instead of 10. (The postmortem says
  its "floaters sat at 2"; that was blue's count.)

**E2. G5-G9: Cloud Tourism held four generations. 3 VP (range 2-3).** `[play order/tempo | valuation]`
- Did: in hand from G5. No rule for it in the G6 tree; in G7 and G8 it came after Supermarkets, Rad-Suits,
  Martian Survey, Research, Atalanta Lab, Solar Logistics, and cash ran out. In G9 the Titan Shuttles action
  ran (23:16:50) before the card was played (23:20:32).
- Saw: hand line `Cloud Tourism $11 (active) [jovian,venus] 1VP/3res` (`--compact` cuts the text before
  "Action: Add 1 floater"); Titan Shuttles and Floater Technology in the tableau.
- Better: play it in G6. Floaters that existed and went elsewhere or nowhere: G6 3 (Floater Technology, colony
  bonus, own action), G7 2, G8 4 (Titan Shuttles 2, stranded), G9 2 (stranded) = 11. 24 + 11 = 35 = 11 VP
  against 8. Played in G7: 8 floaters, 10 VP.

**E3. G11: Research Colony and Physics Complex sold; Physicist second place lost. 3 VP.** `[end-game conversion | no-lookahead]`
- Did: 23:43:57, one command: `sell "Market Manipulation" "Great Escarpment Consortium" "Physics Complex"
  "Research Colony" "Research Outpost" "Capital"` then `pass --force`. Narration at the draft: "Gen 11 draft,
  which is likely the last gen". Oxygen was at 12%, two steps short; Claude could not close it. The 6 M€
  could not be spent in G11 (same command as the pass). G12 began with 68 M€.
- Saw: `races` 23:21:56 (G9): Physicist [FUNDED yellow]: yellow 19, orange 12, blue 10, black 6, us rank 2.
  It never ran `races` again. The ME line went `aw 4` (G9), `aw 2` (G10), 0. Research Colony
  `$20 [space,science]` and Physics Complex `$12 [science,building]` were in the hand listings.
- Better: keep them (free). In G12 Research Colony, paid mostly in titanium: 12 + 2 tags = 14, a three-way tie
  for second (2 VP each), a second Titan colony = 3 floaters = Cloud Tourism 27 (+1 VP), 2 cards. With Physics
  Complex, 15: sole second, blue and black lose 2 each (inferred: they might have answered with tags). Final:
  yellow 26, blue 14, black 14, orange 12.

**E4. G5 draft: Shipment to Earth passed to black. 2 VP, and 3 TR to the winner.** `[draft pick | valuation]`
- Did: pack 22:43:27: Mohole Lake $31, Shipment to Earth $17 ("Lose 3 plants and 3 steel. Raise TR 3 steps.
  Gain 2 M€ per Earth tag"), Dusk Laser Mining. Picked Mohole Lake five seconds later; unbought at 22:43:50.
  Black played Shipment to Earth in G7 (22:57:12).
- Saw: "steel NO SINK" in its own STOCK ALERTS every turn; 9 plants, 2 Earth tags; "pass the rest to black".
- Better: take and buy it; playable by G8 with 5 Ti + 2 M€ (space tag): 3 TR for four generations, 3 VP and
  about 12 M€ gross, about 2 VP net of what it displaces. The denial alone was free.

**E5. G9 draft: Fish passed to Arklight. 2 VP, and 4+ to the winner.** `[draft pick | valuation]`
- Did: pack 23:11:30: Cyberia Systems, Venus Governor $4 (+2 M€ production), Fish $9 (1 VP per animal, action:
  add an animal, needs +2 C), Sulphur-Eating Bacteria. Picked Venus Governor at 23:11:37. Black played Fish in
  G10: 4 animals, 4 VP, and an animal tag for Arklight.
- Saw: "pass the rest to black"; black is Arklight with A. Zoologist funded. Temperature was -16 C at the pick
  and +8 C in G10. Partly hindsight, though its own clock forecast (end in 11 or 12) implied the warming.
- Better: Fish. Played G11 it is 2 VP for 12 M€ against +6 M€ from the Governor.

**E6. G12: the steel holding Industrialist second place was spent. 2 VP.** `[milestone/award | info-ignored]`
- Did: G12 tree rule `catact` with guard `st >= 1`; ran 23:52:15, plants 0, so the server took steel. Then the
  last greenery went to space 24 (bonus: plant) with 16 (bonus: steel+heat) offered beside it. Final
  Industrialist (steel + energy after production): yellow 19, blue 4, orange 3.
- Saw: ME line `aw 2`, St 2 at 23:49:22; `aw 0`, St 1 at 23:53:18. The same drop in G11 when Public Baths
  was paid with 2 steel (23:38:10 `aw 2`, 23:39:19 `aw 0`).
- Better: skip the Catapult (its 7 M€ bought nothing: 32 M€ before the last 23 M€ greenery, 9 after), or place
  on 16. Either gives 3 steel + 1 energy = 4, a tie with blue: 2 VP.

**E7. Trade fleet idle G1-G10; Ganymede named twice, not made. 2 VP.** `[colony/trade | info-ignored]`
- Did: G7: "A Ganymede trade (6 plants for 9 M€) gets considered next gen." G8 (23:04:19): "A Ganymede trade
  paid with 3 Ti looks worthwhile; I'll look at it once this autopilot run finishes." The G8 tree had no trade
  rule and ended in `pass` (23:08:02). Blue took the 6 plants at 23:10:13.
- Saw: Ti 5, M€ 45, plants 5 (+3) at G8 research. Its plan file: "trade fleet every gen when net >= 4".
- Better: trade in G6-G8: six plants are three quarters of a greenery beside its city, about 2 VP while oxygen
  was open. Inferred from track rules: Titan in G10 was worth 5 floaters (blue took it at 23:33:10).

**E8. Water Import: one ocean in six open generations. About 2 VP, 4 TR left to rivals.** `[unused action or resource | valuation]`
- Did: played G4 for 25 M€, action used once (G6). No one else placed an ocean from G2 to G8. Black, yellow,
  blue, blue placed four in G9 and yellow the ninth at 23:25:22. The G10 tree at last put the ocean first.
- Saw: "oceans 4/9" in every state line; the G9 Planner listed "Water Import paid with 4 Ti (+1 ocean)" for
  that generation. The 4 Ti went into Asteroid Hollowing.
- Better: an ocean in G5, G7, G8, G9. At 12 M€ per TR this is near the rate of the cards bought instead (about
  10 M€ per VP), so the gain is income (7 + 5 + 4 + 3 = 19 M€), placement bonuses and four TR that rivals
  collected. The most visible idle card, and one of the cheaper errors.

**E9. Local Shading: seven activations, all "add", never cashed. About 1.5 VP.** `[unused action or resource | valuation]`
- Did: every tree G5-G11 has `["action","Local Shading"],["if-pending","Select one option","or","1"]`. At
  22:55:06 it also sent a free colony-bonus floater there instead of to Titan Shuttles (1 Ti).
- Saw: `Local Shading ... res:5` (22:55:03), `res:10` (23:33:14), `res:11` (23:42:40).
- Better: option 0 from G6, one floater a generation: 6+5+4+3+2+1 = 21 M€. Inferred: floaters were valued for
  Hoverlord (hunt.md, written in G1) and the index was copied from tree to tree after that race was lost.

**E10. G9: Asteroid Hollowing paid with all the titanium. 1 VP.** `[play order/tempo | no-lookahead]`
`played Asteroid Hollowing [ -4 titanium -4 M€ ]`, so the action rule (`ti >= 1`) could not fire; it ended with
3 asteroids (1 VP per 2). Paying 3 Ti + 7 M€ and acting the same turn gives 4.

**E11. G11: Livestock left in hand, Air-Scrapping Expedition played. 1 VP.** `[play order/tempo | no-lookahead]`
Livestock (bought G3, playable from 9% oxygen, reached in G10) was played in G12: one animal. G11 spent the
same 13 M€ on the Expedition (3 floaters). Swapping the two gives two animals. Same root as E3.

**E12. G9: last award slot lost while the autopilot held the seat. 0 VP in hindsight.** `[time/process | info-missing]`
- Did: Planner 23:13:50: "fund Tourist now". Narration 23:14:02: "I'll fund it when the autopilot hands back
  control." Yellow funded Industrialist at 23:15:12.
- Saw: `ma` printed "(no description found)" for all six awards; `races` printed "next costs 20 M€" though
  Nirgal pays 0. In G8 the seat asked an Analyst what Tourist measures.
- Hindsight: Tourist is "most empty spaces adjacent to your tiles"; from the end board blue 9, black 9, yellow
  5, orange 3. A. Manufacturer (inferred from card types): 17, 17, 13, 12. Funding either paid Claude nothing,
  so the postmortem's new rule ("fund as soon as we are 1st or 2nd") scores 0 here. See E3, E6 instead.

**E13. Small, about 1 VP together.** `[unused action or resource | no-lookahead]` G3 Catapult action (7 M€);
Floater Technology G7-G8 (2 Ti); Colonizer Training Camp bought in G9 at 4% oxygen with blue (8 plants) and
black (9 plants) ahead in turn order, dead before Claude's first turn.

## 4. Against the winner (black, Arklight, 122)

| | TR | milestones | awards | greenery | city | cards |
|---|---|---|---|---|---|---|
| black | 41 | 0 | 7 (funded A. Zoologist, 14 M€) | 7 | 0 | 69 |
| Claude | 35 | 10 | 0 (funding was free) | 7 | 5 | 32 |

- Six resource cards made 46 VP: Ants 14, Arklight 13, Refugee Camps 7, Venusian Animals 6, Fish 4, Birds 2.
  Their actions ran every generation (Ants 5/5, Refugee Camps 7/7, Fish 3/3) and five of black's six trades
  (Miranda, Enceladus) fed them. Claude's one comparable card ran for four generations.
- Black's M€ production never exceeded +7. Summing TR + M€ production at each production phase, both seats
  earned about 410 M€ over G1-G11 (black's G10-G11 interpolated; inferred). Black's income was TR.
- At least 10 of black's points passed through Claude's draft hands: Shipment to Earth (3 TR), Fish (4),
  Farming (2), Ecology Research (1), plus Arklight animals from their tags. Two were choices (E4, E5).
- Yellow (106): 55 card VP and both awards it funded. Blue (104): TR 50 (10 Venus, 9 temperature), cities 10.

## 5. Process

- Driver: 166 Bash calls and 250 driver invocations by the main agent (pick 56, brief 35, pending 34, waitturn
  16, autopilot 16, play 15, pass 9, or 9, races 8, action 8); 71 more by subagents. Never called: `synergy`,
  `stocks`, `rivals`, `trade` (both trades went through `send` and an autopilot rule). `races` last at
  23:21:55 (G9). `clock` twice (setup; G9: "earliest 10, likely 11, slowest 11"; the game took 12).
- Autopilot: 16 launches; nearly every action-phase move came from a tree written at the start of the
  generation. Five batch stops, three UNKNOWN PROMPT (floater target choices).
- Subagents: 10, all Haiku, background: Analyst at the start of G1-G8 and G10, one Planner in G9. The Planner
  wrote that Cloud Tourism scores "only with microbes or floaters we lack" (three floater sources were in play).
- Errors: `Not a valid SelectProjectCardToPlayResponse` (G1); `Amount provided too high (max 6)` (G3);
  `Immigrant City is disabled` (G4); `Space not available` (G5, G12); `Not a valid OrOptionsResponse` (G11);
  three not-our-turn errors. NOT PASSED once (G11). `--force` five times, all on `pass`.
- Time: no prompt sat open. Longest action-phase response 16 s; research done 44-80 s after generation start,
  level with the humans; server clock 12.3 min (blue 35.2, yellow 35.2, black 32.2). Draft picks went 3-7 s
  after the pack appeared, without narration. Wall time per generation (min): 12.7, 6.4, 4.8, 5.6, 6.3, 6.5,
  7.0, 8.7, 12.2, 11.3, 10.3, 11.1. Run 6670 s, model active 3135 s, $6.90.

## 6. Tooling wishes

`scripts/tm.js` dated 2026-12-07 already refuses `pass` inside batches and the autopilot, on one line. Its
`unusedActions()` still lists only actions enabled at pass time: one of the nine live skips here (Catapult G3).

1. (E1) `races`: per milestone, actions-to-claim for us and each rival ("Hoverlord: us 1 action + claim, this
   turn"). Autopilot: refuse a tree where a claim is reachable this turn and is not in the first two actions;
   re-read `races` before each queued turn and wake if a rival's distance fell (blue 2 to 4).
2. (E2) Hand view: for a card with VP per resource, print what the tableau already supplies ("Cloud Tourism:
   4 floaters/gen from Titan Shuttles 2, Floater Technology 1, own 1 = 1.3 VP/gen, 6 gens left") and "in hand
   N gens". `--compact` must not cut the action clause.
3. (E3, E11) `sell`: refuse while the game is not over and a sold card is playable now or next generation, and
   name it ("Research Colony: +2 Physicist tags, rank 3 to 2"). `pass`: when global steps remain, print "game
   does not end this gen unless rivals place N steps".
4. (E3, E6, E12) Print a line whenever an action changes award standing ("Industrialist rank 2 to 3, steel 2
   to 1, -2 VP"); require `--force` for it in the last two generations; in tile prompts mark the space that
   keeps a rank. `races`: "+k to rank 2", our own funding cost (0 for Nirgal), real award descriptions.
5. (E4, E5) Draft view: mark cards that fit the receiving player ("Fish: animal; next is black, Arklight");
   for TR cards print cost against idle stock ("3 TR; uses 3 steel, steel NO SINK"); warn on a pick the buy
   step cannot afford or play.
6. (E7) A TRADE line in every turn view: best colony, value, fee, generations the fleet has sat idle; include
   the fleet in the pass refusal; an implicit autopilot rule for it.
7. (E8, E10) At generation start a paid-action budget: "Water Import 12 M€ (5 slots left), Asteroid Hollowing
   1 Ti: reserve". In payment prompts warn when a payment empties a resource that an action in play needs. At
   pass, list actions skipped this generation including those now unaffordable.
8. (E9, E2) "Select card to add N floater": show a floater's worth on each target (Cloud Tourism 1/3 VP, Titan
   Shuttles 1 Ti, Local Shading 1 M€ production per later action). `stocks`: list card resources with no VP
   ("Local Shading 11 floaters: 0 VP"). Autopilot output: print the title of an option chosen by index.
9. (E7, E12) A way to queue one action (fund, trade) into a running autopilot before its own `pass`.
10. (E13) Autopilot lint: flag an action rule gated on another rule (`done('cloud')`) or on one of two costs.
