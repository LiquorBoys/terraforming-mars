# Shared context for the builders (read this first)

## What this is
An unattended Claude (Opus) agent plays one seat in Terraforming Mars games against a group of human
friends, through a command-line driver. It loses: usually level at two-thirds of the game and then
out-converted; it passes strong cards in drafts, places tiles badly, leaves resources and actions unused.
Tonight we are building numerical advice for it, a heuristic bot to spar with, and a local arena to measure
changes. Several agents work in parallel; each owns the files named in its own task and touches nothing else.
Nobody is available to answer questions: decide, write down the decision, carry on.

## Places
- Repo: `~/src/terraforming-mars` (the game's source plus our code under `slack-bot/`). Game engine in
  `src/server/` (cards in `src/server/cards/<module>/`, the declarative `Behavior` type in
  `src/server/behavior/Behavior.ts`), shared types in `src/common/`.
- The agent's skill: `~/src/terraforming-mars/slack-bot/claude-skill/terraforming-mars/`.
  `scripts/tm.js` is the driver (CommonJS, about 1000 lines): `T.v` is the player view from
  `GET /api/player?id=<playerId>`, `T.db` is a Map of card name to the client's card definition
  (`cost`, `tags`, `type`, `requirements`, `victoryPoints`, `metadata.renderData`, ...; text only, effects are
  not machine-readable there), `T.send(response)` posts an answer to `POST /player/input?id=`.
  `references/api.md` documents the view model and every input type. `scripts/report.js`, `clock.js`,
  `synergy.js` are existing helper modules in the style to follow (they take `T`).
- Lab: `~/tm-claude-spike/lab/`. `server/` is a separate checkout of the repo with dependencies installed
  and built (`npx tsx` works there for scripts that import the engine). `out/` for logs. `games/<slug>/` holds
  six recorded real games (league record `league-<slug>.json` = `{summary, log, final}` and the agent's
  transcripts); six other agents are auditing those right now and will write `audit.md` in each.
- A local game server is running at `http://127.0.0.1:8090` (file database, no accounts, same code as the
  public server). Create as many games as you like there. Never create test games on the public server
  `terraforming-mars.herokuapp.com` and never touch the runner on port 8787 or anything under
  `/Users/tmclaude`.
- Creating a game: `POST /api/creategame` with a config; `~/tm-claude-spike/gate-test/gate-test.sh` has a
  complete config inline (board names are now capitalised: `Tharsis`, `Hellas`, `Elysium`). The friends'
  games use: corporate era, promo, venus, colonies, prelude, prelude 2; draft variant; 4 or 5 players;
  boards vary; milestones/awards `randomMA: 'Limited synergy'` with fan ones included.
- The driver works against the local server: `TM_CACHE_DIR=<dir> node scripts/tm.js use
  http://127.0.0.1:8090/player?id=<pid>`, then `node scripts/tm.js <pid> brief`, `pending`, etc.
  `~/tm-claude-spike/gate-test/dummy.mjs` is a 48-line opponent that answers every prompt with the first
  legal choice.

## Rules for everyone
- Do not edit `tm.js`, `SKILL.md`, or any file another task owns. Do not commit, push, or change git state.
  Do not install global packages. New npm dependencies are not allowed in the skill (it must run with plain
  node inside a sandbox with no network except the game server).
- Skill code is plain CommonJS for node 20+, no build step, no dependencies. Keep modules small and pure:
  functions of (view, card data, options) that return data, plus a text formatter. The same functions will be
  called by the driver (to advise the agent) and by a heuristic bot (to play), so they must not print, read
  files other than their own data file, or keep state.
- Card rules come from the source, not from memory: check `src/server/cards/` when a number matters.
- Tests: `slack-bot/tests/*.spec.ts` run with `npx vitest run tests/<file>` from `slack-bot/`. A test that the
  parts add up is not a test of the parts: pin values worked out by hand from the rules, and include cases
  taken from the recorded games.
- State what you ran versus what you only read. If something does not work by the end, say exactly what, in
  the final reply; do not paper over it.
- Final reply: at most 15 lines: what exists, where, how to call it, what is tested, what is known wrong.
