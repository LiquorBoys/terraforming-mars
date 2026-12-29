# The table read (`scripts/table.js`)

Written 2026-12-24. What the module prints on real positions, how good its forecast is, what it assumes and
what it cannot see. Nothing here is a rule for the seat; it is the evidence behind four lines of driver output.

## What it is for

Taking something from a rival (a draft card, plants, production, an animal) is worth what it does to **our
finishing position**. That is a lot against the player we are level with, and nothing against a player 25 VP
behind us or 25 ahead. So the module answers three questions from the view alone:

- `forecast(view)`: where is everyone likely to finish, and which rivals are we racing?
- `rivalRead(view)`: what is each rival built around, where did their VP come from, what are they about to do?
- `attackAdvice(view, title, candidates)`: when a prompt takes something from another player, which target?

It prints in four places (the hooks are single lines in `tm.js`): at the top of the opponents part of `brief`;
under the `MODEL` line of a draft prompt; under the head line of any prompt that takes from another player;
and whole, with the arithmetic, as the `table` command.

## The forecast, stated

    projected final VP = VP now
                       + the table's usual gain with this many generations left
                       + (this player's position worth - the average position worth at this table)

- **Generations left** is `clock.js` `tableForecast` (the table's pace): the generations expected, the current one included.
- **Usual gain** is the mean over the 66 player-records of the 14 league games: 14.3, 24.2, 31.7, 36.8, 41.6,
  46.1 VP with one to six generations left; less the part of the current generation already played (the share
  of players who have passed). It is the same for everyone, so it sets the level and never the order.
- **Position worth** is in VP, at `value.js` unit prices for that player and moment: money (M€, steel, titanium,
  and M€ production + TR and metal production over the phases left); plants and plant production at the
  greenery price; heat and energy at the temperature price; one more use per generation of each card that
  scores per resource and adds to itself; greeneries still to come beside cities already placed; a milestone
  that can be claimed (x0.6) or is one step away (x0.25); an unfunded award they lead (x0.35).
- **Spread**: each projection is given as plus or minus 5.5, 7, 8.5, 9, 10, 11 VP with one to six generations
  left. Two players' gap is uncertain by that times 1.41, which is what turns a gap into "we finish ahead of
  them 39%".
- **Share of our race**: of the effect on our expected place of taking one VP from a rival, the part that
  comes from taking it from this one. A draft card worth N M€ to its receiver is worth share x N to deny.

## How good it is

![Rank correlation with the final order, by generations left](table-forecast.svg)

| Generations left, this one included | 1 | 2 | 3 | 4 | 5 | 6 | 7 |
|---|---|---|---|---|---|---|---|
| League, 14 games, order by VP now: winner called | 8 | 7 | 4 | 5 | 4 | 2 | |
| same: rank correlation with the final order | 0.63 | 0.50 | 0.29 | 0.14 | 0.19 | 0.12 | |
| Bots, 110 games, order by VP now: winner called | 79% | 69% | 62% | 51% | 43% | 39% | 29% |
| Bots, the forecast: winner called | 79% | 68% | 63% | 55% | 46% | 44% | 43% |
| Bots, order by VP now: rank correlation | 0.84 | 0.73 | 0.65 | 0.50 | 0.38 | 0.26 | 0.20 |
| Bots, the forecast: rank correlation | 0.84 | 0.74 | 0.66 | 0.56 | 0.47 | 0.41 | 0.32 |

Chance is 3 winners in 14 for the league (4 and 5 players) and 22% for the bots.

What that says:

1. **The league's records can only test the VP order.** They hold each player's VP total after every
   generation and nothing else about the middle of a game, so on them the forecast reduces to "who has most VP
   now". That order is worth showing with three generations left or fewer and is close to chance before; the
   driver marks it "little better than a guess" above three (`maxGensLeft`), and gives no denial figure or
   attack verdict then.
2. **The worth term was tested on bots.** 110 games on the local server (80 with four or five advised bots,
   30 mixed with simple bots), one seat's full view saved at the start of every generation. A VP of worth above
   the table's average was followed by 0.96 VP of final score above it (0.91 to 1.12 by distance from the end;
   0.92 on the 30 mixed games, which were not looked at while the terms were chosen). So it enters at full
   weight. It explains little: the spread of what a player still gains falls from 6.4 to 6.0 VP. It helps where
   the VP order is weakest, four or more generations out, and adds nothing in the last three.
3. **Three human positions with rivals' state exist** (the starts of three recorded last generations, rebuilt
   for `endgame.js`; rivals' stock, production and TR, no tableaus): the slope of last-generation gain on worth
   is 0.94, r 0.39, over 13 player-positions. Consistent with the bots, and far too few to lean on.
4. People are less predictable than bots: with one generation left the spread of a player's remaining gain
   around the game's mean is 5.9 VP in the league and 2.9 in the bot games. The spreads in the module are the
   league's.

## Output on real positions

A four-player game on the local server (seed 7710: three advised bots, and the advised bot playing our seat,
red, so that the game moves). It ended in generation 9: blue 82, green 76, yellow 68, us 58.

Generation 3, `brief`:

    TABLE READ (who we are racing, and what each rival is built around; `table` prints the arithmetic):
      RACE (projected final VP, each +-12; 6.6 generations left with this one): yellow 86, green 81, blue 79, US 75. This far from the end the order is little better than a guess: build our own game, deny only what completes an engine.
      yellow Arcadian Communities: proj 86 (1st, 11 ahead of us) | VP 34: TR 23, cards 1, ms 5, aw 5 | engine: M€ +10; plants +3 | near: 1st Banker | now: 4 M€ +20 metal, hand 7, greenery next gen (plants 6+3)
      green Splice: proj 81 (2nd, 6 ahead of us) | VP 30: TR 23, cards 5, aw 2 | engine: Ganymede Colony 1 VP/jovian (2 now); ti +2 | now: 27 M€ +6 metal, hand 9
      blue Philares: proj 79 (3rd, 4 ahead of us) | VP 35: TR 25, cards 1, tiles 2, ms 5, aw 2 | engine: Icy Impactors (TR action); Rotator Impacts (TR action) | now: 11 M€, hand 8

Generation 6, `table` (the eventual winner, blue, is third here, with no money and eleven cards in hand: the
forecast did not see it coming, and said so):

    RACE (projected final VP, each +-9; 4.2 generations left with this one): yellow 85, green 84, blue 78, US 66. This far from the end the order is little better than a guess: build our own game, deny only what completes an engine.
    HOW (VP now + the table's usual gain from here + the position's worth above the table's average):
      yellow advised-3: 85 = 47 now + 37.8 usual + 0.3 (worth 21.8 VP against the table's 21.5: money 14.3, plants 3.8, cards 0.6, ma 3)
      green advised-1: 84 = 43 now + 37.8 usual + 3.4 (worth 24.9 VP against the table's 21.5: money 13.6, plants 1.9, heat 2.1, cards 1.1, cities 2.7, ma 3.5)
      blue advised-2: 78 = 41 now + 37.8 usual - 0.9 (worth 20.6 VP against the table's 21.5: money 9.2, plants 4.6, heat 1.1, cards 3.6, cities 1, ma 1.3)
      US Claude: 66 = 31 now + 37.8 usual - 2.7 (worth 18.8 VP against the table's 21.5: money 11.1, plants 4, heat 1.9, cities 1.8)
    RIVALS:
      yellow Arcadian Communities: proj 85 (1st, 19 ahead of us) | VP 47: TR 30, cards 5, tiles 2, ms 5, aw 5 | engine: M€ +15; plants +3; Ecological Zone[2] 1 VP per 2 (by triggers) | near: Agronomist 3/4, Gardener 2/3, 1st Banker, leads Zoologist (unfunded) | now: 6 M€ +20 metal, hand 7, greenery next gen (plants 5+3)
      green Splice: proj 84 (2nd, 18 ahead of us) | VP 43: TR 27, cards 12, tiles 2, aw 2 | engine: Ganymede Colony 1 VP/jovian (4 now); ti +2 | near: leads Magnate (unfunded), leads Warmonger (unfunded) | now: 18 M€ +8 metal, hand 13
      blue Philares: proj 78 (3rd, 12 ahead of us) | VP 41: TR 27, cards 4, tiles 3, ms 5, aw 2 | engine: Refugee Camps[2] 1 VP each (+1/gen); Icy Impactors (TR action); Rotator Impacts (TR action) | near: Gardener 2/3 | now: 0 M€, hand 11, 1 greenery ready (plants 8)

Generation 9, the last (the order it gives is the order the game ended in; the level is 5 to 11 VP high
because bots gain less in a last generation than the league does):

    RACE (projected final VP, each +-6; 1 generation left with this one): blue 91, green 85, yellow 73, US 69. We are 4th. Next place up: yellow, 4 ahead. Taking from a rival counts most against yellow (87% of our race). Out of it: blue, 22 ahead: taking from them does nothing for our place.
      blue Philares: LEADER proj 91 (1st, 22 ahead of us) | VP 77: TR 35, cards 17, tiles 5, ms 10, aw 10 | engine: Refugee Camps[5] 1 VP each (+1/gen); Fish[5] 1 VP each (+1/gen) | near: tied 1st Collector, 1st Zoologist | now: 35 M€ +3 metal, hand 2, greenery next gen (plants 5+3)
      green Splice: proj 85 (2nd, 16 ahead of us) | VP 71: TR 35, cards 20, tiles 9, aw 7 | engine: Ganymede Colony 1 VP/jovian (6 now); Ants[1] 1 VP per 2 (+1/gen) | near: tied 1st Collector | now: 44 M€ +14 metal, hand 1
      yellow Arcadian Communities: proj 73 (3rd, 4 ahead of us) | VP 58: TR 33, cards 8, tiles 5, ms 5, aw 7 | engine: Ecological Zone[2] 1 VP per 2 (by triggers) | near: 1st Banker | now: 52 M€ +12 metal, hand 10, greenery next gen (plants 6+2)

A draft prompt gets the race line, the receiver's line and the denial figure under `MODEL` (generation 8 of
the same game; Ice Asteroid was also our own best card, so the line agreed with the pick):

    MODEL (M€ net of cost, an estimate: a prior to argue with, not an order): best for us Ice Asteroid +5; worth most to green: Ice Asteroid +8
    RACE (projected final VP, each +-7; 1.9 generations left with this one): blue 85, green 79, yellow 77, US 66. We are 4th. Next place up: yellow, 11 ahead. Taking from a rival counts most against yellow (48% of our race), green (37% of our race).
    PACK GOES TO green Splice: proj 79 (2nd, 13 ahead of us) | VP 57: TR 30, cards 16, tiles 7, aw 4 | engine: Ganymede Colony 1 VP/jovian (5 now) | near: 2nd Collector (-2) | now: 41 M€ +12 metal, hand 13, 1 temp step ready (heat 10)
    DENIAL, in M€ to us on top of the card's own worth: Ice Asteroid ~3 (37% of their +8)

An attack prompt that came up in play (seed 7703, generation 9, our Predators action; our own card is a
candidate too and is left out of the advice):

    root <card> "Select card to remove 1 Animal(s)" pick 1-1
      ATTACK (1 animal): hit yellow Stratospheric Birds. It moves our finish most (they lose ~1 VP; 67% -> 71% to finish ahead of them).
        yellow Stratospheric Birds: loses ~1 VP (1 of 6 on Stratospheric Birds) | proj 83, 4 behind us | we finish ahead of them 67% -> 71%

When no target is a player we are racing the first line reads `NONE WORTH IT for our place`, with the rival
the hit would help instead (pinned in the tests; it did not arise in these games).

## What it assumes

- **When a rival is out of our race** (owner's ruling, 2026-12-25): the judgement that a runaway leader is not worth
  denying is right, but what counts as runaway is a measured parameter, and in mid-game nothing is settled. A rival
  is out only with `settledGensLeft` (2) generations left or fewer and a projected gap of at least `runawayGap` (11
  with one generation left, 16 with two): gaps that size were never overturned in the recorded games (0 of 37 and
  0 of 19). `node slack-bot/tools/measure-runaway.mjs` prints the table; rerun it as games accumulate and move the
  two weights by what it shows.
- **The seat plays for its own finishing position.** That is what "share of our race" measures. It follows
  that a rival far ahead of us is "out of our race" exactly like one far behind, and denying them is worth
  nothing. The audit's costliest draft (a generation of packs to the eventual winner, 8 VP) was in a game the
  seat finished 5 VP behind fourth and 15 behind first: by this measure taking those cards changed no place.
  If the owner wants the seat to deny the likely winner as such, the share needs another definition (weight on
  first place only). This is the one judgment in the module that is a choice and not a measurement.
- Everyone gains what this table usually gains from here. A player who plays the end badly (as the audits say
  the seat does) will finish below their projection: in the three recorded last generations Claude gained 9,
  13 and 10 VP, the least at the table each time (the others gained 12 to 24).
- The game ends when the table's history says. Arena bots play longer games than the league (the forecast said
  "1.2 generations left" in generation 9 of a bot game that ran to 12), so levels on the local server run high.
- `value.js` prices, unchanged: 12 M€ a VP at the end, money earlier worth 15% more per generation, and so on.
- Rivals use each scoring action once a generation (x0.85) and keep triggered cards growing at the pace so far.
- Attack losses are priced linearly except in the final generation, where plants and card resources are
  counted as whole greeneries and whole VP.

## What it cannot see

- **Hands.** A rival's hand is a count. The eventual winner above held 11 cards and no money in generation 6.
- **Hand-written card effects.** The engine line reads the declarative card data: production, cards that
  score per resource or per tag and what feeds them, discounts, TR actions, fleets. A corporation or card
  whose engine is a trigger (Saturn Systems, Point Luna, Mars University, Arctic Algae) shows only as a name;
  `brief` lists those that react to anyone's plays just below.
- **What a card does for the receiver's plan** beyond `value.js`'s own figure for them.
- **Unfunded awards once three are funded, and milestone thresholds the data lacks** (the server stops sending
  the first; `ma-effects.json` has no threshold for some of the second).
- **Protection** other than what the view carries (`protectedResources`, `protectedProduction`, Botanical
  Experience). The server already leaves out targets that cannot be hit.
- **The middle of the league's own games.** To test the worth term on people, the driver would have to save
  the view once at the first prompt of each generation (it already records the steps left then). Fourteen
  Sundays of that would settle what the bots only suggest.

## Reproducing the numbers

Scratch scripts, not in the repository: `~/tm-claude-spike/lab/table/` on Seir. `records-vp.cjs` (league, VP
order), `snap.mjs` (bot games with a view per generation, into `snaps/`), `calib.cjs` (slopes, hit rates),
`human-last.cjs` (the three recorded last generations), `capture.sh` and `step-seat.mjs` (an open-seat game
stepped to each generation, driver output saved under `out/`), `forecast-chart.cjs` (the figure).
