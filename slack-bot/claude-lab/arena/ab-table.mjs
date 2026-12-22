#!/usr/bin/env node
// Prints the paired table for an A/B results file.  Usage: node ab-table.mjs runs/<name>/results.jsonl
//
// One row per seed. A pair counts towards the summary only when both games reached the end; an
// unfinished game is shown with * and left out. "B - A" is Claude's VP with skill B minus with
// skill A on the same deal; its mean is given with one standard error over pairs.
import fs from 'node:fs';

const rows = fs.readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
const bySeed = new Map();
for (const r of rows) { if (!bySeed.has(r.seed)) bySeed.set(r.seed, {}); bySeed.get(r.seed)[r.arm] = r; } // a later line for the same seed and arm replaces an earlier one
const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
const se = (x) => (x.length < 2 ? NaN : Math.sqrt(x.reduce((a, b) => a + (b - mean(x)) ** 2, 0) / (x.length - 1) / x.length));
const f = (x, d = 1) => (Number.isFinite(x) ? x.toFixed(d) : '-');
const cell = (r) => (r ? `${r.claude_vp} (#${r.claude_rank})${r.phase === 'end' ? '' : '*'}` : '-');
const cost = (r) => (r && r.cost_usd !== null ? `${f(r.cost_usd, 2)}${r.cost_partial ? '+' : ''}` : '-');
const others = (r) => (r ? r.players.filter((p) => p.name !== r.claude_name).map((p) => p.vp).join('/') : '-');

const table = [['seed', 'A: VP (rank)', 'B: VP (rank)', 'B - A', 'others A', 'others B', 'gens A/B', 'min A/B', '$ A/B']];
const diffs = []; const vpA = []; const vpB = []; const rankA = []; const rankB = []; let spent = 0;
for (const [seed, {A, B}] of bySeed) {
  const both = A && B && A.phase === 'end' && B.phase === 'end';
  if (both) { diffs.push(B.claude_vp - A.claude_vp); vpA.push(A.claude_vp); vpB.push(B.claude_vp); rankA.push(A.claude_rank); rankB.push(B.claude_rank); }
  for (const r of [A, B]) if (r && r.cost_usd !== null) spent += r.cost_usd;
  table.push([String(seed), cell(A), cell(B), both ? (diffs.at(-1) > 0 ? '+' : '') + diffs.at(-1) : '-', others(A), others(B),
    `${A?.generations ?? '-'}/${B?.generations ?? '-'}`, `${A?.wall_minutes ?? '-'}/${B?.wall_minutes ?? '-'}`, `${cost(A)}/${cost(B)}`]);
}
const w = table[0].map((_, i) => Math.max(...table.map((r) => r[i].length)));
console.log(table.map((r) => r.map((c, i) => c.padEnd(w[i])).join('  ')).join('\n'));
const n = diffs.length;
console.log('');
if (!n) console.log('No pair has both games finished yet (* marks a game that did not reach the end).');
else {
  console.log(`${n} finished pair${n > 1 ? 's' : ''}: Claude's VP  A ${f(mean(vpA))}  B ${f(mean(vpB))}  B - A ${f(mean(diffs))}${n > 1 ? ' ± ' + f(se(diffs)) + ' (one standard error over pairs)' : ' (one pair: no error estimate)'}`);
  console.log(`B scored more on ${diffs.filter((d) => d > 0).length} of ${n} deals, less on ${diffs.filter((d) => d < 0).length}; mean rank A ${f(mean(rankA), 2)}, B ${f(mean(rankB), 2)} of ${rows[0].players.length}; wins A ${rankA.filter((r) => r === 1).length}, B ${rankB.filter((r) => r === 1).length}`);
}
console.log(`Reported cost so far: $${f(spent, 2)} over ${rows.length} games (+ marks a figure missing its last, cut-off turn).`);
const A = rows.find((r) => r.arm === 'A'); const B = rows.find((r) => r.arm === 'B');
console.log(`A = ${A?.skill_source ?? '?'}\nB = ${B?.skill_source ?? '?'}\nopponents: ${[...new Set(rows.map((r) => r.opponents))].join('; ')}; model: ${[...new Set(rows.map((r) => r.model))].join(', ')}`);
