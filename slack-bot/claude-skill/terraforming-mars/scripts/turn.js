'use strict';
// The plays of the current generation (node only; pure functions of the view and the card data, no printing, no state).
//
//   turn(view, db, effects, opts)   -> {plays, worth, held, cash, cashFor, later, cut, last, ledger, ...}
//   turnText(view, db, effects)     -> the `turnplan` command: at most twelve lines
//   worthPlayingNow(view, db)       -> for the pass guard: certain plays that net clearly more than they cost
//
// In the last generation the question is victory points and endgame.js answers it exactly; `turn` hands over.
// Before that the question is worth in megacredits, at value.js's prices for this player and this moment:
//
//   of everything that can be played this generation, which set, in which order, is worth most, counting what
//   the cards kept back will be worth next generation and whether next generation's money can pay for them?
//
// The model, stated. Every play has a net now (value.js: worth - cost, in M€ held now). A card not played now
// is not lost: next generation it nets what value.js says with one production phase fewer, paid for with money
// that was kept meanwhile (so its cost counts 1/1.15 while money still compounds), times the chance it is still
// there to play (`keepProb` per generation; less for a requirement window about to close). Money kept is worth
// its face (that is what "M€ held now" means in value.js: it already assumes reinvestment at 15% a generation),
// and more only through what it lets next generation's hand do: the plan is a knapsack over two generations,
// this one's cash and next one's cash plus income, searched exhaustively. Things that exist only now have no
// "later": a card action, a trade, a milestone a rival can claim, the last steps of a track.
//
// Why a module of its own and not more of endgame.js: endgame.js simulates effects and counts VP, and three other
// modules call its exports; this one prices plays with value.js and only asks endgame.js for the last generation,
// the action menu, the award verdicts and the board's greenery spaces.

const V = require('./value.js');
const E = require('./endgame.js');
const G = require('./guards.js');

// Every tunable number of this module.
const WEIGHTS = {
  // M€ a play must net at the model's prices, and the least it must beat holding by, before the pass guard names
  // it (`worthPlayingNow`). Default 5: value.js is good to a few M€ on a declarative card, no better.
  guardMargin: 5,
  // Chance a card kept back for a generation still gets played as planned. Default: value.js's own
  // `delayProbPerGen` (0.9), read at call time.
  keepProb: undefined,
  // Chance a milestone we can claim now is still ours next generation: when a rival can claim it (or any, with
  // one slot left), when a rival is one step from it, and otherwise. Defaults from the audits: two milestones
  // were lost to a rival's very next turn.
  milestoneKeep: {rivalReady: 0.1, rivalNear: 0.5, clear: 0.85},
  // Chance an award lead that "holds" by endgame.js's verdict pays in the end, and the chance a slot is still
  // free next generation: when the rivals who lead an unfunded award of their own and can pay for it outnumber
  // the slots left, when they are as many, and when slots are to spare. In the lab's bot games seats that
  // waited lost about one VP a game in awards to seats that funded as soon as they led.
  awardHold: 0.85,
  awardKeep: {taken: 0.25, contested: 0.6, open: 0.9},
  // A card that cannot be played yet takes part in next generation's budget when value.js expects it playable
  // within this many generations.
  laterDelay: 1.2,
  // M€ by which a playable card must be worth more next generation than now before it is kept back for that
  // reason alone. Default 2: value.js is good to a few M€, and without a margin a card whose worth creeps up by
  // half a megacredit a generation was held five generations running in the lab's bot games.
  holdMargin: 2,
  // Extra M€ per terraforming step bought by a standard project or a conversion. 0 in the model; the lab's bots
  // carry a tempo bonus of their own and pass it here so that both sides of a comparison want the game to end
  // equally fast.
  tempo: 0,
  // Most cash-bound plays searched exhaustively (2^n sets), and most held cards in next generation's knapsack.
  // Beyond them the least urgent plays are held and the result says the search was cut.
  maxItems: 13,
  maxLater: 8,
  // A track counts as contested when the steps left on it are within this many of what the rivals' heat or
  // plants already pay for.
  raceSteps: 1,
};

const RES = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
const TRACKS = {oxygen: 1, temperature: 2, oceans: 1, venus: 2};
// src/server/colonies/*.ts: what a trade pays by track position, and what each colony there pays its owner.
const COLONY = {
  Luna: {res: 'megacredits', trade: [1, 2, 4, 7, 10, 13, 17], bonus: 2},
  Ceres: {res: 'steel', trade: [1, 2, 3, 4, 6, 8, 10], bonus: 2},
  Io: {res: 'heat', trade: [2, 3, 4, 6, 8, 10, 13], bonus: 2},
  Ganymede: {res: 'plants', trade: [0, 1, 2, 3, 4, 5, 6], bonus: 1},
  Triton: {res: 'titanium', trade: [0, 1, 1, 2, 3, 4, 5], bonus: 1},
  Callisto: {res: 'energy', trade: [0, 2, 3, 5, 7, 10, 13], bonus: 3},
  Pluto: {res: 'card', trade: [0, 1, 2, 2, 3, 3, 4], bonus: 0.5},
  Miranda: {card: 'Animal', trade: [0, 1, 1, 2, 2, 3, 3], bonusCard: 1},
  Titan: {card: 'Floater', trade: [0, 1, 1, 2, 3, 3, 4], bonusRes: 1},
  Enceladus: {card: 'Microbe', trade: [0, 1, 2, 3, 4, 4, 5], bonusRes: 1},
  Europa: {prod: ['megacredits', 'megacredits', 'energy', 'energy', 'plants', 'plants', 'plants'], bonusMc: 1},
};
const SP = {'Asteroid:SP': 'asteroid', 'Aquifer': 'aquifer', 'Greenery': 'greenery', 'City': 'city', 'Air Scrapping': 'air', 'Build Colony': 'colony', 'Power Plant:SP': 'power'};

const title = (o) => (o == null ? '' : typeof o.title === 'string' ? o.title :
  (o.title && o.title.message ? o.title.message.replace(/\$\{(\d+)\}/g, (_, i) => (o.title.data[i] ? o.title.data[i].value : '')) : ''));
const round1 = (x) => Math.round(x * 10) / 10;
const signed = (x) => `${x >= 0 ? '+' : ''}${Math.round(x)}`;
/** Final-generation M€ that 1 M€ held with `j` production phases left is worth (value.js's time value). */
const timeValue = (M) => (j) => Math.pow(1 + M.WEIGHTS.reinvestRate, Math.max(0, j - M.WEIGHTS.flatGens));

/** The context after a play: tags, stock and hand as later valuations in the same turn must see them. */
function after(ctx, item, pay) {
  const stock = {...ctx.stock}, tags = {...ctx.tags};
  stock.megacredits -= pay.megacredits; stock.steel -= pay.steel; stock.titanium -= pay.titanium;
  for (const k of RES) if (item.gain[k]) stock[k] += item.gain[k];
  for (const t of item.tags) tags[t] = (tags[t] || 0) + 1;
  const production = item.prod.megacredits ? {...ctx.production, megacredits: ctx.production.megacredits + item.prod.megacredits} : ctx.production;
  return {...ctx, stock, tags, production, tr: ctx.tr + item.trSteps,
    hand: item.card ? ctx.hand.filter((n) => n !== item.card) : ctx.hand, tableau: item.card && item.stays ? [...ctx.tableau, item.card] : ctx.tableau};
}

/** Pays `cost` M€ from the context's stock, metals first where allowed and never overpaying unless cash is short; undefined when it cannot be paid. */
function payFor(ctx, cost, steelOk, titaniumOk) {
  const s = ctx.stock, sv = ctx.steelValue, tv = ctx.titaniumValue;
  let rest = cost, steel = 0, titanium = 0;
  if (steelOk) { steel = Math.min(s.steel, Math.floor(rest / sv)); rest -= steel * sv; }
  if (titaniumOk) { titanium = Math.min(s.titanium, Math.floor(rest / tv)); rest -= titanium * tv; }
  if (rest > s.megacredits) {
    if (titaniumOk && titanium < s.titanium) { const n = Math.min(s.titanium - titanium, Math.ceil((rest - s.megacredits) / tv)); titanium += n; rest -= n * tv; }
    if (rest > s.megacredits && steelOk && steel < s.steel) { const n = Math.min(s.steel - steel, Math.ceil((rest - s.megacredits) / sv)); steel += n; rest -= n * sv; }
  }
  rest = Math.max(0, rest);
  return rest > s.megacredits ? undefined : {megacredits: rest, steel, titanium};
}

/** Chance that the card's requirement ceilings on the global tracks are still open next generation. */
function windowOpen(card, ctx, M) {
  let p = 1;
  const g = Math.max(ctx.gensLeft, 0.5);
  for (const r of (card && card.requirements) || []) {
    if (!r.max || TRACKS[r.type] === undefined) continue;
    const margin = (r.count + ctx.reqBonus * TRACKS[r.type] - ctx.globals[r.type]) / TRACKS[r.type];
    const pace = r.type === 'venus' ? M.WEIGHTS.venusStepsPerGen : (ctx.stepsLeft[r.type] || 0) / g;
    p = Math.min(p, Math.max(0, Math.min(1, (margin + 1 - pace) / (pace + 1))));
  }
  return p;
}

/** What the action menu offers beyond what endgame.js's reader returns: the conversions and the milestones. */
function menuExtras(view) {
  const wf = view.waitingFor, opts = (wf && wf.type === 'or' && wf.options) || [];
  const claim = opts.find((o) => o.type === 'or' && /claim a milestone/i.test(title(o)));
  return {heat: opts.some((o) => o.type === 'option' && /convert \d+ heat/i.test(title(o))),
    plants: opts.find((o) => o.type === 'space' && /convert \d+ plants/i.test(title(o))),
    milestones: claim ? new Set(claim.options.map(title)) : undefined};
}

/**
 * What one trade with colony `name` at track position `pos` is worth to the player of `ctx`, in M€ now, before
 * the fee: the track's yield plus the bonus each of his `own` colonies there pays him. Card resources count only
 * with a host for them in play.
 */
function tradeWorth(name, pos, own, ctx, U, effects, M = V) {
  const t = COLONY[name];
  if (!t) return 0;
  const hosts = (type) => ctx.tableau.some((n) => effects && effects[n] && effects[n].resourceType === type);
  const n = t.trade ? t.trade[Math.min(6, pos)] : 0;
  const unit = (res) => (res === 'megacredits' ? 1 : res === 'card' ? U.card : U[res]);
  if (t.res) return (n + own * t.bonus) * unit(t.res);
  if (t.card) return hosts(t.card) ? (n + own * (t.bonusRes || 0)) * (M.WEIGHTS.resourceVp[t.card] ?? 0.25) * U.vp + own * (t.bonusCard || 0) * U.card : own * (t.bonusCard || 0) * U.card;
  if (t.prod) return U[`${t.prod[Math.min(6, pos)]}Prod`] + own * t.bonusMc;
  return 0;
}

/** The best trade on offer: {colony, fee, value, cash, titanium, net}, or undefined. */
function bestTrade(view, ctx, U, menu, effects, M) {
  const p = view.thisPlayer, me = p.color;
  if (!menu.has || !menu.tradeable || (p.fleetSize || 0) <= (p.tradesThisGeneration || 0)) return undefined;
  let best;
  for (const c of view.game.colonies || []) {
    if (!COLONY[c.name] || !menu.tradeable.has(c.name)) continue;
    const value = tradeWorth(c.name, c.trackPosition, (c.colonies || []).filter((x) => x === me).length, ctx, U, effects, M);
    for (const f of menu.fees || []) {
      const fee = f.res === 'megacredits' ? f.n : f.n * U[f.res];
      if (f.res === 'energy' && p.energy < f.n) continue;
      if (f.res === 'titanium' && p.titanium < f.n) continue;
      const x = {colony: c.name, fee: f.res, feeN: f.n, value, cash: f.res === 'megacredits' ? f.n : 0, titanium: f.res === 'titanium' ? f.n : 0, net: value - fee};
      if (!best || x.net > best.net) best = x;
    }
  }
  return best;
}

/**
 * One line when colonies are in the game and the player's energy production is short of a trade fee a fleet:
 * what the missing steps are worth at the model's prices, and what the humans did with and without the fee.
 * The seat ended its ten league games with 0.5 energy production against 4.3 for the humans and paid 3 of its 15
 * trades in energy against 244 of their 311 (references/TRADES.md, 2026-12-28).
 */
function tradeFeeLine(view, ctx, U, M = V) {
  const p = view.thisPlayer, cols = (view.game.colonies || []).filter((c) => c.isActive !== false);
  if (!cols.length || ctx.colonies === false || !(U && U.energyProd)) return undefined;
  const fleets = Math.max(1, p.fleetSize || 1), need = 3 * fleets - (p.energyProduction || 0);
  if (need <= 0 || ctx.gensLeft < 1.5) return undefined;
  const own = cols.reduce((s, c) => s + (c.colonies || []).filter((x) => x === p.color).length, 0);
  return `TRADE FEE: energy production ${p.energyProduction || 0} of the ${3 * fleets} that pay a trade a generation; ${need} more step(s) are worth ` +
    `${Math.round(need * U.energyProd)} M€ now (${round1(U.energyProd)} a step; power plant SP 11 M€). Humans with the fee in energy traded 22 of 25 generations, without it 2 of 17` +
    `${own < 1 ? `; a colony now ${Math.round(U.colony)} M€ + its build bonus` : ''}`;
}

/** Everything that could be done this generation, as items the search can price. */
function candidates(view, db, effects, ctx, W, M = V) {
  const g = ctx.gensLeft, g1 = Math.max(0, g - 1), game = view.game, p = view.thisPlayer, me = p.color;
  const menu = E.menu(view), extra = menuExtras(view), m = timeValue(M);
  const U = M.unitValues(ctx, g), U1 = M.unitValues(ctx, g1), ratio = m(g1) / m(g);
  const keep = W.keepProb ?? M.WEIGHTS.delayProbPerGen;
  const def = (n) => (effects && effects[n]) || (db && db.get && db.get(n)) || undefined;
  const num = (x) => (typeof x === 'number' ? x : 0);
  const items = [], laterOnly = [], notes = [];
  const add = (o) => { items.push({gain: {}, prod: {}, tags: [], trSteps: 0, cash: 0, certain: menu.has, ...o}); };
  const rivals = (view.players || []).filter((o) => o.color !== me);
  const left = ctx.stepsLeft;
  const contested = (track, ready) => (left[track] || 0) > 0 && (left[track] || 0) - ready <= W.raceSteps;
  const rivalTemp = rivals.reduce((t, o) => t + Math.floor((o.heat || 0) / 8), 0), rivalO2 = rivals.reduce((t, o) => t + Math.floor((o.plants || 0) / 8), 0);

  // Milestones the server lets us claim.
  const ma = ctx.ma || {milestones: [], milestonesLeft: 0};
  for (const x of ma.milestones || []) {
    if (!x.claimable || (extra.milestones && !extra.milestones.has(x.name))) continue;
    const row = (game.milestones || []).find((y) => y.name === x.name) || {scores: []};
    const ready = (row.scores || []).filter((s) => s.color !== me && s.claimable).map((s) => s.color);
    const anyReady = (game.milestones || []).some((y) => !y.color && !y.playerName && (y.scores || []).some((s) => s.color !== me && s.claimable));
    const near = rivals.some((o) => { try { return (M.contextFor(view, o.color).ma.milestones.find((y) => y.name === x.name) || {}).need <= 1; } catch { return false; } });
    const k = ready.length || (ma.milestonesLeft === 1 && anyReady) ? W.milestoneKeep.rivalReady : near ? W.milestoneKeep.rivalNear : W.milestoneKeep.clear;
    const net = M.WEIGHTS.milestoneVp * U.vp - M.WEIGHTS.milestoneCost;
    add({id: `ms:${x.name}`, kind: 'milestone', what: `claim ${x.name}`, cash: M.WEIGHTS.milestoneCost, now: () => ({value: net + M.WEIGHTS.milestoneCost, net}),
      later: () => (M.WEIGHTS.milestoneVp * U1.vp - M.WEIGHTS.milestoneCost) * ratio * k,
      first: k < W.milestoneKeep.clear ? (ready.length ? `${ready.join(', ')} can claim it on the next turn` : ma.milestonesLeft === 1 && anyReady ? 'a rival can take the last slot on the next turn' : 'a rival is one step from it') : undefined});
  }

  // Conversions: no cash, and nothing else wants the plants or the heat.
  const need = menu.plantsNeeded ?? 8, slots = E.slots(view);
  const spot = slots.greenery[0], adj = spot ? spot.adj : 0;
  if (menu.has ? !!extra.plants : p.plants >= need) {
    const value = U.greenery + adj * U.vp + ((left.oxygen || 0) > 0 ? W.tempo : 0);
    add({id: 'conv:plants', kind: 'convert', what: `convert ${need} plants -> greenery${spot ? ` at ${spot.id}` : ''}`, free: true, trSteps: (left.oxygen || 0) > 0 ? 1 : 0,
      now: () => ({value, net: value}), later: () => 0, first: contested('oxygen', rivalO2) ? `${left.oxygen} oxygen step(s) left and rivals hold plants for ${rivalO2}` : undefined});
  }
  if ((menu.has ? extra.heat : p.heat >= 8) && (left.temperature || 0) > 0) {
    const value = U.tr + W.tempo;
    add({id: 'conv:heat', kind: 'convert', what: 'convert 8 heat -> temperature', free: true, trSteps: 1, now: () => ({value, net: value}), later: () => 0,
      first: contested('temperature', rivalTemp) ? `${left.temperature} temperature step(s) left and rivals hold heat for ${rivalTemp}` : undefined});
  }

  // Blue-card actions: one use a generation, gone if not used.
  const used = new Set(p.actionsThisGeneration || []);
  for (const c of p.tableau || []) {
    const d = def(c.name);
    if (!d || !d.hasAction || (menu.has ? !menu.actions.has(c.name) : used.has(c.name))) continue;
    let v;
    try { v = M.valueAction(c.name, ctx); } catch { continue; }
    if (!v.usable || v.net < M.WEIGHTS.actionWorthMargin || /not rated|unknown card|no action/.test(v.note || '')) continue;
    const branches = d.action ? (d.action.or || [d.action]) : [];
    const b = branches.find((x) => x.title && (v.note || '').includes(x.title)) || branches[0] || {};
    const cash = num((b.spend || {}).megacredits);
    add({id: `act:${c.name}`, kind: 'action', card: undefined, what: `action ${c.name}${b.title ? `: ${b.title}` : ''}`, cash, free: cash === 0, confidence: v.confidence,
      steelOk: !!(b.spend || {}).canUseSteel, titaniumOk: !!(b.spend || {}).canUseTitanium, now: () => ({value: v.value, net: v.net}), later: () => 0});
  }

  // A trade: one per fleet, gone if not made. Only the best colony is offered.
  const tr = bestTrade(view, ctx, U, menu, effects, M);
  if (tr && tr.net > 0) {
    add({id: `trade:${tr.colony}:${tr.fee}`, kind: 'trade', what: `trade with ${tr.colony} (${tr.fee === 'megacredits' ? `${tr.cash} M€` : `${tr.feeN} ${tr.fee}`})`, cash: tr.cash, free: tr.cash === 0 && !tr.titanium,
      fixed: {megacredits: tr.cash, steel: 0, titanium: tr.titanium}, now: () => ({value: tr.value, net: tr.net}), later: () => 0});
  }

  // Awards endgame.js would fund.
  let awards = [];
  try { awards = E.awardVp(view); } catch { /* no verdicts: no award items */ }
  const price = awards.length ? awards[0].price : 0, slotsLeft = awards.length ? awards[0].slotsLeft : 0;
  const wanting = new Set((game.awards || []).filter((x) => !x.color && !x.playerName && (x.scores || []).length).map((x) => {
    const top = [...x.scores].sort((a, b) => b.score - a.score);
    return top[0].color !== me && top[0].score > 0 && (top.length < 2 || top[0].score > top[1].score) ? top[0].color : undefined;
  }).filter((c) => c && (rivals.find((o) => o.color === c) || {megacredits: 0}).megacredits >= price)).size;
  const slotKeep = slotsLeft - wanting >= 1 ? W.awardKeep.open : slotsLeft - wanting === 0 ? W.awardKeep.contested : W.awardKeep.taken;
  for (const a of awards.filter((x) => x.verdict === 'fund')) {
    const worth = (u) => (a.mine - a.rivalVp) * u.vp * W.awardHold - a.price;
    add({id: `aw:${a.name}`, kind: 'award', what: `fund ${a.name}`, cash: a.price, now: () => ({value: worth(U) + a.price, net: worth(U)}),
      later: () => worth(U1) * ratio * slotKeep,
      first: slotKeep < W.awardKeep.open ? `${slotsLeft} award slot(s) left and ${wanting} rival(s) lead an award they can fund` : undefined});
  }

  // Standard projects, at the model's unit prices; they are there next generation too.
  const spCards = (menu.sp && menu.sp.cards) || [];
  const spWorth = (name, u, c) => {
    switch (name) {
      case 'asteroid': return (c.stepsLeft.temperature || 0) > 0 ? u.tr + W.tempo : -Infinity;
      case 'aquifer': return (c.stepsLeft.oceans || 0) > 0 ? u.ocean + W.tempo : -Infinity;
      case 'greenery': return slots.greenery.length || !slots.known ? u.greenery + adj * u.vp + ((c.stepsLeft.oxygen || 0) > 0 ? W.tempo : 0) : -Infinity;
      case 'air': return (c.stepsLeft.venus || 0) > 0 ? u.tr : -Infinity;
      case 'city': return u.city + u.megacreditsProd;
      case 'colony': return u.colony;
      case 'power': return u.energyProd;
      default: return -Infinity;
    }
  };
  // The city is priced on its best space (guards.js cityPlan: place.js's space, value.js's VP), not as a city
  // anywhere: nothing priced the space beside four of the seat's greeneries until a rival built there (2026-12-27).
  let city;
  try { city = spCards.some((c) => SP[c.name] === 'city' && !c.isDisabled) ? G.cityPlan(view, {any: true}) : undefined; } catch { city = undefined; }
  for (const c of spCards) {
    const name = SP[c.name];
    if (!name || c.isDisabled) continue;
    const price = c.calculatedCost ?? 0, value = name === 'city' && city ? city.worthAt(U) : spWorth(name, U, ctx);
    if (!(value - price > 0)) continue;
    const pays = c.standardProjectCanPayWith || {};
    const track = {asteroid: 'temperature', aquifer: 'oceans', greenery: 'oxygen'}[name];
    const atCity = name === 'city' && city;
    add({id: `sp:${name}`, kind: 'sp', what: `standard project ${name}${atCity ? ` at ${city.id}` : ''}`, cash: price, steelOk: !!pays.steel, titaniumOk: !!pays.titanium,
      trSteps: track && (left[track] || 0) > 0 ? 1 : 0, now: () => ({value, net: value - price}),
      later: () => Math.max(0, ((atCity ? city.worthAt(U1) : spWorth(name, U1, ctx)) - price) * ratio * keep * (track ? Math.min(1, (left[track] || 0) / 3) : 1)),
      first: atCity ? city.first : track && contested(track, track === 'temperature' ? rivalTemp : track === 'oxygen' ? rivalO2 : 0) ? `${left[track]} ${track} step(s) left` : undefined,
      cityLine: atCity && value - price > 0 && city.first ? city.line : undefined});
  }

  // Cards in hand.
  const playable = new Map(((menu.play && menu.play.cards) || []).map((c) => [c.name, c]));
  for (const c of view.cardsInHand || []) {
    const name = c.name, d = def(name), srv = playable.get(name);
    if (!d) { notes.push(`${name}: no card data`); continue; }
    const tags = d.tags || [], stays = d.type !== 'event';
    const cost = (srv && srv.calculatedCost) ?? c.calculatedCost ?? d.cost ?? 0;
    const gaps = (cx) => { try { return M.playGaps(name, cx).filter((x) => !/^costs \d+/.test(x)); } catch { return ['unknown']; } };
    // The server lists only what can be paid for right now. A card it leaves out whose requirements hold by
    // value.js's reading is playable once the cash is there (a free action or a sale may bring it this turn).
    const listed = !!srv && !srv.isDisabled, reqOk = gaps(ctx).length === 0;
    const short = !payFor(ctx, cost, tags.includes('building'), tags.includes('space'));
    const now = menu.has ? listed || (reqOk && short) : reqOk;
    const base = {id: `card:${name}`, kind: 'card', card: name, what: `play ${name}`, cash: cost, steelOk: tags.includes('building'), titaniumOk: tags.includes('space'),
      tags: stays ? tags.filter((t) => t !== 'event') : ['event'], stays, certain: menu.has && listed,
      gain: Object.fromEntries(RES.map((k) => [k, Math.max(0, num(((d.onPlay || {}).stock || {})[k]))]).filter(([, n]) => n > 0)),
      prod: {megacredits: num(((d.onPlay || {}).production || {}).megacredits)}};
    const value = (cx, gens) => M.valueCard(name, cx, gens === undefined ? {buy: false} : {buy: false, gensLeft: gens});
    if (now) {
      const pOpen = windowOpen(d, ctx, M);
      // A card whose TR comes from a track that is about to close races the rivals for those steps.
      const raises = {...((d.onPlay || {}).global || {}), ...((d.onPlay || {}).oceans ? {oceans: d.onPlay.oceans} : {})};
      const race = ['temperature', 'oxygen', 'oceans'].find((t) => raises[t] && contested(t, t === 'temperature' ? rivalTemp : t === 'oxygen' ? rivalO2 : 0));
      add({...base, now: (cx) => { const v = value(cx); return {value: v.value, net: v.net, confidence: v.confidence, reasons: v.reasons, parts: v.parts}; },
        later: (cx) => value(cx, g1).net * ratio * keep * pOpen * (race ? 0.5 : 1) - W.holdMargin,
        first: pOpen < 0.5 ? 'its requirement window is about to close' : race ? `${left[race]} ${race} step(s) left: the TR goes to whoever raises first` : undefined});
      continue;
    }
    // Not playable yet. A missing tag may arrive with a card played earlier in this very turn; otherwise the card
    // belongs to next generation's budget if value.js expects it playable by then.
    const missing = gaps(ctx);
    const tagOnly = missing.length > 0 && missing.every((x) => /^needs \d+ (more of )?[a-z]/.test(x) && !/production|oxygen|temperature|oceans|venus \d|TR|city|cities|colon|greener|floater/.test(x));
    const v = value(ctx);
    const delay = Number((/^playable in ~(\d+) gen/.exec(v.note || '') || [])[1] || (v.value > 0 ? 0 : 99));
    if (tagOnly) {
      add({...base, gated: gaps, certain: false, now: (cx) => { const w = value(cx); return {value: w.value, net: w.net, confidence: w.confidence, reasons: w.reasons, parts: w.parts}; },
        later: (cx) => Math.max(0, value(cx).net) * keep});
      continue;
    }
    // A card that spends steel, titanium, plants or heat it is short of waits on that, not on cash; when one
    // production phase does not refill it, next generation's money does not make it playable either. TURNPLAN said
    // Shipment to Earth "next generation's cash covers it" with 2 of its 3 steel and steel production 0 (2026-12-27).
    const stock = G.stockGaps(name, effects, p);
    const dry = stock.some((x) => !x.refills);
    laterOnly.push({...base, delay: dry ? 99 : delay, net: (cx) => (!dry && delay <= W.laterDelay ? value(cx).net : 0),
      stockWhy: dry ? `waiting on ${stock.filter((x) => !x.refills).map(G.gapText).join(', ')}: next generation's production does not refill it` : undefined,
      why: missing.length ? missing.join(', ') : stock.length ? stock.map(G.gapText).join(', ') : menu.has ? 'the server does not offer it' : v.note || 'not playable now'});
  }
  return {items, laterOnly, notes, U, U1, menu, g, g1};
}

/**
 * Next generation's best use of what is left: the held cards that fit the cash and metals of then, by net.
 *
 * `held` are items with `n1` (net next generation, in M€ now) and `cash`; exhaustive over the `maxLater` best.
 */
function nextGeneration(held, budget, sv, tv, W) {
  const list = held.filter((h) => h.n1 > 0).sort((a, b) => b.n1 - a.n1).slice(0, W.maxLater), n = list.length;
  let best = {value: 0, picks: []};
  for (let mask = 1; mask < (1 << n); mask++) {
    let mc = budget.megacredits, st = budget.steel, ti = budget.titanium, value = 0, ok = true;
    for (let i = 0; i < n && ok; i++) {
      if (!(mask & (1 << i))) continue;
      const h = list[i];
      let rest = h.cash;
      if (h.steelOk) { const k = Math.min(st, Math.ceil(rest / sv)); st -= k; rest -= k * sv; }
      if (h.titaniumOk && rest > 0) { const k = Math.min(ti, Math.ceil(rest / tv)); ti -= k; rest -= k * tv; }
      if (rest > mc) ok = false; else { mc -= Math.max(0, rest); value += h.n1; }
    }
    if (ok && value > best.value) best = {value, picks: list.filter((_, i) => mask & (1 << i))};
  }
  return best;
}

/**
 * The plays of this generation.
 *
 * Returns `{plays, worth, later, held, cash, cashFor, cut, last, stage, gensLeft, ledger, notes}`:
 * - `plays`: in the order to make them, each `{id, what, kind, net, value, pay, first, why, certain, confidence}`.
 *   `first` is set (with the reason) on plays a rival can take away; they lead the list.
 * - `worth`: the sum of the plays' nets; `later`: what the held cards net next generation, in M€ now.
 * - `held`: playable things deliberately not played, each `{name, why, netNow, netLater}`.
 * - `cash`: `{megacredits, steel, titanium}` after the plays; `cashFor`: what next generation's plan spends it on.
 * - `cut`: true when the options were too many to search exhaustively (see `WEIGHTS.maxItems`).
 * - `last`: true in the last generation, where the plan is endgame.js's and `worth` is in VP (`endgame` holds it).
 * - `ledger`: one row per priced decision, for scoring the forecasts after the game.
 * - `greedy`, `gain`: the plays and the total (now plus next generation) of taking the highest net first, and how
 *   much more the plan is worth than that, in M€ at the model's prices.
 *
 * `opts`: `weights` (overrides of `WEIGHTS`), `ctx` (a value.js context to price in), `last` (force the hand-over
 * to endgame.js on or off), `endgame` (options for its `solve`), `model` (the pricing functions, value.js's by
 * default: `valueCard`, `valueAction`, `unitValues`, `playGaps`, `contextFromView`, `contextFor`, `WEIGHTS`).
 */
function turn(view, db, effects, opts = {}) {
  const W = {...WEIGHTS, ...(opts.weights || {})}, M = opts.model || V;
  if (effects === undefined) effects = E.loadEffects();
  const stage = E.stage(view), ctx0 = opts.ctx || M.contextFromView(view);
  if (opts.last ?? (stage.stage === 'last' || ctx0.gensLeft < 0.5)) {
    const r = E.solve(view, db, effects, {last: true, ...(opts.endgame || {})});
    return {last: true, stage, gensLeft: 0, endgame: r, worth: r.vp, later: 0, held: [], cut: !r.exact, notes: r.assumes, ledger: [],
      plays: r.plan.map((s) => ({id: s.id, what: s.what, kind: s.id.split(':')[0], net: s.vp + s.tr, value: s.vp + s.tr, pay: s.pay, certain: !!s.sure, why: (s.notes || []).join(', ')})),
      cash: {megacredits: r.left.megacredits, steel: r.left.steel, titanium: r.left.titanium}, cashFor: 'nothing: the game ends'};
  }
  const C = candidates(view, db, effects, ctx0, W, M), p = view.thisPlayer;
  const feeLine = tradeFeeLine(view, ctx0, C.U, M);
  const income = (p.megacreditProduction || 0) + (p.terraformRating || 0);

  // What costs nothing is done; the rest is searched.
  let ctx = ctx0, base = 0;
  const done = [];
  const take = (item, cx, pay) => { const v = item.now(cx); done.push({item, v, pay}); return after(cx, item, pay); };
  for (const it of C.items.filter((x) => x.free)) { const v = it.now(ctx); if (v.net > 0) { base += v.net; ctx = take(it, ctx, it.fixed || {megacredits: 0, steel: 0, titanium: 0}); } }
  const freeCount = done.length;

  // Order of evaluation: cards that bring stock or tags before the cards that count them or need them.
  const consumes = (it) => (it.gated ? 2 : it.kind === 'card' && C.items.some((o) => o !== it && o.tags.some((t) => {
    try { return Math.abs(it.now({...ctx, tags: {...ctx.tags, [t]: (ctx.tags[t] || 0) + 1}}).value - it.now(ctx).value) > 0.5; } catch { return false; }
  })) ? 1 : 0);
  let pool = C.items.filter((x) => !x.free).map((it) => ({it, c: consumes(it), n0: it.now(ctx).net, n1: it.later(ctx)}));
  let cut = false;
  if (pool.length > W.maxItems) {
    pool.sort((a, b) => (b.n0 - b.n1) - (a.n0 - a.n1));
    pool = pool.slice(0, W.maxItems);
    cut = true;
  }
  pool.sort((a, b) => a.c - b.c || Object.keys(b.it.gain).length - Object.keys(a.it.gain).length || b.n0 - a.n0);
  const order = pool.map((x) => x.it), n = order.length;
  const sv = ctx.steelValue, tv = ctx.titaniumValue;

  let best;
  const chosen = [];
  const leaf = (cx, total, record = true) => {
    const held = [];
    for (const it of order) if (!chosen.some((c) => c.item === it)) held.push({item: it, cash: it.cash, steelOk: it.steelOk, titaniumOk: it.titaniumOk, n1: it.later(cx)});
    for (const it of C.laterOnly) held.push({item: it, cash: it.cash, steelOk: it.steelOk, titaniumOk: it.titaniumOk, n1: it.net(cx) * (W.keepProb ?? M.WEIGHTS.delayProbPerGen)});
    const budget = {megacredits: cx.stock.megacredits + income + (cx.production.megacredits - ctx0.production.megacredits) + (cx.tr - ctx0.tr),
      steel: cx.stock.steel + (p.steelProduction || 0), titanium: cx.stock.titanium + (p.titaniumProduction || 0)};
    const next = nextGeneration(held, budget, sv, tv, W);
    const score = total + next.value;
    if (record && (!best || score > best.score + 1e-9)) best = {score, total, next, held, plays: chosen.slice(), ctx: cx, budget};
    return score;
  };
  const walk = (i, cx, total) => {
    if (i === n) { leaf(cx, total); return; }
    const it = order[i];
    const legal = !it.gated || it.gated(cx).length === 0;
    const pay = legal ? (it.fixed ? (cx.stock.megacredits >= it.fixed.megacredits && cx.stock.titanium >= it.fixed.titanium ? it.fixed : undefined) : payFor(cx, it.cash, it.steelOk, it.titaniumOk)) : undefined;
    if (pay) {
      const v = it.now(cx);
      chosen.push({item: it, v, pay});
      walk(i + 1, after(cx, it, pay), total + v.net);
      chosen.pop();
    }
    walk(i + 1, cx, total);
  };
  walk(0, ctx, base);

  // For comparison: what taking the highest net first, while anything positive can be paid for, would come to
  // on the same terms. `gain` is what the search adds to that, in M€ at the model's prices.
  const greedy = (() => {
    let cx = ctx, total = base;
    const left = order.slice(), took = [];
    for (;;) {
      let pick, pickV, pickPay;
      for (const it of left) {
        if (it.gated && it.gated(cx).length) continue;
        const pay = it.fixed ? (cx.stock.megacredits >= it.fixed.megacredits && cx.stock.titanium >= it.fixed.titanium ? it.fixed : undefined) : payFor(cx, it.cash, it.steelOk, it.titaniumOk);
        if (!pay) continue;
        const v = it.now(cx);
        if (v.net > 0 && (!pick || v.net > pickV.net)) { pick = it; pickV = v; pickPay = pay; }
      }
      if (!pick) break;
      left.splice(left.indexOf(pick), 1);
      took.push(pick);
      chosen.push({item: pick, v: pickV, pay: pickPay});
      cx = after(cx, pick, pickPay); total += pickV.net;
    }
    const score = leaf(cx, total, false);
    chosen.length = 0;
    return {score, ids: took.map((it) => it.id)};
  })();

  // The answer, in the order to play it.
  const all = [...done.slice(0, freeCount), ...best.plays];
  const completes = (x) => (x.v.reasons || []).find((r) => /^completes /.test(r));
  const rank = (x) => (x.item.first ? 0 : completes(x) ? 1 : x.item.kind === 'convert' ? 2 : x.item.kind === 'card' || x.item.kind === 'sp' || x.item.kind === 'milestone' || x.item.kind === 'award' ? 3 : 4);
  const sorted = all.map((x, i) => ({x, i})).sort((a, b) => rank(a.x) - rank(b.x) || a.i - b.i).map((y) => y.x);
  const plays = sorted.map((x) => {
    const done1 = completes(x);
    return {id: x.item.id, what: x.item.what, kind: x.item.kind, net: round1(x.v.net), value: round1(x.v.value), pay: x.pay, certain: !!x.item.certain,
      confidence: x.v.confidence || x.item.confidence, first: x.item.first,
      why: x.item.first || (done1 ? `${done1}: claim it with the very next action (8 M€)` : undefined)};
  });
  const picked = new Set(best.next.picks.map((h) => h.item));
  const held = [];
  for (const h of best.held) {
    const it = h.item;
    if (it.net) {
      if (picked.has(it)) held.push({name: it.card, id: it.id, why: `not playable yet (${it.why}); next generation's cash covers it`, netNow: undefined, netLater: round1(h.n1), planned: true});
      else if (it.stockWhy) held.push({name: it.card, id: it.id, why: it.stockWhy, netNow: undefined, netLater: 0, planned: false});
      continue;
    }
    let n0;
    try { n0 = (!it.gated || it.gated(best.ctx).length === 0) ? it.now(best.ctx).net : undefined; } catch { n0 = undefined; }
    if (it.kind === 'sp' && !picked.has(it)) continue; // a standard project is always there: not worth a line unless next generation's cash is meant for it
    const affordable = !!payFor(best.ctx, it.cash, it.steelOk, it.titaniumOk);
    const name = it.card || it.what;
    let why;
    if (n0 === undefined) why = 'its tag requirement is not met this turn';
    else if (n0 <= 0 && h.n1 > 0) why = `nets ${signed(n0)} now, ${signed(h.n1)} next generation`;
    else if (n0 <= 0) continue;
    else if (h.n1 > n0) why = `worth more next generation (${signed(h.n1)} against ${signed(n0)} now)`;
    else if (!affordable) why = `no cash left for it this generation (${it.cash} M€)${picked.has(it) ? '; planned for the next' : ''}`;
    else why = `the ${it.cash} M€ do more next generation${best.next.picks.length ? ` (${best.next.picks.map((x) => x.item.card || x.item.what).slice(0, 2).join(', ')})` : ''}`;
    held.push({name, id: it.id, why, netNow: round1(n0 ?? 0), netLater: round1(h.n1), planned: picked.has(it)});
  }
  held.sort((a, b) => (b.netLater || 0) - (a.netLater || 0));
  const cash = {megacredits: best.ctx.stock.megacredits, steel: best.ctx.stock.steel, titanium: best.ctx.stock.titanium};
  const spend = best.next.picks.map((h) => `${h.item.card || h.item.what} ${h.item.cash}`);
  const cashFor = spend.length ? `next generation (with income ${income}): ${spend.join(', ')}` : 'nothing in hand needs it: the model counts kept money at its reinvestment rate';
  const ledger = [...plays.map((x) => ({id: x.id, decision: 'now', netNow: x.net})),
    ...held.map((h) => ({id: h.id, decision: h.planned ? 'next' : 'held', netNow: h.netNow, netLater: h.netLater}))];
  // The city on a space a rival can take, positive at the model's prices and left out of the plan: its own line.
  const cityItem = C.items.find((i) => i.cityLine), cityLine = cityItem && !plays.some((x) => x.id === cityItem.id) ? cityItem.cityLine : undefined;
  return {last: false, stage, gensLeft: C.g, plays, cityLine, feeLine, worth: round1(plays.reduce((t, x) => t + x.net, 0)), later: round1(best.next.value), held, cash, cashFor,
    cut, notes: C.notes, ledger, generation: view.game.generation, greedy: {ids: greedy.ids, total: round1(greedy.score)}, gain: round1(best.score - greedy.score)};
}

/** The `turnplan` command: at most twelve lines. In the last generation it is endgame.js's plan. */
function turnText(view, db, effects, opts = {}) {
  const r = opts.solved || turn(view, db, effects, opts), g = view.game;
  if (r.last) return E.endgameText(view, db, effects === undefined ? E.loadEffects() : effects, {solved: r.endgame}).split('\n').slice(0, 12).join('\n');
  const L = [];
  const paid = (x) => [x.pay.megacredits ? `${x.pay.megacredits} M€` : '', x.pay.steel ? `${x.pay.steel} steel` : '', x.pay.titanium ? `${x.pay.titanium} titanium` : ''].filter(Boolean).join(' + ');
  L.push(`TURNPLAN gen ${g.generation} (${round1(r.gensLeft)} production phases to come, by the table's history): plays worth ${signed(r.worth)} M€ at the model's prices now` +
    `${r.later > 0 ? `, ${signed(Math.floor(r.later))} kept for next generation` : ''}${r.cut ? ' (too many options: the least urgent were held without search)' : ''}`);
  if (!r.plays.length) L.push('nothing playable nets more now than it will later: pass, or use what a rival could take');
  const room = 7;
  r.plays.slice(0, room).forEach((x, i) => {
    L.push(`${i + 1}. ${x.what}${paid(x) ? ` [${paid(x)}]` : ''}: ${signed(x.net)}${x.kind === 'card' ? ` (worth ${Math.round(x.value)})` : ''}` +
      `${x.first ? ` | FIRST: ${x.first}` : x.why ? ` | ${x.why}` : ''}${x.certain ? '' : ' | not confirmed by the server'}`);
  });
  if (r.plays.length > room) L.push(`${room + 1}+. then: ${r.plays.slice(room).map((x) => `${x.what} ${signed(x.net)}`).join('; ')}`);
  if (r.cityLine) L.push(`${r.cityLine}; not in the plan above`);
  if (r.held.length) L.push(`HELD: ${r.held.slice(0, 3).map((h) => `${h.name}: ${h.why}`).join(' | ')}${r.held.length > 3 ? ` | and ${r.held.length - 3} more` : ''}`);
  if (r.feeLine) L.push(r.feeLine);
  const rest = [r.cash.steel ? `${r.cash.steel} steel` : '', r.cash.titanium ? `${r.cash.titanium} titanium` : ''].filter(Boolean);
  L.push(`cash left: ${r.cash.megacredits} M€${rest.length ? ', ' + rest.join(', ') : ''}; ${r.cashFor}`);
  L.push('order: each line is one action, two per turn; lines marked FIRST can be taken by a rival between turns');
  return L.slice(0, 12).join('\n');
}

/**
 * For the pass guard: at most five lines naming plays that are certain to be legal now and that the plan above
 * would make, each netting at least `WEIGHTS.guardMargin` M€ at the model's prices; empty when there are none.
 *
 * Only cards the server lists as playable and card actions it lists as usable, with money in hand to pay for
 * them, valued by value.js with more than low confidence. A card the plan holds on purpose is not named. Empty
 * in the last generation, which is `stillBuyable`'s.
 */
function worthPlayingNow(view, db, effects, opts = {}) {
  const W = {...WEIGHTS, ...(opts.weights || {})};
  const r = turn(view, db, effects, opts);
  if (r.last) return [];
  return r.plays.filter((x) => (x.kind === 'card' || x.kind === 'action') && x.certain && x.confidence !== 'low' && x.net >= W.guardMargin)
    .sort((a, b) => b.net - a.net).slice(0, 5)
    .map((x) => `${x.what}: nets about ${signed(x.net)} M€ at the model's prices${x.kind === 'card' ? ` (worth ${Math.round(x.value)} for ${x.pay.megacredits + x.pay.steel * (view.thisPlayer.steelValue ?? 2) + x.pay.titanium * (view.thisPlayer.titaniumValue ?? 3)})` : ''}`);
}

/** Driver entry in the style of clock.js: `T.v` is the view, `T.db` the card data. */
function turnplan(T, opts = {}) {
  return turnText(T.v, T.db, undefined, opts);
}

module.exports = {WEIGHTS, COLONY, tradeWorth, bestTrade, tradeFeeLine, turn, turnText, turnplan, worthPlayingNow, candidates};
