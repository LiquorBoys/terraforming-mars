#!/usr/bin/env node
// Writes public/stats/card-values.json: the valuation model's worth for every project card in the expansions
// the league plays, for a player with nothing special in play, at three points in a game. The stats page shows
// it beside what the league's own games say about each card.
//
//   node tools/export-card-values.cjs
//
// Run it again after anything that changes the numbers: an upstream merge that touches cards (after regenerating
// references/card-effects.json), a change to the weights in scripts/value.js, or to references/card-overrides.json.
const fs = require('fs');
const path = require('path');
const SKILL = path.join(__dirname, '..', 'claude-skill', 'terraforming-mars');
const V = require(path.join(SKILL, 'scripts', 'value.js'));
const db = require(path.join(SKILL, 'references', 'card-effects.json'));

const stages = {
  early: {label: 'generation 2', ctx: V.neutralContext({generation: 2})},
  middle: {label: 'generation 5', ctx: V.neutralContext({generation: 5})},
  late: {label: 'two generations from the end', ctx: V.neutralContext({gensLeft: 2})},
};
const round = (n) => Math.round(n * 10) / 10;
const cards = Object.values(db)
  .filter((c) => V.FRIENDS_MODULES.includes(c.module) && ['automated', 'active', 'event'].includes(c.type))
  .map((c) => {
    const out = {name: c.name, cost: c.cost, type: c.type, tags: c.tags, module: c.module};
    let confidence = 'high', note = '';
    for (const [key, s] of Object.entries(stages)) {
      const v = V.valueCard(c.name, s.ctx);
      out[key] = {value: round(v.value), net: round(v.net)};
      if (v.confidence === 'low' || (v.confidence === 'med' && confidence === 'high')) confidence = v.confidence;
      if (key === 'early') note = v.parts.filter((p) => Math.abs(p.value) >= 1).map((p) => `${p.what} ${Math.round(p.value)}`).join(', ') + (v.note ? `; ${v.note}` : '');
    }
    return {...out, confidence, note: note.slice(0, 200)};
  })
  .sort((a, b) => a.name.localeCompare(b.name));

const file = path.join(__dirname, '..', 'public', 'stats', 'card-values.json');
const contexts = Object.fromEntries(Object.entries(stages).map(([k, s]) => [k, s.label]));
fs.writeFileSync(file, JSON.stringify({generated: new Date().toISOString(), contexts, cards}) + '\n');
console.log(`${cards.length} cards written to ${path.relative(process.cwd(), file)} (${Math.round(fs.statSync(file).size / 1024)} KB)`);
