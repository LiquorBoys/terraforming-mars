# Audit: Silent Quartz Unit (`silent-quartz-unit`)

Claude (orange, Poseidon; preludes Corporate Archives + Aquifer Turbines) finished 5th of 5 with 71 VP against
103 (black, Teractor), 90 (yellow, Morning Star), 85 (green, Manutech), 83 (red, AstroDrill). Ten generations,
5 players, Vastitas Borealis, Venus + Colonies + Prelude 1/2, draft. Times below are UTC as in the logs
(00:39 to 02:17 on 2026-12-14; local 16:39 to 18:17 on 12-13).

Sources: `league-*.json` (log, final), `logs/run-001.jsonl`, `logs/run-002.jsonl`, `cache/`, `lessons/`, and the
card and colony sources under `~/src/terraforming-mars/src/server/`. "#N" is a line number in `run-001.jsonl`.
Anything marked *inferred* is my reconstruction, not something a log line states.

## 1. Arc

End-of-generation values (the next generation's `brief`; G10 from `final`). "Top rival" is the highest rival VP.
The driver's VP includes provisional award points.

| Gen | Claude VP | TR | MC prod | Top rival VP (TR, MC prod) | Black VP (TR, MC prod) | Claude minus top |
|---|---|---|---|---|---|---|
| 1 | 21 | 21 | 2 | yellow 25 (20, 1) | 23 (20, 6) | -4 |
| 2 | 22 | 21 | 5 | red 30 (20, 0) | 29 (20, 6) | -8 |
| 3 | 27 | 23 | 10 | red 31 (20, 0) | 29 (20, 12) | -4 |
| 4 | 27 | 23 | 13 | yellow 34 (26, 1) | 30 (20, 18) | -7 |
| 5 | 37 | 24 | 14 | yellow 42 (29, 7) | 37 (20, 26) | -5 |
| 6 | 46 | 27 | 18 | red 46 (25, 3) | 44 (22, 27) | 0 |
| 7 | 52 | 28 | 23 | black 50 (22, 34) | 50 (22, 34) | +2 |
| 8 | 57 | 29 | 29 | black 64 (32, 37) | 64 (32, 37) | -7 |
| 9 | 61 | 30 | 29 | black 80 (not printed) | 80 | -19 |
| 10 | 71 | 34 | 36 | black 103 (38, 60) | 103 (38, 60) | -32 |

- The "level at two thirds" was partly an artefact. At the end of G6 and G7 Claude's VP held 10 provisional award
  points (Landlord 5, plus 5 for a first place on Incorporator that became a second place worth 2). Without
  awards it stood at 36 and 42.
- Per-generation gains over G8 to G10: Claude +5, +4, +10; black +14, +16, +23; yellow +9, +19, +12; red +8,
  +14, +16; green +17, +6, +17.
- In G8 the table placed 8 oceans and 8 temperature steps. Black went from TR 22 to 32 in that one generation;
  Claude took one step (heat).
- Final breakdown: TR 34, awards 7, greenery 5, city 8, cards 17, milestones 0. The 17 is 23 from Claude's cards
  minus 6 from red's Vermin. Rivals' card VP: 44, 43, 43, 38. All three milestones were gone by 00:50:53 (G2).

## 2. The costly decisions

VP figures are net estimates with the arithmetic shown. They overlap (several compete for the same greenery
spots and the same G10 cash), so they do not add; see the note after item 10.

**1. G10: Ganymede Colony supplied the animal that took red's Vermin to exactly 10. About 6 VP (conditional, *inferred*).**
- Did: `play Ganymede Colony` through the G10 tree; log 02:03:51 `orange played Ganymede Colony`, same second
  `red added 1Animal to Vermin`. Research Outpost had fed it too (01:50:12, 15 s after `red played Vermin`).
- Vermin (`cards/promo/Vermin.ts`): one animal per city placed by anyone; at 10 or more animals every player
  loses 1 VP per city. It ended at exactly 10 (two Claude cities, two red actions, cities by green, black, red,
  green's Stanford Torus, then red's Imported Hydrogen +2 at 02:15:38). Claude owned 6 cities: `Vermin:-6`.
- Could see: nothing. Every `brief` was `--compact`, which prints rival tableaus as a count (`tableau 30 cards`,
  #1323). "Vermin" appears once in the whole game transcript, in a G1 synergy list. No subagent ran after 01:49.
  `rivals` or `log` would have shown it; the main agent called neither all game.
- Better: skip Ganymede and Omnicourt (24 M€, +3 VP) and buy a greenery SP at 49 (23 M€, +4 VP, #1479).
- Cost: without Ganymede Vermin ends at 9, so +6; plus 4 - 3 = 1 from the swap. Red had 7 M€ and no Vermin
  action left, so a tenth animal looks out of reach, but that is my inference.
- At 02:16:25 Claude explained the drop from 77 to 71 as "rivals' greeneries are touching our cities" (#1548).
- Category: end-game conversion. Cause: info-missing.

**2. G6: drafted Arctic Algae, then did not buy it. About 4 VP.**
- Did: `pick "Arctic Algae"` (#833, 01:16:05), then `pick "Imported GHG" "Martian Lumber Corp"` and
  `echo "gen6 not bought: Arctic Algae, Business Contacts"` (#845). No reason narrated.
- Could see: the card text ("When anyone places an ocean tile, gain 2 plants", needs -12 C or colder) and
  `temp -22C ... oceans 1/9` in the same output (#840). Eight oceans still had to be placed for the game to end.
- Better: buy it alone (3) and play it (12) in G6 in place of Imported GHG (10 all-in) and Lumber (9 all-in).
- Cost: all 8 oceans fell in G8, so +16 plants, 1 to 2 extra greeneries at about 3 VP each (tile, TR, one
  adjacent city). Black removed 6 of Claude's plants that generation, so I count 4, not 6. The displaced cards
  returned about 1 TR and 3 plants.
- Category: card purchase. Cause: valuation.

**3. G8: left Biologist unfunded with one slot open; green took the slot. About 3 VP net (5 gross).**
- Did: narrated "holds the Biologist award until the last gen" (#1169, 01:36:52), spent 45 M€ on six cards, and
  at 01:42:23 `green funded Manufacturer award` (third and last slot), 14 s after Claude's last play.
- Could see: Analyst G8 "2 of 3 funded, next slot costs 20" and "Biologist (unfunded): we 5, yellow 3, red 3";
  Planner G8 "Fund Biologist (3rd award slot, 20 M€): 5 VP". Its own lessons file, read at 00:39, records the
  same loss in an earlier game ("rivals funded all 3 by gen 9").
- Better: fund Biologist as the first G8 action.
- Cost: final Biologist tags orange 12, black 10, red 7, green 4, yellow 3, so first place, +5. The 20 M€ would
  have displaced about 2 VP of cards (Corroder Suits, Microgravity Nutrition). It also costs green 5.
- Category: milestone/award. Cause: no-lookahead.

**4. G7 to G10: trade fleet idle while 4 energy sat in stock every generation. About 3 VP.**
- Did: three trades all game (G2, G4, G5; rivals made 11, 8, 8 and 5). The trees for G7, G8 and G10 had no trade
  rule. G9 ended with `brief | sed -n 3p; pass` in one command, showing `En 4 ... fleet 1 trades 0` (#1411)
  only after the pass; Claude then logged "missed trade". G10 ended the same way through `["pass","--force"]`.
- Energy came from the Callisto owner bonus (+3 each time green traded there: 01:28:20, 01:37:17, 01:50:30,
  02:01:38), always before Claude's last turn of that generation.
- Could see: `fleet 1 trades 0` on the ME line. The COLONIES block (Enceladus microbes 2, 3, 4 at G7, G8, G9;
  Pluto 2 cards) was printed by `brief`, but the main agent's `head`/`sed` cut it off in G8 to G10.
- Better: Enceladus each generation onto Venusian Insects (1 VP per 2 microbes).
- Cost: 2 + 1 + 1 + 1 microbes (the track resets after each of our trades) takes Insects from 9 to 14, +3 VP.
  All paid with energy that became heat; temperature was maxed from G9, and 13 heat was left at the end.
- Category: colony/trade. Cause: info-ignored.

**5. G10 draft: took Quantum Communications over Greenhouses. About 3 VP.**
- Did: `pick "Quantum Communications"` 2 s after the pack appeared (#1444 to #1448, 01:59:49 to 01:59:51).
- Could see: "Greenhouses $5 — Gain 1 plant for each city tile in play". Nine cities were in play (5 of them
  Claude's), and Claude held 8 plants and was first player with oxygen at 6%.
- Better: Greenhouses (8 M€ all-in) gives 9 plants, a second greenery on turn one: tile 1 + TR 1 + 2 adjacent
  cities at 49 = 4 VP, against 1 VP from Quantum Communications (10 M€ all-in).
- Green received the card and gained 13 plants with it at 02:15:54.
- Category: draft pick. Cause: valuation.

**6. G8 draft: took Corroder Suits over Trees. About 2 VP.**
- Did: `pick "Corroder Suits"` (#1100, 01:34:21). Trees went to green, who played it at 01:43:26, same generation.
- Could see: Trees needs -4 C; temperature was -12 with green on 13 heat (+8) and black on 66 M€.
- Cost: Trees (16 all-in) is 1 VP plus 3 plant production for two generations, which with item 8's plants or
  the 4 left at the end makes one more greenery (about 2 to 3 VP). Corroder (11 all-in) returned 4 M€ and one
  microbe. Net about +2 for 5 M€ more. *Inferred*: the plant arithmetic depends on item 8.
- Category: draft pick. Cause: valuation.

**7. G10: 27 M€ on Symbiotic Fungus, Quantum Communications and Lagrange Observatory for 2 VP. About 2 VP.**
- Did: bought all three (9) and played them (18). Fungus's one action moved Insects from 8 to 9 microbes: 0 VP.
- Could see: the greenery list with `49(5,6) land | adj MYcity×2` (#1479), `o2 6%`, 56 M€.
- Better: greenery SP at 49 for 23 M€: tile 1 + TR 1 + 2 cities = 4 VP. Oxygen was at 10% at 02:02:47 and did
  not close until after 02:13, so the TR was available. No standard project was used after G1.
- Category: end-game conversion. Cause: valuation.

**8. G8: played Eos Chasma up to 7 plants and left them through rivals' turns. About 2 VP.**
- Did: 01:39:03 Eos (+3 plants, 4 to 7), then Corroder Suits; 01:40:23 `orange lost 6plants because of black`
  (Giant Ice Asteroid, replayed through Astra Mechanica, a card Claude passed in G3).
- Could see: not the log. Black had already hit yellow for 6 plants at 01:35:55, before Claude's tree was written.
- Better: hold Eos to the first turn of G9 (7 plants + 3, convert in the same turn), at a cost of 2 M€ income.
- Cost: with those 6 plants the end stock is 10 instead of 4, one more greenery at final placement: 1 + 1 or 2
  adjacent cities.
- Category: play order/tempo. Cause: no-lookahead.

**9. G3 draft: took Big Asteroid (27 M€, never bought) over Jovian Embassy. About 2 VP.**
- Did: `pick "Big Asteroid"` 5 s after the pack (#327 to #349), with 28 M€ and Noctis City (18) queued.
- Better: Jovian Embassy, 17 all-in for 1 VP + 1 TR and the Jovian tag Omnicourt needed. That tag makes Ganymede
  Colony unnecessary in G10 (item 1). Red played the Embassy; black used the passed Astra Mechanica (item 8).
- Nine of 27 draft picks were never bought (Development Center, Big Asteroid, Martian Rails, Regolith Eaters,
  Robot Pollinators, Arctic Algae, Business Contacts, Black Polar Dust, Protected Valley).
- Category: draft pick. Cause: valuation.

**10. Dead purchases. About 1 VP.**
- Peroxide Power: drafted first from its pack and bought in G7 (the Planner said deny it), discarded to a Pluto
  bonus in G8. Small Animals: kept in G1 (needs oxygen 6%, reached in G10), discarded in G9. Zeppelins: held
  ten generations, never played. About 6 M€ and three picks.
- Category: card purchase. Cause: valuation.

Not additive. Items 1, 5, 6, 7 and 2 all end in greeneries, and only 49 touched two cities; items 1, 3 and 7
spend the same G8 and G10 cash. My estimate of what was recoverable together is 15 to 20 VP, which is 86 to 91
and third or second place, not first.

Process errors with no VP figure:
- **Corporation, preludes and starting hand** were sent 17 s after the options appeared (#27, 00:39:47), before
  any analysis. The driver printed its "NEW GAME: do the Start gate" reminder after accepting `initial` (#28).
- **Every draft pick (27 of 27) preceded that generation's subagent reports.** Picks took 2 to 7 s. The Analyst
  report landed after the research buy in six of seven generations.

## 3. Against the winner (black, Teractor, 103)

| Source | Black | Claude | Gap |
|---|---|---|---|
| TR | 38 | 34 | 4 |
| Cards | 44 | 17 | 27 |
| Milestones | 5 | 0 | 5 |
| Awards | 9 | 7 | 2 |
| Greenery + city | 9 | 13 | -4 |

- **Cards.** 58 played against 37; 29 of them scored. Teractor's discount on 13 Earth tags and a hand of 8 to 16
  from G4 (Olympus Conference, Red Spot Observatory, Research Colony) fed it. Large ones: Extremophiles 5 (17
  microbes), Earth Elevator 4, Immigration Shuttles 4, Advanced Ecosystems 3. Vermin cost black 2, Claude 6.
  (The table sums to 105: black also lost 2 to the escape-velocity clock penalty, `escapeVelocity: -2`.)
- **Economy.** MC production 6 after G1 and 60 at the end (Claude 2 and 36), plus 5 titanium production.
- **TR late.** 20 until G5, then +10 in G8 (Giant Ice Asteroid twice) and +6 more. Black made 16 global steps;
  Claude made 10 and got 4 TR from cards.
- **Milestone.** Rim Settler in G2. None was reachable for Claude: all three were claimed within 12 minutes.
- **Trades.** Eight trades, each paid with a floater, and four colonies. Claude traded three times.
- **Last generation.** 13 cards, 6 card actions, a city SP, a greenery SP and a patent sale. Claude: 6 cards,
  3 card actions, no SP; it passed at 02:09:17 with 3 M€, 8 minutes before the end.
- The other rivals won on accumulators at low income (red MC production 5, green 7): Jovian Lanterns 9,
  Venusian Animals 13, Pets 7, Asteroid Deflection 8, Physics Complex 12. Claude had Insects 4 and Fish 2.
- Over G8 to G10 Claude turned about 165 M€ into +25 VP before Vermin (6.6 M€ per VP); black gained 53.

## 4. Process facts

- **Runs.** `run-001` lasted 6787 s. The last `waitturn 1500` (#1549) never returned when the game ended at
  02:17:33; the supervisor stopped the run 15 minutes later for lack of a postmortem (rc 143). `run-002` wrote
  the postmortem in 39 s. Total cost $7.02. One auto-compaction at 01:26:10 (G7, 168k to 14k tokens, 32 s).
- **Driver calls, main agent.** About 215 `tm.sh` invocations in 136 Bash calls: `pick` 50, `dpoll.sh` 35 (its
  own loop polling `pending` every 4 s), `pending` 27, `brief` 21, `autopilot` 21, `waitturn` 15, `play` 8,
  `board` 8, `space` 6, `send` 5, `action` 3, `clock` 3, `races` 2, `ma` 2, `turn` 1. Never `stocks`, `synergy`,
  `rivals` or `log`. Every `brief` was `--compact`, and nearly all output was cut with `head`, `tail` or `sed`.
- **Driver calls, subagents.** At least 71, read-only (`brief`, `clock`, `rivals`, `stocks`, `ma`, `races`,
  `board`, `synergy`, `log`).
- **Wall time per generation (minutes).** 7.1, 6.0, 6.9, 7.4, 8.8, 8.8, 9.7, 13.0, 12.8, 17.8; 98 in total.
- **Claude's clock.** 597 s for the whole game; the humans used 1473 to 1818 s. Prompts did not sit open: the
  longest gap I found is 38 s (Pluto discard, 01:26:08 to 01:26:46, during compaction); the rest are 5 to 13 s.
- **Early passes.** Claude passed 3.8, 6.6 and 8.3 minutes before the end of G8, G9 and G10.
- **Subagents.** 16, all Haiku `general-purpose`, in the background: Analyst G1 to G8, Planner G2 to G9; 21 to
  155 s each, about 758k tokens together. None in G10, no Analyst after G8. Several recommendations were wrong
  or unusable: "free" trades with 1 energy in stock, Merchant3 as claimable, Research Outpost "not worth it" in
  the generation it unlocked Interstellar Colony Ship.
- **Autopilot.** 21 launches, G1 to G8 and G10; G9 by hand. Exits: NEW GEN 5, FOLLOW-UP about 9, UNKNOWN PROMPT
  4 (all Pluto owner-bonus discards), BATCH STOPPED 1 (`Card Dirigibles not found`, a stale pick in the tree).
- **Errors.** Four `ERROR` lines for the main agent: `pick yellow` on a select-player prompt (#1181), `play` and
  `space` sent into an open discard prompt (#1366), `action` when it was not our turn (#1409). One `raw` call
  that is not a command (#1183), one unquoted URL (#5). Subagents: `unknown command brief --compact` three
  times and `unknown command log gen 3`.
- **`NOT PASSED`:** none. **`--force`:** once, the pass rule of the G10 tree. **Plan upkeep:** the plan file was
  written at 00:42 with "expected last gen 8" and not touched until the postmortem; `analysis.md` once, in G2.
- **Runner.** `supervisor.out` shows `run-seat.sh: line 149: waitturn: command not found` and a `sleep` usage error.

## 5. Tooling wishes

1. **Table-wide rival cards (item 1).** `brief`, including `--compact`, should print a line for rival cards that
   act on everyone: `red Vermin 3/10 animals: +1 per city placed by anyone; at 10 each city costs its owner
   1 VP (you: 6 cities)`. `play` of a city card should repeat it. The VP line should itemise negative card VP
   (`cards 23 - 6 Vermin`) so a drop is not misread.
2. **State-dependent yields in draft and buy views (items 2, 5, 6).** Next to the card text: `Arctic Algae: 8
   oceans unplaced = +16 plants; playable now, window closes at -10 C`; `Greenhouses: 9 cities = 9 plants (you
   hold 8: 2 greeneries)`; `Trees: needs -4 C, 4 steps away, table can make 8 this gen`. The buy prompt should
   list each drafted card left unbought with that figure.
3. **Award slots (item 3).** `ma` and the turn header should say `AWARD SLOTS: 1 of 3 left (20 M€). You lead
   Biologist 5-3-3. Can fund this gen: black 66, yellow 46, green 43`. `ma` printed "(no description found)"
   for all six awards (#12); it should print the rule.
4. **Idle fleet (item 4).** STOCK ALERTS should carry `FLEET IDLE: energy 4 >= 3. Enceladus 3 microbes ->
   Venusian Insects (+1.5 VP); Pluto 2 cards`. `pass` should refuse with `NOT PASSED` when the fleet is idle,
   the fee is affordable and a trade has a host, inside autopilot and under `--force` as well. Autopilot should
   re-read stock when resources arrive mid-generation.
5. **End-game outlet table (item 7).** In the forecast last generation, one command listing every outlet with
   VP and M€ per VP at the current board: `greenery SP at 49: 4 VP / 23`, `Lagrange: 1 VP / 11`, `Symbiotic
   Fungus: 0 VP (Insects 8, odd microbe scores nothing)`, and whether the oxygen TR is still open.
6. **Plant exposure (item 8).** Alert when plants are 5 to 7 and a rival removed plants this generation: `plants
   7 exposed; black removed 6 from yellow at 01:35`. Suggest placing plant gains in the same turn as a conversion.
7. **Draft affordability (item 9).** Mark each pack card with all-in cost against cash after queued plays (`Big
   Asteroid 30 > 6 left`), and VP or TR per M€. Print where the passed cards go (next player and their tags).
8. **Draft timing.** Put the rubric (requirement distance, budget, synergy) in the pick prompt itself. The
   Analyst cannot return in the 2 to 7 s the seat takes to pick.
9. **Start gate.** Print the start-gate reminder with the corporation prompt, and refuse `initial` until
   `synergy` has been run on the offered corporations and preludes.
10. **Output cutting.** Alerts must be on the first and the last line of every command's output, since the
    seat pipes through `head` and `tail`. `waitturn` should exit with `GAME OVER` when the game ends.
11. **Provisional awards.** Show VP without unlocked award points beside the total (`VP 46, 36 without awards`).

## 6. Checks on the seat's own postmortem

- "cards 17 vs 38-44": true as printed, but it never noticed that 6 of the gap is Vermin. It lists "Vermin 10"
  among rivals' VP accumulators; Vermin scores nothing for red and cost Claude 6.
- "Trade fleet mostly unused: energy production was too low": half right. Production was +1, but 4 energy was
  in stock in each of G7 to G10 from the Callisto bonus.
- "Biologist was never funded because all 3 slots filled by gen 9": true; the slot went at 01:42:23 in G8,
  after two subagents had named it and its price.
- "Ganymede Colony to unlock Omnicourt" is listed under what worked. It was 24 M€ for 3 VP and the tenth
  Vermin animal.
- "Hand bloat: 5-6 requirement-gated animal cards": overstated as a cost. Most came free from Pluto and
  Corporate Archives; the bought ones are item 10.
- Not mentioned at all: Arctic Algae, Greenhouses, Trees, or that no standard project was bought after G1.
