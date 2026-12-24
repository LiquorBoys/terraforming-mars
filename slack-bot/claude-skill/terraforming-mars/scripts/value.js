'use strict';
// Card valuation in megacredits (node only; pure functions of a context, no printing, no state).
//
//   valueCard(name, ctx)   -> {value, cost, net, parts: [{what, value}], confidence, note}
//   valueAction(name, ctx) -> the same shape for ONE use of a blue card's action now
//   valueLine(name, ctx)   -> 'worth ~31 now (prod 18, TR 9, tags 4) vs cost 9+3: +19 | conf high'
//   contextFromView(view)  -> ctx from the player view (GET /api/player)
//   neutralContext({gensLeft | generation, players}) -> a typical player at that point of the game, for rankings and tests
//
// Data: ../references/card-effects.json (extracted from the engine; schema in the lab's card-effects.SCHEMA.md) and
// ../references/card-overrides.json, hand work for cards whose effects the declarative data does not capture:
//   {v8, v5, v2, reason}       gross M€ value of the whole card (tags and cost excluded, requirement met) for a
//                              typical player with 8, 5 and 2 production phases left
//   {effect: {onPlay, action, victoryPoints, cardDiscount}}   optional: the card rewritten in the effects schema;
//                              when present the formula runs on it (so the context counts) instead of using v8/v5/v2
//   {extra8, extra5, extra2}   optional, with `effect`: M€ for what `effect` still leaves out
//   {act8, act5, act2}         optional: net M€ of one use of a hand-written action
//
// The model. Everything is converted to megacredits held NOW, with `g` = production phases still to come
// (`ctx.gensLeft`; 0 in the final generation). Money held earlier is worth more than money held later, because it
// can be reinvested: 1 M€ held with j phases left is worth m(j) = (1 + reinvestRate)^max(0, j - flatGens) M€ of the
// final generation. A victory point is worth vpEnd M€ of the final generation, so its price in today's money rises
// toward the end. One step of M€ production pays 1 M€ in each remaining production phase. Everything else is
// priced by what it converts to (8 heat -> a temperature step -> TR; 8 plants -> a greenery -> VP + TR; ...).

const path = require('path');

// Every tunable number. A tuning process varies these by self-play; valueCard reads nothing else.
const WEIGHTS = {
  // --- time value ---------------------------------------------------------------------------------------------
  // Return per generation on money reinvested in the engine. Default from card prices: the printed cards sell
  // 1 M€-production for about 4.5 M€ including the 3 M€ to buy the card (Sponsors 6+3 for 2, Acquired Company 10+3
  // for 3), and a card played around generation 2 of a nine-generation game collects about 7 times, so early money
  // roughly doubles by the end. 0.15 rather than the 0.12 that gives exactly 2: players pick better than average
  // cards, and cash is the binding constraint in the first generations.
  reinvestRate: 0.15,
  // Number of final generations in which reinvesting no longer pays (money is as good then as at the very end).
  // Default 2: a production card bought with two phases left returns at most 2 per step, under any card's price.
  flatGens: 2,
  // M€ per victory point in the final generation. Default from the standard projects, which are the market of last
  // resort: greenery 23 M€ for 1 VP + 1 TR = 11.5 each, asteroid 14 M€ for 1 TR.
  vpEnd: 12,

  // --- length of the game -------------------------------------------------------------------------------------
  // Last generation expected before any evidence, by number of players. Only neutralContext and the fallback
  // estimate read it; a real view uses the table's history in clock.js. Default 8.5 for 4 and 5 players: the 14
  // recorded games ran 7 to 12 generations, median 8.5.
  lastGenPrior: {1: 12, 2: 11, 3: 9.5, 4: 8.5, 5: 8.5, 6: 8},
  // The driver's clock.js forecast is trusted in proportion (generation / prior last generation)^this. Default 1:
  // the clock ignores production growth, so it is useless in generation 1 and good near the end.
  clockTrustPower: 1,

  // --- conversions --------------------------------------------------------------------------------------------
  // Fraction of a steel's / titanium's face value it is worth in hand. Defaults: steel pays only for building
  // tags and the last few are usually stranded; titanium has trade fees and richer cards to go to.
  steelUse: 0.8,
  titaniumUse: 0.9,
  // Fraction of heat / plants that ends up in a complete set of 8 before the end (and for plants, is not removed).
  heatUse: 0.85,
  plantUse: 0.9,
  // M€ of placement bonus and adjacency a greenery / ocean / city tile brings on average. Defaults from the
  // Tharsis map: ocean spaces average about 2 plants or a card; land spaces about 1 M€ plus the 2 M€ ocean rebate
  // when chosen well.
  greeneryBonus: 1.5,
  oceanBonus: 2.5,
  cityBonus: 2,
  specialTileBonus: 2,
  // VP a city on Mars ends up scoring from adjacent greeneries: placed early (cityVpGens or more phases left) and
  // placed in the final generation. Defaults: a city scores 2 to 3 when there is time to plant around it, 1 to 2
  // when it has to go next to greeneries that already exist.
  cityVpEarly: 2.2,
  cityVpLate: 1.2,
  cityVpGens: 4,
  // Extra M€ per generation one step of energy production is worth beyond the heat it decays into (trade fees at
  // 3 energy, energy-hungry cards), with and without colonies in the game. Default: a third of the energy feeds a
  // trade worth 9 M€ per 3 when colonies are in.
  energyPremium: 0.6,
  energyPremiumNoColonies: 0.3,
  // A track is treated as certainly open for a later conversion when at least this many steps are expected to
  // remain at that time; the chance falls linearly below it. Default 1.5: the last step is usually contested.
  openSteps: 1.5,
  // Temperature is normally the first track to close: it is expected to be maxed when this fraction of the
  // remaining game is still to come. Default 0.2, one to two generations before the end.
  tempClosesEarly: 0.2,
  // Venus steps per generation raised by the whole table (Venus does not have to close). Default from league
  // games ending around 20% Venus over 9 generations.
  venusStepsPerGen: 1.2,

  // --- cards --------------------------------------------------------------------------------------------------
  // M€ a drawn project card is worth. Default 3.5: you pay 3 to keep a researched card, and a free random draw is
  // worth about that on average after counting the ones you would not have bought.
  card: 3.5,
  // A card drawn with fewer than this many action generations left is worth proportionally less (no time to play it).
  cardFadeGens: 3,
  // Extra M€ per kept card for each card looked at and discarded ("look at 4, keep 2"), and for a tag-filtered draw.
  cardSelection: 0.75,
  cardFiltered: 1,
  // Cards played per generation, for pricing discounts. Default 3: a 4-5 player drafted game has the agent playing
  // 25 to 30 project cards over nine generations.
  cardsPlayedPerGen: 3,
  // A player holding a tag discount drafts toward it: the deck share of that tag is multiplied by this.
  tagAffinity: 1.5,
  // Share of a normal generation's card plays still to come in the current generation.
  currentGenShare: 0.5,
  // For pricing Advanced Alloys-type effects: the steel / titanium production a typical player averages over the
  // rest of a game (a player below it is assumed to grow toward it while metalGrowthGens or more phases remain),
  // and the metal per generation that comes from placement bonuses and card gains instead of production.
  // Defaults from the neutral profile: steel production goes 1 -> 3 and titanium 1 -> 2 over a game.
  typicalMetalProd: {steel: 2, titanium: 1.5},
  metalGrowthGens: 6,
  metalBonusPerGen: {steel: 0.5, titanium: 0.5},
  // Chance that a blue card's action really is used in a given later generation. Default 0.85: in the six
  // audited games the seat left an action or the resource for it unused seven times, resources get removed, and
  // the turn a use needs is sometimes better spent.
  actionUseProb: 0.85,
  // Net M€ one use of an action must bring before an unused action is worth flagging.
  actionWorthMargin: 1,
  // Share of the steps left on a global track that one player's repeatable action gets to take.
  actionTrackShare: 0.35,
  // Production steps a player gains later that an action can then spend ("decrease energy production 1 step to...").
  actionProdGrowth: 1,
  // Trades per generation a player with one fleet makes, and the M€ a trade nets over its 9 M€ fee.
  tradesPerGen: 0.8,
  tradeNet: 4,
  // A colony: one-off placement bonus in M€, and M€ per generation from colony bonuses when anyone trades there.
  colonyBase: 5,
  colonyPerGen: 1.2,

  // --- tags ---------------------------------------------------------------------------------------------------
  // Baseline M€ per tag for what the data cannot see (milestones, awards, future requirements and payoffs), at
  // full strength while tagFadeGens or more phases remain. Defaults are small on purpose; science is the tag most
  // often required, Jovian and Earth the ones most often multiplied.
  tag: {science: 2, jovian: 1.5, earth: 1, venus: 1, plant: 1, animal: 0.5, microbe: 0.5, space: 0.5, building: 0.5,
    power: 0.5, city: 0.5, wild: 3, event: 0, moon: 0, mars: 0, crime: 0, clone: 0},
  tagFadeGens: 4,
  // M€ for each tag that brings a held card one step closer to its tag requirement.
  unlockTag: 2,
  // Per-tag VP cards in hand (not yet played) count at this fraction.
  handMultiplier: 0.5,
  // Tags of that kind a player adds per generation, for cards scoring per tag.
  tagGrowthPerGen: {jovian: 0.35, venus: 0.5, earth: 0.5, science: 0.5, default: 0.4},

  // --- requirements -------------------------------------------------------------------------------------------
  // Generations to find and play one missing tag, and the chance of managing it, per missing tag.
  gensPerMissingTag: 1.2,
  missingTagProb: 0.9,
  // A tag already in hand takes this long to put into play.
  gensPerHandTag: 0.5,
  // Delay and chance for requirements the context cannot check (resource types, plants removed, ...).
  otherReqDelay: 1.5,
  otherReqProb: 0.7,
  // Chance, per generation of waiting, that a card waiting on a requirement still gets played with the time the
  // estimate assumes (the game ends early, the track is met in the last generation, the hand moves on).
  // Default 0.9: this table's games end a generation or more before a capacity forecast says, one time in three.
  delayProbPerGen: 0.9,
  // Generations to gain one step of a production a card needs to give up (energy for a city, say).
  gensPerMissingProd: 1,
  // M€ per step of requirement leeway (Adaptation Technology) per card played with a global requirement.
  reqBonusPerStep: 0.6,

  // --- milestones and awards ----------------------------------------------------------------------------------
  // A milestone is 5 VP for 8 M€. A card that completes one is credited with that times the chance the claim
  // goes through (a slot is still free on our turn, the 8 M€ is there); a card that leaves it one step short
  // with a fraction of it. Defaults: the audits found milestones lost by one step and left unclaimed with the
  // cash in hand, so completion is far from certain.
  milestoneVp: 5,
  milestoneCost: 8,
  milestoneClaimProb: 0.6,
  milestoneNearShare: 0.25,
  // An award is 5 VP for first and 2 for second, so passing the leader swings 3 VP. Credited at these chances
  // when the award is funded already and when it is not (it may never be).
  awardSwingVp: 3,
  awardFundedProb: 0.7,
  awardUnfundedProb: 0.15,
  // VP per step by which a card extends a lead, or closes part of a gap, on an award.
  awardStepVp: 0.3,

  // --- draft ----------------------------------------------------------------------------------------------------
  // draftLines explains the receiver's worth when their net reaches this, or beats ours by draftGapNet.
  draftHighNet: 8,
  draftGapNet: 4,

  // --- other players ------------------------------------------------------------------------------------------
  // Chance that some opponent has what an attack removes.
  attackAvailable: 0.7,
  // VP per card resource when nothing in play says otherwise, and the factor when no card can hold it yet.
  resourceVp: {Animal: 0.5, Microbe: 0.25, Floater: 0.25, Science: 0.3, Asteroid: 0.3, Fighter: 0.5, default: 0.25},
  noHostFactor: 0.3,
  // Cities and colonies the whole table adds per generation, for cards scoring on them.
  citiesPerGenPerPlayer: 0.3,
  coloniesPerGenPerPlayer: 0.25,
  // Tiles assumed adjacent to a card's own tile for "per adjacent ocean/city" VP.
  adjacentTiles: 1.5,
};

const TAGS = ['building', 'space', 'science', 'power', 'earth', 'jovian', 'venus', 'plant', 'microbe', 'animal', 'city',
  'event', 'wild', 'moon', 'mars', 'crime'];
const UNITS = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
const TRACK_MAX = {temperature: 8, oxygen: 14, oceans: 9, venus: 30};
const TRACK_STEP = {temperature: 2, oxygen: 1, oceans: 1, venus: 2};
const TRACK_MIN = {temperature: -30, oxygen: 0, oceans: 0, venus: 0};
const FRIENDS_MODULES = ['base', 'corpera', 'promo', 'venus', 'colonies', 'prelude', 'prelude2'];
const PROJECT = new Set(['automated', 'active', 'event']);
const CITY_TILES = new Set([2, 3, 20, 37]); // city, capital, ocean city, red city (TileType numbers in the view)

let DB, OVERRIDES, TAG_SHARE;
function db() {
  if (!DB) DB = require(path.join(__dirname, '..', 'references', 'card-effects.json'));
  return DB;
}
function overrides() {
  if (!OVERRIDES) {
    try { OVERRIDES = require(path.join(__dirname, '..', 'references', 'card-overrides.json')); } catch { OVERRIDES = {}; }
  }
  return OVERRIDES;
}
// The card record valueCard works on: the extracted one, with a hand-written `effect` laid over it when there is one.
function cardOf(name) {
  const card = db()[name];
  const o = overrides()[name];
  if (!card || !o || !o.effect) return card;
  return {...card, ...o.effect, hasAction: card.hasAction || !!o.effect.action, customLevel: 'patched', override: o};
}
/** for testing, and for checking a ratings file before it is merged */
function setOverrides(o) {
  OVERRIDES = o;
}
let MA;
// Milestone and award definitions extracted from the engine: {milestones: {name: {threshold, tags, description}},
// awards: {name: {tags, description}}}. Empty when the file is absent.
function maDefs() {
  if (!MA) {
    try { MA = require(path.join(__dirname, '..', 'references', 'ma-effects.json')); } catch { MA = {milestones: {}, awards: {}}; }
  }
  return MA;
}
// Share of the friends' project deck carrying each tag (and 'event' for the card type, 'requirement' for cards
// with any requirement), for pricing tag discounts.
function tagShare() {
  if (TAG_SHARE) return TAG_SHARE;
  const deck = Object.values(db()).filter((c) => FRIENDS_MODULES.includes(c.module) && PROJECT.has(c.type));
  TAG_SHARE = {};
  for (const t of TAGS) TAG_SHARE[t] = deck.filter((c) => c.tags.includes(t)).length / deck.length;
  TAG_SHARE.event = deck.filter((c) => c.type === 'event').length / deck.length;
  TAG_SHARE.requirement = deck.filter((c) => c.requirements.length > 0).length / deck.length;
  TAG_SHARE.global = deck.filter((c) => c.requirements.some((r) => TRACK_MAX[r.type] !== undefined)).length / deck.length;
  return TAG_SHARE;
}

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const round1 = (x) => Math.round(x * 10) / 10;

// ---------------------------------------------------------------------------------------------------------------
// Time value

// Final-generation M€ that 1 M€ held with `j` production phases left is worth.
function m(j) {
  return Math.pow(1 + WEIGHTS.reinvestRate, Math.max(0, j - WEIGHTS.flatGens));
}
// Sum of f(i) over the production phases still to come when `j` remain: i = j-1 (the next one) down to 0 (the
// last). A fractional `j` counts the earliest phase fractionally.
function sumPhases(j, f) {
  let s = 0;
  const n = Math.floor(j + 1e-9);
  for (let i = 0; i < n; i++) s += f(i);
  if (j - n > 1e-9) s += (j - n) * f(n);
  return s;
}

// Expected steps left on a global track when `j` phases remain, given the steps left now. The tracks are assumed
// to run down evenly until the game ends (temperature a little sooner; Venus at the table's usual pace).
function stepsAt(ctx, track, j) {
  const now = ctx.stepsLeft[track] ?? 0;
  const g0 = ctx.gensLeft;
  if (j >= g0 - 1e-9) return now;
  if (track === 'venus') return Math.max(0, now - WEIGHTS.venusStepsPerGen * (g0 - j));
  const frac = (j + 1) / (g0 + 1);
  if (track === 'temperature') {
    const c = WEIGHTS.tempClosesEarly;
    return now * clamp((frac - c) / (1 - c), 0, 1);
  }
  return now * frac;
}
// Chance that a conversion made when `j` phases remain still finds the track open.
function openChance(ctx, track, j) {
  const s = stepsAt(ctx, track, j);
  if (j >= ctx.gensLeft - 1e-9) return s >= 1 ? 1 : 0;
  return clamp(s / WEIGHTS.openSteps, 0, 1);
}

// Unit values in M€ held at the time, when `j` production phases remain.
//
// `...Prod` is one step of production gained at that time; the bare names are one unit of stock gained then.
function unitValues(ctx, j) {
  const W = WEIGHTS;
  j = Math.max(0, j);
  const vpAt = (i) => W.vpEnd / m(i);
  const mcProdAt = (i) => sumPhases(i, m) / m(i);
  const trAt = (i) => vpAt(i) + mcProdAt(i);
  const heatAt = (i) => trAt(i) / 8 * openChance(ctx, 'temperature', i) * W.heatUse;
  const greeneryAt = (i) => vpAt(i) + trAt(i) * openChance(ctx, 'oxygen', i) + W.greeneryBonus;
  const plantAt = (i) => greeneryAt(i) / 8 * W.plantUse;
  const premium = ctx.colonies === false ? W.energyPremiumNoColonies : W.energyPremium;
  const energyAt = (i) => (i >= 1 ? heatAt(i - 1) * m(i - 1) / m(i) : 0) + premium;
  const flow = (unitAt) => sumPhases(j, (i) => unitAt(i) * m(i)) / m(j);
  const steel = (ctx.steelValue ?? 2) * W.steelUse;
  const titanium = (ctx.titaniumValue ?? 3) * W.titaniumUse;
  const cardAt = (i) => W.card * Math.min(1, (i + 1) / W.cardFadeGens);
  const cityVp = W.cityVpLate + (W.cityVpEarly - W.cityVpLate) * Math.min(1, j / W.cityVpGens);
  return {
    gensLeft: j,
    megacredits: 1,
    vp: vpAt(j),
    tr: trAt(j),
    megacreditsProd: mcProdAt(j),
    steel, titanium,
    steelProd: steel * mcProdAt(j),
    titaniumProd: titanium * mcProdAt(j),
    plants: plantAt(j),
    plantsProd: flow(plantAt),
    heat: heatAt(j),
    heatProd: flow(heatAt),
    energy: energyAt(j),
    energyProd: flow(energyAt),
    card: cardAt(j),
    greenery: greeneryAt(j),
    ocean: trAt(j) * (stepsAt(ctx, 'oceans', j) >= 1 ? 1 : clamp(stepsAt(ctx, 'oceans', j), 0, 1)) + W.oceanBonus,
    city: cityVp * vpAt(j) + W.cityBonus,
    colony: W.colonyBase + W.colonyPerGen * (W.currentGenShare + mcProdAt(j)),
    // "Per generation from now on" multiplier for things that happen once in each generation's action phase,
    // paying the same nominal amount each time: the rest of this generation plus every later one.
    perGen: W.currentGenShare + mcProdAt(j),
    // Multiplier for one use per generation of an action, the current generation included, of something worth
    // 1 M€ at the time it is used.
    perUse: sumPhases(j + 1, m) / m(j),
  };
}

// Sum over one use per generation (this one included) of `useAt(i)`, a value in M€ of that time, in M€ of now.
function sumUses(j, useAt) {
  return sumPhases(j + 1, (i) => Math.max(0, useAt(i)) * m(i)) / m(j);
}

// ---------------------------------------------------------------------------------------------------------------
// Context

const zeroUnits = () => ({megacredits: 0, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0});

// Fills in everything valueCard reads, from a partial context.
function makeContext(partial = {}) {
  const globals = {temperature: -30, oxygen: 0, oceans: 0, venus: 0, ...(partial.globals || {})};
  // `partial.max`: the tops of the tracks on this game's board (clock.js `maxima`); the standard ones without it.
  const max = {...TRACK_MAX, ...(partial.max || {})};
  const stepsLeft = {};
  for (const k of Object.keys(TRACK_MAX)) stepsLeft[k] = Math.max(0, (max[k] - globals[k]) / TRACK_STEP[k]);
  const players = partial.players ?? 4;
  const generation = partial.generation ?? 1;
  const prior = WEIGHTS.lastGenPrior[players] ?? 9;
  const gensLeft = partial.gensLeft ?? Math.max(0, (partial.lastGen ?? prior) - generation);
  const tags = {};
  for (const t of TAGS) tags[t] = partial.tags?.[t] ?? 0;
  return {
    generation, gensLeft, lastGen: partial.lastGen ?? generation + gensLeft, players,
    tags,
    production: {...zeroUnits(), ...(partial.production || {})},
    stock: {...zeroUnits(), ...(partial.stock || {})},
    tr: partial.tr ?? 20,
    steelValue: partial.steelValue ?? 2,
    titaniumValue: partial.titaniumValue ?? 3,
    cardCost: partial.cardCost ?? 3,
    discounts: {all: 0, byTag: {}, requirement: 0, ...(partial.discounts || {})},
    reqBonus: partial.reqBonus ?? 0,
    globals, max, stepsLeft: {...stepsLeft, ...(partial.stepsLeft || {})},
    tableau: partial.tableau || [],
    cardResources: partial.cardResources || {},
    hand: partial.hand || [],
    cities: {all: 0, mine: 0, onMars: 0, ...(partial.cities || {})},
    greeneries: {all: 0, mine: 0, ...(partial.greeneries || {})},
    coloniesCount: {all: 0, mine: 0, ...(partial.coloniesCount || {})},
    fleets: partial.fleets ?? 1,
    allTags: partial.allTags || undefined,
    venus: partial.venus ?? true,
    colonies: partial.colonies ?? true,
    turmoil: partial.turmoil ?? false,
  };
}

// Production phases still to come and the last generation: {gensLeft, lastGen, source}.
//
// From the table's own history (clock.js `tableForecast`, generations left with the current one included), which
// every module shares. `source` is 'table' when the forecast had the steps left at the start of the generation
// (`game.stepsAtGenerationStart`, which the driver records; the server reports nothing of the kind during a
// game), 'table-now' when it had to use the steps left right now and so reads a little too close to the end.
// The capacity forecast blended with the prior is used only if clock.js has no `tableForecast`.
function gensLeftOf(view) {
  const g = view.game;
  if (g.phase === 'end') return {gensLeft: 0, lastGen: g.generation, source: 'end'};
  const clock = require('./clock.js');
  if (typeof clock.tableForecast === 'function') {
    const f = clock.tableForecast(g);
    return {gensLeft: Math.max(0, f.left - 1), lastGen: g.generation + Math.max(0, f.left - 1), source: f.exact === false ? 'table-now' : 'table'};
  }
  const lastGen = estimateLastGen(view);
  return {gensLeft: Math.max(0, lastGen - g.generation), lastGen, source: 'capacity'};
}

// The last generation from the driver's capacity forecast (the FORECAST line of clock.js) blended with the prior
// for this number of players; early on the prior dominates, because that forecast ignores production growth.
function estimateLastGen(view) {
  const g = view.game.generation, n = view.players.length;
  const prior = WEIGHTS.lastGenPrior[n] ?? 9;
  let likely, earliest;
  try {
    const text = require('./clock.js').clock({v: view});
    const mm = /FORECAST last gen: earliest (\S+) .*?\| likely (\S+)/.exec(text);
    if (mm) {
      earliest = /^\d+$/.test(mm[1]) ? Number(mm[1]) : undefined;
      likely = /^\d+$/.test(mm[2]) ? Number(mm[2]) : g + 12;
    }
  } catch { /* a view the clock cannot read: fall back to the prior */ }
  if (view.game.phase === 'end') return g;
  if (likely === undefined) return Math.max(g, prior);
  const w = Math.pow(clamp(g / prior, 0, 1), WEIGHTS.clockTrustPower);
  let last = (1 - w) * Math.max(prior, g) + w * likely;
  if (earliest !== undefined) last = Math.max(last, earliest);
  return Math.max(g, last);
}

// Where `color` stands on each open milestone and each award, from the view's scores:
// {milestones: [{name, score, need, threshold, tags, claimable}], awards: [{name, score, lead, rank, funded, tags}],
// milestonesLeft}. `need` and `tags` come from ../references/ma-effects.json and are undefined when it has no entry.
function standing(view, color) {
  const g = view.game, defs = maDefs();
  const claimed = (g.milestones || []).filter((x) => x.color || x.playerName).length;
  const milestones = [];
  if (claimed < 3) {
    for (const x of g.milestones || []) {
      if (x.color || x.playerName) continue;
      const mine = (x.scores || []).find((s) => s.color === color);
      if (!mine) continue;
      const def = defs.milestones[x.name] || {};
      milestones.push({name: x.name, score: mine.score, threshold: def.threshold, tags: def.tags || undefined,
        need: def.threshold !== undefined ? Math.max(0, def.threshold - mine.score) : undefined, claimable: !!mine.claimable});
    }
  }
  const awards = [];
  for (const x of g.awards || []) {
    const mine = (x.scores || []).find((s) => s.color === color);
    if (!mine) continue;
    const others = (x.scores || []).filter((s) => s.color !== color).map((s) => s.score);
    const lead = others.length ? Math.max(...others) : 0;
    awards.push({name: x.name, score: mine.score, lead, rank: 1 + others.filter((n) => n > mine.score).length,
      funded: !!(x.color || x.playerName), tags: (defs.awards[x.name] || {}).tags || undefined});
  }
  return {milestones, awards, milestonesLeft: Math.max(0, 3 - claimed),
    awardsLeft: Math.max(0, 3 - (g.awards || []).filter((x) => x.color || x.playerName).length)};
}

// Card discounts the tableau gives: {all, byTag: {tag: M€}, requirement}.
function discountsOf(names) {
  const d = {all: 0, byTag: {}, requirement: 0};
  for (const n of names) {
    const c = db()[n];
    if (!c) continue;
    for (const x of c.cardDiscount || []) {
      if (!x.tag) d.all += x.amount;
      else d.byTag[x.tag] = (d.byTag[x.tag] || 0) + x.amount;
    }
    if (n === 'Cutting Edge Technology') d.requirement += 2; // hand-written getCardDiscount: cards with a requirement
  }
  return d;
}

/**
 * The valuation context of any player at the table, from what the view shows of them: tags, production,
 * resources, tableau and the resources on it, discounts, and their standing on milestones and awards.
 *
 * `color` defaults to the viewer. The hand is known only for the viewer; for anyone else `ctx.hand` is empty and
 * `ctx.handSize` is the count.
 */
function contextFor(view, color) {
  const g = view.game;
  const me = view.thisPlayer?.color;
  color = color ?? me;
  const p = color === me && view.thisPlayer ? view.thisPlayer : view.players.find((o) => o.color === color);
  if (!p) throw new Error(`no player with color ${color} in this view`);
  const tableau = (p.tableau || []).map((c) => c.name);
  const cardResources = {};
  for (const c of p.tableau || []) if (c.resources) cardResources[c.name] = c.resources;
  const end = gensLeftOf(view);
  const discounts = discountsOf(tableau);
  discounts.all += p.cardDiscount || 0;
  let reqBonus = 0;
  for (const n of tableau) {
    const b = db()[n]?.globalParameterRequirementBonus;
    if (b && !b.nextCardOnly && !b.parameter) reqBonus += b.steps;
  }
  const cities = {all: 0, mine: 0, onMars: 0}, greeneries = {all: 0, mine: 0};
  for (const s of g.spaces || []) {
    if (s.tileType === undefined) continue;
    if (CITY_TILES.has(s.tileType)) {
      cities.all++;
      if (s.spaceType !== 'colony') cities.onMars++;
      if (s.color === p.color) cities.mine++;
    } else if (s.tileType === 0) {
      greeneries.all++;
      if (s.color === p.color) greeneries.mine++;
    }
  }
  if (!(g.spaces || []).length) {
    cities.all = view.players.reduce((s, o) => s + (o.citiesCount || 0), 0);
    cities.onMars = cities.all;
    cities.mine = p.citiesCount || 0;
  }
  const allTags = {};
  for (const o of view.players) for (const [t, n] of Object.entries(o.tags || {})) allTags[t] = (allTags[t] || 0) + n;
  const ex = g.gameOptions?.expansions || {};
  const ctx = makeContext({
    generation: g.generation, lastGen: end.lastGen, gensLeft: end.gensLeft, players: view.players.length,
    tags: p.tags || {},
    production: {megacredits: p.megacreditProduction, steel: p.steelProduction, titanium: p.titaniumProduction,
      plants: p.plantProduction, energy: p.energyProduction, heat: p.heatProduction},
    stock: {megacredits: p.megacredits, steel: p.steel, titanium: p.titanium, plants: p.plants, energy: p.energy, heat: p.heat},
    tr: p.terraformRating, steelValue: p.steelValue, titaniumValue: p.titaniumValue, cardCost: p.cardCost ?? 3,
    discounts, reqBonus,
    globals: {temperature: g.temperature, oxygen: g.oxygenLevel, oceans: g.oceans, venus: g.venusScaleLevel},
    max: require('./clock.js').maxima(g),
    tableau, cardResources, hand: color === me ? (view.cardsInHand || []).map((c) => c.name) : [],
    cities, greeneries,
    coloniesCount: {mine: p.coloniesCount || 0, all: (g.colonies || []).reduce((s, c) => s + (c.colonies || []).length, 0)},
    fleets: p.fleetSize ?? 1, allTags,
    venus: ex.venus ?? g.gameOptions?.venusNextExtension ?? true,
    colonies: ex.colonies ?? g.gameOptions?.coloniesExtension ?? (g.colonies || []).length > 0,
    turmoil: ex.turmoil ?? g.gameOptions?.turmoilExtension ?? false,
  });
  if (color === me) {
    // The server's own figures for the viewer: the cost of each hand card after every discount, and, when the
    // pending menu offers "Play project card", exactly the cards that can be played right now.
    const menu = playMenu(view);
    ctx.costs = {};
    for (const c of view.cardsInHand || []) if (typeof c.calculatedCost === 'number') ctx.costs[c.name] = c.calculatedCost;
    for (const c of menu || []) if (typeof c.calculatedCost === 'number') ctx.costs[c.name] = c.calculatedCost;
    if (menu) ctx.playableNow = menu.filter((c) => !c.isDisabled).map((c) => c.name);
  }
  ctx.color = color;
  ctx.name = p.name;
  ctx.gensLeftSource = end.source;
  ctx.handSize = color === me ? ctx.hand.length : p.cardsInHandNbr ?? 0;
  ctx.ma = standing(view, color);
  return ctx;
}

// The cards of the pending "Play project card" option (the server lists only what can be played now), or
// undefined when the view has no such menu: not our turn, or the research and draft phases.
function playMenu(view) {
  const wf = view.waitingFor;
  if (!wf) return undefined;
  const title = (o) => (typeof o.title === 'string' ? o.title : o.title?.message ?? '');
  const option = [wf, ...(wf.options || [])].find((o) => o && o.type === 'projectCard' && /^Play project card/i.test(title(o)));
  // An action-phase menu without the option means nothing in hand can be played.
  if (!option) return wf.type === 'or' && (wf.options || []).some((o) => /^(Pass for this generation|Standard projects)/i.test(title(o))) ? [] : undefined;
  return option.cards || [];
}

/** The valuation context for the player whose view this is: `contextFor(view)`. */
function contextFromView(view) {
  return contextFor(view);
}

// A typical player's context with `gensLeft` production phases to go: nobody in particular, for rankings and tests.
function neutralContext({gensLeft, generation, players = 4} = {}) {
  const lastGen = WEIGHTS.lastGenPrior[players] ?? 9;
  if (gensLeft === undefined) gensLeft = Math.max(0, lastGen - (generation ?? 2));
  generation = generation ?? Math.max(1, Math.round(lastGen - gensLeft));
  const t = clamp(1 - gensLeft / (lastGen - 1), 0, 1); // 0 at the start, 1 at the end
  const mix = (a, b) => Math.round(a + (b - a) * t);
  return makeContext({
    generation, gensLeft, lastGen, players,
    tags: {building: mix(2, 8), space: mix(1, 5), science: mix(1, 4), power: mix(1, 3), earth: mix(1, 4), jovian: mix(0, 1),
      venus: mix(0, 3), plant: mix(0, 3), microbe: mix(0, 2), animal: mix(0, 1), city: mix(0, 3), event: mix(0, 6)},
    production: {megacredits: mix(3, 18), steel: mix(1, 3), titanium: mix(1, 2), plants: mix(1, 5), energy: mix(1, 4), heat: mix(1, 7)},
    stock: {megacredits: mix(30, 45), steel: 2, titanium: 1, plants: 3, energy: mix(1, 4), heat: 4},
    tr: mix(20, 36),
    globals: {temperature: -30 + 2 * mix(0, 19), oxygen: mix(0, 14), oceans: mix(0, 9), venus: 2 * mix(0, 10)},
    cities: {all: mix(1, 3 * players), mine: mix(0, 3), onMars: mix(1, 3 * players - 2)},
    greeneries: {all: mix(0, 4 * players), mine: mix(0, 4)},
    coloniesCount: {all: mix(0, 2 * players), mine: mix(0, 2)},
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Effects

// Evaluates an engine countable (number, or {tag|cities|colonies|..., each, per}) for this player.
function count(c, card, ctx, played) {
  if (c === undefined || c === null) return 0;
  if (typeof c === 'number') return c;
  let sum = 0;
  if (c.tag !== undefined) {
    for (const tag of [].concat(c.tag)) {
      if (c.others !== true) {
        sum += (ctx.tags[tag] || 0) + (tag === 'wild' ? 0 : ctx.tags.wild || 0);
        if (!played) sum += card.tags.filter((t) => t === tag).length; // the engine counts the card being played
      }
      if (c.all === true || c.others === true) {
        const mine = ctx.tags[tag] || 0;
        sum += ctx.allTags ? Math.max(0, (ctx.allTags[tag] || 0) - mine) : mine * (ctx.players - 1);
      }
    }
  }
  if (c.cities !== undefined) {
    const where = c.cities.where;
    sum += c.all === false ? ctx.cities.mine : where === 'onmars' ? ctx.cities.onMars : where === 'offmars' ? ctx.cities.all - ctx.cities.onMars : ctx.cities.all;
  }
  if (c.greeneries !== undefined) sum += c.all === false ? ctx.greeneries.mine : ctx.greeneries.all;
  if (c.oceans !== undefined) sum += ctx.globals.oceans;
  if (c.colonies !== undefined) sum += c.all ? ctx.coloniesCount.all : ctx.coloniesCount.mine;
  if (c.resourcesHere !== undefined) sum += ctx.cardResources[card.name] || 0;
  if (c.floaters !== undefined) {
    for (const [n, k] of Object.entries(ctx.cardResources)) if (db()[n]?.resourceType === 'Floater') sum += k;
  }
  if (c.eventsPlayed !== undefined) sum += c.all ? (ctx.allTags ? ctx.allTags.event || 0 : (ctx.tags.event || 0) * ctx.players) : ctx.tags.event || 0;
  if (c.each !== undefined) sum *= c.each;
  if (c.per !== undefined) sum = Math.floor(sum / c.per);
  return sum;
}

// VP one resource on `host` is worth through its printed "1 VP per N resources", or undefined.
function vpPerResource(host) {
  const vp = host?.victoryPoints;
  if (vp && typeof vp === 'object' && vp.resourcesHere !== undefined) return (vp.each ?? 1) / (vp.per ?? 1);
  return undefined;
}

// M€ one card resource of `type` is worth to this player when `j` phases remain, placed on any card they choose.
function resourceAnywhere(type, tag, ctx, V) {
  const W = WEIGHTS;
  const hosts = ctx.tableau.map((n) => db()[n]).filter((c) => c && c.resourceType && (type ? c.resourceType === type : !tag || c.tags.includes(tag)));
  const fallback = (W.resourceVp[type] ?? W.resourceVp.default) * V.vp;
  if (hosts.length === 0) return {value: fallback * W.noHostFactor, sure: false};
  const scoring = hosts.filter((c) => vpPerResource(c) !== undefined).sort((a, b) => vpPerResource(b) - vpPerResource(a));
  return scoring.length ? {value: vpPerResource(scoring[0]) * V.vp, sure: true, host: scoring[0].name} : {value: fallback, sure: false};
}

const add = (parts, what, value) => { if (Math.abs(value) > 1e-9) parts.push({what, value}); };

// M€ of raising `track` by `k` steps when `j` phases remain.
function stepsValue(ctx, track, k, j, V) {
  const left = stepsAt(ctx, track, j);
  let n = 0;
  for (let s = 0; s < Math.abs(k); s++) n += clamp(left - s, 0, 1);
  return Math.sign(k) * n * V.tr;
}

// Value in M€ of one unit of each standard resource in stock, and of one production step.
const stockValue = (V, r) => (r === 'megacredits' ? 1 : V[r]);
const prodValue = (V, r) => V[r + 'Prod'];

// The parts of one effect record, valued when `j` phases remain. `self` carries {resource: M€ per resource on
// this card} when the caller has worked it out (actions that add to and spend from the card).
function effectParts(e, card, ctx, j, flags, self) {
  const W = WEIGHTS;
  const V = unitValues(ctx, j);
  const parts = [];
  if (!e) return parts;
  const played = flags.played === true;
  const n = (c) => count(c, card, ctx, played);

  for (const [r, c] of Object.entries(e.production || {})) add(parts, 'prod', n(c) * prodValue(V, r));
  for (const [r, c] of Object.entries(e.stock || {})) add(parts, r === 'megacredits' ? 'M€' : 'res', n(c) * stockValue(V, r));
  if (e.standardResource) add(parts, 'res', e.standardResource.count * Math.max(V.titanium, V.steel, V.plants, V.heat, 1));
  if (e.tr !== undefined) add(parts, 'TR', n(e.tr) * V.tr);
  for (const [track, k] of Object.entries(e.global || {})) {
    if (track === 'venus' && ctx.venus === false) continue;
    add(parts, 'TR', stepsValue(ctx, track, k, j, V));
  }
  if (e.oceans) {
    add(parts, 'TR', stepsValue(ctx, 'oceans', e.oceans, j, V));
    add(parts, 'tiles', Math.min(e.oceans, Math.ceil(stepsAt(ctx, 'oceans', j))) * W.oceanBonus);
  }
  if (e.greeneries) {
    add(parts, 'VP', e.greeneries * V.vp);
    add(parts, 'TR', stepsValue(ctx, 'oxygen', e.greeneries, j, V));
    add(parts, 'tiles', e.greeneries * W.greeneryBonus);
  }
  if (e.cities) {
    if (e.citySpace !== undefined) add(parts, 'tiles', 1); // off-board city: no adjacency, counts for city effects only
    else add(parts, 'tiles', V.city);
    flags.estimated = true;
  }
  if (e.tile) {
    add(parts, 'tiles', CITY_TILE_NAMES.has(e.tile.type) ? V.city : W.specialTileBonus);
    flags.estimated = true;
  }
  if (e.drawCards) {
    const d = e.drawCards, looked = n(d.count), kept = d.keep ?? looked;
    let each = V.card + (kept > 0 ? W.cardSelection * (looked - kept) / kept : 0);
    if (d.tag || d.type || d.resource) each += W.cardFiltered;
    if (d.pay) each = Math.max(0, each - ctx.cardCost) + W.cardSelection;
    add(parts, 'cards', kept * each);
  }
  for (const a of e.addResources || []) {
    const k = n(a.count);
    if (a.to === 'self') {
      const known = self?.resource > 0 ? self.resource : undefined;
      const rate = known ?? (W.resourceVp[a.type] ?? W.resourceVp.default) * V.vp;
      add(parts, vpPerResource(card) !== undefined && known !== undefined && Math.abs(known - vpPerResource(card) * V.vp) < 1e-9 ? 'VP' : 'res', k * rate);
      if (known === undefined) flags.estimated = true;
    } else {
      // The card being played can hold its own type too, once it is on the table.
      const own = hostsOwn(card, a) ? Math.max(vpPerResource(card) !== undefined ? vpPerResource(card) * V.vp : 0, self?.resource ?? 0) || undefined : undefined;
      const r = resourceAnywhere(a.type, a.tag, ctx, V);
      const value = own !== undefined ? Math.max(own, r.sure ? r.value : 0) : r.value;
      if (r.sure && r.host && flags.reasons && k * r.value >= 3) flags.reasons.push(`feeds their ${r.host}`);
      add(parts, 'res', k * value);
      if (own === undefined && !r.sure) flags.estimated = true;
    }
  }
  if (e.removeResources) {
    const share = 1 / Math.max(1, ctx.players - 1);
    if (e.removeResources.source !== 'self') {
      add(parts, 'attack', n(e.removeResources.count) * (W.resourceVp[e.removeResources.type] ?? W.resourceVp.default) * V.vp * W.attackAvailable * share);
      flags.estimated = true;
    }
  }
  if (e.decreaseAnyProduction) {
    const share = 1 / Math.max(1, ctx.players - 1);
    add(parts, 'attack', e.decreaseAnyProduction.count * prodValue(V, e.decreaseAnyProduction.type) * W.attackAvailable * share);
    flags.estimated = true;
  }
  if (e.removeAnyPlants) {
    add(parts, 'attack', e.removeAnyPlants * V.plants * W.attackAvailable / Math.max(1, ctx.players - 1));
    flags.estimated = true;
  }
  if (e.lose) {
    for (const [r, c] of Object.entries(e.lose.production || {})) add(parts, 'prod', -Math.min(n(c), Math.max(0, ctx.production[r] + (r === 'megacredits' ? 5 : 0))) * prodValue(V, r));
    for (const [r, c] of Object.entries(e.lose.stock || {})) add(parts, 'res', -Math.min(n(c), ctx.stock[r] || 0) * stockValue(V, r));
  }
  if (e.spend) add(parts, 'spend', -spendCost(e.spend, card, ctx, V, self));
  for (const [key, r, use] of [['steelValue', 'steel', W.steelUse], ['titaniumValue', 'titanium', W.titaniumUse]]) {
    if (!e[key]) continue;
    const prod = ctx.production[r];
    const expected = prod + Math.max(0, W.typicalMetalProd[r] - prod) * Math.min(1, j / W.metalGrowthGens);
    add(parts, 'metal', e[key] * use * (ctx.stock[r] + (expected + W.metalBonusPerGen[r]) * V.perGen));
    flags.estimated = true;
  }
  if (e.greeneryDiscount) {
    const plantsPerGen = ctx.production.plants + 1;
    add(parts, 'res', e.greeneryDiscount * (plantsPerGen / 7 - plantsPerGen / 8) * V.greenery * V.perGen);
    flags.estimated = true;
  }
  if (e.colonies) {
    const c = e.colonies;
    if (ctx.colonies === false) flags.dead = 'colonies are not in this game';
    if (c.buildColony) add(parts, 'colony', V.colony);
    if (c.addTradeFleet) add(parts, 'colony', c.addTradeFleet * W.tradeNet * W.tradesPerGen * V.perGen);
    if (c.tradeDiscount) add(parts, 'colony', c.tradeDiscount * W.tradesPerGen * Math.max(1, ctx.fleets) * V.perGen);
    if (c.tradeOffset) add(parts, 'colony', c.tradeOffset * 1.5 * W.tradesPerGen * Math.max(1, ctx.fleets) * V.perGen);
    flags.estimated = true;
  }
  if (e.or) {
    let best;
    for (const option of e.or) {
      const p = effectParts(option, card, ctx, j, flags, self);
      const total = p.reduce((s, x) => s + x.value, 0);
      if (!best || total > best.total) best = {total, parts: p};
    }
    if (best) parts.push(...best.parts);
  }
  for (const k of ['turmoil', 'moon', 'underworld', 'other']) if (e[k]) flags.unmodelled = k;
  return parts;
}
const CITY_TILE_NAMES = new Set(['CITY', 'CAPITAL', 'OCEAN_CITY', 'RED_CITY']);

// M€ a `spend` clause costs when `j` phases remain (V are the unit values then).
function spendCost(spend, card, ctx, V, self) {
  let cost = 0;
  for (const r of UNITS) if (spend[r]) cost += spend[r] * stockValue(V, r);
  if (spend.resourcesHere) {
    cost += spend.resourcesHere * (self?.resource ?? 0);
  }
  if (spend.resourceFromAnyCard) cost += resourceAnywhere(spend.resourceFromAnyCard.type, undefined, ctx, V).value;
  if (spend.cards) cost += spend.cards * 1; // a card you would discard is one you would otherwise sell for 1
  return cost;
}

// An action option with "remove N resources of this card's own type from any card", when the option adds none,
// read as spending N of the card's own resources: that is what it is when the card is the only host.
//
// Likewise "add N to ANY card" of a kind this card itself holds is read as adding to this card, the one host
// certain to be there.
function asSpend(o, card) {
  if ((o.addResources || []).some((x) => hostsOwn(card, x))) {
    o = {...o, addResources: o.addResources.map((x) => (hostsOwn(card, x) ? {...x, to: 'self'} : x))};
  }
  const rm = o.removeResources;
  if (!rm || rm.source === 'opponents' || rm.type !== card.resourceType || (o.addResources || []).some((x) => x.to === 'self')) return o;
  const {removeResources, ...rest} = o;
  return {...rest, spend: {...(o.spend || {}), resourcesHere: (o.spend?.resourcesHere || 0) + (typeof rm.count === 'number' ? rm.count : 1)}};
}
// True when an "add to any card" clause can put its resources on `card` itself.
function hostsOwn(card, x) {
  return x.to === 'any' && !x.excludeThis && !!card.resourceType && (x.type ? x.type === card.resourceType : true) &&
    (x.tag ? card.tags.includes(x.tag) : true);
}

// One option of an action split into what it does to the resources on its own card and everything else:
// {selfAdd, selfSpend, net} with `net` the M€ of the rest (gains minus other spends) when `j` phases remain.
function optionSides(o, card, ctx, j) {
  const {spend, title, ...rest} = asSpend(o, card);
  const mine = (rest.addResources || []).filter((x) => x.to === 'self');
  const other = {...rest, addResources: (rest.addResources || []).filter((x) => x.to !== 'self')};
  const gain = effectParts(other, card, ctx, j, {played: true}).reduce((s, x) => s + x.value, 0);
  const cost = spend ? spendCost({...spend, resourcesHere: 0}, card, ctx, unitValues(ctx, j)) : 0;
  return {selfAdd: mine.reduce((s, x) => s + count(x.count, card, ctx, true), 0), selfSpend: spend?.resourcesHere || 0, net: gain - cost};
}

// What one resource on this card is worth when `j` phases remain: its VP if the card scores resources, or what
// the card's own action turns resources into, whichever is more.
//
// An action that adds `a` resources (rest of that option worth A) and one that spends `n` (rest worth S) are
// worth the same per use when a resource is priced at (S - A) / (n + a); that price is used, so every option of
// the action then shows the long-run value of one use.
function selfResourceValue(card, ctx, j) {
  const V = unitValues(ctx, j);
  let r = Math.max(vpPerResource(card) !== undefined ? vpPerResource(card) * V.vp : 0, card.override?.resourceWorth ?? 0);
  if (!card.action) return r;
  const sides = (card.action.or || [card.action]).map((o) => optionSides(o, card, ctx, j));
  const adds = sides.filter((x) => x.selfAdd > 0 && x.selfSpend === 0);
  for (const S of sides.filter((x) => x.selfSpend > 0)) {
    if (adds.length === 0) r = Math.max(r, S.net / S.selfSpend);
    for (const A of adds) r = Math.max(r, (S.net - A.net) / (S.selfSpend + A.selfAdd));
  }
  return r;
}

// The best option of a card's declarative action when `j` phases remain: {parts, gain, cost, net, title}.
// With `affordableOnly`, options the player cannot pay for right now are left out.
function bestActionUse(card, ctx, j, flags, affordableOnly) {
  const a = card.action;
  if (!a) return undefined;
  const V = unitValues(ctx, j);
  const self = {resource: selfResourceValue(card, ctx, j)};
  let best;
  for (const raw of a.or || [a]) {
    const o = asSpend(raw, card);
    if (affordableOnly && !canPay(o.spend, card, ctx)) continue;
    const {spend, title, ...rest} = o;
    const parts = effectParts(rest, card, ctx, j, flags, self);
    const gain = parts.reduce((s, x) => s + x.value, 0);
    const cost = spend ? spendCost(spend, card, ctx, V, self) : 0;
    if (!best || gain - cost > best.net) best = {parts, gain, cost, net: gain - cost, title, spend, production: rest.production};
  }
  return best;
}

// Uses of the card's action before its share of a global track runs out: one player's action card gets
// `actionTrackShare` of the steps left on any track it raises. Infinity when the action raises none.
function trackUseLimit(card, ctx) {
  const options = card.action.or || [card.action];
  const added = Math.max(0, ...options.map((o) => (o.spend?.resourcesHere ? 0 : (o.addResources || []).filter((x) => x.to === 'self').reduce((s, x) => s + count(x.count, card, ctx, true), 0))));
  let limit = Infinity;
  for (const raw of options) {
    const o = asSpend(raw, card);
    const steps = {oceans: o.oceans || 0, ...(o.global || {})};
    if (o.greeneries) steps.oxygen = (steps.oxygen || 0) + o.greeneries;
    const n = o.spend?.resourcesHere || 0;
    const perUse = n > 0 && added > 0 ? added / (n + added) : 1; // share of uses that are this option, in a cycle
    for (const [track, k] of Object.entries(steps)) {
      if (k > 0) limit = Math.min(limit, WEIGHTS.actionTrackShare * (ctx.stepsLeft[track] ?? 0) / (k * perUse));
    }
  }
  return limit;
}

// M€ now of using the card's action once in every generation left (this one included) when `j` phases remain.
// Uses that lower a production are limited to the steps the player has to give.
function actionTotal(card, ctx, j, flags) {
  const full = Math.floor(j + 1 + 1e-9);
  const uses = [];
  let limit = Infinity;
  for (let i = 0; i <= full; i++) {
    const weight = i < full ? 1 : j + 1 - full; // the earliest generation counts fractionally
    if (weight <= 1e-9) continue;
    const use = bestActionUse(card, ctx, i, flags);
    if (!use || use.net <= 0) continue;
    // The use in the current generation is in the player's hands; each later one happens with actionUseProb.
    const happens = i >= j - 1e-9 ? 1 : WEIGHTS.actionUseProb;
    uses.push(weight * happens * use.net * sustainable(use.spend, ctx, j) * m(i) / m(j));
    for (const [r, c] of Object.entries(use.production || {})) {
      const d = count(c, card, ctx, true);
      if (d < 0) limit = Math.min(limit, (ctx.production[r] + (r === 'megacredits' ? 5 : 0) + WEIGHTS.actionProdGrowth) / -d);
    }
  }
  limit = Math.min(limit, trackUseLimit(card, ctx));
  uses.sort((a, b) => b - a);
  let total = 0;
  for (let k = 0; k < uses.length && k < limit; k++) total += uses[k] * Math.min(1, limit - k);
  return total;
}

// Fraction of generations in which the player's production can pay an action's standard-resource cost.
// M€ is assumed to be there when the use is worth it.
function sustainable(spend, ctx, j) {
  let f = 1;
  for (const r of UNITS) {
    if (r === 'megacredits' || !spend?.[r]) continue;
    const perGen = ctx.production[r] + (r === 'heat' ? ctx.production.energy : 0) + (ctx.stock[r] || 0) / (j + 1);
    f = Math.min(f, clamp(perGen / spend[r], 0, 1));
  }
  if (f < 1) return f;
  return f;
}

function canPay(spend, card, ctx) {
  if (!spend) return true;
  for (const r of UNITS) {
    if (!spend[r]) continue;
    let have = ctx.stock[r] || 0;
    if (r === 'megacredits' && spend.canUseSteel) have += ctx.stock.steel * ctx.steelValue;
    if (r === 'megacredits' && spend.canUseTitanium) have += ctx.stock.titanium * ctx.titaniumValue;
    if (have < spend[r]) return false;
  }
  if (spend.resourcesHere && (ctx.cardResources[card.name] || 0) < spend.resourcesHere) return false;
  return true;
}

// ---------------------------------------------------------------------------------------------------------------
// Tags, discounts, victory points, requirements

// Tableau cards that pay out when a card is played, by what the played card must be. Hand-written effects
// (`onCardPlayed` and friends), so they are listed here; numbers are from each card's printed effect.
const TRIGGERS = {
  'Mars University': (c, V) => tagCount(c, 'science') * 0.7 * V.card, // turn the worst card in hand into a fresh one
  'Olympus Conference': (c, V) => tagCount(c, 'science') * 0.5 * V.card, // every second science tag draws
  'Venusian Animals': (c, V) => tagCount(c, 'science') * V.vp,
  'Carbon Nanosystems': (c, V) => tagCount(c, 'science') * 4 * 0.7, // a graphene pays 4 M€ of a space or city card
  'Point Luna': (c, V) => tagCount(c, 'earth') * V.card,
  'Decomposers': (c, V) => (tagCount(c, 'animal') + tagCount(c, 'plant') + tagCount(c, 'microbe')) * V.vp / 3,
  'Ecological Zone': (c, V) => (tagCount(c, 'animal') + tagCount(c, 'plant')) * V.vp / 2,
  'Arklight': (c, V) => (tagCount(c, 'animal') + tagCount(c, 'plant')) * V.vp / 2,
  'Viral Enhancers': (c, V) => (tagCount(c, 'animal') + tagCount(c, 'plant') + tagCount(c, 'microbe')) * V.plants,
  'EcoTec': (c, V) => (tagCount(c, 'animal') + tagCount(c, 'plant') + tagCount(c, 'microbe')) * V.plants,
  'Soil Bacteria': (c, V) => (tagCount(c, 'plant') + tagCount(c, 'microbe')) * V.plants,
  'Albedo Plants': (c, V) => tagCount(c, 'plant') * 3 * V.heat,
  'Recyclon': (c, V) => tagCount(c, 'building') * V.plantsProd / 2, // 2 microbes become a plant production
  'Saturn Systems': (c, V) => tagCount(c, 'jovian') * V.megacreditsProd,
  'Media Group': (c) => (c.type === 'event' ? 3 : 0),
  'Interplanetary Cinematics': (c) => (c.type === 'event' ? 2 : 0),
  'Optimal Aerobraking': (c, V) => (c.type === 'event' && c.tags.includes('space') ? 3 + 3 * V.heat : 0),
  'Palladin Shipping': (c, V) => (c.type === 'event' && c.tags.includes('space') ? V.titanium : 0),
  'Spin-off Department': (c, V) => (c.cost >= 20 ? V.card : 0),
  'CrediCor': (c) => (c.cost >= 20 ? 4 : 0),
  'Advertising': (c, V) => (c.cost >= 20 ? V.megacreditsProd : 0),
  'Vitor': (c) => (c.victoryPoints !== null && c.victoryPoints !== undefined && !(typeof c.victoryPoints === 'number' && c.victoryPoints < 0) ? 3 : 0),
};
// An event's tags count while it is being played, which is when these effects look.
const tagCount = (card, tag) => card.tags.filter((t) => t === tag).length;

// M€ this card's tags (and its being played at all) are worth beyond its printed effects, when `j` phases remain.
function tagParts(card, ctx, j, V, flags = {reasons: []}) {
  const W = WEIGHTS;
  const parts = [];
  const fade = Math.min(1, (j + 1) / W.tagFadeGens);
  const stays = card.type !== 'event'; // an event's tags leave play with it; only "when you play" effects see them
  if (stays) {
    let base = 0;
    for (const t of card.tags) base += W.tag[t] ?? 0;
    add(parts, 'tags', base * fade);
    // Cards scoring per tag, in play (full) or in hand (partly).
    let mult = 0;
    const scoring = (names, weight) => {
      for (const n of names) {
        const vp = db()[n]?.victoryPoints;
        if (n === card.name || !vp || typeof vp !== 'object' || vp.tag === undefined) continue;
        const k = card.tags.filter((t) => t === vp.tag).length;
        mult += weight * k * (vp.each ?? 1) / (vp.per ?? 1);
        if (k > 0 && weight === 1) flags.reasons.push(`${vp.tag} tag scores on their ${n}`);
      }
    };
    scoring(ctx.tableau, 1);
    scoring(ctx.hand, W.handMultiplier);
    add(parts, 'tags', mult * V.vp);
    // Tag requirements of cards held.
    let unlock = 0;
    for (const n of ctx.hand) {
      if (n === card.name) continue;
      for (const r of db()[n]?.requirements || []) {
        if (r.type !== 'tag' || r.max) continue;
        const missing = r.count - (ctx.tags[r.tag] || 0) - (ctx.tags.wild || 0);
        if (missing > 0) unlock += Math.min(missing, card.tags.filter((t) => t === r.tag || t === 'wild').length);
      }
    }
    add(parts, 'tags', Math.min(3, unlock) * W.unlockTag);
  }
  let trig = 0;
  for (const n of ctx.tableau) {
    if (!TRIGGERS[n] || n === card.name) continue;
    const t = TRIGGERS[n](card, V);
    trig += t;
    if (t >= 2) flags.reasons.push(`triggers their ${n}`);
  }
  add(parts, 'tags', trig);
  return parts;
}

// Steps a card adds, when played, to the score a milestone or an award counts. From the tags the definition
// lists, or from what its description says it counts; 0 when the card does not touch it or the kind is not known.
function maSteps(card, def) {
  if (!def) return 0;
  const stays = card.type !== 'event';
  if (def.tags) return stays ? card.tags.filter((t) => def.tags.includes(t)).length : 0;
  const d = def.description || '';
  const on = card.onPlay || {};
  const num = (x) => (typeof x === 'number' ? x : 0);
  if (/event pile|event cards? (played|in play)/i.test(d)) return card.type === 'event' ? 1 : 0;
  if (/project cards in play/i.test(d)) {
    const cap = /at most (\d+)/.exec(d);
    return stays && PROJECT.has(card.type) && (!cap || card.cost <= Number(cap[1])) ? 1 : 0;
  }
  if (/steel and titanium production/i.test(d)) return Math.max(0, num(on.production?.steel) + num(on.production?.titanium));
  if (/M€ production/i.test(d)) return Math.max(0, num(on.production?.megacredits));
  if (/(own|have) (the most |\d+ )?cit(y|ies)/i.test(d)) return on.cities || (on.tile && CITY_TILE_NAMES.has(on.tile.type)) ? 1 : 0;
  const res = /(floater|animal|microbe) resources/i.exec(d);
  if (res) {
    const type = res[1][0].toUpperCase() + res[1].slice(1).toLowerCase();
    return (on.addResources || []).filter((x) => x.type === type || (x.to === 'self' && card.resourceType === type)).reduce((s, x) => s + num(x.count), 0);
  }
  return 0;
}

// M€ a card is worth to this player through milestones and awards, with the reason for each in `flags.reasons`.
// Needs `ctx.ma` (the standing `contextFor` reads from the view); without it nothing is counted.
function maParts(card, ctx, V, flags) {
  const W = WEIGHTS;
  const parts = [];
  const ma = ctx.ma;
  if (!ma) return parts;
  const defs = maDefs();
  if (ma.milestonesLeft > 0) {
    const prize = (W.milestoneVp * V.vp - W.milestoneCost) * W.milestoneClaimProb;
    for (const x of ma.milestones) {
      const steps = maSteps(card, defs.milestones[x.name]);
      if (!steps || x.need === undefined || x.need <= 0) continue;
      const after = `${x.name} ${x.score + steps}/${x.threshold}`;
      if (steps >= x.need) {
        add(parts, 'M&A', prize);
        flags.reasons.push(`completes ${after}`);
      } else if (x.need - steps === 1) {
        add(parts, 'M&A', prize * W.milestoneNearShare);
        flags.reasons.push(`one short of ${after}`);
      }
    }
  }
  for (const x of ma.awards) {
    if (!x.funded && ma.awardsLeft === 0) continue;
    const steps = maSteps(card, defs.awards[x.name]);
    if (!steps) continue;
    const chance = x.funded ? W.awardFundedProb : W.awardUnfundedProb;
    if (x.score <= x.lead && x.score + steps > x.lead) {
      add(parts, 'M&A', W.awardSwingVp * V.vp * chance);
      if (x.funded || x.score + steps >= 3) flags.reasons.push(`takes the lead in ${x.name}${x.funded ? '' : ' (not funded)'} ${x.score + steps} to ${x.lead}`);
    } else if (x.score < x.lead && x.score + steps === x.lead) {
      add(parts, 'M&A', W.awardSwingVp * V.vp * chance / 2);
      if (x.funded || x.lead >= 3) flags.reasons.push(`ties ${x.name}${x.funded ? '' : ' (not funded)'} at ${x.lead}`);
    } else if (x.funded) {
      add(parts, 'M&A', steps * W.awardStepVp * V.vp);
    }
  }
  return parts;
}

// M€ a card that holds scoring resources is worth because the tableau already has cards that add that resource
// to any card and no host for it as good as this one. Reason: "hosts their animals".
function hostParts(card, ctx, j, V, flags) {
  const parts = [];
  const rate = vpPerResource(card);
  if (rate === undefined || !card.resourceType) return parts;
  const best = Math.max(0, ...ctx.tableau.map((n) => db()[n]).filter((c) => c && c.resourceType === card.resourceType).map((c) => vpPerResource(c) ?? 0));
  if (best >= rate) return parts;
  let perGen = 0;
  const feeders = [];
  for (const n of ctx.tableau) {
    const c = cardOf(n);
    if (!c || n === card.name) continue;
    const adds = (c.action?.or || (c.action ? [c.action] : [])).flatMap((o) => o.addResources || [])
      .filter((x) => x.to === 'any' && (x.type ? x.type === card.resourceType : !x.tag || card.tags.includes(x.tag)));
    if (adds.length === 0) continue;
    perGen += Math.max(...adds.map((x) => count(x.count, c, ctx, true)));
    feeders.push(n);
  }
  if (perGen === 0) return parts;
  // One feeding a generation, each resource scoring `rate` VP at the end instead of the best it had before.
  add(parts, 'res', perGen * (rate - best) * WEIGHTS.vpEnd * WEIGHTS.actionUseProb * (j + 1) / m(j));
  flags.reasons.push(`hosts their ${card.resourceType.toLowerCase()}s (${feeders.slice(0, 2).join(', ')})`);
  flags.estimated = true;
  return parts;
}

// M€ the passive, declarative parts of a card are worth: discounts and requirement leeway.
function passiveParts(card, ctx, j, V, flags) {
  const W = WEIGHTS;
  const parts = [];
  const share = tagShare();
  for (const d of card.cardDiscount || []) {
    let perGen;
    if (!d.tag) perGen = W.cardsPlayedPerGen;
    else {
      const inHand = ctx.hand.filter((n) => n !== card.name && db()[n]?.tags.includes(d.tag)).length;
      perGen = Math.min(W.cardsPlayedPerGen, W.cardsPlayedPerGen * (share[d.tag] ?? 0.1) * W.tagAffinity) + inHand / Math.max(1, j + 1);
      if (d.per !== 'card') perGen *= 1.1; // a few cards carry the tag twice
    }
    add(parts, 'discount', d.amount * perGen * V.perGen);
    flags.estimated = true;
  }
  const b = card.globalParameterRequirementBonus;
  if (b && !b.nextCardOnly) {
    add(parts, 'discount', b.steps * W.reqBonusPerStep * W.cardsPlayedPerGen * share.global * (b.parameter ? 0.3 : 1) * V.perGen);
    flags.estimated = true;
  }
  return parts;
}

// VP the card itself is expected to score at the end, if played when `j` phases remain. Resources its own
// action adds are not counted here (the action is valued separately).
function expectedVp(card, ctx, j, flags) {
  const W = WEIGHTS;
  const vp = card.victoryPoints;
  if (vp === null || vp === undefined) return 0;
  if (typeof vp === 'number') return vp;
  if (vp === 'special') { flags.unmodelled = 'special VP'; return 0; }
  const each = vp.each ?? 1, per = vp.per ?? 1;
  let n;
  if (vp.resourcesHere !== undefined) return 0;
  if (vp.tag !== undefined) {
    n = (ctx.tags[vp.tag] || 0) + card.tags.filter((t) => t === vp.tag).length + (W.tagGrowthPerGen[vp.tag] ?? W.tagGrowthPerGen.default) * j;
  } else if (vp.nextToThis !== undefined) {
    n = W.adjacentTiles;
  } else if (vp.cities !== undefined) {
    n = ctx.cities.all + W.citiesPerGenPerPlayer * ctx.players * j;
  } else if (vp.colonies !== undefined) {
    n = (vp.all ? ctx.coloniesCount.all : ctx.coloniesCount.mine) + W.coloniesPerGenPerPlayer * (vp.all ? ctx.players : 1) * j;
  } else {
    flags.unmodelled = 'VP form';
    return 0;
  }
  flags.estimated = true;
  return each * n / per;
}

// How long until the card's requirements hold: {delay (generations), prob, closed (reason), notes}.
function requirementStatus(card, ctx) {
  const W = WEIGHTS;
  let delay = 0, prob = 1, closed, tagNotes = 0;
  const notes = [];
  const g = Math.max(ctx.gensLeft, 0.5);
  for (const r of card.requirements) {
    const track = TRACK_MAX[r.type] !== undefined ? r.type : undefined;
    if (track) {
      if (track === 'venus' && ctx.venus === false) { closed = 'Venus is not in this game'; continue; }
      const now = ctx.globals[track];
      const leeway = ctx.reqBonus * TRACK_STEP[track];
      if (r.max) {
        if (now > r.count + leeway) closed = `${track} is past ${r.count} (now ${now})`;
        continue;
      }
      const stepsNeeded = Math.ceil((r.count - leeway - now) / TRACK_STEP[track]);
      if (stepsNeeded <= 0) continue;
      if (r.count - leeway > (ctx.max || TRACK_MAX)[track]) { closed = `${track} ${r.count} cannot be reached`; continue; }
      const rate = track === 'venus' ? W.venusStepsPerGen :
        ctx.stepsLeft[track] / g / (track === 'temperature' ? 1 - W.tempClosesEarly : 1);
      const d = rate > 0 ? stepsNeeded / rate : Infinity;
      delay = Math.max(delay, d);
      notes.push(`needs ${track} ${r.count} (now ${now})`);
      continue;
    }
    if (r.type === 'tag') {
      // As the engine counts (TagCardRequirement): a "max" requirement sees only the tag itself; any other sees
      // every wild tag as well. Wild tags shared between several requirements are settled after the loop.
      const own = ctx.tags[r.tag] || 0, wild = r.tag === 'wild' || r.max ? 0 : ctx.tags.wild || 0;
      const have = own + wild;
      if (r.max) { if (have > r.count) closed = `more than ${r.count} ${r.tag} tags`; continue; }
      if (r.all) continue;
      const missing = r.count - have;
      if (missing <= 0) continue;
      const inHand = ctx.hand.reduce((s, n) => s + (n !== card.name && db()[n]?.type !== 'event' ? (db()[n]?.tags || []).filter((t) => t === r.tag).length : 0), 0);
      const fromHand = Math.min(missing, inHand), found = missing - fromHand;
      delay = Math.max(delay, fromHand * W.gensPerHandTag + found * W.gensPerMissingTag);
      prob *= Math.pow(W.missingTagProb, found);
      notes.push(`needs ${r.count} ${r.tag} (have ${wild ? `${own} + ${wild} wild` : have})`);
      tagNotes++;
      continue;
    }
    let have;
    if (r.type === 'production') have = ctx.production[r.production];
    else if (r.type === 'tr') have = ctx.tr;
    else if (r.type === 'cities') have = r.all ? ctx.cities.all : ctx.cities.mine;
    else if (r.type === 'greeneries') have = r.all ? ctx.greeneries.all : ctx.greeneries.mine;
    else if (r.type === 'colonies') have = r.all ? ctx.coloniesCount.all : ctx.coloniesCount.mine;
    else if (r.type === 'floaters') have = Object.entries(ctx.cardResources).reduce((s, [n, k]) => s + (db()[n]?.resourceType === 'Floater' ? k : 0), 0);
    else if (['party', 'chairman', 'partyLeader'].includes(r.type)) { if (!ctx.turmoil) closed = 'Turmoil is not in this game'; continue; }
    if (have === undefined) { delay = Math.max(delay, W.otherReqDelay / 2); prob *= W.otherReqProb; notes.push(`needs ${r.type} (unchecked)`); continue; }
    if (r.max ? have <= r.count : have >= r.count) continue;
    if (r.max) { closed = `more than ${r.count} ${r.type}`; continue; }
    delay = Math.max(delay, W.otherReqDelay * (r.count - have));
    prob *= Math.pow(W.otherReqProb, r.count - have);
    notes.push(`needs ${r.count} ${r.production ? r.production + ' production' : requirementNoun(r)} (have ${have})`);
  }
  // Several tag requirements on one card: each tag must be showing or covered by its own wild tag, so a wild tag
  // fills one missing tag in total (the engine's CardRequirements.satisfies -> Tags.playerHas).
  const wanted = card.requirements.filter((r) => r.type === 'tag' && !r.max && !r.all).map((r) => r.tag);
  if (wanted.length > 1) {
    const absent = wanted.filter((t) => !(ctx.tags[t] > 0));
    const wild = ctx.tags.wild || 0;
    const short = absent.length - wild;
    if (short > 0 && tagNotes === 0) { // a requirement that fails on its own has already said what is missing
      const inHand = absent.filter((t) => ctx.hand.some((n) => n !== card.name && db()[n]?.type !== 'event' && (db()[n]?.tags || []).includes(t))).length;
      const fromHand = Math.min(short, inHand), found = short - fromHand;
      delay = Math.max(delay, fromHand * W.gensPerHandTag + found * W.gensPerMissingTag);
      prob *= Math.pow(W.missingTagProb, found);
      notes.push(`needs ${short} more of ${absent.join(', ')}${wild ? ` (${wild} wild covers only ${wild})` : ' (have none)'}`);
    }
  }
  // A production the card lowers must be there to lower (M€ production can go to -5).
  for (const [r, c] of Object.entries(card.onPlay?.production || {})) {
    const d = typeof c === 'number' ? c : 0;
    const short = -d - (ctx.production[r] + (r === 'megacredits' ? 5 : 0));
    if (d >= 0 || short <= 0) continue;
    delay = Math.max(delay, W.gensPerMissingProd * short);
    prob *= Math.pow(W.otherReqProb, short);
    notes.push(`needs ${-d} ${r === 'megacredits' ? 'M€' : r} production to give up (have ${ctx.production[r]})`);
  }
  return {delay, prob, closed, notes};
}

// "city", "colonies on the board", ...: what a counted requirement asks for, in words.
function requirementNoun(r) {
  const [one, many] = {cities: ['city', 'cities'], greeneries: ['greenery', 'greeneries'], colonies: ['colony', 'colonies'],
    floaters: ['floater', 'floaters'], tr: ['TR', 'TR']}[r.type] || [r.type, r.type];
  return (r.count === 1 ? one : many) + (r.all ? ' on the board' : '');
}

// M€ to play the card from hand, after the player's discounts. The server's own figure when the view gave one.
function playCost(card, ctx) {
  if (!PROJECT.has(card.type)) return 0;
  if (ctx.costs?.[card.name] !== undefined) return ctx.costs[card.name];
  let cost = card.cost - ctx.discounts.all;
  for (const t of new Set(card.tags)) cost -= ctx.discounts.byTag[t] || 0;
  if (card.requirements.length > 0) cost -= ctx.discounts.requirement || 0;
  return Math.max(0, cost);
}

// Linear interpolation of a hand rating given at 8, 5 and 2 phases left.
function interpolate(o, j) {
  j = clamp(j, 0, 10);
  if (j >= 5) return o.v5 + (o.v8 - o.v5) * (j - 5) / 3;
  return o.v2 + (o.v5 - o.v2) * (j - 2) / 3;
}

// ---------------------------------------------------------------------------------------------------------------
// Public API

function merge(parts) {
  const by = new Map();
  for (const p of parts) by.set(p.what, (by.get(p.what) || 0) + p.value);
  return [...by].filter(([, v]) => Math.abs(v) >= 0.05).map(([what, value]) => ({what, value: round1(value)}))
    .sort((a, b) => Math.abs(b.value) - Math.abs(a.value));
}

// Gross parts of the card if played when `j` phases remain (requirements met, cost not counted).
function grossParts(card, ctx, j, flags) {
  const V = unitValues(ctx, j);
  const parts = [];
  const o = overrides()[card.name];
  if (card.customLevel === 'effect' && o && o.v8 !== undefined) {
    add(parts, 'rated', interpolate(o, j));
    flags.rated = o.reason;
  } else {
    if (card.customLevel === 'patched') {
      flags.patched = o.reason;
      if (o.extra8 !== undefined) add(parts, 'rated', interpolate({v8: o.extra8, v5: o.extra5, v2: o.extra2}, j));
    }
    if (card.customLevel === 'effect') flags.unmodelled = 'custom effects';
    parts.push(...effectParts(card.onPlay, card, ctx, j, flags, {resource: selfResourceValue(card, ctx, j)}));
    if (card.type === 'corporation') {
      add(parts, 'M€', card.startingMegaCredits || 0);
      parts.push(...effectParts(card.firstAction, card, ctx, j, flags));
    }
    parts.push(...passiveParts(card, ctx, j, V, flags));
    add(parts, 'VP', expectedVp(card, ctx, j, flags) * V.vp);
    if (card.action) {
      add(parts, 'action', actionTotal(card, ctx, j, flags));
    } else if (card.hasAction && card.customLevel !== 'patched') {
      flags.unmodelled = 'custom action'; // a hand-described card carries its hand-written action in `extra`
    }
  }
  parts.push(...tagParts(card, ctx, j, V, flags));
  parts.push(...maParts(card, ctx, V, flags));
  parts.push(...hostParts(card, ctx, j, V, flags));
  if (PROJECT.has(card.type)) {
    // Steel and titanium in hand are priced below face value; paying with them recovers the difference.
    const cost = playCost(card, ctx);
    if (card.tags.includes('building')) add(parts, 'pay', Math.min(ctx.stock.steel, Math.ceil(cost / ctx.steelValue)) * ctx.steelValue * (1 - WEIGHTS.steelUse));
    else if (card.tags.includes('space')) add(parts, 'pay', Math.min(ctx.stock.titanium, Math.ceil(cost / ctx.titaniumValue)) * ctx.titaniumValue * (1 - WEIGHTS.titaniumUse));
  }
  return parts;
}

/**
 * Values a card for the player in `ctx`: what playing it is worth in M€ now, against what it costs.
 *
 * `cost` is the M€ to play it after discounts, plus the price of keeping it (`ctx.cardCost`) unless it is already
 * in `ctx.hand` or `opts.buy` is false. `net` = `value` - `cost`. A card whose requirement can never be met again
 * has value 0. `opts.gensLeft` overrides `ctx.gensLeft`; `opts.ignoreRequirements` values it as if playable now.
 */
function valueCard(name, ctx, opts = {}) {
  const card = cardOf(name);
  if (!card) return {value: 0, cost: 0, net: 0, parts: [], confidence: 'low', note: 'unknown card', costParts: {play: 0, buy: 0}, reasons: []};
  if (opts.gensLeft !== undefined) ctx = {...ctx, gensLeft: opts.gensLeft};
  const g = ctx.gensLeft;
  const isProject = PROJECT.has(card.type);
  const buy = isProject && (opts.buy ?? !ctx.hand.includes(name)) ? ctx.cardCost : 0;
  const play = playCost(card, ctx);
  const cost = play + buy;
  const out = (value, parts, confidence, note, reasons = []) => ({value: round1(value), cost, net: round1(value - cost), parts, confidence, note,
    costParts: {play, buy}, reasons});

  const serverSaysPlayable = ctx.playableNow?.includes(name) === true;
  const req = opts.ignoreRequirements || serverSaysPlayable ? {delay: 0, prob: 1, notes: []} : requirementStatus(card, ctx);
  if (req.closed) return out(0, [], 'high', `unplayable: ${req.closed}`);
  if (req.delay > g + 0.5) return out(0, [], 'med', `unplayable before the end: ${req.notes.join(', ')}`);
  const delay = Math.min(req.delay, g);
  const j = g - delay;
  const flags = {reasons: []};
  let parts = grossParts(card, ctx, j, flags);
  if (flags.dead) return out(0, [], 'high', `unplayable: ${flags.dead}`);
  const notes = [];
  if (delay > 0.05 || req.prob < 1) {
    // Played later: worth what it is worth then, in today's money, if the requirement is met at all. The play
    // cost is deferred (and avoided when it never becomes playable) on the same terms.
    const f = m(j) / m(g) * req.prob * Math.pow(WEIGHTS.delayProbPerGen, delay);
    parts = parts.map((p) => ({what: p.what, value: p.value * f}));
    add(parts, 'cost deferred', play * (1 - f));
    notes.push(`playable in ~${Math.max(1, Math.round(delay))} gen: ${req.notes.join(', ')}`);
  }
  if (flags.rated) notes.push(`hand-rated: ${flags.rated}`);
  if (flags.patched) notes.push(`hand-described: ${flags.patched}`);
  if (flags.unmodelled) notes.push(`not modelled: ${flags.unmodelled}`);
  const value = parts.reduce((s, p) => s + p.value, 0);
  const confidence = flags.unmodelled ? 'low' : (flags.rated || flags.patched || flags.estimated || delay > 0.05 || req.prob < 1 || card.customLevel !== 'none') ? 'med' : 'high';
  return out(value, merge(parts), confidence, notes.join('; '), [...new Set(flags.reasons)]);
}

/**
 * Values ONE use now of a blue card's action: `value` is what it gains, `cost` what it spends (both in M€),
 * `net` the difference. `usable` is false when the player cannot pay for any option right now; `worth` is true
 * when it is usable and nets at least `actionWorthMargin`, which is what a pass guard should ask.
 *
 * Hand-written actions come from card-overrides.json (`act8`/`act5`/`act2`: net M€ of one use), with cost 0.
 */
function valueAction(name, ctx, opts = {}) {
  const card = cardOf(name);
  const none = (note) => ({value: 0, cost: 0, net: 0, parts: [], confidence: 'low', note, usable: false, worth: false});
  if (!card) return none('unknown card');
  if (!card.hasAction) return none('no action');
  if (opts.gensLeft !== undefined) ctx = {...ctx, gensLeft: opts.gensLeft};
  const g = ctx.gensLeft;
  if (!card.action) {
    const o = overrides()[name];
    if (!o || o.act8 === undefined) return {...none('hand-written action, not rated'), usable: true};
    const v = interpolate({v8: o.act8, v5: o.act5, v2: o.act2}, g);
    return {value: round1(v), cost: 0, net: round1(v), parts: [{what: 'rated', value: round1(v)}], confidence: 'med',
      note: `hand-rated: ${o.actReason || o.reason}`, usable: true, worth: v >= WEIGHTS.actionWorthMargin};
  }
  const flags = {played: true};
  const usable = bestActionUse(card, ctx, g, flags, true);
  const best = usable || bestActionUse(card, ctx, g, flags, false);
  const confidence = flags.unmodelled ? 'low' : (flags.estimated || card.customLevel !== 'none') ? 'med' : 'high';
  const notes = [];
  if (best.title) notes.push(String(best.title));
  if (!usable) notes.push('cannot pay for it now');
  if (flags.unmodelled) notes.push(`not modelled: ${flags.unmodelled}`);
  return {value: round1(best.gain), cost: round1(best.cost), net: round1(best.net), parts: merge(best.parts), confidence,
    note: notes.join('; '), usable: !!usable, worth: !!usable && best.net >= WEIGHTS.actionWorthMargin};
}

const LABEL = {prod: 'prod', TR: 'TR', VP: 'VP', cards: 'cards', res: 'res', 'M€': 'M€', tiles: 'tiles', tags: 'tags',
  action: 'action', discount: 'discount', attack: 'attack', colony: 'colony', metal: 'metal', pay: 'metal', rated: 'rated', spend: 'spend', 'M&A': 'M&A'};

/** One short suffix for a card line: `worth ~31 now (prod 18, TR 9, tags 4) vs cost 9+3: +19 | conf high`. */
function valueLine(name, ctx, opts = {}) {
  const v = valueCard(name, ctx, opts);
  const {play, buy} = v.costParts;
  const cost = buy ? `${play}+${buy}` : `${play}`;
  const sign = (x) => (x >= 0 ? '+' : '') + Math.round(x);
  if (v.note.startsWith('unplayable') || v.note === 'unknown card') return `worth 0 (${v.note}) vs cost ${cost}: ${sign(v.net)} | conf ${v.confidence}`;
  const shown = v.parts.filter((p) => LABEL[p.what] && Math.abs(p.value) >= 0.5).slice(0, 4)
    .map((p) => `${LABEL[p.what]} ${Math.round(p.value)}`).join(', ');
  const later = /^playable in ~(\d+) gen/.exec(v.note);
  const custom = v.confidence === 'low' ? ' (custom card: read it)' : '';
  return `worth ~${Math.round(v.value)} ${later ? `in ~${later[1]} gen` : 'now'}${shown ? ` (${shown})` : ''} vs cost ${cost}: ${sign(v.net)} | conf ${v.confidence}${custom}`;
}

// What stops this player playing the card right now, as short phrases; empty when nothing does.
function playGaps(card, ctx) {
  const gaps = [];
  const req = requirementStatus(card, ctx);
  if (req.closed) return [`closed: ${req.closed}`];
  for (const n of req.notes) gaps.push(n.replace(/ \((have|now) ([^)]*)\)/, ', $1 $2').replace(' (unchecked)', ''));
  const cost = playCost(card, ctx);
  let cash = ctx.stock.megacredits;
  if (card.tags.includes('building')) cash += ctx.stock.steel * ctx.steelValue;
  if (card.tags.includes('space')) cash += ctx.stock.titanium * ctx.titaniumValue;
  if (PROJECT.has(card.type) && cost > cash) gaps.push(`costs ${cost}, cash ${cash}`);
  return gaps;
}

const signed = (x) => (x >= 0 ? '+' : '') + Math.round(x);

/**
 * One entry per card of a draft pack: what it is worth to us, whether we can play it now, and what it is worth
 * to the player the rest of the pack goes to.
 *
 * Returns `[{name, line, us, them, playable, gaps, reasons}]` in the order given. `line` reads
 * `Card: us +12 (worth ~24 vs 9+3), playable | black +14: completes V. Electrician 4/4`. The receiver's part is
 * printed only when their net is at least `draftHighNet`, or beats ours by `draftGapNet`, or a milestone or award
 * is in it; `them` is in the entry either way. "playable" and the gaps are this module's own reading (the server
 * gives no verdict on cards not in hand). `receiverColor` may be omitted when the receiver is not known.
 */
function draftLines(view, cardNames, receiverColor) {
  const W = WEIGHTS;
  const mine = contextFor(view);
  const theirs = receiverColor && receiverColor !== mine.color ? contextFor(view, receiverColor) : undefined;
  return cardNames.map((name) => {
    const card = cardOf(name);
    const us = valueCard(name, mine, {buy: true});
    const gaps = card ? playGaps(card, mine) : ['unknown card'];
    const {play, buy} = us.costParts;
    let line = `${name}: us ${signed(us.net)} (worth ~${Math.round(us.value)} vs ${play}+${buy}), ${gaps.length ? gaps.join('; ') : 'playable'}`;
    if (us.reasons.length) line += ` [${us.reasons.join('; ').replace(/\btheir\b/g, 'our')}]`;
    if (us.confidence === 'low') line += ' (custom card: read it)';
    let them, reasons = [];
    if (theirs && card) {
      them = valueCard(name, theirs, {buy: true});
      reasons = them.reasons.slice();
      const theirGaps = playGaps(card, theirs).filter((g) => !g.startsWith('costs'));
      const beatsUs = them.net >= us.net + W.draftGapNet && them.net >= W.draftHighNet / 2;
      const high = them.net >= W.draftHighNet || beatsUs || reasons.some((r) => /completes|takes the lead/.test(r));
      if (high && reasons.length === 0) {
        const top = them.parts.find((p) => LABEL[p.what] && p.value > 0);
        if (top) reasons.push(`${LABEL[top.what]} ${Math.round(top.value)}`);
      }
      if (high || beatsUs) {
        line += ` | ${receiverColor} ${signed(them.net)}: ${reasons.join('; ')}${theirGaps.length ? ` (${theirGaps.join('; ')})` : ''}`;
        if (beatsUs) line += ' !!';
      }
    }
    return {name, line, us, them, playable: gaps.length === 0, gaps, reasons};
  });
}

/**
 * One entry per card in our hand: what it is worth now against its play cost, and whether it can be played or
 * what is missing.
 *
 * Returns `[{name, line, value, playable, gaps, verdict}]`. When the pending menu offers "Play project card",
 * `playable` is the server's answer (`verdict: 'server'`): a card it lists is playable whatever this module
 * thinks, a card it leaves out is not, with this module's gaps as the likely reason. Without that menu (research,
 * draft, not our turn) both are this module's own reading, and the line says "(estimate)".
 * `opts.heldSince` may map card name to the generation it was first held (the view does not say); the line then
 * ends with how long it has been in hand.
 */
function handLines(view, opts = {}) {
  const ctx = contextFor(view);
  const server = ctx.playableNow !== undefined;
  return ctx.hand.map((name) => {
    const card = cardOf(name);
    const value = valueCard(name, ctx, {buy: false});
    let gaps = card ? playGaps(card, ctx) : ['unknown card'];
    let playable = gaps.length === 0;
    if (server) {
      playable = ctx.playableNow.includes(name);
      if (playable) gaps = [];
      else if (gaps.length === 0) gaps = ['not playable now (the server does not offer it; reason not known to the model)'];
    }
    let line = `${name}: ${valueLine(name, ctx, {buy: false})} | ${playable ? 'playable' : gaps.join('; ')}${server ? '' : ' (estimate)'}`;
    const since = opts.heldSince?.[name];
    if (since !== undefined && ctx.generation > since) line += ` | held ${ctx.generation - since} gen`;
    return {name, line, value, playable, gaps, verdict: server ? 'server' : 'estimate'};
  });
}

module.exports = {WEIGHTS, draftLines, handLines, playGaps: (name, ctx) => playGaps(cardOf(name), ctx), valueCard, valueAction, valueLine, contextFromView, neutralContext, makeContext, unitValues,
  contextFor, gensLeftOf, estimateLastGen, setOverrides, FRIENDS_MODULES};
