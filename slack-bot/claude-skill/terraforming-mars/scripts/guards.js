'use strict';
// Guards and figures the driver adds around a command, from the audits of 2026-12-27 (Residual Optics Current,
// Erratic Fusion Link). Pure functions of the view and plain data, so a test can call them; tm.js does the reading
// and writing of files. A module of its own so that it merges cleanly with the other modules' changes that night.
//
//   fundUndone(view, verdicts, rec)    the pass guard's award line: FUND printed and the fee in hand
//   fundRecord(rec, generation, verdicts)  which awards were FUND this generation (tm.js keeps it per seat)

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

module.exports = {fundUndone, fundRecord, handModel, spPrice, SP_PRODUCTION};
