# Realized-value ledger: what cards returned, against what the valuation model said
Built from 16 recorded games (ended 2026-11-22 to 2026-12-28; lengths 7 to 12 generations), 2303 cards in tableaus at the end, 2303 of them matched to a play in the log. Regenerate with `node build-ledger.mjs && node report.mjs` (about a second; no model calls).
Units: M€ of the moment the card was played, at the model's own unit prices (`value.js` `unitValues`) with the number of production phases that really remained. "Predicted" is `valueCard` less its `tags` and `pay` parts, which have no realized counterpart. Two predictions are given: with the true number of phases left (isolates what the card did from how long the game ran), and with the phases `clock.js` `tableForecast` would have given at the start of that generation (what the seat would have been shown).

## What each column is
| Quantity | Status | How |
|---|---|---|
| Generation played, game length, phases remaining | measured | the log is stored per generation; "${0} played ${1}" |
| Payment | measured for project cards | the play line carries it ("-3 titanium -17 M€"); preludes and corporations print none |
| VP scored by the card, resources on it at the end | measured | `victoryPointsBreakdown.detailsCards`, `tableau[].resources` in the end state |
| Action uses, and in which generations | measured | "${0} used ${1} action" lines after the play |
| Whether an unused action could have been used | not recoverable | stock (titanium, energy, M€) is not in the record |
| Production, resources, cards and tiles a card gave | derived by sequence | the acting player's gains between the card's line and the next action line; the log names no source |
| Gains the log names a card for ("because of", "from") | measured | credited to the named card, not to the card being played |
| Track steps and TR | derived | tiles are logged; other raises come from the card's declared effect, capped by the running track; checked below |
| Production phases a production step was received for | derived | phases remaining after the play; a later loss of that production is not traced back |
| City VP | derived | greeneries adjacent to the logged space on the final board (61-hex boards only) |
| Discount given | derived | the card's declared discount applied to each project card the player played later |
| Cost of an action use | declared, not logged | the option the log shows was taken, priced at the time of the use; hand-written actions have no cost on record |
| What a plant, a heat, a drawn card or a VP was worth | not tested | the model's price is used on both sides; the ledger tests quantities and timing, not prices |
The reconstruction that the derived columns rest on, against what the record states at the end: terraform rating exact for 72 of 72 players; steps raised per player and track 288 of 288; track values at each generation's end 571 of 572; resources on cards 2284 of 2303; production 366 of 432 exact and 65 more within 2 (production feeds only the prediction's context).
Left out because the log ties them to nothing the sequence rule can place: 276 gains by another player inside a card's block (untagged triggers such as a city bonus), 194 inside trades and colony builds (colony bonuses), 62 action uses whose option the log does not decide (Jupiter Floating Station 5, Vermin 19, Applied Science 18, Mohole Lake 9, Titan Shuttles 8, Energy Market 3), 0 unresolved choices of track.
The prediction's context is rebuilt from the log at the moment of play: tags, production, tableau, resources on cards, discounts, tracks, cities, greeneries and colonies. Not available: the hand (so no hand synergies), stock (only the metals actually paid), milestone and award standing (no M&A part).

## 1. By effect class: predicted against realized
Mean M€ per card of the part named, for the cards of each class. "High" and "low" count rows where the model was more than 1 M€ above or below what happened. The standard error treats rows as independent, which they are not (the same player, the same game), so read it as a floor.
| Class | Part | Rows (cards) | Predicted, forecast length | Predicted, true length | Realized | Gap (realized - predicted) ± s.e. | s.d. | Model high / low |
|---|---|---|---|---|---|---|---|---|
| VP per resource, with an action | total | 115 (23) | 29.3 | 29.4 | 24.8 | -4.6 ± 1.2 | 13.3 | 66 / 38 |
| VP per resource, fed by triggers only | total | 33 (7) | 33.9 | 34.1 | 33.6 | -0.5 ± 2.9 | 16.6 | 20 / 13 |
| Static VP | VP | 754 (112) | 15.0 | 14.9 | 14.9 | -0.0 ± 0.0 | 0.0 | 0 / 0 |
| VP counted on the table (per tag, city, colony) | VP | 27 (6) | 38.8 | 38.6 | 43.3 | +4.7 ± 1.5 | 7.8 | 4 / 15 |
| M€ production (cards giving only that kind) | prod | 316 (65) | 7.0 | 7.1 | 7.1 | -0.0 ± 0.1 | 1.0 | 10 / 6 |
| steel production (cards giving only that kind) | prod | 30 (10) | 5.6 | 5.8 | 6.8 | +1.0 ± 0.6 | 3.5 | 1 / 4 |
| titanium production (cards giving only that kind) | prod | 116 (19) | 9.8 | 9.8 | 10.0 | +0.2 ± 0.2 | 1.9 | 4 / 6 |
| plants production (cards giving only that kind) | prod | 105 (31) | 8.7 | 8.9 | 8.8 | -0.0 ± 0.1 | 1.1 | 2 / 2 |
| energy production (cards giving only that kind) | prod | 148 (32) | 11.1 | 11.3 | 11.7 | +0.4 ± 0.2 | 2.2 | 0 / 12 |
| heat production (cards giving only that kind) | prod | 41 (13) | 8.6 | 8.6 | 8.5 | -0.1 ± 0.1 | 0.9 | 2 / 1 |
| TR and track raises | TR | 329 (73) | 19.8 | 19.8 | 20.5 | +0.7 ± 0.2 | 2.9 | 0 / 17 |
| Card draw on play | cards | 203 (38) | 8.3 | 8.3 | 7.8 | -0.5 ± 0.1 | 1.9 | 48 / 5 |
| Discounts | discount | 109 (17) | 13.6 | 13.6 | 14.4 | +0.7 ± 0.6 | 6.0 | 46 / 45 |
| City placers (tile part) | tiles | 128 (26) | 13.6 | 13.6 | 14.3 | +0.7 ± 0.8 | 9.3 | 24 / 42 |
| Ocean placers (placement bonus; the TR is above) | tiles | 78 (17) | 5.1 | 5.1 | 6.3 | +1.2 ± 0.3 | 2.9 | 12 / 27 |
| Greenery and special tiles (placement bonus) | tiles | 71 (16) | 4.0 | 4.0 | 5.0 | +1.0 ± 0.4 | 3.8 | 11 / 40 |
| Actions without VP per resource | action | 274 (64) | 9.7 | 10.2 | 12.3 | +2.2 ± 0.6 | 9.6 | 88 / 131 |
| Hand-rated cards: realized is a lower bound | total | 232 (47) | 14.2 | 14.2 | 11.0 | -3.2 ± 0.7 | 11.3 | 137 / 68 |
![Realized minus predicted by effect class](gap-by-class.svg)

Classes where the gap is more than two standard errors and at least 1 M€ a card:
- VP counted on the table (per tag, city, colony): model low by 4.7 M€ a card (12% of the prediction), 27 rows.
- VP per resource, with an action: model high by 4.6 M€ a card (16% of the prediction), 115 rows.
- Hand-rated cards: realized is a lower bound: model high by 3.2 M€ a card (22% of the prediction), 232 rows.
- Actions without VP per resource: model low by 2.2 M€ a card (21% of the prediction), 274 rows.
- Ocean placers (placement bonus; the TR is above): model low by 1.2 M€ a card (24% of the prediction), 78 rows.

Production is where length matters most. Steps of production gained in a card's block, the phases the forecast promised and the phases that came:
| Kind | Rows | Steps gained | Phases forecast (mean per step) | Phases received | Steps with at most 1 phase left | with none |
|---|---|---|---|---|---|---|
| M€ | 432 | 1223 | 3.23 | 3.32 | 33% | 18% |
| steel | 56 | 72 | 4.40 | 4.61 | 24% | 7% |
| titanium | 144 | 196 | 3.76 | 3.83 | 26% | 14% |
| plants | 135 | 203 | 3.01 | 3.11 | 38% | 22% |
| energy | 196 | 371 | 3.83 | 3.96 | 21% | 10% |
| heat | 73 | 151 | 4.44 | 4.40 | 15% | 11% |

VP counted on the table, in VP (prediction divided by the VP price at the time):
| Card | Plays | VP expected | VP scored |
|---|---|---|---|
| Ganymede Colony | 7 | 4.4 | 4.7 |
| Immigration Shuttles | 5 | 3.4 | 4.0 |
| Space Port Colony | 5 | 2.7 | 3.2 |
| Water Import From Europa | 5 | 4.3 | 4.4 |
| Io Mining Industries | 4 | 3.5 | 4.0 |

Card draw on play in cards: 346 declared on 193 rows with a plain count, 352 logged in those cards' blocks. The M€ gap in the table is the premium the model adds for "look at more, keep fewer" and for filtered draws, which the realized column does not price: a price, not a quantity.

Discount cards, the M€ they took off later cards (not discounted for time) against the plays that followed:
| Card | Plays | Mean phases left when played | Project cards played afterwards | M€ off in total | Predicted discount part | Realized |
|---|---|---|---|---|---|---|
| Earth Catapult | 11 | 3.6 | 18.5 | 36.3 | 27.3 | 26.2 |
| Solar Logistics | 9 | 3.8 | 20.7 | 7.0 | 5.7 | 4.9 |
| Venus Waystation | 8 | 4.4 | 24.4 | 7.8 | 5.1 | 5.9 |
| Anti-Gravity Technology | 8 | 1.8 | 17.0 | 33.8 | 22.2 | 30.5 |
| Earth Office | 8 | 2.9 | 16.0 | 10.8 | 7.5 | 9.6 |
| Shuttles | 8 | 1.6 | 9.4 | 6.3 | 8.6 | 5.9 |
| Sky Docks | 8 | 3.6 | 18.0 | 18.0 | 14.6 | 12.9 |
| Quantum Extractor | 8 | 3.3 | 18.3 | 11.5 | 12.6 | 9.6 |
| Teractor | 7 | 7.3 | 36.3 | 25.6 | 11.3 | 16.6 |
| Warp Drive | 7 | 2.3 | 16.3 | 23.3 | 22.7 | 21.8 |
| Space Station | 7 | 2.7 | 20.6 | 14.9 | 10.8 | 12.8 |
| Research Outpost | 6 | 4.2 | 22.7 | 22.7 | 15.3 | 16.6 |
| Valley Trust | 4 | 7.8 | 28.5 | 15.5 | 8.5 | 9.1 |
| Space Lanes | 4 | 7.0 | 34.5 | 35.5 | 17.6 | 23.6 |
| Mass Converter | 3 | 2.0 | 18.0 | 10.0 | 9.8 | 9.5 |
| ThorGate | 2 | 7.5 | 21.5 | 7.5 | 8.6 | 4.5 |

Cards scoring per resource held 1101 resources at the end over 148 rows (710 VP). Added over the game: 457 by the card's own play and action, 323 by other cards' effects, 164 with trades and colonies; the rest by the card's own triggers, less what was spent or removed. The model prices a host by its own action and, for feeders already in play, by them; colony income onto a card is priced nowhere. Realized VP above is net of what colonies and later-played feeders added (453.8 VP of the 710).

## 2. Action cards: how often the action was used
The model assumes one use in the generation the card is played and 0.85 of a use in each later generation. Over 452 action cards in play: used in the generation played 403 times of 452 (0.89); in later generations 1328 of 1598 generation-slots (**0.83**). 25 cards were never used at all (12 of the 376 that had a later generation). A use is a generation with at least one "used ... action" line; whether the player could have paid for a use that did not happen is not in the record.

Without the Claude seat: 1200 of 1392 later generation-slots (0.86), used when played 0.90. The Claude seat alone: 128 of 206 (0.62), used when played 0.78, 7 of its 46 action cards never used.

| Kind of action | Cards in play | Used when played | Later generations used / available | Rate | Never used |
|---|---|---|---|---|---|
| VP per resource | 115 | 106 (0.92) | 312 / 326 | 0.96 | 3 |
| Raises a track or TR by its action | 64 | 55 (0.86) | 180 / 274 | 0.66 | 6 |
| Draws cards by its action | 70 | 67 (0.96) | 207 / 242 | 0.86 | 1 |
| Hand-written action | 51 | 44 (0.86) | 157 / 191 | 0.82 | 2 |
| All others | 152 | 131 (0.86) | 472 / 565 | 0.84 | 13 |

By player:
| Player | Action cards | Used when played | Later generations used / available | Rate |
|---|---|---|---|---|
| Charlatan | 114 | 0.89 | 349 / 415 | 0.84 |
| DJ Johnlen | 105 | 0.91 | 303 / 349 | 0.87 |
| The ethicist | 81 | 0.94 | 254 / 295 | 0.86 |
| Claude | 46 | 0.78 | 128 / 206 | 0.62 |
| Alex Edelman | 59 | 0.92 | 160 / 177 | 0.90 |
| Simas Glinskis | 47 | 0.85 | 134 / 156 | 0.86 |

Action cards used least (at least three plays and eight generations in play; all generations, the one played included):
| Card | Plays | Generations used / in play | Rate | Never used |
|---|---|---|---|---|
| Industrial Center | 5 | 1 / 27 | 0.04 | 4 |
| Water Import From Europa | 5 | 6 / 21 | 0.29 | 3 |
| Bio Printing Facility | 3 | 8 / 18 | 0.44 | 1 |
| Space Mirrors | 3 | 12 / 23 | 0.52 | 0 |
| Venus Shuttles | 3 | 11 / 21 | 0.52 | 0 |
| Focused Organization | 3 | 14 / 26 | 0.54 | 0 |
| Forced Precipitation | 4 | 21 / 38 | 0.55 | 0 |
| Directed Heat Usage | 3 | 5 / 9 | 0.56 | 0 |
| Floating Habs | 6 | 8 / 14 | 0.57 | 1 |
| Titan Floating Launch-pad | 3 | 11 / 19 | 0.58 | 1 |
| Applied Science | 3 | 18 / 30 | 0.60 | 0 |
| Ceres Tech Market | 8 | 14 / 20 | 0.70 | 0 |
| Hospitals | 6 | 19 / 27 | 0.70 | 0 |
| Nitrite Reducing Bacteria | 6 | 18 / 24 | 0.75 | 0 |
| Venus Magnetizer | 3 | 6 / 8 | 0.75 | 0 |
and most:
| Card | Plays | Generations used / in play | Rate |
|---|---|---|---|
| Stratospheric Birds | 3 | 12 / 12 | 1.00 |
| Dirigibles | 4 | 18 / 18 | 1.00 |
| Floyd Continuum | 3 | 12 / 12 | 1.00 |
| Refugee Camps | 5 | 16 / 16 | 1.00 |
| Business Network | 6 | 24 / 24 | 1.00 |
| Stratopolis | 5 | 20 / 20 | 1.00 |
| Extractor Balloons | 4 | 27 / 27 | 1.00 |
| Floating Refinery | 3 | 11 / 11 | 1.00 |

## 3. The cards the model ranks highest early
The top 40 of `rank-cards.cjs 40` (net value for a typical player in generation 2). 39 were played at least three times. Values are gross M€ at the moment each was actually played, so a card ranked for generation 2 and played in generation 7 is compared at generation 7. † marks a card whose prediction has a hand-rated part: its realized figure counts only what the log shows and is a lower bound, except where the whole card is in the log (Red Ships: the action's M€ is the card; Hospitals: its VP, its energy and the M€ of each use).
| Card | Rank at gen 2 | Net at gen 2 | Plays | Mean generation played | Predicted, forecast | Predicted, true length | Realized | Gap ± s.e. | Mean paid + 3 |
|---|---|---|---|---|---|---|---|---|---|
| Security Fleet | 10 | 14.8 | 6 | 4.3 | 24.2 | 24.2 | 27.5 | +3.3 ± 1.1 | 14.2 |
| Refugee Camps | 8 | 17.0 | 5 | 7.0 | 25.6 | 26.0 | 28.3 | +2.3 ± 1.1 | 10.8 |
| Hospitals † | 34 | 10.3 | 6 | 5.5 | 25.1 | 24.4 | 20.8 | -3.5 ± 2.4 | 10.3 |
| Red Ships | 246 | 0.8 | 7 | 7.6 | 6.6 | 6.5 | 8.7 | +2.2 ± 2.1 | 5.0 |
| Jovian Lanterns | 3 | 23.2 | 3 | 5.0 | 58.2 | 57.2 | 60.9 | +3.6 ± 12.1 | 20.7 |
| Pets † | 1 | 25.9 | 8 | 3.5 | 33.8 | 33.3 | 27.0 | -6.3 ± 3.5 | 12.5 |
| Earth Catapult | 2 | 24.5 | 11 | 5.0 | 46.4 | 45.9 | 44.8 | -1.1 ± 2.6 | 24.9 |
| Ants | 4 | 22.2 | 11 | 6.1 | 38.0 | 37.4 | 28.6 | -8.8 ± 5.8 | 11.1 |
| Research Outpost | 5 | 18.5 | 6 | 5.2 | 38.4 | 38.4 | 40.5 | +2.1 ± 4.2 | 20.2 |
| Stratospheric Birds | 6 | 17.8 | 3 | 6.3 | 38.5 | 39.0 | 35.9 | -3.1 ± 6.6 | 13.3 |
| Neptunian Power Consultants † | 7 | 17.7 | 6 | 3.0 | 29.1 | 29.4 | 37.7 | +8.3 ± 6.1 | 17.0 |
| Methane From Titan | 9 | 16.7 | 5 | 6.0 | 40.8 | 40.3 | 41.8 | +1.5 ± 1.5 | 28.0 |
| Solar Logistics † | 11 | 14.8 | 9 | 5.4 | 33.1 | 32.8 | 21.3 | -11.5 ± 1.9 | 19.6 |
| Earth Elevator | 12 | 14.7 | 10 | 6.8 | 58.8 | 57.9 | 59.1 | +1.2 ± 0.6 | 40.2 |
| Cloud Tourism | 13 | 14.5 | 6 | 7.0 | 28.7 | 31.2 | 20.6 | -10.6 ± 2.5 | 11.7 |
| Stratopolis | 14 | 14.4 | 5 | 6.2 | 39.7 | 41.3 | 31.6 | -9.7 ± 7.0 | 22.6 |
| Sky Docks | 15 | 14.0 | 8 | 5.5 | 33.4 | 33.4 | 31.7 | -1.7 ± 1.6 | 18.8 |
| Extremophiles | 16 | 13.9 | 9 | 5.8 | 15.0 | 14.6 | 6.0 | -8.6 ± 2.6 | 5.1 |
| Kaguya Tech † | 17 | 13.8 | 4 | 7.0 | 22.4 | 19.1 | 38.4 | +19.3 ± 7.5 | 12.0 |
| Giant Ice Asteroid | 18 | 13.4 | 7 | 6.4 | 60.5 | 60.5 | 69.5 | +9.0 ± 5.7 | 37.9 |
| Field-Capped City | 19 | 13.4 | 5 | 7.8 | 36.7 | 37.9 | 42.7 | +4.8 ± 7.2 | 32.0 |
| Small Animals | 21 | 12.8 | 8 | 7.3 | 19.5 | 18.3 | 16.2 | -2.1 ± 2.3 | 8.6 |
| Deuterium Export | 22 | 12.4 | 6 | 3.7 | 15.9 | 17.8 | 22.4 | +4.5 ± 3.4 | 12.0 |
| Decomposers † | 23 | 12.0 | 7 | 4.7 | 23.6 | 23.8 | 17.3 | -6.5 ± 6.0 | 7.6 |
| Io Mining Industries | 24 | 11.9 | 4 | 5.5 | 51.2 | 52.2 | 58.1 | +5.9 ± 7.7 | 42.3 |
| Sterling Vents | 25 | 11.9 | 4 | 6.0 | 11.6 | 11.8 | 11.8 | -0.0 ± 0.0 | 7.3 |
| Advanced Alloys | 26 | 11.6 | 5 | 4.4 | 13.8 | 13.8 | 20.1 | +6.3 ± 3.0 | 11.6 |
| Giant Space Mirror | 27 | 11.4 | 3 | 3.7 | 27.8 | 25.6 | 27.1 | +1.4 ± 1.4 | 19.3 |
| Physics Complex | 29 | 11.0 | 7 | 3.9 | 32.7 | 33.0 | 44.8 | +11.8 ± 3.7 | 13.9 |
| Venusian Insects | 30 | 11.0 | 5 | 5.8 | 39.5 | 40.8 | 12.6 | -28.2 ± 5.5 | 7.8 |
| Geothermal Power | 31 | 10.9 | 6 | 5.3 | 12.8 | 13.5 | 14.0 | +0.4 ± 0.4 | 13.5 |
| Peroxide Power | 32 | 10.4 | 4 | 3.0 | 15.0 | 14.8 | 14.8 | -0.0 ± 0.0 | 10.0 |
| 16 Psyche | 33 | 10.4 | 8 | 7.5 | 37.3 | 37.0 | 37.0 | +0.0 ± 0.0 | 32.3 |
| Lunar Beam | 35 | 10.2 | 3 | 5.7 | 8.2 | 7.9 | 8.8 | +0.9 ± 0.9 | 14.0 |
| Artificial Photosynthesis | 36 | 10.1 | 8 | 4.6 | 13.9 | 13.7 | 10.4 | -3.2 ± 1.9 | 14.6 |
| Sub-Crust Measurements | 37 | 10.0 | 11 | 6.3 | 32.0 | 32.3 | 33.4 | +1.1 ± 0.2 | 20.0 |
| Beam From A Thorium Asteroid | 38 | 9.9 | 4 | 6.5 | 29.0 | 30.1 | 32.3 | +2.2 ± 0.8 | 29.5 |
| Nuclear Power | 39 | 9.9 | 3 | 4.0 | 12.4 | 12.2 | 12.3 | +0.0 ± 0.0 | 13.0 |
| Deimos Down:promo | 40 | 9.8 | 6 | 5.5 | 48.2 | 48.2 | 55.1 | +6.9 ± 4.0 | 33.7 |
Played fewer than three times: Tardigrades (2), Livestock (1).

**Security Fleet**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Massive Stellar Cloud | Charlatan | gen 1 of 9 | 8 | 9 / 9 |  | 9 | 9 | 24.8 | 31.4 | VP 46.7, action -15.3 |
| Erratic Vacuum Charge | The ethicist | gen 5 of 8 | 3 | 4 / 4 |  | 4 | 4 | 27.7 | 32.0 | VP 41.7, action -9.7 |
| Residual Oxygen Drift | The ethicist | gen 2 of 8 | 6 | 6 / 7 |  | 6 | 6 | 30.5 | 29.2 | VP 41.2, action -11.9 |
| Residual Optics Current | Claude | gen 7 of 10 | 3 | 4 / 4 |  | 4 | 4 | 27.7 | 32.0 | VP 41.7, action -9.7 |
| Cosmic Inertia Fragment | Alex Edelman | gen 3 of 8 | 5 | 6 / 6 |  | 6 | 6 | 27.1 | 30.8 | VP 47.3, action -16.6 |
| Cosmic Neutron Current | Alex Edelman | gen 8 of 8 | 0 | 1 / 1 |  | 1 | 1 | 7.1 | 9.3 | VP 12.0, action -2.7 |

**Refugee Camps**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Massive Stellar Cloud | Alex Edelman | gen 7 of 9 | 2 | 3 / 3 | -3 megacredits production | 3 | 3 | 31.5 | 38.2 | cards 5.2, VP 36.0, action -3.0 |
| Cosmic Inertia Fragment | DJ Johnlen | gen 7 of 8 | 1 | 2 / 2 | -2 megacredits production | 2 | 2 | 22.0 | 23.0 | VP 24.0, action -1.0 |
| Volatile Matter Stream | Charlatan | gen 6 of 12 | 6 | 7 / 7 | -7 megacredits production | 7 | 7 | 33.7 | 35.1 | VP 48.0, action -12.9 |
| Rarefied Oxygen Mass | DJ Johnlen | gen 7 of 9 | 2 | 3 / 3 | -3 megacredits production | 3 | 3 | 31.5 | 33.0 | VP 36.0, action -3.0 |
| Orbital Magnet Field | Charlatan | gen 8 of 8 | 0 | 1 / 1 | -1 megacredits production | 1 | 1 | 11.3 | 12.0 | VP 12.0 |

**Hospitals**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Rarefied Neutron Signal | DJ Johnlen | gen 4 of 9 | 5 | 3 / 6 | 31 M€ | 4 | 1 | 27.5 | 22.4 | prod -5.8, VP 7.9, action 20.4 |
| Erratic Vacuum Charge | The ethicist | gen 3 of 8 | 5 | 6 / 6 | 37 M€ | 3 | 1 | 27.5 | 28.9 | prod -5.8, VP 7.9, action 26.8 |
| Erratic Fusion Link | Charlatan | gen 4 of 11 | 7 | 5 / 8 | 19 M€ | 6 | 1 | 21.5 | 9.0 | prod -6.8, VP 6.0, action 9.8 |
| Residual Oxygen Drift | DJ Johnlen | gen 5 of 8 | 3 | 2 / 4 | 10 M€ | 3 | 1 | 23.2 | 15.3 | prod -3.9, VP 10.4, action 8.7 |
| Residual Optics Current | DJ Johnlen | gen 9 of 10 | 1 | 2 / 2 | 14 M€ | 3 | 1 | 22.5 | 25.4 | prod -0.6, VP 12.0, action 14.0 |
| Cosmic Inertia Fragment | DJ Johnlen | gen 8 of 8 | 0 | 1 / 1 | 12 M€ | 1 | 1 | 24.0 | 24.0 | VP 12.0, action 12.0 |

**Red Ships**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Silent Quartz Unit | Simas Glinskis | gen 8 of 10 | 2 | 3 / 3 | 10 M€ | 0 | 0 | 7.9 | 10.0 | action 10.0 |
| Rarefied Neutron Signal | DJ Johnlen | gen 5 of 9 | 4 | 5 / 5 | 23 M€ | 0 | 0 | 8.2 | 18.2 | action 18.2 |
| Dense Plasma Source | Claude | gen 9 of 9 | 0 | 1 / 1 | 2 M€ | 0 | 0 | 3.5 | 2.0 | action 2.0 |
| Erratic Fusion Link | Claude | gen 8 of 11 | 3 | 4 / 4 | 1 M€ | 0 | 0 | 8.2 | 0.9 | action 0.9 |
| Binary Pressure Unit | DJ Johnlen | gen 3 of 8 | 5 | 6 / 6 | 16 M€ | 0 | 0 | 7.9 | 11.5 | action 11.5 |
| Volatile Matter Stream | The ethicist | gen 12 of 12 | 0 | 1 / 1 | 5 M€ | 0 | 0 | 3.5 | 5.0 | action 5.0 |
| Rarefied Oxygen Mass | Charlatan | gen 8 of 9 | 1 | 2 / 2 | 13 M€ | 0 | 0 | 6.1 | 13.0 | action 13.0 |

**Jovian Lanterns**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Silent Quartz Unit | The ethicist | gen 8 of 10 | 2 | 3 / 3 |  | 19 | 9 | 56.3 | 83.9 | TR 14.0, VP 78.0, action -8.1 |
| Binary Hydrogen Stream | Alex Edelman | gen 5 of 9 | 4 | 4 / 5 |  | 14 | 7 | 59.9 | 49.1 | TR 12.2, VP 45.4, action -8.5 |
| Dense Plasma Source | The ethicist | gen 2 of 9 | 7 | 8 / 8 |  | 20 | 10 | 55.5 | 49.6 | TR 10.3, VP 53.7, action -14.4 |

Security Fleet in one line: the model's rule (one fighter when played, 0.85 in each later generation) expects 27.3 fighters over these 6 plays; they got 30. The one played in generation 2 has 6 fighters. Mean generation played: 4.3, not 2.

The 40 were played 238 times, at generation 5.6 on average (median 6); 62 of those plays were in generations 1 to 3.

## 4. How many generations remained, against the table-history forecast
`tableForecast` at the start of each generation, given the track values the record has for the end of the one before (what the driver supplies as `stepsAtGenerationStart`). "Left" counts the current generation. The forecast's table was built from these same games, so this is a fit, not a test; a new game is the test.
| Generation-starts | n | Actually left | Forecast left | Bias | Mean abs. error | Mean abs. error of the flat prior | Forecast long by 0.75+ | short by 0.75+ |
|---|---|---|---|---|---|---|---|---|
| All | 143 | 5.06 | 4.84 | -0.2 | 0.68 | 0.78 | 12% | 20% |
| Generations 1 to 3 | 48 | 7.94 | 7.63 | -0.3 | 0.97 | 0.81 | 19% | 29% |
| Generations 4 to 6 | 48 | 4.94 | 4.66 | -0.3 | 0.66 | 0.81 | 8% | 25% |
| Generation 7 and later | 47 | 2.23 | 2.19 | -0.0 | 0.40 | 0.72 | 9% | 6% |
Weighted by the cards played in each generation (2226 plays): forecast 4.35 left, actually 4.45; mean absolute error 0.57 generations.

Largest misses:
| Game | Board | Generation | Forecast left | Actually left |
|---|---|---|---|---|
| Volatile Matter Stream | amazonis p. | 1 | 8.60 | 12 |
| Volatile Matter Stream | amazonis p. | 2 | 7.80 | 11 |
| Volatile Matter Stream | amazonis p. | 3 | 7.01 | 10 |
| Volatile Matter Stream | amazonis p. | 4 | 6.43 | 9 |
| Erratic Fusion Link | Terra Cimmeria Fan | 1 | 8.60 | 11 |
| Volatile Matter Stream | amazonis p. | 5 | 5.85 | 8 |

Massive Stellar Cloud was played on the long-track board (temperature to +14, oxygen to 18%, 11 oceans: 54 steps, not 42). `clock.js` `stepsLeft` and `value.js` `TRACK_MAX` assume 8 / 14 / 9, so on that board the forecast reads the game as nearly over while a quarter of the steps remain, and the model prices a temperature or oxygen step past the usual maximum at nothing.

## 5. Cards paid for and not played
Which cards were bought and never played is not in the record for anyone, but the counts are: cards kept at the start and bought in research (3 M€ each), cards drawn by effects (free), project cards played, cards sold, cards in hand at the end. Per player per game. The last column is an upper bound on M€ wasted: 3 for every card sold or left in hand, less 1 back for each sold; it is an upper bound because drawn cards cost nothing and the log does not say which were which.
| Seats | n | Paid for | Drawn | Played | Sold | In hand at end | Sold or stranded, of all acquired | Upper bound, M€ a game |
|---|---|---|---|---|---|---|---|---|
| All | 72 | 21.3 | 15.0 | 28.8 | 5.1 | 1.1 | 17% | 13.5 |
| The Claude seat (8 opus, 2 sonnet) | 10 | 19.8 | 11.0 | 23.4 | 1.7 | 2.8 | 15% | 11.8 |
| Everyone else | 62 | 21.6 | 15.6 | 29.7 | 5.7 | 0.8 | 17% | 13.7 |
Discards forced by effects are not separated from plays and sales; the six transcripts under `lab/games/` would name the Claude seat's unplayed purchases card by card and were not read for this report.

## 6. Weights and assumptions against the record
Sorted by relative gap. "Model" is the weight in `value.js` `WEIGHTS`; "observed" is the same quantity counted in the ledger.
| Assumption | Model | Observed | Gap | Rests on | Note |
|---|---|---|---|---|---|
| project cards a generation after playing a discount on every card (`cardsPlayedPerGen`) | 3.25 | 4.97 | +53% | 33 plays of 4 cards | the generation of the play counts as half, as the model counts it |
| `greeneryBonus` | 2.10 | 3.19 | +52.1% | 16 cards placing one greenery | same measure |
| `cityVpLate`: VP of a city placed in the last generation | 1.65 | 2.07 | +25.5% | 14 cities placed by cards |  |
| `cityBonus` | 3.20 | 3.98 | +24.3% | 66 cards placing one city | same measure; Tharsis Republic's owners left out |
| use in a later generation, actions that raise a track or TR (`actionUseProb`; the model also caps these by a share of the track) | 0.85 | 0.66 | -22.7% | 274 generation-slots |  |
| `oceanBonus`: M€ of placement bonus with an ocean | 4.50 | 5.14 | +14.2% | 54 cards placing one ocean | placement bonus and ocean rebate as logged with the tile, at the model's prices for plants, metals and cards |
| use in a later generation, actions that add a VP resource to their own card (`actionUseProb`) | 0.85 | 0.96 | +12.6% | 326 generation-slots |  |
| an action is used in the generation its card is played | 1.00 | 0.89 | -10.8% | 452 cards |  |
| `coloniesPerGenPerPlayer` | 0.14 | 0.13 | -10% | 635 player-generations |  |
| `lastGenPrior` for 4 and 5 players | 9.50 | 8.94 | -5.9% | 16 games | median 9 |
| `cityVpEarly`: VP of a city placed with 2+ phases left | 2.40 | 2.49 | +3.7% | 47 cities placed by cards |  |
| a declared track step takes effect when the card is played | 1.00 | 0.97 | -3.2% | 253 declared steps on 165 cards | the model discounts by its own chance the track is open; this is the realized share |
| `actionUseProb`: use of an action in a later generation | 0.85 | 0.83 | -2.2% | 1598 generation-slots |  |
| `tradesPerGen`: trades a player makes a generation | 0.52 | 0.51 | -1.3% | 635 player-generations | fleets per player are not in the log; the weight is per fleet |
| `citiesPerGenPerPlayer` | 0.27 | 0.27 | -0.8% | 635 player-generations |  |
| `cardsPlayedPerGen`: project cards a player plays a generation (prices every discount) | 3.25 | 3.27 | +0.6% | 635 player-generations |  |
| `venusStepsPerGen`: Venus steps the table raises a generation | 1.40 | 1.40 | +0.2% | 16 games |  |

Structural gaps from section 1 (more than two standard errors):
- **VP per resource, with an action** (total part): the model is high by 4.6 M€ a card, 29.4 predicted against 24.8 realized, over 115 rows of 23 cards.
- **VP counted on the table (per tag, city, colony)** (VP part): the model is low by 4.7 M€ a card, 38.6 predicted against 43.3 realized, over 27 rows of 6 cards.
- **Ocean placers (placement bonus; the TR is above)** (tiles part): the model is low by 1.2 M€ a card, 5.1 predicted against 6.3 realized, over 78 rows of 17 cards.
- **Actions without VP per resource** (action part): the model is low by 2.2 M€ a card, 10.2 predicted against 12.3 realized, over 274 rows of 64 cards.
- **Hand-rated cards: realized is a lower bound** (total part): the model is high by 3.2 M€ a card, 14.2 predicted against 11.0 realized, over 232 rows of 47 cards.

## 7. What the ledger cannot say
- **Prices.** Whether a VP is worth 12 M€ at the end, money 15% a generation, a plant 1.9 M€: both columns use the model's price, so `vpEnd`, `reinvestRate`, `card`, `steelUse`, `plantUse` and the like are untouched. Only wins, or a controlled comparison, can move them.
- **Counterfactuals.** What the player would have done with the M€ or the turn otherwise; whether an unused action was affordable; whether a card was held for generations before it was played (the hand is not recorded).
- **Cards not played.** The ledger has only cards that reached a tableau. A card the model ranks high that nobody played is absent, not refuted; cards that were played were chosen by people who thought them good in that position, so realized values flatter every card.
- **Tags.** The `tags` part of a prediction (milestones, awards, requirements, triggers on other cards) has no realized column; triggered gains are credited to the card the log names, the one with the trigger.
- **Hand-rated cards.** For the cards valued by a hand rating the realized figure is what the log shows (VP, block gains, named gains, logged action gains) and misses discounts on a single play, copied effects, trade bonuses and the like: a lower bound.
- **Attribution inside a block.** A gain by the acting player that came from another of their own untagged triggers (a corporation paying on a city, for one) is counted for the card being played. Resources a card received from trades and colonies are counted for no card.
- **Standard-resource use.** Whether the plants, heat or steel a card gave were ever converted. The model's `heatUse` and `plantUse` cannot be checked per card.
- **Independence.** Rows from one game share its length and its table; fourteen games are fourteen draws of game length, not two thousand.
