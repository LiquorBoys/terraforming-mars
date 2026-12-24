#!/usr/bin/env node
// Writes ledger.jsonl (one row per card in a tableau at the end of a recorded game) and ledger.meta.json (how the
// reconstruction compares with the record, what could not be attributed, card flow per player).
//   node build-ledger.mjs [league dir = ~/tm-claude-spike/lab/league-copy] [out dir = this directory]
// No model calls; reruns in about a second per dozen games.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {buildRows, cardFlow, readRecord} from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const league = process.argv[2] || process.env.LEAGUE_DIR || path.join(os.homedir(), 'tm-claude-spike', 'lab', 'league-copy');
const out = process.argv[3] || HERE;
const dir = path.join(league, 'games');
const files = fs.readdirSync(dir).filter((f) => /\.json(\.gz)?$/.test(f)).sort();

const rows = [], meta = {builtFrom: league, games: [], unattributed: {}, checks: {}, cardFlow: []};
const bump = (o, k, n = 1) => { o[k] = (o[k] || 0) + n; };
for (const f of files) {
  const rec = readRecord(path.join(dir, f));
  const {rows: r, parsed} = buildRows(rec);
  rows.push(...r);
  const fin = rec.final;
  meta.games.push({id: rec.summary.id, name: rec.summary.name, board: rec.summary.board, generations: parsed.L, players: fin.players.length,
    endedAt: rec.summary.endedAt, rows: r.length, globalsPerGeneration: fin.game.globalsPerGeneration,
    // Table pace, all measured: counts of log lines.
    trades: parsed.blocks.filter((b) => b.kind === 'trade').length, citiesPlaced: parsed.board.cities, coloniesBuilt: parsed.board.colonies,
    projectCardsPlayed: Object.values(parsed.counts).reduce((s, c) => s + c.played, 0),
    claudeSeat: rec.summary.players.find((x) => x.claudeModel)?.color ?? null, claudeModel: rec.summary.players.find((x) => x.claudeModel)?.claudeModel ?? null});
  for (const [k, v] of Object.entries(parsed.unattributed)) {
    if (typeof v === 'number') bump(meta.unattributed, k, v);
    else for (const [c, n] of Object.entries(v)) bump(meta.unattributed[k] = meta.unattributed[k] || {}, c, n);
  }
  // The reconstruction against what the record states.
  const C = meta.checks;
  for (const c of parsed.checks.globals) for (const k of ['temperature', 'oxygen', 'oceans', 'venus']) { bump(C, 'trackValuesAtGenerationEnd'); if (c.reconstructed[k] === c.recorded[k]) bump(C, 'trackValuesAtGenerationEndExact'); }
  for (const p of fin.players) {
    const q = parsed.players[p.color];
    bump(C, 'players');
    if (q.tr === p.terraformRating) bump(C, 'terraformRatingExact');
    for (const k of ['oceans', 'oxygen', 'temperature', 'venus']) { bump(C, 'trackStepsPerPlayer'); if (q.steps[k] === (p.globalParameterSteps?.[k] ?? 0)) bump(C, 'trackStepsPerPlayerExact'); }
    for (const [u, key] of [['megacredits', 'megacreditProduction'], ['steel', 'steelProduction'], ['titanium', 'titaniumProduction'], ['plants', 'plantProduction'], ['energy', 'energyProduction'], ['heat', 'heatProduction']]) {
      bump(C, 'productions');
      const off = Math.abs(q.prod[u] - p[key]);
      if (off === 0) bump(C, 'productionsExact'); else if (off <= 2) bump(C, 'productionsWithin2');
    }
    for (const c of p.tableau) { bump(C, 'cardResources'); if ((q.res[c.name] || 0) === c.resources) bump(C, 'cardResourcesExact'); }
  }
  meta.cardFlow.push(...cardFlow(rec, parsed));
}
fs.writeFileSync(path.join(out, 'ledger.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
fs.writeFileSync(path.join(out, 'ledger.meta.json'), JSON.stringify(meta, null, 1) + '\n');
console.log(`${rows.length} rows from ${files.length} games -> ${path.join(out, 'ledger.jsonl')}`);
console.log('checks:', JSON.stringify(meta.checks));
