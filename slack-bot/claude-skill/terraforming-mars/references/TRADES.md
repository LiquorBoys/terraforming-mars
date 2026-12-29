# Trades

Measured 2026-12-28 on the league copy (16 games with colonies, 72 seats: 10 Claude, 62 human) and the two games of
2026-12-27 with snapshots and transcripts. Rerun: `node slack-bot/tools/trade-gap.mjs [league-copy dir]` (league)
and `node slack-bot/tools/trade-games.mjs <game dir> <seat color>` (one game, generation by generation). Track
positions are rebuilt from the public log by the server's rules (Colony.ts); they match all 105 colony positions in
the two games' snapshots. M€-equivalents in the league table are a stated convention (M€ 1, steel 2, titanium 3,
heat and energy 1, plants 1.5, a card 5.2, a production step 5), not the model's prices.

## League

| | Claude (10) | Humans (62) | Winners (16) | Table-mates (32) |
|---|---|---|---|---|
| Trades a game / a generation | 1.5 / 0.15 | 5.0 / 0.57 | 5.1 / 0.57 | 5.7 / 0.61 |
| Fee paid in M€ / energy / titanium | **60 / 20 / 20%** | **10 / 78 / 6%** | 17 / 61 / 5% | 12 / 76 / 8% |
| Mean track position at trade | 3.8 | 3.5 | 3.8 | 3.5 |
| Yield, M€-eq (convention) | 8.5 | 7.7 | 9.0 | 7.8 |
| Trades on a colony of one's own | 47% | 32% | 32% | 28% |
| Fleets at the end (lower bound) | 1.4 | 1.2 | 1.2 | 1.2 |
| Colonies built / seats with none | 1.2 / 20% | 1.1 / 44% | 1.1 / 44% | 1.2 / 44% |
| First colony / first trade, generation | 1.9 / 4.0 | 2.4 / 3.4 | 2.8 / 3.2 | 2.6 / 3.2 |
| Energy production at the end (mean; share with 3+) | **0.5; 0 of 10** | 4.3; 63% | | 4.3; 66% |

By energy production at the end: humans with 3 or more trade 0.66 a generation (201 of 233 trades in energy), humans
below 3 trade 0.42 (43 of 78 in energy, 21 in M€), the seat 0.16. Trades paid in M€: the seat 9 in 10 games, the
humans 32 in 62: **the seat already pays 9 M€ more often than the humans do.**

In the two 12-27 games (snapshots at each generation's start): humans who began a generation with an energy fee
(2+ in stock or 3+ in production) traded in **22 of 25** such generations from the second on; without one, in **1 of
13**, though they held 18 to 53 M€. At the seat's own prices (value.js, the seat's context at that generation's start) the humans' 24
trades were worth 9.99 M€ on average: 1.0 net of a 9 M€ fee (11 of 24 positive), 5.1 net of 3 energy.

## The two games, by generation (seat orange)

Residual Optics Current (3p): the solver with an empty hand offers a trade first in generations 2-9 (net +4 to +9);
the in-game TURNPLAN held it in 5 generations ("the 9 M€ do more next generation", "no cash left"), never listed it.
The seat traded in 4, 5, 10 (3 ti, 9 M€, 3 ti). Blue traded every generation 2-10, all 9 times with 3 energy (energy
production 4 to 11); black once, 9 M€. The seat's energy production was 0 to gen 5 and 2 from gen 6: never a fee.

Erratic Fusion Link (3p): offered first in 2-7, 9, 10. TURNPLAN listed Callisto at rank 3, 2, 3, 4 in gens 3-6
(+8 to +15); the seat traded in 4 (Luna) and 5 (Ganymede), skipped 3 and 6 after spending on cards (4 and 6 M€
left at the pass), and blue took Callisto at position 6 with 3 energy in gen 6. Black traded 8 times (7 with 2 energy
after a discount, 1 with 2 ti), blue 6 times, all with 3 energy. The seat's energy production was 0 all game.

At the pass the seat held under 15 M€ in all 19 generations before the last, and never 3 energy: the pass guard
(`leftUndone`: 3 energy or 15 M€) could not fire, and did not (0 refusals naming a trade in either transcript).

## The cause, with counts

| Candidate | Count | Verdict |
|---|---|---|
| Trade valued too low | Humans' trades at the seat's prices: 9.99 M€ before the fee; Luna, Callisto, Pluto, Europa tables checked against src/server/colonies | No: the model agrees with the humans (marginal at 9 M€, good at 3 energy) |
| Owner bonus / discount not counted | Own bonus counted (tradeWorth); 47% of the seat's trades were on its own colonies | No |
| Threshold (nets 4) above what humans act on | Humans' trades net 1.0 at a 9 M€ fee, and humans rarely pay M€ | No: lowering it would add M€ trades, which the seat already over-makes |
| **Lacks the fee** | Seat energy production 0.5 at the end vs 4.3; 3 of 15 trades in energy vs 244 of 311; 22/25 vs 1/13 | **Yes: the cause** |
| TURNPLAN order / cash runs out | EFL gens 3, 6 listed and skipped; ROC 5 generations held by the knapsack | Secondary; these are 9 M€ trades |
| Guard does not fire | 0 of 19 passes with 15 M€ or 3 energy | Consequence of the fee, not a separate cause |
| Seat forces through the guard | 1 `pass --force` in the two transcripts (ROC, last generation), not over a trade | No |
| Fewer colonies or fleets | 1.2 colonies, 1.4 fleets vs 1.1, 1.2 | No |

Colony bonus income, league: 1.68 M€-eq a colony-generation (468 colony-generations; 1.03 from rivals' trades, 0.65
from the owner's own). value.js priced 1.2.

## Parameters

| Parameter | Old | New | Source |
|---|---|---|---|
| `energyPremiumTradeFee` (value.js, new) | 0.6 (the flat `energyPremium`) | 1.6 | measured 1.8 a step-generation for a human while production is short of 3 a fleet (0.80 more trades a generation, 9.7 M€ each, n 38 human-generations, 2026-12-27 games); 1.6 for the seat, which already makes 0.16 trades a generation on M€ fees (0.72 more trades at 9.7 plus 9 M€ saved on those, 2.8 a step less heat 1.2). Not shrunk toward 0.6 (the rule gives 1.03): the old figure priced a different thing. A choice, not yet played |
| `colonyPerGen` (value.js) | 1.2 | 1.65 | 1.68 measured, n 468 colony-generations, w 0.95 |
| `tradeNet` (value.js), guard 3 energy / 15 M€ (tm.js) | 4; 3 / 15 | unchanged | not indicted |

TURNPLAN prints a `TRADE FEE` line while energy production is short of 3 a fleet: what the missing steps are worth.

## Effect

The solver's trade offers at generation starts are unchanged (ROC 9 of 9 eligible generations, EFL 9 of 10, before
and after; the humans traded in 9 and 10 of them). The change acts on picks: re-pricing the 76 draft and buy
decisions of the two games (claude-lab `flips.mjs`, old = seat-1228) flips 3, all toward energy production: Great Dam
7.1 to 10.4 (ROC gen 5, which the seat took anyway), Giant Space Mirror -4.4 to 0.0 (ROC gen 6), Power Supply
Consortium -0.5 to +1.0 (EFL gen 4). The seat would still trade less often than the humans until it holds the fee.
