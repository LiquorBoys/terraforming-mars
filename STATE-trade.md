# STATE: trade gap (branch trade-gap, worktree lab/wt-trade)

Done:
- slack-bot/tools/trade-gap.mjs (league, rerunnable on league-copy) and trade-games.mjs (one game by generation).
  Track reconstruction matches 105/105 snapshot positions (Early Colonization's unlogged +2 handled).
- Cause: the fee. Humans pay 78% of trades in energy (244/311), the seat 3/15; seat energy production 0.5 at the end
  vs 4.3. Humans with an energy fee traded 22/25 generations, without 1/13 (gens 2+, the two 12-27 games). The
  seat already pays 9 M€ more often than humans (0.9 vs 0.5 a game). Valuation, threshold, colonies, fleets: not indicted.
- value.js: energyPremiumTradeFee 1.03 (new; production short of 3 a fleet), colonyPerGen 1.2 -> 1.65.
- turn.js: tradeWorth/bestTrade exported, TRADE FEE line in TURNPLAN, fee text uses the real fee count.
- playbook.json trade-idle-fleet do/why corrected, playbook.md re-rendered.
- references/TRADES.md; tests/skillTrades.spec.ts (+4), pins in skillValue/skillGuards updated with arithmetic.
- tsc clean, vitest 536 passed / 6 skipped.

Not done (deliberately): pass guard and TURNPLAN order for 9 M€ trades (would raise M€ trades, which the seat
already over-makes relative to humans). Trade discount (Cryo-Sleep, Rim Freighters) not in the context: feeShort
assumes 3.
