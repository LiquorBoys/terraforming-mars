// A baseline player that needs nothing but the card list: it ranks the legal moves by a crude worth in
// megacredits and takes the best one that is worth more than passing.
//
// What it knows about a card is its cost, type, tags, requirements and printed victory points, not its text.
// So a card's worth is its printed cost (cards are priced roughly fairly) scaled by how many production
// phases are left, plus its victory points at the going price of a point.
//
// Every number is in `DEFAULT_WEIGHTS` and is read from `this.weights` of the instance, never from a global,
// so two instances with different weights can play each other.
import {Policy, board, isCity, isDecline, answerable, payFor, selectable, title, withCards, withSpace, TILE} from './protocol.mjs';

export const DEFAULT_WEIGHTS = {
  expectedGens: 10, // generations a game is assumed to take before there is any pace to measure
  paceGrowth: 1.3, // terraforming speeds up: remaining steps are assumed to go this much faster than so far
  // Megacredits per victory point: vpEarly with vpEarlyGens generations left or more, rising in a line to vpLate
  // with two left. Late, money has nothing better to become than standard projects, which sell a point for 14 to 23.
  vpEarly: 4.5, vpLate: 13, vpEarlyGens: 8,
  vpLast: 17, // megacredits per victory point in the last generation, when money left over is worth nothing
  payback: 4.5, // production phases in which an average green or blue card earns back its printed cost
  minFactor: 0.1, maxFactor: 1.8, // bounds on (phases left / payback)
  eventFactor: 1.05, // an event's worth relative to its printed cost (its effect is immediate)
  eventLast: 0.3, // the same in the last generation, where most events buy nothing that scores
  cardBase: 3, // what a card is worth beyond its printed cost (it cost 3 to buy)
  tagBonus: 0.6, // per tag on a card that stays in play
  steelDiscount: 0.7, titaniumDiscount: 0.8, // what a megacredit's worth of steel or titanium really costs
  // Bonus for each terraforming step. It sets the length of the game: four of these bots finish in 11.2
  // generations at 2, 10.0 at 8, 9.5 at 11 and 8.7 at 14, and head to head none of those beats another (48 games
  // each, rank differences under one standard error). 11 is the value nearest the friends' games (usually 8 or 9)
  // that does not cut the score below 60.
  tempo: 11,
  cityVp: 2.2, // victory points a standard-project city is expected to end up with
  colonyNow: 7, colonyPerGen: 2.2, // a colony's placement bonus, and its worth per production phase left
  tradePerStep: 2.3, tradeOwnColony: 2, // a trade's worth per step of the colony track, and per own colony there
  energyValue: 0.8, // megacredits per energy spent on a trade
  actionValue: 3, // a blue card's action, about which nothing is known
  playMargin: 0, // a card is played when its worth exceeds what is paid by this much
  buyMargin: 3, // a card is bought when its worth exceeds cost + 3 by this much
  buyShare: 0.3, // share of the megacredits on hand that may go into buying cards
  backlogGens: 1.5, // with more than this many generations of income already in hand as unplayed cards, buy at most one
  openingKeep: 18, // megacredits kept back from the opening hand purchase
  awardGens: 3, // an award is funded only with this many generations left or fewer
  awardWinChance: 0.75, // chance that a lead in an award holds
  othersCapacity: 0.6, // share of the terraforming the other players could afford that they are assumed to do
  bonus: {0: 3, 1: 2, 2: 2.2, 3: 3.5, 4: 1, 6: 1, 9: 1, 12: 6}, // megacredits per placement bonus icon (SpaceBonus)
  oceanRebate: 2,
  cityRoom: 0.8, // per empty land space next to a new city (room for greeneries)
};

const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

/** Reads the game clock off a view: steps left on each track, generations left, whether this is the last one. */
export function situation(view, W = DEFAULT_WEIGHTS) {
  const g = view.game, me = view.thisPlayer;
  const temp = Math.max(0, (8 - g.temperature) / 2), oxy = Math.max(0, 14 - g.oxygenLevel), oceans = Math.max(0, 9 - g.oceans);
  const venus = Math.max(0, (30 - g.venusScaleLevel) / 2);
  const steps = temp + oxy + oceans, gen = g.generation;
  const pace = gen > 1 ? (42 - steps) / (gen - 1) : 0;
  const gensLeft = clamp(Math.ceil(steps / Math.max(pace * W.paceGrowth, 42 / W.expectedGens)), 1, 14);
  const cap = (p, price) => Math.min(temp, Math.floor(p.heat / 8)) + Math.min(oxy, Math.floor(p.plants / 8)) + Math.floor(p.megacredits / price);
  const passed = new Set(g.passedPlayers ?? []);
  let others = 0;
  for (const p of view.players) {
    if (p.color === me.color || passed.has(p.color)) continue;
    // A player who has not terraformed so far is not expected to start now, however rich.
    others += Math.min(cap(p, 20) * W.othersCapacity, 2 * (p.terraformRating - 20) / Math.max(1, gen - 1));
  }
  const lastGen = steps <= cap(me, 17) + others;
  const prodRuns = lastGen ? 0 : Math.max(1, gensLeft - 1);
  const vp = lastGen ? W.vpLast : clamp(W.vpLate - (W.vpLate - W.vpEarly) * (gensLeft - 2) / (W.vpEarlyGens - 2), W.vpEarly, W.vpLate);
  return {temp, oxy, oceans, venus, steps, gen, gensLeft, lastGen, prodRuns, vp, tr: vp + prodRuns + W.tempo};
}

export class SimplePolicy extends Policy {
  constructor(o = {}) {
    super({...o, name: o.name ?? 'simple'});
    this.W = {...DEFAULT_WEIGHTS, ...this.weights, bonus: {...DEFAULT_WEIGHTS.bonus, ...(this.weights.bonus ?? {})}};
  }

  /** The clock for `view`, computed once per view. */
  sit(view) {
    if (this._sitFor !== view) { this._sit = situation(view, this.W); this._sitFor = view; }
    return this._sit;
  }

  // ------------------------------------------------------------ cards

  /** Victory points the card is expected to score for this player. */
  cardVp(def, view) {
    const v = def.victoryPoints, s = this.sit(view);
    if (v === undefined) return 0;
    if (typeof v === 'number') return v;
    if (v === 'special') return 1.5;
    if (v.resourcesHere) return Math.min(4, (s.prodRuns + 1) / (v.per ?? 1) * (v.each ?? 1));
    if (v.tag) return ((view.thisPlayer.tags?.[v.tag] ?? 0) + 1) / (v.per ?? 1);
    if (v.cities) return view.game.spaces.filter(isCity).length / (v.per ?? 1);
    return 1;
  }

  /** How likely and how soon the card's requirements are met: 1 now, less the further away, 0 when never. */
  requirementFactor(def, view) {
    const g = view.game, me = view.thisPlayer;
    let f = 1;
    for (const r of def.requirements ?? []) {
      const n = r.count ?? 1;
      let have, stepsPerGen = 1;
      if (r.tag !== undefined) { have = (me.tags?.[r.tag] ?? 0) + (me.tags?.wild ?? 0); stepsPerGen = 0.7; }
      else if (r.oxygen !== undefined) have = g.oxygenLevel;
      else if (r.temperature !== undefined) { have = g.temperature; stepsPerGen = 3; }
      else if (r.oceans !== undefined) have = g.oceans;
      else if (r.venus !== undefined) { have = g.venusScaleLevel; stepsPerGen = 2; }
      else if (r.greeneries !== undefined) { have = g.spaces.filter((s) => s.tileType === TILE.GREENERY && (r.all || s.color === me.color)).length; stepsPerGen = 0.5; }
      else if (r.cities !== undefined) { have = g.spaces.filter((s) => isCity(s) && (r.all || s.color === me.color)).length; stepsPerGen = 0.4; }
      else if (r.colonies !== undefined) { have = me.coloniesCount ?? 0; stepsPerGen = 0.3; }
      else if (r.tr !== undefined) have = me.terraformRating;
      else continue; // production, floaters and the like: assume it works out
      if (r.max) { if (have > n) return 0; continue; }
      if (have >= n) continue;
      const gens = (n - have) / stepsPerGen;
      f *= gens <= 1 ? 0.9 : gens <= 2 ? 0.7 : gens <= 4 ? 0.4 : 0.15;
    }
    return f;
  }

  /** Megacredit worth of having the card in play from now on (its cost is not subtracted). */
  cardWorth(name, view) {
    const def = this.db.get(name), s = this.sit(view), W = this.W;
    if (!def) return 0;
    const cost = def.cost ?? 0, vp = this.cardVp(def, view);
    const economy = Math.max(0, cost + W.cardBase - 5 * vp);
    const event = def.type === 'event';
    const factor = event ? (s.lastGen ? W.eventLast : W.eventFactor) : (s.lastGen ? 0 : clamp(s.prodRuns / W.payback, W.minFactor, W.maxFactor));
    const tags = event || s.lastGen ? 0 : W.tagBonus * (def.tags?.length ?? 0);
    return economy * factor + vp * s.vp + tags;
  }

  /** Worth of holding the card in hand: what playing it nets, discounted by how soon it can be played. */
  cardNet(name, view) {
    const def = this.db.get(name);
    if (!def) return 0;
    return (this.cardWorth(name, view) - (def.cost ?? 0)) * this.requirementFactor(def, view);
  }

  // ------------------------------------------------------------ the action menu

  /** What a payment really costs: steel and titanium are worth less than their face value in megacredits. */
  paid(move, view) {
    const p = move.payment, me = view.thisPlayer, W = this.W;
    if (!p) return move.cost ?? 0;
    return p.megacredits + p.heat + p.steel * me.steelValue * W.steelDiscount + p.titanium * me.titaniumValue * W.titaniumDiscount +
      0.5 * (p.plants * 3 + p.microbes * 2 + p.floaters * 3 + p.seeds * 5 + p.graphene * 4 + p.auroraiData * 3 + p.spireScience * 2 + p.lunaArchivesScience + p.kuiperAsteroids);
  }

  /** Net worth of a standard project by name, before its price. */
  standardProjectWorth(name, view) {
    const s = this.sit(view), W = this.W;
    switch (name) {
      case 'Asteroid:SP': return s.temp > 0 ? s.tr : -Infinity;
      case 'Aquifer': return s.oceans > 0 ? s.tr + 2 : -Infinity;
      case 'Greenery': return (s.oxy > 0 ? s.tr : 0) + s.vp + 1;
      case 'Air Scrapping': case 'Air Scrapping (Var)': return s.venus > 0 ? s.tr - W.tempo : -Infinity;
      case 'City': return s.prodRuns + W.cityVp * s.vp;
      case 'Build Colony': return s.lastGen ? 0 : W.colonyNow + s.prodRuns * W.colonyPerGen;
      case 'Power Plant:SP': return s.prodRuns * 1.2;
      case 'Buffer Gas': return s.tr;
      default: return 0;
    }
  }

  /** Net megacredit worth of a move from the action menu; passing is 0. */
  moveValue(move, view) {
    const s = this.sit(view), W = this.W, me = view.thisPlayer, g = view.game;
    switch (move.kind) {
      case 'milestone': return 5 * s.vp - move.cost;
      case 'award': {
        if (!s.lastGen && s.gensLeft > W.awardGens) return -1;
        const a = g.awards.find((x) => x.name === move.name);
        const mine = a?.scores.find((x) => x.color === me.color)?.score ?? 0;
        const best = Math.max(0, ...(a?.scores ?? []).filter((x) => x.color !== me.color).map((x) => x.score));
        if (mine <= best || mine === 0) return -1;
        return 5 * s.vp * W.awardWinChance - move.cost;
      }
      case 'greenery': return (s.oxy > 0 ? s.tr : 0) + s.vp + 2;
      case 'heat': return move.warnings?.includes('maxtemp') ? -Infinity : s.tr + 1;
      case 'play': return this.cardWorth(move.name, view) - this.paid(move, view) - W.playMargin;
      case 'standardProject': case 'buildColony': return this.standardProjectWorth(move.name, view) - this.paid(move, view);
      case 'action': {
        const def = this.db.get(move.name), v = def?.victoryPoints;
        if (s.lastGen) return v?.resourcesHere ? s.vp / (v.per ?? 1) : 0.2;
        return W.actionValue + (v?.resourcesHere ? s.vp / (v.per ?? 1) : 0);
      }
      case 'trade': {
        if (s.lastGen) return -1;
        const own = (move.colony.colonies ?? []).filter((c) => c === me.color).length;
        const worth = W.tradePerStep * move.colony.trackPosition + W.tradeOwnColony * own;
        const fee = /energy/i.test(move.fee) ? 3 * W.energyValue : /titanium/i.test(move.fee) ? 3 * me.titaniumValue * W.titaniumDiscount : move.cost || 9;
        return worth - fee;
      }
      case 'sell': return -1; // decided in chooseMove, where the rest of the turn is known
      case 'pass': return 0;
      case 'endTurn': return -0.5;
      default: // an option this policy does not know: better than passing, worse than anything it does
        this.count(`unknown menu option: ${move.name}`);
        return 0.1;
    }
  }

  chooseMove(moves, view) {
    const s = this.sit(view);
    let best, bestValue = -Infinity;
    for (const m of moves) {
      const v = this.moveValue(m, view);
      if (v > bestValue) { best = m; bestValue = v; }
    }
    if (bestValue <= 0) {
      // Nothing left worth doing. In the last generation the hand is worth 1 each, which may buy one more project.
      const sell = moves.find((m) => m.kind === 'sell');
      if (sell && s.lastGen) return withCards(sell, sell.cards);
      return moves.find((m) => m.kind === 'pass') ?? best;
    }
    if (best.kind === 'greenery') return withSpace(best, this.chooseSpace({spaces: best.spaces, title: 'greenery'}, view));
    return best;
  }

  // ------------------------------------------------------------ cards to pick

  chooseCards(wf, view) {
    const t = title(wf), cards = selectable(wf), s = this.sit(view), W = this.W, me = view.thisPlayer;
    const byNet = [...cards].sort((a, b) => this.cardNet(b.name, view) - this.cardNet(a.name, view));
    const names = (list) => list.map((c) => c.name);
    if (wf.max === 0) return [];
    if (/to keep and pass|cards? to keep/i.test(t)) return names(byNet.slice(0, Math.max(wf.min, 1)));
    if (/to buy/i.test(t)) {
      const cost = me.cardCost ?? 3;
      let budget = Math.floor(me.megacredits * W.buyShare / Math.max(1, cost));
      const backlog = view.cardsInHand.reduce((a, c) => a + (this.requirementFactor(this.db.get(c.name) ?? {}, view) > 0.5 ? (c.calculatedCost ?? 0) : 0), 0);
      if (backlog > W.backlogGens * (me.megacreditProduction + me.terraformRating)) budget = Math.min(budget, 1);
      const want = byNet.filter((c) => this.cardNet(c.name, view) - cost >= W.buyMargin && (!s.lastGen || (this.db.get(c.name)?.cost ?? 0) + cost <= me.megacredits));
      return names(want.slice(0, clamp(budget, wf.min, wf.max)));
    }
    if (/discard/i.test(t)) return names(byNet.slice(-Math.max(wf.min, 1)));
    const n = Math.max(wf.min, Math.min(1, wf.max, cards.length));
    if (wf.cards.some((c) => c.resources !== undefined) && /add|resource|animal|microbe|floater|asteroid|science|data/i.test(t)) {
      // Resources go where they score: the card with the fewest resources per victory point.
      const per = (c) => { const v = this.db.get(c.name)?.victoryPoints; return v?.resourcesHere ? (v.per ?? 1) / (v.each ?? 1) : 99; };
      const mine = new Set(me.tableau.map((c) => c.name));
      const removing = /remove|steal|lose/i.test(t);
      const order = [...cards].sort((a, b) => (removing ? (mine.has(a.name) - mine.has(b.name)) || (per(a) - per(b)) : (per(a) - per(b)) || ((b.resources ?? 0) - (a.resources ?? 0))));
      return names(order.slice(0, n));
    }
    return names(byNet.slice(0, n));
  }

  chooseInitial(parts, view) {
    const W = this.W, out = {};
    const corps = selectable(parts.corp);
    const corp = [...corps].sort((a, b) => (this.db.get(b.name)?.startingMegaCredits ?? 0) - (this.db.get(a.name)?.startingMegaCredits ?? 0))[0];
    out.corp = [corp.name];
    if (parts.preludes) out.preludes = selectable(parts.preludes).slice(0, parts.preludes.min).map((c) => c.name);
    if (parts.ceo) out.ceo = selectable(parts.ceo).slice(0, parts.ceo.min).map((c) => c.name);
    const def = this.db.get(corp.name), cardCost = def?.cardCost ?? 3, money = def?.startingMegaCredits ?? 40;
    const afford = Math.max(0, Math.floor((money - W.openingKeep) / Math.max(1, cardCost)));
    out.projects = selectable(parts.projects).filter((c) => this.cardNet(c.name, view) - cardCost >= W.buyMargin)
      .sort((a, b) => this.cardNet(b.name, view) - this.cardNet(a.name, view)).slice(0, Math.min(afford, parts.projects.max)).map((c) => c.name);
    return out;
  }

  chooseProjectCard(wf, view) {
    const options = [];
    for (const c of selectable(wf)) {
      const payment = payFor(view, wf, c, this.db);
      if (payment) options.push({card: c.name, payment, value: c.standardProjectCanPayWith ? this.standardProjectWorth(c.name, view) : this.cardWorth(c.name, view)});
    }
    return options.sort((a, b) => b.value - a.value)[0];
  }

  // ------------------------------------------------------------ everything else

  chooseOption(wf, view) {
    const ok = wf.options.map((o, i) => i).filter((i) => answerable(wf.options[i]));
    const real = ok.filter((i) => !isDecline(wf.options[i]));
    return (real.length ? real : ok)[0] ?? 0;
  }

  /** What is being placed, from the prompt's title: ocean, greenery, city or other. */
  tileKind(wf) {
    const t = title(wf);
    return /ocean/i.test(t) ? 'ocean' : /greenery/i.test(t) ? 'greenery' : /city/i.test(t) ? 'city' : 'other';
  }

  /** Space id -> megacredit score for placing a `kind` tile there. */
  spaceScores(wf, view, kind) {
    const W = this.W, s = this.sit(view), me = view.thisPlayer.color, b = board(view);
    const scores = new Map();
    for (const id of wf.spaces) {
      const sp = b.byId.get(id);
      if (!sp) { scores.set(id, 0); continue; }
      const around = b.nbrs(sp);
      let v = (sp.bonus ?? []).reduce((a, x) => a + (W.bonus[x] ?? 0), 0);
      v += W.oceanRebate * around.filter((n) => n.tileType === TILE.OCEAN).length;
      if (kind === 'greenery') {
        v += s.vp * around.filter((n) => isCity(n) && n.color === me).length;
        v -= 0.7 * s.vp * around.filter((n) => isCity(n) && n.color !== me).length;
      } else if (kind === 'city') {
        v += s.vp * around.filter((n) => n.tileType === TILE.GREENERY).length;
        v += W.cityRoom * around.filter((n) => n.tileType === undefined && n.spaceType === 'land').length;
      }
      scores.set(id, v);
    }
    return scores;
  }

  chooseSpace(wf, view) {
    const scores = this.spaceScores(wf, view, this.tileKind(wf));
    let best = wf.spaces[0], bestValue = -Infinity;
    for (const id of wf.spaces) { const v = scores.get(id) ?? 0; if (v > bestValue) { best = id; bestValue = v; } }
    return best;
  }

  chooseAmount(wf, view) { return /heat production/i.test(title(wf)) ? wf.min : wf.max; }

  /** The strongest opponent, when a prompt asks for a player. */
  choosePlayer(wf, view) {
    const me = view.thisPlayer.color, vp = new Map(view.players.map((p) => [p.color, p.victoryPointsBreakdown?.total ?? p.terraformRating]));
    return [...wf.players].sort((a, b) => ((a === me) - (b === me)) || ((vp.get(b) ?? 0) - (vp.get(a) ?? 0)))[0];
  }

  chooseColony(wf, view) {
    const me = view.thisPlayer.color;
    return [...wf.coloniesModel].sort((a, b) => (a.colonies.length - b.colonies.length) || (b.trackPosition - a.trackPosition) ||
      (a.colonies.includes(me) - b.colonies.includes(me)))[0].name;
  }

  chooseResource(wf, view) {
    const order = ['titanium', 'plants', 'steel', 'megacredits', 'heat', 'energy'];
    const list = /discard|lose|spend|remove/i.test(title(wf)) ? [...order].reverse() : order;
    return list.find((r) => wf.include.includes(r)) ?? wf.include[0];
  }

  chooseAmountTarget(wf, view) {
    const per = (o) => { const v = this.db.get(title(o))?.victoryPoints; return v?.resourcesHere ? (v.per ?? 1) / (v.each ?? 1) : 99; };
    const i = wf.options.map((o, k) => k).sort((a, b) => per(wf.options[a]) - per(wf.options[b]))[0];
    return i ?? 0;
  }
}
