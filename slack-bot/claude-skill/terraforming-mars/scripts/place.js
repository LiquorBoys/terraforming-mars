'use strict';
// Tile placement scorer: ranks the legal spaces of a `space` prompt in megacredit-equivalents.
//
// A score is the value of putting the tile on THAT space rather than nowhere in particular: it leaves out what the
// tile is worth wherever it goes (a greenery's own VP and oxygen step, an ocean's TR), so a bad space can score
// below zero. Pure functions of the player view; nothing here prints, reads files or keeps state.
//
// Rules come from src/server/boards/{Board,MarsBoard,BoardBuilder}.ts, Game.ts (addTile, grantSpaceBonus),
// game/calculateVictoryPoints.ts and the milestone / award classes:
// - a city scores 1 VP per adjacent greenery of ANY owner; a greenery scores 1 VP for its owner;
// - a tile next to ocean tiles pays its placer 2 M€ per ocean;
// - a greenery must touch one of its owner's tiles when it can; a city may not touch a city (the server's legal
//   list already applies both, and their exceptions; the look-ahead here applies the plain rules to empty spaces).

/** Megacredit values. `opts.weights` overrides any of them (`bonus` is merged key by key). */
const WEIGHTS = {
  vpNow: 8, // a VP that is on the board the moment the tile lands
  vpLater: 5.5, // an expected VP that still needs a later placement, ours or a rival's
  deny: 3, // what one VP handed to a rival costs us (and what one VP taken from a rival is worth)
  oceanRebate: 2, // per adjacent ocean tile, to whoever places next to it
  tr: undefined, // a terraform rating step; default vpNow + 1 M€ for each generation after this one
  milestone: 32, // claiming a milestone: 5 VP at vpNow less the 8 M€ fee
  awardFirst: 5, // VP
  awardSecond: 2, // VP
  unfundedAward: 0.3, // share of an award's value while nobody has funded it and a slot is open
  bonus: { // per icon printed on the space
    titanium: 3, steel: 2, plant: 2.2, card: 3.5, heat: 1, megacredits: 1, energy: 1.5,
    animal: 1, microbe: 1, data: 1, science: 1, asteroid: 1, delegate: 3, standardResource: 3,
    energyProduction: 1.5, // per generation after this one, capped at five
    colony: 12, // a colony built for the 5 M€ the space charges; scaled down late
  },
};

const BONUS_NAME = {0: 'titanium', 1: 'steel', 2: 'plant', 3: 'card', 4: 'heat', 5: 'ocean', 6: 'megacredits', 7: 'animal',
  8: 'microbe', 9: 'energy', 10: 'data', 11: 'science', 12: 'energyProduction', 15: 'asteroid', 16: 'delegate',
  17: 'colony', 18: 'temperature', 19: 'standardResource'};
const BONUS_SHORT = {titanium: 'ti', megacredits: 'M€', energyProduction: 'energy prod', standardResource: 'any resource'};
const HELLAS_OCEAN_COST = 6, TEMPERATURE_COST = 4, COLONY_COST = 5; // src/common/constants.ts

// src/common/TileType.ts
const CITY_TILES = new Set([2, 3, 20, 37, 43]);
const OCEAN_TILES = new Set([1, 20, 21, 22, 36, 43]);
const GREENERY_TILES = new Set([0, 36]);
const HAZARD_TILES = new Set([23, 24, 25, 26]);
const RED_CITY = 37;
const NOT_SPECIAL = new Set([0, 1, 2, 23, 24, 25, 26, 29, 30, 31, 38, 41]); // Board.isSpecialTile

const hasTile = (s) => s.tileType != null && !HAZARD_TILES.has(s.tileType);
const isCity = (s) => CITY_TILES.has(s.tileType);
const isOcean = (s) => OCEAN_TILES.has(s.tileType);
const isGreenery = (s) => GREENERY_TILES.has(s.tileType);
const isSpecial = (s) => s.tileType != null && !NOT_SPECIAL.has(s.tileType);
// A drawn card in M€ (value.js WEIGHTS.card).
const CARD_WORTH = 3.5;
const onMars = (s) => s.spaceType !== 'colony' && !/^[cm]/.test(String(s.id));
const LAND = new Set(['land', 'cove', 'deflection']);

const round = (x) => Math.round(x * 10) / 10 + 0; // + 0 turns -0 into 0
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const plural = (n, word) => `${n} ${n === 1 ? word : word.replace(/y$/, 'ie') + 's'}`;

/**
 * Hex coordinates for the Mars spaces of `spaces`, keyed by id.
 *
 * The server stopped sending x and y (it sends an `a9` label), so they are rebuilt from the id order: every board is
 * a hexagon of side n filled row by row from the top, rows of n, n+1 ... 2n-1 ... n spaces (61 spaces, or 91 on
 * Amazonis Planitia). Coordinates already present on the spaces win. Empty when the count fits no hexagon.
 */
function coordinates(spaces) {
  const mars = spaces.filter(onMars);
  const xy = new Map();
  if (mars.length && mars.every((s) => Number.isInteger(s.x) && s.x >= 0 && Number.isInteger(s.y))) {
    for (const s of mars) xy.set(s.id, {x: s.x, y: s.y});
    return xy;
  }
  let n = 1;
  while (3 * n * (n - 1) + 1 < mars.length) n++;
  if (3 * n * (n - 1) + 1 !== mars.length) return xy;
  const ids = mars.map((s) => s.id).sort((a, b) => Number(a) - Number(b));
  let i = 0;
  for (let y = 0; y < 2 * n - 1; y++) {
    const len = 2 * n - 1 - Math.abs(n - 1 - y);
    for (let p = 0; p < len; p++) xy.set(ids[i++], {x: 2 * n - 1 - len + p, y});
  }
  return xy;
}

/** Everything `scoreSpaces` needs to know about a position, worked out once. */
function context(view, opts = {}) {
  const g = view.game, me = opts.color ?? view.thisPlayer.color;
  const W = {...WEIGHTS, ...opts.weights, bonus: {...WEIGHTS.bonus, ...opts.weights?.bonus}};
  const byId = new Map(g.spaces.map((s) => [s.id, s]));
  const xy = coordinates(g.spaces);
  const maxY = Math.max(0, ...[...xy.values()].map((c) => c.y)), mid = maxY / 2;
  const at = new Map([...xy].map(([id, c]) => [`${c.x},${c.y}`, byId.get(id)]));
  const rowEnds = new Map(); // y -> [minX, maxX]
  for (const {x, y} of xy.values()) {
    const e = rowEnds.get(y) ?? [x, x];
    rowEnds.set(y, [Math.min(e[0], x), Math.max(e[1], x)]);
  }
  const nbrCache = new Map();
  // Board.computeAdjacentSpaces
  const nbrs = (s) => {
    let out = nbrCache.get(s.id);
    if (out) return out;
    const c = xy.get(s.id);
    if (!c) out = [];
    else {
      const {x, y} = c;
      const diag = y < mid ? [[x, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x, y + 1]] :
        y === mid ? [[x, y - 1], [x + 1, y - 1], [x, y + 1], [x + 1, y + 1]] :
          [[x - 1, y - 1], [x, y - 1], [x, y + 1], [x + 1, y + 1]];
      out = [[x - 1, y], [x + 1, y], ...diag].map(([a, b]) => at.get(`${a},${b}`)).filter(Boolean);
    }
    nbrCache.set(s.id, out);
    return out;
  };
  const edge = (s) => {
    const c = xy.get(s.id);
    return !!c && (c.y === 0 || c.y === maxY || rowEnds.get(c.y).includes(c.x));
  };

  const players = view.players ?? [view.thisPlayer];
  const self = players.find((p) => p.color === me) ?? view.thisPlayer;
  const rivals = players.filter((p) => p.color !== me);

  // Generations left, this one included. The table's pace so far, sped up by half because engines grow, with a
  // floor per player; `opts.gensLeft` (the driver's clock forecast) replaces the guess.
  const max = require('./clock.js').maxima(g);
  const left = {temperature: Math.max(0, (max.temperature - (g.temperature ?? -30)) / 2),
    oxygen: Math.max(0, max.oxygen - (g.oxygenLevel ?? 0)), oceans: Math.max(0, max.oceans - (g.oceans ?? 0))};
  const stepsLeft = left.temperature + left.oxygen + left.oceans;
  const total = (max.temperature + 30) / 2 + max.oxygen + max.oceans;
  const gen = g.generation ?? 1;
  const pace = Math.max(1.5 * (total - stepsLeft) / Math.max(1, gen - 0.5), 1.2 * players.length);
  const gensLeft = opts.gensLeft ?? Math.max(1, Math.ceil(stepsLeft / pace));

  // Greeneries a player can still expect to place: plants now and production for every generation left (the last
  // production still converts in the final greenery placement), discounted because plants get removed and games end
  // early; plus what the plants of today cannot show: about 0.3 a generation from production yet to be built and
  // greeneries bought with cash, and in the last two generations the cash on hand at 23 M€ each. In four of the
  // five recorded games Claude went on to place about twice what its plants and production forecast at its first city.
  const perGreenery = (p) => ((p.tableau ?? []).some((c) => c.name === 'Ecoline') ? 7 : 8);
  const greeneries = (p) => 0.8 * ((p.plants ?? 0) + (p.plantProduction ?? 0) * gensLeft) / perGreenery(p) +
    0.3 * (gensLeft - 1) + (gensLeft <= 2 ? Math.min(2, (p.megacredits ?? 0) / 23) : 0);
  const ownGreeneries = opts.ownGreeneries ?? greeneries(self);
  const rivalGreeneries = rivals.reduce((sum, p) => sum + greeneries(p), 0);

  const mine = (s) => s.color === me && hasTile(s);
  const theirs = (s) => s.color != null && s.color !== me && hasTile(s);
  const redCityNear = (s) => nbrs(s).some((o) => o.tileType === RED_CITY);
  // An empty space that can still take a land tile from `color` (Board.getAvailableSpacesOnLand).
  const openLand = (s, color) => LAND.has(s.spaceType) && !hasTile(s) && s.cube == null && s.highlight !== 'noctis' &&
    !s.nomads && (s.color == null || s.color === color);
  const greenerySlot = (s, color = me) => openLand(s, color) && !redCityNear(s);
  const citySlot = (s, color) => openLand(s, color) && !nbrs(s).some(isCity);

  const ctx = {g, me, W, byId, xy, maxY, mid, nbrs, edge, players, self, rivals, gensLeft, ownGreeneries,
    rivalGreeneries, mine, theirs, greenerySlot, citySlot, max, left};
  ctx.tr = W.tr ?? W.vpNow + (gensLeft - 1);
  ctx.myCities = g.spaces.filter((s) => onMars(s) && mine(s) && isCity(s));
  // Empty greenery spaces next to our cities, with the number of our cities each touches.
  ctx.cityRoom = new Map();
  for (const c of ctx.myCities) for (const e of nbrs(c)) if (greenerySlot(e)) ctx.cityRoom.set(e.id, (ctx.cityRoom.get(e.id) ?? 0) + 1);
  return ctx;
}

/** Sum of the `k` largest of `values`; a fractional `k` takes that fraction of the next one. */
function topK(values, k) {
  const v = values.filter((x) => x > 0).sort((a, b) => b - a);
  let sum = 0;
  for (let i = 0; i < v.length && i < k; i++) sum += v[i] * Math.min(1, k - i);
  return sum;
}

/**
 * City VP our next greeneries can expect from the room in `room` (space id -> our cities it touches), placing each
 * where it touches the most.
 *
 * `k` is only a forecast of how many we place, so the count is spread around it: spare room is worth something
 * because a plant engine can outgrow the forecast, and a forecast can fall short.
 */
const roomValue = (room, k) => {
  const v = [...room.values()];
  return 0.3 * topK(v, 0.5 * k) + 0.4 * topK(v, k) + 0.3 * topK(v, 1.75 * k);
};

/** What the space prints: `parts` for the bonus icons, with the costs some bonuses carry. */
function bonusParts(ctx, s) {
  const {W, g} = ctx, parts = [];
  const counts = new Map();
  for (const b of s.bonus ?? []) counts.set(b, (counts.get(b) ?? 0) + 1);
  for (const [b, n] of counts) {
    const name = BONUS_NAME[b];
    const label = `bonus ${n > 1 ? n + ' ' : ''}${BONUS_SHORT[name] ?? name ?? 'bonus#' + b}`;
    if (name === 'ocean') {
      // Hellas south pole: pay 6 M€ to place an ocean, while oceans remain (Game.grantSpaceBonus).
      if (ctx.left.oceans > 0) parts.push({what: `pay ${HELLAS_OCEAN_COST} M€ for an ocean (+1 TR)`, value: ctx.tr + W.oceanRebate - HELLAS_OCEAN_COST});
      else parts.push({what: 'ocean bonus spent (no oceans left)', value: 0});
    } else if (name === 'temperature') {
      if (ctx.left.temperature > 0) parts.push({what: `pay ${TEMPERATURE_COST} M€ for a temperature step (+1 TR)`, value: ctx.tr - TEMPERATURE_COST});
      else parts.push({what: 'temperature bonus spent (track is full)', value: 0});
    } else if (name === 'colony') {
      parts.push({what: `pay ${COLONY_COST} M€ to build a colony`, value: Math.min(W.bonus.colony, 3 * ctx.gensLeft) - COLONY_COST});
    } else if (name === 'energyProduction') {
      parts.push({what: label, value: n * W.bonus.energyProduction * Math.min(5, ctx.gensLeft - 1)});
    } else if (name === 'card') {
      parts.push({what: label, value: n * W.bonus.card * (ctx.gensLeft <= 1 ? 0.4 : 1)}); // little left to play it with
    } else if (name === 'delegate' && !g.turmoil) {
      parts.push({what: label + ' (no Turmoil)', value: 0});
    } else {
      parts.push({what: label, value: n * (W.bonus[name] ?? 0)});
    }
  }
  return parts;
}

// Milestones that count tiles: the threshold, and how far a placement moves OUR score.
// `p` is {kind, s, ctx, adj}; `owned` means the tile will carry our marker (every tile but an ocean).
const owned = (p) => p.kind !== 'ocean';
const oceanNear = (p, s) => p.ctx.nbrs(s).some(isOcean);
// Tiles of `color` next to `p.s` that have no ocean beside them yet: an ocean here makes each of them count.
const dryNeighbours = (p, color) => p.adj.filter((o) => o.color === color && hasTile(o) && !isOcean(o) && !oceanNear(p, o)).length;
const coastal = (p, color) => (p.kind === 'ocean' ? dryNeighbours(p, color) : color === p.ctx.me && oceanNear(p, p.s) ? 1 : 0);
const volcanic = (p) => p.s.highlight === 'volcanic' || p.adj.some((o) => o.highlight === 'volcanic');
const firstOfKind = (p) => {
  const tiles = p.ctx.g.spaces.filter(p.ctx.mine);
  const has = p.kind === 'city' ? tiles.some(isCity) : p.kind === 'greenery' ? tiles.some(isGreenery) : tiles.some(isSpecial);
  return owned(p) && !has ? 1 : 0;
};
const MILESTONES = {
  'Mayor': {need: 3, delta: (p) => (p.kind === 'city' ? 1 : 0)},
  'Gardener': {need: 3, delta: (p) => (p.kind === 'greenery' ? 1 : 0)},
  'Polar Explorer': {need: 3, delta: (p) => (owned(p) && p.y >= p.ctx.maxY - 1 ? 1 : 0)},
  'Tropicalist': {need: 3, delta: (p) => (owned(p) && Math.abs(p.y - p.ctx.mid) <= 1 ? 1 : 0)},
  'Terra Pioneer': {need: 5, delta: (p) => (owned(p) && p.mars ? 1 : 0)},
  'Land Specialist': {need: 3, delta: (p) => (p.kind === 'other' ? 1 : 0)},
  'Landshaper': {need: 3, delta: firstOfKind},
  'Irrigator': {need: 4, delta: (p) => coastal(p, p.ctx.me)},
  'Coastguard': {need: 3, delta: (p) => coastal(p, p.ctx.me)},
  'Geologist': {need: 3, delta: (p) => (owned(p) && volcanic(p) ? 1 : 0)},
  'Hydrologist': {need: 4, delta: (p) => (p.kind === 'ocean' ? 1 : 0)},
};

// Size of the largest connected group among `spaces` (the Landscaper award).
function largestGroup(ctx, spaces) {
  const set = new Set(spaces);
  let best = 0;
  while (set.size) {
    const stack = [set.values().next().value];
    let size = 0;
    while (stack.length) {
      const s = stack.pop();
      if (!set.delete(s)) continue;
      size++;
      for (const o of ctx.nbrs(s)) if (set.has(o)) stack.push(o);
    }
    best = Math.max(best, size);
  }
  return best;
}
// Empty spaces next to the tiles of `color` (the Tourist award), as if `extra` already held a tile of `placer`.
function emptyBeside(ctx, color, extra, placer) {
  const tile = (s) => hasTile(s) || s === extra;
  const of = (s) => (s === extra ? placer === color : s.color === color && hasTile(s));
  return ctx.g.spaces.filter((s) => onMars(s) && s.spaceType !== 'restricted' && !tile(s) && ctx.nbrs(s).some(of)).length;
}
// Awards that count tiles: how far a placement moves the score of `color` (ours or a rival's).
const ours = (p, color, n) => (color === p.ctx.me ? n : 0);
const AWARDS = {
  'Landlord': (p, c) => ours(p, c, owned(p) ? 1 : 0),
  'Cultivator': (p, c) => ours(p, c, p.kind === 'greenery' ? 1 : 0),
  'Desert Settler': (p, c) => ours(p, c, owned(p) && p.mars && p.y > p.ctx.mid ? 1 : 0),
  'Estate Dealer': (p, c) => coastal(p, c),
  'Highlander': (p, c) => (p.kind === 'ocean' ? -dryNeighbours(p, c) : ours(p, c, !oceanNear(p, p.s) ? 1 : 0)),
  'Tourist': (p, c) => (p.mars ? emptyBeside(p.ctx, c, p.s, owned(p) ? p.ctx.me : undefined) - emptyBeside(p.ctx, c) : 0),
  'Constructor': (p, c) => ours(p, c, p.kind === 'city' ? 1 : 0),
  'Metropolist': (p, c) => ours(p, c, p.kind === 'city' ? 1 : 0),
  'Cosmic Settler': (p, c) => ours(p, c, p.kind === 'city' && !p.mars ? 1 : 0),
  'Suburbian': (p, c) => ours(p, c, owned(p) && p.ctx.edge(p.s) ? 1 : 0),
  'Landscaper': (p, c) => {
    if (c !== p.ctx.me || !owned(p) || !p.mars) return 0;
    const tiles = p.ctx.g.spaces.filter((s) => onMars(s) && p.ctx.mine(s));
    return largestGroup(p.ctx, [...tiles, p.s]) - largestGroup(p.ctx, tiles);
  },
  'Urbanist': (p, c) => (p.kind === 'city' ? ours(p, c, p.adj.filter(isGreenery).length) :
    p.kind === 'greenery' ? p.adj.filter((o) => isCity(o) && o.color === c).length : 0),
  'Founder': (p, c) => {
    const nearSpecial = (s) => p.ctx.nbrs(s).some(isSpecial);
    let n = ours(p, c, owned(p) && p.mars && nearSpecial(p.s) ? 1 : 0);
    if (p.kind === 'other') n += p.adj.filter((o) => o.color === c && hasTile(o) && !nearSpecial(o)).length;
    return n;
  },
};

/** Expected award VP for `me` at these scores: first and second place, softened by how much can still change. */
function awardVp(ctx, scores, me) {
  const mine = scores.find((x) => x.color === me)?.score ?? 0;
  const others = scores.filter((x) => x.color !== me).map((x) => x.score).sort((a, b) => b - a);
  if (!others.length) return ctx.W.awardFirst;
  const width = clamp(ctx.gensLeft, 1, 4);
  const p = (rival) => clamp(0.5 + (mine - rival) / width, 0, 1);
  const first = p(others[0]);
  // No second place in a two-player game.
  const second = others.length > 1 ? (1 - first) * p(others[1]) : 0;
  return ctx.W.awardFirst * first + ctx.W.awardSecond * second;
}

/** Parts for the milestones and awards a placement moves us toward (or moves a rival toward, for awards). */
function raceParts(ctx, p) {
  const {g, me, W} = ctx, parts = [];
  for (const m of g.milestones ?? []) {
    const rule = MILESTONES[m.name];
    // The server sends no scores once a milestone is claimed or all three are gone.
    const row = (m.scores ?? []).find((x) => x.color === me);
    if (!rule || !row || m.color != null || m.playerName != null) continue;
    const short = rule.need - row.score, d = rule.delta(p);
    if (short <= 0 || d <= 0) continue;
    const after = Math.max(0, short - d);
    const contested = m.scores.some((x) => x.color !== me && x.claimable) ? 0.5 : 1;
    parts.push({what: after === 0 ? `reaches ${m.name}` : `${m.name} ${row.score + d}/${rule.need}`,
      value: W.milestone * contested * (after === 0 ? 0.85 : 0.4 ** after)});
  }
  const funded = (g.awards ?? []).filter((a) => a.color != null || a.playerName != null).length;
  for (const a of g.awards ?? []) {
    const rule = AWARDS[a.name];
    if (!rule || !(a.scores ?? []).some((x) => x.color === me)) continue;
    const isFunded = a.color != null || a.playerName != null;
    if (!isFunded && funded >= 3) continue;
    const after = a.scores.map((x) => ({color: x.color, score: x.score + rule(p, x.color)}));
    const d = awardVp(ctx, after, me) - awardVp(ctx, a.scores, me);
    if (Math.abs(d) < 0.05) continue;
    const own = after.find((x) => x.color === me).score - a.scores.find((x) => x.color === me).score;
    parts.push({what: `${a.name} award${own ? ` ${own > 0 ? '+' : ''}${own}` : ': rivals move'}${isFunded ? '' : ' (unfunded)'}`,
      value: d * W.vpLater * (isFunded ? 1 : W.unfundedAward)});
  }
  return parts;
}

// The M€ now for the oceans already beside the space.
function rebatePart(ctx, adj) {
  const n = adj.filter(isOcean).length;
  return n ? [{what: `${plural(n, 'ocean')} adjacent`, value: n * ctx.W.oceanRebate}] : [];
}

// A rival's chance of putting a greenery on `e`: they must touch their own tiles, and want their own cities.
function rivalGreeneryChance(ctx, e) {
  const n = ctx.nbrs(e);
  const tiles = Math.min(2, n.filter(ctx.theirs).length), cities = n.some((o) => ctx.theirs(o) && isCity(o)) ? 1 : 0;
  return Math.min(0.5, 0.08 * tiles + 0.25 * cities) * Math.min(1, ctx.rivalGreeneries / 3);
}
// A rival's chance of putting a city on the empty space `e`, which `greens` greeneries would then touch.
function rivalCityChance(ctx, e, greens) {
  return Math.min(0.7, 0.25 * Math.min(1, ctx.gensLeft / 6) * (1 + 0.5 * greens));
}

function cityParts(ctx, s, adj) {
  const {W, me} = ctx, parts = [];
  const greens = adj.filter(isGreenery);
  if (greens.length) {
    const own = greens.filter((o) => o.color === me).length;
    parts.push({what: `${plural(greens.length, 'greenery')} adjacent now${own === greens.length ? '' : ` (${greens.length - own} rival)`}`,
      value: greens.length * W.vpNow});
  }
  // Look ahead: the city is worth the greeneries that end up beside it. Ours go where they touch most of our
  // cities, so the city earns only what it adds to the room we already have.
  const slots = adj.filter((e) => ctx.greenerySlot(e));
  const room = new Map(ctx.cityRoom);
  for (const e of slots) room.set(e.id, (room.get(e.id) ?? 0) + 1);
  const k = ctx.ownGreeneries;
  const ownVp = roomValue(room, k) - roomValue(ctx.cityRoom, k);
  const ownShare = Math.min(1, k / Math.max(1, room.size));
  const rivalVp = slots.reduce((sum, e) => sum + rivalGreeneryChance(ctx, e) * (1 - ownShare), 0);
  if (ownVp > 0.05) parts.push({what: `${slots.length} open land beside it for ~${round(k)} more of our greeneries`, value: ownVp * W.vpLater});
  else if (slots.length && k < 0.05) parts.push({what: `${slots.length} open land beside it, but no more greeneries of ours expected`, value: 0});
  else if (slots.length) parts.push({what: `${slots.length} open land beside it adds nothing: our ~${round(k)} greeneries already have room at our other cities`, value: 0});
  if (rivalVp > 0.05) parts.push({what: 'rivals likely to plant beside it', value: rivalVp * W.vpLater});
  return parts;
}

function greeneryParts(ctx, s, adj) {
  const {W, me} = ctx, parts = [];
  const ownCities = adj.filter((o) => isCity(o) && o.color === me).length;
  if (ownCities) parts.push({what: `next to ${plural(ownCities, 'city')} of ours`, value: ownCities * W.vpNow});
  const fed = adj.filter((o) => isCity(o) && o.color != null && o.color !== me);
  if (fed.length) parts.push({what: `feeds ${[...new Set(fed.map((o) => o.color))].join(' and ')} (${plural(fed.length, 'city')})`, value: -fed.length * W.deny});
  // Room: our later greeneries would have reached this space anyway if it touches our cities and we have the
  // plants, so taking it now only banks the VP early; a space away from our cities keeps that room open.
  const k = Math.max(0, ctx.ownGreeneries - 1);
  const rest = new Map(ctx.cityRoom);
  rest.delete(s.id);
  const lost = roomValue(ctx.cityRoom, k) - roomValue(rest, k);
  if (lost > 0.05) parts.push({what: `room we would fill later anyway (~${round(k)} more greeneries)`, value: -lost * W.vpLater});
  else if (!ownCities && ctx.cityRoom.size) parts.push({what: `leaves ${ctx.cityRoom.size} open beside our cities`, value: 0});
  // Empty neighbours where a rival city would score this greenery.
  const exposed = adj.filter((e) => ctx.citySlot(e) && e !== s);
  const risk = Math.min(1.2, exposed.reduce((sum, e) =>
    sum + rivalCityChance(ctx, e, ctx.nbrs(e).filter(isGreenery).length + 1), 0)) * (ctx.rivals.length ? 1 : 0);
  if (risk > 0.05) parts.push({what: `${exposed.length} empty beside it open to a rival city`, value: -risk * W.deny});
  return parts;
}

function oceanParts(ctx, s, adj) {
  const {W} = ctx, parts = [];
  // The 2 M€ this ocean pays whoever builds beside it later: ours if we are the likelier builder there (our tiles
  // touch the space), a rival's otherwise. About 0.6 of such spaces get built on.
  let net = 0;
  for (const e of adj) {
    if (!ctx.greenerySlot(e)) continue;
    const n = ctx.nbrs(e);
    const us = n.some(ctx.mine) ? 3 : 1, them = ctx.rivals.length * (n.some(ctx.theirs) ? 3 : 1);
    net += 0.6 * W.oceanRebate * (us - them * W.deny / W.vpNow) / (us + them);
  }
  if (Math.abs(net) > 0.05) parts.push({what: net > 0 ? 'later rebates beside it, net of the rivals\' share' : 'later rebates beside it go mostly to rivals', value: net});
  return parts;
}

function otherParts(ctx, s, adj) {
  const {W, me} = ctx, parts = [];
  const rest = new Map(ctx.cityRoom);
  rest.delete(s.id);
  const lost = roomValue(ctx.cityRoom, ctx.ownGreeneries) - roomValue(rest, ctx.ownGreeneries);
  if (lost > 0.05) parts.push({what: 'takes greenery room beside our city', value: -lost * W.vpLater});
  const blocked = adj.filter((o) => isCity(o) && o.color != null && o.color !== me).length;
  if (blocked) parts.push({what: `takes greenery room from ${plural(blocked, 'rival city')}`, value: blocked * 0.5 * W.deny});
  return parts;
}

// One line on what surrounds the space, for people.
function describe(ctx, s, adj) {
  if (!ctx.xy.has(s.id)) return onMars(s) ? 'no coordinates for this space' : 'off-Mars space';
  const bits = [];
  const push = (text, f) => {
    const n = typeof f === 'number' ? f : adj.filter(f).length;
    if (n) bits.push(`${text} ${n}`);
  };
  push('our city', (o) => isCity(o) && o.color === ctx.me);
  push('rival city', (o) => isCity(o) && o.color !== ctx.me);
  push('our greenery', (o) => isGreenery(o) && o.color === ctx.me);
  push('rival greenery', (o) => isGreenery(o) && o.color !== ctx.me);
  push('ocean', (o) => isOcean(o) && !isGreenery(o) && !isCity(o));
  push('other tile', (o) => hasTile(o) && !isCity(o) && !isGreenery(o) && !isOcean(o));
  push('open land', (e) => ctx.greenerySlot(e));
  push('ocean space or blocked', (e) => !hasTile(e) && !ctx.greenerySlot(e));
  push('off the board', 6 - adj.length);
  const tags = [s.a9, s.highlight === 'volcanic' ? 'volcanic' : '', s.highlight === 'noctis' ? 'Noctis City space' : ''].filter(Boolean).join(' ');
  return `${tags ? tags + ': ' : ''}${bits.join(', ')}`;
}

/**
 * Ranks `spaceIds`, the legal spaces of a `space` prompt, best first for a tile of `kind`.
 *
 * `kind` is 'city', 'greenery', 'ocean' or 'other' (a special tile: placement bonus and adjacency only). Each entry
 * is {id, score, parts: [{what, value}], note}, in megacredit-equivalents, with `score` the sum of `parts`.
 * `opts`: `weights` (overrides for `WEIGHTS`), `gensLeft` (generations left, this one included; guessed from the
 * global tracks when absent), `ownGreeneries` (greeneries we still expect to place), `color` (score for another seat).
 */
function scoreSpaces(view, spaceIds, kind, opts = {}) {
  const ctx = context(view, opts);
  const out = spaceIds.map((id, index) => {
    const s = ctx.byId.get(id);
    if (!s) return {id, score: 0, parts: [], note: 'unknown space', index};
    const adj = ctx.nbrs(s);
    const p = {kind, s, ctx, adj, mars: ctx.xy.has(s.id), y: ctx.xy.get(s.id)?.y ?? -1};
    // A cathedral (St. Joseph of Cupertino Mission) is not a tile: no placement bonus, no ocean rebate, no award
    // count. It is 1 VP wherever it goes; the city's owner may then pay 2 M€ to draw a card (StJosephOfCupertinoMission.ts).
    if (kind === 'cathedral') {
      const owner = s.color, option = Math.max(0, CARD_WORTH - 2);
      const parts = owner === ctx.me ? [{what: 'our city: we may buy a card for 2 M€', value: option}] : owner ? [{what: `${owner}'s city: they may buy a card for 2 M€`, value: -option}] : [];
      return {id, score: round(parts.reduce((t, x) => t + x.value, 0)), parts: parts.map((x) => ({what: x.what, value: round(x.value)})), note: `city of ${owner ?? 'nobody'}`, index};
    }
    const parts = [
      ...(kind === 'city' ? cityParts(ctx, s, adj) : kind === 'greenery' ? greeneryParts(ctx, s, adj) :
        kind === 'ocean' ? oceanParts(ctx, s, adj) : otherParts(ctx, s, adj)),
      ...bonusParts(ctx, s), ...rebatePart(ctx, adj), ...raceParts(ctx, p),
    ].map((x) => ({what: x.what, value: round(x.value)}));
    return {id, score: round(parts.reduce((sum, x) => sum + x.value, 0)), parts, note: describe(ctx, s, adj), index};
  });
  // Ties keep the server's order.
  out.sort((a, b) => b.score - a.score || a.index - b.index);
  return out.map(({index, ...rest}) => rest);
}

const signed = (x) => (x > 0 ? '+' : '') + x;
// The reasons that separate one space from another: parts every legal space shares are left out.
function reasons(entry, shared, max = 3) {
  const own = entry.parts.filter((x) => !shared.has(x.what + '|' + x.value));
  const picked = own.filter((x) => x.value !== 0).sort((a, b) => Math.abs(b.value) - Math.abs(a.value)).slice(0, max)
    .map((x) => `${x.what} ${signed(x.value)}`);
  const info = own.filter((x) => x.value === 0).slice(0, max - picked.length).map((x) => x.what);
  return [...picked, ...info];
}

/**
 * The ranking as text: at most six lines. Up to five spaces best first, each with its score and the two or three
 * reasons that matter, then a final line naming the worst legal space and why.
 */
function placeText(view, spaceIds, kind, opts = {}) {
  const ranked = scoreSpaces(view, spaceIds, kind, opts);
  if (!ranked.length) return 'no legal spaces';
  const shared = new Set(ranked.length > 1 ? ranked[0].parts.map((x) => x.what + '|' + x.value)
    .filter((key) => ranked.every((e) => e.parts.some((x) => x.what + '|' + x.value === key))) : []);
  const line = (e) => {
    const why = reasons(e, shared);
    return `${e.id} ${signed(e.score)}: ${why.length ? why.join('; ') : 'nothing for or against'} [${e.note}]`;
  };
  const L = ranked.slice(0, 5).map((e, i) => `${i + 1}. ${line(e)}`);
  const worst = ranked[ranked.length - 1], best = ranked[0];
  if (ranked.length === 1) L.push('only legal space');
  else if (worst.score === best.score) L.push(`no space is worse than another (all ${signed(best.score)})`);
  else {
    const against = worst.parts.filter((x) => x.value < 0 && !shared.has(x.what + '|' + x.value)).sort((a, b) => a.value - b.value);
    const why = against.length ? against.slice(0, 2).map((x) => `${x.what} ${signed(x.value)}`).join('; ') :
      reasons(worst, shared, 2).join('; ') || 'nothing going for it';
    L.push(`worst: ${worst.id} ${signed(worst.score)} (${round(best.score - worst.score)} below the best): ${why}${ranked.length > 5 ? ` [${worst.note}]` : ''}`);
  }
  return L.join('\n');
}

/** The tile kind a `space` prompt asks for, from its title. */
function kindFromTitle(title) {
  const t = String(title ?? '').toLowerCase();
  if (/st\. joseph|cathedral/.test(t)) return 'cathedral'; // "Select new space for St. Joseph of Cupertino Mission"
  if (/greenery/.test(t)) return 'greenery'; // also "space reserved for ocean to place greenery tile"
  if (/ocean/.test(t)) return 'ocean';
  if (/city|capital/.test(t)) return 'city';
  return 'other';
}

module.exports = {WEIGHTS, scoreSpaces, placeText, kindFromTitle, coordinates};
