'use strict';
// Runs the end-game solver on a saved view. Usage: node run.js <view.json> [cards-db.json] [--lookahead] [--options]
const path = require('path');
const E = require(path.join(__dirname, '..', '..', '..', 'claude-skill', 'terraforming-mars', 'scripts', 'endgame.js'));
const args = process.argv.slice(2), files = args.filter((a) => !a.startsWith('--'));
const view = require(path.resolve(files[0]));
// The client card data is not in the repo; a recorded game's cache holds a copy.
const dbFile = files[1] || path.join(require('os').homedir(), 'tm-claude-spike', 'lab', 'games', 'dense-plasma-source', 'cache', 'cards-terraforming-mars.herokuapp.com.json');
const db = new Map(require(path.resolve(dbFile)).cards.map((c) => [c.name, c]));
const effects = E.loadEffects();
if (args.includes('--options')) for (const o of E.options(view, db, effects)) console.log(`${o.id.padEnd(34)} vp ${o.vp} tr ${o.tr} cost ${JSON.stringify(o.cost)} sure ${o.sure} ${o.sideEffects.join('; ')} ${o.constraints.join('; ')}`);
const t0 = Date.now(), r = E.solve(view, db, effects);
console.log(E.endgameText(view, db, effects, {solved: r}));
console.log(`[${r.nodes} states, ${Date.now() - t0} ms, exact ${r.exact}] priceOfVp ${E.priceOfVp(view)}`, JSON.stringify(E.vpPrices(view)));
if (args.includes('--lookahead')) { const t1 = Date.now(); console.log(E.lookaheadText(view, db, effects)); console.log(`[lookahead ${Date.now() - t1} ms]`); }
