#!/usr/bin/env node
// One recorded game, generation by generation: could the seat trade, what did the solver say, what did it do,
// and what did the humans trade.
//
//   node slack-bot/tools/trade-games.mjs <game dir> <seat color> [--weights '{"json":1}'] [--json out.json]
//
// The game dir holds league-<slug>.json (public log), snapshots/gen-XX-first.json.gz (spectator view at each
// generation's start) and logs/run-001.jsonl (the seat's transcript). The solver (turn.js of this checkout) is
// re-run on each generation's first snapshot from the seat's seat, with the hand empty (a spectator view has no
// hand) and an action menu built from the snapshot: every colony nobody has visited, every fee the seat can pay.
// So "offered" here is "offered with nothing in hand competing for the money"; what TURNPLAN printed in the game,
// with the hand, is read from the transcript beside it.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {gameTrades, tradeYield} from './trade-gap.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, '../claude-skill/terraforming-mars');
const T = require(path.join(SKILL, 'scripts/turn.js'));
const V = require(path.join(SKILL, 'scripts/value.js'));
const E = require(path.join(SKILL, 'scripts/endgame.js'));

/** The seat's transcript as commands and results, each tagged with the generation it falls in. */
export function transcript(file) {
  const ev = [];
  for (const l of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!l.trim()) continue;
    let o; try { o = JSON.parse(l); } catch { continue; }
    const cs = o.message?.content;
    if (!Array.isArray(cs)) continue;
    for (const c of cs) {
      if (c.type === 'tool_use') ev.push({k: 'cmd', t: c.input?.command || ''});
      if (c.type === 'tool_result') ev.push({k: 'res', t: Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('') : String(c.content)});
    }
  }
  let gen = 1;
  for (const e of ev) {
    if (e.k === 'res') for (const re of [/generation (\d+) routine due/, /GEN (\d+) phase/, /TURNPLAN gen (\d+)/]) { const m = e.t.match(re); if (m && +m[1] > gen) gen = +m[1]; }
    e.gen = gen;
  }
  return ev;
}

/** Per generation: TURNPLAN's trade lines, trade commands, pass refusals and forced passes. */
export function seatGens(ev) {
  const G = {};
  const g = (n) => (G[n] = G[n] || {plans: 0, planTrade: [], heldTrade: [], tradeCmds: [], refusals: [], refusalTrade: 0, forced: 0, passes: 0});
  for (const e of ev) {
    const x = g(e.gen);
    if (e.k === 'res') {
      const plans = e.t.split(/(?=TURNPLAN gen \d+ \()/).filter((s) => /^TURNPLAN gen/.test(s));
      for (const p of plans) {
        x.plans++;
        for (const m of p.matchAll(/^(\d+)\. trade with (\w+) \(([^)]*)\)[^:]*: ([+-]\d+)/gm)) x.planTrade.push({rank: +m[1], colony: m[2], fee: m[3], net: +m[4]});
        for (const m of p.matchAll(/trade with (\w+) \(([^)]*)\): ([^|\n]*)/g)) if (/^HELD/m.test(p) && p.indexOf(m[0]) > p.indexOf('HELD:')) x.heldTrade.push({colony: m[1], fee: m[2], why: m[3].trim()});
      }
      for (const m of e.t.matchAll(/NOT PASSED: still on offer this generation: ([^\n]*)/g)) { x.refusals.push(m[1].slice(0, 200)); if (/a trade/.test(m[1])) x.refusalTrade++; }
    } else {
      for (const m of e.t.matchAll(/ trade (\w+)(?: "?([^"|;\s]+)"?)?/g)) if (!/^(with|a|the)$/.test(m[1])) x.tradeCmds.push(`${m[1]} ${m[2] || ''}`.trim());
      if (/\$S \$P pass\b|tm\.sh \S+ pass\b/.test(e.t)) { x.passes++; if (/pass --force/.test(e.t)) x.forced++; }
    }
  }
  return G;
}

const snap = (dir, g) => {
  const f = path.join(dir, 'snapshots', `gen-${String(g).padStart(2, '0')}-first.json.gz`);
  return fs.existsSync(f) ? JSON.parse(zlib.gunzipSync(fs.readFileSync(f))).spec : null;
};

/** The seat's view at a generation's start with an action menu offering every trade it can pay for. */
export function seatView(spec, color, effects) {
  const me = spec.players.find((p) => p.color === color);
  const disc = (me.tableau || []).reduce((s, c) => s + ((effects[c.name]?.onPlay?.colonies?.tradeDiscount) || 0), 0);
  const fees = [];
  if (me.megacredits >= 9 - disc) fees.push({type: 'option', title: `Pay ${9 - disc} M€`});
  if (me.energy >= 3 - disc) fees.push({type: 'option', title: `Pay ${3 - disc} energy`});
  if (me.titanium >= 3 - disc) fees.push({type: 'option', title: `Pay ${3 - disc} titanium`});
  const open = (spec.game.colonies || []).filter((c) => c.isActive !== false && !(c.visitors || []).length);
  const options = [];
  if (fees.length && open.length && (me.fleetSize || 1) > (me.tradesThisGeneration || 0)) {
    options.push({type: 'and', title: 'Trade with a colony tile', options: [{type: 'or', title: 'Pay trade fee', options: fees}, {type: 'colony', title: 'Select colony tile for trade', coloniesModel: open}]});
  }
  options.push({type: 'projectCard', title: 'Standard projects', cards: []}, {type: 'option', title: 'Pass for this generation'});
  return {...spec, thisPlayer: me, cardsInHand: [], waitingFor: {type: 'or', title: 'Take your first action', options}};
}

export function analyse(dir, color, opts = {}) {
  const slug = path.basename(dir);
  const rec = JSON.parse(fs.readFileSync(path.join(dir, `league-${slug}.json`), 'utf8'));
  const first = snap(dir, 1);
  const {trades, starts} = gameTrades(rec, first && first.game.colonies);
  const effects = E.loadEffects();
  const ev = transcript(path.join(dir, 'logs', 'run-001.jsonl'));
  const SG = seatGens(ev);
  const rows = [];
  let checked = 0, mismatched = [];
  for (let g = 1; g <= rec.log.length; g++) {
    const spec = snap(dir, g);
    const row = {gen: g, seat: SG[g] || {}, trades: trades.filter((x) => x.gen === g)};
    if (spec) {
      for (const c of spec.game.colonies) { checked++; if (starts[g] && starts[g][c.name] !== c.trackPosition) mismatched.push(`g${g} ${c.name} log ${starts[g][c.name]} snap ${c.trackPosition}`); }
      const me = spec.players.find((p) => p.color === color);
      const view = seatView(spec, color, effects);
      const ctx = V.contextFromView(view), U = V.unitValues(ctx, ctx.gensLeft);
      row.me = {mc: me.megacredits, energy: me.energy, ePr: me.energyProduction, ti: me.titanium, fleets: me.fleetSize, colonies: me.coloniesCount, gensLeft: Math.round(ctx.gensLeft * 10) / 10};
      row.tracks = spec.game.colonies.map((c) => `${c.name.slice(0, 3)}${c.trackPosition}${(c.colonies || []).map((o) => o[0]).join('')}`).join(' ');
      const menu = E.menu(view);
      row.best = T.bestTrade(view, ctx, U, menu, effects, opts.model || V);
      try {
        const plan = T.turn(view, undefined, effects, {weights: opts.weights});
        const i = plan.plays.findIndex((x) => x.kind === 'trade');
        row.offered = i >= 0 ? {rank: i + 1, of: plan.plays.length, what: plan.plays[i].what, net: plan.plays[i].net} : null;
        row.last = plan.last;
      } catch (e) { row.offered = {error: e.message}; }
      // The humans' trades of this generation, priced as if the seat had made them at its own prices.
      for (const x of row.trades) {
        const own = (spec.game.colonies.find((c) => c.name === x.colony)?.colonies || []).filter((o) => o === color).length;
        x.forSeat = Math.round((T.tradeWorth(x.colony, x.pos, own, ctx, U, effects) - 9) * 10) / 10;
        x.forSeatEnergy = Math.round((T.tradeWorth(x.colony, x.pos, own, ctx, U, effects) - 3 * U.energy) * 10) / 10;
      }
      row.U = {energy: U.energy, titanium: U.titanium, card: U.card, heat: U.heat, plants: U.plants, steel: U.steel};
    }
    rows.push(row);
  }
  return {rows, checked, mismatched, slug};
}

function show({rows, checked, mismatched, slug}, color) {
  console.log(`== ${slug} (seat ${color}); track reconstruction: ${checked - mismatched.length}/${checked} colony positions match the snapshots${mismatched.length ? ` (${mismatched.slice(0, 6).join('; ')})` : ''}`);
  console.log('gen | seat MC/En(prod)/Ti fleets colonies | tracks (pos, owners) | bestTrade at gen start: colony fee value net | solver offers (empty hand) | TURNPLAN in game: listed / held | seat traded | passes forced / refused (trade) | trades made');
  for (const r of rows) {
    const s = r.seat, me = r.me || {};
    const b = r.best ? `${r.best.colony} ${r.best.feeN}${r.best.fee[0]} ${Math.round(r.best.value)} ${Math.round(r.best.net)}` : 'none';
    const off = r.last ? 'last gen (endgame)' : r.offered ? (r.offered.error ? `ERR ${r.offered.error}` : `#${r.offered.rank}/${r.offered.of} ${r.offered.net}`) : 'no';
    const tp = `${(s.planTrade || []).map((x) => `#${x.rank} ${x.colony} ${x.net}`).join(',') || '-'} / ${(s.heldTrade || []).map((x) => `${x.colony}: ${x.why.slice(0, 40)}`).join(',') || '-'}`;
    const mine = r.trades.filter((x) => x.player === color).map((x) => `${x.colony}@${x.pos} ${x.feeN}${x.fee[0]}`).join(',') || '-';
    const theirs = r.trades.filter((x) => x.player !== color).map((x) => `${x.player} ${x.colony}@${x.pos} ${x.feeN}${x.fee[0]} y${Math.round(x.meq)} seat${x.forSeat}/${x.forSeatEnergy}e`).join('; ') || '-';
    console.log(`${r.gen} | ${me.mc}/${me.energy}(${me.ePr})/${me.ti} f${me.fleets} c${me.colonies} | ${r.tracks || ''} | ${b} | ${off} | ${tp} | ${mine} | ${s.forced || 0}/${(s.refusals || []).length} (${s.refusalTrade || 0}) | ${theirs}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const a = process.argv.slice(2);
  const wi = a.indexOf('--weights'), weights = wi >= 0 ? JSON.parse(a.splice(wi, 2)[1]) : undefined;
  const ji = a.indexOf('--json'), out = ji >= 0 ? a.splice(ji, 2)[1] : null;
  const res = analyse(a[0], a[1], {weights});
  show(res, a[1]);
  if (out) fs.writeFileSync(out, JSON.stringify(res, null, 1));
}
