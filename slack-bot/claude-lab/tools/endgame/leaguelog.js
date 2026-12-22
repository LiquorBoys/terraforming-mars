'use strict';
// Renders a league record's game log as text lines per generation.
// Usage: node leaguelog.js <league.json> [generation|last] [color]
const fs = require('fs');
function lines(file) {
  const d = JSON.parse(fs.readFileSync(file, 'utf8'));
  return d.log.map((gen) => gen.map((l) => l.message.replace(/\$\{(\d+)\}/g, (_, i) => (l.data[i] ? l.data[i].value : ''))));
}
module.exports = {lines};
if (require.main === module) {
  const all = lines(process.argv[2]);
  const g = process.argv[3] === 'last' || !process.argv[3] ? all.length : Number(process.argv[3]);
  const color = process.argv[4];
  for (const l of all[g - 1]) if (!color || l.includes(color)) console.log(l);
}
