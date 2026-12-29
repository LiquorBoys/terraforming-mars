# STATE: card-flow (2026-12-28)

Branch `card-flow` (from `seat-1228`), worktree `~/tm-claude-spike/lab/wt-flow`. Measurement on `seat-lab`
(`~/tm-claude-spike/lab/branch`): `slack-bot/claude-lab/ledger/{flow,channels}.mjs`, findings `claude-lab/FLOW.md`.

Done
- Ledger extended to 16 games (lib.mjs: SKILL_DIR override, per-generation counts, income snapshots, trade payments,
  later/earlier feeder split, production at play). flow.mjs (money per seat), channels.mjs (channels, hosts, figure).
- value.js: card 3.5 -> 5.2; new hostInflowPerGen (half of measured later-feeder + colony inflow, plus feeders in
  hand); new spendProdGrowthPerGen in sustainable(). Tests updated and added (skillValue.spec.ts 43 pass).

Done also
- Flips on the two 12-27 games: 3 of 76 decisions, outcomes a wash (seat-lab ledger/flips-*.json, FLOW.md section 4).
- card-values.json regenerated; tsc and vitest pass (485 passed, 6 skipped).

Open (not started)
- reinvestRate: not identified by the record (FLOW.md section 2); a conditional, per-player return is the obvious
  next form if more games separate median from mean.
- The seat's execution gaps the model cannot fix: trades (1.5 a game against 5.7), stock income from actions.
