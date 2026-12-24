// Live check of endgame.js: plays one bot game on the local server and, at every action menu of seat 0, runs the
// solver on the real view and checks its forecast for the move the bot then makes against what the server did.
//   node live.mjs [--players 3] [--board Tharsis] [--from-gen 1] [--out dir]
// Compared per move: TR gained (always), VP gained outside awards and milestones when the option is `sure`
// and places no tile (the bot picks its own spaces), and the space named for a plant conversion against the
// server's legal spaces. Start the server with ~/tm-claude-spike/lab/tools/server.sh
// (never any other way). One game writes about 40 MB of saves to the capped volume; this script deletes its own
// game's saves when it finishes and refuses to start with less than 1 GB free there.
import {mkdirSync, readdirSync, statfsSync, unlinkSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {gameConfig, playGame} from '../../bot/arena.mjs';
import {SimplePolicy} from '../../bot/policy-simple.mjs';
import {Seat, isMainMenu, loadCardDb, title} from '../../bot/protocol.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const E = createRequire(import.meta.url)(join(HERE, '..', '..', '..', 'claude-skill', 'terraforming-mars', 'scripts', 'endgame.js'));
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const base = 'http://127.0.0.1:8090', players = Number(arg('players', 3)), fromGen = Number(arg('from-gen', 1));
const out = arg('out', join(homedir(), 'tm-claude-spike', 'lab', 'out', 'endgame', 'live'));
mkdirSync(out, {recursive: true});
const dbDir = arg('db-dir', join(homedir(), 'tm-claude-spike', 'lab', 'server', 'db', 'files'));
const free = statfsSync(dbDir);
if (free.bavail * free.bsize < 1e9) { console.error(`stopping: under 1 GB free on the server's capped volume (${dbDir}); run tools/server.sh wipe between batches`); process.exit(1); }
/** Deletes every save of `gameId`; the server keeps a live game in memory, and this one is over. */
function purge(gameId) {
  let n = 0;
  for (const dir of [dbDir, join(dbDir, 'history')]) for (const f of readdirSync(dir)) if (f.startsWith(gameId)) { unlinkSync(join(dir, f)); n++; }
  return n;
}

const db = loadCardDb(), effects = E.loadEffects();
const SP = {'Asteroid:SP': 'sp:asteroid', 'Aquifer': 'sp:aquifer', 'Greenery': 'sp:greenery', 'City': 'sp:city', 'Air Scrapping': 'sp:air'};
const idOf = (m) => (m.kind === 'play' ? `card:${m.name}` : m.kind === 'standardProject' ? SP[m.name] : m.kind === 'heat' ? 'conv:heat' :
  m.kind === 'greenery' ? 'conv:plants' : m.kind === 'action' ? `act:${m.name}` : m.kind === 'milestone' ? `ms:${m.name}` : undefined);
const own = (v) => { const b = v.thisPlayer.victoryPointsBreakdown; return {tr: v.thisPlayer.terraformRating, vp: b.total - b.awards - b.milestones - b.terraformRating}; };

const stats = {menus: 0, solved: 0, maxMs: 0, maxNodes: 0, inexact: 0, errors: [], checked: 0, trWrong: [], vpWrong: [], unmodelled: 0, greenerySpaces: 0, illegalSpaces: []};
let pending, n = 0;

/** SimplePolicy for seat 0, with the solver run and checked around each of its menu moves. */
class Checked extends SimplePolicy {
  respond(view, tries = []) {
    if (!isMainMenu(view.waitingFor)) return super.respond(view, tries);
    if (pending && !tries.length) {
      const now = own(view), d = {tr: now.tr - pending.pre.tr, vp: now.vp - pending.pre.vp};
      stats.checked++;
      if (d.tr !== pending.pred.tr) stats.trWrong.push({...pending.info, predicted: pending.pred.tr, actual: d.tr});
      else if (pending.pred.sure && !pending.tile && !pending.info.move.startsWith('milestone:') && d.vp !== pending.pred.vp) stats.vpWrong.push({...pending.info, predicted: pending.pred.vp, actual: d.vp});
    }
    pending = undefined;
    const gen = view.game.generation;
    let opts = [];
    if (gen >= fromGen) {
      stats.menus++;
      try {
        const t0 = Date.now(), r = E.solve(view, db, effects);
        opts = E.options(view, db, effects);
        E.endgameText(view, db, effects, {solved: r});
        // The space the plan names for a plant conversion must be one the server offers for it.
        const convert = view.waitingFor.options.find((o) => o.type === 'space' && /^Convert \d+ plants/.test(title(o)));
        const where = (r.plan.find((s) => s.id === 'conv:plants')?.notes.join(' ').match(/greenery at (\d+)/) ?? [])[1];
        if (convert && where) { stats.greenerySpaces++; if (!convert.spaces.includes(where)) stats.illegalSpaces.push({gen, where, legal: convert.spaces.length}); }
        E.priceOfVp(view);
        stats.solved++;
        stats.maxMs = Math.max(stats.maxMs, Date.now() - t0);
        stats.maxNodes = Math.max(stats.maxNodes, r.nodes);
        if (!r.exact) stats.inexact++;
        writeFileSync(join(out, `view-${String(n++ % 40).padStart(2, '0')}.json`), JSON.stringify(view));
      } catch (e) {
        stats.errors.push({gen, error: String(e.stack ?? e).split('\n').slice(0, 4).join(' | ')});
        writeFileSync(join(out, `error-${stats.errors.length}.json`), JSON.stringify(view));
      }
    }
    const response = super.respond(view, tries), m = this.lastMove;
    if (m && gen >= fromGen) {
      const id = idOf(m), o = opts.filter((x) => x.id === id || x.id.startsWith(`${id}#`));
      if (id && o.length === 1) pending = {pre: own(view), pred: o[0], tile: /greenery|city|Greenery|City/.test(o[0].what) || o[0].sideEffects.some((s) => /tile/.test(s)), info: {gen, move: m.key}};
      else if (id && !o.length) stats.unmodelled++;
    }
    return response;
  }
}

const names = Array.from({length: players}, (_, i) => `B${i}`);
const r = await fetch(`${base}/api/creategame`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(gameConfig(names, {board: arg('board', 'Tharsis')}))});
if (!r.ok) throw new Error(`creategame ${r.status}: ${(await r.text()).slice(0, 200)}`);
const game = await r.json();
let seed = 7;
const rng = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const seats = game.players.map((p, i) => new Seat(base, p.id, {color: p.color, label: names[i], moves: 0, rejected: 0,
  policy: new (i === 0 ? Checked : SimplePolicy)({db, rng})}));
const rec = await playGame({base, game, seats});
stats.savesDeleted = purge(game.id);
console.log(JSON.stringify({game: game.id, generations: rec.generations ?? rec.generation, stalled: rec.stalled, players: (rec.players || []).map((p) => `${p.policy} ${p.vp}`), ...stats}, null, 1));
