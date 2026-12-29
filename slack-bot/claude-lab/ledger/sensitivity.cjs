// Net value of engine pieces and TR cards for a typical player (4 players, last gen 9, energy 3, M€ prod 3, 3 science)
// at gen 3 and 6, under the value.js in the skill dir given: node ledger/sensitivity.cjs <skill dir>. FLOW.md section 3.
const dir = process.argv[2];
const V = require(dir + '/scripts/value.js');
const cards = ['Fish','Birds','Penguins','Ants','Decomposers','Venusian Animals','Venusian Insects','Physics Complex','Pets','Earth Catapult','Sky Docks','AI Central','Research','Mars University','Olympus Conference','Business Network','Comet','Giant Ice Asteroid','Towing A Comet','Asteroid','Acquired Company','Strip Mine'];
const out = {};
for (const g of [3, 6]) {
  const ctx = V.makeContext({generation: g, gensLeft: 9 - g, lastGen: 9, players: 4, production: {energy: 3, megacredits: 3}, tags: {science: 3}});
  for (const c of cards) { const v = V.valueCard(c, ctx, {ignoreRequirements: true}); out[`${c}|g${g}`] = +v.net.toFixed(1); }
}
console.log(JSON.stringify(out));
