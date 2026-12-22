#!/usr/bin/env node
// Checks a hand-ratings file (card-overrides.json shape) before it is merged.
//   node check-overrides.js <rated.json> [batch.json]
// Reports: entries with missing or non-numeric fields, `effect` records using keys outside the effects schema,
// cards in the batch with no entry, and, for entries with an `effect`, the formula's value at 8/5/2 phases left in
// the neutral context next to the hand numbers (a large gap means the effect or the hand number is wrong).
const fs = require('fs');
const path = require('path');
const SKILL = path.join(require('os').homedir(), 'src/terraforming-mars/slack-bot/claude-skill/terraforming-mars');
const V = require(path.join(SKILL, 'scripts/value.js'));
const db = require(path.join(SKILL, 'references/card-effects.json'));

const EFFECT_KEYS = new Set(['production', 'stock', 'standardResource', 'tr', 'global', 'oceans', 'oceanOn', 'cities', 'cityOn',
  'citySpace', 'greeneries', 'greeneryOn', 'tile', 'drawCards', 'addResources', 'removeResources', 'decreaseAnyProduction',
  'removeAnyPlants', 'spend', 'lose', 'or', 'orAutoSelect', 'steelValue', 'titaniumValue', 'greeneryDiscount', 'colonies', 'title']);
const UNITS = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
const PATCH_KEYS = new Set(['onPlay', 'action', 'victoryPoints', 'cardDiscount', 'firstAction']);

function checkEffect(e, where, problems) {
  if (e === null) return;
  if (typeof e !== 'object' || Array.isArray(e)) { problems.push(`${where}: not an object`); return; }
  for (const [k, v] of Object.entries(e)) {
    if (!EFFECT_KEYS.has(k)) problems.push(`${where}: unknown key "${k}"`);
    if (k === 'production' || k === 'stock') for (const r of Object.keys(v)) if (!UNITS.includes(r)) problems.push(`${where}.${k}: unknown resource "${r}"`);
    if (k === 'or') {
      if (!Array.isArray(v)) problems.push(`${where}.or: must be an array of effects`);
      else v.forEach((o, i) => checkEffect(o, `${where}.or[${i}]`, problems));
    }
    if (k === 'addResources') {
      if (!Array.isArray(v)) problems.push(`${where}.addResources: must be an array`);
      else for (const a of v) if (!['self', 'any'].includes(a.to) || a.count === undefined) problems.push(`${where}.addResources: each needs count and to: self|any`);
    }
    if (k === 'drawCards' && (typeof v !== 'object' || v.count === undefined)) problems.push(`${where}.drawCards: needs {count}`);
    if (k === 'global') for (const t of Object.keys(v)) if (!['temperature', 'oxygen', 'venus'].includes(t)) problems.push(`${where}.global: unknown track "${t}"`);
  }
}

const rated = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const batch = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3], 'utf8')) : undefined;
const problems = [];
for (const [name, o] of Object.entries(rated)) {
  const card = db[name];
  if (!card) { problems.push(`${name}: not a card name in card-effects.json`); continue; }
  for (const k of ['v8', 'v5', 'v2']) if (typeof o[k] !== 'number' || !Number.isFinite(o[k])) problems.push(`${name}: ${k} must be a number`);
  if (typeof o.reason !== 'string' || o.reason.length < 10) problems.push(`${name}: reason missing`);
  if (o.reason && o.reason.includes('\n')) problems.push(`${name}: reason must be one line`);
  const act = ['act8', 'act5', 'act2'].filter((k) => o[k] !== undefined);
  if (act.length && act.length < 3) problems.push(`${name}: give all of act8, act5, act2 or none`);
  for (const k of act) if (typeof o[k] !== 'number') problems.push(`${name}: ${k} must be a number`);
  const extra = ['extra8', 'extra5', 'extra2'].filter((k) => o[k] !== undefined);
  if (extra.length && (extra.length < 3 || !o.effect)) problems.push(`${name}: extra8/5/2 come as a set and only with effect`);
  if (card.hasAction && !card.action && !act.length && !(o.effect && o.effect.action)) problems.push(`${name}: has a hand-written action: give act8/act5/act2 or effect.action`);
  if (o.effect) {
    for (const k of Object.keys(o.effect)) if (!PATCH_KEYS.has(k)) problems.push(`${name}: effect has unknown key "${k}"`);
    for (const k of ['onPlay', 'action', 'firstAction']) if (o.effect[k] !== undefined) checkEffect(o.effect[k], `${name}.effect.${k}`, problems);
  }
}
if (batch) for (const c of batch) if (!rated[c.name]) problems.push(`${c.name}: in the batch but not rated`);

V.setOverrides(rated);
const rows = [];
for (const [name, o] of Object.entries(rated)) {
  if (!o.effect || !db[name]) continue;
  const f = [8, 5, 2].map((g) => {
    const ctx = V.neutralContext({gensLeft: g});
    const card = db[name];
    // requirements are assumed met in the hand numbers: compare gross value without tags and without delay
    const v = V.valueCard(name, {...ctx, hand: [name]}, {ignoreRequirements: true});
    const tags = v.parts.filter((p) => p.what === 'tags' || p.what === 'metal').reduce((s, p) => s + p.value, 0);
    return Math.round((v.value - tags) * 10) / 10;
  });
  const hand = [o.v8, o.v5, o.v2];
  const gap = Math.max(...f.map((x, i) => Math.abs(x - hand[i])));
  const big = f.some((x, i) => Math.abs(x - hand[i]) > Math.max(5, 0.3 * Math.abs(hand[i])));
  rows.push({name, f, hand, gap, big});
}
console.log(`${Object.keys(rated).length} entries, ${rows.length} with an effect`);
console.log('formula on your effect (+extra) vs your hand numbers, at 8 / 5 / 2 phases left:');
for (const r of rows.sort((a, b) => b.gap - a.gap)) {
  console.log(`  ${r.big ? 'GAP ' : '    '}${r.name.padEnd(34)} formula ${r.f.join(' / ').padEnd(22)} hand ${r.hand.join(' / ')}`);
}
if (problems.length) { console.log(`\n${problems.length} PROBLEMS:\n  ${problems.join('\n  ')}`); process.exit(1); }
console.log('\nno structural problems');
