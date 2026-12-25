#!/usr/bin/env node
// Reads the rows turn-match.mjs wrote and prints the paired result: turn minus advised per deal, with one standard
// error over deals, in total and by where the points came from, and the turn policy's own counters.
//   node turn-report.mjs results-a.jsonl [results-b.jsonl ...]
import {readFileSync} from 'node:fs';

const rows = process.argv.slice(2).flatMap((f) => readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))).filter((r) => r.ok);
const mean = (x) => x.reduce((a, b) => a + b, 0) / (x.length || 1);
const se = (x) => { const m = mean(x); return x.length > 1 ? Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1) / x.length) : NaN; };
const f = (x, d = 2) => `${x >= 0 ? '+' : ''}${x.toFixed(d)}`;
const of = (r, policy, pick) => mean(r.games.flatMap((g) => g.players.filter((p) => p.policy === policy).map(pick)));
const paired = (pick) => rows.map((r) => of(r, 'turn', pick) - of(r, 'advised', pick));
const line = (label, d) => `${label.padEnd(26)} ${f(mean(d))} ± ${se(d).toFixed(2)}`;
console.log(`${rows.length} deals, two games each (turn/advised/turn/advised and swapped). Turn minus advised, per seat, ± one standard error over deals:`);
console.log(line('VP', paired((p) => p.vp)));
for (const [label, key] of [['  from TR', 'tr'], ['  from cards', 'cards'], ['  from greeneries', 'greenery'], ['  from cities', 'city'], ['  from milestones', 'milestones'], ['  from awards', 'awards']]) {
  console.log(line(label, paired((p) => p.breakdown?.[key] ?? 0)));
}
console.log(line('place (lower is better)', paired((p) => p.rank)));
console.log(line('cards played', paired((p) => p.cardsPlayed ?? 0)));
console.log(line('M€ left at the end', paired((p) => p.mc ?? 0)));
const wins = rows.map((r) => (r.diff > 0 ? 1 : r.diff < 0 ? 0 : 0.5));
console.log(`deals the turn seats won on points: ${(mean(wins) * 100).toFixed(0)}% ± ${(se(wins) * 100).toFixed(0)}`);
console.log(`generations per game: ${mean(rows.flatMap((r) => r.gens)).toFixed(2)}; mean VP turn ${mean(rows.map((r) => r.turn)).toFixed(1)}, advised ${mean(rows.map((r) => r.advised)).toFixed(1)}`);
const short = rows.filter((r) => mean(r.gens) <= 9), long = rows.filter((r) => mean(r.gens) > 9);
for (const [label, part] of [['games of 9 generations or fewer', short], ['longer games', long]]) if (part.length > 1) console.log(`  ${label}: ${part.length} deals, ${f(mean(part.map((r) => r.diff)))} ± ${se(part.map((r) => r.diff)).toFixed(2)}`);
const counts = {};
for (const r of rows) for (const g of r.games) for (const p of g.players) if (p.policy === 'turn') for (const [k, v] of Object.entries(p.counts ?? {})) if (k.startsWith('turn')) counts[k] = (counts[k] ?? 0) + v;
if (counts['turn: calls']) {
  console.log(`turn.js: ${counts['turn: calls']} calls, ${(counts['turn: ms'] / counts['turn: calls']).toFixed(2)} ms each; ` +
    Object.entries(counts).filter(([k]) => !/ms|calls|gain|generations/.test(k)).map(([k, v]) => `${k.replace('turn: ', '')} ${v}`).join(', '));
  if (counts['turn: generations']) console.log(`by the model's own prices the plan is worth ${(counts['turn: gain x10'] / 10 / counts['turn: generations']).toFixed(2)} M€ a generation more than highest-net-first (${counts['turn: generations']} seat-generations)`);
}
