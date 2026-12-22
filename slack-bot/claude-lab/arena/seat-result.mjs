#!/usr/bin/env node
// Reads a seat's game from the server and its cost from the run logs.
//
//   node seat-result.mjs phase <base> <player id>               prints the game phase, or error:<why>
//   node seat-result.mjs result <base> <player id> <game dir>   prints one JSON object (see below)
//   node seat-result.mjs deal <base> <player id>                prints the cards this seat was dealt, on one
//                                                               line, to check that two games start alike
//
// result: {phase, generation, claude: {name, vp, rank}, players: [{name, color, vp, tr, mc}], cost_usd,
//          cost_partial, runs, model_seconds}. Rank is by VP, then by megacredits (the game's tiebreak).
// cost_usd is the last total_cost_usd a run log reports: Claude Code writes a running total for the
// session each time the model's turn ends, so a run stopped in the middle of a turn is missing that
// turn, and cost_partial says so. null means no turn ever finished.
import fs from 'node:fs';
import path from 'node:path';

const [cmd, base, id, gameDir] = process.argv.slice(2);
const get = async (p) => { const r = await fetch(base + p, {signal: AbortSignal.timeout(20000)}); if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); };

function cost(dir) {
  let total = null; let partial = false; let runs = 0; let ms = 0;
  let files = [];
  try { files = fs.readdirSync(path.join(dir, 'logs')).filter((f) => f.endsWith('.jsonl')).sort(); } catch { /* no logs yet */ }
  for (const f of files) {
    runs++;
    partial = false;
    for (const line of fs.readFileSync(path.join(dir, 'logs', f), 'utf8').split('\n')) {
      if (!line) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      if (j.type === 'result') { if (typeof j.total_cost_usd === 'number') total = Math.max(total ?? 0, j.total_cost_usd); ms += j.duration_ms || 0; partial = false; }
      // Work by the main agent after the last finished turn is not in any total yet.
      else if (j.type === 'assistant' && !j.parent_tool_use_id) partial = true;
    }
  }
  return {cost_usd: total, cost_partial: partial, runs, model_seconds: Math.round(ms / 1000)};
}

try {
  const v = await get('/api/player?id=' + id);
  if (cmd === 'phase') { console.log(v.game.phase); process.exit(0); }
  if (cmd === 'deal') {
    const names = (cards) => (cards || []).map((c) => c.name).sort().join(',');
    const dealt = [names(v.dealtCorporationCards), names(v.dealtPreludeCards), names(v.dealtProjectCards)].join(' | ');
    if (dealt.length < 20) throw new Error('no dealt cards visible (gen ' + v.game.generation + ', ' + v.game.phase + ')');
    console.log([v.game.gameOptions.boardName, v.game.milestones.map((m) => m.name).join(','), v.game.awards.map((a) => a.name).join(','), dealt].join(' | '));
    process.exit(0);
  }
  const players = v.players.map((p) => ({name: p.name, color: p.color, vp: p.victoryPointsBreakdown?.total ?? null, tr: p.terraformRating, mc: p.megacredits}));
  const me = players.find((p) => p.color === v.thisPlayer.color);
  const beats = (a, b) => (a.vp ?? -1) > (b.vp ?? -1) || ((a.vp ?? -1) === (b.vp ?? -1) && a.mc > b.mc);
  const rank = 1 + players.filter((p) => p !== me && beats(p, me)).length;
  players.sort((a, b) => (beats(a, b) ? -1 : beats(b, a) ? 1 : 0));
  console.log(JSON.stringify({phase: v.game.phase, generation: v.game.generation, claude: {name: me.name, vp: me.vp, rank},
    players, ...cost(gameDir)}));
} catch (e) {
  if (cmd !== 'result') console.log('error:' + ((e.cause && e.cause.code) || e.message));
  else { console.error('seat-result: ' + ((e.cause && e.cause.code) || e.message)); process.exit(1); }
}
