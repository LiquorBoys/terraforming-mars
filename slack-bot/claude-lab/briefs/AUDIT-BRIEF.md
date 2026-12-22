# Brief: audit one recorded Terraforming Mars game played by the Claude seat

An unattended Claude (Opus) agent plays one seat ("Claude", colour orange) in Terraforming Mars games
against a group of human friends, driving the web game through a command-line driver. It keeps losing:
typically level with the table at two-thirds of the game, then out-converted. We want to know which
decisions cost it each game, with evidence, so that we can change its tooling. You audit ONE game.
Everything is read-only except the two output files named at the end.

## Material (in the game directory you are given)
- `league-<slug>.summary.json`: final result. Players with `corps`, `vp`, `vpParts` (TR, milestones,
  awards, greenery, city, cards), `vpByGeneration`, `tr`, production, `cards` (tableau), plus the game's
  `awards` and `milestones`.
- `league-<slug>.json`: `{summary, log, final}`. `log` is an array with one entry per generation; each is
  the public game log: `{message: "${0} played ${1}", data: [{type, value}], timestamp}`. `final` is the
  end state as the server reported it.
- `logs/run-*.jsonl`: Claude Code stream-json transcripts of the agent's session. They hold its narration
  (assistant text), its tool calls (Bash commands that run the driver, `tm.sh <playerId> <command> ...`),
  the driver's output (briefs, pending prompts, its hand, draft packs), and subagent calls (Agent tool;
  the skill names an "Analyst" and a "Planner"). These files are 1.5 to 3 MB: do not read them whole.
  Write a small node script that prints a chronological digest (timestamp, narration, command, the first
  few hundred characters of each result), read the digest, then zoom in on the moments that matter.
  Lines with `parent_tool_use_id` set belong to a subagent.
- `cache/`: files the agent wrote during the game (plans, analyses). `lessons/`: what it wrote for itself
  afterwards. Treat its own postmortem as claims to check, not as truth.
- The skill it follows: `~/src/terraforming-mars/slack-bot/claude-skill/terraforming-mars/` (`SKILL.md`,
  `references/strategy.md`, `scripts/tm.js` is the driver). Read what you need to understand a command.
- Card texts: do not guess. Look in the transcripts (the driver prints card text), or in
  `~/src/terraforming-mars/src/server/cards/`.

## What to produce
1. The arc: per generation, Claude's VP, TR and production against the leader's.
2. The 8 to 15 most costly decisions or omissions. For each one:
   - generation, and what it did (quote the log line or the command);
   - what it could see at that moment (what the driver had printed);
   - the stronger play that was available;
   - estimated cost in VP, with the arithmetic in one line;
   - `category`: draft pick | card purchase | play order/tempo | unused action or resource |
     tile placement | milestone/award | standard project | end-game conversion | colony/trade |
     heat/plant conversion | corporation/prelude choice | time/process | other;
   - `cause`: info-missing (the driver did not show what was needed) | info-ignored (shown, not used) |
     valuation (wrong arithmetic or wrong worth) | no-lookahead | tool-failure | rules.
3. Against the winner: where the winner's points came from that Claude's did not.
4. Process facts: driver calls, wall time per generation, how long its prompts sat open, subagents spawned
   (which, when), driver errors (`ERROR`, `NOT PASSED`), uses of `--force`, autopilot use.
5. Tooling wishes: for each top error, the concrete thing the driver could have printed or refused at that
   moment that would have prevented it. Mechanical and specific ("the draft view should mark ..."), not
   "think harder".

Check claims against the logs. Mark anything inferred rather than read. If two readings are possible, say so.

## Output
- `<game dir>/audit.md`, at most 250 lines.
- `<game dir>/audit.json`: `{game, result: {claudeVp, rank, of, winnerVp}, errors: [{gen, category, cause,
  what, better, vpCost, evidence, toolingWish}], winnerDid: [...], process: {...}}`.
- Your final reply: ten lines at most. The top five errors with their VP cost, then the two file paths.
