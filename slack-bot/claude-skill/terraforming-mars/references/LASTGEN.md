# Last-generation arithmetic (branch `lastgen-arith`, 2026-12-28)

Three faults the seat reported after Erratic Fusion Link (2026-12-27), and what replaced the rules behind them.
These sections belong in `ENDGAME.md` and `VALUE.md` (on `seat-lab`) when that branch is merged.

## 1. An action is usable only with what it consumes (`scripts/canact.js`)

`endgame` planned "play Venus Magnetizer, action Venus Magnetizer: +1 TR" with 0 energy production. The action
lowers energy production; `endgame.js` recorded the decrease and never checked it, and `value.js` (so `turn.js`)
checked only what an action spends. With the menu up the server's list covers tableau actions, but not the action of
a card the plan plays first, nor any run without the menu.

`canact.js` states the engine's `Executor.canExecute` for one option of a declarative action: production decreases
(M€ production may go to -5, the rest to 0), M€ with steel or titanium where allowed, steel, titanium, plants, energy,
heat, resources on the card or any own card, cards in hand, corruption, resources removed from a card. `endgame.js`
checks production decreases along the plan (two actions cannot share one step of energy production); `value.js`
asks `canact.blockers` before calling a use possible.

Not decidable from the data, in the friends' modules: 35 actions written by hand (Applied Science, Arcadian
Communities, Asteroid Deflection System, Asteroid Rights, AstroDrill, Board of Directors, Ceres Tech Market, Energy
Market, Extreme-Cold Fungus, Factorum, Floating Trade Hub, Focused Organization, Hi-Tech Lab, Jupiter Floating Station,
Main Belt Asteroids, Mars Nomads, Martian Zoo, Mohole Lake, Power Infrastructure, Red Ships, Robinson Industries,
Saturn Surfing, Search For Life, Self-replicating Robots, St. Joseph of Cupertino Mission, Sulphur-Eating Bacteria,
Teslaract, Titan Floating Launch-pad, Titan Shuttles, Tycho Magnetics, United Nations Mars Initiative, Venus Orbital
Survey, Venus Shuttles, Viron, World Government Advisor) and one hand-written legality check (Water Splitting Plant).
`canact.undecided(effect)` names the reason; without the menu such an action is `sure: false`.

## 2. Actions whose yield is a count of the game state (`value.js` `LIVE`)

Red Ships pays 1 M€ per city or special tile, anyone's, next to an ocean (`RedShips.ts`). Its rating expected about
4 a use late (act 3.5 at 5 phases left, 4 at 2, v0 4); Erratic Fusion Link's board held 0, 0, 0 and 1 such tiles at
the start of generations 8 to 11, and the log has it paying 0, 0, 0, 1.

Now the count is read off the view's board. `tools/measure-lastgen.cjs` rebuilds the board at every logged use in
the 16 league games: the count equals the payment at all 22 uses. Without a board the league's mean count at the
start of a generation is used, by generations after it: 3.69 (0 after), 2.81, 2.06, 1.44, 1.13, 0.81, 0.63, 0.27
(7 after; n 16 games, 15 at 7). A later use is the count now plus the growth of that mean. The card with 2 phases
left is worth 7.9 at the mean (it was rated 12), 5.0 on a board showing 1.

The same class, and what was done:
- **Power Infrastructure** (energy held into M€): live, the energy in stock less what it was worth anyway; not usable
  with 0 energy (`canAct`).
- **Declarative actions with a count** (Martian Rails, Weather Balloons: cities on Mars; Hospitals: cities; Orbital
  Cleanup: science tags; Battery Factory: power tags; Kuiper Cooperative: space tags; Pride of the Earth Arkship):
  already read from the live context for the use now; later uses count the present count, which undervalues growth.
- **Hand-rated, state the view does not show or the data cannot express** (kept on their rating, no measured
  average exists in the log): Mars Nomads (the bonus of the area it moves to), St. Joseph of Cupertino Mission
  (cities without a cathedral; cathedrals are not in the view), Viron (the best action already used), Floating
  Trade Hub and Titan Floating Launch-pad (floaters), Robinson Industries (the lowest production), Factorum
  (energy at 0), Self-replicating Robots (cards parked on it), Ceres Tech Market, Search For Life, Venus Orbital
  Survey and Asteroid Deflection System (the deck), Arcadian Communities, World Government Advisor, Board of
  Directors. Hand-written actions with no rating (Titan Shuttles, Energy Market, ...) are still "not rated".
- In Residual Optics Current the only card of the class in play was St. Joseph (orange); its cathedral prompt was
  ranked by placement bonuses a cathedral never gets: `place.js` now prices it by whose city it is.

## 3. Awards in the last generation (`endgame.js` `awardVp`, `awardText`)

`awards` said "FUND Tourist: lead of 1 over blue holds (1 needed)" at us 8, blue 7, black 3, by the rule "a rival
gains at most 10% of the leading score (at least 1) per generation". Black had not passed, placed four more tiles and
finished 13 against our 10: 5 VP to black, 2 to us, for our 14 M€. At the seat's last action (its pass) black already
led 9 to 8 (board rebuilt from the log).

In the last generation now, for every unfunded award:
- **The bound.** Each player's reach on the count is computed from the view (`AWARD_KIND`, read from the award
  classes): cash = M€ + steel and titanium at their values; cards in hand at the cheapest card of the game's modules
  that adds one unit (a tile: Industrial Center, 4 M€; a science tag: 3 M€; ...); greeneries its plants make with the
  final production; standard projects (greenery 23, city 25, colony 17); a passed player keeps only its final
  greeneries. A tile adds at most 1 to Landlord-type awards and 6 to Tourist and Urbanist, and a rival tile takes 1
  off our Tourist. Production awards are bounded only when nothing can be paid for. Stock awards (Thermalist, Miner,
  Industrialist, Collector) are read after the final production, which runs before scoring
  (`Game.gotoProductionPhase`; energy becomes heat first): Residual Optics Current's Miner, shown tied 5-5 and
  advised NEVER, was 6 against 3 after production.
- **The prior within reach.** `tools/measure-lastgen.cjs` rebuilds award counts from the league logs (board awards
  from the final board rewound tile by tile: 58 of 58 final counts equal the server's; card counts from the cards
  played) at the start, a quarter, half and three quarters of each last generation. For the leader against a rival
  who had not passed, d = rival's gain minus the leader's to the end:

  | family | rows (games) | P(d >= 1) | P(d >= 2) | P(d >= 3) | P(d >= 5) | P(d >= 8) |
  |---|---|---|---|---|---|---|
  | tiles (Landlord, Cultivator, Desert Settler, Constructor, ...) | 122 (8) | 0.30 | 0.10 | 0.04 | 0 | 0 |
  | adjacency (Tourist, Urbanist) | 59 (5) | 0.46 | 0.29 | 0.22 | 0.15 | 0.08 |
  | cards (tag and card-kind counts) | 214 (14) | 0.23 | 0.04 | 0 | 0 | 0 |
  | pooled, for awards the log cannot rebuild | 395 (15) | 0.29 | 0.09 | 0.05 | 0.02 | 0.01 |

  Rows share games and are not independent. A lead L is tied when d = L and lost when d > L; outside the bound the
  chance is 0. Production, resource and TR awards are not measured: they use the pooled row.
- **The fundings.** Ten awards were funded in a last generation; seven could be rebuilt. The funder led at funding
  in 7 of 7 and finished first or tied in 5 of 7; both failures are Tourist (Erratic Fusion Link: lead 1, black 3 to
  13; Residual Oxygen Drift: lead 1, yellow 6 to 4 while blue went 0 to 6 and black 0 to 7). Leads of 2 to 5 on
  tiles and cards held every time.
- **The verdict.** Expected VP to us and to the best rival from those chances (rivals independent); `now` = their
  difference less the price at the cheapest M€ per VP on sale (`priceOfVp`); `last` = funding as our last action:
  each rival still acting has finished first with chance 0.5 (a guess, by symmetry) and is then known, we fund only if
  every known rival is below us, and the slot is still there with chance 0.43 when one is left (3 of 7 league games
  from a quarter into the last generation), 0.9 with two (2 of 2: a guess), 1 when no acting rival can pay. FUND
  when `now` is best, WAIT ("fund it as the last action only if we lead then") when `last` is, NEVER when neither
  reaches 0.05 VP. Under the verdict one line gives the leads, each rival's reach with its arithmetic, ours, and the
  prior. The plan funds a WAIT award as its last step at the value of waiting.

  At the recorded funding: us 3.7 expected, best rival 3.6, 14 M€ = 1.2 VP: now -1.1, last action +0.3: WAIT. At the
  pass, behind black: WAIT "only if we lead then (now behind black)", now -3.1. With both rivals passed and no plants
  the lead of 1 is final: FUND, +1.8.
- Before the last generation the old rule (10% of the leading score per generation) is unchanged.

## Also (from the two game audits)

- **Production before the end** (`finalGreenery`): in the generation before last the plan's end value counts the
  greeneries its plants make over both remaining productions and the temperature steps its heat makes next
  generation. Kelp Farming at Erratic Fusion Link's generation 10 (8 plants, 5 production): two greeneries later
  instead of one, so the card is played; it was ranked on its 1 printed VP.
- **RANKED and funded awards**: `place.js` does price a funded award (test added). At Erratic Fusion Link's final
  greenery Tourist was not mentioned because no space changed the places (black 13, us 8, blue 7: second either way).
- **Cathedrals**: priced by whose city it is (the owner may pay 2 M€ for a card), nothing else.

## Unsure

- The bound is loose for any rival with cash and cards (black at the funding: 77 on Tourist), so the prior carries
  the verdict; its adjacency row rests on 5 games. `rivalDoneFirst` and the two-slot survival are guesses.
- The prior pools moments from the start to three quarters of the last generation; a funding late in it faces less.
- Rivals' resources in the Tourist fixture are the snapshot at the start of generation 11 plus logged payments: a
  reconstruction, not a recorded view.
