'use strict';
// Guards and figures the driver adds around a command, from the audits of 2026-12-27 (Residual Optics Current,
// Erratic Fusion Link). Pure functions of the view and plain data, so a test can call them; tm.js does the reading
// and writing of files. A module of its own so that it merges cleanly with the other modules' changes that night.
//
//   fundUndone(view, verdicts, rec)    the pass guard's award line: FUND printed and the fee in hand
//   fundRecord(rec, generation, verdicts)  which awards were FUND this generation (tm.js keeps it per seat)
//   handModel(view, names, V)          the model line per card for a card prompt over cards in hand
//   stockNeeds(name, effects)          the steel, titanium, plants or heat a card spends or needs to be played
//   stockGaps(name, effects, player)   what of those is short now, and whether one production phase refills it
//   heldNeeds(view, effects, opts)     per unit, the most a held card needs (the reserve a payment protects)
//   protectPay(player, pay, needs)     a payment moved to M€ where it would eat that reserve, with what was kept
//   cityPlan(view, opts)               the standard-project city on its best space now, when it nets positive

const {menu} = require('./endgame.js');

// ---------- the pass guard: an award the driver says to fund ----------

/**
 * What a pass would leave undone among the awards, as lines for NOT PASSED; empty when nothing.
 *
 * `verdicts` are `endgame.js` `awardVp(view)` (the list the `awards` command prints, so the guard and the advice can
 * never disagree), `rec` what `fundRecord` kept this game. An award is named when the action menu offers to fund
 * it, the fee is covered by the M€ in hand, and either the verdict is FUND now, or it was FUND earlier this
 * generation and we still lead it alone (WAIT). The second case is the recorded one: in Residual Optics Current,
 * generation 4, `awards` printed "FUND Miner: lead of 8 over black holds" and TURNPLAN listed it twice; the seat then
 * paid a trade fee and a card with 4 of the titanium Miner counts, the lead fell to 2 (WAIT), and it passed with
 * exactly the 8 M€. Blue led Miner two generations later. A lead lost to a rival's play is the same line: the
 * advice changed under the seat during its own generation, and the refusal says so with both readings.
 */
function fundUndone(view, verdicts, rec) {
  const m = menu(view), mc = (view.thisPlayer && view.thisPlayer.megacredits) || 0;
  if (!m.has || !m.awards) return [];
  const gen = view.game && view.game.generation, earlier = (rec && rec.gen === gen && rec.fund) || {};
  const out = [];
  for (const a of verdicts || []) {
    if (!m.awards.has(a.name) || a.price > mc) continue;
    if (a.verdict === 'fund') out.push(`an award the driver says to fund: ${a.name} (FUND: ${a.why}; ${a.price} M€, you hold ${mc}; run awards)`);
    // The last generation's WAIT is "fund it as the last action only if we lead then" (endgame.js lastGenAward, the
    // only verdict that carries `last`): a pass is the last action, so it is refused while we lead alone.
    else if (a.verdict === 'wait' && a.last !== undefined && a.lead > 0) {
      out.push(`an award to fund as the last action while we lead: ${a.name} (WAIT: ${a.why}; we lead by ${a.lead} and this pass is the last action; ${a.price} M€, you hold ${mc})`);
    }
    else if (a.verdict === 'wait' && earlier[a.name]) {
      out.push(`an award the driver said to fund earlier this generation: ${a.name} (then FUND: ${earlier[a.name]}; now WAIT: ${a.why}; ${a.price} M€, you hold ${mc}; you still lead it)`);
    }
  }
  return out;
}

/** The record `fundUndone` reads: `{gen, fund: {award: why}}`, this generation's FUND verdicts added to what was kept. */
function fundRecord(rec, generation, verdicts) {
  const fund = rec && rec.gen === generation ? {...rec.fund} : {};
  for (const a of verdicts || []) if (a.verdict === 'fund' && fund[a.name] === undefined) fund[a.name] = a.why;
  return {gen: generation, fund};
}

// ---------- a card prompt over cards in hand: the model's values ----------

// A production a standard project buys, with its price when the menu does not say: Power Plant, +1 energy production.
const SP_PRODUCTION = {energy: {project: 'Power Plant', id: 'Power Plant:SP', price: 11}};

/** The price of a standard project in this view: the server's figure from the open menu, else the printed one. */
function spPrice(view, sp) {
  const wf = view.waitingFor, opts = (wf && wf.type === 'or' && wf.options) || [];
  const menuSp = opts.find((o) => o.type === 'projectCard' && /standard project/i.test(typeof o.title === 'string' ? o.title : (o.title && o.title.message) || ''));
  const c = menuSp && (menuSp.cards || []).find((x) => x.name === sp.id);
  return c && typeof c.calculatedCost === 'number' ? c.calculatedCost : sp.price;
}

/**
 * The model line for each of `names` (cards in hand), as `brief` prints under its hand, for a card prompt that is
 * neither a draft nor a purchase: a discard (the Pluto colony bonus), a keep, a sale. Returns `{head, lines}`,
 * `lines` a Map name -> text after the `»`. `V` is value.js.
 *
 * Where what stops a card is only a production it must give up that a standard project buys (energy: Power Plant),
 * the line says so with the price and what card and project net together, instead of leaving the card to read as
 * dead. In Residual Optics Current (generation 4) the Pluto prompt printed no values and the seat discarded Domed
 * Crater, "needs energy production we don't have", keeping two cards it never played.
 */
function handModel(view, names, V) {
  const rows = V.handLines(view).filter((r) => names.includes(r.name));
  const ctx = V.contextFor(view), U = V.unitValues(ctx, ctx.gensLeft);
  const lines = new Map(), nets = [];
  for (const r of rows) {
    let line = r.line.startsWith(r.name + ': ') ? r.line.slice(r.name.length + 2) : r.line;
    let net = r.value.net;
    const gaps = r.gaps.filter((g) => !/^costs \d+/.test(g)); // money is a when, not a whether
    const prod = gaps.map((g) => /^needs (\d+) (\w+) production(?: to give up)?, have (-?\d+)/.exec(g));
    if (gaps.length && prod.every((x) => x && SP_PRODUCTION[x[2]])) {
      const buys = prod.map((x) => {
        const sp = SP_PRODUCTION[x[2]], k = Number(x[1]) - Number(x[3]), price = spPrice(view, sp);
        return {res: x[2], k, price, sp};
      });
      const production = {...ctx.production};
      for (const b of buys) production[b.res] = (production[b.res] || 0) + b.k;
      const v = V.valueCard(r.name, {...ctx, production, playableNow: undefined}, {buy: false});
      const sp = buys.reduce((t, b) => t + b.k * (U[`${b.res}Prod`] - b.price), 0);
      const together = v.net + sp;
      line += ` | ${buys.map((b) => `${b.k} ${b.res} production: the ${b.sp.project} standard project (${b.price} M€${b.k > 1 ? ` each, ${b.k} times` : ''}) buys it`).join('; ')};` +
        ` card and project together net ${together >= 0 ? '+' : ''}${Math.round(together)}`;
      net = Math.max(net, together);
    }
    lines.set(r.name, line);
    nets.push({name: r.name, net});
  }
  nets.sort((a, b) => a.net - b.net);
  const sg = (n) => `${n >= 0 ? '+' : ''}${Math.round(n)}`;
  const head = nets.length ? `MODEL (M€ net of play cost, an estimate: a prior to argue with): lowest for us ${nets[0].name} ${sg(nets[0].net)}; highest ${nets[nets.length - 1].name} ${sg(nets[nets.length - 1].net)}` : undefined;
  return {head, lines, nets};
}

// ---------- resources a held card needs ----------

// Cards whose need for a standard resource is in hand-written code (bespokeCanPlay), read from the engine source;
// the rest come from card-effects.json `reserveUnits` (Card.reserveUnits in the engine).
const BESPOKE = {
  'Shipment to Earth': {plants: 3, steel: 3}, // promo/ShipmentToEarth.ts: plants >= 3 && steel >= 3
  'Moss': {plants: 1}, 'Nitrophilic Moss': {plants: 2}, 'Potatoes': {plants: 2}, // without Viral Enhancers or Manutech
  'Guerilla Ecologists': {plants: 4},
};
const UNITS = ['steel', 'titanium', 'plants', 'heat'];
const PROD = {steel: 'steelProduction', titanium: 'titaniumProduction', plants: 'plantProduction', heat: 'heatProduction'};

/** `{unit: n}`: the steel, titanium, plants and heat card `name` takes from stock when played (empty when none). */
function stockNeeds(name, effects) {
  const e = effects && effects[name], out = {};
  for (const [k, n] of Object.entries({...((e && e.reserveUnits) || {}), ...(BESPOKE[name] || {})})) if (UNITS.includes(k) && n > 0) out[k] = n;
  return out;
}

/** What card `name` is short of now: `[{unit, need, have, prod, refills}]`, `refills` when one production phase covers it. */
function stockGaps(name, effects, player) {
  return Object.entries(stockNeeds(name, effects)).filter(([k, n]) => (player[k] || 0) < n).map(([unit, need]) => {
    const have = player[unit] || 0, prod = player[PROD[unit]] || 0;
    return {unit, need, have, prod, refills: have + prod >= need};
  });
}
const gapText = (g) => `needs ${g.need} ${g.unit} (have ${g.have}, ${g.unit} production ${g.prod})`;

/**
 * Per unit, the largest need among the cards in hand: `{steel: {need, card}}`. `opts.except` leaves out the card
 * being paid for; `opts.worth(name)`, when given, keeps only cards it returns true for (a positive model net).
 */
function heldNeeds(view, effects, opts = {}) {
  const out = {};
  for (const c of view.cardsInHand || []) {
    if (c.name === opts.except || (opts.worth && !opts.worth(c.name))) continue;
    for (const [k, n] of Object.entries(stockNeeds(c.name, effects))) if (!out[k] || n > out[k].need) out[k] = {need: n, card: c.name};
  }
  return out;
}

/**
 * The payment `pay` with steel, titanium or heat moved back to M€ where spending it would leave less than a held
 * card needs and one production phase would not refill it, when the M€ in hand cover the difference.
 *
 * Returns `{pay, kept}`, `kept` one entry per unit kept (`{unit, n, card, need, have, prod}`); `short` lists units it
 * could not keep for lack of M€. In Residual Optics Current (generation 4) a cathedral was paid with 2 of the 4
 * steel and Shipment to Earth, in hand for 3 TR, needed 3 with steel production 0: it was never played.
 */
function protectPay(player, pay, needs) {
  const out = {...pay}, kept = [], short = [];
  const value = {steel: player.steelValue ?? 2, titanium: player.titaniumValue ?? 3, heat: 1};
  for (const unit of ['steel', 'titanium', 'heat']) {
    const n = out[unit] || 0, w = needs[unit];
    if (!n || !w) continue;
    const have = player[unit] || 0, prod = player[PROD[unit]] || 0, after = have - n;
    // Only a need met now is protected: once short with no production to refill it, holding the rest buys nothing.
    if (have < w.need || after >= w.need || after + prod >= w.need) continue;
    const back = Math.min(n, w.need - after);
    const extra = back * value[unit];
    if ((out.megacredits || 0) + extra > (player.megacredits || 0)) { short.push({unit, n: back, card: w.card, need: w.need, have, prod}); continue; }
    out[unit] = n - back; out.megacredits = (out.megacredits || 0) + extra;
    kept.push({unit, n: back, card: w.card, need: w.need, have, prod});
  }
  return {pay: out, kept, short};
}

/** One phrase for what `protectPay` kept: `kept 2 steel for Shipment to Earth (needs 3 steel; have 4, steel production 0)`. */
const keptText = (k) => `${k.n} ${k.unit} for ${k.card} (in hand; needs ${k.need} ${k.unit}, have ${k.have}, ${k.unit} production ${k.prod})`;

// ---------- the city standard project in the turn plan ----------

/**
 * The standard-project city on the best space now, priced: `{id, net, worth, price, parts, line}`, or undefined
 * when it does not net positive, cannot be paid for now, or no space takes a city (`opts.any`: return it anyway).
 * `worthAt(units)` reprices it at other value.js unit prices (next generation's); `first` names a rival who can take it.
 *
 * The space is place.js's best for a city. Its VP are counted the way place.js counts them (greeneries beside it now,
 * and the expected greeneries yet to come beside it: its look-ahead part divided by its `vpLater` price) and priced
 * at value.js's VP for this moment, so the line is on TURNPLAN's scale; the placement bonus and ocean rebate are
 * place.js's M€, and the +1 M€ production is value.js's. Against the project's cost (25 M€, or the open menu's).
 * Nothing priced a city until its prompt was open: in Erratic Fusion Link space 56 touched the seat's greeneries
 * from generation 2, four of them by generation 9, when black built there and scored them; Residual Optics
 * Current's first city came in generation 8. `opts.gensLeft`: generations left, this one included.
 */
function cityPlan(view, opts = {}) {
  const E = require('./endgame.js'), P = require('./place.js'), V = require('./value.js');
  const p = view.thisPlayer, me = p.color;
  const price = spPrice(view, {id: 'City', price: 25});
  if ((p.megacredits || 0) < price && !opts.any) return undefined;
  const ids = E.slots(view).city.map((c) => c.id);
  if (!ids.length) return undefined;
  const gensLeft = opts.gensLeft ?? Math.max(1, E.stage(view).left);
  const best = P.scoreSpaces(view, ids, 'city', {gensLeft})[0];
  const ctx = V.contextFromView(view), U = V.unitValues(ctx, ctx.gensLeft);
  const nowPart = best.parts.find((x) => /adjacent now/.test(x.what));
  const vpNow = nowPart ? Number(/^(\d+)/.exec(nowPart.what)[1]) : 0;
  const later = best.parts.filter((x) => /open land beside it for|likely to plant beside it/.test(x.what));
  const vpLater = later.reduce((t, x) => t + x.value, 0) / P.WEIGHTS.vpLater;
  const other = best.parts.filter((x) => x !== nowPart && !later.includes(x));
  const otherMc = other.reduce((t, x) => t + x.value, 0);
  const worthAt = (u) => (vpNow + vpLater) * u.vp + otherMc + u.megacreditsProd;
  const worth = worthAt(U), net = worth - price;
  if (!(net > 0) && !opts.any) return undefined;
  const passed = new Set(view.game.passedPlayers || []);
  const rivals = (view.players || []).filter((o) => o.color !== me && !passed.has(o.color) && (o.megacredits || 0) >= price)
    .map((o) => `${o.color} (${o.megacredits} M€)`);
  const r = (x) => Math.round(x * 10) / 10, sg = (x) => `${x >= 0 ? '+' : ''}${Math.round(x)}`;
  const bits = [`${vpNow} VP from greeneries beside it now`, `~${r(vpLater)} VP expected from greeneries to come`].filter((t) => !/^0 VP|~0 VP/.test(t));
  const line = `CITY: standard project city at ${best.id} [${price} M€]: ${sg(net)} net (worth ${Math.round(worth)}: ` +
    `${bits.length ? `${bits.join(' and ')} at ${r(U.vp)} M€/VP, ` : ''}${other.filter((x) => x.value).map((x) => `${x.what} ${sg(x.value)}`).join(', ')}${otherMc ? ', ' : ''}+1 M€ production ${Math.round(U.megacreditsProd)})` +
    (rivals.length && vpNow ? ` | a rival can take the space and score those ${vpNow} greeneries for itself: ${rivals.join(', ')} can pay for a city now` : '');
  return {id: best.id, net, worth, worthAt, price, vpNow, vpLater, rivals, line,
    first: rivals.length && vpNow ? `${rivals.join(', ')} can pay for a city at ${best.id} and score the ${vpNow} greener${vpNow === 1 ? 'y' : 'ies'} beside it` : undefined};
}

module.exports = {cityPlan, fundUndone, fundRecord, handModel, spPrice, SP_PRODUCTION, stockNeeds, stockGaps, gapText, heldNeeds, protectPay, keptText};
