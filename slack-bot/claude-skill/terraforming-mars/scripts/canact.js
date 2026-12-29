'use strict';
// Whether a card action can be taken now: what one option of a declarative action (an `action` record of
// references/card-effects.json) consumes, checked against what the player holds, the way the engine decides it
// (src/server/behavior/Executor.ts canExecute, called by ActionCard.canAct).
//   blockers(option, have)   reasons this option cannot be taken now; [] when nothing it consumes is missing
//   usable(action, have)     true when some option of the action can be taken (an `or` needs one)
//   undecided(effect)        why the data cannot settle usability for this card, or '' when it can
// `have`: {stock: {megacredits, steel, titanium, plants, energy, heat}, production: {same keys}, here (resources on
// this card), steelValue, titaniumValue, heatAsMc, handSize, ownResources: {type: n on own cards},
// anyResources: {type: n on anyone's cards}, corruption}. A field left out is not checked: the answer is then
// "nothing known to be missing", not "usable".
// Checked, as in the engine: a production decrease (M€ production may go to -5, the others to 0), M€ to spend
// (steel or titanium where the option allows them, heat for Helion), steel, titanium, plants, energy and heat
// to spend, resources spent from this card or from any own card, cards in hand to discard, corruption, and
// resources removed from a card (own or anyone's). Not checked: a requirement written in the class
// (`bespokeCanAct`), a hand-written action, the deck running out, Reds' TR cost.

const UNITS = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
// src/server/player/StockBase.ts canAdjust: production floors.
const FLOOR = {megacredits: -5, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0};

/** Reasons `option` cannot be taken with what `have` holds; [] when nothing it consumes is known to be missing. */
function blockers(option, have = {}) {
  const out = [];
  if (!option) return out;
  const prod = option.production || {};
  if (have.production) {
    for (const k of UNITS) {
      const d = prod[k];
      if (typeof d === 'number' && d < 0 && (have.production[k] || 0) + d < FLOOR[k]) out.push(`needs ${-d} ${k} production (has ${have.production[k] || 0})`);
    }
  }
  const sp = option.spend || {};
  const stock = have.stock;
  if (stock) {
    if (sp.megacredits) {
      const cash = (stock.megacredits || 0) + (sp.canUseSteel ? (stock.steel || 0) * (have.steelValue ?? 2) : 0) +
        (sp.canUseTitanium ? (stock.titanium || 0) * (have.titaniumValue ?? 3) : 0) + (have.heatAsMc ? stock.heat || 0 : 0);
      if (cash < sp.megacredits) out.push(`needs ${sp.megacredits} M€ (has ${cash})`);
    }
    for (const k of ['steel', 'titanium', 'plants', 'energy', 'heat']) {
      if (sp[k] && (stock[k] || 0) < sp[k]) out.push(`needs ${sp[k]} ${k} (has ${stock[k] || 0})`);
    }
  }
  if (sp.resourcesHere && have.here !== undefined && have.here < sp.resourcesHere) out.push(`needs ${sp.resourcesHere} resource(s) here (has ${have.here})`);
  if (sp.resourceFromAnyCard && have.ownResources && !(have.ownResources[sp.resourceFromAnyCard.type] > 0)) out.push(`needs a ${sp.resourceFromAnyCard.type} on a card`);
  if (sp.cards && have.handSize !== undefined && have.handSize < sp.cards) out.push(`needs ${sp.cards} card(s) in hand`);
  if (sp.corruption && have.corruption !== undefined && have.corruption < sp.corruption) out.push(`needs ${sp.corruption} corruption`);
  const rm = option.removeResources;
  if (rm && typeof rm.count === 'number') {
    const pool = rm.source === 'self' ? have.ownResources : rm.source === 'all' || rm.source === undefined ? have.anyResources : undefined;
    if (pool && (pool[rm.type] || 0) < rm.count) out.push(`needs ${rm.count} ${rm.type} to remove`);
  }
  return out;
}

/** True when some option of `action` (an `or` of options, or one option) has nothing missing. */
function usable(action, have) {
  if (!action) return false;
  return (action.or || [action]).some((o) => blockers(o, have).length === 0);
}

/** Why usability of this card's action cannot be decided from the effects record; '' when it can. */
function undecided(effect) {
  if (!effect || !effect.hasAction) return '';
  if (!effect.action) return 'action written by hand';
  const hooks = effect.hooks || [];
  if (hooks.includes('action') || hooks.includes('bespokeAction')) return 'action written by hand';
  if (hooks.includes('canAct') || hooks.includes('bespokeCanAct')) return 'legality check written by hand';
  return '';
}

module.exports = {blockers, usable, undecided, FLOOR};
