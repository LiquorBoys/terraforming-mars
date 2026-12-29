'use strict';
// End-game conversion solver: for what this seat holds right now, the most VP it can buy this generation and how.
// Pure functions of (view, db, effects): view = GET /api/player, db = Map card name -> client card definition,
// effects = references/card-effects.json (optional; without it cards count only their static VP, sure:false).
//   options(view, db, effects)        every way to turn resources into VP now
//   solve(view, db, effects, opts)    the set and order that maximises VP this generation (exact search)
//   lookahead(view, db, effects, opts) generation before last: spend now or bank
//   endgameText(view, db, effects, opts) the plan in at most fifteen lines
//   priceOfVp(view)                   cheapest M€ per VP from standard projects (all game)
//   stillBuyable(view, db, effects)   at most five lines of certain VP still for sale now (for the pass guard)
//   sellWarnings(view, names)         cards about to be sold that are playable now and worth VP
//   awardVp(view)                     each fundable award: our VP, rivals', price, slots left, verdict
//   stage(view)                       last generation, the one before, or earlier, from this table's history
// Rules are from the engine source (src/server): costs, track bonuses, award ties, placement.

const {tableForecast, stepsLeft, maxima, PACE} = require('./clock.js');

const SP_COST = {'Asteroid:SP': 14, 'Aquifer': 18, 'Greenery': 23, 'City': 25, 'Air Scrapping': 15, 'Build Colony': 17};
const AWARD_COSTS = [8, 14, 20];
const RES = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
const KEY = {megacredits: 'mc', steel: 'st', titanium: 'ti', plants: 'pl', energy: 'en', heat: 'he'};
// SpaceBonus enum (src/common/boards/SpaceBonus.ts) -> standard resource; other bonuses are not counted.
const BONUS = {0: 'titanium', 1: 'steel', 2: 'plants', 4: 'heat', 6: 'megacredits', 9: 'energy'};
// What one unit is worth when ranking placement spots (not used for VP).
const WEIGHT = {megacredits: 1, steel: 2, titanium: 3, plants: 2, energy: 0, heat: 1};
// src/server/colonies/*.ts: trade income by track position, bonus to each colony owner when anyone trades, build bonus.
const COLONY = {
  Luna: {res: 'megacredits', trade: [1, 2, 4, 7, 10, 13, 17], bonus: 2},
  Ceres: {res: 'steel', trade: [1, 2, 3, 4, 6, 8, 10], bonus: 2},
  Io: {res: 'heat', trade: [2, 3, 4, 6, 8, 10, 13], bonus: 2},
  Ganymede: {res: 'plants', trade: [0, 1, 2, 3, 4, 5, 6], bonus: 1},
  Triton: {res: 'titanium', trade: [0, 1, 1, 2, 3, 4, 5], bonus: 1, build: {gain: {titanium: 3}}},
  Miranda: {card: 'Animal', trade: [0, 1, 1, 2, 2, 3, 3], build: {add: [{type: 'Animal', count: 1, to: 'any'}]}},
  Titan: {card: 'Floater', trade: [0, 1, 1, 2, 3, 3, 4], cardBonus: 1, build: {add: [{type: 'Floater', count: 3, to: 'any'}]}},
  Enceladus: {card: 'Microbe', trade: [0, 1, 2, 3, 4, 4, 5], cardBonus: 1, build: {add: [{type: 'Microbe', count: 3, to: 'any'}]}},
  Europa: {build: {oceans: 1}},
};
// Hand-written on-play effects the effects file cannot carry (customLevel "effect"), read from the card classes.
// Only the branch that converts into standard resources or TR is listed.
const EXTRA = {
  'Imported Hydrogen': {stock: {plants: 3}}, // or 3 microbes / 2 animals to another card
  'Large Convoy': {stock: {plants: 5}}, // or 4 animals to another card
  'Local Heat Trapping': {spend: {heat: 5}, stock: {plants: 4}}, // or 2 animals to another card
  'Terraforming Ganymede': {tr: {tag: 'jovian', self: 1}},
  'Atmoscoop': {or: [{title: 'temperature', global: {temperature: 2}}, {title: 'Venus', global: {venus: 2}}]},
};

// ---------- board ----------
const ROWS = [5, 6, 7, 8, 9, 8, 7, 6, 5];
const isCity = (s) => s.tileType === 2 || s.tileType === 3;
const isGreen = (s) => s.tileType === 0;
const isOcean = (s) => s.tileType === 1;

/** Returns the Mars spaces with coordinates and a neighbour lookup; coordinates come from the id when the view has none. */
function grid(view) {
  const xy = {};
  let id = 3;
  ROWS.forEach((n, y) => { for (let i = 0; i < n; i++) xy[String(id++).padStart(2, '0')] = [i + Math.abs(4 - y), y]; });
  const spaces = ((view.game && view.game.spaces) || []).filter((s) => xy[s.id] || (s.x >= 0 && s.y >= 0 && !/^[cm]/.test(String(s.id))))
    .map((s) => { const c = s.x >= 0 && s.y >= 0 ? [s.x, s.y] : xy[s.id]; return {...s, x: c[0], y: c[1]}; });
  const at = new Map(spaces.map((s) => [`${s.x},${s.y}`, s]));
  const nbrs = (s) => {
    const {x, y} = s;
    const d = y < 4 ? [[x, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x, y + 1]] :
      y === 4 ? [[x, y - 1], [x + 1, y - 1], [x, y + 1], [x + 1, y + 1]] : [[x - 1, y - 1], [x, y - 1], [x, y + 1], [x + 1, y + 1]];
    return [[x - 1, y], [x + 1, y], ...d].map(([a, b]) => at.get(`${a},${b}`)).filter(Boolean);
  };
  return {spaces, nbrs};
}

/** Returns the placement spots for greeneries, cities and oceans, best first, with what each one pays. */
function slots(view) {
  const me = view.thisPlayer.color, {spaces, nbrs} = grid(view);
  const free = (s) => s.tileType == null && !s.color;
  const land = spaces.filter((s) => free(s) && s.spaceType === 'land');
  const gain = (s) => {
    const g = {};
    for (const b of s.bonus || []) if (BONUS[b]) g[BONUS[b]] = (g[BONUS[b]] || 0) + 1;
    const oc = nbrs(s).filter(isOcean).length;
    if (oc) g.megacredits = (g.megacredits || 0) + 2 * oc;
    return g;
  };
  const worth = (g) => RES.reduce((t, k) => t + (g[k] || 0) * WEIGHT[k], 0);
  const green = (list) => list.map((s) => {
    const n = nbrs(s);
    return {id: s.id, adj: n.filter((o) => isCity(o) && o.color === me).length, rival: n.filter((o) => isCity(o) && o.color !== me).length, gain: gain(s)};
  }).sort((a, b) => b.adj - a.adj || a.rival - b.rival || worth(b.gain) - worth(a.gain));
  const mine = (s) => nbrs(s).some((o) => o.tileType != null && !isOcean(o) && o.color === me);
  const touching = land.filter(mine);
  const city = land.filter((s) => !nbrs(s).some(isCity)).map((s) => {
    const n = nbrs(s);
    return {id: s.id, green: n.filter(isGreen).length, empty: n.filter((o) => free(o) && o.spaceType === 'land').length, gain: gain(s)};
  }).sort((a, b) => b.green - a.green || b.empty - a.empty || worth(b.gain) - worth(a.gain));
  const openOcean = spaces.filter((s) => free(s) && s.spaceType === 'ocean');
  const ocean = openOcean.map((s) => ({id: s.id, gain: gain(s)})).sort((a, b) => worth(b.gain) - worth(a.gain));
  return {greenery: green(touching.length ? touching : land), greeneryOnOcean: green(openOcean), city, ocean, known: spaces.length > 0};
}

// ---------- reading the view ----------
const title = (o) => (o == null ? '' : typeof o.title === 'string' ? o.title :
  (o.title && o.title.message ? o.title.message.replace(/\$\{(\d+)\}/g, (_, i) => (o.title.data[i] ? o.title.data[i].value : '')) : ''));

/** Returns what the action menu offers, or `has: false` when the pending input is not the action menu. */
function menu(view) {
  const wf = view.waitingFor, m = {has: false};
  if (!wf || wf.type !== 'or' || !Array.isArray(wf.options)) return m;
  const find = (f) => wf.options.find(f);
  const play = find((o) => o.type === 'projectCard' && !/standard project/i.test(title(o)));
  const sp = find((o) => o.type === 'projectCard' && /standard project/i.test(title(o)));
  if (!sp && !play && !find((o) => o.type === 'option' && /^pass/i.test(title(o)))) return m;
  m.has = true;
  m.play = play;
  m.sp = sp;
  const act = find((o) => o.type === 'card' && o.selectBlueCardAction);
  m.actions = new Set(act ? act.cards.filter((c) => !c.isDisabled).map((c) => c.name) : []);
  const plants = find((o) => o.type === 'space' && /convert \d+ plants/i.test(title(o)));
  if (plants) m.plantsNeeded = Number(title(plants).match(/convert (\d+) plants/i)[1]);
  const award = find((o) => o.type === 'or' && /fund an award/i.test(title(o)));
  if (award) { m.awards = new Set(award.options.map(title)); const c = title(award).match(/\((\d+)/); if (c) m.awardCost = Number(c[1]); }
  const trade = find((o) => o.type === 'and' && /trade/i.test(title(o)));
  if (trade) {
    const fee = trade.options.find((o) => o.type === 'or'), col = trade.options.find((o) => o.type === 'colony');
    m.fees = (fee ? fee.options : []).map((o) => { const x = title(o).match(/(\d+)\s*(M€|energy|titanium)/i); return x ? {n: Number(x[1]), res: /M€/.test(x[2]) ? 'megacredits' : x[2].toLowerCase()} : null; }).filter(Boolean);
    m.tradeable = new Set(((col && col.coloniesModel) || []).map((c) => c.name));
  }
  return m;
}

const tagCount = (tags, t) => (Array.isArray(tags) ? (tags.find((x) => x.tag === t) || {}).count || 0 : (tags || {})[t] || 0);

/**
 * Where the game is, by how this table's games have ended (`tableForecast` in clock.js).
 *
 * `last` when the forecast gives this generation at least an even chance of being the last, or when no more steps
 * remain right now than the league always closed in one generation (clock.js PACE.certainAt, 4); `penultimate`
 * when the next one has at least an even chance of being the last or ending it sooner; `earlier` beyond. `left` is
 * the generations expected to remain with this one included, `pLast` the chance this one is the last (1 on the
 * steps-now rule).
 */
function stage(view) {
  const f = tableForecast(view.game, view.players), now = stepsLeft(view.game);
  const byNow = now <= PACE.certainAt;
  const pLast = byNow ? 1 : f.pLast, pByNext = byNow ? 1 : f.cdf[1] ?? 1;
  return {stage: pLast >= 0.5 ? 'last' : pByNext >= 0.5 ? 'penultimate' : 'earlier', left: byNow ? 1 : f.left, pLast, stepsNow: now,
    text: byNow && f.pLast < 0.5 ? `${now} steps left now: this generation ends the game` : `${f.text}; chance this generation is the last ${Math.round(100 * pLast)}%`};
}

/**
 * Every award that can still be funded: what funding it is worth on the standings shown, and whether to.
 *
 * Verdict `fund`: we are alone in first and the lead holds. `wait`: we lead, but thinly (in the last generation:
 * fund it as the last action if still ahead). `never`: a rival gets as much from it as we do, or more.
 * A lead holds when it is at least one swing per generation left (this one included, by this table's history),
 * a swing being 10% of the leading score and at least 1; scores are taken as shown, not projected.
 */
function awardVp(view, opts = {}) {
  const g = view.game, me = view.thisPlayer.color, m = menu(view);
  const funded = (g.awards || []).filter((a) => a.color || a.playerName).length, slotsLeft = 3 - funded;
  if (slotsLeft <= 0 || (view.players || []).length < 2) return [];
  const price = m.awardCost ?? AWARD_COSTS[funded], gens = Math.max(1, Math.round((opts.stage || stage(view)).left));
  const assumes = `a rival gains at most 10% of the leading score (at least 1) on us per generation, ${gens} left by this table's history; scores as shown now`;
  return (g.awards || []).filter((a) => !a.color && !a.playerName && (a.scores || []).length && (!m.awards || m.awards.has(a.name))).map((a) => {
    const now = awardPlaces(a.scores, me), mine = (a.scores.find((s) => s.color === me) || {score: 0}).score;
    const best = a.scores.filter((s) => s.color !== me).sort((x, y) => y.score - x.score)[0];
    const top = Object.entries(now.rivals).sort((x, y) => y[1] - x[1])[0] || [undefined, 0];
    const lead = mine - best.score, need = Math.max(1, Math.ceil(0.1 * Math.max(mine, best.score))) * gens;
    let verdict = 'never', why;
    if (now.mine === 0) why = 'we place nowhere';
    else if (top[1] >= now.mine) why = now.mine === 5 ? `tied with ${top[0]}: it gets 5 too` : `helps ${top[0]} more (+${top[1]} against our +${now.mine})`;
    else if (lead >= need) { verdict = 'fund'; why = `lead of ${lead} over ${best.color} holds (${need} needed)`; }
    else { verdict = 'wait'; why = `lead of ${lead} over ${best.color} is thin (${need} needed)${gens <= 1 ? ': fund it as the last action if still ahead' : ''}`; }
    return {name: a.name, price, slotsLeft, mine: now.mine, rivals: now.rivals, rival: top[0], rivalVp: top[1], net: now.mine - top[1], score: mine, lead, safe: lead >= need, verdict, why, assumes};
  });
}

/** The award verdicts as lines for the driver. */
function awardText(view, opts = {}) {
  const list = awardVp(view, opts);
  if (!list.length) return 'AWARDS: none can be funded';
  const L = [`AWARDS: ${list[0].slotsLeft} slot(s) left, next costs ${list[0].price} M€ (5 VP first, 2 VP second, ties all score)`];
  for (const a of [...list].sort((x, y) => ['fund', 'wait', 'never'].indexOf(x.verdict) - ['fund', 'wait', 'never'].indexOf(y.verdict))) {
    L.push(`  ${a.verdict.toUpperCase()} ${a.name}: us +${a.mine}${Object.entries(a.rivals).map(([c, n]) => `, ${c} +${n}`).join('')}: ${a.why}`);
  }
  L.push(`  assumes: ${list[0].assumes}`);
  return L.join('\n');
}

/** Returns VP for us and for each rival if this award were scored on the standings shown (src/server/game/calculateVictoryPoints.ts). */
function awardPlaces(scores, me) {
  const s = [...scores].sort((a, b) => b.score - a.score), out = {};
  if (s.length < 2) return {mine: 0, rivals: {}};
  const firsts = s.filter((x) => x.score === s[0].score);
  for (const x of firsts) out[x.color] = 5;
  if (firsts.length === 1 && s.length > 2) for (const x of s.slice(1)) if (x.score === s[1].score) out[x.color] = 2;
  const rivals = Object.fromEntries(Object.entries(out).filter(([c]) => c !== me));
  return {mine: out[me] || 0, rivals};
}

// ---------- effects ----------
const normReq = (r) => {
  if (r.type) return r;
  const type = ['oxygen', 'temperature', 'oceans', 'venus', 'tr', 'greeneries', 'cities', 'colonies', 'production', 'floaters'].find((k) => r[k] !== undefined) || (r.tag ? 'tag' : 'other');
  return {type, count: r.count ?? 1, max: !!r.max, all: !!r.all, tag: r.tag, production: r.production};
};

/** Evaluates a countable from the effects file; `ctx.unsure` is set when it cannot be evaluated. */
function count(x, ctx) {
  if (x == null) return 0;
  if (typeof x === 'number') return x;
  if (typeof x === 'object' && x.tag) {
    const n = tagCount(ctx.tags, x.tag) + (ctx.self && ctx.self.includes(x.tag) ? 1 : 0);
    return Math.floor(n / (x.per || 1)) * (x.each || 1);
  }
  ctx.unsure = true;
  return 0;
}

/** Normalises one Effect record into the solver's form. */
function fxOf(e, ctx) {
  const fx = {raise: {}, oceans: 0, greeneries: 0, cities: 0, tr: 0, gain: {}, prod: {}, add: [], spend: {}, notes: []};
  if (!e) return fx;
  for (const k of RES) {
    const g = count((e.stock || {})[k], ctx), p = count((e.production || {})[k], ctx);
    if (g > 0) fx.gain[k] = g; else if (g < 0) fx.spend[k] = -g;
    if (p) fx.prod[k] = p;
  }
  fx.tr = count(e.tr, ctx);
  for (const k of ['temperature', 'oxygen', 'venus']) if ((e.global || {})[k]) fx.raise[k] = e.global[k];
  fx.oceans = e.oceans || 0;
  fx.greeneries = e.greeneries || 0;
  fx.greeneryOn = e.greeneryOn;
  fx.cities = e.cities || 0;
  fx.cityOff = !!(e.citySpace || e.cityOn);
  for (const a of e.addResources || []) fx.add.push({type: a.type, count: count(a.count, ctx), to: a.to, tag: a.tag});
  if (e.spend) {
    for (const k of Object.keys(e.spend)) {
      if (RES.includes(k) || k === 'resourcesHere') fx.spend[k] = (fx.spend[k] || 0) + e.spend[k];
      else if (k === 'canUseSteel' || k === 'canUseTitanium') fx[k] = true;
      else ctx.unknownSpend = true;
    }
  }
  if (e.removeResources) ctx.unknownSpend = true;
  if (e.drawCards) fx.notes.push(`draw ${e.drawCards.keep || e.drawCards.count}`);
  if (e.removeAnyPlants) fx.notes.push(`remove ${e.removeAnyPlants} plants from a rival`);
  if (e.decreaseAnyProduction) fx.notes.push(`-${e.decreaseAnyProduction.count} ${e.decreaseAnyProduction.type} production of a rival`);
  if (e.standardResource || e.tile || (e.other && Object.keys(e.other).length)) ctx.unsure = true;
  return fx;
}

const hasYield = (fx) => fx.tr > 0 || fx.oceans > 0 || fx.greeneries > 0 || fx.cities > 0 || Object.keys(fx.raise).length > 0 ||
  Object.keys(fx.gain).length > 0 || fx.add.length > 0;

// ---------- the problem: options and the starting state ----------
/** Builds the option list and the starting state for the search. */
function build(view, db, effects, opts = {}) {
  const g = view.game, p = view.thisPlayer, me = p.color, m = menu(view), max = maxima(g);
  const def = (n) => (db && db.get && (db.get(n) || db.get(String(n).replace(/:SP$/, '')))) || undefined;
  const eff = (n) => (effects ? effects[n] : undefined);
  const tableau = (p.tableau || []).map((c) => c.name), has = (n) => tableau.includes(n);
  const sl = slots(view);
  const venusOn = !g.gameOptions || !g.gameOptions.expansions || g.gameOptions.expansions.venus !== false;
  const rivals = (view.players || []).filter((o) => o.color !== me);
  const P = {
    sv: p.steelValue ?? 2, tv: p.titaniumValue ?? 3, max, sl, me, menu: m,
    heatAsMc: !!(m.play && m.play.paymentOptions && m.play.paymentOptions.heat) || has('Helion'),
    rebateCard: has('CrediCor') ? 4 : 0, rebateSp20: has('CrediCor') ? 4 : 0, rebateSp: has('Standard Technology') ? 3 : 0,
    leeway: tableau.reduce((t, n) => t + ((eff(n) && eff(n).globalParameterRequirementBonus && !eff(n).globalParameterRequirementBonus.nextCardOnly && eff(n).globalParameterRequirementBonus.steps) || 0), 0),
    plantsNeeded: m.plantsNeeded ?? 8 - tableau.reduce((t, n) => t + ((eff(n) && eff(n).onPlay && eff(n).onPlay.greeneryDiscount) || 0), 0),
    resCards: {}, tagVp: [], options: [], skipped: [], assumes: [],
    rivalWeight: opts.rivalWeight ?? 1, tr0: p.terraformRating,
    prod0: Object.fromEntries(RES.map((k) => [k, p[k === 'megacredits' ? 'megacreditProduction' : k === 'plants' ? 'plantProduction' : `${k}Production`] || 0])),
  };
  P.stage = opts.stage || stage(view);
  P.last = opts.last ?? P.stage.stage === 'last';
  // Cards are sold to fund a purchase only when nothing comes after this generation.
  P.sell = opts.sell ?? P.last;
  // Cards that hold resources, and what the resources are worth.
  const resCard = (name, base, played) => {
    const d = def(name), e = eff(name), vp = (d && d.victoryPoints) ?? (e && e.victoryPoints);
    const type = (d && d.resourceType) || (e && e.resourceType);
    if (!type) return;
    const scored = vp && typeof vp === 'object' && vp.resourcesHere !== undefined;
    P.resCards[name] = {type, per: scored ? vp.per || 1 : Infinity, each: scored ? vp.each || 1 : 0, base: base || 0, played, tags: (d && d.tags) || (e && e.tags) || []};
  };
  for (const c of p.tableau || []) {
    resCard(c.name, c.resources, true);
    const d = def(c.name), vp = d && d.victoryPoints;
    if (vp && typeof vp === 'object' && vp.tag) P.tagVp.push({tag: vp.tag, per: vp.per || 1});
  }

  const add = (o) => {
    o.cost = {megacredits: 0, steel: 0, titanium: 0, heat: 0, plants: 0, energy: 0, ...o.cost};
    o.sideEffects = o.sideEffects || [];
    o.constraints = o.constraints || [];
    o.req = o.req || [];
    o.fx = o.fx || fxOf(null, {});
    o.group = o.group || o.id;
    P.options.push(o);
    return o;
  };
  const side = (fx) => [
    ...Object.entries(fx.prod).map(([k, n]) => `${n > 0 ? '+' : ''}${n} ${k} production`),
    ...Object.entries(fx.gain).map(([k, n]) => `+${n} ${k}`), ...fx.notes];

  // Milestones: 8 M€ for 5 VP while fewer than three are claimed.
  const claimed = (g.milestones || []).filter((x) => x.color || x.playerName).length;
  for (const ms of g.milestones || []) {
    const mine = (ms.scores || []).find((s) => s.color === me);
    if (!ms.color && !ms.playerName && mine && mine.claimable && claimed < 3) add({id: `ms:${ms.name}`, kind: 'milestone', what: `claim ${ms.name}`, cost: {megacredits: 8}, vpFlat: 5, sure: true, constraints: [`${claimed}/3 claimed`]});
  }

  // Conversions.
  add({id: 'conv:plants', kind: 'convert', what: `convert ${P.plantsNeeded} plants -> greenery`, cost: {plants: P.plantsNeeded}, max: 9, sure: true,
    fx: {...fxOf(null, {}), spend: {plants: P.plantsNeeded}, greeneries: 1}});
  add({id: 'conv:heat', kind: 'convert', what: 'convert 8 heat -> temperature', cost: {heat: 8}, max: 9, sure: true,
    fx: {...fxOf(null, {}), spend: {heat: 8}, raise: {temperature: 1}}});

  // Blue-card actions: on the table now, or on a card this plan plays first.
  const actionOptions = (name, needs) => {
    const e = eff(name);
    if (!e || !e.action) return 0;
    const branches = e.action.or ? e.action.or : [e.action];
    let n = 0;
    branches.forEach((b, i) => {
      const ctx = {tags: p.tags}, fx = fxOf(b, ctx);
      if (ctx.unknownSpend || !hasYield(fx)) return;
      const cost = Object.fromEntries(RES.filter((k) => fx.spend[k]).map((k) => [k, fx.spend[k]]));
      const res = fx.spend.resourcesHere ? [`remove ${fx.spend.resourcesHere} ${(e.resourceType || 'resource').toLowerCase()}s`] : [];
      add({id: `act:${name}${branches.length > 1 ? '#' + i : ''}`, group: `act:${name}`, kind: 'action', card: name, needs, what: `action ${name}${b.title ? ': ' + b.title : ''}`,
        cost, fx, payWith: {steel: !!fx.canUseSteel, titanium: !!fx.canUseTitanium}, sideEffects: side(fx), constraints: res,
        sure: !ctx.unsure && e.customLevel !== 'effect' && (m.has || !!needs)});
      n++;
    });
    return n;
  };
  const used = new Set(p.actionsThisGeneration || []);
  const unmodelled = [];
  for (const name of tableau) {
    const d = def(name), e = eff(name);
    if (!((d && d.hasAction) || (e && e.hasAction))) continue;
    if (m.has ? !m.actions.has(name) : used.has(name)) continue;
    if (!actionOptions(name) && m.has) unmodelled.push(name);
  }
  if (unmodelled.length) P.assumes.push(`actions not modelled (check by hand): ${unmodelled.join(', ')}`);

  // Cards in hand.
  const playable = new Map(((m.play && m.play.cards) || []).map((c) => [c.name, c]));
  const bulk = [];
  const cash = p.megacredits + (P.heatAsMc ? p.heat : 0);
  for (const c of view.cardsInHand || []) {
    const name = c.name, d = def(name), e = eff(name), srv = playable.get(name);
    const tags = (d && d.tags) || (e && e.tags) || [], type = (d && d.type) || (e && e.type);
    const cost = (srv && srv.calculatedCost) ?? c.calculatedCost ?? (d && d.cost) ?? (e && e.cost) ?? 0;
    const payWith = {steel: tags.includes('building'), titanium: tags.includes('space'), heat: P.heatAsMc};
    const req = ((e && e.requirements) || (d && d.requirements) || []).map(normReq);
    const st = {...S0(view, P), tags: {...flatTags(p.tags)}};
    const dyn = req.filter((r) => ['oxygen', 'temperature', 'oceans', 'venus', 'tag'].includes(r.type) && !r.all);
    const unmet = dyn.filter((r) => !reqOk(P, st, r));
    const fixed = req.filter((r) => !dyn.includes(r)).map((r) => staticReq(view, P, r));
    const afford = cash + (payWith.steel ? p.steel * P.sv : 0) + (payWith.titanium ? p.titanium * P.tv : 0) >= cost;
    const reqText = req.map((r) => `${r.type === 'tag' ? r.tag + ' tags' : r.type} ${r.max ? '<=' : '>='} ${r.count}`);
    let why = '';
    if (fixed.includes(false)) why = 'requirement not met';
    else if (m.has && (!srv || srv.isDisabled) && !unmet.length && afford) why = 'server refuses it';
    else if (!m.has && fixed.includes(undefined)) why = 'requirement not checked';
    const vp = (d && d.victoryPoints) ?? (e && e.victoryPoints);
    const persistent = type !== 'event';
    const base = e ? (e.onPlay || {}) : null, extra = EXTRA[name];
    const merged = extra && !extra.or ? {...base, ...extra, stock: {...(base && base.stock), ...extra.stock}} : base;
    const branches = extra && extra.or ? extra.or.map((b) => ({...base, ...b})) : merged && merged.or ? merged.or.map((b) => ({...merged, or: undefined, ...b})) : [merged];
    const made = [];
    branches.forEach((b, i) => {
      const ctx = {tags: p.tags, self: persistent ? tags : []}, fx = fxOf(b, ctx);
      if (extra && extra.tr && extra.tr.tag) fx.tr = tagCount(p.tags, extra.tr.tag) + (tags.includes(extra.tr.tag) ? 1 : 0);
      let vpFlat = 0, unsure = !e || (e.customLevel === 'effect' && !extra) || ctx.unsure || ctx.unknownSpend;
      const notes = [];
      if (typeof vp === 'number') vpFlat = vp;
      else if (vp === 'special') { unsure = true; notes.push('VP rule not modelled'); }
      else if (vp && typeof vp === 'object') {
        if (vp.resourcesHere !== undefined || vp.tag) { /* scored in the simulation */ }
        else if (vp.cities !== undefined && vp.all) vpFlat = Math.floor(((view.players || []).reduce((t, o) => t + (o.citiesCount || 0), 0) + fx.cities) / (vp.per || 1));
        else if (vp.colonies !== undefined && vp.all) vpFlat = Math.floor(((g.colonies || []).reduce((t, x) => t + x.colonies.length, 0) + (b && b.colonies && b.colonies.buildColony ? 1 : 0)) / (vp.per || 1));
        else { unsure = true; notes.push('VP rule not modelled'); }
      }
      const o = add({id: `card:${name}${branches.length > 1 ? '#' + i : ''}`, group: `card:${name}`, kind: 'card', card: name,
        what: `play ${name}${b && b.title ? ' (' + b.title + ')' : ''}`, cost: {megacredits: cost}, payWith, printed: (d && d.cost) ?? cost,
        fx, vpFlat, req: dyn, tags: persistent ? tags.filter((t) => t !== 'event') : [], tagVp: vp && typeof vp === 'object' && vp.tag ? {tag: vp.tag, per: vp.per || 1} : undefined,
        sideEffects: [...side(fx), ...notes], constraints: reqText, sure: !unsure && !!srv && !srv.isDisabled, blocked: why || undefined, unmet: unmet.length > 0, afford});
      made.push(o);
    });
    resCard(name, 0, false);
    const acts = !why && persistent ? actionOptions(name, `card:${name}`) : 0;
    made.forEach((o) => { o.hasAct = acts > 0; });
    if (why) { P.skipped.push({id: `card:${name}`, what: name, why}); P.options = P.options.filter((o) => o.group !== `card:${name}`); bulk.push(name); }
  }
  // Selling patents: one M€ a card, for any card this plan does not play.
  const cards = P.options.filter((o) => o.kind === 'card');
  const playsFor = (name) => cards.filter((o) => o.card === name);
  const tagNeeded = new Set(cards.filter((o) => o.unmet).flatMap((o) => o.req.filter((r) => r.type === 'tag' && !r.max).map((r) => r.tag)));
  const keep = [];
  for (const name of [...new Set(cards.map((o) => o.card))]) {
    const plays = playsFor(name);
    const worth = plays.some((o) => o.vpFlat > 0 || o.tagVp || hasYield(o.fx) || o.hasAct || (P.resCards[name] && P.resCards[name].each) ||
      o.tags.some((t) => tagNeeded.has(t) || P.tagVp.some((x) => x.tag === t)));
    if (!worth) {
      const prod = Object.keys(plays[0].fx.prod).length > 0;
      P.skipped.push({id: `card:${name}`, what: name, why: plays[0].vpFlat < 0 ? 'negative VP' : prod ? 'production, no payback' : 'no VP now', prod: plays[0].fx.prod, cost: plays[0].cost.megacredits});
      P.options = P.options.filter((o) => o.group !== `card:${name}`);
      bulk.push(name);
    } else {
      keep.push(name);
      plays.forEach((o) => { o.enables = o.hasAct || o.tags.some((t) => tagNeeded.has(t)); });
    }
  }
  P.bulk = bulk;
  P.keep = keep;

  // Standard projects, at the menu's prices when the menu is there.
  const spCard = (n) => ((m.sp && m.sp.cards) || []).find((c) => c.name === n);
  const sp = (id, name, label, fx, on) => {
    if (!on || (m.sp && !spCard(name))) return;
    const c = spCard(name), cost = (c && c.calculatedCost) ?? SP_COST[name];
    const can = (c && c.standardProjectCanPayWith) || {};
    add({id: `sp:${id}`, kind: 'sp', what: `standard project ${label}`, cost: {megacredits: cost}, printed: SP_COST[name], payWith: {steel: !!can.steel, titanium: !!can.titanium, heat: P.heatAsMc},
      max: 9, fx: {...fxOf(null, {}), ...fx}, sideEffects: side({...fxOf(null, {}), ...fx}), sure: true});
  };
  sp('asteroid', 'Asteroid:SP', 'asteroid', {raise: {temperature: 1}}, true);
  sp('aquifer', 'Aquifer', 'aquifer', {oceans: 1}, true);
  sp('greenery', 'Greenery', 'greenery', {greeneries: 1}, true);
  sp('city', 'City', 'city', {cities: 1, prod: {megacredits: 1}}, true);
  sp('air', 'Air Scrapping', 'air scrapping', {raise: {venus: 1}}, venusOn);

  // Awards: priced by how many are funded; scored on the standings shown.
  const funded = (g.awards || []).filter((a) => a.color || a.playerName).length;
  P.awardCosts = AWARD_COSTS.map((c) => c + (m.awardCost !== undefined && funded < 3 ? m.awardCost - AWARD_COSTS[funded] : 0));
  P.funded = funded;
  P.claimed = claimed;
  for (const a of awardVp(view, {stage: P.last ? {...P.stage, left: 1} : P.stage})) {
    const o = add({id: `aw:${a.name}`, kind: 'award', what: `fund ${a.name}`, cost: {megacredits: P.awardCosts[funded]}, vpFlat: a.mine, rivalVp: a.rivalVp, rival: a.rival,
      rivals: a.rivals, sure: a.safe, verdict: a.verdict, constraints: [`${funded}/3 funded`, `${a.verdict}: ${a.why}`],
      sideEffects: Object.entries(a.rivals).map(([c, n]) => `${c} +${n} VP`)});
    // A thin lead is funded only when nothing later can overturn it: as the last action of the last generation.
    if (a.verdict === 'never' || (a.verdict === 'wait' && !P.last)) {
      P.skipped.push({id: o.id, what: o.what, why: a.verdict === 'never' ? (a.mine === 0 ? 'we place nowhere' : a.mine === 5 ? `tied with ${a.rival}` : `helps ${a.rival} more`) : 'lead too thin'});
      if (a.mine === 0 || a.verdict === 'wait') P.options.pop();
    }
  }

  // Colonies: trades that bring spendable resources or scoring card resources, and builds that do.
  const cols = g.colonies || [];
  const fleets = Math.max(0, (p.fleetSize || 0) - (p.tradesThisGeneration || 0));
  if (cols.length && fleets > 0 && (!m.has || m.tradeable)) {
    const fees = m.fees || [{n: 9, res: 'megacredits'}, {n: 3, res: 'energy'}, {n: 3, res: 'titanium'}];
    for (const c of cols) {
      const t = COLONY[c.name], busy = c.visitor || (c.visitors && c.visitors.length);
      if (!t || !t.trade || busy || c.isActive === false || (m.tradeable && !m.tradeable.has(c.name))) continue;
      const n = t.trade[Math.min(6, c.trackPosition)] || 0, own = c.colonies.filter((x) => x === me).length;
      const fx = fxOf(null, {});
      if (t.res) { const q = n + own * (t.bonus || 0); if (q > 0) fx.gain[t.res] = q; }
      else { const q = n + own * (t.cardBonus || 0); if (q > 0) fx.add.push({type: t.card, count: q, to: 'any'}); }
      if (!hasYield(fx)) continue;
      for (const f of fees) add({id: `trade:${c.name}:${f.res}`, group: `trade:${c.name}`, kind: 'trade', what: `trade with ${c.name} (${f.n} ${f.res === 'megacredits' ? 'M€' : f.res})`,
        cost: {[f.res]: f.n}, fx: {...fx, spend: {[f.res]: f.n}}, sideEffects: side(fx), sure: m.has});
    }
  }
  const colSp = spCard('Build Colony');
  if (cols.length && (!m.sp || (colSp && !colSp.isDisabled))) {
    for (const c of cols) {
      const t = COLONY[c.name];
      if (!t || !t.build || c.isActive === false || c.colonies.length >= 3 || c.colonies.includes(me)) continue;
      const fx = {...fxOf(null, {}), ...t.build};
      add({id: `colony:${c.name}`, kind: 'sp', what: `build colony on ${c.name}`, cost: {megacredits: (colSp && colSp.calculatedCost) ?? SP_COST['Build Colony']}, printed: 17, payWith: {heat: P.heatAsMc},
        fx, sideEffects: side(fx), sure: true});
    }
  }

  const scoring = (type) => Object.values(P.resCards).some((c) => c.type === type && c.each);
  P.options = P.options.filter((o) => !((o.kind === 'trade' || o.id.startsWith('colony:')) && !o.fx.oceans && !Object.keys(o.fx.gain).length && !o.fx.add.some((a) => scoring(a.type))));
  // Indexes for the search state.
  const groups = [...new Set(P.options.map((o) => o.group))];
  P.options.forEach((o, i) => { o.gi = groups.indexOf(o.group); o.i = i; o.payWith = o.payWith || {}; });
  P.options.forEach((o) => { if (o.needs) o.needsGi = groups.indexOf(o.needs); });
  P.groups = groups;
  P.keepGi = keep.map((n) => groups.indexOf(`card:${n}`));
  P.options.forEach((o) => { if (o.kind === 'card' && P.keepGi.includes(o.gi)) o.keepGi = o.gi; });
  P.repeat = P.options.filter((o) => o.max !== undefined).map((o) => o.id);
  P.resNames = Object.keys(P.resCards);
  P.fleets = fleets;
  P.altSteel = P.options.some((o) => o.fx.spend.steel);
  P.altTi = P.options.some((o) => o.fx.spend.titanium);
  // Rivals: the steps their heat and plants already pay for, taken as soon as our turn ends.
  const passed = new Set(g.passedPlayers || []);
  const live = rivals.filter((o) => !passed.has(o.color));
  const rs = opts.rivalSteps || {};
  P.rival = {temperature: rs.temperature ?? live.reduce((t, o) => t + Math.floor((o.heat || 0) / 8), 0), oxygen: rs.oxygen ?? live.reduce((t, o) => t + Math.floor((o.plants || 0) / 8), 0),
    oceans: rs.oceans ?? 0, venus: rs.venus ?? 0};
  P.rivalNext = {temperature: rivals.reduce((t, o) => t + Math.floor((((o.heat || 0) % 8) + (o.heatProduction || 0) + (o.energy || 0)) / 8), 0),
    oxygen: rivals.reduce((t, o) => t + Math.floor((((o.plants || 0) % 8) + (o.plantProduction || 0)) / 8), 0), oceans: 0, venus: 0};
  P.immediate = opts.immediate ?? (m.has ? Math.max(0, 2 - (p.actionsTakenThisRound || 0)) : 0);
  P.maxActions = opts.maxActions;
  P.S0 = S0(view, P);
  if (P.immediate === 0) rivalsAct(P, P.S0);
  for (const o of P.options) { const r = preview(P, o); o.vp = r.vp; o.tr = r.tr; }
  return P;
}

/** Checks a requirement the plan cannot change; undefined when the view does not say. */
function staticReq(view, P, r) {
  const p = view.thisPlayer, all = view.players || [p];
  const cmp = (v) => (r.max ? v <= r.count : v >= r.count);
  if (r.nextTo || r.text) return undefined;
  switch (r.type) {
    case 'cities': return cmp(r.all ? all.reduce((t, o) => t + (o.citiesCount || 0), 0) : p.citiesCount || 0);
    case 'colonies': return cmp(r.all ? ((view.game.colonies || []).reduce((t, c) => t + c.colonies.length, 0)) : p.coloniesCount || 0);
    case 'greeneries': return P.sl.known ? cmp((view.game.spaces || []).filter((s) => isGreen(s) && (r.all || s.color === p.color)).length) : undefined;
    case 'tr': return cmp(p.terraformRating);
    case 'production': return r.production ? cmp(P.prod0[r.production] ?? 0) : undefined;
    case 'floaters': return cmp(Object.values(P.resCards).filter((c) => c.type === 'Floater' && c.played).reduce((t, c) => t + c.base, 0));
    default: return undefined;
  }
}

const flatTags = (tags) => (Array.isArray(tags) ? Object.fromEntries(tags.map((t) => [t.tag, t.count])) : {...(tags || {})});

/** The starting state: resources, tracks, and nothing used yet. */
function S0(view, P) {
  const g = view.game, p = view.thisPlayer;
  return {mc: p.megacredits || 0, st: p.steel || 0, ti: p.titanium || 0, he: p.heat || 0, pl: p.plants || 0, en: p.energy || 0,
    T: g.temperature, O: g.oxygenLevel, W: g.oceans, V: g.venusScaleLevel ?? P.max.venus, imm: P.immediate || 0,
    used: new Array((P.groups || []).length).fill(0), cnt: {}, gi: 0, go: 0, oi: 0, ci: 0, cb: 0, ms: P.claimed || 0, aw: P.funded || 0, fl: P.fleets || 0,
    acts: P.maxActions ?? -1, tags: flatTags(p.tags), res: {}, tv: P.tagVp, prod: {}, trGain: 0, sold: 0};
}

function reqOk(P, S, r) {
  const lee = P.leeway || 0;
  const cmp = (v, slack) => (r.max ? v <= r.count + slack : v >= r.count - slack);
  switch (r.type) {
    case 'oxygen': return cmp(S.O, lee);
    case 'temperature': return cmp(S.T, 2 * lee);
    case 'venus': return cmp(S.V, 2 * lee);
    case 'oceans': return cmp(S.W, lee);
    case 'tag': return cmp((S.tags[r.tag] || 0) + (r.max ? 0 : S.tags.wild || 0), 0);
    default: return true;
  }
}

function rivalsAct(P, S) {
  S.T = Math.min(P.max.temperature, S.T + 2 * P.rival.temperature);
  S.O = Math.min(P.max.oxygen, S.O + P.rival.oxygen);
  S.W = Math.min(P.max.oceans, S.W + P.rival.oceans);
  S.V = Math.min(P.max.venus, S.V + 2 * P.rival.venus);
}

// ---------- applying one option ----------
/** Number of cards worth playing that are still in hand: each can be sold instead. */
const unplayed = (P, S) => P.keepGi.reduce((t, gi) => t + (S.used[gi] ? 0 : 1), 0);
const clone = (S) => ({...S, used: S.used.slice(), cnt: {...S.cnt}, tags: {...S.tags}, res: {...S.res}, prod: {...S.prod}});
const gainTo = (S, R, g) => { for (const k of RES) if (g[k]) { S[KEY[k]] += g[k]; R.gains[k] = (R.gains[k] || 0) + g[k]; } };

function ocean(P, S, R) {
  if (S.W >= P.max.oceans) return;
  S.W++; R.tr++;
  const s = P.sl.ocean[S.oi++];
  if (s) { gainTo(S, R, s.gain); R.where.push(`ocean at ${s.id}`); }
}
function temperature(P, S, R, n) {
  for (let i = 0; i < n && S.T < P.max.temperature; i++) { S.T += 2; R.tr++; if (S.T === 0) ocean(P, S, R); }
}
function oxygen(P, S, R, n) {
  for (let i = 0; i < n && S.O < P.max.oxygen; i++) { S.O++; R.tr++; if (S.O === P.max.o2Bonus) temperature(P, S, R, 1); }
}
function venus(P, S, R, n) {
  for (let i = 0; i < n && S.V < P.max.venus; i++) { const was = S.V; S.V += S.V < 30 ? 2 : 1; R.tr++; if (was < P.max.venusTr && S.V >= P.max.venusTr) R.tr++; }
}
function greenery(P, S, R, on) {
  let s;
  if (on === 'ocean') s = P.sl.greeneryOnOcean[S.go++];
  else {
    const base = P.sl.greenery[S.gi];
    if (S.cb > 0 && (!base || base.adj < 1)) { S.cb--; s = {id: 'by the new city', adj: 1, gain: {}}; } else if (base) { S.gi++; s = base; }
  }
  if (!s && P.sl.known) return false;
  s = s || {id: '?', adj: 0, gain: {}};
  R.vp += 1 + s.adj;
  gainTo(S, R, s.gain);
  R.where.push(`greenery at ${s.id}${s.adj ? ` (+${s.adj} city)` : ''}${s.rival ? ` (gives rival cities +${s.rival})` : ''}`);
  oxygen(P, S, R, 1);
  return true;
}
function city(P, S, R) {
  const s = P.sl.city[S.ci++];
  if (!s) return !P.sl.known;
  R.vp += s.green; S.cb += Math.min(3, s.empty);
  gainTo(S, R, s.gain);
  R.where.push(`city at ${s.id}${s.green ? ` (+${s.green} greenery)` : ''}`);
  return true;
}
const resVp = (c, n) => (c.each ? Math.floor(n / c.per) * c.each : 0);
function addRes(P, S, R, self, a) {
  const live = (n) => P.resCards[n].played || S.used[P.groups.indexOf(`card:${n}`)] === 1;
  let names = a.to === 'self' ? [self] : Object.keys(P.resCards).filter((n) => P.resCards[n].type === a.type && live(n) && (!a.tag || P.resCards[n].tags.includes(a.tag)));
  names = names.filter((n) => P.resCards[n]);
  let best, bestVp = -1;
  for (const n of names) { const c = P.resCards[n], have = c.base + (S.res[n] || 0), d = resVp(c, have + a.count) - resVp(c, have); if (d > bestVp) { best = n; bestVp = d; } }
  if (!best) return;
  S.res[best] = (S.res[best] || 0) + a.count;
  R.vp += bestVp;
  if (a.to !== 'self') R.where.push(`${a.count} ${a.type.toLowerCase()}s on ${best}`);
}

/**
 * Ways to pay `cost` M€, using steel and titanium where the option allows them.
 *
 * A shortfall of up to `sellable` M€ is met by selling that many patents first.
 */
function payVariants(P, S, cost, pw, sellable) {
  const out = new Map();
  const put = (st, ti) => {
    let rest = Math.max(0, cost - st * P.sv - ti * P.tv);
    const mc = Math.min(rest, S.mc); rest -= mc;
    const he = pw.heat ? Math.min(rest, S.he) : 0; rest -= he;
    const sold = Math.min(rest, sellable); rest -= sold;
    if (rest <= 0) out.set(`${st},${ti}`, {megacredits: mc + sold, steel: st, titanium: ti, heat: he, sold});
  };
  if (cost <= 0) return [{megacredits: 0, steel: 0, titanium: 0, heat: 0, sold: 0}];
  const maxSt = pw.steel ? S.st : 0, maxTi = pw.titanium ? S.ti : 0;
  const tis = new Set([Math.min(maxTi, Math.floor(cost / P.tv)), Math.min(maxTi, Math.ceil(cost / P.tv))]);
  if ((pw.steel && maxSt) || P.altTi) tis.add(0);
  for (const ti of tis) {
    const rem = Math.max(0, cost - ti * P.tv);
    const sts = new Set([Math.min(maxSt, Math.floor(rem / P.sv)), Math.min(maxSt, Math.ceil(rem / P.sv))]);
    if (P.altSteel) sts.add(0);
    for (const st of sts) put(st, ti);
  }
  return [...out.values()];
}

/** Applies option `o` to state `S`; returns one result per way of paying, or none when it cannot be done now. */
function apply(P, S, o, free) {
  if (!free) {
    if (S.used[o.gi] || (o.max !== undefined && (S.cnt[o.id] || 0) >= o.max) || S.acts === 0) return [];
    if (o.needsGi !== undefined && S.used[o.needsGi] !== 1) return [];
    if ((o.kind === 'milestone' && S.ms >= 3) || (o.kind === 'award' && S.aw >= 3) || (o.kind === 'trade' && S.fl < 1)) return [];
    if (o.kind === 'card' && o.keepGi !== undefined && S.sold + 1 > P.bulk.length + unplayed(P, S)) return [];
    for (const r of o.req) if (!reqOk(P, S, r)) return [];
  }
  const sp = o.fx.spend, here = o.card && P.resCards[o.card] ? P.resCards[o.card].base + (S.res[o.card] || 0) : 0;
  const price = o.kind === 'award' ? P.awardCosts[S.aw] : o.kind === 'card' || o.kind === 'sp' || o.kind === 'milestone' ? o.cost.megacredits : sp.megacredits || 0;
  if (!free) {
    for (const k of RES) if (k !== 'megacredits' && (sp[k] || 0) > S[KEY[k]]) return [];
    if ((sp.resourcesHere || 0) > here) return [];
  }
  const N = clone(S), R = {o, vp: o.vpFlat || 0, tr: 0, rival: o.rivalVp || 0, gains: {}, where: []};
  for (const k of RES) if (k !== 'megacredits' && sp[k]) N[KEY[k]] -= free ? Math.min(sp[k], N[KEY[k]]) : sp[k];
  if (sp.resourcesHere) { const c = P.resCards[o.card]; R.vp += resVp(c, here - sp.resourcesHere) - resVp(c, here); N.res[o.card] = (N.res[o.card] || 0) - sp.resourcesHere; }
  if (o.max !== undefined) N.cnt[o.id] = (N.cnt[o.id] || 0) + 1; else N.used[o.gi] = o.kind === 'card' ? 1 : 2;
  if (o.kind === 'milestone') N.ms++;
  if (o.kind === 'award') N.aw++;
  if (o.kind === 'trade') N.fl--;
  if (N.acts > 0) N.acts--;
  const fx = o.fx;
  R.tr += fx.tr;
  if (fx.raise.temperature) temperature(P, N, R, fx.raise.temperature);
  if (fx.raise.oxygen) oxygen(P, N, R, fx.raise.oxygen);
  if (fx.raise.venus) venus(P, N, R, fx.raise.venus);
  for (let i = 0; i < fx.oceans; i++) ocean(P, N, R);
  for (let i = 0; i < fx.greeneries; i++) if (!greenery(P, N, R, fx.greeneryOn) && !free) return [];
  if (!fx.cityOff) for (let i = 0; i < fx.cities; i++) if (!city(P, N, R) && !free) return [];
  gainTo(N, R, fx.gain);
  for (const k of Object.keys(fx.prod)) N.prod[k] = (N.prod[k] || 0) + fx.prod[k];
  for (const t of o.tags || []) {
    const n = N.tags[t] || 0;
    for (const x of N.tv) if (x.tag === t) R.vp += Math.floor((n + 1) / x.per) - Math.floor(n / x.per);
    N.tags[t] = n + 1;
  }
  if (o.tagVp) { R.vp += Math.floor((N.tags[o.tagVp.tag] || 0) / o.tagVp.per); N.tv = N.tv.concat([o.tagVp]); }
  for (const a of fx.add) addRes(P, N, R, o.card, a);
  if (o.kind === 'card' && o.printed >= 20) gainTo(N, R, {megacredits: P.rebateCard});
  if (o.kind === 'sp') gainTo(N, R, {megacredits: P.rebateSp + (o.printed >= 20 ? P.rebateSp20 : 0)});
  N.trGain += R.tr;
  if (N.imm > 0 && --N.imm === 0) rivalsAct(P, N);
  if (free) return [{...R, S: N, pay: {megacredits: price, steel: 0, titanium: 0, heat: 0, sold: 0}}];
  // Paid from what we held before the effects (S), so the option's own gains cannot fund it.
  const sellable = P.sell ? P.bulk.length + unplayed(P, N) - S.sold : 0;
  return payVariants(P, S, price, o.payWith, sellable).map((pay) => {
    const M = {...N, mc: N.mc - pay.megacredits + pay.sold, st: N.st - pay.steel, ti: N.ti - pay.titanium, he: N.he - pay.heat, sold: N.sold + pay.sold};
    return {...R, S: M, pay};
  });
}

/** VP and TR the option gives on its own from the starting state, ignoring whether it can be afforded. */
function preview(P, o) {
  const r = apply(P, P.S0, o, true)[0];
  return r ? {vp: r.vp, tr: r.tr} : {vp: 0, tr: 0};
}

/** VP from the greeneries placed after the final production, when this is the last generation. */
function finalGreenery(P, S) {
  if (!P.last) return {n: 0, vp: 0, where: []};
  const n = Math.floor((S.pl + P.prod0.plants + (S.prod.plants || 0)) / P.plantsNeeded);
  const N = {...S, O: P.max.oxygen}, R = {vp: 0, tr: 0, gains: {}, where: []};
  let placed = 0;
  for (let i = 0; i < n; i++) if (greenery(P, N, R)) placed++;
  return {n: placed, vp: R.vp, where: R.where};
}

// ---------- search ----------
const keyOf = (P, S) => [S.sold, S.mc, S.st, S.ti, S.he, S.pl, S.en, S.T, S.O, S.W, S.V, S.imm, S.gi, S.go, S.oi, S.ci, S.cb, S.ms, S.aw, S.fl, S.acts,
  S.used.join(''), P.repeat.map((id) => S.cnt[id] || 0).join(','), P.resNames.map((n) => S.res[n] || 0).join(','), S.prod.plants || 0].join('|');

/** Finds the sequence of options from `S` with the most VP (net of what awards hand rivals), then the most M€ left. */
function search(P, S, opts = {}) {
  const memo = new Map(), cap = opts.maxNodes || 200000, allow = opts.allow || (() => true);
  let nodes = 0, exact = true;
  const enabling = (o) => o.enables;
  const go = (S) => {
    const k = keyOf(P, S), hit = memo.get(k);
    if (hit) return hit;
    let best = {score: finalGreenery(P, S).vp * 1000, step: undefined, next: undefined};
    if (++nodes > cap) { exact = false; return best; }
    for (const o of P.options) {
      if (!allow(o)) continue;
      for (const r of apply(P, S, o)) {
        const got = r.vp + r.tr, gained = Object.keys(r.gains).length > 0;
        if (got <= 0 && !gained && !enabling(o)) continue;
        if (got < 0 && !gained) continue;
        const sub = go(r.S);
        const score = (got - P.rivalWeight * r.rival) * 1000 + (r.S.mc - S.mc) - r.pay.sold + (o.id === 'conv:plants' ? 0.01 : -0.01) + sub.score;
        if (score > best.score + 1e-9) best = {score, step: r, next: sub};
      }
    }
    memo.set(k, best);
    return best;
  };
  const steps = [];
  for (let b = go(S); b && b.step; b = b.next) steps.push(b.step);
  return {steps, end: steps.length ? steps[steps.length - 1].S : S, nodes, exact};
}

const fmtPay = (pay, o) => {
  const bits = [];
  if (pay.megacredits) bits.push(`${pay.megacredits} M€`);
  if (pay.steel) bits.push(`${pay.steel} steel`);
  if (pay.titanium) bits.push(`${pay.titanium} titanium`);
  if (pay.heat) bits.push(`${pay.heat} heat as M€`);
  for (const k of RES) if (k !== 'megacredits' && o.fx.spend[k]) bits.push(`${o.fx.spend[k]} ${k}`);
  return bits.join(' + ');
};

/** Turns search steps into the plan: sales merged into one step, placed before the first step they fund. */
function planOf(P, steps) {
  const plan = [];
  let sale;
  for (const r of steps) {
    const o = r.o;
    if (r.pay.sold) {
      if (!sale) { sale = {id: 'sell', what: 'sell patents', cards: [], pay: {}, vp: 0, tr: 0, gains: {megacredits: 0}, notes: []}; plan.push(sale); }
      sale.gains.megacredits += r.pay.sold;
    }
    plan.push({id: o.id, what: o.what, pay: {...r.pay, ...Object.fromEntries(RES.filter((k) => k !== 'megacredits' && o.fx.spend[k]).map((k) => [k, (r.pay[k] || 0) + o.fx.spend[k]]))},
      paid: fmtPay(r.pay, o), vp: r.vp, tr: r.tr, rivalVp: r.rival || 0, rival: o.rival, gains: r.gains, notes: [...r.where, ...(o.sure ? [] : ['unsure'])], sure: !!o.sure});
  }
  if (sale) {
    const played = new Set(steps.filter((r) => r.o.kind === 'card').map((r) => r.o.card));
    sale.cards = [...P.bulk, ...P.keep.filter((n) => !played.has(n))].slice(0, sale.gains.megacredits);
    sale.what = `sell patents: ${sale.cards.join(', ')}`;
  }
  const thin = (s) => s.id.startsWith('aw:') && !s.sure;
  for (const s of plan) if (thin(s)) s.notes = ['thin lead: fund it last, and only if still ahead'];
  return [...plan.filter((s) => !thin(s)), ...plan.filter(thin)];
}

/** Solves this generation: the plan in order, the VP it buys, what is left, and the price of the dearest VP bought. */
function solve(view, db, effects, opts = {}) {
  const P = build(view, db, effects, opts);
  return finish(P, searchWide(P, P.S0, opts));
}

/**
 * Searches all options; when that is cut short, searches again over only the options with the best VP per M€
 * (everything that costs no M€ stays in) and keeps the better plan, marked as not proven best.
 */
function searchWide(P, S, opts = {}) {
  let found = search(P, S, opts);
  if (found.exact) return found;
  const worth = (f) => f.steps.reduce((t, r) => t + r.vp + r.tr - P.rivalWeight * r.rival, 0) + finalGreenery(P, f.end).vp;
  const paid = P.options.filter((o) => o.cost.megacredits > 0 && !o.enables)
    .map((o) => ({g: o.group, ratio: (o.vp + o.tr - P.rivalWeight * (o.rivalVp || 0)) / o.cost.megacredits})).sort((a, b) => b.ratio - a.ratio);
  for (const k of [10, 7, 5]) {
    const keep = new Set(paid.slice(0, k).map((x) => x.g));
    const f = search(P, S, {...opts, maxNodes: 60000, allow: (o) => !(o.cost.megacredits > 0) || o.enables || keep.has(o.group)});
    if (worth(f) > worth(found)) found = {...f, exact: false, nodes: found.nodes + f.nodes};
    if (f.exact) break;
  }
  return found;
}

function finish(P, found) {
  const plan = planOf(P, found.steps), S = found.end, after = finalGreenery(P, S);
  if (after.n) plan.push({id: 'final:greenery', what: `after the last production: ${after.n} more greenery from plants`, pay: {plants: after.n * P.plantsNeeded}, vp: after.vp, tr: 0, gains: {}, notes: after.where, sure: false});
  const vp = plan.reduce((t, s) => t + s.vp + s.tr, 0);
  const priced = plan.filter((s) => s.vp + s.tr > 0 && (s.pay.megacredits || 0) > 0)
    .map((s) => ({what: s.what, megacredits: s.pay.megacredits - (s.gains.megacredits || 0), vp: s.vp + s.tr}))
    .map((x) => ({...x, perVp: Math.round((x.megacredits / x.vp) * 10) / 10})).sort((a, b) => b.perVp - a.perVp);
  const inPlan = new Set(found.steps.map((r) => r.o.group));
  const skipped = P.skipped.slice();
  const tracks = {temperature: [P.S0.T, P.max.temperature, 'temperature at maximum'], oxygen: [P.S0.O, P.max.oxygen], venus: [P.S0.V, P.max.venus, 'Venus at maximum']};
  for (const o of P.options) {
    if (inPlan.has(o.group) || skipped.some((x) => x.id === o.id || x.id === o.group)) continue;
    if (o.kind === 'card') {
      const price = o.cost.megacredits, got = o.vp + o.tr;
      const funds = P.S0.mc + (o.payWith.steel ? P.S0.st * P.sv : 0) + (o.payWith.titanium ? P.S0.ti * P.tv : 0) + (P.sell ? P.bulk.length + P.keep.length - 1 : 0);
      skipped.push({id: o.group, what: o.card, why: o.req.some((r) => !reqOk(P, S, r)) ? 'requirement not met' : price > funds ? 'cannot afford it' : got <= 0 ? 'no VP now' : `dearer: ${Math.round(price / got)} M€/VP`});
    } else if (o.kind === 'sp' && o.vp + o.tr <= 0) {
      const k = Object.keys(o.fx.raise)[0];
      skipped.push({id: o.id, what: o.what.replace('standard project ', ''), why: k && tracks[k] && tracks[k][0] >= tracks[k][1] ? tracks[k][2] : o.fx.oceans && P.S0.W >= P.max.oceans ? 'oceans at maximum' : 'no VP now'});
    } else if (o.kind === 'award') skipped.push({id: o.id, what: o.what, why: o.cost.megacredits > S.mc ? 'cannot afford it' : `dearer: ${Math.round(o.cost.megacredits / Math.max(1, o.vp))} M€/VP`});
  }
  const unsold = [...P.bulk, ...P.keep.filter((n) => !inPlan.has(`card:${n}`))].slice(S.sold);
  const assumes = P.assumes.slice();
  const rv = Object.entries(P.rival).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`);
  if (rv.length) assumes.push(`rivals take ${rv.join(', ')} step(s) with heat/plants in hand ${P.immediate ? `after our next ${P.immediate} action(s)` : 'before we act'}`);
  return {plan, vp, net: vp - P.rivalWeight * plan.reduce((t, s) => t + (s.rivalVp || 0), 0),
    left: {megacredits: S.mc, steel: S.st, titanium: S.ti, heat: S.he, plants: S.pl, energy: S.en, cards: unsold},
    marginal: priced[0], skipped: skipped.filter((x, i, a) => a.findIndex((y) => y.what === x.what) === i), assumes, exact: found.exact, nodes: found.nodes, tr: S.trGain,
    last: P.last, stage: P.stage};
}

/** Every way to turn resources into VP this generation, as data. */
function options(view, db, effects, opts) {
  return build(view, db, effects, opts).options.map((o) => ({id: o.id, what: o.what, cost: o.cost, payWith: o.payWith, vp: o.vp, tr: o.tr,
    rivalVp: o.rivalVp, sideEffects: o.sideEffects, constraints: o.constraints, sure: !!o.sure, kind: o.kind, max: o.max}));
}

// ---------- the generation before last ----------
/**
 * Compares spending now with banking for the last generation.
 *
 * Assumes exactly one more generation; income = M€ production + TR (including TR bought now) and each other
 * production once; energy left over becomes heat; the hand carries over and new cards are ignored; rivals take
 * the steps their heat and plants pay for, this generation and next, and act first next generation.
 */
function lookahead(view, db, effects, opts = {}) {
  const P = build(view, db, effects, opts);
  const next = (S) => {
    const N = clone(S), prod = (k) => P.prod0[k] + (S.prod[k] || 0);
    N.mc += Math.max(-5, prod('megacredits')) + P.tr0 + S.trGain;
    N.st += prod('steel'); N.ti += prod('titanium'); N.pl += prod('plants');
    N.he += prod('heat') + N.en; N.en = prod('energy');
    N.used = N.used.map((u, i) => (/^(act|trade):/.test(P.groups[i]) ? 0 : u));
    for (const o of P.options) if (o.max !== undefined) delete N.cnt[o.id];
    N.fl = P.fleets; N.imm = 0; N.trGain = 0; N.acts = P.maxActions ?? -1;
    const keep = P.rival; P.rival = P.rivalNext; rivalsAct(P, N); P.rival = keep;
    return N;
  };
  const run = (allow) => {
    P.last = P.sell = false;
    const a = search(P, P.S0, {...opts, allow}), now = finish(P, a);
    P.last = P.sell = true;
    const b = search(P, next(a.end), opts), later = finish(P, b);
    return {now, later, total: now.net + later.net};
  };
  const spend = run(), bank = run((o) => !(o.cost.megacredits > 0));
  const big = opts.big ?? 10;
  const items = spend.now.plan.filter((s) => (s.pay.megacredits || 0) >= big).map((s) => {
    const without = run((o) => o.id !== s.id);
    return {id: s.id, what: s.what, megacredits: s.pay.megacredits, totalNow: spend.total, totalLater: without.total,
      verdict: without.total > spend.total ? 'bank' : without.total === spend.total ? 'either' : 'now'};
  });
  const worth = {megacredits: 1, steel: P.sv, titanium: P.tv, plants: 2, heat: 1, energy: 1};
  const production = P.skipped.filter((x) => x.prod && Object.keys(x.prod).length).map((x) => ({card: x.what, megacredits: x.cost,
    payback: RES.reduce((t, k) => t + (x.prod[k] || 0) * worth[k], 0)}));
  for (const o of P.options) {
    if (o.kind !== 'card' || !Object.keys(o.fx.prod).length || production.some((x) => x.card === o.card)) continue;
    production.push({card: o.card, megacredits: o.cost.megacredits, payback: RES.reduce((t, k) => t + (o.fx.prod[k] || 0) * worth[k], 0), vp: o.vp + o.tr});
  }
  return {spend, bank, items, production, best: bank.total > spend.total ? 'bank' : 'spend',
    assumes: ['one more generation after this one', 'income = M€ production + TR, other production once, leftover energy becomes heat',
      'hand carries over, cards drawn later are ignored', 'rivals take the steps their heat and plants pay for and move first next generation',
      'a production card returns its production once (plants 2 M€, heat and energy 1 M€ each)']};
}

// ---------- text ----------
const stepLine = (s, i) => {
  const got = [s.vp ? `+${s.vp} VP` : '', s.tr ? `+${s.tr} TR` : ''].filter(Boolean).join(' ') || '+0';
  const gains = Object.entries(s.gains || {}).map(([k, n]) => `+${n} ${k === 'megacredits' ? 'M€' : k}`).join(' ');
  const rival = s.rivalVp ? `; ${s.rival} +${s.rivalVp}` : '';
  return `${i + 1}. ${s.what}${s.paid ? ` [${s.paid}]` : ''}: ${got}${rival}${gains ? ` (${gains})` : ''}${s.notes && s.notes.length ? ` | ${s.notes.join(', ')}` : ''}`;
};

/** The plan in at most fifteen lines: steps in order, VP total, M€ left, and what is not worth doing. */
function endgameText(view, db, effects, opts = {}) {
  const r = opts.solved || solve(view, db, effects, opts), g = view.game, L = [];
  L.push(`ENDGAME gen ${g.generation}, taken as ${r.last ? 'the LAST generation' : 'NOT the last generation'} (${r.stage.text}): what we hold buys +${r.vp} VP now` +
    `${r.net !== r.vp ? ` (net ${r.net} after rivals' award VP)` : ''}${r.exact ? '' : ' (search cut short: not proven best)'}`);
  const room = 9, steps = r.plan.map(stepLine);
  if (!steps.length) L.push('nothing here buys VP: pass, or sell patents for the tiebreak');
  L.push(...(steps.length > room ? [...steps.slice(0, room - 1), `${room}+. then: ${r.plan.slice(room - 1).map((s) => s.what).join('; ')}`] : steps));
  const left = r.left, rest = ['steel', 'titanium', 'heat', 'plants', 'energy'].filter((k) => left[k] > 0).map((k) => `${left[k]} ${k}`);
  L.push(`total +${r.vp} VP | left: ${left.megacredits} M€${rest.length ? ', ' + rest.join(', ') : ''}${left.cards.length ? `, ${left.cards.length} card(s) to sell for ${left.cards.length} M€` : ''}` +
    (r.marginal ? ` | dearest VP bought: ${r.marginal.perVp} M€ (${r.marginal.what})` : ''));
  const not = r.skipped.map((x) => `${x.what} (${x.why})`);
  if (not.length) L.push(`NOT: ${not.slice(0, 8).join('; ')}${not.length > 8 ? `; and ${not.length - 8} more` : ''}`);
  if (r.assumes.length) L.push(`assumes: ${r.assumes.join('; ')}`.slice(0, 300));
  return L.slice(0, 15).join('\n');
}

/** The spend-or-bank comparison in a few lines. */
function lookaheadText(view, db, effects, opts = {}) {
  const r = lookahead(view, db, effects, opts), L = [];
  L.push(`LOOKAHEAD (if next generation is the last): spend now then finish = +${r.spend.total} VP (${r.spend.now.net} now + ${r.spend.later.net} next) | bank the M€ = +${r.bank.total} VP -> ${r.best.toUpperCase()}`);
  for (const x of r.items) L.push(`  ${x.what} (${x.megacredits} M€): ${x.verdict === 'bank' ? `BANK it, +${x.totalLater - x.totalNow} VP by waiting` : x.verdict === 'either' ? 'same either way' : `buy now, waiting costs ${x.totalNow - x.totalLater} VP`}`);
  const bad = r.production.filter((x) => !(x.vp > 0));
  if (bad.length) L.push(`  production with one generation to go: ${bad.map((x) => `${x.card} costs ${x.megacredits}, returns ${x.payback}`).join('; ')} -> do not buy`);
  L.push(`  assumes: ${r.assumes.slice(0, 4).join('; ')}`);
  return L.slice(0, 10).join('\n');
}

// ---------- the price of a VP ----------
/** Every standard project and conversion that yields VP now, cheapest M€ per VP first. Conversions cost no M€. */
function vpPrices(view) {
  const g = view.game, p = view.thisPlayer, m = menu(view), max = maxima(g), sl = slots(view);
  const price = (n) => { const c = ((m.sp && m.sp.cards) || []).find((x) => x.name === n); return (c && c.calculatedCost) ?? SP_COST[n]; };
  const refund = (s) => (s ? (s.gain.megacredits || 0) : 0);
  const out = [], gs = sl.greenery[0], o2 = g.oxygenLevel < max.oxygen ? 1 : 0, land = gs || !sl.known;
  const venusOn = g.venusScaleLevel !== undefined && (!g.gameOptions || !g.gameOptions.expansions || g.gameOptions.expansions.venus !== false);
  const put = (what, megacredits, vp, extra) => { if (vp > 0) out.push({what, megacredits, vp, perVp: megacredits / vp, ...extra}); };
  if (g.temperature < max.temperature) put('asteroid', price('Asteroid:SP'), 1);
  if (g.oceans < max.oceans) put('aquifer', price('Aquifer') - refund(sl.ocean[0]), 1);
  if (land) put('greenery', price('Greenery') - refund(gs), 1 + o2 + (gs ? gs.adj : 0));
  if (venusOn && g.venusScaleLevel < max.venus) put('air scrapping', price('Air Scrapping'), 1);
  if (sl.city[0]) put('city', price('City') - refund(sl.city[0]), sl.city[0].green);
  const need = m.plantsNeeded ?? 8;
  if (land && p.plants >= need) put(`${need} plants -> greenery`, 0, 1 + o2 + (gs ? gs.adj : 0), {free: true});
  if (p.heat >= 8 && g.temperature < max.temperature) put('8 heat -> temperature', 0, 1, {free: true});
  return out.sort((a, b) => a.perVp - b.perVp);
}

/**
 * The cheapest M€ per VP this seat can buy now from standard projects.
 *
 * Conversions of plants and heat are left out because they cost no M€ and so do not price one;
 * `vpPrices` lists them. Infinity when no standard project yields a VP.
 */
function priceOfVp(view) {
  const paid = vpPrices(view).filter((x) => !x.free);
  return paid.length ? paid[0].perVp : Infinity;
}

/** Loads the effects file that ships next to the skill, or undefined when it is not there. */
function loadEffects() {
  try { return require('../references/card-effects.json'); } catch { return undefined; }
}

/** Certain VP on sale right now, best first: standard projects, conversions, claimable milestones, playable cards. */
function buyable(view, db, effects) {
  // The tracks as they stand (no rival moves assumed) and nothing funded by selling cards.
  const P = build(view, db, effects, {immediate: 99, sell: false}), out = [];
  const offered = (name) => !P.menu.sp || ((P.menu.sp.cards || []).some((c) => c.name === name && !c.isDisabled));
  const spName = {'sp:asteroid': 'Asteroid:SP', 'sp:aquifer': 'Aquifer', 'sp:greenery': 'Greenery', 'sp:city': 'City', 'sp:air': 'Air Scrapping'};
  for (const o of P.options) {
    if (!o.sure || !['sp', 'convert', 'milestone', 'card'].includes(o.kind) || o.id.startsWith('colony:')) continue;
    if (o.kind === 'sp' && !offered(spName[o.id])) continue;
    const r = apply(P, P.S0, o).sort((a, b) => a.pay.megacredits - b.pay.megacredits)[0];
    if (!r || r.vp + r.tr <= 0) continue;
    // Plants left over become a greenery after the last production anyway: converting now only adds the oxygen step.
    if (o.id === 'conv:plants' && r.tr === 0) continue;
    const paid = fmtPay(r.pay, o);
    out.push({id: o.id, what: o.what, megacredits: r.pay.megacredits, vp: r.vp + r.tr,
      text: `${o.what}: +${r.vp + r.tr} VP for ${paid || 'nothing'}${r.where.length ? ` (${r.where.join(', ')})` : ''}`});
  }
  return out.sort((a, b) => a.megacredits / a.vp - b.megacredits / b.vp || b.vp - a.vp);
}

/**
 * At most five lines of VP this seat can still buy right now with what it holds, best first; empty when none.
 *
 * Only what is certain: standard projects and conversions that raise an open track or score a tile, milestones
 * the server marks claimable, and cards the server marks playable whose effects data is complete. Each line can
 * be afforded on its own, without selling cards; the lines are not a plan and need not all fit together.
 */
function stillBuyable(view, db, effects = loadEffects()) {
  return buyable(view, db, effects).slice(0, 5).map((x) => x.text);
}

/** Warnings for cards about to be sold that can be played right now for VP; empty when there are none. */
function sellWarnings(view, names, db, effects = loadEffects()) {
  const P = build(view, db, effects, {immediate: 99, sell: false}), out = [];
  for (const name of names) {
    const best = P.options.filter((o) => o.kind === 'card' && o.card === name).map((o) => ({o, r: apply(P, P.S0, o)[0]}))
      .filter((x) => x.r && x.r.vp + x.r.tr > 0).sort((a, b) => b.r.vp + b.r.tr - a.r.vp - a.r.tr)[0];
    if (best) out.push(`${name}: playable now for ${fmtPay(best.r.pay, best.o) || 'nothing'} and worth +${best.r.vp + best.r.tr} VP${best.o.sure ? '' : ' (effects not fully modelled)'}: play it, do not sell it`);
  }
  return out;
}

/** Driver entry in the style of clock.js: `T.v` is the view, `T.db` the card data. */
function endgame(T, opts = {}) {
  const effects = loadEffects(), st = stage(T.v);
  if (st.stage === 'earlier' && !opts.force) {
    const p = vpPrices(T.v).filter((x) => !x.free)[0];
    return `ENDGAME: too early to convert (${st.text}). Cheapest VP from a standard project now: ${p ? `${Math.round(p.perVp * 10) / 10} M€ (${p.what})` : 'none'}.`;
  }
  const text = endgameText(T.v, T.db, effects, opts);
  return st.stage === 'penultimate' || opts.lookahead ? `${text}\n${lookaheadText(T.v, T.db, effects, opts)}` : text;
}

module.exports = {options, solve, lookahead, endgameText, lookaheadText, priceOfVp, vpPrices, loadEffects, endgame, awardVp, awardText, awardPlaces,
  stage, stillBuyable, buyable, sellWarnings, menu, slots};
