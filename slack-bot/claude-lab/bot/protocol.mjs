// Everything a program needs to answer any Terraforming Mars prompt legally over the HTTP API.
//
// - Seat: one player's connection (GET /api/player, POST /player/input with the view's requestId).
// - payFor / payAmount: a Payment for a card, a standard project or a bare amount.
// - enumerateMoves: the action-phase menu flattened to [{kind, name, response, cost, ...}].
// - Policy: a random-but-legal player. Every decision is one overridable method, so a stronger
//   policy only replaces the choices it has an opinion about and inherits legality for the rest.
// - variants: other legal-looking answers to the same prompt, tried in order after a rejection.
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

export const PAY_KEYS = ['megacredits', 'heat', 'steel', 'titanium', 'plants', 'microbes', 'floaters', 'lunaArchivesScience',
  'spireScience', 'seeds', 'auroraiData', 'graphene', 'kuiperAsteroids'];
export const UNIT_KEYS = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
export const payment = (p = {}) => Object.fromEntries(PAY_KEYS.map((k) => [k, p[k] ?? 0]));
export const units = (u = {}) => Object.fromEntries(UNIT_KEYS.map((k) => [k, u[k] ?? 0]));

/** Renders a title, which is a string or a {message, data} template. */
export const text = (t) => (t == null ? '' : typeof t === 'string' ? t : String(t.message).replace(/\$\{(\d+)\}/g, (_, i) => t.data?.[i]?.value ?? ''));
export const title = (o) => text(o?.title);

export const DEFAULT_CARDS_JSON = join(homedir(), 'tm-claude-spike/lab/server/src/genfiles/cards.json');
let cachedDb;
/** Card name -> client card definition (cost, tags, type, requirements, victoryPoints, metadata). */
export function loadCardDb(file = DEFAULT_CARDS_JSON) {
  if (cachedDb?.file === file) return cachedDb.db;
  const db = new Map(JSON.parse(readFileSync(file, 'utf8')).map((c) => [c.name, c]));
  cachedDb = {file, db};
  return db;
}

// ---------------------------------------------------------------- HTTP

/** Steps left on the three tracks that end the game. */
export const stepsLeft = (g) => Math.max(0, (8 - g.temperature) / 2) + Math.max(0, 14 - g.oxygenLevel) + Math.max(0, 9 - g.oceans);

/**
 * The steps left when each generation of one game started, written on every view as `game.stepsAtGenerationStart`.
 *
 * The server reports the globals at each generation's start only once the game is over, and the skill's clock
 * (`tableForecast` in clock.js) is keyed on that number: without it the advice modules read the steps left right
 * now and think the end nearer than it is. The driver records it for the real seat; this does the same for bots.
 * One instance per game, shared by its seats, so that the generation is first seen at its first prompt.
 */
export class GenerationStart {
  constructor() { this.steps = new Map(); }
  stamp(view) {
    const g = view?.game;
    if (!g) return view;
    if (!this.steps.has(g.generation)) this.steps.set(g.generation, stepsLeft(g));
    g.stepsAtGenerationStart = this.steps.get(g.generation);
    return view;
  }
}

export class Seat {
  constructor(base, id, extra = {}) {
    Object.assign(this, {base, id, view: undefined, posts: 0, gets: 0, rejections: [], generationStart: new GenerationStart(), ...extra});
  }
  async fetchView() {
    const r = await fetch(`${this.base}/api/player?id=${this.id}`);
    this.gets++;
    if (!r.ok) throw new Error(`GET /api/player ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return (this.view = this.generationStart.stamp(await r.json()));
  }
  /**
   * Posts `response` as the answer to the prompt in `this.view`.
   * Returns {ok: true, view} or {ok: false, stale, error}; after a rejection the server's state is unchanged.
   */
  async send(response) {
    const r = await fetch(`${this.base}/player/input?id=${this.id}`, {method: 'POST', headers: {'Content-Type': 'application/json'},
      body: JSON.stringify({requestId: this.view.requestId, ...response})});
    this.posts++;
    const body = await r.json().catch(() => ({message: `HTTP ${r.status}`}));
    if (r.ok) return {ok: true, view: (this.view = this.generationStart.stamp(body))};
    return {ok: false, stale: body.id === '#invalid-request-id', error: String(body.message ?? `HTTP ${r.status}`)};
  }
}

// ---------------------------------------------------------------- Board

/**
 * Indexes the Mars board: `byId`, and `nbrs(space)` -> the adjacent spaces.
 *
 * The server no longer sends x and y for a space, so coordinates are rebuilt from the id order: a board is a
 * hexagon of side n filled row by row from the top (61 spaces for n = 5, 91 for Amazonis Planitia). Coordinates
 * that are present are used as they are. `known` is false when the spaces fit no hexagon; `nbrs` is then empty.
 */
export function board(view) {
  const spaces = view.game.spaces;
  const byId = new Map(spaces.map((s) => [s.id, s]));
  const mars = spaces.filter((s) => s.spaceType !== 'colony' && !/^[cm]/.test(String(s.id)));
  const xy = new Map();
  let n = 1;
  if (mars.length && mars.every((s) => Number.isInteger(s.x) && s.x >= 0 && Number.isInteger(s.y))) {
    for (const s of mars) xy.set(s.id, [s.x, s.y]);
    n = (Math.max(...mars.map((s) => s.y)) + 2) / 2;
  } else {
    while (3 * n * (n - 1) + 1 < mars.length) n++;
    if (3 * n * (n - 1) + 1 === mars.length) {
      const ids = mars.map((s) => s.id).sort((a, b) => Number(a) - Number(b));
      let i = 0;
      for (let y = 0; y < 2 * n - 1; y++) {
        const len = 2 * n - 1 - Math.abs(n - 1 - y);
        for (let k = 0; k < len; k++) xy.set(ids[i++], [2 * n - 1 - len + k, y]);
      }
    }
  }
  const at = new Map([...xy].map(([id, [x, y]]) => [x + ',' + y, byId.get(id)]));
  const mid = n - 1;
  const nbrs = (s) => {
    const c = xy.get(s.id);
    if (!c) return [];
    const [x, y] = c;
    const d = y < mid ? [[0, -1], [1, -1], [-1, 1], [0, 1]] : y === mid ? [[0, -1], [1, -1], [0, 1], [1, 1]] : [[-1, -1], [0, -1], [0, 1], [1, 1]];
    return [[-1, 0], [1, 0], ...d].map(([dx, dy]) => at.get((x + dx) + ',' + (y + dy))).filter(Boolean);
  };
  return {byId, nbrs, known: xy.size > 0};
}
export const TILE = {GREENERY: 0, OCEAN: 1, CITY: 2, CAPITAL: 3};
export const isCity = (s) => s.tileType === TILE.CITY || s.tileType === TILE.CAPITAL;

// ---------------------------------------------------------------- Payment

const PAY_VALUE = {megacredits: 1, heat: 1, steel: 2, titanium: 3, plants: 3, microbes: 2, floaters: 3, lunaArchivesScience: 1,
  spireScience: 2, seeds: 5, auroraiData: 3, graphene: 4, kuiperAsteroids: 1};

/**
 * Covers `cost` from `mc` megacredits and the resources in `usable` ([{key, have, value}]).
 *
 * `freely` resources are spent first without overpaying; `reluctantly` ones (heat, plants) only cover what
 * megacredits cannot. If that still falls short, units are added (overpaying) until it is covered.
 * Returns {payment, covered}.
 */
export function cover(cost, mc, freely, reluctantly = []) {
  const p = {};
  let left = cost;
  for (const r of freely) {
    const n = Math.max(0, Math.min(r.have, Math.floor(left / r.value)));
    p[r.key] = n; left -= n * r.value;
  }
  for (const r of reluctantly) {
    if (left <= mc) break;
    const n = Math.max(0, Math.min(r.have, Math.ceil((left - mc) / r.value)));
    p[r.key] = n; left -= n * r.value;
  }
  if (left > mc) {
    for (const r of [...freely].sort((a, b) => a.value - b.value)) {
      while (left > mc && (p[r.key] ?? 0) < r.have) { p[r.key] = (p[r.key] ?? 0) + 1; left -= r.value; }
    }
  }
  p.megacredits = Math.max(0, Math.min(left, mc));
  return {payment: payment(p), covered: left <= mc};
}

const reserve = (c, k) => c?.reserveUnits?.[k] ?? 0;

/**
 * The Payment for `card` (a CardModel from a projectCard prompt `input`), or undefined when the player's
 * resources cannot cover it. Works for project cards (by tag) and standard projects (by canPayWith).
 */
export function payFor(view, input, card, db) {
  const me = view.thisPlayer, def = db?.get(card.name), tags = def?.tags ?? [], opt = input.paymentOptions ?? {};
  const cost = card.calculatedCost ?? def?.cost ?? 0;
  const freely = [], reluctantly = [];
  const add = (list, key, have, value = PAY_VALUE[key]) => { if (have > 0) list.push({key, have, value}); };
  const sp = card.standardProjectCanPayWith;
  if (sp !== undefined) {
    if (sp.seeds) add(freely, 'seeds', input.seeds);
    if (sp.kuiperAsteroids) add(freely, 'kuiperAsteroids', input.kuiperAsteroids);
    add(freely, 'auroraiData', input.auroraiData);
    add(freely, 'spireScience', input.spireScience);
    if (sp.steel) add(freely, 'steel', me.steel - reserve(card, 'steel'), me.steelValue);
    if (sp.titanium) add(freely, 'titanium', me.titanium - reserve(card, 'titanium'), me.titaniumValue);
  } else {
    const lri = me.lastCardPlayed === 'Last Resort Ingenuity';
    if (tags.includes('plant')) {
      add(freely, 'seeds', input.seeds);
      // Soil Enrichment needs a microbe left to spend, as Stratospheric Birds needs a floater.
      add(freely, 'microbes', input.microbes - (card.name === 'Soil Enrichment' ? 1 : 0));
    }
    if (tags.includes('venus')) {
      add(freely, 'floaters', input.floaters - (card.name === 'Stratospheric Birds' ? 1 : 0));
    }
    if (tags.includes('city') || tags.includes('space')) add(freely, 'graphene', input.graphene);
    if (tags.includes('moon')) add(freely, 'lunaArchivesScience', input.lunaArchivesScience);
    if (tags.includes('building') || lri) add(freely, 'steel', me.steel - reserve(card, 'steel'), me.steelValue);
    if (tags.includes('space') || lri) add(freely, 'titanium', me.titanium - reserve(card, 'titanium'), me.titaniumValue);
    else if (opt.lunaTradeFederationTitanium) add(reluctantly, 'titanium', me.titanium - reserve(card, 'titanium'), me.titaniumValue - 1);
    if (opt.plants && tags.includes('building')) add(reluctantly, 'plants', me.plants - reserve(card, 'plants'));
  }
  if (opt.heat) reluctantly.unshift({key: 'heat', have: Math.max(0, me.heat - reserve(card, 'heat')), value: 1});
  const r = cover(cost, me.megacredits - reserve(card, 'megacredits'), freely, reluctantly);
  return r.covered ? r.payment : undefined;
}

/** The Payment for a bare `payment` prompt. Megacredits first, other accepted resources for the shortfall. */
export function payAmount(view, input) {
  const me = view.thisPlayer, opt = input.paymentOptions ?? {}, res = input.reserveUnits ?? {};
  const reluctantly = [];
  const add = (key, have, value = PAY_VALUE[key]) => { if (have > 0) reluctantly.push({key, have, value}); };
  if (opt.heat) add('heat', me.heat - (res.heat ?? 0));
  for (const k of ['seeds', 'auroraiData', 'kuiperAsteroids', 'spireScience', 'microbes', 'floaters', 'graphene']) if (opt[k]) add(k, input[k] ?? 0);
  if (opt.steel) add('steel', me.steel - (res.steel ?? 0), me.steelValue);
  if (opt.titanium) add('titanium', me.titanium - (res.titanium ?? 0), me.titaniumValue);
  else if (opt.lunaTradeFederationTitanium) add('titanium', me.titanium - (res.titanium ?? 0), me.titaniumValue - 1);
  if (opt.plants) add('plants', me.plants - (res.plants ?? 0));
  return cover(input.amount, Math.max(0, me.megacredits - (res.megacredits ?? 0)), [], reluctantly).payment;
}

// ---------------------------------------------------------------- Prompts

/**
 * The prompt this player has to answer, or undefined.
 *
 * An optional prompt ("You can change your selection until all players have picked") is not one: answering it
 * again and again never ends, and the server saves the whole game each time.
 */
export const pending = (view) => (view.waitingFor && !view.waitingFor.optional && view.game.phase !== 'end' ? view.waitingFor : undefined);
export const selectable = (wf) => (wf.cards ?? []).filter((c) => !c.isDisabled);
export const isMainMenu = (wf) => wf?.type === 'or' && /^Take your (first|next) action$/.test(title(wf));
const DECLINE = /^(pass\b|do nothing|don'?t |do not |skip|end turn|undo|none\b|no\b)/i;
export const isDecline = (o) => o.type === 'option' && DECLINE.test(title(o));

/** True when some response to `wf` can be legal: it has cards, spaces, players or options to choose from. */
export function answerable(wf) {
  switch (wf.type) {
    case 'or': return wf.options.some(answerable);
    case 'and': case 'initialCards': return wf.options.every(answerable);
    case 'card': return selectable(wf).length >= wf.min;
    case 'projectCard': return selectable(wf).length > 0;
    case 'space': return wf.spaces.length > 0;
    case 'player': case 'delegate': return wf.players.length > 0;
    case 'colony': return wf.coloniesModel.length > 0;
    case 'party': return wf.parties.length > 0;
    case 'resource': return wf.include.length > 0;
    case 'amount': return wf.max >= wf.min;
    default: return true;
  }
}

/**
 * Flattens the action-phase menu into moves: {kind, name, response, cost, key} plus kind-specific fields.
 *
 * kind is one of play, standardProject, buildColony, action, milestone, award, greenery, heat, trade, sell,
 * pass, endTurn, other. `response` is complete and legal as it stands. Moves that take a parameter carry
 * the choices (`spaces` for greenery, `cards` for sell) and a default; use withSpace / withCards to change it.
 * Returns [] when the prompt is not the action menu.
 */
export function enumerateMoves(view, db) {
  const wf = view.waitingFor;
  if (!isMainMenu(wf)) return [];
  const moves = [];
  const push = (index, kind, name, inner, extra = {}) => moves.push({kind, name, cost: 0, key: `${kind}:${name}`, index,
    response: {type: 'or', index, response: inner}, ...extra});
  wf.options.forEach((o, i) => {
    const t = title(o);
    if (o.type === 'or' && /^Claim a milestone/.test(t)) {
      o.options.forEach((m, j) => push(i, 'milestone', title(m), {type: 'or', index: j, response: {type: 'option'}}, {cost: 8}));
    } else if (o.type === 'or' && /^Fund an award/.test(t)) {
      const cost = Number(/\((\d+)/.exec(t)?.[1] ?? 8);
      o.options.forEach((a, j) => push(i, 'award', title(a), {type: 'or', index: j, response: {type: 'option'}}, {cost}));
    } else if (o.type === 'space' && /^Convert \d+ plants/.test(t)) {
      if (o.spaces.length) push(i, 'greenery', 'Convert plants', {type: 'space', spaceId: o.spaces[0]}, {spaces: o.spaces});
    } else if (o.type === 'option' && /^Convert \d+ heat/.test(t)) {
      push(i, 'heat', 'Convert heat', {type: 'option'}, {warnings: o.warnings});
    } else if (o.type === 'card' && o.selectBlueCardAction) {
      for (const c of selectable(o)) push(i, 'action', c.name, {type: 'card', cards: [c.name]}, {card: c});
    } else if (o.type === 'projectCard' && /standard project/i.test(t)) {
      for (const c of selectable(o)) {
        const pay = payFor(view, o, c, db);
        if (pay === undefined) continue;
        push(i, c.name === 'Build Colony' ? 'buildColony' : 'standardProject', c.name, {type: 'projectCard', card: c.name, payment: pay},
          {cost: c.calculatedCost ?? 0, payment: pay, card: c});
      }
    } else if (o.type === 'projectCard') {
      for (const c of selectable(o)) {
        const pay = payFor(view, o, c, db);
        if (pay === undefined) continue;
        push(i, 'play', c.name, {type: 'projectCard', card: c.name, payment: pay}, {cost: c.calculatedCost ?? 0, payment: pay, card: c});
      }
    } else if (o.type === 'and' && /^Trade with a colony/.test(t)) {
      const fees = o.options.find((x) => x.type === 'or'), colonies = o.options.find((x) => x.type === 'colony');
      if (!fees || !colonies) return;
      fees.options.forEach((f, k) => {
        for (const c of colonies.coloniesModel) {
          const responses = o.options.map((x) => (x === fees ? {type: 'or', index: k, response: {type: 'option'}} :
            x === colonies ? {type: 'colony', colonyName: c.name} : firstChoice(x, view, db)));
          const fee = title(f);
          moves.push({kind: 'trade', name: c.name, fee, cost: /M€|megacredit/i.test(fee) ? Number(/\d+/.exec(fee)?.[0] ?? 9) : 0,
            key: `trade:${c.name}:${fee}`, index: i, colony: c, response: {type: 'or', index: i, response: {type: 'and', responses}}});
        }
      });
    } else if (o.type === 'card' && /^Sell patents/.test(t)) {
      const cards = selectable(o).map((c) => c.name);
      if (cards.length) push(i, 'sell', 'Sell patents', {type: 'card', cards: cards.slice(0, 1)}, {cards});
    } else if (o.type === 'option' && /^Pass for this generation/.test(t)) {
      push(i, 'pass', 'Pass', {type: 'option'});
    } else if (o.type === 'option' && /^End Turn/.test(t)) {
      push(i, 'endTurn', 'End Turn', {type: 'option'});
    } else if (o.type === 'option' && /^Undo/.test(t)) {
      // never offered as a move
    } else if (answerable(o)) {
      push(i, 'other', t, firstChoice(o, view, db));
    }
  });
  return moves;
}
export const withSpace = (move, spaceId) => ({...move, response: {...move.response, response: {type: 'space', spaceId}}});
export const withCards = (move, cards) => ({...move, response: {...move.response, response: {type: 'card', cards}}});

/** Splits `count` over all-amount options whose amounts must add up: everything on option `i`, clipped to each max. */
function distribute(options, count, i) {
  const out = options.map(() => 0);
  let left = count;
  for (const k of [i, ...options.keys()]) { const n = Math.min(left, options[k].max - out[k]); out[k] += n; left -= n; }
  return out;
}

/** Answers an `and` prompt whose options are all amounts, which in the engine always carry a sum rule. */
function amountsAnd(wf, pickIndex) {
  const t = title(wf), opts = wf.options;
  const heat = /spend (\d+) heat/i.exec(t);
  if (heat && opts.length === 2) {
    // Stormcraft: heat + 2 x floaters must reach the target with neither overspent.
    const target = Number(heat[1]);
    const floaters = Math.min(opts[1].max, Math.max(0, Math.ceil((target - opts[0].max) / 2)));
    return [Math.max(0, Math.min(opts[0].max, target - 2 * floaters)), floaters];
  }
  const count = Math.max(...opts.map((o) => o.max));
  return distribute(opts, count, pickIndex);
}

/** A legal answer to `wf` that takes the first choice everywhere (and declines nothing it could do). */
export function firstChoice(wf, view, db) { return new Policy({db, rng: () => 0}).answer(wf, view); }

// ---------------------------------------------------------------- Policy

/**
 * A random-but-legal player.
 *
 * `respond(view, tries)` returns the InputResponse for `view.waitingFor`. Each kind of decision is a method;
 * subclasses override the ones they want to decide and may call `super` for the rest.
 */
export class Policy {
  constructor({db = loadCardDb(), rng = Math.random, weights = {}, name = 'random'} = {}) {
    Object.assign(this, {db, rng, weights, name, counts: {}});
  }
  count(k, n = 1) { this.counts[k] = (this.counts[k] ?? 0) + n; }
  pick(list) { return list[Math.floor(this.rng() * list.length)]; }

  /**
   * The response to the pending prompt. `tries` lists the responses already rejected for this same prompt
   * ([{response, error, key}]); a rejected menu move is not offered again, and after two rejections the
   * answer comes from `variants`, which walks through the alternatives in a fixed order.
   */
  respond(view, tries = []) {
    const wf = view.waitingFor;
    this.lastMove = undefined;
    if (tries.length >= 2) {
      const seen = new Set(tries.map((t) => JSON.stringify(t.response)));
      for (const v of variants(wf, view, this.db)) if (!seen.has(JSON.stringify(v))) return v;
      return undefined;
    }
    if (isMainMenu(wf)) {
      const bad = new Set(tries.map((t) => t.key));
      const moves = enumerateMoves(view, this.db).filter((m) => !bad.has(m.key));
      if (moves.length) {
        const move = this.chooseMove(moves, view) ?? moves.find((m) => m.kind === 'pass') ?? moves[0];
        this.lastMove = move;
        return move.response;
      }
    }
    // One rejection: this policy's own opinion was illegal, so ask a plain random one.
    return tries.length ? new Policy({db: this.db, rng: this.rng}).answer(wf, view) : this.answer(wf, view);
  }

  /** The move to make from the action menu. `moves` is never empty. */
  chooseMove(moves, view) {
    // A random player that always may pass rarely gets anywhere, so passing is one choice among the rest
    // only when little else is on offer.
    const real = moves.filter((m) => m.kind !== 'pass' && m.kind !== 'endTurn' && m.kind !== 'sell');
    const pool = real.length && this.rng() < 0.9 ? real : moves;
    const move = this.pick(pool);
    if (move.kind === 'greenery') return withSpace(move, this.chooseSpace({spaces: move.spaces, title: 'greenery'}, view));
    if (move.kind === 'sell') return withCards(move, [this.pick(move.cards)]);
    return move;
  }

  /** Index of the option to take in an `or` that is not the action menu. */
  chooseOption(wf, view) {
    const ok = wf.options.map((o, i) => i).filter((i) => answerable(wf.options[i]));
    return this.pick(ok.length ? ok : [0]);
  }
  /** Names of the cards to select from a `card` prompt (between wf.min and wf.max of the selectable ones). */
  chooseCards(wf, view) {
    const cards = selectable(wf).map((c) => c.name);
    const max = Math.min(wf.max, cards.length), min = Math.min(wf.min, max);
    const n = min + Math.floor(this.rng() * (max - min + 1));
    const pool = [...cards], out = [];
    while (out.length < n) out.push(pool.splice(Math.floor(this.rng() * pool.length), 1)[0]);
    return out;
  }
  chooseSpace(wf, view) { return this.pick(wf.spaces); }
  chooseAmount(wf, view) { return wf.min + Math.floor(this.rng() * (wf.max - wf.min + 1)); }
  choosePlayer(wf, view) { return this.pick(wf.players); }
  chooseColony(wf, view) { return this.pick(wf.coloniesModel).name; }
  chooseResource(wf, view) { return this.pick(wf.include); }
  /** {card, payment} for a `projectCard` prompt outside the menu, or undefined when nothing can be paid for. */
  chooseProjectCard(wf, view) {
    const options = selectable(wf).map((c) => ({card: c.name, payment: payFor(view, wf, c, this.db)})).filter((x) => x.payment);
    return options.length ? this.pick(options) : undefined;
  }
  /** Which option of an all-amounts `and` receives the amount being distributed. */
  chooseAmountTarget(wf, view) { return Math.floor(this.rng() * wf.options.length); }
  /** {corp, preludes, ceo, projects}: names chosen from each part of the opening hand. */
  chooseInitial(parts, view) {
    const out = {};
    for (const [k, o] of Object.entries(parts)) out[k] = Policy.prototype.chooseCards.call(this, o, view);
    const corp = this.db.get(out.corp?.[0]);
    const cardCost = corp?.cardCost ?? view.thisPlayer.cardCost ?? 3;
    const afford = cardCost > 0 ? Math.floor((corp?.startingMegaCredits ?? 0) / cardCost) : Infinity;
    if (out.projects) out.projects = out.projects.slice(0, Math.max(0, afford));
    return out;
  }

  /** A legal response to any prompt, built from the choose* methods. */
  answer(wf, view) {
    switch (wf.type) {
      case 'or': {
        const i = this.chooseOption(wf, view);
        return {type: 'or', index: i, response: this.answer(wf.options[i], view)};
      }
      case 'and': {
        if (wf.options.length > 1 && wf.options.every((o) => o.type === 'amount')) {
          return {type: 'and', responses: amountsAnd(wf, this.chooseAmountTarget(wf, view)).map((amount) => ({type: 'amount', amount}))};
        }
        return {type: 'and', responses: wf.options.map((o) => this.answer(o, view))};
      }
      case 'initialCards': {
        const parts = {};
        const kind = (o) => { const t = title(o).toLowerCase(); return t.includes('corporation') ? 'corp' : t.includes('prelude') ? 'preludes' : t.includes('ceo') ? 'ceo' : 'projects'; };
        for (const o of wf.options) parts[kind(o)] = o;
        const chosen = this.chooseInitial(parts, view);
        return {type: 'initialCards', responses: wf.options.map((o) => ({type: 'card', cards: chosen[kind(o)] ?? []}))};
      }
      case 'card': return {type: 'card', cards: this.chooseCards(wf, view)};
      case 'projectCard': {
        const c = this.chooseProjectCard(wf, view);
        const first = selectable(wf)[0] ?? wf.cards[0];
        return {type: 'projectCard', card: c?.card ?? first?.name, payment: c?.payment ?? payment({megacredits: first?.calculatedCost ?? 0})};
      }
      case 'space': return {type: 'space', spaceId: this.chooseSpace(wf, view)};
      case 'option': return {type: 'option'};
      case 'amount': return {type: 'amount', amount: this.chooseAmount(wf, view)};
      case 'player': return {type: 'player', player: this.choosePlayer(wf, view)};
      case 'delegate': return {type: 'delegate', player: this.pick(wf.players)};
      case 'colony': return {type: 'colony', colonyName: this.chooseColony(wf, view)};
      case 'payment': return {type: 'payment', payment: payAmount(view, wf)};
      case 'party': return {type: 'party', partyName: this.pick(wf.parties)};
      case 'resource': return {type: 'resource', resource: this.chooseResource(wf, view)};
      case 'resources': return {type: 'resources', units: units({megacredits: wf.count})};
      case 'productionToLose': {
        // Take whole steps from the largest productions first; megacredit production may go below zero in
        // the engine but the prompt only accepts what the player owns.
        const have = {...wf.payProduction.units}, out = units();
        for (let left = wf.payProduction.cost; left > 0; left--) {
          const k = UNIT_KEYS.filter((u) => have[u] > 0).sort((a, b) => have[b] - have[a])[0];
          if (!k) break;
          have[k]--; out[k]++;
        }
        return {type: 'productionToLose', units: out};
      }
      case 'aresGlobalParameters': return {type: 'aresGlobalParameters', response: {lowOceanDelta: 0, highOceanDelta: 0, temperatureDelta: 0, oxygenDelta: 0}};
      case 'globalEvent': return {type: 'globalEvent', globalEventName: this.pick(wf.globalEventNames)};
      case 'policy': return {type: 'policy', policyId: this.pick(wf.policies ?? [{id: 'mp01'}]).id ?? 'mp01'};
      case 'claimedUndergroundToken': return {type: 'claimedUndergroundToken', selected: [...Array(wf.min ?? 0).keys()]};
      case 'deltaProject': return {type: 'deltaProject', amount: wf.validSteps?.[0] ?? 0};
      default: throw new Error(`no rule for a <${wf.type}> prompt`);
    }
  }
}

/**
 * Yields distinct candidate responses to `wf`, most plausible first: every `or` branch, every single card,
 * every space, every amount, megacredits-only and resource-assisted payments. Used after rejections, where
 * finding any accepted answer matters more than finding a good one.
 */
export function* variants(wf, view, db, depth = 0) {
  const first = (o) => firstChoice(o, view, db);
  const take = function* (gen, n) { let i = 0; for (const x of gen) { if (i++ >= n) return; yield x; } };
  switch (wf.type) {
    case 'or':
      // Declining options first when stuck: they have no further conditions.
      for (const i of [...wf.options.keys()].sort((a, b) => isDecline(wf.options[b]) - isDecline(wf.options[a]))) {
        if (!answerable(wf.options[i])) continue;
        for (const r of take(variants(wf.options[i], view, db, depth + 1), depth ? 6 : 40)) yield {type: 'or', index: i, response: r};
      }
      return;
    case 'and': {
      if (wf.options.every((o) => o.type === 'amount')) {
        for (const i of wf.options.keys()) yield {type: 'and', responses: amountsAnd(wf, i).map((amount) => ({type: 'amount', amount}))};
        const counts = new Set(wf.options.flatMap((o) => [o.max, o.min]));
        for (const c of counts) for (const i of wf.options.keys()) yield {type: 'and', responses: distribute(wf.options, c, i).map((amount) => ({type: 'amount', amount}))};
      }
      const base = wf.options.map(first);
      yield {type: 'and', responses: base};
      for (const i of wf.options.keys()) {
        for (const r of take(variants(wf.options[i], view, db, depth + 1), 12)) yield {type: 'and', responses: base.map((b, k) => (k === i ? r : b))};
      }
      return;
    }
    case 'initialCards': {
      const base = wf.options.map((o) => ({type: 'card', cards: selectable(o).slice(0, o.min).map((c) => c.name)}));
      yield {type: 'initialCards', responses: base};
      for (const i of wf.options.keys()) {
        for (const r of take(variants(wf.options[i], view, db, depth + 1), 6)) yield {type: 'initialCards', responses: base.map((b, k) => (k === i ? r : b))};
      }
      return;
    }
    case 'card': {
      const cards = selectable(wf).map((c) => c.name);
      yield {type: 'card', cards: cards.slice(0, wf.min)};
      if (wf.min <= 1 && wf.max >= 1) for (const c of cards) yield {type: 'card', cards: [c]};
      for (let i = 1; i + wf.min <= cards.length; i++) yield {type: 'card', cards: cards.slice(i, i + wf.min)};
      if (wf.max > wf.min) yield {type: 'card', cards: cards.slice(0, wf.max)};
      return;
    }
    case 'projectCard':
      for (const c of selectable(wf)) {
        const p = payFor(view, wf, c, db);
        if (p) yield {type: 'projectCard', card: c.name, payment: p};
        yield {type: 'projectCard', card: c.name, payment: payment({megacredits: c.calculatedCost ?? 0})};
      }
      return;
    case 'space': for (const s of wf.spaces) yield {type: 'space', spaceId: s}; return;
    case 'amount': {
      const seen = new Set();
      for (const a of [wf.min, wf.max, 1, 0]) if (a >= wf.min && a <= wf.max && !seen.has(a)) { seen.add(a); yield {type: 'amount', amount: a}; }
      for (let a = wf.min; a <= Math.min(wf.max, wf.min + 30); a++) if (!seen.has(a)) yield {type: 'amount', amount: a};
      return;
    }
    case 'player': for (const p of wf.players) yield {type: 'player', player: p}; return;
    case 'delegate': for (const p of wf.players) yield {type: 'delegate', player: p}; return;
    case 'colony': for (const c of wf.coloniesModel) yield {type: 'colony', colonyName: c.name}; return;
    case 'party': for (const p of wf.parties) yield {type: 'party', partyName: p}; return;
    case 'resource': for (const r of wf.include) yield {type: 'resource', resource: r}; return;
    case 'resources': for (const k of UNIT_KEYS) yield {type: 'resources', units: units({[k]: wf.count})}; return;
    case 'payment':
      yield {type: 'payment', payment: payAmount(view, wf)};
      yield {type: 'payment', payment: payment({megacredits: wf.amount})};
      return;
    case 'productionToLose': {
      yield first(wf);
      const have = wf.payProduction.units;
      for (const k of UNIT_KEYS) if (have[k] >= wf.payProduction.cost) yield {type: 'productionToLose', units: units({[k]: wf.payProduction.cost})};
      return;
    }
    default: yield first(wf);
  }
}

/**
 * The first-choice opponent of gate-test/dummy.mjs as a policy: passes whenever it may, otherwise takes the
 * first legal choice. It plays its corporation and preludes and nothing else.
 */
export class DummyPolicy extends Policy {
  constructor(o = {}) { super({...o, rng: () => 0, name: o.name ?? 'dummy'}); }
  chooseMove(moves) { return moves.find((m) => m.kind === 'pass') ?? moves[0]; }
  chooseOption(wf) {
    const o = wf.options;
    let i = o.findIndex((x) => x.type === 'option' && /^pass/i.test(title(x)));
    if (i < 0) i = o.findIndex((x) => x.type === 'option');
    if (i < 0) i = o.findIndex((x) => x.type !== 'projectCard' && x.type !== 'payment' && answerable(x));
    return i < 0 ? 0 : i;
  }
  chooseInitial(parts) {
    return Object.fromEntries(Object.entries(parts).map(([k, o]) => [k, selectable(o).slice(0, o.min).map((c) => c.name)]));
  }
}
