'use strict';
// A working picture of the other players (node only; pure functions of the view, no printing, no state).
//
//   forecast(view)                             -> who is likely to finish where: {players: [{color, vp, projected, parts}], race, text}
//   rivalRead(view)                            -> per rival: engine, VP sources, what they are close to, threat now; one line each
//   attackAdvice(view, promptTitle, candidates) -> which target of an attack changes our finishing position most
//   briefLines(view) / draftLines(view, to, rows) / promptLines(view, wf)   the same, shaped for the driver's hooks
//
// Why. In the audited games the seat priced its own cards and nobody else's position: a whole generation of
// packs went to the eventual winner with the two cards that finished their engine. Taking something from a
// rival is worth what it does to OUR finishing position, which is a lot against the player we are racing and
// nothing against the player in last place. Everything here serves that one number.
//
// The forecast, stated. For each player:
//   projected final VP = VP now
//                      + the table's usual gain with this many generations left (same for everyone; from the records)
//                      + EDGE_SHARE x (this player's position worth - the average position worth at this table)
// and a position's worth, in VP, is what value.js's unit prices make of it:
//   money    (M€ + steel + titanium in stock, + (M€ production + TR) and metal production over the phases left) / price of a VP
//   plants   (plants in stock and plant production over the phases left) at the greenery price
//   heat     (heat, energy and their production) at the temperature price
//   cards    VP-per-resource cards: one more use of their own action per generation left; per-tag VP cards: tags to come
//   cities   greeneries still to come next to cities already placed
//   ms/aw    a milestone that can be claimed or is one step away; an unfunded award they lead
// Every number is rough. What the forecast is for is the ORDER and the gaps, and `spread` says how far to trust those.

const path = require('path');
const V = require('./value.js');

let DB;
const db = () => DB || (DB = require(path.join(__dirname, '..', 'references', 'card-effects.json')));

const T = {
  // VP a player still gains with n generations left, the current one included, counted from its start: the mean
  // over the 66 player-records of the 14 league games (2026-11-22 to 2026-12-20).
  usualGain: [0, 14.3, 24.2, 31.7, 36.8, 41.6, 46.1],
  usualGainPerGenBeyond: 4.5,
  // Share of the difference in position worth that shows up as a difference in final VP. In 80 bot games with
  // full views (see references/TABLE.md) a VP of worth above the table's average was followed by 0.93 to 1.13 VP
  // of final score above it, at every distance from the end: so 1.
  edgeShare: 1,
  // Standard deviation of one player's final VP around the projection, by generations left (index as above).
  // The records' own spread of what a player still gains, around the mean of the same game, is 5.9, 7.8, 9.1 and
  // 9.7 with one to four generations left; the worth term took a tenth off that in the bot games.
  spread: [1.5, 5.5, 7, 8.5, 9, 10, 11],
  // The order is treated as known only with this many generations left or fewer, the current one included (as
  // clock.js counts them: 22 steps or fewer at the start of the generation). In the 14 recorded games the VP order
  // at the start of a generation matched the final order with rank correlation 0.63, 0.50, 0.29 and 0.14 with one,
  // two, three and four generations left, and its leader won 8, 7, 4 and 5 times (3 by chance).
  maxGensLeft: 3,
  // Chances used for milestones and awards in a position's worth.
  milestoneClaim: 0.6, milestoneNear: 0.25, awardLead: 0.35,
  // A rival is "in our race" at this share of it.
  raceShare: 0.2,
  // When a rival counts as out of our race (a runaway leader, or someone we have left behind), so that taking
  // from them does nothing for our place. The owner's ruling (2026-12-25): the judgement is right in principle,
  // "what counts as runaway should be a parameter that gets tuned with experience", and in mid-game nothing is
  // settled. So: only with `settledGensLeft` generations left or fewer, and only when the projected gap is at
  // least `runawayGap` for that many generations left (index 1 = the last generation). Measured on the 14 recorded
  // games with tools/measure-runaway.mjs (rerun it as games accumulate): with one generation left a lead of 11 VP
  // or more was overturned 0 times in 37, a lead of 6 to 10 in 10 of 43; with two left 16 or more 0 in 19, 11 to
  // 15 in 3 of 13; with three left 16 to 20 once in 10 and only two leads were larger, so nothing is called then.
  settledGensLeft: 2,
  runawayGap: [11, 11, 16],
  // An attack is worth choosing a target for when it moves our expected finishing position by this many places.
  worthPlaces: 0.01,
};

const round1 = (x) => Math.round(x * 10) / 10;
const sum = (a) => a.reduce((s, x) => s + x, 0);
const avg = (a) => (a.length ? sum(a) / a.length : 0);
const at = (table, n, beyond) => {
  if (n <= 0) return table[0];
  const top = table.length - 1;
  if (n >= top) return table[top] + (beyond ?? 0) * (n - top);
  const i = Math.floor(n);
  return table[i] + (table[i + 1] - table[i]) * (n - i);
};
// Standard normal distribution function (Abramowitz and Stegun 26.2.17, error below 1e-7).
function phi(x) {
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = Math.exp(-x * x / 2) / Math.sqrt(2 * Math.PI);
  const p = d * t * (0.319381530 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - p : p;
}
const density = (x) => Math.exp(-x * x / 2);

const vpOf = (p) => (p.victoryPointsBreakdown?.total > 0 ? p.victoryPointsBreakdown.total : p.terraformRating ?? 20);
const playerOf = (view, color) => (view.thisPlayer?.color === color ? view.thisPlayer : view.players.find((p) => p.color === color));
const corpOf = (p) => (p.tableau || []).map((c) => c.name).find((n) => db()[n]?.type === 'corporation');
const plantsPerGreenery = (p) => ((p.tableau || []).some((c) => c.name === 'Ecoline') ? 7 : 8);

// VP one resource on `card` scores through its printed "1 VP per N resources", or undefined.
function vpPerResource(card) {
  const vp = card?.victoryPoints;
  if (vp && typeof vp === 'object' && vp.resourcesHere !== undefined) return (vp.each ?? 1) / (vp.per ?? 1);
  return undefined;
}
// Resources the card's own action adds to itself in one use (the best option that spends none of them).
function selfAdd(card) {
  if (!card?.action) return 0;
  let best = 0;
  for (const o of card.action.or || [card.action]) {
    if (o.spend?.resourcesHere) continue;
    const n = sum((o.addResources || []).filter((x) => x.to === 'self' || (x.to === 'any' && (!x.type || x.type === card.resourceType) &&
      (!x.tag || card.tags.includes(x.tag)))).map((x) => (typeof x.count === 'number' ? x.count : 1)));
    if (n > best) best = n;
  }
  return best;
}

// ---------------------------------------------------------------------------------------------------------------
// A position's worth

/**
 * What `color` holds, in VP still to come, priced with value.js: {color, name, vp, parts: {money, plants, heat,
 * cards, ma}, total, ctx, U}. `parts` are VP; `total` is their sum; `vp` is the VP they have now.
 */
function positionWorth(view, color) {
  const p = playerOf(view, color);
  const ctx = V.contextFor(view, color);
  const j = ctx.gensLeft;
  const U = V.unitValues(ctx, j);
  const W = V.WEIGHTS;
  const g = view.game;
  const st = ctx.stock, pr = ctx.production;

  const money = (st.megacredits + st.steel * U.steel + st.titanium * U.titanium +
    (pr.megacredits + ctx.tr) * U.megacreditsProd + pr.steel * U.steelProd + pr.titanium * U.titaniumProd) / U.vp;
  const plants = (st.plants * U.plants + pr.plants * U.plantsProd) / U.vp;
  const heat = (st.heat * U.heat + pr.heat * U.heatProd + st.energy * U.energy + pr.energy * U.energyProd) / U.vp;

  let cards = 0;
  const used = new Set(p.actionsThisGeneration || []);
  for (const c of p.tableau || []) {
    const card = db()[c.name];
    if (!card) continue;
    const per = vpPerResource(card);
    if (per !== undefined) {
      const add = selfAdd(card);
      if (add > 0) cards += (j + (used.has(c.name) || g.phase === 'end' ? 0 : 1)) * add * per * W.actionUseProb;
      // No action of its own (Pets, Herbivores, Ecological Zone): it goes on growing at the pace it has grown.
      else if (c.resources > 0 && g.generation > 1) cards += Math.min(2, c.resources / (g.generation - 1)) * per * j;
    }
    const vp = card.victoryPoints;
    if (vp && typeof vp === 'object' && typeof vp.tag === 'string') {
      cards += (W.tagGrowthPerGen[vp.tag] ?? W.tagGrowthPerGen.default) * j * (vp.each ?? 1) / (vp.per ?? 1);
    }
  }

  let ma = 0;
  const m = ctx.ma || {milestones: [], awards: [], milestonesLeft: 0, awardsLeft: 0};
  if (m.milestonesLeft > 0) {
    let best = 0;
    for (const x of m.milestones) {
      if (x.claimable || (x.threshold != null && x.need === 0)) best = Math.max(best, 5 * (st.megacredits >= 8 ? T.milestoneClaim : T.milestoneNear));
      else if (x.threshold != null && x.need === 1 && j >= 1) best = Math.max(best, 5 * T.milestoneNear);
    }
    ma += best;
  }
  if (m.awardsLeft > 0) {
    const led = m.awards.filter((x) => !x.funded && x.rank === 1 && x.score > x.lead).length;
    ma += Math.min(led, m.awardsLeft) * 5 * T.awardLead;
  }

  // Cities already on Mars go on collecting adjacent greeneries: up to cityVpEarly each when there is time.
  const b = p.victoryPointsBreakdown || {};
  const cities = Math.max(0, ctx.cities.mine * W.cityVpEarly - (b.city || 0)) * Math.min(1, j / W.cityVpGens);

  const parts = {money, plants, heat, cards, cities, ma};
  return {color, name: p.name, vp: vpOf(p), parts, total: sum(Object.values(parts)), ctx, U};
}

// ---------------------------------------------------------------------------------------------------------------
// Forecast

const ORDINAL = ['1st', '2nd', '3rd', '4th', '5th', '6th', '7th', '8th'];

/**
 * Projected final VP of every player, ours included, and who we are racing.
 *
 * Returns {generation, gensLeft, usual, spread, reliable, players: [{color, name, us, vp, projected, edge, parts,
 * place}] (best first), race: {us, leader, rivals: [{color, gap, ahead, share}], racing, out}, lines, text}.
 * `gensLeft` counts the current generation. `gap` is their projected VP minus ours. `ahead` is the chance we
 * finish ahead of them, `share` the part of our race that is against them: of a VP taken from any one rival,
 * how much of the effect on our expected finishing position comes from taking it from this one.
 */
function forecast(view, opts = {}) {
  const g = view.game, me = view.thisPlayer?.color;
  const over = g.phase === 'end';
  const n = over ? 0 : V.gensLeftOf(view).gensLeft + 1;
  // Part of the current generation already played: the share of players who have passed.
  const played = g.phase === 'action' ? (g.passedPlayers || []).length / Math.max(1, view.players.length) : 0;
  const table = T.usualGain;
  const usual = over ? 0 : at(table, n, T.usualGainPerGenBeyond) - played * (at(table, n, T.usualGainPerGenBeyond) - at(table, n - 1, T.usualGainPerGenBeyond));
  const rows = view.players.map((p) => positionWorth(view, p.color));
  const mean = avg(rows.map((r) => r.total));
  const spread = over ? 0 : at(T.spread, n - played, 1);
  const players = rows.map((r) => {
    const edge = over ? 0 : T.edgeShare * (r.total - mean);
    return {color: r.color, name: r.name, us: r.color === me, vp: r.vp, projected: r.vp + usual + edge, edge, parts: r.parts, worth: r.total};
  }).sort((a, b) => b.projected - a.projected);
  players.forEach((p, i) => { p.place = i + 1; });

  const us = players.find((p) => p.us);
  const reliable = over || n <= T.maxGensLeft;
  const race = {us: us?.color, leader: players[0].color, rivals: [], racing: [], out: []};
  if (us) {
    const s = Math.max(0.5, spread * Math.SQRT2);
    const rivals = players.filter((p) => !p.us).map((p) => ({color: p.color, name: p.name, gap: p.projected - us.projected, weight: density((p.projected - us.projected) / s)}));
    const total = sum(rivals.map((r) => r.weight)) || 1;
    for (const r of rivals) {
      race.rivals.push({color: r.color, name: r.name, gap: r.gap, ahead: phi(-r.gap / s), share: r.weight / total});
    }
    race.racing = race.rivals.filter((r) => r.share >= T.raceShare).sort((a, b) => b.share - a.share).map((r) => r.color);
    if (!race.racing.length && race.rivals.length) race.racing = [[...race.rivals].sort((a, b) => b.share - a.share)[0].color];
    const left = Math.max(1, Math.ceil(n - played - 1e-9));
    race.settled = !over && left <= T.settledGensLeft;
    race.runawayGap = race.settled ? T.runawayGap[Math.min(left, T.runawayGap.length - 1)] : null;
    race.out = race.settled ? race.rivals.filter((r) => Math.abs(r.gap) >= race.runawayGap).map((r) => r.color) : [];
  }

  const lines = [];
  const order = players.map((p) => `${p.us ? 'US' : p.color} ${Math.round(p.projected)}`).join(', ');
  if (over) lines.push(`RACE: final ${order}`);
  else {
    let line = `RACE (projected final VP, each +-${Math.round(spread)}; ${round1(n)} generation${round1(n) === 1 ? '' : 's'} left with this one): ${order}.`;
    if (us && !reliable) line += ' This far from the end the order is little better than a guess: build our own game, deny only what completes an engine.';
    else if (us) {
      const gapOf = (r) => (Math.round(Math.abs(r.gap)) === 0 ? `${r.color}, level` : `${r.color}, ${Math.round(Math.abs(r.gap))} ${r.gap > 0 ? 'ahead' : 'behind'}`);
      const up = race.rivals.filter((r) => r.gap > 0).sort((x, y) => x.gap - y.gap)[0];
      const down = race.rivals.filter((r) => r.gap <= 0).sort((x, y) => y.gap - x.gap)[0];
      line += ` We are ${ORDINAL[us.place - 1]}.${up ? ` Next place up: ${gapOf(up)}.` : ''}${down ? ` Next down: ${gapOf(down)}.` : ''}`;
      // Whom denial counts against: the rivals with a real share of our race, unless the shares are all alike.
      const by = [...race.rivals].sort((x, y) => y.share - x.share), pc = (r) => Math.round(r.share * 100);
      if (by.length > 1 && by[0].share - by[by.length - 1].share < 0.1) line += ` Taking from a rival counts about equally against all ${by.length} (${pc(by[by.length - 1])} to ${pc(by[0])}% of our race each).`;
      else line += ` Taking from a rival counts most against ${by.filter((r) => race.racing.includes(r.color)).slice(0, 3).map((r) => `${r.color} (${pc(r)}% of our race)`).join(', ')}.`;
      if (race.out.length) line += ` Out of it: ${race.out.map((c) => gapOf(race.rivals.find((x) => x.color === c))).join('; ')}: taking from them does nothing for our place (a gap of ${race.runawayGap} or more this late has not been overturned in the recorded games).`;
      else if (!race.settled) line += ` Nothing is settled with more than ${T.settledGensLeft} generations left: no rival is out of reach or safely behind.`;
    }
    lines.push(line);
  }
  const detail = over ? [] : players.map((p) => {
    const q = Object.entries(p.parts).filter(([, x]) => Math.abs(x) >= 0.5).map(([k, x]) => `${k} ${round1(x)}`).join(', ');
    return `  ${p.us ? 'US' : p.color} ${p.name}: ${Math.round(p.projected)} = ${p.vp} now + ${round1(usual)} usual ${p.edge >= 0 ? '+' : '-'} ${round1(Math.abs(p.edge))} (worth ${round1(p.worth)} VP against the table's ${round1(mean)}${T.edgeShare === 1 ? '' : `, x${T.edgeShare}`}${q ? `: ${q}` : ''})`;
  });
  return {generation: g.generation, gensLeft: n, usual, spread, reliable, players, race, lines, detail,
    text: [...lines, ...detail].join('\n')};
}

// ---------------------------------------------------------------------------------------------------------------
// Rival read

const PROD = [['megacredits', 'M€'], ['steel', 'steel'], ['titanium', 'ti'], ['plants', 'plants'], ['energy', 'energy'], ['heat', 'heat']];

// The things a tableau is built around, each with a rough size in VP for ranking: [{what, size, kind}], largest first.
function engineOf(view, color, worth) {
  const p = playerOf(view, color), ctx = worth.ctx, U = worth.U, W = V.WEIGHTS, j = ctx.gensLeft;
  const items = [];
  const names = (p.tableau || []).map((c) => c.name);

  // Production that is above this table's average for it, and more than a token amount.
  const key = {megacredits: 'megacreditProduction', steel: 'steelProduction', titanium: 'titaniumProduction', plants: 'plantProduction',
    energy: 'energyProduction', heat: 'heatProduction'};
  for (const [r, label] of PROD) {
    const n = ctx.production[r];
    const floor = r === 'megacredits' ? 5 : r === 'heat' ? 4 : r === 'plants' || r === 'energy' ? 3 : 2;
    const table = avg(view.players.map((o) => o[key[r]] ?? 0));
    if (n >= floor && n > table) items.push({kind: 'prod', what: `${label} +${n}`, size: n * U[r + 'Prod'] / U.vp});
  }

  // Cards that score per resource, and what feeds them.
  for (const c of p.tableau || []) {
    const card = db()[c.name];
    const per = vpPerResource(card);
    if (per === undefined) continue;
    const add = selfAdd(card);
    const feeders = names.filter((n) => n !== c.name && feeds(db()[n], card));
    const how = add > 0 ? `+${add}/gen` : card.hasAction ? 'own action' : feeders.length ? '' : 'by triggers';
    const fed = feeders.length ? `fed by ${feeders.slice(0, 2).join(', ')}` : '';
    const rate = per === 1 ? `1 VP each` : per > 1 ? `${per} VP each` : `1 VP per ${Math.round(1 / per)}`;
    items.push({kind: 'host', what: `${c.name}[${c.resources || 0}] ${rate}${how || fed ? ` (${[how, fed].filter(Boolean).join(', ')})` : ''}`,
      size: (c.resources || 0) * per + (add + feeders.length * 0.5) * per * (j + 1)});
  }

  // Cards that score per tag.
  for (const n of names) {
    const vp = db()[n]?.victoryPoints;
    if (!vp || typeof vp !== 'object' || typeof vp.tag !== 'string') continue;
    const have = (ctx.tags[vp.tag] || 0) + (ctx.tags.wild || 0);
    const now = Math.floor(have * (vp.each ?? 1) / (vp.per ?? 1));
    items.push({kind: 'tag', what: `${n} 1 VP/${vp.per > 1 ? vp.per + ' ' : ''}${vp.tag} (${have} now)`, size: now + 1});
  }

  // Discounts.
  const d = ctx.discounts;
  const perGen = W.cardsPlayedPerGen * U.perGen / U.vp;
  if (d.all > 0) items.push({kind: 'discount', what: `-${d.all} M€ on every card`, size: d.all * perGen});
  for (const [tag, amount] of Object.entries(d.byTag)) {
    const share = tagShareOf(tag) * W.tagAffinity;
    items.push({kind: 'discount', what: `-${amount} on ${tag} cards (${ctx.tags[tag] || 0} ${tag} tags)`, size: amount * share * perGen + 0.5});
  }

  // Repeatable actions that raise a global track (TR each use).
  for (const n of names) {
    const a = db()[n]?.action;
    if (!a) continue;
    const raises = (a.or || [a]).some((o) => o.oceans || o.greeneries || o.tr || Object.keys(o.global || {}).some((k) => k !== 'venus' || ctx.venus !== false));
    if (raises && vpPerResource(db()[n]) === undefined) items.push({kind: 'action', what: `${n} (TR action)`, size: 0.7 * (j + 1) * U.tr / U.vp});
  }

  // Trade.
  if (ctx.colonies !== false && (ctx.fleets >= 2 || ctx.coloniesCount.mine >= 2)) {
    items.push({kind: 'trade', what: `${ctx.fleets} fleet${ctx.fleets === 1 ? '' : 's'}, ${ctx.coloniesCount.mine} colon${ctx.coloniesCount.mine === 1 ? 'y' : 'ies'}`,
      size: ((ctx.fleets - 1) * W.tradeNet * W.tradesPerGen + ctx.coloniesCount.mine * W.colonyPerGen) * U.perGen / U.vp});
  }
  return items.filter((x) => x.size >= 1).sort((a, b) => b.size - a.size);
}
let TAG_SHARE;
function tagShareOf(tag) {
  if (!TAG_SHARE) {
    const deck = Object.values(db()).filter((c) => V.FRIENDS_MODULES.includes(c.module) && ['automated', 'active', 'event'].includes(c.type));
    TAG_SHARE = {};
    for (const c of deck) for (const t of new Set(c.tags)) TAG_SHARE[t] = (TAG_SHARE[t] || 0) + 1 / deck.length;
  }
  return TAG_SHARE[tag] || 0;
}
// True when `card` (in the same tableau) can put resources on `host`.
function feeds(card, host) {
  if (!card) return false;
  const adds = [...(card.action ? (card.action.or || [card.action]) : [])].flatMap((o) => o.addResources || []);
  return adds.some((x) => x.to === 'any' && (x.type ? x.type === host.resourceType : true) && (x.tag ? host.tags.includes(x.tag) : true) && (x.type || x.tag));
}

/**
 * One read per rival: {color, name, corp, vp, projected, place, gap, leader, share, engine: [{what, size}],
 * sources: {tr, cards, tiles, milestones, awards}, closest: [text], threat: {cash, metal, hand, greeneries,
 * greeneryNext, tempSteps, passed}, line}. Returns {rivals, lines, text, forecast}; `lines` has the forecast's
 * RACE line first, then one line per rival in projected order.
 */
function rivalRead(view, opts = {}) {
  const g = view.game, me = view.thisPlayer?.color;
  const f = opts.forecast || forecast(view, opts);
  const rivals = [];
  for (const row of f.players.filter((x) => !x.us)) {
    const p = playerOf(view, row.color);
    const worth = positionWorth(view, row.color);
    const ctx = worth.ctx;
    const b = p.victoryPointsBreakdown || {};
    const sources = {tr: b.terraformRating ?? p.terraformRating, cards: b.victoryPoints || 0, tiles: (b.greenery || 0) + (b.city || 0),
      milestones: b.milestones || 0, awards: b.awards || 0};
    const engine = engineOf(view, row.color, worth).slice(0, 3);

    const closest = [];
    const m = ctx.ma || {milestones: [], awards: []};
    if (m.milestonesLeft > 0) {
      for (const x of [...m.milestones].sort((a, c) => (a.need ?? 9) - (c.need ?? 9))) {
        if (x.claimable) closest.push(`CAN CLAIM ${x.name}${ctx.stock.megacredits >= 8 ? '' : ' (short of 8 M€)'}`);
        else if (x.threshold != null && x.need <= 1) closest.push(`${x.name} ${x.score}/${x.threshold}`);
        if (closest.length >= 2) break;
      }
    }
    const aw = [];
    for (const x of m.awards) {
      if (x.funded && x.rank === 1) aw.push(x.score === x.lead ? `tied 1st ${x.name}` : `1st ${x.name}${x.score - x.lead === 1 ? ' (by 1)' : ''}`);
      else if (x.funded && x.rank === 2 && x.lead - x.score <= 2) aw.push(`2nd ${x.name} (${x.score - x.lead})`);
      else if (!x.funded && m.awardsLeft > 0 && x.rank === 1 && x.score > x.lead && x.score > 0) aw.push(`leads ${x.name} (unfunded)`);
    }
    closest.push(...aw.slice(0, 3));

    const need = plantsPerGreenery(p);
    const passed = g.phase === 'action' && (g.passedPlayers || []).includes(p.color);
    const threat = {cash: p.megacredits, metal: p.steel * p.steelValue + p.titanium * p.titaniumValue, hand: p.cardsInHandNbr ?? 0,
      greeneries: Math.floor(p.plants / need), greeneryNext: p.plants < need && p.plants + p.plantProduction >= need,
      tempSteps: g.temperature < 8 ? Math.floor(p.heat / 8) : 0, passed};
    const now = [`${threat.cash} M€${threat.metal ? ` +${threat.metal} metal` : ''}`, `hand ${threat.hand}`];
    if (threat.greeneries) now.push(`${threat.greeneries} greenery ready (plants ${p.plants})`);
    else if (threat.greeneryNext) now.push(`greenery next gen (plants ${p.plants}+${p.plantProduction})`);
    if (threat.tempSteps) now.push(`${threat.tempSteps} temp step${threat.tempSteps > 1 ? 's' : ''} ready (heat ${p.heat})`);

    const r = f.race.rivals.find((x) => x.color === row.color);
    const gap = r ? r.gap : 0;
    const leader = row.place === 1 || (f.players[0].us && row.place === 2);
    const tag = !f.reliable ? '' : row.place === 1 ? 'LEADER ' : f.players[0].us && row.place === 2 ? 'CHASER ' : '';
    const rel = !me ? '' : Math.round(Math.abs(gap)) === 0 ? ', level with us' : `, ${Math.round(Math.abs(gap))} ${gap > 0 ? 'ahead of' : 'behind'} us`;
    const src = [`TR ${sources.tr}`, sources.cards ? `cards ${sources.cards}` : '', sources.tiles ? `tiles ${sources.tiles}` : '',
      sources.milestones ? `ms ${sources.milestones}` : '', sources.awards ? `aw ${sources.awards}` : ''].filter(Boolean).join(', ');
    const line = `${row.color} ${corpOf(p) || p.name}: ${tag}proj ${Math.round(row.projected)} (${ORDINAL[row.place - 1]}${rel}) | VP ${row.vp}: ${src}` +
      ` | engine: ${engine.length ? engine.map((e) => e.what).join('; ') : 'nothing that stands out'}` +
      (closest.length ? ` | near: ${closest.join(', ')}` : '') +
      ` | ${passed ? 'PASSED; holds' : 'now'}: ${now.join(', ')}`;
    rivals.push({color: row.color, name: p.name, corp: corpOf(p), vp: row.vp, projected: row.projected, place: row.place, gap, leader,
      share: r ? r.share : 0, engine, sources, closest, threat, line});
  }
  const lines = [...f.lines, ...rivals.map((r) => r.line)];
  return {rivals, lines, text: lines.join('\n'), forecast: f};
}

// ---------------------------------------------------------------------------------------------------------------
// Attacks

const RESOURCE_WORD = {'m€': 'megacredits', 'mc': 'megacredits', megacredit: 'megacredits', megacredits: 'megacredits', steel: 'steel',
  titanium: 'titanium', plant: 'plants', plants: 'plants', energy: 'energy', heat: 'heat'};

// What the prompt takes: {kind: 'plants'|'production'|'steal'|'stock'|'cardResource', resource, amount}, or undefined
// when the title is not an attack this module knows.
function parseAttack(title) {
  const t = String(title || '');
  let m;
  if ((m = /decrease (\S+) production by (\d+)/i.exec(t))) return {kind: 'production', resource: RESOURCE_WORD[m[1].toLowerCase()] || m[1].toLowerCase(), amount: Number(m[2])};
  if ((m = /steal (?:up to )?(\d+) (\S+)/i.exec(t))) return {kind: 'steal', resource: RESOURCE_WORD[m[2].toLowerCase()] || m[2].toLowerCase(), amount: Number(m[1])};
  if ((m = /remove (?:up to )?(\d+) plants?/i.exec(t)) && !/card/i.test(t)) return {kind: 'plants', resource: 'plants', amount: Number(m[1])};
  if ((m = /remove (?:up to )?(\d+) M€/i.exec(t))) return {kind: 'stock', resource: 'megacredits', amount: Number(m[1])};
  if ((m = /card to remove (?:up to )?(\d+) (\w+?)(?:\(s\)|s)?(?: from)?$/i.exec(t.trim()))) return {kind: 'cardResource', resource: m[2].toLowerCase(), amount: Number(m[1])};
  return undefined;
}

// A candidate (a colour, a player name, an option's title such as "Remove 5 plants from Ann", or a card name in
// a rival's tableau) resolved to {player, card, stated}; undefined for anything else ("Skip removing plants").
function resolveCandidate(view, c) {
  const text = typeof c === 'string' ? c : c?.color || c?.name || c?.title || '';
  const all = view.players;
  let p = all.find((o) => o.color === text);
  let card;
  if (!p) {
    for (const o of all) { const hit = (o.tableau || []).find((x) => x.name === text); if (hit) { p = o; card = hit; break; } }
  }
  if (!p) p = [...all].sort((a, b) => b.name.length - a.name.length).find((o) => o.name && text.toLowerCase().includes(o.name.toLowerCase()));
  if (!p) p = all.find((o) => new RegExp(`\\b${o.color}\\b`).test(text));
  if (!p) return undefined;
  const stated = /\b(?:remove|steal)\s+(\d+)/i.exec(text);
  return {player: p, card, stated: stated ? Number(stated[1]) : undefined, label: card ? `${p.color} ${card.name}` : p.color};
}

// VP the attack costs `target` (and VP it brings us, for a steal): {loss, gain, what, zero}.
function attackLoss(view, attack, target, usWorth) {
  const p = target.player, g = view.game;
  const w = positionWorth(view, p.color), U = w.U, j = w.ctx.gensLeft;
  const guard = (kind, r) => (kind === 'production' ? p.protectedProduction : p.protectedResources)?.[r];
  const stockKey = {megacredits: 'megacredits', steel: 'steel', titanium: 'titanium', plants: 'plants', energy: 'energy', heat: 'heat'};
  const prodKey = {megacredits: 'megacreditProduction', steel: 'steelProduction', titanium: 'titaniumProduction', plants: 'plantProduction',
    energy: 'energyProduction', heat: 'heatProduction'};
  const r = attack.resource;

  if (attack.kind === 'production') {
    if (guard('production', r) === 'on') return {loss: 0, gain: 0, what: 'protected', zero: true};
    const have = (p[prodKey[r]] ?? 0) + (r === 'megacredits' ? 5 : 0);
    const n = Math.min(attack.amount, Math.max(0, have));
    // In the final generation production pays once more, after the last action: only plants still turn into VP.
    let loss = n * (U[r + 'Prod'] ?? 0) / U.vp;
    if (j === 0 && r === 'plants') loss = finalGreeneries(p, 0, 0) - finalGreeneries(p, 0, n);
    return {loss, gain: 0, what: `${n} of ${p[prodKey[r]] ?? 0} ${r} production`, zero: n === 0};
  }
  if (attack.kind === 'cardResource') {
    const c = target.card;
    if (!c) return {loss: 0, gain: 0, what: 'no card', zero: true};
    const card = db()[c.name];
    const n = Math.min(attack.amount, c.resources || 0);
    const per = vpPerResource(card);
    let loss;
    if (per !== undefined) loss = j === 0 ? Math.floor((c.resources || 0) * per + 1e-9) - Math.floor(((c.resources || 0) - n) * per + 1e-9) : n * per;
    else loss = n * (V.WEIGHTS.resourceVp[card?.resourceType] ?? V.WEIGHTS.resourceVp.default);
    return {loss, gain: 0, what: `${n} of ${c.resources || 0} on ${c.name}${per !== undefined ? '' : ' (no VP on the card itself)'}`, zero: n === 0};
  }
  // Plants, M€ and anything stolen: taken from stock.
  if (!stockKey[r]) return {loss: 0, gain: 0, what: `unknown resource ${r}`, zero: true};
  if (guard('stock', r) === 'on') return {loss: 0, gain: 0, what: 'protected', zero: true};
  let n = Math.min(attack.amount, p[stockKey[r]] ?? 0);
  if (guard('stock', r) === 'half' || (r === 'plants' && (p.tableau || []).some((c) => c.name === 'Botanical Experience'))) n = Math.ceil(n / 2);
  if (target.stated !== undefined) n = Math.min(target.stated, p[stockKey[r]] ?? 0);
  let loss = n * (r === 'megacredits' ? 1 : U[r] ?? 0) / U.vp;
  let what = `${n} of ${p[stockKey[r]] ?? 0} ${r === 'megacredits' ? 'M€' : r}`;
  if (r === 'plants') {
    const need = plantsPerGreenery(p);
    if (j === 0) loss = finalGreeneries(p, 0, 0) - finalGreeneries(p, n, 0) + (g.oxygenLevel < 14 && Math.floor(p.plants / need) > Math.floor((p.plants - n) / need) ? 1 : 0);
    if (Math.floor(p.plants / need) > Math.floor((p.plants - n) / need)) what += '; breaks a greenery they could place now';
    else if (j === 0 && loss === 0) what += '; no greenery lost';
  }
  let gain = 0;
  if (attack.kind === 'steal' && usWorth) gain = n * (r === 'megacredits' ? 1 : usWorth.U[r] ?? 0) / usWorth.U.vp;
  return {loss, gain, what, zero: n === 0};
}
// Greeneries a player still places in the final generation: from stock now, and from stock plus the last production.
function finalGreeneries(p, plantsTaken, prodTaken) {
  const need = plantsPerGreenery(p);
  return Math.floor(Math.max(0, p.plants - plantsTaken + Math.max(0, p.plantProduction - prodTaken)) / need);
}

/**
 * Which target of an attack changes our finishing position most.
 *
 * `promptTitle` is the prompt's title ("Select player to remove up to 5 plants"); `candidates` are colours,
 * player names, option titles or card names. Returns undefined when the title is not an attack, else
 * {attack, rows: [{label, color, loss, gain, what, gap, before, after, places, helps}], best, worth, canSkip, lines, text}.
 * `loss` is the target's loss in VP; `before` and `after` are the chance we finish ahead of them; `places` is
 * the change in our expected finishing position (in places, summed over all rivals). `worth` is false when no
 * target moves it: then the first line says so and names who the hit would help instead.
 */
function attackAdvice(view, promptTitle, candidates, opts = {}) {
  const attack = parseAttack(promptTitle);
  const me = view.thisPlayer?.color;
  if (!attack || !me) return undefined;
  const f = opts.forecast || forecast(view, opts);
  const us = f.players.find((p) => p.us);
  const usWorth = positionWorth(view, me);
  const s = Math.max(0.5, f.spread * Math.SQRT2);
  const rivals = f.players.filter((p) => !p.us);
  const expected = (shift, gain) => sum(rivals.map((p) => phi((us.projected + gain - (p.projected - (shift[p.color] || 0))) / s)));
  const base = expected({}, 0);
  let canSkip = false;
  const rows = [];
  for (const c of candidates || []) {
    const t = resolveCandidate(view, c);
    if (!t) { canSkip = true; continue; }
    if (t.player.color === me) { rows.push({label: 'us', color: me, self: true}); continue; }
    const x = attackLoss(view, attack, t, usWorth);
    const row = f.players.find((p) => p.color === t.player.color);
    const gap = row.projected - us.projected;
    // Who else gains when this player loses: the rival, other than us, whose race with them is closest.
    const others = rivals.filter((p) => p.color !== row.color).map((p) => ({color: p.color, w: density((p.projected - row.projected) / s)})).sort((a, b) => b.w - a.w);
    rows.push({label: t.label, color: row.color, card: t.card?.name, loss: x.loss, gain: x.gain, what: x.what, zero: x.zero, gap,
      before: phi(-gap / s), after: phi((x.loss + x.gain - gap) / s), places: expected({[row.color]: x.loss}, x.gain) - base, helps: others[0]?.color});
  }
  const targets = rows.filter((r) => !r.self && !r.zero).sort((a, b) => b.places - a.places || b.gap - a.gap);
  const best = targets[0];
  if (!best) return {attack, rows, best: undefined, worth: false, canSkip, lines: [], text: ''};
  const worth = f.reliable ? best.places >= T.worthPlaces : best.loss + best.gain > 0;
  const pct = (x) => `${Math.round(x * 100)}%`;
  const describe = (r) => `${r.label}: loses ~${round1(r.loss)} VP (${r.what})${r.gain ? `, we gain ~${round1(r.gain)}` : ''}` +
    ` | proj ${Math.round(us.projected + r.gap)}, ${Math.round(Math.abs(r.gap))} ${r.gap > 0 ? 'ahead of' : 'behind'} us` +
    (f.reliable ? ` | we finish ahead of them ${pct(r.before)} -> ${pct(r.after)}${r.places < T.worthPlaces && r.helps ? `: nothing for us, it helps ${r.helps}` : ''}` : '');
  const lines = [];
  const what = `${attack.kind === 'production' ? `${attack.amount} ${attack.resource} production` : `${attack.amount} ${attack.resource}`}`;
  if (!f.reliable) {
    const top = [...targets].sort((a, b) => b.loss + b.gain - a.loss - a.gain)[0];
    lines.push(`ATTACK (${what}): too early to say who we are racing; ${top.label} loses most (~${round1(top.loss)} VP).`);
  } else if (worth) {
    lines.push(`ATTACK (${what}): hit ${best.label}. It moves our finish most (${best.loss ? `they lose ~${round1(best.loss)} VP` : ''}${best.gain ? `, we gain ~${round1(best.gain)}` : ''}; ${pct(best.before)} -> ${pct(best.after)} to finish ahead of them).`);
  } else {
    const lead = [...targets].sort((a, b) => b.gap - a.gap)[0];
    const nothing = targets.every((r) => r.loss + r.gain < 0.05);
    lines.push(`ATTACK (${what}): NONE WORTH IT for our place. ` +
      (nothing ? 'No target loses anything that scores.' : `No target is a player we are racing; a hit on ${best.label} mostly helps ${best.helps ?? 'nobody'}.`) +
      (canSkip ? ` Skip it, or if it costs nothing take it from ${lead.label}, the highest placed of them.` : ` It has to go somewhere: ${lead.label} is the highest placed of them.`));
  }
  for (const r of targets) lines.push('  ' + describe(r));
  for (const r of rows.filter((x) => x.zero)) lines.push(`  ${r.label}: nothing to take (${r.what})`);
  return {attack, rows, best, worth, canSkip, lines, text: lines.join('\n')};
}

// ---------------------------------------------------------------------------------------------------------------
// Shapes for the driver

/** The top of the opponents part of `brief`: the race, then one line per rival. */
function briefLines(view, opts = {}) {
  const read = rivalRead(view, opts);
  return ['TABLE READ (who we are racing, and what each rival is built around; `table` prints the arithmetic):',
    ...read.lines.map((l) => '  ' + l)];
}

/**
 * For a draft prompt: the race, the read of the player the rest of the pack goes to, and for each card that is
 * worth something to them what denying it is worth to us. `rows` are value.js `draftLines` entries (optional).
 *
 * Denial: a card worth N M€ net to the receiver, taken away, is worth `share` x N to us, where `share` is the
 * part of our race that is against them. It is added to nothing: compare "us +3, deny +5" with our best card.
 */
function draftLines(view, receiverColor, rows, opts = {}) {
  const read = rivalRead(view, opts);
  const L = [read.lines[0]];
  const r = read.rivals.find((x) => x.color === receiverColor);
  if (!r) return L;
  L.push(`PACK GOES TO ${r.line}`);
  if (!read.forecast.reliable) return L;
  // The out-of-race call comes first: past the measured gap, late in the game, their share of our race is not
  // a reason to spend a pick on them however the shares fall among the rest.
  if (read.forecast.race.out.includes(receiverColor)) { L.push(`DENIAL: none. ${receiverColor} is out of our race; take our own best card.`); return L; }
  const notes = (rows || []).filter((x) => x.them && x.them.net * r.share >= 2)
    .map((x) => `${x.name} ~${Math.round(x.them.net * r.share)} (${Math.round(r.share * 100)}% of their +${Math.round(x.them.net)})`);
  if (notes.length) L.push(`DENIAL, in M€ to us on top of the card's own worth: ${notes.join('; ')}`);
  return L;
}

/** For a pending prompt `wf`: the attack advice when it is an attack (any of the three shapes), else []. */
function promptLines(view, wf, opts = {}) {
  if (!wf) return [];
  const text = (t) => (t == null ? '' : typeof t === 'string' ? t : String(t.message).replace(/\$\{(\d+)\}/g, (_, i) => t.data?.[i]?.value ?? ''));
  let candidates;
  if (wf.type === 'player') candidates = wf.players;
  else if (wf.type === 'or') candidates = (wf.options || []).map((o) => text(o.title));
  else if (wf.type === 'card') candidates = (wf.cards || []).map((c) => c.name);
  else return [];
  // A steal arrives as an untitled list of options ("Steal 2 steel from Ann"): read the attack from an option then.
  let title = text(wf.title);
  if (!parseAttack(title) && wf.type === 'or') title = candidates.find((c) => / from /.test(c) && parseAttack(c)) ?? title;
  const a = attackAdvice(view, title, candidates, opts);
  return a ? a.lines : [];
}

/** Everything, for the `table` command: the race with its arithmetic, then the rival lines. */
function tableText(view, opts = {}) {
  const f = forecast(view, opts);
  const read = rivalRead(view, {...opts, forecast: f});
  return [f.lines[0], ...(f.detail.length ? ['HOW (VP now + the table\'s usual gain from here + the position\'s worth above the table\'s average):', ...f.detail] : []),
    'RIVALS:', ...read.rivals.map((r) => '  ' + r.line)].join('\n');
}

module.exports = {forecast, rivalRead, attackAdvice, briefLines, draftLines, promptLines, tableText, positionWorth, parseAttack, TUNING: T};
