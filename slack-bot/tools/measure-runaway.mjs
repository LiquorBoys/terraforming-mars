#!/usr/bin/env node
// How often a VP lead has been overturned in the league's games, by its size and by the generations left.
// This is the measurement behind table.js's "out of our race" rule (WEIGHTS.runawayChance and
// WEIGHTS.settledGensLeft): rerun it as games accumulate and move the weights by what it shows.
//
//   node tools/measure-runaway.mjs [directory with games.json | URL of games.json]
//
// For every pair of players in every recorded game and every point g generations before the end (the VP totals
// at the end of generation G - g), the pair's gap then, and whether the one behind finished ahead.
import fs from 'node:fs';
import path from 'node:path';

const src = process.argv[2] ?? 'https://raw.githubusercontent.com/LiquorBoys/tm-league/main/games.json';
const games = /^https?:/.test(src) ? await (await fetch(src)).json() : JSON.parse(fs.readFileSync(path.join(src, 'games.json'), 'utf8'));

export function overturns(games, maxLeft = 4) {
  const rows = [];
  for (const g of games) {
    const G = g.generations;
    for (let left = 1; left <= maxLeft; left++) {
      const at = G - left - 1; // index of the VP total at the end of generation G - left
      if (at < 0) continue;
      for (const a of g.players) for (const b of g.players) {
        const va = a.vpByGeneration?.[at], vb = b.vpByGeneration?.[at];
        if (a === b || va === undefined || vb === undefined || va <= vb) continue;
        rows.push({left, gap: va - vb, overturned: b.rank < a.rank});
      }
    }
  }
  return rows;
}

const rows = overturns(games);
const buckets = [[1, 5], [6, 10], [11, 15], [16, 20], [21, 30], [31, 999]];
console.log(`${games.length} games, ${rows.length} leads (a pair of players at one point in one game)`);
console.log('generations left | gap in VP | leads | overturned');
for (let left = 1; left <= 4; left++) {
  for (const [lo, hi] of buckets) {
    const r = rows.filter((x) => x.left === left && x.gap >= lo && x.gap <= hi);
    if (r.length === 0) continue;
    const o = r.filter((x) => x.overturned).length;
    console.log(`${String(left).padStart(16)} | ${`${lo}-${hi === 999 ? '' : hi}`.padEnd(9)} | ${String(r.length).padStart(5)} | ${String(o).padStart(3)} (${Math.round((100 * o) / r.length)}%)`);
  }
}
