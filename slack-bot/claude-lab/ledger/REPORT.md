# Realized-value ledger: what cards returned, against what the valuation model said
Built from 14 recorded games (ended 2026-11-22 to 2026-12-21; lengths 7 to 12 generations), 2070 cards in tableaus at the end, 2070 of them matched to a play in the log. Regenerate with `node build-ledger.mjs && node report.mjs` (about a second; no model calls).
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
The reconstruction that the derived columns rest on, against what the record states at the end: terraform rating exact for 66 of 66 players; steps raised per player and track 264 of 264; track values at each generation's end 487 of 488; resources on cards 2056 of 2070; production 335 of 396 exact and 60 more within 2 (production feeds only the prediction's context).
Left out because the log ties them to nothing the sequence rule can place: 250 gains by another player inside a card's block (untagged triggers such as a city bonus), 183 inside trades and colony builds (colony bonuses), 41 action uses whose option the log does not decide (Jupiter Floating Station 5, Vermin 14, Applied Science 6, Mohole Lake 9, Energy Market 3, Titan Shuttles 4), 0 unresolved choices of track.
The prediction's context is rebuilt from the log at the moment of play: tags, production, tableau, resources on cards, discounts, tracks, cities, greeneries and colonies. Not available: the hand (so no hand synergies), stock (only the metals actually paid), milestone and award standing (no M&A part).

## 1. By effect class: predicted against realized
Mean M€ per card of the part named, for the cards of each class. "High" and "low" count rows where the model was more than 1 M€ above or below what happened. The standard error treats rows as independent, which they are not (the same player, the same game), so read it as a floor.
| Class | Part | Rows (cards) | Predicted, forecast length | Predicted, true length | Realized | Gap (realized - predicted) ± s.e. | s.d. | Model high / low |
|---|---|---|---|---|---|---|---|---|
| VP per resource, with an action | total | 104 (22) | 23.1 | 23.3 | 25.0 | +1.7 ± 1.2 | 12.0 | 36 / 53 |
| VP per resource, fed by triggers only | total | 28 (7) | 23.8 | 23.5 | 31.8 | +8.2 ± 2.9 | 15.4 | 6 / 19 |
| Static VP | VP | 667 (112) | 15.0 | 15.0 | 15.0 | -0.0 ± 0.0 | 0.0 | 0 / 0 |
| VP counted on the table (per tag, city, colony) | VP | 23 (5) | 39.5 | 38.9 | 42.7 | +3.7 ± 1.5 | 7.4 | 4 / 12 |
| M€ production (cards giving only that kind) | prod | 284 (64) | 7.3 | 7.3 | 7.3 | +0.1 ± 0.0 | 0.8 | 3 / 6 |
| steel production (cards giving only that kind) | prod | 28 (10) | 5.8 | 5.7 | 6.2 | +0.5 ± 0.3 | 1.6 | 0 / 3 |
| titanium production (cards giving only that kind) | prod | 105 (19) | 10.2 | 10.0 | 10.3 | +0.3 ± 0.1 | 1.5 | 0 / 5 |
| plants production (cards giving only that kind) | prod | 89 (30) | 8.8 | 8.6 | 8.7 | +0.1 ± 0.1 | 0.6 | 0 / 2 |
| energy production (cards giving only that kind) | prod | 133 (32) | 7.2 | 7.0 | 7.0 | +0.0 ± 0.0 | 0.4 | 0 / 1 |
| heat production (cards giving only that kind) | prod | 38 (13) | 7.6 | 7.6 | 7.7 | +0.1 ± 0.1 | 0.4 | 0 / 1 |
| TR and track raises | TR | 295 (73) | 19.8 | 19.9 | 20.6 | +0.7 ± 0.2 | 2.9 | 0 / 16 |
| Card draw on play | cards | 182 (38) | 5.8 | 5.7 | 5.1 | -0.6 ± 0.1 | 1.4 | 46 / 3 |
| Discounts | discount | 96 (17) | 8.7 | 8.6 | 13.5 | +4.9 ± 0.7 | 6.6 | 17 / 68 |
| City placers (tile part) | tiles | 115 (26) | 11.0 | 10.8 | 14.0 | +3.2 ± 0.9 | 9.7 | 19 / 46 |
| Ocean placers (placement bonus; the TR is above) | tiles | 70 (17) | 2.8 | 2.8 | 5.9 | +3.1 ± 0.4 | 3.2 | 0 / 53 |
| Greenery and special tiles (placement bonus) | tiles | 61 (15) | 1.9 | 1.9 | 4.6 | +2.7 ± 0.3 | 2.2 | 3 / 46 |
| Actions without VP per resource | action | 248 (64) | 8.4 | 8.9 | 10.8 | +1.9 ± 0.6 | 9.1 | 83 / 101 |
| Hand-rated cards: realized is a lower bound | total | 209 (46) | 14.9 | 14.9 | 10.1 | -4.8 ± 0.8 | 10.9 | 144 / 45 |
![Realized minus predicted by effect class](gap-by-class.svg)

Classes where the gap is more than two standard errors and at least 1 M€ a card:
- VP per resource, fed by triggers only: model low by 8.2 M€ a card (35% of the prediction), 28 rows.
- Discounts: model low by 4.9 M€ a card (57% of the prediction), 96 rows.
- Hand-rated cards: realized is a lower bound: model high by 4.8 M€ a card (32% of the prediction), 209 rows.
- VP counted on the table (per tag, city, colony): model low by 3.7 M€ a card (10% of the prediction), 23 rows.
- City placers (tile part): model low by 3.2 M€ a card (30% of the prediction), 115 rows.
- Ocean placers (placement bonus; the TR is above): model low by 3.1 M€ a card (112% of the prediction), 70 rows.
- Greenery and special tiles (placement bonus): model low by 2.7 M€ a card (141% of the prediction), 61 rows.
- Actions without VP per resource: model low by 1.9 M€ a card (22% of the prediction), 248 rows.

Production is where length matters most. Steps of production gained in a card's block, the phases the forecast promised and the phases that came:
| Kind | Rows | Steps gained | Phases forecast (mean per step) | Phases received | Steps with at most 1 phase left | with none |
|---|---|---|---|---|---|---|
| M€ | 393 | 1119 | 3.28 | 3.32 | 32% | 17% |
| steel | 52 | 67 | 4.36 | 4.58 | 25% | 7% |
| titanium | 129 | 179 | 3.74 | 3.76 | 26% | 14% |
| plants | 117 | 178 | 3.00 | 3.04 | 38% | 25% |
| energy | 176 | 335 | 3.82 | 3.87 | 23% | 11% |
| heat | 68 | 139 | 4.39 | 4.45 | 14% | 12% |

VP counted on the table, in VP (prediction divided by the VP price at the time):
| Card | Plays | VP expected | VP scored |
|---|---|---|---|
| Immigration Shuttles | 5 | 3.6 | 4.0 |
| Space Port Colony | 5 | 2.9 | 3.2 |
| Ganymede Colony | 5 | 4.2 | 4.4 |
| Io Mining Industries | 4 | 3.5 | 4.0 |
| Water Import From Europa | 4 | 4.2 | 4.5 |

Card draw on play in cards: 308 declared on 173 rows with a plain count, 312 logged in those cards' blocks. The M€ gap in the table is the premium the model adds for "look at more, keep fewer" and for filtered draws, which the realized column does not price: a price, not a quantity.

Discount cards, the M€ they took off later cards (not discounted for time) against the plays that followed:
| Card | Plays | Mean phases left when played | Project cards played afterwards | M€ off in total | Predicted discount part | Realized |
|---|---|---|---|---|---|---|
| Earth Catapult | 10 | 3.9 | 18.6 | 36.6 | 19.0 | 25.5 |
| Shuttles | 8 | 1.6 | 9.4 | 6.3 | 4.7 | 5.9 |
| Solar Logistics | 8 | 4.3 | 22.0 | 7.1 | 4.1 | 4.8 |
| Teractor | 7 | 7.3 | 36.3 | 25.6 | 8.7 | 16.6 |
| Venus Waystation | 7 | 4.1 | 22.0 | 7.4 | 3.3 | 5.8 |
| Sky Docks | 7 | 4.1 | 20.4 | 20.4 | 10.5 | 14.6 |
| Space Station | 7 | 2.7 | 20.6 | 14.9 | 6.5 | 12.8 |
| Quantum Extractor | 7 | 3.1 | 16.1 | 10.0 | 7.5 | 8.4 |
| Anti-Gravity Technology | 6 | 1.0 | 12.7 | 25.3 | 9.0 | 25.3 |
| Earth Office | 6 | 3.3 | 14.8 | 9.8 | 5.1 | 8.3 |
| Research Outpost | 5 | 4.2 | 21.0 | 21.0 | 10.0 | 15.1 |
| Warp Drive | 5 | 2.2 | 12.6 | 22.2 | 12.1 | 20.7 |
| Space Lanes | 4 | 7.0 | 34.5 | 35.5 | 13.4 | 23.6 |
| Valley Trust | 3 | 7.0 | 20.7 | 10.0 | 6.4 | 7.4 |
| Mass Converter | 3 | 2.0 | 18.0 | 10.0 | 5.3 | 9.5 |
| ThorGate | 2 | 7.5 | 21.5 | 7.5 | 6.7 | 4.5 |

Cards scoring per resource held 958 resources at the end over 132 rows (619 VP). Added over the game: 403 by the card's own play and action, 266 by other cards' effects, 161 with trades and colonies; the rest by the card's own triggers, less what was spent or removed. The model prices a host by its own action and, for feeders already in play, by them; colony income onto a card is priced nowhere. Realized VP above is net of what colonies and later-played feeders added (398.2 VP of the 619).

## 2. Action cards: how often the action was used
The model assumes one use in the generation the card is played and 0.85 of a use in each later generation. Over 408 action cards in play: used in the generation played 361 times of 408 (0.88); in later generations 1154 of 1402 generation-slots (**0.82**). 25 cards were never used at all (12 of the 339 that had a later generation). A use is a generation with at least one "used ... action" line; whether the player could have paid for a use that did not happen is not in the record.

Without the Claude seat: 1073 of 1252 later generation-slots (0.86), used when played 0.90. The Claude seat alone: 81 of 150 (0.54), used when played 0.72, 7 of its 36 action cards never used.

| Kind of action | Cards in play | Used when played | Later generations used / available | Rate | Never used |
|---|---|---|---|---|---|
| VP per resource | 104 | 95 (0.91) | 277 / 291 | 0.95 | 3 |
| Raises a track or TR by its action | 57 | 49 (0.86) | 152 / 243 | 0.63 | 6 |
| Draws cards by its action | 63 | 60 (0.95) | 174 / 208 | 0.84 | 1 |
| Hand-written action | 47 | 40 (0.85) | 136 / 165 | 0.82 | 2 |
| All others | 137 | 117 (0.85) | 415 / 495 | 0.84 | 13 |

By player:
| Player | Action cards | Used when played | Later generations used / available | Rate |
|---|---|---|---|---|
| Charlatan | 104 | 0.89 | 315 / 371 | 0.85 |
| The ethicist | 81 | 0.94 | 254 / 295 | 0.86 |
| DJ Johnlen | 81 | 0.89 | 210 / 253 | 0.83 |
| Alex Edelman | 59 | 0.92 | 160 / 177 | 0.90 |
| Simas Glinskis | 47 | 0.85 | 134 / 156 | 0.86 |
| Claude | 36 | 0.72 | 81 / 150 | 0.54 |

Action cards used least (at least three plays and eight generations in play; all generations, the one played included):
| Card | Plays | Generations used / in play | Rate | Never used |
|---|---|---|---|---|
| Industrial Center | 5 | 1 / 27 | 0.04 | 4 |
| Water Import From Europa | 4 | 1 / 12 | 0.08 | 3 |
| Space Mirrors | 3 | 12 / 23 | 0.52 | 0 |
| Venus Shuttles | 3 | 11 / 21 | 0.52 | 0 |
| Focused Organization | 3 | 14 / 26 | 0.54 | 0 |
| Forced Precipitation | 4 | 21 / 38 | 0.55 | 0 |
| Directed Heat Usage | 3 | 5 / 9 | 0.56 | 0 |
| Floating Habs | 6 | 8 / 14 | 0.57 | 1 |
| Titan Floating Launch-pad | 3 | 11 / 19 | 0.58 | 1 |
| Ceres Tech Market | 8 | 14 / 20 | 0.70 | 0 |
| Hospitals | 4 | 12 / 17 | 0.71 | 0 |
| Nitrite Reducing Bacteria | 5 | 17 / 23 | 0.74 | 0 |
| Ironworks | 3 | 13 / 17 | 0.76 | 0 |
| Board of Directors | 3 | 20 / 26 | 0.77 | 0 |
| Water Splitting Plant | 3 | 8 / 10 | 0.80 | 0 |
and most:
| Card | Plays | Generations used / in play | Rate |
|---|---|---|---|
| Stratospheric Birds | 3 | 12 / 12 | 1.00 |
| Dirigibles | 4 | 18 / 18 | 1.00 |
| Floyd Continuum | 3 | 12 / 12 | 1.00 |
| Refugee Camps | 5 | 16 / 16 | 1.00 |
| Business Network | 6 | 24 / 24 | 1.00 |
| Stratopolis | 5 | 20 / 20 | 1.00 |
| Extractor Balloons | 3 | 17 / 17 | 1.00 |
| Floating Refinery | 3 | 11 / 11 | 1.00 |

## 3. The cards the model ranks highest early
The top 40 of `rank-cards.cjs 40` (net value for a typical player in generation 2). 38 were played at least three times. Values are gross M€ at the moment each was actually played, so a card ranked for generation 2 and played in generation 7 is compared at generation 7. † marks a card whose prediction has a hand-rated part: its realized figure counts only what the log shows and is a lower bound, except where the whole card is in the log (Red Ships: the action's M€ is the card; Hospitals: its VP, its energy and the M€ of each use).
| Card | Rank at gen 2 | Net at gen 2 | Plays | Mean generation played | Predicted, forecast | Predicted, true length | Realized | Gap ± s.e. | Mean paid + 3 |
|---|---|---|---|---|---|---|---|---|---|
| Security Fleet | 9 | 14.9 | 5 | 3.8 | 21.3 | 21.3 | 26.6 | +5.3 ± 3.7 | 14.0 |
| Refugee Camps | 3 | 16.7 | 5 | 7.0 | 23.6 | 24.5 | 27.9 | +3.4 ± 1.2 | 10.8 |
| Hospitals † | 1 | 21.3 | 4 | 5.0 | 32.9 | 32.9 | 23.1 | -9.8 ± 3.4 | 10.5 |
| Red Ships † | 4 | 16.3 | 6 | 7.5 | 23.4 | 23.0 | 10.0 | -13.0 ± 1.7 | 5.0 |
| Jovian Lanterns | 2 | 17.3 | 3 | 5.0 | 49.5 | 49.2 | 60.9 | +11.7 ± 10.7 | 20.7 |
| Methane From Titan | 5 | 16.0 | 4 | 6.0 | 38.7 | 37.9 | 39.8 | +1.9 ± 1.9 | 27.3 |
| Earth Catapult | 6 | 16.0 | 10 | 4.5 | 37.3 | 37.0 | 43.5 | +6.5 ± 3.0 | 25.2 |
| Neptunian Power Consultants † | 7 | 16.0 | 5 | 2.4 | 30.4 | 29.3 | 35.8 | +6.5 ± 7.1 | 17.0 |
| Earth Elevator | 8 | 15.4 | 10 | 6.8 | 58.5 | 57.9 | 58.8 | +0.9 ± 0.4 | 40.2 |
| Sky Docks | 10 | 13.9 | 7 | 4.7 | 28.7 | 28.6 | 32.7 | +4.1 ± 1.8 | 18.4 |
| Research Outpost | 11 | 13.0 | 5 | 4.8 | 28.1 | 27.9 | 40.8 | +12.9 ± 5.5 | 20.4 |
| Solar Logistics † | 12 | 12.7 | 8 | 4.8 | 31.6 | 31.8 | 20.6 | -11.2 ± 1.5 | 19.9 |
| Giant Ice Asteroid | 13 | 11.6 | 6 | 6.2 | 55.1 | 55.6 | 68.9 | +13.2 ± 6.1 | 37.7 |
| St. Joseph of Cupertino Mission † | 14 | 11.5 | 7 | 5.0 | 21.2 | 21.2 | 33.6 | +12.4 ± 6.7 | 9.6 |
| Space Elevator | 15 | 11.2 | 10 | 4.7 | 34.8 | 34.8 | 37.0 | +2.2 ± 1.4 | 28.7 |
| Titan Air-scrapping | 16 | 11.1 | 3 | 7.0 | 31.8 | 33.3 | 35.0 | +1.7 ± 5.5 | 23.0 |
| Toll Station | 17 | 11.0 | 5 | 5.0 | 28.2 | 27.0 | 27.0 | -0.0 ± 0.0 | 14.4 |
| Lake Marineris | 18 | 10.8 | 3 | 7.7 | 33.0 | 33.3 | 40.0 | +6.7 ± 6.7 | 19.3 |
| Advanced Alloys | 19 | 10.3 | 3 | 3.0 | 16.6 | 15.3 | 20.2 | +4.9 ± 5.0 | 12.0 |
| Io Mining Industries | 20 | 10.3 | 4 | 5.5 | 52.7 | 52.2 | 58.1 | +5.9 ± 7.7 | 42.3 |
| 16 Psyche | 21 | 10.3 | 6 | 7.2 | 36.2 | 35.9 | 35.9 | +0.0 ± 0.0 | 32.2 |
| Kaguya Tech † | 22 | 10.0 | 4 | 7.0 | 13.9 | 11.5 | 37.2 | +25.7 ± 6.9 | 12.0 |
| Domed Crater | 23 | 9.9 | 3 | 4.3 | 41.9 | 41.0 | 42.1 | +1.1 ± 9.3 | 21.7 |
| Pets † | 24 | 9.9 | 7 | 3.7 | 19.7 | 19.5 | 27.9 | +8.4 ± 2.8 | 12.4 |
| Mars University † | 25 | 9.8 | 11 | 5.5 | 17.3 | 17.3 | 15.8 | -1.5 ± 1.4 | 10.5 |
| Immigration Shuttles | 26 | 9.7 | 5 | 6.2 | 49.9 | 47.4 | 53.9 | +6.5 ± 4.6 | 30.0 |
| Deimos Down:promo | 27 | 9.4 | 5 | 6.4 | 46.7 | 47.1 | 55.5 | +8.4 ± 4.7 | 33.6 |
| Nitrogen-Rich Asteroid | 28 | 9.3 | 4 | 5.8 | 46.5 | 48.0 | 50.8 | +2.8 ± 1.0 | 32.0 |
| Trees | 31 | 8.4 | 5 | 7.6 | 22.8 | 22.1 | 22.1 | +0.0 ± 0.0 | 13.0 |
| Magnetic Shield | 32 | 8.4 | 6 | 7.5 | 50.8 | 50.7 | 50.7 | +0.0 ± 0.0 | 23.7 |
| Ants | 33 | 8.1 | 11 | 6.1 | 24.5 | 24.4 | 28.6 | +4.3 ± 5.6 | 11.1 |
| Rover Construction † | 34 | 8.1 | 8 | 6.0 | 19.7 | 19.7 | 10.2 | -9.5 ± 0.4 | 10.9 |
| Carbon Nanosystems † | 35 | 8.1 | 6 | 6.0 | 20.5 | 20.6 | 10.6 | -10.0 ± 1.1 | 16.0 |
| Nitrite Reducing Bacteria | 36 | 7.9 | 5 | 5.2 | 17.8 | 18.7 | 18.9 | +0.2 ± 2.6 | 13.8 |
| Tundra Farming | 37 | 7.5 | 3 | 7.3 | 30.3 | 30.4 | 30.4 | +0.0 ± 0.0 | 17.0 |
| Space Port | 38 | 7.5 | 5 | 6.0 | 26.6 | 27.5 | 26.1 | -1.4 ± 5.4 | 24.4 |
| Field-Capped City | 39 | 7.2 | 4 | 7.3 | 31.1 | 31.3 | 39.4 | +8.1 ± 8.2 | 32.0 |
| Stratopolis | 40 | 7.2 | 5 | 6.2 | 35.3 | 36.4 | 31.6 | -4.8 ± 5.6 | 22.6 |
Played fewer than three times: Arctic Algae (1), Deimos Down (0).

**Security Fleet**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Massive Stellar Cloud | Charlatan | gen 1 of 9 | 8 | 9 / 9 |  | 9 | 9 | 12.0 | 31.4 | VP 46.7, action -15.3 |
| Erratic Vacuum Charge | The ethicist | gen 5 of 8 | 3 | 4 / 4 |  | 4 | 4 | 28.4 | 32.0 | VP 41.7, action -9.7 |
| Residual Oxygen Drift | The ethicist | gen 2 of 8 | 6 | 6 / 7 |  | 6 | 6 | 30.0 | 29.2 | VP 41.2, action -11.9 |
| Cosmic Inertia Fragment | Alex Edelman | gen 3 of 8 | 5 | 6 / 6 |  | 6 | 6 | 26.8 | 30.8 | VP 47.3, action -16.6 |
| Cosmic Neutron Current | Alex Edelman | gen 8 of 8 | 0 | 1 / 1 |  | 1 | 1 | 9.3 | 9.3 | VP 12.0, action -2.7 |

**Refugee Camps**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Massive Stellar Cloud | Alex Edelman | gen 7 of 9 | 2 | 3 / 3 | -3 megacredits production | 3 | 3 | 29.5 | 36.5 | cards 3.5, VP 36.0, action -3.0 |
| Cosmic Inertia Fragment | DJ Johnlen | gen 7 of 8 | 1 | 2 / 2 | -2 megacredits production | 2 | 2 | 21.2 | 23.0 | VP 24.0, action -1.0 |
| Volatile Matter Stream | Charlatan | gen 6 of 12 | 6 | 7 / 7 | -7 megacredits production | 7 | 7 | 30.3 | 35.1 | VP 48.0, action -12.9 |
| Rarefied Oxygen Mass | DJ Johnlen | gen 7 of 9 | 2 | 3 / 3 | -3 megacredits production | 3 | 3 | 29.5 | 33.0 | VP 36.0, action -3.0 |
| Orbital Magnet Field | Charlatan | gen 8 of 8 | 0 | 1 / 1 | -1 megacredits production | 1 | 1 | 12.0 | 12.0 | VP 12.0 |

**Hospitals**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Rarefied Neutron Signal | DJ Johnlen | gen 4 of 9 | 5 | 3 / 6 | 31 M€ | 4 | 1 | 37.0 | 23.2 | prod -5.1, VP 7.9, action 20.4 |
| Erratic Vacuum Charge | The ethicist | gen 3 of 8 | 5 | 6 / 6 | 37 M€ | 3 | 1 | 37.0 | 29.6 | prod -5.1, VP 7.9, action 26.8 |
| Residual Oxygen Drift | DJ Johnlen | gen 5 of 8 | 3 | 2 / 4 | 10 M€ | 3 | 1 | 32.3 | 15.8 | prod -3.4, VP 10.4, action 8.7 |
| Cosmic Inertia Fragment | DJ Johnlen | gen 8 of 8 | 0 | 1 / 1 | 12 M€ | 1 | 1 | 25.4 | 24.0 | VP 12.0, action 12.0 |

**Red Ships**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Silent Quartz Unit | Simas Glinskis | gen 8 of 10 | 2 | 3 / 3 | 10 M€ | 0 | 0 | 23.0 | 10.0 | action 10.0 |
| Rarefied Neutron Signal | DJ Johnlen | gen 5 of 9 | 4 | 5 / 5 | 23 M€ | 0 | 0 | 26.3 | 18.2 | action 18.2 |
| Dense Plasma Source | Claude | gen 9 of 9 | 0 | 1 / 1 | 2 M€ | 0 | 0 | 19.7 | 2.0 | action 2.0 |
| Binary Pressure Unit | DJ Johnlen | gen 3 of 8 | 5 | 6 / 6 | 16 M€ | 0 | 0 | 28.0 | 11.5 | action 11.5 |
| Volatile Matter Stream | The ethicist | gen 12 of 12 | 0 | 1 / 1 | 5 M€ | 0 | 0 | 19.7 | 5.0 | action 5.0 |
| Rarefied Oxygen Mass | Charlatan | gen 8 of 9 | 1 | 2 / 2 | 13 M€ | 0 | 0 | 21.3 | 13.0 | action 13.0 |

**Jovian Lanterns**, every play:
| Game | Player | Played | Phases left | Generations used / in play | Logged gains of the uses | Resources at end | VP | Predicted | Realized | Realized parts |
|---|---|---|---|---|---|---|---|---|---|---|
| Silent Quartz Unit | The ethicist | gen 8 of 10 | 2 | 3 / 3 |  | 19 | 9 | 51.1 | 83.9 | TR 14.0, VP 78.0, action -8.1 |
| Binary Hydrogen Stream | Alex Edelman | gen 5 of 9 | 4 | 4 / 5 |  | 14 | 7 | 51.3 | 49.1 | TR 12.2, VP 45.4, action -8.5 |
| Dense Plasma Source | The ethicist | gen 2 of 9 | 7 | 8 / 8 |  | 20 | 10 | 45.1 | 49.6 | TR 10.3, VP 53.7, action -14.4 |

Security Fleet in one line: the model's rule (one fighter when played, 0.85 in each later generation) expects 23.7 fighters over these 5 plays; they got 26. The one played in generation 2 has 6 fighters. Mean generation played: 3.8, not 2.

The 40 were played 217 times, at generation 5.6 on average (median 6); 52 of those plays were in generations 1 to 3.

## 4. How many generations remained, against the table-history forecast
`tableForecast` at the start of each generation, given the track values the record has for the end of the one before (what the driver supplies as `stepsAtGenerationStart`). "Left" counts the current generation. The forecast's table was built from these same games, so this is a fit, not a test; a new game is the test.
| Generation-starts | n | Actually left | Forecast left | Bias | Mean abs. error | Mean abs. error of the flat prior | Forecast long by 0.75+ | short by 0.75+ |
|---|---|---|---|---|---|---|---|---|
| All | 122 | 4.93 | 4.84 | -0.1 | 0.66 | 0.83 | 18% | 24% |
| Generations 1 to 3 | 42 | 7.71 | 7.25 | -0.5 | 0.87 | 0.86 | 14% | 36% |
| Generations 4 to 6 | 42 | 4.71 | 4.80 | +0.1 | 0.69 | 0.86 | 26% | 21% |
| Generation 7 and later | 38 | 2.11 | 2.22 | +0.1 | 0.39 | 0.78 | 13% | 13% |
Weighted by the cards played in each generation (1999 plays): forecast 4.36 left, actually 4.40; mean absolute error 0.57 generations.

Largest misses:
| Game | Board | Generation | Forecast left | Actually left |
|---|---|---|---|---|
| Volatile Matter Stream | amazonis p. | 1 | 8.06 | 12 |
| Volatile Matter Stream | amazonis p. | 2 | 7.33 | 11 |
| Volatile Matter Stream | amazonis p. | 3 | 6.95 | 10 |
| Binary Hydrogen Stream | t. cimmeria | 3 | 4.20 | 7 |
| Volatile Matter Stream | amazonis p. | 4 | 6.57 | 9 |
| Dense Plasma Source | amazonis p. | 8 | 4.00 | 2 |

Massive Stellar Cloud was played on the long-track board (temperature to +14, oxygen to 18%, 11 oceans: 54 steps, not 42). `clock.js` `stepsLeft` and `value.js` `TRACK_MAX` assume 8 / 14 / 9, so on that board the forecast reads the game as nearly over while a quarter of the steps remain, and the model prices a temperature or oxygen step past the usual maximum at nothing.

## 5. Cards paid for and not played
Which cards were bought and never played is not in the record for anyone, but the counts are: cards kept at the start and bought in research (3 M€ each), cards drawn by effects (free), project cards played, cards sold, cards in hand at the end. Per player per game. The last column is an upper bound on M€ wasted: 3 for every card sold or left in hand, less 1 back for each sold; it is an upper bound because drawn cards cost nothing and the log does not say which were which.
| Seats | n | Paid for | Drawn | Played | Sold | In hand at end | Sold or stranded, of all acquired | Upper bound, M€ a game |
|---|---|---|---|---|---|---|---|---|
| All | 66 | 21.1 | 14.6 | 28.2 | 5.1 | 1.0 | 17% | 13.3 |
| The Claude seat (6 opus, 2 sonnet) | 8 | 19.6 | 12.4 | 24.0 | 1.8 | 3.0 | 15% | 12.5 |
| Everyone else | 58 | 21.3 | 14.9 | 28.8 | 5.6 | 0.8 | 17% | 13.4 |
Discards forced by effects are not separated from plays and sales; the six transcripts under `lab/games/` would name the Claude seat's unplayed purchases card by card and were not read for this report.

## 6. Weights and assumptions against the record
Sorted by relative gap. "Model" is the weight in `value.js` `WEIGHTS`; "observed" is the same quantity counted in the ledger.
| Assumption | Model | Observed | Gap | Rests on | Note |
|---|---|---|---|---|---|
| `greeneryBonus` | 1.50 | 3.26 | +117.4% | 13 cards placing one greenery | same measure |
| `oceanBonus`: M€ of placement bonus with an ocean | 2.50 | 4.68 | +87.2% | 48 cards placing one ocean | placement bonus and ocean rebate as logged with the tile, at the model's prices for plants, metals and cards |
| `cityBonus` | 2.00 | 3.60 | +80.1% | 60 cards placing one city | same measure; Tharsis Republic's owners left out |
| project cards a generation after playing a discount on every card (`cardsPlayedPerGen`) | 3.00 | 4.68 | +56% | 28 plays of 4 cards | the generation of the play counts as half, as the model counts it |
| `cityVpLate`: VP of a city placed in the last generation | 1.20 | 1.80 | +50% | 10 cities placed by cards |  |
| `coloniesPerGenPerPlayer` | 0.25 | 0.13 | -48.3% | 572 player-generations |  |
| `tradesPerGen`: trades a player makes a generation | 0.80 | 0.52 | -35.3% | 572 player-generations | fleets per player are not in the log; the weight is per fleet |
| use in a later generation, actions that raise a track or TR (`actionUseProb`; the model also caps these by a share of the track) | 0.85 | 0.63 | -26.4% | 243 generation-slots |  |
| `venusStepsPerGen`: Venus steps the table raises a generation | 1.20 | 1.44 | +20.2% | 14 games |  |
| use in a later generation, actions that add a VP resource to their own card (`actionUseProb`) | 0.85 | 0.95 | +12% | 291 generation-slots |  |
| an action is used in the generation its card is played | 1.00 | 0.88 | -11.5% | 408 cards |  |
| `citiesPerGenPerPlayer` | 0.30 | 0.27 | -11.4% | 572 player-generations |  |
| `cityVpEarly`: VP of a city placed with 4+ phases left | 2.20 | 2.42 | +10.2% | 33 cities placed by cards |  |
| `cardsPlayedPerGen`: project cards a player plays a generation (prices every discount) | 3.00 | 3.25 | +8.4% | 572 player-generations |  |
| a declared track step takes effect when the card is played | 1.00 | 0.96 | -3.5% | 226 declared steps on 146 cards | the model discounts by its own chance the track is open; this is the realized share |
| `actionUseProb`: use of an action in a later generation | 0.85 | 0.82 | -3.2% | 1402 generation-slots |  |
| `lastGenPrior` for 4 and 5 players | 8.50 | 8.71 | +2.5% | 14 games | median 8.5 |

Structural gaps from section 1 (more than two standard errors):
- **VP per resource, fed by triggers only** (total part): the model is low by 8.2 M€ a card, 23.5 predicted against 31.8 realized, over 28 rows of 7 cards.
- **VP counted on the table (per tag, city, colony)** (VP part): the model is low by 3.7 M€ a card, 38.9 predicted against 42.7 realized, over 23 rows of 5 cards.
- **Discounts** (discount part): the model is low by 4.9 M€ a card, 8.6 predicted against 13.5 realized, over 96 rows of 17 cards.
- **City placers (tile part)** (tiles part): the model is low by 3.2 M€ a card, 10.8 predicted against 14.0 realized, over 115 rows of 26 cards.
- **Ocean placers (placement bonus; the TR is above)** (tiles part): the model is low by 3.1 M€ a card, 2.8 predicted against 5.9 realized, over 70 rows of 17 cards.
- **Greenery and special tiles (placement bonus)** (tiles part): the model is low by 2.7 M€ a card, 1.9 predicted against 4.6 realized, over 61 rows of 15 cards.
- **Actions without VP per resource** (action part): the model is low by 1.9 M€ a card, 8.9 predicted against 10.8 realized, over 248 rows of 64 cards.
- **Hand-rated cards: realized is a lower bound** (total part): the model is high by 4.8 M€ a card, 14.9 predicted against 10.1 realized, over 209 rows of 46 cards.

## 7. What the ledger cannot say
- **Prices.** Whether a VP is worth 12 M€ at the end, money 15% a generation, a plant 1.9 M€: both columns use the model's price, so `vpEnd`, `reinvestRate`, `card`, `steelUse`, `plantUse` and the like are untouched. Only wins, or a controlled comparison, can move them.
- **Counterfactuals.** What the player would have done with the M€ or the turn otherwise; whether an unused action was affordable; whether a card was held for generations before it was played (the hand is not recorded).
- **Cards not played.** The ledger has only cards that reached a tableau. A card the model ranks high that nobody played is absent, not refuted; cards that were played were chosen by people who thought them good in that position, so realized values flatter every card.
- **Tags.** The `tags` part of a prediction (milestones, awards, requirements, triggers on other cards) has no realized column; triggered gains are credited to the card the log names, the one with the trigger.
- **Hand-rated cards.** For the cards valued by a hand rating the realized figure is what the log shows (VP, block gains, named gains, logged action gains) and misses discounts on a single play, copied effects, trade bonuses and the like: a lower bound.
- **Attribution inside a block.** A gain by the acting player that came from another of their own untagged triggers (a corporation paying on a city, for one) is counted for the card being played. Resources a card received from trades and colonies are counted for no card.
- **Standard-resource use.** Whether the plants, heat or steel a card gave were ever converted. The model's `heatUse` and `plantUse` cannot be checked per card.
- **Independence.** Rows from one game share its length and its table; fourteen games are fourteen draws of game length, not two thousand.
