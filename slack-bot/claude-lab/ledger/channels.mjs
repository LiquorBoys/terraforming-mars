#!/usr/bin/env node
// What a M€ bought, by channel, realised; VP hosts against the model's ex-ante figure; the realised worth of a
// drawn card and the return on production. Reads ledger.jsonl and flow.json (build-ledger.mjs, flow.mjs first).
//   node channels.mjs [ledger.jsonl] [flow.json] [out dir = this directory]  -> channels.json, ratio-by-class.svg
// No model calls. Prices: VP and TR count 1 each, production at face (M€ 1, steel 2, titanium 3) unless a line
// says otherwise; nothing here uses the model's VP price, so the M€-per-VP figures can test it.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ledgerFile = process.argv[2] || path.join(HERE, 'ledger.jsonl');
const flowFile = process.argv[3] || path.join(HERE, 'flow.json');
const out = process.argv[4] || HERE;
const rows = fs.readFileSync(ledgerFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const seats = JSON.parse(fs.readFileSync(flowFile, 'utf8')).seats;
const seatOf = Object.fromEntries(seats.map((s) => [`${s.id}|${s.color}`, s]));
const seat = (r) => seatOf[`${r.game.id}|${r.player.color}`];
const GROUPS = {Claude: (s) => s.claude, humans: (s) => !s.claude, winners: (s) => s.winner && !s.claude};
const PAY = {megacredits: 1, steel: 2, titanium: 3, graphene: 4, floater: 3, microbe: 2, plants: 3};
const paidEq = (r) => Object.entries(r.paid || {}).reduce((s, [u, n]) => s + n * (PAY[u] ?? 1), 0);
const stats = (xs) => {
  const v = xs.filter((x) => Number.isFinite(x));
  const n = v.length, mu = v.reduce((s, x) => s + x, 0) / Math.max(1, n);
  const sd = Math.sqrt(v.reduce((s, x) => s + (x - mu) ** 2, 0) / Math.max(1, n - 1));
  return {n, mean: +mu.toFixed(3), sd: +sd.toFixed(3), se: +(sd / Math.sqrt(Math.max(1, n))).toFixed(3)};
};
const median = (xs) => { const v = [...xs].sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : NaN; };
// A ratio of sums with a bootstrap interval over rows (rows are not independent: same player, same game; the
// interval is a floor on the uncertainty). Deterministic generator so reruns agree.
function ratioCI(pairs, reps = 2000) {
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const R = (ps) => ps.reduce((s, p) => s + p[0], 0) / ps.reduce((s, p) => s + p[1], 0);
  const est = R(pairs), boots = [];
  for (let k = 0; k < reps; k++) boots.push(R(pairs.map(() => pairs[Math.floor(rnd() * pairs.length)])));
  boots.sort((a, b) => a - b);
  return {n: pairs.length, ratio: +est.toFixed(3), lo: +boots[Math.floor(0.05 * reps)].toFixed(3), hi: +boots[Math.floor(0.95 * reps)].toFixed(3)};
}

const valid = rows.filter((r) => r.pred && !r.pred.error && r.real && !r.unmatched);
const project = valid.filter((r) => ['automated', 'active', 'event'].includes(r.type) && r.paid);

// --- the model's own decomposition picks a card's channel: the largest predicted part --------------------------
const isHost = (r) => r.classes.includes('accumulator') || r.classes.includes('accumulatorPassive');
function channel(r) {
  if (isHost(r)) return r.classes.includes('accumulator') ? 'VP host, action' : 'VP host, trigger';
  if (r.classes.includes('discount')) return 'discount';
  const p = r.pred.parts;
  const pick = Object.entries(p).filter(([k]) => !['tags', 'pay'].includes(k)).sort((a, b) => b[1] - a[1])[0]?.[0];
  if (pick === 'prod') return 'production';
  if (pick === 'TR') return 'TR raise';
  if (pick === 'tiles' || r.classes.includes('city')) return 'city or tile';
  if (pick === 'VP') return 'flat VP';
  if (pick === 'cards') return 'card draw';
  if (pick === 'action') return 'action, other';
  return 'other';
}
// Direct VP a card produced: its own VP at the end, TR it raised on play and by its action, greeneries it placed,
// city VP from greeneries next to its city (61-hex boards). Production is not here: it is money, below.
const directVp = (r) => (r.vp || 0) + (r.tr?.fromSteps || 0) + (r.tr?.direct || 0) + (r.action?.gained?.TR || 0) + (r.tiles?.greeneries || 0) + (r.tiles?.cityVp || 0);
const FACE = {megacredits: 1, steel: 2, titanium: 3};
// Money a card's production steps paid over the phases that remained (face value; plants, heat, energy listed apart).
const prodIncome = (r) => Object.entries(r.play?.production || {}).reduce((s, [u, n]) => s + (FACE[u] ?? 0) * n * r.gensAfter, 0);
const prodOther = (r) => Object.entries(r.play?.production || {}).reduce((s, [u, n]) => s + (FACE[u] === undefined ? n * r.gensAfter : 0), 0);
const phase = (r) => (r.gensAfter >= 6 ? 'early (6+ phases left)' : r.gensAfter >= 3 ? 'middle (3-5)' : 'late (0-2)');

const byChannel = {};
for (const r of project) {
  const s = seat(r);
  for (const [gname, test] of Object.entries(GROUPS)) {
    if (!test(s)) continue;
    for (const key of [`${channel(r)}|all`, `${channel(r)}|${phase(r)}`]) {
      const o = byChannel[`${gname}|${key}`] = byChannel[`${gname}|${key}`] || {cards: 0, cost: 0, vp: 0, income: 0, otherUnits: 0, cardsDrawn: 0, discountOff: 0};
      o.cards++;
      o.cost += paidEq(r) + 3;
      o.vp += directVp(r);
      o.income += prodIncome(r);
      o.otherUnits += prodOther(r);
      o.cardsDrawn += (r.play?.cards || 0) + (r.action?.gained?.cards || 0);
      o.discountOff += r.discount?.megacreditsOff || 0;
    }
  }
}
const channels = {};
for (const [k, o] of Object.entries(byChannel)) {
  const [g, ch, ph] = k.split('|');
  ((channels[ch] = channels[ch] || {})[ph] = channels[ch][ph] || {})[g] = {cards: o.cards, mcPerVp: o.vp > 0 ? +(o.cost / o.vp).toFixed(2) : null,
    vpPer100: +(100 * o.vp / o.cost).toFixed(2), incomePerMc: +(o.income / o.cost).toFixed(2), cardsPer100: +(100 * o.cardsDrawn / o.cost).toFixed(2),
    discountPerMc: +(o.discountOff / o.cost).toFixed(2), plantsHeatEnergyPerMc: +(o.otherUnits / o.cost).toFixed(2)};
}

// --- VP hosts: realised against the model's ex-ante figure, in VP ---------------------------------------------
// Model VP-equivalent = the comparable prediction / the VP price at the moment; realised the same way, with the
// ledger's attribution (resources put there by feeders played later, and by colonies, are credited elsewhere).
// "gross" counts every VP on the card.
const hosts = valid.filter(isHost).map((r) => {
  const s = seat(r), vpp = r.unitPrices.vp;
  return {card: r.card, game: r.game.name, player: r.player.name, claude: s.claude, winner: s.winner, genPlayed: r.genPlayed, gensAfter: r.gensAfter,
    resourcesAtEnd: r.resourcesAtEnd, vp: r.vp, vpNet: r.vpNetOfGifts ?? r.vp,
    modelVp: +(r.pred.comparable / vpp).toFixed(2), realVp: +(r.real.total / vpp).toFixed(2),
    fromLaterFeeders: r.resourcesFromLaterFeeders || 0, fromEarlierFeeders: r.resourcesFromEarlierFeeders || 0, fromColonies: r.resourcesFromColonies || 0,
    ownAction: r.action?.resourcesAdded ?? null, actionRate: r.action ? +(r.action.laterGenerationsUsed / Math.max(1, r.action.laterGenerations)).toFixed(2) : null,
    kind: r.classes.includes('accumulator') ? 'action' : 'trigger', resourceType: null};
});
const hostByCard = {};
for (const h of hosts) (hostByCard[h.card] = hostByCard[h.card] || []).push(h);
const hostTable = Object.entries(hostByCard).map(([card, hs]) => ({card, n: hs.length, claude: hs.filter((h) => h.claude).length,
  meanGenPlayed: +stats(hs.map((h) => h.genPlayed)).mean.toFixed(1), vp: hs.reduce((s, h) => s + h.vp, 0), modelVp: +hs.reduce((s, h) => s + h.modelVp, 0).toFixed(1),
  realVp: +hs.reduce((s, h) => s + h.realVp, 0).toFixed(1), ratioNet: +(hs.reduce((s, h) => s + h.realVp, 0) / Math.max(0.1, hs.reduce((s, h) => s + h.modelVp, 0))).toFixed(2),
  ratioGross: +((hs.reduce((s, h) => s + h.realVp - h.vpNet + h.vp, 0)) / Math.max(0.1, hs.reduce((s, h) => s + h.modelVp, 0))).toFixed(2),
  laterFeeders: hs.reduce((s, h) => s + h.fromLaterFeeders, 0), colonies: hs.reduce((s, h) => s + h.fromColonies, 0)}))
  .sort((a, b) => b.vp - a.vp);
const hostClass = {};
for (const kind of ['action', 'trigger']) for (const [g, test] of [['Claude', (h) => h.claude], ['humans', (h) => !h.claude], ['winners', (h) => h.winner && !h.claude]]) {
  const hs = hosts.filter((h) => h.kind === kind && test(h));
  if (hs.length) hostClass[`${kind}|${g}`] = {net: ratioCI(hs.map((h) => [h.realVp, h.modelVp])), gross: ratioCI(hs.map((h) => [h.realVp - h.vpNet + h.vp, h.modelVp]))};
}
// What drives the misses: realised minus modelled VP against feeders, phases left and action use.
const drivers = {};
for (const [name, f] of [['later feeders + colonies (resources)', (h) => h.fromLaterFeeders + h.fromColonies], ['phases left', (h) => h.gensAfter], ['action use rate', (h) => h.actionRate]]) {
  const v = hosts.filter((h) => Number.isFinite(f(h)));
  const xs = v.map(f), ys = v.map((h) => h.realVp - h.vpNet + h.vp - h.modelVp);
  const mx = stats(xs).mean, my = stats(ys).mean;
  const cov = xs.reduce((s, x, i) => s + (x - mx) * (ys[i] - my), 0), vx = xs.reduce((s, x) => s + (x - mx) ** 2, 0), vy = ys.reduce((s, y) => s + (y - my) ** 2, 0);
  drivers[name] = {n: v.length, slope: +(cov / vx).toFixed(3), corr: +(cov / Math.sqrt(vx * vy)).toFixed(2)};
}

// --- realised over modelled by effect class and group (the figure) ---------------------------------------------
const CLASSES = [['VP host, action', (r) => r.classes.includes('accumulator')], ['VP host, trigger', (r) => r.classes.includes('accumulatorPassive')],
  ['discount', (r) => r.classes.includes('discount')], ['card draw on play', (r) => r.classes.includes('draw')], ['draw by action', (r) => r.classes.includes('drawAction')],
  ['TR raise', (r) => r.classes.includes('TR')], ['production', (r) => r.classes.some((c) => c.startsWith('prodOnly:'))], ['flat VP', (r) => r.classes.includes('staticVP')],
  ['action, other', (r) => r.classes.includes('action') && !isHost(r)]];
const byClass = {};
for (const [cname, test] of CLASSES) {
  byClass[cname] = {};
  for (const [g, gt] of Object.entries(GROUPS)) {
    const rs = valid.filter((r) => test(r) && gt(seat(r)) && r.pred.comparable > 0.5);
    if (rs.length >= 3) byClass[cname][g] = ratioCI(rs.map((r) => [r.real.total, r.pred.comparable]));
  }
}

// --- the realised worth of a card in hand --------------------------------------------------------------------
// Surplus of a played project card = realised value (model prices, as the ledger) less what was paid for it.
// Worth of a card entering the hand ~ P(played) x mean surplus + P(sold) x 1. P from flow.json's counts.
const handWorth = {};
for (const [g, gt] of Object.entries(GROUPS)) {
  const ss = seats.filter(gt), rs = project.filter((r) => gt(seat(r)));
  const inflow = ss.reduce((s, x) => s + x.cards.boughtResearch + x.cards.drawnByEffects, 0);
  const played = ss.reduce((s, x) => s + x.cards.played, 0), sold = ss.reduce((s, x) => s + x.cards.sold, 0);
  const surplus = stats(rs.map((r) => r.real.total - paidEq(r)));
  handWorth[g] = {seats: ss.length, cardsIn: inflow, played, sold, pPlayed: +(played / inflow).toFixed(3), pSold: +(sold / inflow).toFixed(3),
    surplusPerPlayed: surplus, worthPerCardIn: +((played / inflow) * surplus.mean + sold / inflow).toFixed(2)};
}

// --- the return on production --------------------------------------------------------------------------------
// For cards giving only M€ production: the per-generation rate r at which the M€ paid (with the 3 to keep it)
// equals the steps received over the phases that came, each phase discounted by (1 + r).
function irr(cost, steps, phases) {
  if (phases <= 0 || steps <= 0) return -1;
  let lo = -0.99, hi = 5;
  for (let k = 0; k < 80; k++) {
    const r = (lo + hi) / 2;
    let pv = 0;
    for (let t = 1; t <= phases; t++) pv += steps / (1 + r) ** t;
    if (pv > cost) lo = r; else hi = r;
  }
  return (lo + hi) / 2;
}
const prodRows = project.filter((r) => r.classes.includes('prodOnly:megacredits') && (r.play?.production?.megacredits || 0) > 0);
const returns = {};
for (const [g, gt] of Object.entries(GROUPS)) {
  for (const band of [[6, 99], [4, 5], [2, 3], [0, 1]]) {
    const rs = prodRows.filter((r) => gt(seat(r)) && r.gensAfter >= band[0] && r.gensAfter <= band[1]);
    if (!rs.length) continue;
    const rates = rs.map((r) => irr(paidEq(r) + 3, r.play.production.megacredits, r.gensAfter));
    const clipped = stats(rates.map((x) => Math.max(-1, Math.min(1, x))));
    returns[`${g}|${band[0]}-${band[1]}`] = {n: rs.length, medianRate: +median(rates).toFixed(3), meanRateClipped: clipped.mean, sdRateClipped: clipped.sd,
      costPerStep: +stats(rs.map((r) => (paidEq(r) + 3) / r.play.production.megacredits)).mean.toFixed(2)};
  }
}

// The two prices panel B compares with: value.js as it was before 2026-12-28 (seat-1228), the model under test.
const V_CARD = 3.5, V_REINVEST = 0.15;
const result = {channels, hostTable, hostClass, drivers, byClass, handWorth, returns, hosts};
fs.writeFileSync(path.join(out, 'channels.json'), JSON.stringify(result, null, 1) + '\n');

// --- the figure: realised / modelled value by class, Claude seat against the humans and the winners -------------
function svg() {
  // Panel A: quantities (the ledger's ratio, model prices on both sides). Panel B: the two prices panel A cannot
  // test, realised against the model's figure. Same axis: realised / modelled.
  const W = 1180, rowH = 32, left = 330, plotW = 600, xmax = 3;
  const X = (v) => left + Math.max(0, Math.min(v, xmax)) / xmax * plotW;
  const colors = {Claude: '#c2410c', humans: '#64748b', winners: '#1d4ed8'};
  const offs = {Claude: -9, humans: 0, winners: 9};
  const A = CLASSES.map((c) => c[0]).filter((c) => byClass[c].humans);
  const hostGross = {'VP host, action': 'action', 'VP host, trigger': 'trigger'};
  const B = [
    ['worth of a card entering the hand', (g) => handWorth[g] && {ratio: handWorth[g].worthPerCardIn / V_CARD, label: `${handWorth[g].worthPerCardIn.toFixed(1)} M€ vs ${V_CARD} (n ${handWorth[g].cardsIn})`}],
    ['return a generation on M€ production, 6+ phases left', (g) => returns[`${g}|6-99`] && {ratio: Math.max(0, returns[`${g}|6-99`].medianRate) / V_REINVEST, label: `median ${(100 * returns[`${g}|6-99`].medianRate).toFixed(1)}% vs ${100 * V_REINVEST}% (n ${returns[`${g}|6-99`].n})`}],
  ];
  const topA = 92, topB = topA + A.length * rowH + 70, H = topB + B.length * rowH + 70;
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" font-family="Helvetica, Arial, sans-serif" font-size="12">`;
  s += `<rect width="100%" height="100%" fill="white"/>`;
  s += `<text x="20" y="22" font-size="15" font-weight="bold">Realised over modelled value, by card class and by player</text>`;
  s += `<text x="20" y="40" fill="#444">16 league games, 2,303 cards. Dots: ratio of sums; bars: 90% bootstrap over cards (rows share players and games, so a floor). n = cards.</text>`;
  let lx = 20;
  for (const g of ['Claude', 'humans', 'winners']) {
    s += `<circle cx="${lx + 4}" cy="60" r="4" fill="${colors[g]}"/><text x="${lx + 12}" y="64" fill="${colors[g]}">${g === 'Claude' ? 'Claude seat (10 seats)' : g === 'humans' ? 'all humans (62 seats)' : 'human winners (16 seats)'}</text>`;
    lx += 200;
  }
  s += `<circle cx="${lx + 4}" cy="60" r="4" fill="white" stroke="#111"/><text x="${lx + 12}" y="64">hollow: every VP on the host, feeders and colonies included</text>`;
  const axis = (top, n, caption) => {
    let t = '';
    for (let v = 0; v <= xmax + 1e-9; v += 0.5) {
      t += `<line x1="${X(v)}" y1="${top - 8}" x2="${X(v)}" y2="${top + n * rowH}" stroke="${v === 1 ? '#111' : '#e5e5e5'}"/>`;
      t += `<text x="${X(v)}" y="${top + n * rowH + 15}" text-anchor="middle" fill="#444">${v.toFixed(1)}</text>`;
    }
    t += `<text x="${X(1.5)}" y="${top + n * rowH + 31}" text-anchor="middle" fill="#444">${caption}</text>`;
    return t;
  };
  s += `<text x="20" y="${topA - 14}" font-weight="bold">A. What each class of card returned (quantities; the model's own prices on both sides)</text>`;
  s += axis(topA, A.length, 'realised / predicted value; 1 = right on average, right of it the model was too low');
  A.forEach((c, i) => {
    const y = topA + i * rowH + rowH / 2;
    s += `<text x="${left - 10}" y="${y + 4}" text-anchor="end">${c}</text>`;
    for (const g of ['Claude', 'humans', 'winners']) {
      const b = byClass[c][g];
      if (!b) continue;
      const yy = y + offs[g];
      s += `<line x1="${X(b.lo)}" y1="${yy}" x2="${X(b.hi)}" y2="${yy}" stroke="${colors[g]}" stroke-width="2"/><circle cx="${X(b.ratio)}" cy="${yy}" r="4" fill="${colors[g]}"/>`;
      const hg = hostGross[c] && hostClass[`${hostGross[c]}|${g}`]?.gross;
      if (hg) s += `<circle cx="${X(hg.ratio)}" cy="${yy}" r="4" fill="white" stroke="${colors[g]}" stroke-width="1.5"/>`;
      s += `<text x="${X(Math.max(b.hi, hg ? hg.ratio : 0, b.ratio)) + 7}" y="${yy + 4}" font-size="10" fill="${colors[g]}">${b.ratio.toFixed(2)}${hg ? ' / ' + hg.ratio.toFixed(2) : ''} (n ${b.n})</text>`;
    }
  });
  s += `<text x="20" y="${topB - 14}" font-weight="bold">B. Two prices A cannot test, realised against value.js (W.card ${V_CARD} M€, reinvestRate ${V_REINVEST})</text>`;
  s += axis(topB, B.length, 'realised / the model\'s figure');
  B.forEach(([c, f], i) => {
    const y = topB + i * rowH + rowH / 2;
    s += `<text x="${left - 10}" y="${y + 4}" text-anchor="end">${c}</text>`;
    for (const g of ['Claude', 'humans', 'winners']) {
      const b = f(g);
      if (!b) continue;
      const yy = y + offs[g];
      s += `<circle cx="${X(b.ratio)}" cy="${yy}" r="4" fill="${colors[g]}"/><text x="${X(b.ratio) + 7}" y="${yy + 4}" font-size="10" fill="${colors[g]}">${b.label}</text>`;
    }
  });
  return s + '</svg>\n';
}
fs.writeFileSync(path.join(out, 'ratio-by-class.svg'), svg());

const pr = (x) => JSON.stringify(x);
console.log('handWorth', pr(handWorth));
console.log('returns', pr(returns));
console.log('hostClass', pr(hostClass));
console.log('drivers', pr(drivers));
for (const [c, v] of Object.entries(byClass)) console.log('class', c, pr(v));
for (const [ch, v] of Object.entries(channels)) console.log('channel', ch, pr(v.all));
