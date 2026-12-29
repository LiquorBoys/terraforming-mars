#!/usr/bin/env node
// Colony trades in the league's games: who trades, how often, at what track position, paying what, for what.
//
//   node slack-bot/tools/trade-gap.mjs [league-copy dir] [--json out.json]
//
// Reads every games/*.json.gz under the league copy (summary, public log, final view; no model calls, seconds).
// The track position at each trade is reconstructed from the log with the server's rules (src/server/colonies/
// Colony.ts): every colony starts at 1, rises 1 at each generation's end (at most 6; inactive colonies, which
// the log cannot see, are counted as active), is raised by "increased X colony track N step(s)" lines, is lifted
// to the number of colonies on it when one is built, and drops to that number after a trade. The yield is the
// colony table at that position (turn.js COLONY, checked against src/server/colonies/*.ts) plus the colony bonus
// each of the trader's own colonies there pays him; bonuses to other owners are listed apart.
//
// M€-equivalents (a convention, stated so the numbers can be redone): M€ 1, steel 2, titanium 3, heat 1,
// energy 1, plants 1.5, a card 5.2 (value.js WEIGHTS.card), a card resource 0 without a host and 0.5 VP x 9 M€
// with one is not known from the log, so animals/floaters/microbes are given in units, not M€.
// Production (Europa) is counted at 5 M€ a step, 4 production phases being the mean left when trades happen.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const jsonAt = args.indexOf('--json');
const jsonOut = jsonAt >= 0 ? args.splice(jsonAt, 2)[1] : null;
const dir = args[0] || path.join(process.env.HOME, 'tm-claude-spike/lab/league-copy');
const T = require(path.join(HERE, '../claude-skill/terraforming-mars/scripts/turn.js'));
const COLONY = T.COLONY;
const EFFECTS = require(path.join(HERE, '../claude-skill/terraforming-mars/references/card-effects.json'));
const DEF = new Map((Array.isArray(EFFECTS) ? EFFECTS : Object.values(EFFECTS)).map((c) => [c.name, c]));
const PRICE = {megacredits: 1, steel: 2, titanium: 3, heat: 1, energy: 1, plants: 1.5, card: 5.2};
const FEE_PRICE = {megacredits: 1, energy: 1, titanium: 3, floater: 3};
const PROD_PRICE = 5;

const fmt = (e) => e.message.replace(/\$\{(\d+)\}/g, (_, k) => (e.data[+k] ? e.data[+k].value : '?'));
const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : '-');

/** What one trade at `pos` pays the trader, with `own` of his colonies there, in units and M€-eq. */
export function tradeYield(name, pos, own) {
  const t = COLONY[name];
  if (!t) return {units: {}, meq: NaN};
  const p = Math.min(6, pos), units = {};
  let meq = 0;
  if (t.res) { const n = t.trade[p] + own * t.bonus; units[t.res] = n; meq = n * PRICE[t.res]; }
  else if (t.card) { units[t.card] = t.trade[p] + own * (t.bonusRes || 0); if (t.bonusCard) { units.card = own * t.bonusCard; meq = own * t.bonusCard * PRICE.card; } }
  else if (t.prod) { units[`${t.prod[p]}Prod`] = 1; meq = PROD_PRICE + own * t.bonusMc; }
  return {units, meq};
}

/** Trades and colony builds of one game, with the reconstructed track position at each trade. */
export function gameTrades(rec, initial) {
  const cols = {};
  for (const c of rec.final.game.colonies || []) cols[c.name] = {pos: 1, owners: []};
  if (initial) for (const c of initial) if (cols[c.name]) cols[c.name].pos = c.trackPosition;
  const trades = [], builds = [], starts = {};
  let pendingIncrease = null;
  rec.log.forEach((lines, gi) => {
    const gen = gi + 1;
    starts[gen] = Object.fromEntries(Object.entries(cols).map(([k, c]) => [k, c.pos]));
    for (const e of lines) {
      const m = e.message, d = e.data || [];
      // Early Colonization (prelude 2) raises every active track 2 steps and the log does not say so (found by
      // the snapshots of Erratic Fusion Link, 2026-12-27; src/server/cards/prelude2/EarlyColonization.ts).
      if (m === '${0} played ${1}' && d[1]?.value === 'Early Colonization') for (const c of Object.values(cols)) c.pos = Math.min(6, c.pos + 2);
      if (/built a colony on/.test(m)) {
        const c = cols[d[1].value]; if (!c) continue;
        c.owners.push(d[0].value); c.pos = Math.max(c.pos, c.owners.length);
        builds.push({gen, player: d[0].value, colony: d[1].value});
      } else if (/increased .* colony track/.test(m) || /colony track \$\{\d\} step/.test(m)) {
        const name = d.find((x) => cols[x.value])?.value, n = Number(d[d.length - 1].value) || 1;
        // Logged right after the trade it serves (Trade Envoys, Trading Colony, L1 Trade Terminal): it raised the
        // position traded at; the track has already been reset in this reconstruction.
        if (name && pendingIncrease && pendingIncrease.colony === name) pendingIncrease.pos = Math.min(6, pendingIncrease.pos + n);
        else if (name) cols[name].pos = Math.min(6, cols[name].pos + n);
      } else if (/decreased .* colony track/.test(m)) {
        const c = cols[d[1].value]; if (c) c.pos = Math.max(c.owners.length, c.pos - 1);
      } else if (/to trade with/.test(m)) {
        // Fees: M€, energy, titanium, or 1 floater (Titan Floating Launch-Pad: "spent 1:cr:floater: to trade with").
        const floater = /:cr:floater:/.test(m), unit = floater ? 'floater' : (/:r:(\w+):/.exec(m) || [])[1];
        const name = (floater ? d[1] : d[2]).value, c = cols[name];
        if (!c) continue;
        const who = d[0].value, own = c.owners.filter((o) => o === who).length;
        const x = {gen, player: who, colony: name, fee: unit === 'mc' ? 'megacredits' : unit, feeN: floater ? 1 : Number(d[1].value), pos: c.pos, own,
          others: c.owners.filter((o) => o !== who).length};
        trades.push(x); pendingIncrease = x;
        // The track drops after the trade resolves; a track increase logged right after belongs to this trade.
        c.pos = c.owners.length;
      } else if (/^Generation \$\{0\}/.test(m) && gen > 1) {
        // handled at the generation boundary below
      } else if (!/gained|increased/.test(m)) pendingIncrease = null;
    }
    // Generation end: every colony rises one step.
    for (const c of Object.values(cols)) c.pos = Math.min(6, c.pos + 1);
  });
  for (const x of trades) { const y = tradeYield(x.colony, x.pos, x.own); x.units = y.units; x.meq = y.meq; x.netMeq = y.meq - x.feeN * FEE_PRICE[x.fee]; }
  return {trades, builds, starts};
}

/** Fleets a player ended with: 1 plus the cards and corporations that add one. */
const fleetsOf = (cards) => 1 + (cards || []).reduce((s, n) => s + ((DEF.get(n)?.onPlay?.colonies?.addTradeFleet) || 0), 0);

export function league(dirPath) {
  const files = fs.readdirSync(path.join(dirPath, 'games')).filter((f) => f.endsWith('.json.gz'));
  const seats = [];
  for (const f of files) {
    const rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dirPath, 'games', f))));
    if (!(rec.final.game.colonies || []).length) continue;
    const S = rec.summary, G = rec.log.length;
    const {trades, builds} = gameTrades(rec);
    const winnerVp = Math.max(...S.players.map((p) => p.vp));
    const claudeTable = S.players.some((p) => p.claudeModel);
    for (const p of S.players) {
      const mine = trades.filter((x) => x.player === p.color), b = builds.filter((x) => x.player === p.color);
      const perGen = Array.from({length: G}, (_, i) => mine.filter((x) => x.gen === i + 1).length);
      seats.push({game: S.name, players: S.players.length, gens: G, color: p.color, claude: !!p.claudeModel, winner: p.vp === winnerVp, claudeTable,
        trades: mine, nTrades: mine.length, maxPerGen: Math.max(0, ...perGen), fleets: fleetsOf(p.cards), colonies: b.length,
        firstColonyGen: b.length ? Math.min(...b.map((x) => x.gen)) : null, firstTradeGen: mine.length ? Math.min(...mine.map((x) => x.gen)) : null});
    }
  }
  return seats;
}

function summarize(seats) {
  const groups = {Claude: seats.filter((s) => s.claude), Humans: seats.filter((s) => !s.claude), Winners: seats.filter((s) => s.winner && !s.claude),
    'Table-mates': seats.filter((s) => !s.claude && s.claudeTable)};
  const rows = [];
  for (const [g, ss] of Object.entries(groups)) {
    const tr = ss.flatMap((s) => s.trades);
    const fee = (u) => tr.filter((x) => x.fee === u).length / Math.max(1, tr.length);
    rows.push({group: g, seats: ss.length, tradesPerGame: mean(ss.map((s) => s.nTrades)), tradesPerGen: mean(ss.map((s) => s.nTrades / s.gens)),
      feeMc: fee('megacredits'), feeEnergy: fee('energy'), feeTi: fee('titanium'), meanPos: mean(tr.map((x) => x.pos)),
      meanYield: mean(tr.filter((x) => Number.isFinite(x.meq)).map((x) => x.meq)), meanNet: mean(tr.filter((x) => Number.isFinite(x.netMeq)).map((x) => x.netMeq)),
      ownBonusShare: tr.filter((x) => x.own > 0).length / Math.max(1, tr.length),
      fleets: mean(ss.map((s) => s.fleets)), maxPerGen: mean(ss.map((s) => s.maxPerGen)), colonies: mean(ss.map((s) => s.colonies)),
      noColony: ss.filter((s) => !s.colonies).length / ss.length, firstColonyGen: mean(ss.filter((s) => s.firstColonyGen).map((s) => s.firstColonyGen)),
      firstTradeGen: mean(ss.filter((s) => s.firstTradeGen).map((s) => s.firstTradeGen)),
      posHist: [0, 1, 2, 3, 4, 5, 6].map((k) => tr.filter((x) => Math.min(6, x.pos) === k).length),
      netHist: ['<0', '0-3', '3-6', '6-9', '>=9'].map((_, k) => tr.filter((x) => Number.isFinite(x.netMeq) && (k === 0 ? x.netMeq < 0 : k === 4 ? x.netMeq >= 9 : x.netMeq >= 3 * (k - 1) && x.netMeq < 3 * k)).length),
      nTrades: tr.length});
  }
  return rows;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const seats = league(dir);
  const rows = summarize(seats);
  console.log(`Colony trades, ${new Set(seats.map((s) => s.game)).size} games with colonies, ${seats.length} seats (${dir})`);
  console.log('M€-eq: M€ 1, steel 2, ti 3, heat 1, energy 1, plants 1.5, card 5.2, production step 5; fee M€ 1, energy 1, ti 3.');
  console.log('group | seats | trades/game | trades/gen | fee M€/energy/ti | mean pos | yield M€-eq | net M€-eq | with own colony | fleets | max trades in a gen | colonies | no colony | 1st colony gen | 1st trade gen');
  for (const r of rows) console.log([r.group, r.seats, r1(r.tradesPerGame), r1(r.tradesPerGen * 100) / 100, `${Math.round(r.feeMc * 100)}/${Math.round(r.feeEnergy * 100)}/${Math.round(r.feeTi * 100)}%`,
    r1(r.meanPos), r1(r.meanYield), r1(r.meanNet), `${Math.round(r.ownBonusShare * 100)}%`, r1(r.fleets), r1(r.maxPerGen), r1(r.colonies), `${Math.round(r.noColony * 100)}%`, r1(r.firstColonyGen), r1(r.firstTradeGen)].join(' | '));
  console.log('\ntrack position at trade (0..6), counts:');
  for (const r of rows) console.log(`  ${r.group}: ${r.posHist.join(' ')}  (n ${r.nTrades})`);
  console.log('net M€-eq at trade (<0, 0-3, 3-6, 6-9, >=9), counts:');
  for (const r of rows) console.log(`  ${r.group}: ${r.netHist.join(' ')}`);
  console.log('\nClaude seats:');
  for (const s of seats.filter((x) => x.claude)) console.log(`  ${s.game} (${s.players}p, ${s.gens} gens): ${s.nTrades} trades [${s.trades.map((x) => `g${x.gen} ${x.colony}@${x.pos} ${x.feeN}${x.fee[0]}`).join(', ')}], colonies ${s.colonies}, fleets ${s.fleets}`);
  if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({rows, seats}, null, 1));
}
