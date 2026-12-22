# Audit: Erratic Vacuum Charge (2026-12-20)

Claude, orange, Nirgal Enterprises with Allied Bank and Established Methods: 64 VP, 5th of 5 (black 79, yellow 77,
blue 73, green 69). Elysium, 5 players, 8 generations, 86 minutes. Times are UTC as logged (local is UTC-8); `#n` is a
line number in `logs/run-002.jsonl`, `r1 #n` in `run-001`.

## Verdict

- Level after generation 7 (59 against 66, 60, 60, 58), then +5 in generation 8 while black made +21 and yellow +17.
  Claude entered the last generation with 49 M€ and two cards in hand (Bushes, Space Port Colony); black entered it
  with 46 M€, 7 titanium worth 5 each and ten cards.
- Its board play converted well: 17 tile VP, the most at the table, plus Gambler and Cultivator for 0 M€. The decisions
  I can cost add up to roughly 6 to 9 VP of its own, which is 3rd or 4th place, not the win.
- The largest effect is on the winner's score. About 11 of black's 48 card VP sit on cards Claude passed directly to
  black while keeping cards it never bought or could not play for five generations. Black won by 2.
- Process: every decision was made within seconds, from trees written before the Analyst's report arrived. No
  `synergy` call on any of 21 packs, every pass was `pass --force`, no Planner ran.

## 1. Arc (end of each generation)

| Gen | Claude VP / TR / M€ prod / plant prod | VP leader: VP / TR / M€ prod | Gap | Table-high TR, M€ prod (green) | What Claude did |
|---|---|---|---|---|---|
| 1 | 28 / 21 / +8 / +1 | yellow 37 / 23 / +2 | -9 | 24, +10 | Luna colony, asteroid, fund 2 awards, Gambler, Hermetic, Underground Detonations |
| 2 | 28 / 21 / +10 / +4 | yellow 39 / 23 / +2 | -11 | 26, +10 | Designed Microorganisms, Cartel, Moss |
| 3 | 31 / 21 / +11 / +4 | yellow 43 / 23 / +2 | -12 | 26, +12 | City SP at 44; lost 3 plants to Comet |
| 4 | 39 / 23 / +11 / +4 | blue 42 / 26 / +3 | -3 | 30, +12 | Floating Refinery, greenery SP 35, greenery 36; bought no cards |
| 5 | 45 / 25 / +14 / +4 | blue 48 / 28 / +4 | -3 | 35, +12 | Conscription + Domed Crater at 37, greenery 45, greenery SP 43 |
| 6 | 49 / 25 / +14 / +4 | blue 59 / 31 / +5 | -10 | 39, +21 | Stanford Torus, Sky Docks; passed with 14 M€ |
| 7 | 59 / 29 / +16 / +4 | blue 66 / 34 / +9 | -7 | 41, +25 | greenery 28, Wave Power, Shuttles, Shipment to Earth (+3 TR), greenery SP 52 (no TR, O2 was full) |
| 8 | 64 / 30 / +16 / +7 | black 79 / 31 / +7 | -15 | 44, +25 | Bushes, Grass, greenery 51, St. Joseph + cathedral, asteroid, final greenery 58 |

Claude spent to within 1 to 6 M€ every generation except 6. It had the table's highest M€ production after generation 5
and the lowest TR but one at the end. VP gained per generation: Claude 8, 0, 3, 8, 6, 4, 10, 5; black 2, 0, 4, 4, 4,
12, 12, 21.

## 2. Costly decisions

Costs are in Claude's own VP unless marked relative (VP removed from a rival). Ordered by size.

**E1. Gen 3 draft, 02:19:20 to 02:20:14: all three packs fed black.** `pick "Bushes"` passing Stratopolis, Mining Area,
Magnetic Field Generators; `pick "Floating Refinery"` passing Stratospheric Expedition, Power Supply Consortium;
`pick "Nitrogen from Titan"` (not bought) passing Titanium Mine.
- Saw: the pack text and "pass the rest to black" (#194). Stratopolis read `req:sciencetag>=2 1VP/3res`. It ran no
  `rivals`, `synergy` or `brief` before picking. The driver knew the fit: `rivals`, run by the Analyst 34 s after the
  first pick (#217), printed for black `space6 science2 power2 venus2` and `passed to them ... VP/tag-fit: Stratopolis,
  Stratospheric Expedition, Power Supply Consortium`.
- Better: keep Stratopolis (unplayable for us, playable by black that turn) and Stratospheric Expedition.
- Cost: 8 relative. Black's Stratopolis 5 VP (15 floaters) + Stratospheric Expedition 1 + Atalanta Planitia Lab 2
  (drawn by it, log 02:23:13), against about 1 VP of our own from Bushes (4 plants in gen 8) and 0 from Floating Refinery.
- `draft pick`, `info-missing` (the draft view says nothing about the receiver; the fit is printed only after the pass).

**E2. Industrialist never contested, gens 5 to 8.** Claude was tied first at gen 4 (5, 5, 5) and one behind at gen 5
(blue 7, us 6). It then paid for Domed Crater with 4 steel and gave up energy production twice (Domed Crater, Shuttles).
It finished on 1 against blue 6 and yellow 6, who shared first.
- Saw: `ma` printed "(no description found)" for all six awards, all game (r1 #13, #119). The gen-5 Analyst wrote "The
  metric isn't in the card DB, so check it before buying Domed" (#399), 5 s after the tree had launched. The main thread
  ran `races` three times, all in gen 1. The metric is steel + steel production + energy production (Industrialist.ts).
- Better: pay Domed Crater and the cathedral in M€ (10 M€) and skip Shuttles: final score 7, sole first. Or late: a
  Ceres trade in gen 8 (4 steel for 9 M€, one of two idle fleets) with the cathedral paid in M€ reaches 6, a three-way tie.
- Cost: 3, as an expectation (inferred). Unanswered it is +5 -1 (Shuttles) = +4, and -3 each for blue and yellow, who
  moved after Claude's last pass and could have answered; yellow burning 4 steel at 03:09:20 suggests it was not watching.
- `milestone/award`, `info-missing`.

**E3. Gen 7 draft pick 1, 02:51:52.** `pick "Ice Moon Colony"` (not bought) passing Red Spot Observatory, Lunar Exports,
Market Manipulation to black. Black played Red Spot Observatory 2.5 min later: 2 VP, 2 cards, a science tag (+1 Venusian
animal). Better: keep it. Cost: 3 relative, 0 own. `draft pick`, `info-missing`, as E1.

**E4. Gen 4 research, 02:26:53: `pick` with no names.** Narration: "bought no cards (O2-gated ones are stuck at 2%)".
Left behind: Windmills (6 M€, 1 VP, O2 7%, steel-payable) and Livestock (13 M€, 1 VP per animal, O2 9%). In the draft
it had passed House Printing (1 VP) and Teslaract (1 TR), both steel-payable, with 3 steel flagged NO SINK.
- Saw: the gen-3 `clock` forecast "earliest 8, likely 9" (#217, in the Analyst's output only), which requires 12 oxygen
  steps in five generations. Oxygen reached 9% at 02:44:23, before Claude's first turn of gen 6.
- Better: buy both for 6 M€ (it passed gen 4 with 5 M€, gen 6 with 14). Livestock played first turn of gen 6 runs 3 times.
- Cost: 1.5 net. Gross 4 (Windmills 1, Livestock 3), less one final greenery lost to -1 plant production and about
  16 M€ displaced from gens 6 to 8.
- `card purchase`, `no-lookahead`. The seeded lesson "Don't hoard requirement-gated cards whose global parameter is not
  moving" was applied without the clock.

**E5. Underground Detonations: 9 M€, action never used.** See "Reported from the table" 1. Cost: 2 (1 for the 9 M€
sunk, about 1 for the early use forgone). `unused action or resource`, `info-ignored`.

**E6. Benefactor funded from 3 TR behind, 02:10:31.** `fund "Cultivator"`, `fund "Benefactor"` as the first action,
to fill the last two slots and lock Gambler (5 VP, sound). Benefactor then paid green 5 and blue 2; Claude was never
above rank 3 on it and finished 5 VP behind green.
- Saw: TR green 24, yellow 23, us and blue 21 (from the log order; `races` at gen 2 start: rank 4, margin -3); award
  descriptions missing; its plan guessed "Benefactor (TR)".
- Better: unclear even in hindsight. The other open awards (Physicist, A. Zoologist, Visionary) would have paid black
  or yellow, the top two. For Claude's own rank Benefactor was the worst pick; for the title race it was not.
- Cost: 0 own, 5 relative to the place above. `milestone/award`, `info-missing`.

**E7. Decisions outran the information (all generations).** `time/process`, `info-ignored`. Not costed separately; it
is the mechanism behind E1 to E5.
- Setup: `initial` with corp, preludes and four cards went out at 01:50:32 (r1 #43), under a minute in and before the
  first Analyst was spawned (01:50:54); the humans took until 02:06:11. The driver's "do the Start gate before the first
  game action" notice is printed in the reply to `initial`, which is that action. (Nirgal itself paid: 10 VP for 0 M€.)
- Draft picks were sent 8 to 12 s after each generation started, buy prompts answered in 5 to 10 s.
- In gens 3 to 7 the first pick went out 2 to 3 s before the Analyst was spawned, and the report came back 5 to 37 s
  after the autopilot tree had launched. Each time the narration acknowledged it and changed nothing ("Analyst notes
  saved mentally", #260). `analysis.md` was written once, four lines, in gen 2. Gen 8 had no Analyst.
- Main-thread calls: `synergy` 0, `rivals` 0, `stocks` 0, `races` 3 (all gen 1). Game clock: Claude 380 s, humans 1014-1748 s.

**E8. Dead purchases.** Floating Refinery: 10 M€ and five actions returned 2 titanium and 4 M€, 0 VP. Space Port
Colony: bought for 3 M€ with two colonies in play (1 VP per 2 colonies, costs 27); its tree rule `"spc" when mc >= 27`
failed to fire only for lack of cash. Nine of 21 draft picks were never bought. Cost: about 1. `card purchase`, `valuation`.

**E9. Trade fleets: 0 trades in 8 generations, two fleets from gen 6.** Gen 3: Luna paid 10 + 2 (own colony) for a
9 M€ fee; the Analyst said "take it this gen" (#251) after the tree had launched; black took Luna at 13 a generation
later. Few other tracks beat the fee for a seat with no energy or titanium. Cost: about 0.5. `colony/trade`, `info-ignored`.

**E10. Sky Docks' discount missing on four plays.** With Sky Docks in play, Bushes cost 9 and Shipment to Earth 14
(-1, and -2 from Shuttles), but Wave Power 7, Shuttles 9, Grass 10 and St. Joseph 6 were paid at printed cost (game log
02:54:37, 02:56:18, 03:04:09, 03:05:06; the M€ totals in #588 and #680 agree). The four were bought in the generation
they were played. The driver pays the server's `calculatedCost`; I did not find which side is wrong. Cost: 4 M€, about
0.4. `other`, `tool-failure` (unverified).

Things I checked and do not count as errors: the city at 44 (below), Domed Crater at 37, the gen-7 greenery SP at 52
(2 VP for 23 M€ after oxygen closed, better than the 14 M€ asteroid), Titanium Mine to black (the alternative was to
pass Nitrogen from Titan, worth more to Saturn Systems), the gen-8 line (about 10.6 M€ per VP with what was in hand).

## 3. Against the winner

Black 79 = TR 31 + cards 48 (no tiles, awards or milestones). Claude 64 = TR 30 + cards 7 + tiles 17 + Gambler 5 + Cultivator 5.

- Three accumulators with an action each, fed every generation: Venusian Animals 14 VP, Stratopolis 5, Extremophiles 4.
  Black took 123 actions to Claude's 69.
- Titanium: production rising to 7, each worth 5 (Advanced Alloys was in its opening hand): up to 35 M€ a generation
  toward space cards.
- Five trades (Luna 13 M€, Titan twice, Miranda twice for 4 animals) on energy and titanium. Claude made none.
- A hand held for the last generation: eight cards played in gen 8, +21 VP (six VP cards, 4 TR, resources).
- From Claude's packs: Stratopolis 5, Stratospheric Expedition 1 and Atalanta Planitia Lab 2, Red Spot Observatory 2,
  Adaptation Technology 1 (passed in gen 5 for Domed Crater, a correct pick), two Venusian animals from those science
  tags, and Titanium Mine. About 13 VP in all, 11 of it avoidable at no cost to Claude (E1, E3).
- Yellow (77): 26 card VP from 14 cards, paid for by actions that never show as production (Electro Catapult 7 M€ a
  generation, Hospitals 3 to 9).

## 4. Reported from the table

**1. Underground Detonations.** The guard never saw it.
- "NOT PASSED" and "unused card actions" occur 0 times in both transcripts. All eight passes were `["pass", "--force"]`
  rules inside autopilot trees (nine trees carried one), written before the turn was played. In tm.js `--force` skips
  the check before it looks: `const unused = force ? [] : T.unusedActions()`.
- Had the guard run, it would have named the card once. The action costs 10 M€ and the guard drops disabled actions;
  M€ at the eight passes was 4, 1, 1, 5, 6, 14, 4, 5. So: unaffordable at seven passes, affordable and overridden blind
  in gen 6. This is inferred from the M€ arithmetic and from the current tm.js (last changed 2026-12-07); I could not
  check the copy the seat ran.
- No tree ever held `["action", "Underground Detonations"]`, though the plan file says "Every action used: Underground
  Detonations action ... (rule in tree)". The card is not mentioned in narration between 02:10:38 and the postmortem.
- Was it sound? Buying it (3 M€ at setup) was a bet on Generalist, which also needed a titanium-production card Claude
  did not hold; blue completed Generalist from a prelude. Playing it was not sound: `races` at 02:09:34 showed
  "Generalist (need 6): blue 6!" (#39), the log tail at 02:10:16 showed "blue claimed Generalist milestone" (#60), and
  the tree written at 02:10:36 still held `{"id": "ud", "when": "mc >= 6", ...}` (#78). It was played at 02:12:14 and
  Claude passed 2 s later with 4 M€. The card pays only if the action is fired early: once in gen 2 gives +2 heat
  production, 12 heat by gen 8, which with the 4 heat Claude left stranded is two temperature steps for 10 M€,
  and temperature was the last track to close.

**2. The city adjacent to nothing.** Gen 3, 02:21:45: `sp City` then `space 44`, from autopilot rule `city` with
fallbacks `44|50|57|47`, 25 M€.
- Reason given (02:20:37, #243): "planning the first city (SP) at 44 — plant-bonus area with room for greeneries on
  35/36/43".
- What the driver showed (`board`, 02:20:32, #238): eight CITY candidates in this order: 57, 16, 44, 47, 50, 15, 48, 49.
  Seven read "adj emptyLand×6", including "44(7,5) land bonus:plant | adj emptyLand×6"; 16 read "adj ocean×1(+2mc),
  emptyLand×5". The list keeps only spots with no adjacent city and sorts by gap to our cities, our tiles, then empty
  plus ocean neighbours, then bonus. With no tiles of ours it ranks emptiness first, and it never offered the legal
  spots beside yellow's greenery at 34 (35 and 43), which score 1 VP at once.
- The Analyst said "place at 16 this gen" (#251), 6 s after the tree launched.
- Outcome: all six neighbours of 44 ended as Claude's greeneries (35, 36, 43, 45, 51, 52). That is 6 VP, the most a
  city can score, plus 5 plants from those tiles' placement bonuses. I do not count it as an error. If the report
  meant Stanford Torus (gen 6), that city is off-planet by its card text: 2 VP, no adjacency.

**3. Advanced Alloys.** Claude did not pass it; it was never in a pack Claude saw.
- All 21 packs and 7 buy prompts are in the transcript and none lists it. The name occurs once in Claude's logs, in a
  game-log tail: "black played Advanced Alloys [ -9:r:mc: ]" at 02:10:06, in gen 1. The first draft began at 02:12:52,
  `initialDraftVariant` is false, and black kept 8 of its 10 opening cards. It came from black's opening hand.
- So there is no pick, no `synergy` output and no Analyst comment about it. What may have been meant is E1: in gen 3
  every pack went to black, the Advanced Alloys holder, including Titanium Mine (played by black in gen 4) and
  Stratopolis.
- For those packs: `synergy "<pack>"` was not called, there or anywhere in the game. The gen-3 Analyst was spawned 2 s
  after the first pick and reported after all three picks and the buy. On the packs it said only: Power Supply
  Consortium "cheap for black, so skip", Floating Refinery "disabled (0 Venus tags); skip" (already picked, later bought
  and played), Stratospheric Expedition "weak". Nothing on Stratopolis or Titanium Mine.

## 5. The restart

- What was lost. The setup Analyst was not killed mid-work. It finished at 01:51:31 (status `completed`, r1 #80) with a
  full report, 40 s before the kill at 01:52:11, while the main thread sat in a foreground `waitturn 300`. The main
  thread never read it. On resume the harness said "Background agent "Analyst gen 1 setup" didn't finish before the
  previous session ended" (#1) and Claude did not spawn another.
- Analyst afterwards: none for gen 1, whose action phase (both awards, Underground Detonations) ran on no analysis.
  Then one per generation from 2 to 7 (Haiku, background, 1.4 to 2.4 min each), none in gen 8. So it recovered in
  form; in substance each report arrived after the decisions it covered (E7).
- Planner: never spawned, in either run. Not caused by the restart. The driver's generation-start notice lists
  "2. Planner", but Claude piped the command that carries it through `| tail -1` (`| tail -2` in gen 2) and saw only
  its last line. "gate done" was never said.
- Cost: no table time. The humans were choosing corporations until 02:06:11, and Claude's first prompt after the resume
  was answered at 02:07:18, 7 s after black's prelude. The lost report was the only one of the game that would have
  arrived before its decisions, and it said "Underground Detonations — sell or hold ... Only play when we have the M€
  to use it". Plausible cost: the 6 M€ play, under 1 VP. It gave no advice on awards (rival corps were not yet visible).

## 6. Process facts

- Driver calls: 131 by the main thread (`pending` 36, `pick` 30, `brief` 16), 48 by subagents. Autopilot: 11 launches.
  `--force`: in 9 trees, used by 8 of 8 passes.
- Wall time per generation, minutes: 23.1 (16.5 of it the humans' setup), 6.3, 6.4, 6.5, 9.7, 9.9, 9.5, 14.2. Prompts
  did not sit open: 380 s of game clock in total, about 5.5 s per action.
- Subagents: 7 Analysts (r1 01:50:54; 02:12:59, 02:19:22, 02:25:46, 02:32:16, 02:41:59, 02:51:55), all Haiku. Planner 0.
- Driver errors: `ERROR` 0, `NOT PASSED` 0. Two `unknown command brief --compact` (Analysts quoting the flag inside a
  loop), one `unknown command colonies`, one unquoted-URL glob failure at start, one blocked `sleep 100`, exit 137 at
  the kill. `waitturn` twice outran the 120 s foreground limit and was moved to the background.
- Cost: $4.00 (Opus $3.91, Haiku $0.09), 16 minutes of API time.

## 7. Its postmortem, checked

- "Card VP was the whole gap": true against black (48 to 7); it omits that Claude's packs supplied about 13 of the 48.
- "no colony track ever beat the 9 M€ fee": false for Luna in gen 3 (10 + 2 against 9). "3 colonies in play": 2.
- "skipped Livestock ... would have run 2-3 gens": true (3), but the net is about +1 VP, not the main loss.
- "funded Benefactor while 4th on TR": 4th by the end of gen 1; tied 3rd with blue at the moment of funding.
- Not mentioned: the passes to black, `--force` on every pass, Analyst reports arriving late, no Planner, Industrialist.

## 8. Tooling wishes

1. Draft view (E1, E3): beside each card print the receiver's fit, which `rivals` computes only after the pass
   (`-> black: req met (science 2), 2 floater hosts`), and mark cards we cannot play soon (`Bushes: temp -28, needs -10,
   9 steps`). `pick` should warn when the kept card is unplayable now and a passed one is playable at once by the receiver.
2. Pass guard (E5): reject a bare `["pass", "--force"]`; require the skipped cards by name, and refuse `play` of an
   action card while the tree has no `action` rule for it. Test affordability against M€ at the start of the turn, not
   at the pass, when the money is gone. At each research phase print action cards with zero uses and their sunk cost.
3. Awards (E2, E6): `ma` and `races` must print each award's metric (the source has `description`; the driver printed
   "no description found" for all six). For a funded award print the cheapest route to tie or lead (`Industrialist: -5;
   Ceres trade +4 steel for 9 M€; Power Plant SP +1 for 11`). `fund` should name the projected winner before it acts.
4. Requirement-gated cards (E4): at the buy prompt print the forecast generation in which the requirement is met, from
   `clock`, and the uses left after it: `Livestock: O2 9% est gen 6, 3 uses`.
5. Generation-start routine (E7): the notice is multi-line and attached to the first `pick`, which the seat pipes
   through `tail -1`. Make it one line, or have `autopilot` refuse a generation-N tree until an analysis file for
   generation N exists. Print the start-gate notice on the first `brief`, not in the reply to `initial`.
6. Resume (restart): when a background agent's output file ends in a completed report, the runner should hand that
   report to the resumed session instead of "didn't finish".
7. `board` CITY list: rank by VP available (adjacent greeneries of any colour now, own slots later, ocean slots), not
   by empty neighbours, and include spots beside rival greeneries.
8. Trade (E9): at research and at each turn print the best trade net of fee including our colony bonus, and who can
   take it before us.
9. Payment (E10): log when a card is paid at printed cost while a discount card is in our tableau.
10. Buy prompt (E8): evaluate scaling text against the live count: `Space Port Colony: 2 colonies in play -> 1 VP for 27`.

## Caveats

- Relative costs (E1, E3, E6) would not have changed Claude's own place; black 11 lower makes yellow the winner.
- E2 is an expectation over a contested award; blue and yellow could have answered.
- tm.js and SKILL.md were read from `~/src/terraforming-mars` at its current head, not from the seat's plugin copy.
- Thinking blocks in the transcripts are almost all empty, so reasons are taken from narration and plan files.
