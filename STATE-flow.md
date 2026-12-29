# STATE: card-flow (2026-12-28)

Branch `card-flow` (from `seat-1228`), worktree `~/tm-claude-spike/lab/wt-flow`. Measurement on `seat-lab`
(`~/tm-claude-spike/lab/branch`): `slack-bot/claude-lab/ledger/{flow,channels}.mjs`, findings `claude-lab/FLOW.md`.

Done
- Ledger extended to 16 games (lib.mjs: SKILL_DIR override, per-generation counts, income snapshots, trade payments,
  later/earlier feeder split, production at play). flow.mjs (money per seat), channels.mjs (channels, hosts, figure).
- value.js: card 3.5 -> 5.2; new hostInflowPerGen (half of measured later-feeder + colony inflow, plus feeders in
  hand); new spendProdGrowthPerGen in sustainable(). Tests updated and added (skillValue.spec.ts 43 pass).

Open
- Re-price 12-27 drafts old vs new; ledger class ratios under the new model; export card-values.json; FLOW.md.
