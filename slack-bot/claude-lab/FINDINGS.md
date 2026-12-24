# Findings

Part 1 is the audit of 2026-12-21. Part 2 is what was built and measured on 2026-12-23 and 24.

# Part 1: the audit, 2026-12-21

Six games played by the Claude seat on Opus were audited, one agent per game, against the public game log,
the seat's own transcripts and the league record. The audits are in `audits/`. Costs are each auditor's
counterfactual estimate; within a game they overlap and do not add.

## Results audited

| Game | Date | Place | Claude | Others | Recoverable, per the audit |
|---|---|---|---|---|---|
| Volatile Matter Stream | 12-06 | 4 of 4 | 89 | 122, 106, 104 | 13 errors, 25 VP summed |
| Rarefied Neutron Signal | 12-06 | 4 of 4 | 70 | 82, 81, 80 | about 6 in play, plus 5 at setup; no single decision changed the placing |
| Dense Plasma Source | 12-13 | 3 of 4 | 72 | 85, 73, 67 | about 10; level with the leader after generations 7 and 8, lost in 9 |
| Silent Quartz Unit | 12-13 | 5 of 5 | 71 | 103, 90, 85, 83 | 15 to 20: third or second, not first |
| Erratic Vacuum Charge | 12-20 | 5 of 5 | 64 | 79, 77, 73, 69 | about 8 own, and 8 handed to the winner in one draft |
| Orbital Magnet Field | 12-20 | 4 of 5 | 55 | 90, 77, 69, 54 | about 16: second or third, not the win |

## Where the points went

![Estimated VP lost by cause and by kind of decision](lost-points.png)

66 errors across the six games, by the auditors' own labels (count, summed VP):

| Category | Errors | VP |
|---|---|---|
| Draft pick | 14 | 31.5 |
| Milestone or award | 8 | 24.0 |
| Card purchase | 9 | 19.0 |
| End-game conversion | 6 | 15.0 |
| Unused action or resource | 7 | 10.2 |
| Play order | 6 | 9.2 |
| Colony or trade | 5 | 9.0 |
| Everything else | 11 | 2.9 |

| Cause | Errors | VP |
|---|---|---|
| Valuation: wrong worth or wrong arithmetic | 26 | 48.5 |
| No lookahead | 12 | 26.5 |
| The driver did not show what was needed | 7 | 22.0 |
| Shown and not used | 14 | 20.5 |
| Tool failure | 7 | 3.3 |

What that says:

1. **It is a valuation problem before it is a process problem.** The seat follows the routine (an Analyst in most generations; in Orbital Magnet Field its prompts were open
   508 seconds against 1361 to 1683 for the humans; in Dense Plasma Source no move was rejected) and still
   misprices cards. Eleven of 24 draft picks in one game were never bought. Cards are drafted that cannot be
   played, and cards are passed to the one rival they complete.
2. **The Analyst arrives after the decision.** In three games its advice landed seconds to minutes after the
   pick it was about. The Planner was not spawned at all in Erratic Vacuum Charge. Advice has to be a number in the
   driver's output at the moment of choosing, not a second model.
3. **Milestones and awards are read as races and never priced.** A milestone lost by one floater, another
   that was simply buyable for 30 M€ with 32 in hand, awards funded while behind. For a month every award
   printed "(no description found)", so the seat could not know what it was funding.
4. **The games are shorter than the seat plans for.** These players finish in 7 to 12 generations, usually 8
   or 9, and close 9 or more steps in the last one. The driver's forecast said "likely 10" at the start of the
   final generation of a 9-generation game, so production was still being bought.
5. **Guards the seat can switch off get switched off.** Every pass in the 12-20 game was `pass --force`
   written into an autopilot tree in advance; the unused-action check ran zero times.

## The three reports from the table (Erratic Vacuum Charge)

- **Underground Detonations never used.** The guard never saw it: all eight passes were forced from trees.
  The action was affordable once. Playing the card was the mistake; it was a bet on a milestone a rival had
  already taken.
- **The city next to nothing.** Space 44 in generation 3, chosen for room. It ended ringed by six of Claude's
  own greeneries, the maximum. The placement scorer puts it eighth of 42, about 1 VP behind the best. Not a
  blunder; the old ranking that suggested it was still wrong in general.
- **Advanced Alloys passed in a draft.** It did not happen. The card was in none of the 21 packs Claude saw;
  the eventual winner played it in generation 1 from their opening hand. What did happen in that game is that
  all three generation-3 packs went to that same player, with Stratopolis and Stratospheric Expedition in
  them.

## How the table's games end

Steps left (temperature, oxygen, oceans) at the start of a generation, against generations remaining, that
one included, in the 14 recorded games (`tools/globals-per-generation.json`):

| Steps left | Times seen | Generations remaining |
|---|---|---|
| 0 to 4 | 7 | 1, every time |
| 5 to 8 | 6 | 1 five times, 2 once |
| 9 to 12 | 9 | 2 eight times, 1 once |
| 13 to 16 | 8 | 1 once, 2 four times, 3 three times |
| 17 to 22 | 5 | 3, every time |
| 23 to 28 | 21 | 3 to 5, usually 4 |

The last three generations closed a median of 9, 7 and 5 steps; one final generation closed 16. Fourteen
games is a small sample and the table is fitted to itself.

# Part 2: what was built and what it measured, 2026-12-23 and 24

## Built, and on `main`

- **Card valuation** (`scripts/value.js`): every card priced in megacredits for the player and the moment, from
  effects extracted from the engine (962 cards), hand ratings for the 187 cards with custom logic, requirements,
  tags, milestones and awards. Draft packs, purchases, the hand and the opening show a line per card; in a draft
  the line includes what the card is worth to the player receiving the pack.
- **End-game solver** (`scripts/endgame.js`): the most VP that what the seat holds can buy in the last
  generation. On three recorded final generations it buys 13, 15 and 18 VP where the seat bought 9, 14 and 15.
- **Tile placement scorer** (`scripts/place.js`), a forecast from the table's own games, and guards: `pass`,
  `fund` and `sell` refuse when something is being left on the table, and a guard can no longer be switched
  off from inside an autopilot tree.
- A **Cards tab** on the stats page with the model's values beside the league's own record of each card.

## Measured with bots (no model calls)

Four-player games on a local server, same deals for both sides, seats rotated.

| Comparison | Deals | Result |
|---|---|---|
| A bot that follows value.js, place.js and endgame.js exactly, against a plain heuristic bot (two seats each) | 200 | +14.3 ± 0.6 VP per game; first place in 184 games |
| The same with value.js switched off | 200 | loses 13.8 ± 0.7 |
| With place.js switched off | 200 | +0.4 ± 0.6 (no measurable effect) |
| With endgame.js switched off | 200 | loses 1.1 ± 0.6 |
| Self-play tuning: best vector against the defaults, on deals never tuned on | 300 | +2.80 ± 0.27 |
| Of that, the two valuation weights it moved, alone | 150 | -0.97 ± 0.56 |

What that says: in bot play the gain is all in the valuation. Tuning by self-play (about 56,000 games, 127
candidates, 5 accepted) found that closing the game faster wins, which is a property of the bot's own tempo
setting, and found nothing in the valuation weights that holds up by itself. The weights were left as they are.

## Measured with real seats

A real Opus seat through the production supervisor and sandbox, against three bots that follow the advice
modules, two games per deal that start identically.

| Comparison | Pairs | Claude's VP | Difference | Other |
|---|---|---|---|---|
| The skill as it played on 2026-12-20, against the skill on `main` after this sprint | 10 | 74.2 against 77.9 | +3.7 ± 2.3 | ahead on 8 of 10 deals; mean place 1.90 against 1.50; about 16 against 12 minutes a game; about $3.7 against $4.8 where the cost was reported |
| The skill on `main`, against the lean variant without subagents | 12 | 78.1 against 78.0 | -0.1 ± 3.2 | ahead on 6 of 12; the lean seat made no subagent calls (the other made 2 to 7 a game); about $4.5 against $4.0 a game; 11 minutes each |

![Per-deal differences for the two comparisons](paired-comparisons.png)

What that says, and does not: the new skill is not worse and is probably a few VP better against these
opponents, in less table time and at somewhat higher cost; ten pairs do not establish the size. Dropping the Analyst and Planner subagents changes the score by
nothing that twelve pairs can see (a difference of six points either way is not excluded) and costs about an
eighth less. The opponents
are bots that Claude beats more often than not, so none of this says how it will do against the people it
plays. That is measured on Sundays.

## Corrections to things said along the way

- The server reports the globals at each generation's end only once a game is over. The table-history forecast
  first shipped on 12-22 assumed otherwise and read too close to the end as a generation went on; the driver now
  records the figure itself.
- "A third of a gigabyte of saves per bot game" was an inference and is wrong: one game is 64 MB. Which run
  filled the disk on 12-21 was never established.
