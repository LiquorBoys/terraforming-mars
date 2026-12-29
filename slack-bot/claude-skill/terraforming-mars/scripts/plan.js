'use strict';
// Plan pricer: the seat's written plan, computed instead of narrated (layer 3 of the thesis model).
// Pure functions of (view, plan, options); no printing, no files, no network. view = GET /api/player.
//   rollout(view, plan, opts)       the seat's own economy stepped to the forecast last generation under `plan`
//   compare(view, plans, opts)      several plans side by side: final VP, by source, where they diverge
//   buyAdvice(view, offered, opts)  the research purchase as an exact knapsack over the subsets of `offered`
//   parsePlans(text, view)          the machine-readable block of the seat's plan file -> [{name, gens, theses}]
//   pricePlan(view, text, args)     the `price-plan` command: {text, records}
//   buyAdviceCommand(view, args)    the `buy-advice` command: {text, advice}
//   forecastRecord(view, result)    one line for the cache's forecasts.jsonl
//   rolloutText, compareText, buyAdviceText   at most fifteen lines each, totals first
//
// What the rollout is: one player's resources, productions, TR, tags, card resources and hand carried through
// each remaining generation (plays in the plan's order, then the production phase). What it is not: a game.
// Rivals are NOT simulated. The global tracks move at the table's recorded pace (PACE below) plus the plan's own
// steps; requirements are checked against the level at the START of a generation plus the plan's own effects.
// A play that cannot be made (requirement, cash) is carried to the next generation and reported with its gap.
//
// Card effects come from references/card-effects.json with the hand-written `effect` of card-overrides.json laid
// over it (value.js `cardOf`, re-stated here because it is not exported). The interpreter below reads the same
// Effect schema as endgame.js `fxOf`/`apply` (not exported either); it differs in carrying production, tags and
// discounts across generations, which a one-generation solver does not need. The last generation's conversion is
// endgame.js `solve` itself, called on a view rebuilt from the rollout's state.

const path = require('path');
const E = require('./endgame.js');
const V = require('./value.js');
const {tableForecast, maxima} = require('./clock.js');

const RES = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
const PROD_KEY = {megacredits: 'megacreditProduction', steel: 'steelProduction', titanium: 'titaniumProduction',
  plants: 'plantProduction', energy: 'energyProduction', heat: 'heatProduction'};
const SHORT = {megacredits: 'M€', steel: 'steel', titanium: 'ti', plants: 'plants', energy: 'energy', heat: 'heat'};
const TRACKS = ['temperature', 'oxygen', 'oceans'];
const SOURCES = ['terraformRating', 'milestones', 'awards', 'greenery', 'city', 'victoryPoints'];
const SOURCE_LABEL = {terraformRating: 'TR', milestones: 'milestones', awards: 'awards', greenery: 'greenery', city: 'city', victoryPoints: 'cards'};

// Share of the terraforming steps still open at the start of a generation that the whole table closes during it,
// by generations left (that one included). Pooled over the 14 recorded games (2026-11-22 to 12-20), every track
// counted on its own board's maxima: 1.00, 0.56, 0.41, 0.20, 0.14, 0.10 with n = 14 each, and 0.05 to 0.09 further
// out (n = 14, 13, 7), taken as 0.07. The table closes fastest at the end; this is that shape and nothing more.
const PACE = [1, 1, 0.56, 0.41, 0.20, 0.14, 0.10, 0.07];
const paceOf = (k) => (k <= 1 ? 1 : PACE[Math.min(k, 7)]);
// Free land a new city is taken to have beside it for our own later greeneries (each scores the city 1 VP).
// The recorded games ended with 2.6 city VP per Mars city (270 VP on 103 cities), rivals' greeneries included.
const ROOM_PER_CITY = 3;
// What the board gives that the rollout cannot place, as means over the 14 recorded games (66 players' final boards):
// rivals' greeneries beside one of our Mars cities (72 on 101 cities); M€ for tiles laid beside oceans (540 M€ on
// 471 tiles); the bonuses printed on the spaces taken (land: 189 plants, 77 steel, 48 titanium on 346 tiles;
// oceans: 117 plants on 125). Whole units are paid as they accumulate. `opts.means: false` leaves them all out.
const MEANS = {rivalGreeneryPerCity: 0.71, tile: {megacredits: 1.15}, land: {plants: 0.55, steel: 0.22, titanium: 0.14}, ocean: {plants: 0.94}};
const AWARD_COSTS = [8, 14, 20];
// src/server/cards/**/standardProjects: printed costs and what each does, in the Effect schema.
const SP = {
  'power plant': {id: 'Power Plant:SP', cost: 11, effect: {production: {energy: 1}}},
  'asteroid': {id: 'Asteroid:SP', cost: 14, effect: {global: {temperature: 1}}},
  'aquifer': {id: 'Aquifer', cost: 18, effect: {oceans: 1}},
  'greenery': {id: 'Greenery', cost: 23, effect: {greeneries: 1}},
  'city': {id: 'City', cost: 25, effect: {cities: 1, production: {megacredits: 1}}},
  'air scrapping': {id: 'Air Scrapping', cost: 15, effect: {global: {venus: 1}}},
  'colony': {id: 'Build Colony', cost: 17, colony: true},
};
const SP_ALIAS = {'ocean': 'aquifer', 'aquifer sp': 'aquifer', 'asteroid:sp': 'asteroid', 'power plant:sp': 'power plant', 'powerplant': 'power plant',
  'air scrap': 'air scrapping', 'venus': 'air scrapping', 'build colony': 'colony', 'greenery sp': 'greenery', 'city sp': 'city', 'temperature': 'asteroid'};
// Colony trade income by track position, the bonus to each colony owner on a trade, and the build bonus
// (src/server/colonies/*.ts). Copied from endgame.js COLONY, which is not exported; colonies missing here pay
// cards or production and are reported as not modelled.
const COLONY = {
  Luna: {res: 'megacredits', trade: [1, 2, 4, 7, 10, 13, 17], bonus: 2},
  Ceres: {res: 'steel', trade: [1, 2, 3, 4, 6, 8, 10], bonus: 2},
  Io: {res: 'heat', trade: [2, 3, 4, 6, 8, 10, 13], bonus: 2},
  Ganymede: {res: 'plants', trade: [0, 1, 2, 3, 4, 5, 6], bonus: 1},
  Triton: {res: 'titanium', trade: [0, 1, 1, 2, 3, 4, 5], bonus: 1, build: {stock: {titanium: 3}}},
  Miranda: {card: 'Animal', trade: [0, 1, 1, 2, 2, 3, 3], build: {addResources: [{type: 'Animal', count: 1, to: 'any'}]}},
  Titan: {card: 'Floater', trade: [0, 1, 1, 2, 3, 3, 4], cardBonus: 1, build: {addResources: [{type: 'Floater', count: 3, to: 'any'}]}},
  Enceladus: {card: 'Microbe', trade: [0, 1, 2, 3, 4, 4, 5], cardBonus: 1, build: {addResources: [{type: 'Microbe', count: 3, to: 'any'}]}},
  Europa: {build: {oceans: 1}},
};

let FX, OV, MA, NAMES;
const effects = () => FX || (FX = require(path.join(__dirname, '..', 'references', 'card-effects.json')));
const overrides = () => { if (!OV) { try { OV = require(path.join(__dirname, '..', 'references', 'card-overrides.json')); } catch { OV = {}; } } return OV; };
const maDefs = () => { if (!MA) { try { MA = require(path.join(__dirname, '..', 'references', 'ma-effects.json')); } catch { MA = {milestones: {}, awards: {}}; } } return MA; };
/** The card record with a hand-written `effect` laid over it (value.js `cardOf`). */
function cardOf(name) {
  const card = effects()[name], o = overrides()[name];
  if (!card || !o || !o.effect) return card;
  return {...card, ...o.effect, hasAction: card.hasAction || !!o.effect.action, patched: true};
}
/** Final-generation M€ that 1 M€ held with j production phases left is worth (value.js `m`, from its WEIGHTS). */
const m = (j) => Math.pow(1 + V.WEIGHTS.reinvestRate, Math.max(0, j - V.WEIGHTS.flatGens));
const round1 = (x) => Math.round(x * 10) / 10;
const signed = (x) => (x >= 0 ? '+' : '') + x;

// ---------------------------------------------------------------------------------------------------------------
// State

// Neighbours on the hex board, from the space ids (endgame.js `grid`, not exported).
const ROWS = [5, 6, 7, 8, 9, 8, 7, 6, 5];
function cityRoomOf(view) {
  const spaces = (view.game && view.game.spaces) || [], me = view.thisPlayer.color;
  if (!spaces.length) return undefined;
  const xy = {};
  let id = 3;
  ROWS.forEach((n, y) => { for (let i = 0; i < n; i++) xy[String(id++).padStart(2, '0')] = [i + Math.abs(4 - y), y]; });
  const at = new Map();
  for (const s of spaces) { const c = s.x >= 0 && s.y >= 0 ? [s.x, s.y] : xy[s.id]; if (c) at.set(`${c[0]},${c[1]}`, s); }
  const free = new Set();
  for (const [k, s] of at) {
    if (!(s.tileType === 2 || s.tileType === 3) || s.color !== me) continue;
    const [x, y] = k.split(',').map(Number);
    const d = y < 4 ? [[x, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x, y + 1]] :
      y === 4 ? [[x, y - 1], [x + 1, y - 1], [x, y + 1], [x + 1, y + 1]] : [[x - 1, y - 1], [x, y - 1], [x, y + 1], [x + 1, y + 1]];
    for (const [a, b] of [[x - 1, y], [x + 1, y], ...d]) {
      const o = at.get(`${a},${b}`);
      if (o && o.tileType == null && !o.color && o.spaceType === 'land') free.add(o.id);
    }
  }
  return free.size;
}

/** Card discounts a set of cards gives (value.js `discountsOf`, not exported). */
function addDiscount(disc, name) {
  const c = cardOf(name);
  if (!c) return;
  for (const x of c.cardDiscount || []) {
    if (!x.tag) disc.all += x.amount; else disc.byTag[x.tag] = (disc.byTag[x.tag] || 0) + x.amount;
  }
  if (name === 'Cutting Edge Technology') disc.requirement += 2;
}

/**
 * The rollout's starting state from a view. `opts.lastGen` overrides the table forecast; without it the rollout
 * runs to the forecast's median last generation (one horizon for a deterministic rollout; `early` prices one sooner).
 */
function initState(view, opts = {}) {
  const g = view.game, p = view.thisPlayer, me = p.color;
  const f = tableForecast(g, view.players);
  const tableau = (p.tableau || []).map((c) => c.name);
  const S = {
    gen: g.generation, gen0: g.generation, lastGen: Math.max(g.generation, Math.round(opts.lastGen ?? f.lastGen)),
    lastGenSource: opts.lastGen !== undefined ? 'given' : f.exact ? 'table' : 'table-now', forecastText: f.text,
    stock: Object.fromEntries(RES.map((k) => [k, p[k] || 0])),
    prod: Object.fromEntries(RES.map((k) => [k, p[PROD_KEY[k]] || 0])),
    tr: p.terraformRating ?? 20, sv: p.steelValue ?? 2, tv: p.titaniumValue ?? 3, cardCost: p.cardCost ?? 3,
    tags: Array.isArray(p.tags) ? Object.fromEntries(p.tags.map((t) => [t.tag, t.count])) : {...(p.tags || {})},
    tableau, res: {}, hand: (view.cardsInHand || []).map((c) => c.name).concat(opts.hand || []),
    G: {temperature: g.temperature ?? -30, oxygen: g.oxygenLevel ?? 0, oceans: g.oceans ?? 0, venus: g.venusScaleLevel ?? 0},
    max: maxima(g), venusOn: g.venusScaleLevel !== undefined && !(g.gameOptions && g.gameOptions.expansions && g.gameOptions.expansions.venus === false),
    own: {temperature: 0, oxygen: 0, oceans: 0, venus: 0}, carry: {temperature: 0, oxygen: 0, oceans: 0, venus: 0},
    disc: {all: p.cardDiscount || 0, byTag: {}, requirement: 0}, reqBonus: 0, plantsNeeded: 8,
    heatAsMc: tableau.includes('Helion'), rebateCard: tableau.includes('CrediCor') ? 4 : 0, rebateSp: tableau.includes('Standard Technology') ? 3 : 0,
    fleets: p.fleetSize ?? ((g.colonies || []).length ? 1 : 0), trades: p.tradesThisGeneration || 0, tradeDiscount: 0,
    col: {}, used: new Set(p.actionsThisGeneration || []),
    cities: p.citiesCount || 0, citiesAll: (view.players || [p]).reduce((t, o) => t + (o.citiesCount || 0), 0), greeneries: 0, greeneriesAll: 0,
    citiesOff: 0, citiesOffAll: 0, othersTags: {}, means: opts.means !== false, bonus: {megacredits: 0, plants: 0, steel: 0, titanium: 0}, cityRival: 0,
    coloniesMine: p.coloniesCount || 0, coloniesAll: (g.colonies || []).reduce((t, c) => t + (c.colonies || []).length, 0),
    claimed: (g.milestones || []).filter((x) => x.color || x.playerName).length, funded: (g.awards || []).filter((x) => x.color || x.playerName).length,
    mine: {milestones: [], awards: []}, vp: {}, baseVp: {}, assumedVp: {}, costOffset: {}, notes: new Set(), me,
  };
  for (const c of p.tableau || []) if (c.resources) S.res[c.name] = c.resources;
  for (const n of tableau) {
    addDiscount(S.disc, n);
    const c = cardOf(n);
    if (!c) continue;
    const b = c.globalParameterRequirementBonus;
    if (b && !b.nextCardOnly && !b.parameter) S.reqBonus += b.steps;
    if (c.onPlay && c.onPlay.greeneryDiscount) S.plantsNeeded -= c.onPlay.greeneryDiscount;
    if (c.onPlay && c.onPlay.colonies && c.onPlay.colonies.tradeDiscount) S.tradeDiscount += c.onPlay.colonies.tradeDiscount;
  }
  for (const c of g.colonies || []) {
    S.col[c.name] = {track: c.trackPosition ?? 1, count: (c.colonies || []).length, mine: (c.colonies || []).filter((x) => x === me).length,
      active: c.isActive !== false, busy: !!(c.visitor || (c.visitors && c.visitors.length))};
  }
  const b = p.victoryPointsBreakdown, board = (g.spaces || []).length > 0;
  // Without the board in the view, our greeneries are the greenery VP so far and every city is taken to be on Mars.
  S.greeneries = board ? g.spaces.filter((s) => s.tileType === 0 && s.color === me).length : (b && b.greenery) || 0;
  S.greeneriesAll = board ? g.spaces.filter((s) => s.tileType === 0).length : S.greeneries;
  if (board) {
    const off = g.spaces.filter((s) => (s.tileType === 2 || s.tileType === 3) && s.spaceType === 'colony');
    S.citiesOffAll = off.length; S.citiesOff = off.filter((s) => s.color === me).length;
  }
  for (const o of view.players || []) {
    if (o.color === me) continue;
    const t = Array.isArray(o.tags) ? Object.fromEntries(o.tags.map((x) => [x.tag, x.count])) : o.tags || {};
    for (const [k, n] of Object.entries(t)) S.othersTags[k] = (S.othersTags[k] || 0) + n;
  }
  const room = cityRoomOf(view);
  S.cityRoom = room ?? ROOM_PER_CITY * S.cities;
  for (const n of tableau) S.baseVp[n] = cardVp(S, n);
  S.vp = b ? {milestones: b.milestones || 0, awards: b.awards || 0, greenery: b.greenery || 0, city: b.city || 0, victoryPoints: b.victoryPoints || 0} :
    {milestones: 0, awards: 0, greenery: S.greeneries, city: 0, victoryPoints: tableau.reduce((t, n) => t + S.baseVp[n], 0)};
  if (!b) S.notes.add('the view carries no VP breakdown: milestones, awards and city VP so far are taken as 0');
  // The server's own price for each hand card, where the view gives one, against this module's reading of it.
  for (const c of view.cardsInHand || []) {
    if (typeof c.calculatedCost === 'number') S.costOffset[c.name] = c.calculatedCost - cardCostOf(S, c.name, cardOf(c.name));
  }
  return S;
}

const cloneS = (S) => ({...S, stock: {...S.stock}, prod: {...S.prod}, tags: {...S.tags}, tableau: S.tableau.slice(), res: {...S.res}, hand: S.hand.slice(),
  G: {...S.G}, own: {...S.own}, carry: {...S.carry}, vp: {...S.vp}, bonus: {...S.bonus}, disc: {all: S.disc.all, byTag: {...S.disc.byTag}, requirement: S.disc.requirement},
  used: new Set(S.used), col: Object.fromEntries(Object.entries(S.col).map(([k, c]) => [k, {...c}])), mine: {milestones: S.mine.milestones.slice(), awards: S.mine.awards.slice()},
  assumedVp: {...S.assumedVp}});

// ---------------------------------------------------------------------------------------------------------------
// Victory points

/** VP a card in play scores in state `S`: flat, per resource on it, per tag, per city or colony on the board. */
function cardVp(S, name) {
  if (S.assumedVp[name] !== undefined) return S.assumedVp[name];
  const c = cardOf(name), vp = c && c.victoryPoints;
  if (vp == null) return 0;
  if (typeof vp === 'number') return vp;
  if (vp === 'special') return 0;
  const each = vp.each ?? 1, per = vp.per ?? 1;
  let n = 0;
  if (vp.resourcesHere !== undefined) n = S.res[name] || 0;
  else if (vp.tag !== undefined) n = S.tags[vp.tag] || 0;
  else if (vp.nextToThis !== undefined) n = 0;
  else if (vp.cities !== undefined) n = vp.all === false ? S.cities : S.citiesAll;
  else if (vp.colonies !== undefined) n = vp.all ? S.coloniesAll : S.coloniesMine;
  return Math.floor(n / per) * each;
}
const cardsVp = (S) => S.tableau.reduce((t, n) => t + cardVp(S, n) - (S.baseVp[n] || 0), S.vp.victoryPoints);
const bySource = (S) => ({terraformRating: S.tr, milestones: S.vp.milestones, awards: S.vp.awards, greenery: S.vp.greenery, city: S.vp.city + Math.round(S.cityRival), victoryPoints: cardsVp(S)});
const totalVp = (S) => SOURCES.reduce((t, k, i, a, b = bySource(S)) => t + b[k], 0);

// ---------------------------------------------------------------------------------------------------------------
// The global tracks

const stepsOpen = (S, t) => (t === 'temperature' ? (S.max.temperature - S.G.temperature) / 2 : t === 'venus' ? Math.ceil((S.max.venus - S.G.venus) / 2) : S.max[t] - S.G[t]);
const standardTracks = (S) => S.max.temperature === 8;

/** The league's mean of what a tile brings from the board (see MEANS), paid in whole units as it accumulates. */
function tileBonus(S, kind) {
  if (!S.means) return;
  for (const [k, x] of Object.entries({...MEANS.tile, ...MEANS[kind]})) {
    S.bonus[k] += x;
    const n = Math.floor(S.bonus[k] + 1e-9);
    S.bonus[k] -= n; S.stock[k] += n;
  }
}
function placeOcean(S) {
  if (S.G.oceans >= S.max.oceans) return false;
  S.G.oceans++; S.tr++; S.own.oceans++;
  tileBonus(S, 'ocean');
  return true;
}
/** Raises a track `n` steps for this seat: +1 TR a step while it is open, with the track's own bonuses. */
function raise(S, track, n) {
  let done = 0;
  for (let i = 0; i < n; i++) {
    if (track === 'temperature') {
      if (S.G.temperature >= S.max.temperature) break;
      const was = S.G.temperature;
      S.G.temperature += 2; S.tr++; S.own.temperature++; done++;
      if (standardTracks(S) && (S.G.temperature === -24 || S.G.temperature === -20)) S.prod.heat++;
      if (was < 0 && S.G.temperature >= 0) placeOcean(S);
    } else if (track === 'oxygen') {
      if (S.G.oxygen >= S.max.oxygen) break;
      S.G.oxygen++; S.tr++; S.own.oxygen++; done++;
      if (S.G.oxygen === S.max.o2Bonus) raise(S, 'temperature', 1);
    } else if (track === 'venus') {
      if (!S.venusOn || S.G.venus >= S.max.venus) break;
      const was = S.G.venus;
      S.G.venus = Math.min(S.max.venus, S.G.venus + 2); S.tr++; S.own.venus++; done++;
      if (was < S.max.venusTr && S.G.venus >= S.max.venusTr) S.tr++;
    }
  }
  return done;
}
function placeGreenery(S) {
  S.vp.greenery++; S.greeneries++; S.greeneriesAll++;
  if (S.cityRoom > 0) { S.cityRoom--; S.vp.city++; }
  tileBonus(S, 'land');
  raise(S, 'oxygen', 1);
}
function placeCity(S, offBoard) {
  S.cities++; S.citiesAll++;
  if (offBoard) { S.citiesOff++; S.citiesOffAll++; return; }
  S.cityRoom += ROOM_PER_CITY;
  if (S.means) S.cityRival += MEANS.rivalGreeneryPerCity;
  tileBonus(S, 'land');
}

/** The rest of the table's steps for the generation just played, at the recorded pace; no TR for this seat. */
function tablePace(S) {
  const k = S.lastGen - S.gen + 1, moved = {};
  for (const t of TRACKS) {
    const left = stepsOpen(S, t) + S.own[t];
    S.carry[t] += paceOf(k) * left;
    const n = Math.min(left, Math.floor(S.carry[t] + 1e-9));
    S.carry[t] -= n;
    const rivals = Math.min(stepsOpen(S, t), Math.max(0, n - S.own[t]));
    if (t === 'temperature') S.G.temperature += 2 * rivals; else S.G[t] += rivals;
    moved[t] = rivals;
  }
  if (S.venusOn && S.G.venus < S.max.venus) {
    S.carry.venus += V.WEIGHTS.venusStepsPerGen ?? 1.2;
    const n = Math.max(0, Math.floor(S.carry.venus + 1e-9) - S.own.venus);
    S.carry.venus -= Math.floor(S.carry.venus + 1e-9);
    S.G.venus = Math.min(S.max.venus, S.G.venus + 2 * n);
  }
  return moved;
}

/** The generation in which the table's pace alone brings `track` to `level` by its start; undefined if never. */
function paceOpens(S, track, level) {
  const N = cloneS(S);
  for (let gen = S.gen; gen < S.lastGen; gen++) {
    N.gen = gen;
    tablePace(N);
    N.own = {temperature: 0, oxygen: 0, oceans: 0, venus: 0};
    if (N.G[track] >= level) return gen + 1;
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Requirements, costs, payment

const UNIT = {oxygen: '%', temperature: ' C', venus: '%', oceans: ' oceans'};
/** What stops the card being played in state `S`: [{text, short, opens}], empty when nothing does. */
function reqGaps(S, c) {
  const gaps = [];
  for (const r of (c && c.requirements) || []) {
    const lee = S.reqBonus;
    if (['oxygen', 'temperature', 'venus', 'oceans'].includes(r.type)) {
      const step = r.type === 'temperature' || r.type === 'venus' ? 2 : 1, now = S.G[r.type], slack = lee * step;
      if (r.type === 'venus' && !S.venusOn) { gaps.push({text: 'Venus is not in this game', never: true}); continue; }
      if (r.max) { if (now > r.count + slack) gaps.push({text: `${r.type} is past ${r.count}${UNIT[r.type]} (now ${now})`, never: true}); continue; }
      if (now >= r.count - slack) continue;
      const short = Math.ceil((r.count - slack - now) / step), opens = paceOpens(S, r.type, r.count - slack);
      gaps.push({text: `${r.type} ${now}${UNIT[r.type]} < ${r.count}${UNIT[r.type]} (${short} step${short > 1 ? 's' : ''} short; ${opens ? `the table's pace opens it in gen ${opens}` : 'the pace does not open it before the last generation'})`, short, opens, track: r.type});
      continue;
    }
    let have;
    if (r.type === 'tag') {
      if (r.all) continue;
      have = (S.tags[r.tag] || 0) + (r.max || r.tag === 'wild' ? 0 : S.tags.wild || 0);
    } else if (r.type === 'production') have = S.prod[r.production];
    else if (r.type === 'tr') have = S.tr;
    else if (r.type === 'cities') have = r.all ? S.citiesAll : S.cities;
    else if (r.type === 'greeneries') have = r.all ? S.greeneriesAll : S.greeneries;
    else if (r.type === 'colonies') have = r.all ? S.coloniesAll : S.coloniesMine;
    else if (r.type === 'floaters') have = S.tableau.reduce((t, n) => t + ((cardOf(n) || {}).resourceType === 'Floater' ? S.res[n] || 0 : 0), 0);
    if (have === undefined) { S.notes.add(`requirement "${r.type}" is not checked`); continue; }
    const what = r.type === 'tag' ? `${r.tag} tag${r.count > 1 ? 's' : ''}` : r.type === 'production' ? `${r.production} production` : r.type;
    if (r.max ? have > r.count : have < r.count) gaps.push({text: r.max ? `more than ${r.count} ${what} (have ${have})` : `needs ${r.count} ${what} (have ${have})`, short: r.max ? undefined : r.count - have, never: !!r.max});
  }
  return gaps;
}

/** M€ to play a card after the discounts in play; the server's own figure where the view gave one. */
function cardCostOf(S, name, c, item) {
  const tags = (item && item.tags) || (c && c.tags) || [];
  let cost = ((item && item.cost) ?? (c && c.cost) ?? 0) - S.disc.all;
  for (const t of new Set(tags)) cost -= S.disc.byTag[t] || 0;
  if (c && (c.requirements || []).length) cost -= S.disc.requirement;
  return Math.max(0, Math.max(0, cost) + (S.costOffset[name] || 0));
}

/**
 * Pays `cost` M€ from state `S`: steel on building tags and titanium on space tags first (as the driver's own
 * automatic payment does), megacredits for the rest, heat as money for Helion; one more unit of a metal is
 * overpaid when the megacredits run short. Returns the payment, or {short} when it cannot be paid.
 */
function payment(S, cost, pw = {}) {
  const out = {megacredits: 0, steel: 0, titanium: 0, heat: 0};
  let rest = cost;
  if (pw.steel) { out.steel = Math.min(S.stock.steel, Math.floor(rest / S.sv)); rest -= out.steel * S.sv; }
  if (pw.titanium) { out.titanium = Math.min(S.stock.titanium, Math.floor(rest / S.tv)); rest -= out.titanium * S.tv; }
  out.megacredits = Math.min(rest, S.stock.megacredits); rest -= out.megacredits;
  if (rest > 0 && pw.heat) { out.heat = Math.min(rest, S.stock.heat); rest -= out.heat; }
  if (rest > 0 && pw.steel) { const n = Math.min(S.stock.steel - out.steel, Math.ceil(rest / S.sv)); out.steel += n; rest -= n * S.sv; }
  if (rest > 0 && pw.titanium) { const n = Math.min(S.stock.titanium - out.titanium, Math.ceil(rest / S.tv)); out.titanium += n; rest -= n * S.tv; }
  if (rest > 0) return {short: rest, have: S.stock.megacredits + (pw.steel ? S.stock.steel * S.sv : 0) + (pw.titanium ? S.stock.titanium * S.tv : 0) + (pw.heat ? S.stock.heat : 0)};
  if (rest < 0) { const back = Math.min(out.megacredits, -rest); out.megacredits -= back; }
  return out;
}
const take = (S, pay) => { for (const k of ['megacredits', 'steel', 'titanium', 'heat']) S.stock[k] -= pay[k] || 0; };
const costEq = (S, pay) => (pay.megacredits || 0) + (pay.steel || 0) * S.sv + (pay.titanium || 0) * S.tv + (pay.heat || 0);
const payText = (pay) => ['megacredits', 'steel', 'titanium', 'heat'].filter((k) => pay[k]).map((k) => (k === 'megacredits' ? `${pay[k]}` : `${pay[k]} ${SHORT[k]}`)).join(' + ') || '0';

// ---------------------------------------------------------------------------------------------------------------
// The Effect interpreter

/**
 * Evaluates a countable of the effects schema in state `S`, as the engine's Counter does (src/server/behavior/
 * Counter.ts): the keys add up; cities and greeneries are everyone's unless `all` is false; tags are ours, plus
 * the rivals' with `all`, or theirs alone with `others`. The card's own tags are already in `S.tags`. Rivals'
 * tags are as the view showed them.
 */
function cnt(S, x, self) {
  if (x == null) return 0;
  if (typeof x === 'number') return x;
  const each = x.each ?? 1, per = x.per ?? 1, mine = x.all === false;
  let n = 0, known = false;
  if (x.cities !== undefined) {
    known = true;
    const all = mine ? S.cities : S.citiesAll, off = mine ? S.citiesOff : S.citiesOffAll;
    n += x.cities.where === 'onmars' ? all - off : x.cities.where === 'offmars' ? off : all;
  }
  if (x.greeneries !== undefined) { known = true; n += mine ? S.greeneries : S.greeneriesAll; }
  if (x.oceans !== undefined && x.nextToThis === undefined) { known = true; n += S.G.oceans; }
  if (x.floaters !== undefined) { known = true; n += S.tableau.reduce((t, c) => t + ((cardOf(c) || {}).resourceType === 'Floater' ? S.res[c] || 0 : 0), 0); }
  if (x.tag !== undefined) {
    known = true;
    for (const tag of [].concat(x.tag)) n += (x.others ? 0 : S.tags[tag] || 0) + (x.all || x.others ? S.othersTags[tag] || 0 : 0);
  }
  if (x.resourcesHere !== undefined) { known = true; n += S.res[self] || 0; }
  if (x.colonies !== undefined) { known = true; n += x.all ? S.coloniesAll : S.coloniesMine; }
  if (!known || x.nextToThis !== undefined) { S.notes.add(`${self}: a count the rollout cannot evaluate is taken as 0`); return 0; }
  return Math.floor(n / per) * each;
}

/** Puts card resources where they score most: on this card, or on the best host of the type in play. */
function addResources(S, self, a) {
  const n = cnt(S, a.count, self);
  if (!n) return;
  if (a.to === 'self') { S.res[self] = (S.res[self] || 0) + n; return; }
  const hosts = S.tableau.filter((c) => { const d = cardOf(c); return d && d.resourceType && (!a.type || d.resourceType === a.type) && (!a.tag || (d.tags || []).includes(a.tag)); });
  // Most VP gained now; between equals, the host that scores most per resource.
  let best, gain = -1;
  for (const h of hosts) {
    const before = cardVp(S, h), vp = cardOf(h).victoryPoints;
    S.res[h] = (S.res[h] || 0) + n;
    const d = cardVp(S, h) - before + (vp && vp.resourcesHere !== undefined ? 0.01 * (vp.each ?? 1) / (vp.per ?? 1) : 0);
    S.res[h] -= n;
    if (d > gain) { best = h; gain = d; }
  }
  if (best) S.res[best] = (S.res[best] || 0) + n;
}

/**
 * Applies one Effect record to `S` in place. Returns undefined, or a phrase saying why it cannot be done
 * (a production to give up, a resource to spend). `isAction` marks a blue-card action, whose removals are costs.
 */
function applyEffect(S, e, self, isAction) {
  if (!e) return undefined;
  const sp = e.spend || {};
  for (const k of Object.keys(sp)) {
    if (k === 'canUseSteel' || k === 'canUseTitanium') continue;
    if (k === 'megacredits') {
      const pay = payment(S, sp[k], {steel: !!sp.canUseSteel, titanium: !!sp.canUseTitanium, heat: S.heatAsMc});
      if (pay.short) return `costs ${sp[k]} M€, ${pay.short} short`;
      take(S, pay); S.lastPay = pay;
    } else if (RES.includes(k)) {
      if (S.stock[k] < sp[k]) return `needs ${sp[k]} ${k} (have ${S.stock[k]})`;
      S.stock[k] -= sp[k];
    } else if (k === 'resourcesHere') {
      if ((S.res[self] || 0) < sp[k]) return `needs ${sp[k]} resource${sp[k] > 1 ? 's' : ''} on it (has ${S.res[self] || 0})`;
      S.res[self] -= sp[k];
    } else if (k === 'cards') S.notes.add(`${self}: the card(s) it discards are not taken from the hand`);
    else return `its cost (${k}) is not modelled`;
  }
  if (e.removeResources && isAction) {
    const r = e.removeResources;
    if (r.source !== 'self') return 'its cost (resources from another card) is not modelled';
    if ((S.res[self] || 0) < r.count) return `needs ${r.count} resource${r.count > 1 ? 's' : ''} on it (has ${S.res[self] || 0})`;
    S.res[self] -= r.count;
  }
  for (const k of RES) {
    const d = cnt(S, (e.production || {})[k], self);
    if (d < 0 && S.prod[k] + (k === 'megacredits' ? 5 : 0) < -d) return `needs ${-d} ${k} production to give up (have ${S.prod[k]})`;
    S.prod[k] += d;
  }
  for (const k of RES) {
    const d = cnt(S, (e.stock || {})[k], self);
    if (d < 0 && S.stock[k] < -d) return `needs ${-d} ${k} (have ${S.stock[k]})`;
    S.stock[k] += d;
  }
  S.tr += cnt(S, e.tr, self);
  for (const t of ['temperature', 'oxygen', 'venus']) if ((e.global || {})[t]) raise(S, t, e.global[t]);
  for (let i = 0; i < (e.oceans || 0); i++) placeOcean(S);
  for (let i = 0; i < (e.greeneries || 0); i++) placeGreenery(S);
  for (let i = 0; i < (e.cities || 0); i++) placeCity(S, !!e.citySpace);
  if (e.tile && (e.tile.type === 'CAPITAL' || e.tile.type === 'OCEAN_CITY')) placeCity(S, false);
  for (const a of e.addResources || []) addResources(S, self, a);
  if (e.steelValue) S.sv += e.steelValue;
  if (e.titaniumValue) S.tv += e.titaniumValue;
  if (e.greeneryDiscount) S.plantsNeeded -= e.greeneryDiscount;
  if (e.colonies) {
    if (e.colonies.addTradeFleet) S.fleets += e.colonies.addTradeFleet;
    if (e.colonies.tradeDiscount) S.tradeDiscount += e.colonies.tradeDiscount;
    if (e.colonies.buildColony) { S.coloniesMine++; S.coloniesAll++; S.notes.add(`${self}: the colony it builds is counted but not placed on a tile (no build bonus, no trade bonus)`); }
  }
  if (e.drawCards) S.notes.add('cards drawn by effects are not modelled');
  if (e.standardResource || (e.tile && !['CAPITAL', 'OCEAN_CITY'].includes(e.tile.type))) S.notes.add(`${self}: part of its effect is not modelled`);
  return undefined;
}

// What a state is worth when two branches of an "or" are compared: VP at 12 M€, stock at face, production for the phases left.
function branchScore(S) {
  const j = S.lastGen - S.gen;
  return 12 * totalVp(S) + S.stock.megacredits + S.stock.steel * S.sv + S.stock.titanium * S.tv + 1.5 * S.stock.plants + S.stock.heat + S.stock.energy +
    j * (S.prod.megacredits + S.prod.steel * S.sv + S.prod.titanium * S.tv + 1.5 * S.prod.plants + S.prod.heat + S.prod.energy) +
    1.5 * Object.values(S.res).reduce((t, n) => t + n, 0);
}

/** Applies an effect that may be an "or": the branch the plan names, or the one that leaves the best state. */
function applyBest(S, e, self, isAction, want) {
  if (!e) return {S};
  const branches = e.or ? e.or.map((b) => ({...e, or: undefined, ...b})) : [e];
  let best, why;
  branches.forEach((b, i) => {
    if (want !== undefined && want !== null && !(String(want) === String(i + 1) || (b.title || '').toLowerCase().includes(String(want).toLowerCase()))) return;
    const N = cloneS(S), no = applyEffect(N, b, self, isAction);
    if (no) { why = why || no; return; }
    const score = branchScore(N);
    if (!best || score > best.score) best = {S: N, score, title: b.title};
  });
  return best || {why: why || 'no such option on the card'};
}

// ---------------------------------------------------------------------------------------------------------------
// One play

const fail = (why, extra) => ({ok: false, why, ...extra});
const label = (item) => (item.kind === 'card' ? item.name : item.kind === 'sp' ? `sp ${SP[item.name] ? SP[item.name].id.replace(':SP', '') : item.name}${item.colony ? ' ' + item.colony : ''}` :
  item.kind === 'convert' ? `convert ${item.name}` : item.kind === 'buy' ? `buy ${item.n} card${item.n > 1 ? 's' : ''}` : item.kind === 'sell' ? `sell ${item.n}` : `${item.kind} ${item.name}`);

function playCard(S, item) {
  const name = item.name, c = cardOf(name);
  if (!c && item.cost === undefined) return fail(`unknown card (write it as "${name} cost 20 [building]")`, {never: true});
  if (S.tableau.includes(name)) return fail('already in play', {never: true});
  const gaps = reqGaps(S, c);
  if (gaps.length) return fail(gaps.map((x) => x.text).join('; '), {gaps, never: gaps.some((x) => x.never)});
  const tags = item.tags || (c && c.tags) || [], type = (c && c.type) || 'automated';
  const held = S.hand.includes(name) || item.held, buy = held || !['automated', 'active', 'event'].includes(type) ? 0 : S.cardCost;
  const cost = cardCostOf(S, name, c, item);
  if (S.stock.megacredits < buy) return fail(`not in hand: ${buy} M€ to buy it first, have ${S.stock.megacredits}`, {short: buy - S.stock.megacredits});
  let N = cloneS(S);
  N.stock.megacredits -= buy;
  const pay = payment(N, cost, {steel: tags.includes('building'), titanium: tags.includes('space'), heat: N.heatAsMc});
  if (pay.short) return fail(`costs ${cost}${buy ? ` + ${buy} to buy` : ''}, have ${pay.have}${tags.includes('building') || tags.includes('space') ? ' with the metals it takes' : ' M€'}: ${pay.short} short`, {short: pay.short});
  take(N, pay);
  N.hand = N.hand.filter((n) => n !== name);
  N.tableau.push(name);
  if (type === 'event') N.tags.event = (N.tags.event || 0) + 1; else for (const t of tags) N.tags[t] = (N.tags[t] || 0) + 1;
  if (!c) { N.assumedVp[name] = item.vp || 0; N.tr += item.tr || 0; N.notes.add(`${name}: a card not yet seen, priced as written (cost ${item.cost}, ${item.vp || 0} VP)`); }
  else {
    addDiscount(N.disc, name);
    const b = c.globalParameterRequirementBonus;
    if (b && !b.nextCardOnly && !b.parameter) N.reqBonus += b.steps;
    const r = applyBest(N, c.onPlay, name, false, item.branch);
    if (!r.S) return fail(r.why);
    N = r.S;
    if (c.customLevel === 'effect' && !c.patched) N.notes.add(`${name}: hand-written card, only its printed production, resources and VP are counted`);
    if (item.colony && N.col[item.colony]) { const col = N.col[item.colony]; col.count++; col.mine++; col.track = Math.max(col.track, col.count); if (COLONY[item.colony] && COLONY[item.colony].build) applyEffect(N, COLONY[item.colony].build, name); }
    if (c.victoryPoints === 'special' || (c.victoryPoints && c.victoryPoints.nextToThis !== undefined)) N.notes.add(`${name}: its VP rule is not modelled (counted as 0)`);
  }
  if (name === 'Standard Technology') N.rebateSp = 3;
  if (((c && c.cost) ?? item.cost ?? 0) >= 20) N.stock.megacredits += N.rebateCard;
  return {ok: true, S: N, pay: {...pay, megacredits: pay.megacredits + buy}, bought: buy > 0};
}

function playSp(S, item) {
  const sp = SP[item.name];
  if (!sp) return fail('unknown standard project', {never: true});
  if (sp.id === 'Air Scrapping' && !S.venusOn) return fail('Venus is not in this game', {never: true});
  const pay = payment(S, sp.cost, {heat: S.heatAsMc});
  if (pay.short) return fail(`costs ${sp.cost}, have ${pay.have} M€: ${pay.short} short`, {short: pay.short});
  const N = cloneS(S), before = totalVp(S);
  take(N, pay);
  if (sp.colony) {
    const col = N.col[item.colony], def = COLONY[item.colony];
    if (!col) return fail(`no colony tile "${item.colony || '?'}" in this game`, {never: true});
    if (col.count >= 3 || col.mine > 0) return fail(col.mine ? 'we already have a colony there' : 'the tile is full', {never: true});
    col.count++; col.mine++; col.track = Math.max(col.track, col.count); N.coloniesMine++; N.coloniesAll++;
    if (def && def.build) applyEffect(N, def.build, 'Build Colony');
    else N.notes.add(`colony ${item.colony}: its build bonus is not modelled`);
  } else {
    const no = applyEffect(N, sp.effect, sp.id);
    if (no) return fail(no);
    if (totalVp(N) === before && !sp.effect.production) return fail(`buys nothing: the ${Object.keys(sp.effect.global || {oceans: 1})[0]} track is at its maximum`, {never: true});
  }
  N.stock.megacredits += N.rebateSp + (sp.cost >= 20 ? N.rebateCard : 0);
  return {ok: true, S: N, pay};
}

function useAction(S, item) {
  const name = item.name, c = cardOf(name);
  if (!S.tableau.includes(name)) return fail('the card is not in play');
  if (S.used.has(name)) return fail('already used this generation');
  if (!c || !c.action) return fail('its action is hand-written and not modelled', {never: true});
  S.lastPay = undefined;
  const r = applyBest(S, c.action, name, true, item.branch);
  if (!r.S) return fail(r.why);
  r.S.used.add(name);
  const pay = r.S.lastPay || {megacredits: 0};
  r.S.lastPay = undefined;
  return {ok: true, S: r.S, pay, note: r.title};
}

function convert(S, item) {
  const N = cloneS(S);
  if (item.name === 'plants') {
    if (S.stock.plants < S.plantsNeeded) return fail(`needs ${S.plantsNeeded} plants (have ${S.stock.plants})`, {short: S.plantsNeeded - S.stock.plants});
    N.stock.plants -= S.plantsNeeded;
    placeGreenery(N);
    return {ok: true, S: N, pay: {megacredits: 0}};
  }
  if (S.stock.heat < 8) return fail(`needs 8 heat (have ${S.stock.heat})`, {short: 8 - S.stock.heat});
  if (S.G.temperature >= S.max.temperature) return fail('the temperature is at its maximum', {never: true});
  N.stock.heat -= 8;
  raise(N, 'temperature', 1);
  return {ok: true, S: N, pay: {megacredits: 0}};
}

function trade(S, item) {
  const col = S.col[item.name], def = COLONY[item.name];
  if (!col || !col.active) return fail('no such colony tile in play', {never: true});
  if (S.fleets - S.trades < 1) return fail('no trade fleet left this generation');
  if (col.busy) return fail('another fleet is on that colony this generation');
  const fees = [{res: 'energy', n: 3}, {res: 'titanium', n: 3}, {res: 'megacredits', n: 9}].map((f) => ({...f, n: Math.max(0, f.n - S.tradeDiscount)}));
  const fee = item.fee ? fees.find((f) => f.res === item.fee) : fees.find((f) => S.stock[f.res] >= f.n);
  if (!fee || S.stock[fee.res] < fee.n) return fail(`cannot pay the fee (${fee ? `${fee.n} ${fee.res}` : '3 energy, 3 titanium or 9 M€'})`, {short: fee ? fee.n - S.stock[fee.res] : undefined});
  const N = cloneS(S), c = N.col[item.name], q = def && def.trade ? def.trade[Math.min(6, c.track)] || 0 : 0;
  N.stock[fee.res] -= fee.n;
  N.trades++; c.busy = true;
  if (!def || !def.trade) N.notes.add(`trade with ${item.name}: the fee is paid, what it brings (cards or production) is not counted`);
  else if (def.res) N.stock[def.res] += q + c.mine * (def.bonus || 0);
  else addResources(N, 'trade', {type: def.card, count: q + c.mine * (def.cardBonus || 0), to: 'any'});
  c.track = c.count;
  return {ok: true, S: N, pay: {[fee.res]: fee.n}, feeEq: fee.res === 'megacredits' ? fee.n : fee.res === 'titanium' ? fee.n * S.tv : fee.n};
}

/** Whether this seat meets a milestone in state `S`: true, false, or undefined when the rollout cannot tell. */
function milestoneMet(S, view, name) {
  const def = maDefs().milestones[name] || {};
  if (def.threshold != null && def.tags && def.tags.length) return def.tags.reduce((t, tag) => t + (S.tags[tag] || 0), 0) >= def.threshold;
  const n = name.toLowerCase();
  if (n === 'mayor') return S.cities >= 3;
  if (n === 'gardener') return S.greeneries >= 3;
  if (n === 'terraformer') return S.tr >= 35;
  const ms = ((view.game.milestones || []).find((x) => x.name === name) || {}).scores || [];
  const mine = ms.find((s) => s.color === S.me);
  if (mine && mine.claimable && S.gen === S.gen0) return true;
  return undefined;
}

function claim(S, item, view) {
  const ms = (view.game.milestones || []).find((x) => x.name.toLowerCase() === item.name.toLowerCase());
  if (!ms) return fail('no such milestone in this game', {never: true});
  if (ms.color || ms.playerName || S.mine.milestones.includes(ms.name)) return fail('already claimed', {never: true});
  if (S.claimed >= 3) return fail('three milestones are already claimed', {never: true});
  const met = milestoneMet(S, view, ms.name);
  if (met === false) return fail('its threshold is not met at that point of the plan');
  const pay = payment(S, 8, {heat: S.heatAsMc});
  if (pay.short) return fail(`costs 8, have ${pay.have} M€`, {short: pay.short});
  const N = cloneS(S);
  take(N, pay);
  N.claimed++; N.vp.milestones += 5; N.mine.milestones.push(ms.name);
  if (met === undefined) N.notes.add(`${ms.name}: the rollout cannot check its threshold; the 5 VP assume it is met`);
  if (S.gen > S.gen0) N.notes.add(`${ms.name}: claimed in gen ${S.gen} only if no rival takes it or the third slot first`);
  return {ok: true, S: N, pay};
}

function fund(S, item, view) {
  const aw = (view.game.awards || []).find((x) => x.name.toLowerCase() === item.name.toLowerCase());
  if (!aw) return fail('no such award in this game', {never: true});
  if (aw.color || aw.playerName || S.mine.awards.includes(aw.name)) return fail('already funded', {never: true});
  if (S.funded >= 3) return fail('three awards are already funded', {never: true});
  const price = AWARD_COSTS[S.funded], pay = payment(S, price, {heat: S.heatAsMc});
  if (pay.short) return fail(`costs ${price}, have ${pay.have} M€`, {short: pay.short});
  const N = cloneS(S), place = E.awardPlaces(aw.scores || [], S.me);
  take(N, pay);
  N.funded++; N.vp.awards += place.mine; N.mine.awards.push(aw.name);
  N.notes.add(`${aw.name}: ${place.mine} VP on the standings shown now, not projected`);
  return {ok: true, S: N, pay};
}

/** Tries one plan item in state `S`: {ok, S, pay} with the new state, or {ok: false, why}. Never mutates `S`. */
function tryPlay(S, item, view) {
  switch (item.kind) {
    case 'card': return playCard(S, item);
    case 'sp': return playSp(S, item);
    case 'action': return useAction(S, item);
    case 'convert': return convert(S, item);
    case 'trade': return trade(S, item);
    case 'claim': return claim(S, item, view);
    case 'fund': return fund(S, item, view);
    case 'buy': {
      const cost = item.n * S.cardCost;
      if (S.stock.megacredits < cost) return fail(`costs ${cost}, have ${S.stock.megacredits} M€`, {short: cost - S.stock.megacredits, never: true});
      const N = cloneS(S);
      N.stock.megacredits -= cost;
      return {ok: true, S: N, pay: {megacredits: cost}};
    }
    case 'sell': { const N = cloneS(S); N.stock.megacredits += item.n; return {ok: true, S: N, pay: {megacredits: -item.n}}; }
    default: return fail(`not understood: "${item.raw || item.name}"`, {never: true});
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The plan

const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
function nameIndex() {
  if (NAMES) return NAMES;
  NAMES = {byNorm: new Map(), project: []};
  for (const [n, c] of Object.entries(effects())) {
    if (!NAMES.byNorm.has(norm(n)) || V.FRIENDS_MODULES.includes(c.module)) NAMES.byNorm.set(norm(n), n);
    if (V.FRIENDS_MODULES.includes(c.module)) NAMES.project.push(n);
  }
  return NAMES;
}
/** The card a plan means by `text`: exact, then initials or a unique part of a card we hold, then a unique part of any card. */
function resolveCard(text, known = []) {
  const idx = nameIndex(), q = norm(text);
  if (!q) return undefined;
  if (idx.byNorm.has(q)) return idx.byNorm.get(q);
  const initials = (n) => n.split(/[^A-Za-z0-9]+/).filter(Boolean).map((w) => w[0]).join('').toLowerCase();
  for (const pool of [known, idx.project]) {
    const hits = pool.filter((n) => norm(n).startsWith(q) || (q.length >= 4 && norm(n).includes(q)) || (pool === known && q.length >= 2 && initials(n) === q));
    if (hits.length === 1) return hits[0];
    const exact = hits.filter((n) => norm(n).startsWith(q));
    if (exact.length === 1) return exact[0];
  }
  return undefined;
}

/**
 * One play as written in a plan ("Sponsors", "sp city x2", "action Birds", "trade Luna (energy)", "claim Builder",
 * "fund Banker", "convert plants", "buy 2", "Big Rock cost 27 [space] vp 2") -> the items it stands for.
 * `ctx.known` is the cards in hand and in play, used to settle short names. Unknown text comes back as kind 'unknown'.
 */
function parseItem(text, ctx = {}) {
  const raw = String(text).trim().replace(/^[-*•\s]+/, '').replace(/[.\s]+$/, '');
  if (!raw) return [];
  let s = raw, n = 1;
  const rep = /^(\d+)\s*[x×]\s+(.*)$/i.exec(s) || /^(.*?)\s*[x×]\s*(\d+)$/i.exec(s);
  if (rep) { if (/^\d+$/.test(rep[1])) { n = Number(rep[1]); s = rep[2]; } else { n = Number(rep[2]); s = rep[1]; } }
  const fee = /^trade\b/i.test(s) ? (/\benergy\b/i.test(s) ? 'energy' : /\b(titanium|ti)\b/i.test(s) ? 'titanium' : /(M€|\bmc\b|megacredit)/i.test(s) ? 'megacredits' : undefined) : undefined;
  const assumed = /^(.*?)\s*\bcost\s*(\d+)\b(.*)$/i.exec(s);
  s = s.replace(/\([^)]*\)/g, ' ').replace(/\s+(once|when|if|after|unless|as soon as)\b.*$/i, '').replace(/\s+/g, ' ').trim();
  const many = (item) => Array.from({length: Math.max(1, Math.min(n, 9))}, () => ({...item, raw}));
  let x;
  if ((x = /^buy\s+(\d+)/i.exec(s))) return [{kind: 'buy', n: Number(x[1]), raw}];
  if ((x = /^sell\s+(\d+)/i.exec(s))) return [{kind: 'sell', n: Number(x[1]), raw}];
  if ((x = /^(?:convert\s+)?(plants?|heat)(?:\s*(?:->|to|into)\s*\w+)?$/i.exec(s)) || (x = /^convert\s+(plants?|heat)\b/i.exec(s))) return many({kind: 'convert', name: /^plant/i.test(x[1]) ? 'plants' : 'heat'});
  if ((x = /^trade\s+(?:with\s+)?([A-Za-z]+)/i.exec(s))) return many({kind: 'trade', name: x[1][0].toUpperCase() + x[1].slice(1).toLowerCase(), fee});
  if ((x = /^(?:claim|milestone)\s+(.+)$/i.exec(s))) return [{kind: 'claim', name: matchName(x[1], ctx.milestones), raw}];
  if ((x = /^(?:fund|award)\s+(.+)$/i.exec(s))) return [{kind: 'fund', name: matchName(x[1], ctx.awards), raw}];
  if ((x = /^(?:action|act|use)\s+(.+?)(?:\s*[:#]\s*(.+))?$/i.exec(s))) {
    const name = resolveCard(x[1], ctx.known);
    return name ? many({kind: 'action', name, branch: x[2]}) : [{kind: 'unknown', name: x[1], raw}];
  }
  const spName = (t) => { const k = t.toLowerCase().trim(); return SP[k] ? k : SP_ALIAS[k]; };
  if ((x = /^(?:sp|std|standard project|project)\s+(.+)$/i.exec(s))) {
    const col = /^(?:build\s+)?colony\s+(?:on\s+)?(\w+)/i.exec(x[1]);
    if (col) return [{kind: 'sp', name: 'colony', colony: col[1][0].toUpperCase() + col[1].slice(1).toLowerCase(), raw}];
    const k = spName(x[1]);
    return k ? many({kind: 'sp', name: k}) : [{kind: 'unknown', name: x[1], raw}];
  }
  if (assumed) {
    const tags = (/\[([^\]]*)\]/.exec(assumed[3]) || [, ''])[1].split(/[,\s]+/).map((t) => t.toLowerCase()).filter(Boolean);
    const vp = /(?:\bvp\s*(\d+)|(\d+)\s*vp)\b/i.exec(assumed[3]), tr = /(?:\btr\s*(\d+)|(\d+)\s*tr)\b/i.exec(assumed[3]);
    const name = resolveCard(assumed[1].replace(/^play\s+/i, ''), ctx.known) || assumed[1].replace(/^play\s+/i, '').replace(/[?~]/g, '').trim() || 'a card to draft';
    return [{kind: 'card', name, cost: Number(assumed[2]), tags: tags.length || !cardOf(name) ? tags : undefined, vp: vp ? Number(vp[1] || vp[2]) : undefined, tr: tr ? Number(tr[1] || tr[2]) : undefined, raw}];
  }
  s = s.replace(/^play\s+/i, '');
  const branch = /^(.+?)\s*[:#]\s*(.+)$/.exec(s);
  const cardName = resolveCard(branch ? branch[1] : s, ctx.known), sp = spName(s);
  // A name that is both a card and a standard project (Asteroid, Power Plant) is the card only when we hold it.
  if (sp && !(cardName && (ctx.known || []).includes(cardName))) return many({kind: 'sp', name: sp});
  if (cardName) return [{kind: 'card', name: cardName, branch: branch ? branch[2] : undefined, raw}];
  return [{kind: 'unknown', name: s, raw}];
}
function matchName(text, names = []) {
  const q = norm(text);
  return names.find((n) => norm(n) === q) || names.find((n) => norm(n).startsWith(q)) || names.find((n) => norm(n).includes(q)) || text.trim();
}

const GEN_LINE = /^\s*(?:[-*•]\s*)?(?:\*\*)?(?:gen(?:eration)?|g)\s*\.?\s*(\d+)\s*(?:(\+)|[-–]\s*(\d+))?\s*(?:\*\*)?\s*[:=–-]\s*(.*)$/i;
const splitItems = (s) => s.split(/\s*(?:;|,|\s\+\s|\sthen\s|->|→)\s*/i).map((x) => x.trim()).filter(Boolean);

/**
 * Reads the machine-readable plans out of the seat's plan file.
 *
 * A plan is a fenced block opened by ```plan (optionally named: ```plan A), holding lines
 *   gen 4: Sponsors; Mining Area; sp city          plays in order, separated by ; or , or " + "
 *   gen 6-8: sp greenery                           the same plays in each generation of a range
 *   last: 9                                        optional: the last generation to roll out to
 *   thesis jovian: Io Mining Industries, Ganymede Colony (5 tags by gen 8)     optional, passed through to the log
 * Without a fenced block, every "gen N: ..." line of the file is read as one plan called "main" (so the seat's
 * free-form ROLLING SCHEDULE is priced as far as it can be understood). Text in brackets and conditions
 * ("once O2 >= 2") are dropped: the rollout checks requirements itself. What is not understood is kept in
 * `unknown` and reported, never thrown.
 */
function parsePlans(text, view) {
  // "gen1: A + B. gen2+: C, D" on one line is two lines.
  const lines = String(text || '').split(/\r?\n/).flatMap((l) => l.split(/(?<=[.;])\s+(?=(?:gen(?:eration)?|g)\s*\d+\s*\+?\s*[:=])/i)), plans = [];
  const ctx = view ? {known: [...((view.cardsInHand || []).map((c) => c.name)), ...((view.thisPlayer.tableau || []).map((c) => c.name))],
    milestones: (view.game.milestones || []).map((x) => x.name), awards: (view.game.awards || []).map((x) => x.name)} : {};
  const blank = (name) => ({name, gens: {}, theses: [], unknown: [], lastGen: undefined});
  const feed = (plan, line) => {
    let x;
    if ((x = /^\s*(?:last|last gen(?:eration)?|ends?)\s*[:=]\s*(\d+)/i.exec(line))) { plan.lastGen = Number(x[1]); return true; }
    if ((x = /^\s*(?:[-*•]\s*)?thes[ie]s\s+([^:]+):\s*(.*)$/i.exec(line))) { plan.theses.push({name: x[1].trim(), text: x[2].trim()}); return true; }
    if ((x = GEN_LINE.exec(line))) {
      const from = Number(x[1]), to = x[3] ? Number(x[3]) : from;
      for (let gen = from; gen <= Math.min(to, from + 12); gen++) {
        for (const part of splitItems(x[4].replace(/#.*$/, ''))) {
          for (const item of parseItem(part, ctx)) {
            if (item.kind === 'unknown') plan.unknown.push(`gen ${gen}: ${item.raw}`); else (plan.gens[gen] = plan.gens[gen] || []).push(item);
          }
        }
      }
      return true;
    }
    return false;
  };
  let cur = null, fenced = false;
  for (const line of lines) {
    const open = /^\s*(```+|~~~+)\s*plan\b[\s:=-]*(?:name\s*=\s*)?(.*?)\s*$/i.exec(line);
    if (!cur && open) { cur = blank(open[2] || (plans.length ? `plan ${plans.length + 1}` : 'main')); fenced = true; continue; }
    if (cur && /^\s*(```+|~~~+)\s*$/.test(line)) { plans.push(cur); cur = null; continue; }
    if (cur) feed(cur, line);
  }
  if (cur) plans.push(cur);
  if (!fenced) {
    const plan = blank('main');
    let any = false;
    for (const line of lines) any = feed(plan, line) || any;
    if (any) plans.push(plan);
  }
  return plans;
}

/** Any accepted form of a plan -> {name, gens: {gen: [items]}, theses, unknown, lastGen}. */
function normalisePlan(plan, view) {
  if (typeof plan === 'string') return parsePlans(plan, view)[0] || {name: 'main', gens: {}, theses: [], unknown: []};
  const p = plan || {}, out = {name: p.name || 'main', gens: {}, theses: p.theses || [], unknown: (p.unknown || []).slice(), lastGen: p.lastGen};
  const ctx = view ? {known: [...((view.cardsInHand || []).map((c) => c.name)), ...((view.thisPlayer.tableau || []).map((c) => c.name))],
    milestones: (view.game.milestones || []).map((x) => x.name), awards: (view.game.awards || []).map((x) => x.name)} : {};
  const rows = Array.isArray(p.gens) ? p.gens.map((r) => [r.gen, r.plays]) : Object.entries(p.gens || {});
  for (const [gen, plays] of rows) {
    for (const x of plays || []) {
      for (const item of typeof x === 'string' ? parseItem(x, ctx) : [x]) {
        if (item.kind === 'unknown') out.unknown.push(`gen ${gen}: ${item.raw}`); else (out.gens[gen] = out.gens[gen] || []).push(item);
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The rollout

/** The view endgame.js `solve` reads, rebuilt from the rollout's state at the start of its last-generation fill. */
function viewOf(view, S) {
  const p = {...view.thisPlayer, megacredits: S.stock.megacredits, steel: S.stock.steel, titanium: S.stock.titanium, plants: S.stock.plants, energy: S.stock.energy, heat: S.stock.heat,
    terraformRating: S.tr, steelValue: S.sv, titaniumValue: S.tv, tags: {...S.tags}, tableau: S.tableau.map((name) => ({name, resources: S.res[name] || 0})),
    actionsThisGeneration: [...S.used], fleetSize: S.fleets, tradesThisGeneration: S.trades, citiesCount: S.cities, coloniesCount: S.coloniesMine, actionsTakenThisRound: 0};
  for (const k of RES) p[PROD_KEY[k]] = S.prod[k];
  const game = {...view.game, generation: S.gen, phase: 'action', temperature: S.G.temperature, oxygenLevel: S.G.oxygen, oceans: S.G.oceans,
    venusScaleLevel: S.venusOn ? S.G.venus : undefined, passedPlayers: [], milestones: [], awards: [],
    colonies: (view.game.colonies || []).map((c) => (S.col[c.name] ? {...c, trackPosition: S.col[c.name].track, visitor: S.col[c.name].busy ? 'x' : undefined, visitors: []} : c))};
  return {...view, thisPlayer: p, game, waitingFor: undefined, cardsInHand: S.hand.filter((n) => cardOf(n)).map((name) => ({name, calculatedCost: cardCostOf(S, name, cardOf(name))}))};
}

const KIND_SOURCE = (id) => (/^(sp:greenery|conv:plants|final:greenery)/.test(id) ? 'greenery' : /^sp:city/.test(id) ? 'city' : /^ms:/.test(id) ? 'milestones' : /^aw:/.test(id) ? 'awards' : 'victoryPoints');

/** The last generation's conversion: endgame.js `solve` on what the plan left, added to `S` in place. */
function endFill(view, S, opts) {
  const out = {steps: [], vp: 0, bySource: Object.fromEntries(SOURCES.map((k) => [k, 0]))};
  let r;
  try {
    r = E.solve(viewOf(view, S), opts.db, effects(), {last: true, sell: false, stage: {stage: 'last', left: 1, text: 'the rollout\'s last generation'},
      rivalSteps: {temperature: 0, oxygen: 0, oceans: 0, venus: 0}, immediate: 99, maxNodes: opts.maxNodes ?? 30000});
  } catch (e) { S.notes.add(`the end-game solver failed on the rollout's last generation (${e.message}): no fill counted`); return out; }
  for (const s of r.plan) {
    const src = KIND_SOURCE(s.id), green = /^(sp:greenery|conv:plants)/.test(s.id) ? 1 : s.id === 'final:greenery' ? Number((/(\d+) more greenery/.exec(s.what) || [0, 1])[1]) : 0;
    out.bySource.terraformRating += s.tr;
    if (green) { out.bySource.greenery += Math.min(s.vp, green); out.bySource.city += Math.max(0, s.vp - green); } else out.bySource[src] += s.vp;
    out.vp += s.vp + s.tr;
    out.steps.push({what: s.what, vp: s.vp + s.tr, megacredits: s.pay.megacredits || 0});
  }
  S.tr += out.bySource.terraformRating;
  for (const k of ['milestones', 'awards', 'greenery', 'city', 'victoryPoints']) S.vp[k] += out.bySource[k];
  for (const k of RES) S.stock[k] = r.left[k] ?? S.stock[k];
  const played = new Set(r.plan.filter((s) => s.id.startsWith('card:')).map((s) => s.id.slice(5).replace(/#\d+$/, '')));
  S.hand = S.hand.filter((n) => !played.has(n));
  out.exact = r.exact;
  return out;
}

/** The production phase and what the rest of the table does to the tracks, between two generations. */
function endGeneration(S) {
  const moved = tablePace(S);
  S.stock.heat += S.stock.energy; S.stock.energy = 0;
  for (const k of RES) S.stock[k] += k === 'megacredits' ? S.prod[k] + S.tr : S.prod[k];
  S.used = new Set(); S.trades = 0;
  for (const c of Object.values(S.col)) { c.busy = false; c.track = Math.min(6, c.track + 1); }
  S.own = {temperature: 0, oxygen: 0, oceans: 0, venus: 0};
  S.gen++;
  return moved;
}

/**
 * Rolls this seat's economy forward to the forecast last generation under `plan`.
 *
 * `plan`: {name, gens: {4: ['Sponsors', 'sp city', {kind: 'card', name: 'Trees'}], ...}} or the text of a plan
 * block. Plays run in the order written; one that cannot be made yet is carried to the next generation
 * (`opts.defer: false` drops it instead) and reported in `failed` with its gap.
 *
 * `opts`: lastGen (overrides clock.js `tableForecast`), fill (default true: complete sets of plants and heat are
 * converted at the end of every generation, as the driver's pass guard makes the seat do, and endgame.js
 * `solve` spends what is left in the last generation), marginal (re-run without each play), sensitivity
 * (default true: also the total if the game ends one generation sooner), db (the driver's card definitions, for
 * `solve`), state (a prepared starting state), auto (see buyAdvice).
 *
 * Returns {name, vp, bySource, vpNow, vpPlan, vpFill, gens: [{gen, cashBefore, cashAfter, income, plays, failed,
 * fill, tr, stock}], plays, unplayed, firstInfeasible, left, hand, early, assumes, notes}. Each play carries the
 * generation it was planned for and made in, what was paid, the VP it scored when made (`vp`, TR included) and
 * `perVp` = M€ paid per VP where it scored any.
 */
function rollout(view, plan, opts = {}) {
  const P = normalisePlan(plan, view);
  let S = opts.state ? cloneS(opts.state) : initState(view, {...opts, lastGen: opts.lastGen ?? P.lastGen});
  S.notes = new Set(S.notes);
  const gen0 = S.gen, vpNow = totalVp(S), rows = [], plays = [], fillSteps = [];
  let queue = [], conversions = 0, endVp = 0, ended;
  for (const [g, items] of Object.entries(P.gens)) if (Number(g) < gen0) queue.push(...items.map((item) => ({item, planned: Number(g)})));
  const failedOnce = new Map();
  for (let gen = gen0; gen <= S.lastGen; gen++) {
    const row = {gen, cashBefore: S.stock.megacredits, stockBefore: {...S.stock}, prodBefore: {...S.prod}, trBefore: S.tr, income: S.prod.megacredits + S.tr, plays: [], failed: [], fill: []};
    const due = [...queue, ...((P.gens[gen] || []).map((item) => ({item, planned: gen})))];
    queue = [];
    const make = (item, planned, auto) => {
      const before = totalVp(S), r = tryPlay(S, item, view);
      if (!r.ok) return r;
      const paid = costEq(S, r.pay) + (r.feeEq && !r.pay.megacredits ? r.feeEq : 0), vp = totalVp(r.S) - before;
      const play = {kind: item.kind, name: item.name, label: label(item), gen, planned: planned ?? gen, pay: r.pay, paid, vp, perVp: vp > 0 && paid > 0 ? round1(paid / vp) : undefined,
        bought: r.bought || undefined, note: r.note, auto: auto || undefined, item};
      S = r.S;
      row.plays.push(play); plays.push(play);
      return r;
    };
    for (const {item, planned} of due) {
      const r = make(item, planned);
      if (r.ok) continue;
      const f = {label: label(item), gen, planned, why: r.why, short: r.short, gaps: r.gaps, never: !!r.never, item};
      row.failed.push(f);
      if (!failedOnce.has(item)) failedOnce.set(item, f);
      if (opts.defer !== false && !r.never && gen < S.lastGen) queue.push({item, planned});
    }
    if (opts.auto) autoPlay(() => S, make, opts.auto, gen);
    if (opts.fill !== false) {
      for (const name of ['plants', 'heat']) {
        for (let i = 0; i < 12; i++) {
          const before = totalVp(S), r = tryPlay(S, {kind: 'convert', name}, view);
          if (!r.ok) break;
          S = r.S;
          const vp = totalVp(S) - before;
          conversions += vp;
          row.fill.push({what: name === 'plants' ? 'plants -> greenery' : 'heat -> temperature', vp});
        }
      }
      if (gen === S.lastGen) {
        const f = endFill(view, S, opts);
        endVp += f.vp;
        row.fill.push(...f.steps);
        fillSteps.push(...f.steps);
        if (f.exact === false) S.notes.add('the end-game search was cut short: the last generation\'s fill is a lower bound');
      }
    }
    row.cashAfter = S.stock.megacredits; row.stock = {...S.stock}; row.tr = S.tr; row.production = {...S.prod}; row.globals = {...S.G};
    rows.push(row);
    if (gen < S.lastGen) {
      const closed = TRACKS.every((t) => stepsOpen(S, t) === 0);
      if (closed) { ended = gen; S.lastGen = gen; S.notes.add(`the plan's own steps close every track in gen ${gen}: the game ends there, before the forecast`); break; }
      endGeneration(S);
    }
  }
  if (opts.fill === false) {
    // No solver: the last production's plants still become greeneries (the final greenery placement).
    const n = Math.floor((S.stock.plants + S.prod.plants) / S.plantsNeeded);
    for (let i = 0; i < n; i++) { S.vp.greenery++; if (S.cityRoom > 0) { S.cityRoom--; S.vp.city++; } }
  }
  // Plays written for a generation the game does not reach.
  for (const [g, items] of Object.entries(P.gens)) {
    if (Number(g) <= S.lastGen) continue;
    for (const item of items) failedOnce.set(item, {label: label(item), gen: Number(g), planned: Number(g), why: `planned for gen ${g}, after the last generation (${S.lastGen})`, never: true, item});
  }
  const made = new Set(plays.map((p) => p.item));
  const unplayed = [...failedOnce.entries()].filter(([item]) => !made.has(item)).map(([, f]) => f);
  const first = [...failedOnce.entries()].map(([item, f]) => ({...f, madeIn: (plays.find((p) => p.item === item) || {}).gen})).sort((a, b) => a.gen - b.gen)[0];
  const vp = totalVp(S), vpFill = {conversions, endgame: endVp, total: conversions + endVp};
  const out = {name: P.name, gen0, lastGen: S.lastGen, lastGenSource: S.lastGenSource, forecastText: S.forecastText, ended,
    vp, bySource: bySource(S), vpNow, vpFill, vpPlan: vp - vpFill.total, gens: rows, plays, unplayed, firstInfeasible: first,
    left: {...S.stock}, hand: S.hand.slice(), fill: fillSteps, theses: P.theses, unknown: P.unknown, notes: [...S.notes], state: S};
  out.assumes = [
    `last generation ${S.lastGen} (${S.lastGenSource === 'given' ? 'as given' : 'this table\'s history'})`,
    'rivals are not simulated: no card of theirs, no attack, no race for a milestone, tile or award',
    'the tracks move at the table\'s recorded pace (56% of the open steps close in the generation before last, 41%, 20%, 14%, 10% in those before) plus our own steps; a requirement is checked against the level at the start of a generation',
    'cards drawn later, placement bonuses and hand-written triggers are not counted',
  ];
  if (opts.sensitivity !== false && S.lastGen > gen0 && !opts.state && !ended) {
    const e = rollout(view, P, {...opts, lastGen: S.lastGen - 1, sensitivity: false, marginal: false});
    out.early = {lastGen: e.lastGen, vp: e.vp, lost: e.unplayed.map((f) => f.label)};
  }
  if (opts.marginal) {
    for (const p of plays.filter((x) => !x.auto && ['card', 'sp', 'action', 'trade', 'claim', 'fund'].includes(x.kind)).slice(0, opts.marginalMax ?? 24)) {
      const gens = Object.fromEntries(Object.entries(P.gens).map(([g, items]) => [g, items.filter((it) => it !== p.item && !(it.kind === 'action' && it.name === p.name && p.kind === 'card'))]));
      const w = rollout(view, {...P, gens}, {...opts, lastGen: S.lastGen, marginal: false, sensitivity: false});
      p.marginalVp = vp - w.vp;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Compare

/**
 * Rolls out several plans from the same view. Returns {rollouts, best, diffs: [{name, vp, diff, bySource}],
 * diverge: {gen, plays: {name: [labels]}}} where `diff` is against the first plan and `diverge` is the first
 * generation in which the plans make different plays.
 */
function compare(view, plans, opts = {}) {
  const rollouts = plans.map((p) => rollout(view, p, {...opts, marginal: false}));
  const base = rollouts[0], best = rollouts.reduce((a, b) => (b.vp > a.vp ? b : a), base);
  const key = (r, gen) => ((r.gens.find((x) => x.gen === gen) || {plays: []}).plays.map((p) => p.label).join('; '));
  let diverge;
  for (let gen = base.gen0; gen <= Math.max(...rollouts.map((r) => r.lastGen)) && !diverge; gen++) {
    if (new Set(rollouts.map((r) => key(r, gen))).size > 1) diverge = {gen, plays: Object.fromEntries(rollouts.map((r) => [r.name, key(r, gen) || 'nothing']))};
  }
  return {rollouts, best: best.name, diverge,
    diffs: rollouts.map((r) => ({name: r.name, vp: r.vp, diff: r.vp - base.vp, bySource: Object.fromEntries(SOURCES.map((k) => [k, r.bySource[k] - base.bySource[k]]))}))};
}

// ---------------------------------------------------------------------------------------------------------------
// The research purchase

// Plays the candidate cards that lose worth by waiting, most lost per M€ first, as far as the cash goes.
function autoPlay(state, make, auto, gen) {
  const done = auto.done;
  for (let pass = 0; pass < 4; pass++) {
    const S = state(), j = S.lastGen - gen, ratio = j > 0 ? m(j - 1) / m(j) : 0;
    const cands = auto.cards.filter((n) => !done.has(n) && S.hand.includes(n)).map((n) => {
      const c = cardOf(n), w = auto.worth(n, gen), closes = ((c && c.requirements) || []).some((r) => r.max);
      const later = gen < S.lastGen && !closes ? auto.worth(n, gen + 1) * ratio : 0;
      return {n, w, loss: w - Math.max(0, later), cost: cardCostOf(S, n, c)};
    }).filter((x) => x.w > 0 && x.loss > 1e-9).sort((a, b) => b.loss / Math.max(1, b.cost) - a.loss / Math.max(1, a.cost) || b.w - a.w);
    let any = false;
    for (const x of cands) {
      const r = make({kind: 'card', name: x.n}, gen, true);
      if (r.ok) { done.set(x.n, {gen, worth: x.w}); any = true; } else if (auto.why && !auto.why.has(x.n)) auto.why.set(x.n, {gen, why: r.why});
    }
    if (!any) break;
  }
}

/** The state after choosing `corp` and playing `preludes` at the opening, with `buy` project cards paid for. */
function openingState(view, corp, preludes, opts) {
  const S = initState(view, opts), c = cardOf(corp);
  if (!c) throw new Error(`unknown corporation "${corp}"`);
  S.stock.megacredits = c.startingMegaCredits || 0;
  S.cardCost = c.cardCost ?? 3;
  let N = S;
  for (const name of [corp, ...preludes]) {
    const d = cardOf(name);
    if (!d) { N.notes.add(`${name}: unknown card, ignored`); continue; }
    N.tableau.push(name);
    for (const t of d.tags || []) N.tags[t] = (N.tags[t] || 0) + 1;
    addDiscount(N.disc, name);
    const r = applyBest(N, d.onPlay, name, false);
    if (r.S) N = r.S;
    if (d.customLevel === 'effect' && !d.patched) N.notes.add(`${name}: hand-written, only its printed production and resources are counted`);
  }
  N.heatAsMc = corp === 'Helion'; N.rebateCard = corp === 'CrediCor' ? 4 : 0;
  for (const n of N.tableau) N.baseVp[n] = cardVp(N, n);
  N.vp.victoryPoints = N.tableau.reduce((t, n) => t + N.baseVp[n], 0);
  return N;
}

/** The valuation context of value.js for the rollout's starting state. */
function contextOf(view, S) {
  let base;
  try { base = V.contextFromView(view); } catch { base = V.makeContext({generation: S.gen, players: (view.players || []).length || 4}); }
  return {...base, generation: S.gen, lastGen: S.lastGen, gensLeft: S.lastGen - S.gen, tags: {...base.tags, ...S.tags}, production: {...S.prod}, stock: {...S.stock},
    tr: S.tr, steelValue: S.sv, titaniumValue: S.tv, cardCost: S.cardCost, tableau: S.tableau.slice(), cardResources: {...S.res}, hand: S.hand.slice(),
    discounts: {all: S.disc.all, byTag: {...S.disc.byTag}, requirement: S.disc.requirement}, reqBonus: S.reqBonus, playableNow: undefined};
}

/**
 * The research purchase as a knapsack: which of the `offered` cards to buy (3 M€ each, `thisPlayer.cardCost`).
 *
 * Every subset is tried (at most 2^10). For each, the cards bought join the hand and the rollout schedules the
 * whole hand under its cash constraint: after the plan's own plays (`opts.plan`, optional), a card is played in
 * the first generation in which its requirement holds, it can be paid for, and waiting would lose worth (most
 * lost per M€ first; in the last generation, everything still worth playing). A card's worth is value.js
 * `valueCard` for the generation it is played in, net of its play cost; a card never played is worth nothing.
 * The subset's worth is the sum over the cards played, in today's money, less the purchase, less the cost of
 * any play of the plan it makes impossible.
 *
 * `opts`: plan, lastGen, corp and preludes (at the opening, before the corporation is in play), max (default 10),
 * worth ((name, generation) -> M€ net of the play cost, in that generation's money; replaces valueCard).
 * Returns {offered, cash, lastGen, best, runnerUp, none, excluded}: `best` = {buy, worth, vpEq, cost, schedule:
 * [{name, gen, worth, bought}], unplayed}; `excluded` = for each card left out {name, alone, reason, displaced,
 * delta} where `displaced` lists what the best set containing it would have pushed back or out.
 */
function buyAdvice(view, offered, opts = {}) {
  const names = [...new Set(offered)].slice(0, opts.max ?? 10);
  const base = opts.corp ? openingState(view, opts.corp, opts.preludes || [], opts) : initState(view, opts);
  const ctx = contextOf(view, base), cache = new Map();
  const worth = (name, gen) => {
    const k = `${name}|${gen}`;
    if (!cache.has(k)) cache.set(k, opts.worth ? opts.worth(name, gen) : V.valueCard(name, ctx, {gensLeft: base.lastGen - gen, ignoreRequirements: true, buy: false}).net);
    return cache.get(k);
  };
  const j0 = base.lastGen - base.gen, vpNowPrice = V.WEIGHTS.vpEnd / m(j0);
  const plan = opts.plan ? normalisePlan(opts.plan, view) : {name: 'main', gens: {}};
  const planned = new Set(Object.values(plan.gens).flat().filter((it) => it.kind === 'card').map((it) => it.name));
  const run = (mask) => {
    const buy = names.filter((_, i) => mask & (1 << i)), cost = buy.length * base.cardCost;
    if (cost > base.stock.megacredits) return undefined;
    const S = cloneS(base);
    S.stock.megacredits -= cost;
    S.hand = [...new Set([...S.hand, ...buy])];
    const done = new Map(), why = new Map();
    const r = rollout(view, plan, {...opts, state: S, fill: false, sensitivity: false, marginal: false, auto: {cards: S.hand.filter((n) => !planned.has(n)), worth, done, why}});
    let total = -cost;
    const schedule = [];
    for (const [name, d] of done) { const w = d.worth * m(base.lastGen - d.gen) / m(j0); total += w; schedule.push({name, gen: d.gen, worth: round1(w), bought: buy.includes(name)}); }
    for (const p of r.plays.filter((x) => x.kind === 'card' && !x.auto)) { const w = worth(p.name, p.gen) * m(base.lastGen - p.gen) / m(j0); total += w; schedule.push({name: p.name, gen: p.gen, worth: round1(w), bought: buy.includes(p.name), planned: true}); }
    const broken = r.unplayed.filter((f) => f.item.kind !== 'card');
    for (const f of broken) total -= f.item.kind === 'sp' ? SP[f.item.name].cost : 8;
    const unplayed = S.hand.filter((n) => !schedule.some((x) => x.name === n));
    return {mask, buy, cost, worth: round1(total), vpEq: round1(total / vpNowPrice), schedule: schedule.sort((a, b) => a.gen - b.gen), unplayed, broken: broken.map((f) => f.label), why};
  };
  const all = [];
  for (let mask = 0; mask < (1 << names.length); mask++) { const r = run(mask); if (r) all.push(r); }
  all.sort((a, b) => b.worth - a.worth || a.buy.length - b.buy.length);
  const best = all[0], runnerUp = all[1], none = all.find((r) => r.mask === 0);
  // Each bought card's own margin: the best set against the same set without it (both rolled out above). The
  // set's worth is the whole hand's plan: "+45 M€" stood beside a card whose own net was +3, and two dead cards
  // were bought on such figures (Residual Optics Current, 2026-12-27).
  best.own = Object.fromEntries(best.buy.map((n) => { const w = all.find((r) => r.mask === (best.mask & ~(1 << names.indexOf(n)))); return [n, w ? round1(best.worth - w.worth) : undefined]; }));
  const genOf = (r, n) => (r.schedule.find((x) => x.name === n) || {}).gen;
  const excluded = names.filter((n) => !best.buy.includes(n)).map((name) => {
    // What adding it to the best set does; when that cannot be paid for, the best set that holds it.
    const i = names.indexOf(name), w = all.find((r) => r.mask === (best.mask | (1 << i))) || all.find((r) => r.mask & (1 << i));
    const alone = opts.worth ? {net: opts.worth(name, base.gen) - base.cardCost} : V.valueCard(name, ctx, {buy: true});
    const out = {name, alone: alone.net, note: alone.note || undefined};
    if (!w) return {...out, reason: `cannot pay ${base.cardCost} M€ for it`};
    out.delta = round1(w.worth - best.worth);
    out.with = w.buy;
    const gen = genOf(w, name);
    out.displaced = best.schedule.filter((x) => genOf(w, x.name) !== x.gen).map((x) => ({name: x.name, from: x.gen, to: genOf(w, x.name)}));
    if (gen === undefined) {
      // The first thing that stopped it in the rollout; a card never tried was never worth its play cost.
      const no = w.why.get(name);
      out.reason = no ? `not played by gen ${base.lastGen}: ${no.gen > base.gen ? `from gen ${no.gen}, ` : ''}${no.why}` : `never worth its play cost (${signed(round1(worth(name, base.gen)))} now, ${signed(round1(worth(name, base.lastGen)))} in gen ${base.lastGen})`;
    } else if (out.displaced.length) out.reason = `playable in gen ${gen}, but only by displacing ${out.displaced.map((d) => `${d.name} (gen ${d.from} -> ${d.to ?? 'never'})`).join(', ')}`;
    else out.reason = `playable in gen ${gen} for ${round1((w.schedule.find((x) => x.name === name) || {}).worth)}, under the ${base.cardCost} M€ it costs to keep`;
    return out;
  });
  return {offered: names, cash: base.stock.megacredits, gen: base.gen, lastGen: base.lastGen, cardCost: base.cardCost, corp: opts.corp, preludes: opts.preludes,
    best, runnerUp, none, excluded, subsets: all.length, notes: [...base.notes],
    assumes: ['worth is value.js valueCard for the generation the rollout can first play the card in; cash and requirements are the rollout\'s',
      'rivals are not simulated; cards drawn later are not counted; a card held and never played is worth nothing',
      'own margin: the plan with the card against the same plan without it']};
}

// ---------------------------------------------------------------------------------------------------------------
// Text

const fmtSources = (b) => SOURCES.filter((k) => b[k]).map((k) => `${SOURCE_LABEL[k]} ${b[k]}`).join(' + ');
const fmtLeft = (left) => RES.filter((k) => left[k] > 0).map((k) => `${left[k]} ${SHORT[k]}`).join(', ') || 'nothing';
const playText = (p) => `${p.label}${p.gen !== p.planned ? ` (planned gen ${p.planned})` : ''} ${payText(p.pay)}${p.vp ? ` [+${p.vp} VP]` : ''}`;

/** A rollout in at most fifteen lines: totals first, then the first play that could not be made, then the generations. */
function rolloutText(r, opts = {}) {
  const L = [];
  L.push(`PLAN ${r.name}: ${r.vp} VP at the end of gen ${r.lastGen} (now ${r.vpNow}) = ${fmtSources(r.bySource)} | plan's plays +${r.vpPlan - r.vpNow}, conversions +${r.vpFill.conversions}, last-generation fill +${r.vpFill.endgame} | left: ${fmtLeft(r.left)}${r.hand.length ? `, ${r.hand.length} card(s) unplayed` : ''}`);
  const f = r.firstInfeasible;
  if (f) L.push(`!! FIRST INFEASIBLE: gen ${f.gen} ${f.label}: ${f.why} -> ${f.madeIn ? `made in gen ${f.madeIn}` : 'NEVER made'}${r.unplayed.length ? ` | never made (${r.unplayed.length}): ${r.unplayed.slice(0, 4).map((x) => x.label).join(', ')}` : ''}`);
  if (r.unknown && r.unknown.length) L.push(`!! NOT UNDERSTOOD (${r.unknown.length}): ${r.unknown.slice(0, 3).join(' | ')}`);
  if (r.early) L.push(`if the game ends a generation sooner (gen ${r.early.lastGen}): ${r.early.vp} VP${r.early.lost.length ? `, never made: ${r.early.lost.slice(0, 3).join(', ')}` : ''}`);
  const tail = [];
  const priced = r.plays.filter((p) => p.perVp !== undefined).sort((a, b) => b.perVp - a.perVp);
  const none = r.plays.filter((p) => p.paid > 0 && !(p.vp > 0) && ['card', 'sp', 'action'].includes(p.kind));
  if (priced.length || none.length) tail.push(`M€ PER VP: ${priced.slice(0, 4).map((p) => `${p.label} ${p.perVp}`).join(', ') || 'none bought'}${priced.length > 4 ? `, ... cheapest ${priced[priced.length - 1].label} ${priced[priced.length - 1].perVp}` : ''}${none.length ? ` | no VP when played: ${none.slice(0, 4).map((p) => `${p.label} (${p.paid})`).join(', ')}` : ''}`);
  const drop = r.plays.filter((p) => p.marginalVp !== undefined && p.marginalVp <= 0).sort((a, b) => a.marginalVp - b.marginalVp);
  if (drop.length) tail.push(`WITHOUT IT THE PLAN SCORES THE SAME OR MORE: ${drop.slice(0, 4).map((p) => `${p.label} gen ${p.gen} (${p.marginalVp === 0 ? 'no change' : `+${-p.marginalVp} VP without`})`).join(', ')}`);
  else if (r.plays.some((p) => p.marginalVp !== undefined)) { const b = r.plays.filter((p) => p.marginalVp !== undefined).sort((a, x) => x.marginalVp - a.marginalVp)[0]; tail.push(`every play adds VP; most: ${b.label} +${b.marginalVp}`); }
  tail.push(`assumes: ${r.assumes.slice(0, 3).join('; ')}${r.notes.length ? ` | ${r.notes.slice(0, 2).join('; ')}` : ''}`.slice(0, 520));
  const room = Math.max(1, (opts.lines ?? 15) - L.length - tail.length), rows = [];
  for (const g of r.gens) {
    const quiet = !g.plays.length && !g.failed.length && !g.fill.length, prev = rows[rows.length - 1];
    if (quiet && prev && prev.quiet) { prev.to = g.gen; prev.after = g.cashAfter; continue; }
    rows.push({quiet, from: g.gen, to: g.gen, g, after: g.cashAfter});
  }
  const lines = rows.map((x) => {
    if (x.quiet) return `gen ${x.from}${x.to > x.from ? `-${x.to}` : ''}: no plays, ${x.g.cashBefore} -> ${x.after} M€`;
    const g = x.g, fill = g.fill.length ? ` | fill: ${g.fill.slice(0, 4).map((s) => `${s.what.replace(/^standard project /, 'sp ').replace(/^convert \d+ /, '')}${s.vp ? ` +${s.vp}` : ''}`).join(', ')}${g.fill.length > 4 ? `, +${g.fill.length - 4} more` : ''}` : '';
    const gap = (x) => (x.gaps && x.gaps[0].track ? `${x.gaps[0].short} step${x.gaps[0].short > 1 ? 's' : ''} short` : x.gaps ? x.gaps[0].text : x.short ? `${x.short} M€ short` : x.why.slice(0, 48));
    const not = g.failed.length ? ` | NOT: ${g.failed.slice(0, 2).map((x) => `${x.label} (${gap(x)})`).join(', ')}${g.failed.length > 2 ? `, +${g.failed.length - 2}` : ''}` : '';
    return `gen ${g.gen}: ${g.cashBefore} -> ${g.cashAfter} M€ (income ${g.income}) | ${g.plays.map(playText).join('; ') || 'no plays'}${fill}${not} | TR ${g.tr}`;
  });
  if (lines.length > room) { const cut = lines.length - room + 1; lines.splice(room - 1, lines.length, `... ${cut} more generation(s) to gen ${r.lastGen}: ${r.gens.slice(-cut).reduce((t, g) => t + g.plays.length, 0)} play(s), cash ends at ${r.left.megacredits} M€`); }
  return [...L, ...lines, ...tail].slice(0, opts.lines ?? 15).join('\n');
}

/** Plans side by side in at most fifteen lines. */
function compareText(c) {
  const rs = c.rollouts, best = rs.find((r) => r.name === c.best), L = [];
  const second = [...rs].sort((a, b) => b.vp - a.vp)[1];
  L.push(`COMPARE to gen ${rs[0].lastGen}: ${rs.map((r) => `${r.name} ${r.vp} VP`).join(' | ')} -> ${second && best.vp === second.vp ? 'level' : `${best.name} by ${best.vp - (second ? second.vp : 0)}`}`);
  for (const r of rs) L.push(`  ${r.name}: ${fmtSources(r.bySource)} | fill ${r.vpFill.total} | left ${fmtLeft(r.left)}${r.early ? ` | ${r.early.vp} if it ends in gen ${r.early.lastGen}` : ''}`);
  for (const r of rs) if (r.firstInfeasible) L.push(`  !! ${r.name}: gen ${r.firstInfeasible.gen} ${r.firstInfeasible.label}: ${r.firstInfeasible.why} -> ${r.firstInfeasible.madeIn ? `made in gen ${r.firstInfeasible.madeIn}` : 'NEVER made'}`);
  if (c.diverge) L.push(`they part in gen ${c.diverge.gen}: ${Object.entries(c.diverge.plays).map(([n, p]) => `${n}: ${p}`).join(' | ')}`); else L.push('the plans make the same plays');
  const gens = [...new Set(rs.flatMap((r) => r.gens.map((g) => g.gen)))];
  L.push(`cash at the end of each generation (gen ${gens[0]}-${gens[gens.length - 1]}): ${rs.map((r) => `${r.name} ${r.gens.map((g) => g.cashAfter).join(',')}`).join(' | ')}`);
  L.push(`TR at the end of each generation: ${rs.map((r) => `${r.name} ${r.gens.map((g) => g.tr).join(',')}`).join(' | ')}`);
  L.push(`assumes: ${rs[0].assumes.slice(0, 3).join('; ')}`.slice(0, 420));
  return L.slice(0, 15).join('\n');
}

/** The purchase advice in at most fifteen lines. */
function buyAdviceText(a) {
  const b = a.best, L = [], at = (s) => `${s.name} gen ${s.gen} (${signed(s.worth)})`;
  const own = (n) => (b.own && b.own[n] !== undefined ? ` (own margin ${signed(b.own[n])})` : '');
  const overNone = a.none && a.none !== b ? `; ${signed(round1(b.worth - a.none.worth))} over buying nothing` : '';
  L.push(`BUY ADVICE gen ${a.gen}${a.corp ? ` as ${a.corp}${a.preludes && a.preludes.length ? ` with ${a.preludes.join(', ')}` : ''}` : ''} (${a.cash} M€, last gen ${a.lastGen}): BUY ${b.buy.length} of ${a.offered.length} at ${a.cardCost} M€ a card${b.buy.length ? `: ${b.buy.map((n) => n + own(n)).join(', ')}` : ' (none)'} -> whole hand's plan ${signed(b.worth)} M€ now (${signed(b.vpEq)} VP) after the ${b.cost} M€${overNone}`);
  const bought = b.schedule.filter((s) => s.bought), held = b.schedule.filter((s) => !s.bought);
  if (bought.length) L.push(`  bought, played: ${bought.map(at).join(', ')}`);
  if (held.length) L.push(`  held, played: ${held.slice(0, 6).map(at).join(', ')}${held.length > 6 ? `, +${held.length - 6} more` : ''}`);
  if (b.unplayed.length) L.push(`  !! never played by gen ${a.lastGen}: ${b.unplayed.slice(0, 6).join(', ')} (sell them, or plan for them)`);
  if (b.broken.length) L.push(`  !! this purchase breaks the plan: ${b.broken.join(', ')}`);
  if (a.runnerUp) L.push(`  runner-up: ${a.runnerUp.buy.join(', ') || 'buy nothing'} at ${signed(a.runnerUp.worth)} (${signed(round1(a.runnerUp.worth - b.worth))})${a.none && a.none !== a.runnerUp && a.none !== b ? ` | buying nothing: ${signed(a.none.worth)}` : ''}`);
  const room = 15 - L.length - 1;
  a.excluded.slice(0, room).forEach((x) => L.push(`  NOT ${x.name}${x.delta !== undefined ? ` (${signed(x.delta)})` : ''}: ${x.reason}`));
  if (a.excluded.length > room) L[L.length - 1] += ` | and ${a.excluded.length - room} more not bought`;
  L.push(`  assumes: ${a.assumes.join('; ')}${a.notes.length ? ` | ${a.notes[0]}` : ''}`.slice(0, 400));
  return L.slice(0, 15).join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// The forecast log and the driver's commands

/**
 * What a priced plan predicted, as one record for the cache's forecasts.jsonl (the driver adds `at`). The file is
 * shared with thesis.js, whose records carry `count` and `pursue`; these carry `kind: 'plan'` and neither, and
 * the same `key`, `game`, `name`, `generation`, `phase`, `color`, `player`, `viewer` fields. `vpBySource` uses the
 * keys of the end state's VP breakdown; tools/plan-replay.cjs --score sets a record beside how the game ended.
 */
function forecastRecord(view, r) {
  const playGen = {}, seen = {};
  for (const p of r.plays) {
    const k = p.kind === 'card' ? p.name : `${p.kind}:${p.name}`, n = (seen[k] = (seen[k] || 0) + 1);
    playGen[n > 1 ? `${k}#${n}` : k] = p.gen;
  }
  const g = view.game, game = g.spectatorId ?? g.id ?? g.name, color = view.thisPlayer.color;
  // One record per priced plan and moment: pricing the same plan twice with the same result gives the same key, and the driver writes it once.
  const key = [game, color, 'plan', r.name, `g${g.generation}`, g.phase, r.lastGen, r.vp, r.plays.length].join('|');
  return {key, kind: 'plan', v: 1, game, name: g.name, color, player: view.thisPlayer.name, viewer: color,
    generation: g.generation, phase: g.phase, plan: r.name, lastGen: r.lastGen, lastGenSource: r.lastGenSource,
    vp: r.vp, vpBySource: r.bySource, vpPlan: r.vpPlan, vpFill: r.vpFill.total,
    cashByGen: Object.fromEntries(r.gens.map((g) => [g.gen, {before: g.cashBefore, after: g.cashAfter}])),
    trByGen: Object.fromEntries(r.gens.map((g) => [g.gen, g.tr])), playGen, unplayed: r.unplayed.map((f) => f.label), theses: r.theses || []};
}

const FORMAT_HELP = ['No machine-readable plan in the plan file. Add a block like this (plays in order; ; or , between them):',
  '```plan', 'gen 4: Sponsors; Mining Area; sp city', 'gen 5: Trees; action Development Center; trade Luna', 'gen 6-8: sp greenery; convert heat',
  'gen 7: claim Builder; fund Banker; Some Card cost 20 [space] vp 2', '```',
  'Name two blocks (```plan A, ```plan B) and run price-plan --compare A B.'];

/**
 * The `price-plan` command. `text` is the plan file; `args`: nothing (the first plan), a plan's name,
 * `--compare [A B ...]` (all plans when none is named), `--last N`. Returns {text, records}; the driver prints
 * `text` and appends each record to forecasts.jsonl.
 */
function pricePlan(view, text, args = [], opts = {}) {
  const plans = parsePlans(text, view), flags = args.filter((a) => String(a).startsWith('--')), names = args.filter((a) => !String(a).startsWith('--') && !/^\d+$/.test(a));
  const li = args.indexOf('--last'), lastGen = li >= 0 ? Number(args[li + 1]) : opts.lastGen;
  const pick = (n) => plans.find((p) => norm(p.name) === norm(n)) || plans.find((p) => norm(p.name).endsWith(norm(n)));
  const o = {...opts, lastGen: Number.isFinite(lastGen) ? lastGen : undefined};
  if (flags.includes('--compare')) {
    const chosen = names.length ? names.map(pick).filter(Boolean) : plans;
    if (chosen.length < 2) return {text: `PRICE-PLAN: --compare needs two plans; the plan file has ${plans.length} (${plans.map((p) => p.name).join(', ') || 'none'}).\n${FORMAT_HELP.join('\n')}`, records: []};
    const c = compare(view, chosen, o);
    return {text: compareText(c), records: c.rollouts.map((r) => forecastRecord(view, r)), compare: c};
  }
  const plan = names.length ? pick(names[0]) : plans[0];
  if (!plan) {
    const r = rollout(view, {name: 'no plan', gens: {}}, o);
    return {text: `${rolloutText(r, {lines: 7})}\n${FORMAT_HELP.join('\n')}`, records: [], rollout: r};
  }
  const r = rollout(view, plan, {...o, marginal: opts.marginal ?? true});
  return {text: rolloutText(r), records: [forecastRecord(view, r)], rollout: r};
}

const titleOf = (o) => (o == null ? '' : typeof o.title === 'string' ? o.title : (o.title && o.title.message) || '');
/**
 * The `buy-advice` command, at a purchase prompt. `args`: card names (default: the cards the pending prompt
 * offers), `--corp "X"`, `--prelude "Y"` (twice) at the opening. `opts.planText` is the plan file, whose first
 * plan is kept fixed. At the opening without `--corp`, every corporation offered is tried with the two preludes
 * value.js rates highest for it. Returns {text, advice}.
 */
function buyAdviceCommand(view, args = [], opts = {}) {
  const wf = view.waitingFor || {}, val = (flag) => args.map((a, i) => (a === flag ? args[i + 1] : undefined)).filter(Boolean);
  const skip = new Set(args.flatMap((a, i) => (String(a).startsWith('--') ? [i, i + 1] : [])));
  let offered = args.filter((a, i) => !skip.has(i));
  const plan = opts.planText ? parsePlans(opts.planText, view)[0] : undefined;
  const base = {...opts, plan};
  if (wf.type === 'initialCards') {
    const by = (re) => ((wf.options || []).find((o) => re.test(titleOf(o))) || {cards: []}).cards.map((c) => c.name);
    const corps = val('--corp').length ? val('--corp') : by(/corporation/i), preludes = by(/prelude/i);
    if (!offered.length) offered = by(/initial cards|cards to buy/i);
    const out = corps.map((corp) => {
      let pre = val('--prelude');
      if (!pre.length && preludes.length) {
        const ctx = contextOf(view, openingState(view, corp, [], opts));
        pre = preludes.map((n) => [n, V.valueCard(n, ctx, {buy: false}).value]).sort((a, b) => b[1] - a[1]).slice(0, 2).map((x) => x[0]);
      }
      return buyAdvice(view, offered, {...base, corp, preludes: pre});
    }).sort((a, b) => b.best.worth - a.best.worth);
    if (!out.length) return {text: 'BUY ADVICE: no corporation on offer in this prompt; pass --corp "Name"', advice: []};
    const rest = out.slice(1).map((a) => `  ${a.corp} with ${a.preludes.join(', ') || 'no preludes'}: buy ${a.best.buy.length} (${a.best.buy.join(', ') || 'none'}) -> ${signed(a.best.worth)} M€`);
    const head = buyAdviceText(out[0]).split('\n');
    return {text: [...head.slice(0, 15 - rest.length - 1), ...rest, '  (corporations compared on the purchase alone; preludes are value.js\'s top two unless given with --prelude)'].slice(0, 15).join('\n'), advice: out};
  }
  if (!offered.length && wf.type === 'card' && Array.isArray(wf.cards)) offered = wf.cards.map((c) => c.name);
  if (!offered.length) return {text: 'BUY ADVICE: no purchase prompt is pending; name the cards: buy-advice "Card A" "Card B"', advice: []};
  const a = buyAdvice(view, offered, {...base, corp: val('--corp')[0], preludes: val('--prelude')});
  // A draft pick keeps one card of the pack; the advice still says which of them would be worth buying.
  const draft = wf.type === 'card' && /pass the rest/i.test(titleOf(wf)) && !args.some((x) => !String(x).startsWith('--'));
  return {text: draft ? `(a draft pack, not a purchase: priced as if every card of it could be bought)\n${buyAdviceText(a).split('\n').slice(0, 14).join('\n')}` : buyAdviceText(a), advice: [a]};
}

module.exports = {rollout, compare, buyAdvice, parsePlans, parseItem, pricePlan, buyAdviceCommand, forecastRecord, rolloutText, compareText, buyAdviceText,
  initState, PACE, ROOM_PER_CITY};
