#!/usr/bin/env node
// Acceptance listing for value.js: every project card in the friends' expansions ranked by net value in a
// neutral context, early (generation 2) and late (2 production phases left).
//   node rank-cards.js [n=40] [--all]      --all prints the whole ranking instead of top and bottom n
const path = require('path');
const SKILL = path.join(require('os').homedir(), 'src/terraforming-mars/slack-bot/claude-skill/terraforming-mars');
const V = require(path.join(SKILL, 'scripts/value.js'));
const db = require(path.join(SKILL, 'references/card-effects.json'));
const n = Number(process.argv[2]) || 40, all = process.argv.includes('--all');
const cards = Object.values(db).filter((c) => V.FRIENDS_MODULES.includes(c.module) && ['automated', 'active', 'event'].includes(c.type));

function rank(title, ctx) {
  const rows = cards.map((c) => ({c, v: V.valueCard(c.name, ctx)})).sort((a, b) => b.v.net - a.v.net);
  const line = (r, i) => `${String(i + 1).padStart(3)} ${r.c.name.padEnd(34)} net ${String(Math.round(r.v.net)).padStart(4)}  ` +
    `${V.valueLine(r.c.name, ctx)}${r.v.note && !r.v.note.startsWith('unplayable') ? '  [' + r.v.note.slice(0, 70) + ']' : ''}`;
  console.log(`\n===== ${title}: gen ${ctx.generation}, ${ctx.gensLeft} production phases left, ${ctx.players} players =====`);
  if (all) { rows.forEach((r, i) => console.log(line(r, i))); return; }
  console.log(`--- top ${n}`);
  rows.slice(0, n).forEach((r, i) => console.log(line(r, i)));
  console.log(`--- bottom ${n}`);
  rows.slice(-n).forEach((r, i) => console.log(line(r, rows.length - n + i)));
  const conf = {high: 0, med: 0, low: 0};
  rows.forEach((r) => conf[r.v.confidence]++);
  console.log(`confidence: ${JSON.stringify(conf)} of ${rows.length}`);
}
rank('EARLY', V.neutralContext({generation: 2}));
rank('LATE', V.neutralContext({gensLeft: 2}));
