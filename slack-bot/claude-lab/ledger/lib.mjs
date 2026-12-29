// Realized-value ledger: parsing of league records and the realized worth of each card in the valuation model's
// own units. Pure functions of a record ({summary, log, final}, as claude-runner/league.mjs writes them) plus the
// skill's data files. No model calls, no network. build-ledger.mjs and report.mjs are the command lines.
//
// Vocabulary used in every comment and field name below:
//   measured   read straight from the record (a log line or a field of the end state)
//   derived    computed from measured things and a stated rule (which rule is said where it is used)
//   block      the log lines between one anchor ("X played C", "X used C action", a standard project, a trade,
//              a pass) and the next. The engine logs an action's consequences right after the action, so what
//              the acting player gains inside a block is attributed to the block's card BY SEQUENCE. That is a
//              derivation, not something the log states; gains the log ties to a card by name ("because of C",
//              "from C", "added to C") are credited to that card instead and called explicit.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {neighbours} from '../../claude-runner/league.mjs';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
// SKILL_DIR points the ledger at another checkout's skill (a worktree's value.js, say); default this branch's.
const SKILL = process.env.SKILL_DIR || path.join(HERE, '..', '..', 'claude-skill', 'terraforming-mars');
export const V = require(path.join(SKILL, 'scripts', 'value.js'));
export const CLOCK = require(path.join(SKILL, 'scripts', 'clock.js'));
export const DB = require(path.join(SKILL, 'references', 'card-effects.json'));
export const OVERRIDES = require(path.join(SKILL, 'references', 'card-overrides.json'));

export const UNITS = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
const TRACK_STEP = {temperature: 2, oxygen: 1, oceans: 1, venus: 2};
/** Track maxima and the two track bonuses that the log does not print (src/common/constants.ts,
 * src/server/boards/GlobalParameterTracks.ts). The friends' server has one board with longer tracks. */
export function boardRules(boardName) {
  if (String(boardName).toLowerCase() === 'amazonis planitia') {
    return {max: {temperature: 14, oxygen: 18, oceans: 11, venus: 33}, oxygenForTemperature: 11, venusForTr: 22, hexes61: false};
  }
  return {max: {temperature: 8, oxygen: 14, oceans: 9, venus: 30}, oxygenForTemperature: 8, venusForTr: 16, hexes61: true};
}
const SPACE_BONUS_TEMPERATURE = 18; // Vastitas Borealis: pay to raise the temperature a step when a tile lands there
const zero = () => Object.fromEntries(UNITS.map((u) => [u, 0]));
const num = (x) => Number(x) || 0;

/** The card record the model values: the extracted one with a hand-written `effect` laid over it (value.js cardOf). */
export function cardOf(name) {
  const card = DB[name];
  const o = OVERRIDES[name];
  if (!card || !o || !o.effect) return card;
  return {...card, ...o.effect, hasAction: card.hasAction || !!o.effect.action, customLevel: 'patched'};
}

/** Final-generation M€ that 1 M€ held with j production phases left is worth (value.js `m`). */
export function m(j) {
  return Math.pow(1 + V.WEIGHTS.reinvestRate, Math.max(0, j - V.WEIGHTS.flatGens));
}

export function readRecord(file) {
  const raw = fs.readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw);
}

/** "-3:r:titanium: -17:r:mc:" -> {megacredits: 17, titanium: 3}; "0" -> {}. Units the log names: mc, steel,
 * titanium, plants (r) and card resources spent as money: graphene, floater, microbe (cr). */
export function parsePayment(s) {
  const out = {};
  for (const t of String(s ?? '').matchAll(/-?(\d+):c?r:([a-z]+):/g)) {
    const unit = t[2] === 'mc' ? 'megacredits' : t[2];
    out[unit] = (out[unit] || 0) + Number(t[1]);
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The log

const PLAY = new Set(['${0} played ${1}', '${0} played ${1} [ ${2} ]']);
const ACTION = new Set(['${0} used ${1} action', '${0} used ${1} action with ${2}']);
const TRADE = /^\$\{0\} spent .* to trade with \$\{[12]\}$/;
const OTHER_ANCHOR = new Set(['${0} passed', '${0} ended turn', 'Generation ${0}', 'First player this generation is ${0}',
  'Final greenery placement', '${0} claimed ${1} milestone', '${0} funded ${1} award']);
// What a standard project or standard action does to a track without the log saying so (tiles are logged).
const STANDARD_GLOBAL = {'Asteroid:SP': ['temperature', 1], 'Convert Heat': ['temperature', 1], 'Air Scrapping': ['venus', 1]};

function newBlock(kind, player, card, gen, index) {
  return {kind, player, card, gen, index, stock: zero(), prod: zero(), bonus: zero(), bonusCards: 0, cards: 0, cardsBought: 0,
    tiles: [], selfAdd: 0, selfSpend: 0, otherAdd: {}, attack: [], colonies: 0, trDirect: 0, steps: {}, trFromSteps: 0,
    textGain: null, afterTile: false, tileAt: 0, lines: 0, stepsDeclared: 0};
}

/**
 * One pass over a game's log. Returns
 *   blocks       every anchor with what followed it (see `block` above); play blocks carry `snap`, the acting
 *                player's reconstructed position just before the card, and `pay`
 *   plays        color -> card -> [play blocks], in order
 *   uses         color -> card -> [action blocks]
 *   explicit     color -> card -> [{gen, globals, kind: 'stock'|'prod'|'cards'|'swap', unit, n}]
 *   players      color -> end-of-pass reconstruction {prod, res (card resources), tr, steps, ...} for checking
 *   checks       how the reconstruction compares with what the record states (globals at each generation's end)
 *   unattributed counts of gains the log ties to no card and the sequence rule cannot place
 *   counts       color -> {kept, bought, drew, sold, played}
 */
export function parseGame(rec, fix = {skipSpaceBonus: new Set(), choose: {}}, depth = 0) {
  const {log, final} = rec;
  const L = final.game.generation;
  const rules = boardRules(final.game.gameOptions?.boardName);
  const TRACK_MAX = rules.max;
  const spaceBonus = Object.fromEntries((final.game.spaces || []).map((s) => [s.id, s.bonus || []]));
  const per = final.game.globalsPerGeneration || [];
  const P = {};
  for (const p of final.players) {
    P[p.color] = {name: p.name, tags: {}, prod: zero(), tableau: [], res: {}, tr: 20, steps: {oceans: 0, oxygen: 0, temperature: 0, venus: 0},
      colonies: 0, cities: 0, greeneries: 0, steelValue: 2, titaniumValue: 3};
  }
  const G = {temperature: -30, oxygen: 0, oceans: 0, venus: 0};
  const board = {cities: 0, citiesOnMars: 0, greeneries: 0, colonies: 0};
  const blocks = [], plays = {}, uses = {}, explicit = {}, counts = {}, gifted = {}, fromColonies = {};
  for (const c of Object.keys(P)) { plays[c] = {}; uses[c] = {}; explicit[c] = {}; gifted[c] = {}; fromColonies[c] = {}; counts[c] = {kept: 0, bought: 0, drew: 0, sold: 0, played: 0}; }
  // Per generation: the same counts, and each player's TR and production as reconstructed at the generation's
  // first line (for income; flow.mjs reads both).
  const countsByGen = {}, genStart = [];
  const bumpG = (who, gen, key, n) => {
    const byGen = countsByGen[who] = countsByGen[who] || {};
    (byGen[gen] = byGen[gen] || {kept: 0, bought: 0, drew: 0, sold: 0, played: 0})[key] += n;
  };
  const unattributed = {otherPlayerInCardBlock: 0, otherPlayerInTradeOrColony: 0, outsideAnyBlock: 0, ambiguousGlobalChoice: 0, unmatchedActionOption: 0, unmatchedActionCards: {}};
  const checks = {globals: []};
  let cur = null;
  const pendingDraw = {}, pendingPhilares = {};
  const spaceBonusRaises = [], openChoices = [];

  // Raises a track for `color`, capped at its maximum. Returns {done, tr}: the steps that took effect and the TR
  // gained with them. Each step is +1 TR unless `withTr` is false (World Government). Oxygen reaching 8% raises
  // the temperature a step for the same player; Venus reaching 16% is one more TR.
  const raise = (track, steps, color, withTr = true) => {
    const out = {done: 0, tr: 0};
    for (let s = 0; s < steps; s++) {
      if (G[track] >= TRACK_MAX[track]) break;
      const before = G[track];
      G[track] = Math.min(TRACK_MAX[track], G[track] + TRACK_STEP[track]);
      out.done++;
      if (withTr && P[color]) { P[color].tr++; P[color].steps[track]++; out.tr++; }
      if (track === 'oxygen' && G.oxygen === rules.oxygenForTemperature) out.tr += raise('temperature', 1, color, withTr).tr;
      if (track === 'venus' && before < rules.venusForTr && G.venus >= rules.venusForTr && withTr && P[color]) { P[color].tr++; out.tr++; }
    }
    return out;
  };
  const credit = (color, card, entry, gen) => {
    (explicit[color][card] = explicit[color][card] || []).push({gen, globals: {...G}, ...entry});
  };
  const addRes = (color, card, n) => { P[color].res[card] = (P[color].res[card] || 0) + n; };
  const snapshot = (color) => {
    const p = P[color];
    const allTags = {};
    for (const o of Object.values(P)) for (const [t, n] of Object.entries(o.tags)) allTags[t] = (allTags[t] || 0) + n;
    return {tags: {...p.tags}, prod: {...p.prod}, tableau: [...p.tableau], res: {...p.res}, tr: p.tr, globals: {...G},
      cities: {all: board.cities, mine: p.cities, onMars: board.citiesOnMars}, greeneries: {all: board.greeneries, mine: p.greeneries},
      coloniesCount: {all: board.colonies, mine: p.colonies}, allTags, steelValue: p.steelValue, titaniumValue: p.titaniumValue};
  };
  // Applies what a declared effect does to the tracks and to TR where the log has no line for it.
  const applyDeclared = (b, e) => {
    if (!e) return;
    if (typeof e.tr === 'number' && !b.trLogged) { b.trDirect += e.tr; P[b.player].tr += e.tr; }
    for (const [track, k] of Object.entries(e.global || {})) {
      const r = raise(track, k, b.player);
      b.steps[track] = (b.steps[track] || 0) + r.done;
      b.stepsDeclared += k;
      b.trFromSteps += r.tr;
    }
  };
  // Called when the next anchor arrives, so the tracks move in the order things happened. A play applies the
  // card's declared effect; an action applies the option the log shows was taken (matchOption).
  const close = (b) => {
    if (!b || b.closed) return;
    b.closed = true;
    const card = cardOf(b.card);
    // Resources this block put on ANOTHER card are a gift from the block's card when its effect adds resources
    // elsewhere (declared, or a hand-written action); otherwise the line is the host's own trigger.
    const says = (e) => !!e && JSON.stringify(e).includes('"addResources"');
    b.gift = b.kind === 'play' ? says(card?.onPlay) || (card?.customLevel === 'effect' && /add .* to (any|another)/i.test(card.text || '')) :
      b.kind === 'action' ? (card?.action ? says(card.action) : !!card?.hasAction) : b.kind === 'corpAction' ? says(card?.firstAction) : false;
    if (b.gift) {
      for (const [host, n] of Object.entries(b.otherAdd)) {
        const to = gifted[b.player][host] = gifted[b.player][host] || {};
        to[b.card] = (to[b.card] || 0) + n;
      }
    }
    if (b.kind === 'play') {
      const e = card?.onPlay;
      if (e?.or && e.or.some((o) => o.global) && !b.globalLogged) {
        // A choice between tracks the log does not name: settled, where it can be, by which track the record
        // shows moved further than everything else accounts for by the end of the generation (see `fix`).
        const chosen = fix.choose[b.index];
        if (chosen !== undefined) { applyDeclared(b, {global: e.or[chosen].global}); b.globalChoiceResolved = 'generation-end residual'; } else { b.globalChoice = true; openChoices.push({gen: b.gen, index: b.index, options: e.or}); }
      }
      if (!b.globalLogged) applyDeclared(b, e); else if (typeof e?.tr === 'number') applyDeclared(b, {tr: e.tr});
    } else if (b.kind === 'action' && card?.action) {
      const o = matchOption(card, b);
      if (o) { b.option = o.title || 'only option'; b.optionSpend = o.spend; applyDeclared(b, o); } else { unattributed.unmatchedActionOption++; unattributed.unmatchedActionCards[b.card] = (unattributed.unmatchedActionCards[b.card] || 0) + 1; }
    } else if (b.kind === 'corpAction') applyDeclared(b, card?.firstAction);
  };
  const open = (b) => { close(cur); cur = b; blocks.push(b); return b; };
  for (let gi = 0; gi < log.length; gi++) {
    const gen = gi + 1;
    close(cur);
    genStart.push(Object.fromEntries(Object.entries(P).map(([c, p]) => [c, {tr: p.tr, prod: {...p.prod}, steelValue: p.steelValue, titaniumValue: p.titaniumValue}])));
    if (gi > 0 && per[gi - 1]) {
      checks.globals.push({gen: gi, reconstructed: {...G}, recorded: per[gi - 1]});
      Object.assign(G, {temperature: per[gi - 1].temperature, oxygen: per[gi - 1].oxygen, oceans: per[gi - 1].oceans, venus: per[gi - 1].venus});
    }
    for (const line of log[gi]) {
      const msg = line.message, d = line.data || [];
      const who = d[0]?.type === 2 ? d[0].value : null;
      const mine = cur && who === cur.player;
      // A placement bonus is logged in the same instant as its tile; a gain that comes later is the card's own
      // (a choice the player made after placing).
      if (cur && cur.afterTile && Math.abs((line.timestamp ?? 0) - cur.tileAt) > 20) cur.afterTile = false;
      const inCard = cur && (cur.kind === 'play' || cur.kind === 'action' || cur.kind === 'corpAction');

      if (PLAY.has(msg)) {
        const name = d[1].value, card = cardOf(name);
        open(newBlock('play', who, name, gen, blocks.length));
        cur.snap = snapshot(who);
        cur.globals = {...G};
        cur.pay = d[2] ? parsePayment(d[2].value) : null;
        (plays[who][name] = plays[who][name] || []).push(cur);
        const p = P[who];
        p.tableau.push(name);
        if (card) {
          if (card.type === 'event') p.tags.event = (p.tags.event || 0) + 1;
          else for (const t of card.tags) p.tags[t] = (p.tags[t] || 0) + 1;
          if (['automated', 'active', 'event'].includes(card.type)) { counts[who].played++; bumpG(who, gen, 'played', 1); }
          const e = card.onPlay;
          // A city on an off-board space (Ganymede, Phobos, ...) gets no "placed" line; it is counted here.
          if (e?.cities && e.citySpace !== undefined) { board.cities += e.cities; p.cities += e.cities; }
          if (e?.steelValue) p.steelValue += e.steelValue;
          if (e?.titaniumValue) p.titaniumValue += e.titaniumValue;
        }
        continue;
      }
      if (ACTION.has(msg)) {
        open(newBlock('action', who, d[1].value, gen, blocks.length));
        cur.globals = {...G};
        cur.via = d[2]?.value;
        (uses[who][d[1].value] = uses[who][d[1].value] || []).push(cur);
        continue;
      }
      if (msg === '${0} took the first action of ${1} corporation') {
        open(newBlock('corpAction', who, d[1].value, gen, blocks.length));
        cur.globals = {...G};
        continue;
      }
      if (msg === '${0} used ${1} standard project' || msg === '${0} used ${1} standard action') {
        open(newBlock('standard', who, d[1].value, gen, blocks.length));
        const g = STANDARD_GLOBAL[d[1].value];
        if (g) raise(g[0], g[1], who);
        continue;
      }
      if (TRADE.test(msg)) { open(newBlock('trade', who, null, gen, blocks.length)); cur.tradePay = /:r:([a-z]+):/.exec(msg)?.[1] === undefined ? (msg.includes(':cr:floater:') ? {floater: 1} : {}) : {[/:r:([a-z]+):/.exec(msg)[1]]: num(d[1].value)}; continue; }
      if (OTHER_ANCHOR.has(msg)) {
        open(newBlock('other', who, null, gen, blocks.length));
        if (msg.includes('claimed')) { cur.milestone = true; cur.card = d[1].value; } else if (msg.includes('funded')) { cur.awardFunded = true; cur.card = d[1].value; }
        continue;
      }
      if (cur) cur.lines++;

      // --- gains and losses of standard resources and production ------------------------------------------------
      if (msg === '${0} gained ${1}${2}' || msg === '${0} lost ${1}${2}') {
        const sign = msg.includes('gained') ? 1 : -1, n = sign * num(d[1].value), unit = d[2].value, isProd = d[2].type === 16;
        if (isProd) P[who].prod[unit] += n;
        if (!isProd && sign > 0 && pendingPhilares[who] > 0) {
          pendingPhilares[who] -= n;
          credit(who, 'Philares', {kind: 'stock', unit, n}, gen);
        } else if (mine && inCard) {
          if (isProd) { cur.prod[unit] += n; cur.afterTile = false; } else if (cur.afterTile && sign > 0) cur.bonus[unit] += n;
          else cur.stock[unit] += n;
        } else if (mine) { /* a standard project, a trade or a colony: nothing to attribute to a card */
        } else if (!cur) unattributed.outsideAnyBlock++;
        else if (inCard) unattributed.otherPlayerInCardBlock++;
        else unattributed.otherPlayerInTradeOrColony++;
        continue;
      }
      if (msg === '${0} gained ${1}${2} because of ${3}') {
        const unit = d[2].value, isProd = d[2].type === 16, n = num(d[1].value);
        if (isProd) P[who].prod[unit] += n;
        credit(who, d[3].value, {kind: isProd ? 'prod' : 'stock', unit, n}, gen);
        continue;
      }
      if (msg === '${0} lost ${1}${2} because of ${3}') {
        const unit = d[2].value, isProd = d[2].type === 16, n = num(d[1].value);
        if (isProd) P[who].prod[unit] -= n;
        if (cur && inCard && d[3].value === cur.player) cur.attack.push({victim: who, unit, n, prod: isProd});
        continue;
      }
      if (msg === '${3} stole ${1} ${2} from ${0}') {
        const thief = d[3].value, unit = d[2].value, isProd = d[2].type === 16, n = num(d[1].value);
        if (isProd) { P[who].prod[unit] -= n; P[thief].prod[unit] += n; }
        if (cur && inCard && thief === cur.player) { (isProd ? cur.prod : cur.stock)[unit] += n; cur.attack.push({victim: who, unit, n, prod: isProd, stolen: true}); }
        continue;
      }
      if (msg === '${0} gained ${1}:r:mc: from ${2} ocean(s)') { if (mine && inCard) cur.bonus.megacredits += num(d[1].value); continue; }
      if (msg === '${0} gained ${1} ${2} from ${3}') { credit(who, d[3].value, {kind: 'stock', unit: 'megacredits', n: num(d[1].value)}, gen); continue; }
      if (msg === '${0} gained 2:r:plants: from ${1}') { credit(who, d[1].value, {kind: 'stock', unit: 'plants', n: 2}, gen); continue; }
      if (msg.startsWith('${0} gained 1:r:mc: for playing') || msg.startsWith('${0} gained 4:r:mc: for playing')) {
        credit(who, 'Sagitta Frontier Services', {kind: 'stock', unit: 'megacredits', n: msg.includes('4:r:mc:') ? 4 : 1}, gen);
        continue;
      }
      if (msg === '${0} received ${1}:r:mc: from ${2} owner (${3})') { credit(d[3].value, d[2].value, {kind: 'stock', unit: 'megacredits', n: -num(d[1].value)}, gen); continue; }
      if (msg === '${0} must select ${1} bonus resource(s) from ${2}\' ability') { pendingPhilares[who] = num(d[1].value); continue; }
      if (msg === '${0} spent ${1}:r:energy:') { if (mine && inCard) cur.stock.energy -= num(d[1].value); continue; }
      if (msg === '${0} decreased :p:energy: 1 step to gain 8:r:mc:') {
        P[who].prod.energy -= 1;
        if (mine && inCard) { cur.prod.energy -= 1; cur.stock.megacredits += 8; }
        continue;
      }
      if (msg === '${0} gained ${1}:r:mc: by discarding ${2} cards') { if (mine && inCard) { cur.stock.megacredits += num(d[1].value); cur.cards -= num(d[2].value); } continue; }
      if (msg === '${0} gained ${1}:i:tr:') {
        P[who].tr += num(d[1].value);
        if (mine && inCard) { cur.trDirect += num(d[1].value); cur.trLogged = true; }
        continue;
      }

      // --- cards ------------------------------------------------------------------------------------------------
      if (msg === '${0} ${1} ${2} card(s)') {
        const n = num(d[2].value), verb = d[1].value;
        if (verb === 'bought') {
          if (mine && inCard) cur.cardsBought += n; else { counts[who].bought += n; bumpG(who, gen, 'bought', n); }
        } else if (pendingDraw[who]) {
          credit(who, pendingDraw[who].card, {kind: pendingDraw[who].kind, unit: 'cards', n}, gen);
          delete pendingDraw[who];
        } else {
          counts[who].drew += n; bumpG(who, gen, 'drew', n);
          if (mine && inCard) { if (cur.afterTile) cur.bonusCards += n; else cur.cards += n; } else if (cur && inCard) unattributed.otherPlayerInCardBlock++;
        }
        continue;
      }
      if (msg === '${0} drew ${1}') { counts[who].drew += d[1].value.length; bumpG(who, gen, 'drew', d[1].value.length); if (mine && inCard) cur.cards += d[1].value.length; continue; }
      if (msg === '${0} bought ${1}') { if (mine && inCard) cur.cardsBought += d[1].value.length; continue; }
      if (msg === '${0} kept ${1} project cards') { counts[who].kept += num(d[1].value); bumpG(who, gen, 'kept', num(d[1].value)); continue; }
      if (msg === '${0} sold ${1} patents') { counts[who].sold += num(d[1].value); bumpG(who, gen, 'sold', num(d[1].value)); continue; }
      if (msg === '${0} removed a:cr:science: from ${1} to draw a card') { addRes(who, d[1].value, -1); pendingDraw[who] = {card: d[1].value, kind: 'cards'}; continue; }
      if (msg === '${0} is using their ${1} effect to draw a card by discarding a card.') { pendingDraw[who] = {card: d[1].value, kind: 'swap'}; continue; }

      // --- tiles and tracks -------------------------------------------------------------------------------------
      if (msg === '${0} ${1} ${2} at ${3}') {
        const what = d[2].value, space = String(d[3].value);
        const p = P[who];
        let tr = 0;
        if (what === 'ocean tile') tr = raise('oceans', 1, who).tr;
        else if (what === 'greenery tile') { tr = raise('oxygen', 1, who).tr; board.greeneries++; p.greeneries++; }
        else if (what === 'city tile') { board.cities++; p.cities++; if (!/^c/.test(space)) board.citiesOnMars++; }
        if ((spaceBonus[space] || []).includes(SPACE_BONUS_TEMPERATURE) && !fix.skipSpaceBonus.has(`${gen}:${space}`)) {
          tr += raise('temperature', 1, who).tr;
          spaceBonusRaises.push({gen, key: `${gen}:${space}`});
        }
        if (mine && inCard) { cur.tiles.push({what, space, tr}); cur.trFromSteps += tr; cur.afterTile = true; cur.tileAt = line.timestamp ?? 0; }
        continue;
      }
      if (msg === '${0} raised the Venus scale ${1} step(s)' || msg === '${0} raised the temperature ${1} step(s)') {
        const track = msg.includes('Venus') ? 'venus' : 'temperature';
        const r = raise(track, num(d[1].value), who);
        if (mine && inCard) { cur.steps[track] = (cur.steps[track] || 0) + r.done; cur.stepsDeclared = (cur.stepsDeclared || 0) + num(d[1].value); cur.trFromSteps += r.tr; cur.globalLogged = true; }
        continue;
      }
      const wg = /^\$\{0\} acted as World Government and increased (temperature|oxygen level|Venus scale)$/.exec(msg);
      if (wg) { raise({temperature: 'temperature', 'oxygen level': 'oxygen', 'Venus scale': 'venus'}[wg[1]], 1, who, false); continue; }
      if (msg === '${0} built a colony on ${1}') { board.colonies++; P[who].colonies++; if (mine && inCard) cur.colonies++; continue; }

      // --- resources on cards -----------------------------------------------------------------------------------
      if (msg === '${0} added ${1}${2} to ${3}') {
        const n = num(d[1].value), card = d[3].value;
        addRes(who, card, n);
        if (mine && inCard) { if (card === cur.card) cur.selfAdd += n; else cur.otherAdd[card] = (cur.otherAdd[card] || 0) + n; cur.afterTile = false; }
        // Outside a card's own block the resource came with a trade, a colony or a standard project.
        else if (!(cur && inCard)) fromColonies[who][card] = (fromColonies[who][card] || 0) + n;
        continue;
      }
      if (msg === '${0} removed ${1}${2} from ${3}\'s ${4}') {
        const n = num(d[1].value), owner = d[3].value, card = d[4].value;
        addRes(owner, card, -n);
        if (mine && inCard) {
          if (owner === who && card === cur.card) cur.selfSpend += n;
          else cur.attack.push({victim: owner, card, n, own: owner === who});
        }
        continue;
      }
      if (msg === '${0} removed ${1}${2} from ${3} to ${4}') {
        const n = num(d[1].value), card = d[3].value, text = String(d[4].value);
        addRes(who, card, -n);
        if (mine && inCard) {
          if (card === cur.card) cur.selfSpend += n;
          cur.textGain = text;
          // The gain is in the sentence only; the engine logs no separate line for it.
          const t = /^gain (\d+) (titanium|steel|plants|heat|energy)$/.exec(text);
          const pr = /^increase M€ production (\d+) step/.exec(text);
          if (t) cur.stock[t[2]] += Number(t[1]);
          else if (pr) { cur.prod.megacredits += Number(pr[1]); P[who].prod.megacredits += Number(pr[1]); } else cur.textUnparsed = text;
        }
        continue;
      }
      if (msg === '${0} removed ${1}:cr:microbe: from ${2} to gain ${3}:r:mc:') {
        addRes(who, d[2].value, -num(d[1].value));
        if (mine && inCard) { if (d[2].value === cur.card) cur.selfSpend += num(d[1].value); cur.stock.megacredits += num(d[3].value); }
        continue;
      }
      if (msg === '${0} removed ${1}:cr:floater: from ${2} to gain ${3}${4}') {
        addRes(who, d[2].value, -num(d[1].value));
        if (mine && inCard) { if (d[2].value === cur.card) cur.selfSpend += num(d[1].value); cur.stock[d[4].value] += num(d[3].value); }
        continue;
      }
      if (msg === '${0} doubled resources on ${1} from ${2} to ${3}') { P[who].res[d[1].value] = num(d[3].value); continue; }
      // Everything else (passes of cards, reveals, colony tracks, shuffles) carries nothing to attribute.
    }
  }
  close(cur);
  if (per[log.length - 1]) checks.globals.push({gen: log.length, reconstructed: {...G}, recorded: per[log.length - 1]});

  // Two things the log leaves open are settled against the recorded end of the generation, then the pass is
  // run again: a paid temperature step on a board space (the player may decline it) and a card's choice of track.
  if (depth < 3) {
    let changed = false;
    for (const c of checks.globals) {
      const off = (k) => (c.reconstructed[k] - c.recorded[k]) / TRACK_STEP[k];
      const bonus = spaceBonusRaises.filter((x) => x.gen === c.gen);
      if (off('temperature') === 1 && bonus.length === 1) { fix.skipSpaceBonus.add(bonus[0].key); changed = true; }
      const open = openChoices.filter((x) => x.gen === c.gen);
      if (open.length === 1) {
        const i = open[0].options.findIndex((o) => Object.entries(o.global || {}).every(([k, n]) => off(k) === -n));
        if (i >= 0) { fix.choose[open[0].index] = i; changed = true; }
      }
    }
    if (changed) return parseGame(rec, fix, depth + 1);
  }
  unattributed.ambiguousGlobalChoice = openChoices.length;
  return {L, rules, players: P, blocks, plays, uses, explicit, gifted, fromColonies, counts, countsByGen, genStart, unattributed, checks, board};
}

/** The option of a declared action a use took, from what the log shows: resources removed from the card itself
 * mean a spending option, resources added mean an adding one. Undefined when the log does not decide it. */
export function matchOption(card, block) {
  const a = card?.action;
  if (!a) return undefined;
  const options = a.or || [a];
  if (options.length === 1) return options[0];
  const spends = options.filter((o) => o.spend?.resourcesHere);
  const adds = options.filter((o) => (o.addResources || []).length > 0 && !o.spend?.resourcesHere);
  if (block.selfSpend > 0 && spends.length > 0) {
    if (spends.length === 1) return spends[0];
    // Several ways to spend from the card: the log's sentence, or the unit gained, picks one.
    const hit = spends.find((o) => (block.textGain && String(o.title || '').toLowerCase().includes(block.textGain.toLowerCase().replace(/^gain /, ''))) ||
      Object.keys(o.stock || {}).some((u) => block.stock[u] > 0) || Object.keys(o.production || {}).some((u) => block.prod[u] > 0));
    return hit;
  }
  if ((block.selfAdd > 0 || Object.keys(block.otherAdd).length > 0) && adds.length === 1) return adds[0];
  // Options that differ only in a logged gain (Electro Catapult, Directed Heat Usage, Energy Market).
  const byGain = options.filter((o) => Object.entries(o.stock || {}).some(([u, k]) => typeof k === 'number' && k > 0 && block.stock[u] === k) ||
    Object.entries(o.production || {}).some(([u, k]) => typeof k === 'number' && k !== 0 && block.prod[u] === k));
  if (byGain.length >= 1) return byGain[0];
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Rows

const round2 = (x) => Math.round(x * 100) / 100;
const PROJECT = new Set(['automated', 'active', 'event']);
const sumValues = (o) => Object.values(o).reduce((s, x) => s + x, 0);

/** VP one resource on `name` scores through its printed "1 VP per N resources", or 0. */
export function vpPerResource(name) {
  const vp = DB[name]?.victoryPoints;
  return vp && typeof vp === 'object' && vp.resourcesHere !== undefined ? (vp.each ?? 1) / (vp.per ?? 1) : 0;
}
const hasKey = (e, key) => !!e && (e[key] !== undefined || (e.or || []).some((o) => o[key] !== undefined));

/** Effect classes a card belongs to, from the data the model itself reads. A card can be in several. */
export function classesOf(name) {
  const c = cardOf(name);
  if (!c) return [];
  const out = [];
  const vp = c.victoryPoints, e = c.onPlay;
  const perResource = vp && typeof vp === 'object' && vp.resourcesHere !== undefined;
  if (perResource) out.push(c.hasAction ? 'accumulator' : 'accumulatorPassive');
  else if (typeof vp === 'number' && vp !== 0) out.push('staticVP');
  else if (vp === 'special' || (vp && typeof vp === 'object')) out.push('variableVP');
  const prodUnits = new Set();
  for (const o of [e, ...(e?.or || [])]) for (const [u, k] of Object.entries(o?.production || {})) if (typeof k !== 'number' || k > 0) prodUnits.add(u);
  for (const u of prodUnits) out.push(`prod:${u}`);
  if (prodUnits.size === 1) out.push(`prodOnly:${[...prodUnits][0]}`);
  if (hasKey(e, 'tr') || hasKey(e, 'global') || hasKey(e, 'oceans') || hasKey(e, 'greeneries')) out.push('TR');
  if (hasKey(e, 'drawCards')) out.push('draw');
  if (hasKey(c.action, 'drawCards')) out.push('drawAction');
  if ((c.cardDiscount || []).length > 0) out.push('discount');
  if (hasKey(e, 'cities')) out.push('city');
  if (hasKey(e, 'greeneries')) out.push('greenery');
  if (hasKey(e, 'oceans')) out.push('ocean');
  if (hasKey(e, 'tile')) out.push('specialTile');
  if (c.hasAction) out.push('action');
  if (c.customLevel === 'effect') out.push('rated');
  return out;
}

/** Card discounts a tableau gives, as value.js `discountsOf` builds them. */
function discountsOf(names) {
  const d = {all: 0, byTag: {}, requirement: 0};
  for (const n of names) {
    for (const x of DB[n]?.cardDiscount || []) {
      if (!x.tag) d.all += x.amount; else d.byTag[x.tag] = (d.byTag[x.tag] || 0) + x.amount;
    }
    if (n === 'Cutting Edge Technology') d.requirement += 2;
  }
  return d;
}
/** M€ a discount card took off one later card (declared rule applied to the card's printed tags and cost). */
function discountOn(discounts, target) {
  let off = 0;
  for (const d of discounts) {
    if (!d.tag) off += d.amount;
    else off += d.amount * (d.per === 'card' ? (target.tags.includes(d.tag) ? 1 : 0) : target.tags.filter((t) => t === d.tag).length);
  }
  return Math.min(off, target.cost);
}

/**
 * The ledger rows of one game: one per card in a tableau at the end.
 *
 * Every row has `measured` things (generation played, VP scored, resources at the end, payment, action uses),
 * `play` (what the acting player gained in the card's block: derived by sequence), `tr` (track steps and TR:
 * derived from the declared effect and the tiles, checked against each player's final TR), `pred` (the model's
 * valuation in a context rebuilt from the log) and `real` (the same parts, realized, in M€ of the moment of play
 * at the model's own unit prices).
 */
export function buildRows(rec) {
  const g = parseGame(rec);
  const {final, summary} = rec;
  const L = g.L, nPlayers = final.players.length, W = V.WEIGHTS;
  const per = final.game.globalsPerGeneration || [];
  const spaces = Object.fromEntries((final.game.spaces || []).map((s) => [s.id, s]));
  const colonies = (summary.expansions || []).includes('colonies');
  const venus = (summary.expansions || []).includes('venus');
  const priceCache = new Map();
  // Unit prices of the model at a later moment of the same game: true phases left, tracks as reconstructed then.
  const pricesAt = (gen, globals, base) => {
    const key = `${gen}|${JSON.stringify(globals)}|${base.steelValue}|${base.titaniumValue}`;
    if (!priceCache.has(key)) {
      const ctx = V.makeContext({generation: gen, gensLeft: L - gen, lastGen: L, players: nPlayers, globals, colonies, venus,
        steelValue: base.steelValue, titaniumValue: base.titaniumValue});
      priceCache.set(key, V.unitValues(ctx, L - gen));
    }
    return priceCache.get(key);
  };
  const stockPrice = (U, unit) => (unit === 'megacredits' ? 1 : U[unit] ?? 0);
  const cityVp = (space) => {
    if (!g.rules.hexes61) return null; // the long-track board has another geometry; adjacency is not computed
    const around = neighbours(space);
    if (around.length === 0) return 0; // off-board city
    return around.filter((id) => spaces[id]?.tileType === 0).length;
  };
  const forecastAt = (gen) => {
    const f = CLOCK.tableForecast({generation: gen, globalsPerGeneration: per});
    return {stepsAtStart: f.stepsAtStart, left: round2(f.left), g: round2(Math.max(0, f.left - 1))};
  };
  // What the acting player got out of one block, priced with the unit values U of that moment. Self-added
  // resources are not priced here: they show up as the card's VP at the end, or as what a later use turns them into.
  const blockWorth = (b, U, creditGift = () => true) => {
    const out = {};
    const put = (k, x) => { if (Math.abs(x) > 1e-9) out[k] = (out[k] || 0) + x; };
    for (const u of UNITS) {
      put('prod', b.prod[u] * (U[u + 'Prod'] ?? 0));
      put(u === 'megacredits' ? 'M€' : 'res', b.stock[u] * stockPrice(U, u));
      put('tiles', b.bonus[u] * stockPrice(U, u));
    }
    put('cards', b.cards * U.card + b.cardsBought * Math.max(0, U.card - 3));
    put('tiles', b.bonusCards * U.card);
    put('TR', (b.trFromSteps + b.trDirect) * U.tr);
    let greeneries = 0, cityPoints = 0, cityUnknown = 0;
    for (const t of b.tiles) {
      if (t.what === 'greenery tile') greeneries++;
      if (t.what === 'city tile') { const v = cityVp(t.space); if (v === null) cityUnknown++; else cityPoints += v; }
    }
    put('VP', greeneries * U.vp);
    put('tiles', cityPoints * U.vp);
    put('colony', b.colonies * U.colony);
    // Resources put on another card count for this one only when its declared effect adds resources elsewhere;
    // otherwise the line is the host's own trigger (Decomposers and the like), which the host's VP already holds.
    if (b.gift) for (const [host, n] of Object.entries(b.otherAdd)) if (creditGift(host)) put('res', n * vpPerResource(host) * U.vp);
    for (const a of b.attack) {
      if (a.own) continue;
      const each = a.card ? vpPerResource(a.card) * U.vp : a.prod ? U[a.unit + 'Prod'] ?? 0 : stockPrice(U, a.unit);
      put('attack', a.n * each / Math.max(1, nPlayers - 1));
    }
    const bonusValue = UNITS.reduce((x, u) => x + b.bonus[u] * stockPrice(U, u), 0) + b.bonusCards * U.card;
    return {parts: out, greeneries, cityPoints, cityUnknown, bonusValue, cities: b.tiles.filter((t) => t.what === 'city tile').length};
  };

  const rows = [];
  for (const p of final.players) {
    const color = p.color;
    const seen = {};
    const totals = {};
    for (const c of p.tableau) totals[c.name] = (totals[c.name] || 0) + 1;
    const vpOf = {};
    for (const x of p.victoryPointsBreakdown?.detailsCards || []) vpOf[x.cardName] = (vpOf[x.cardName] || 0) + x.victoryPoint;
    const myPlays = g.blocks.filter((b) => b.kind === 'play' && b.player === color);

    p.tableau.forEach((entry, seq) => {
      const name = entry.name, card = cardOf(name), raw = DB[name];
      const k = seen[name] = (seen[name] || 0) + 1;
      let list = g.plays[color][name] || [], playedBy = color;
      if (list.length === 0) {
        for (const other of Object.keys(g.plays)) if ((g.plays[other][name] || []).length) { list = g.plays[other][name]; playedBy = other; }
      }
      // A card returned to hand and played again is in the log twice and in the tableau once: the last plays count.
      const play = list[list.length - totals[name] + k - 1] ?? list[list.length - 1];
      const type = raw?.type ?? 'unknown';
      const row = {
        game: {id: summary.id, name: summary.name, board: summary.board, players: nPlayers},
        player: {name: p.name, color},
        card: name, type, seq,
        classes: classesOf(name),
        gameLength: L,
        vp: vpOf[name] ?? 0,
        resourcesAtEnd: entry.resources ?? 0,
        printedCost: raw?.cost ?? null,
      };
      if (playedBy !== color) row.playedBy = playedBy;
      if (!play || !card) { row.unmatched = !play ? 'no play in the log' : 'card not in the data'; rows.push(row); return; }

      const gen = play.gen, j = L - gen, snap = play.snap;
      row.genPlayed = gen;
      row.gensAfter = j;
      // The player's production and tags just before the play, and production at the start of each later
      // generation (reconstructed; flow.mjs and accumulators.mjs read them).
      row.prodAtPlay = snap.prod;
      row.tagsAtPlay = snap.tags;
      row.prodLater = g.genStart.slice(gen).map((x) => x[playedBy].prod);
      row.paid = play.pay; // null for preludes and corporations: the log prints no payment for them
      const first = type === 'corporation' ? g.blocks.find((b) => b.kind === 'corpAction' && b.player === playedBy && b.card === name) : undefined;
      const merged = (key) => UNITS.reduce((o, u) => { const x = play[key][u] + (first ? first[key][u] : 0); if (x) o[u] = x; return o; }, {});
      row.play = {
        production: merged('prod'), stock: merged('stock'), tileBonus: merged('bonus'),
        cards: play.cards + (first?.cards || 0), bonusCards: play.bonusCards + (first?.bonusCards || 0),
        tiles: [...play.tiles, ...(first?.tiles || [])].map((t) => ({what: t.what, space: t.space})),
        addedHere: play.selfAdd, addedElsewhere: play.otherAdd, colonies: play.colonies + (first?.colonies || 0),
      };
      row.tr = {steps: play.steps, stepsDeclared: play.stepsDeclared, fromSteps: play.trFromSteps + (first?.trFromSteps || 0),
        direct: play.trDirect + (first?.trDirect || 0), directFrom: play.trDirect ? (play.trLogged ? 'log' : 'declared') : undefined,
        choice: play.globalChoiceResolved ?? (play.globalChoice ? 'unresolved' : undefined)};

      // --- the model's prediction, in a context rebuilt from the log ---------------------------------------------
      const baseCtx = {generation: gen, players: nPlayers, tags: snap.tags, production: snap.prod,
        // Stock is not in the record. The metals actually paid for this card are, and that is all the model
        // reads stock for when valuing a play (paying with metal recovers its discount to face value).
        stock: {megacredits: play.pay?.megacredits || 0, steel: play.pay?.steel || 0, titanium: play.pay?.titanium || 0},
        tr: snap.tr, steelValue: snap.steelValue, titaniumValue: snap.titaniumValue, discounts: discountsOf(snap.tableau),
        globals: snap.globals, tableau: snap.tableau, cardResources: snap.res, hand: [], cities: snap.cities, greeneries: snap.greeneries,
        coloniesCount: snap.coloniesCount, allTags: snap.allTags, venus, colonies, turmoil: false};
      const ctx = V.makeContext({...baseCtx, gensLeft: j, lastGen: L});
      const fc = forecastAt(gen);
      const ctxF = V.makeContext({...baseCtx, gensLeft: fc.g, lastGen: gen + fc.g});
      const predict = (c) => {
        try {
          const v = V.valueCard(name, c, {ignoreRequirements: true});
          const parts = Object.fromEntries(v.parts.map((x) => [x.what, x.value]));
          // Left out of the comparison: parts with no realized column (tags, the metal-payment credit, and a
          // colony part that is a trade fleet or a trade discount; a colony built is counted).
          const col = card.onPlay?.colonies;
          const fleetOnly = col && !col.buildColony;
          return {value: v.value, cost: v.cost, parts, confidence: v.confidence,
            comparable: round2(v.value - (parts.tags || 0) - (parts.pay || 0) - (fleetOnly ? parts.colony || 0 : 0))};
        } catch (e) { return {error: String(e.message || e)}; }
      };
      row.forecast = fc;
      row.pred = predict(ctx);
      row.predForecast = predict(ctxF);

      // --- realized, in the same units ---------------------------------------------------------------------------
      const U = V.unitValues(ctx, j);
      const real = {};
      const put = (key, x) => { if (Math.abs(x) > 1e-9) real[key] = (real[key] || 0) + x; };
      // A resource one card puts on another that scores it is credited once, to whichever of the two was played
      // later: that is the one whose valuation at play could see the pair (value.js credits a feeder for hosts
      // already in play, and a host for feeders already in play).
      const firstPlay = (n) => g.plays[playedBy][n]?.[0]?.index ?? Infinity;
      const creditGift = (host) => firstPlay(host) < play.index;
      const addBlock = (b, U1, f) => {
        const w = blockWorth(b, U1, creditGift);
        for (const [key, x] of Object.entries(w.parts)) put(key, x * f);
        return w;
      };
      const w0 = addBlock(play, U, 1);
      const w1 = first ? addBlock(first, pricesAt(first.gen, first.globals, snap), m(L - first.gen) / m(j)) : undefined;
      // A card scoring per resource is credited with its VP less what other cards' effects put on it: those
      // resources are credited to the cards that added them (as the model does), not twice.
      const rate = vpPerResource(name);
      if (rate > 0) {
        const gifts = g.gifted[playedBy][name] || {};
        row.resourcesFromOtherCards = gifts;
        row.resourcesFromColonies = g.fromColonies[playedBy][name] || 0;
        row.resourcesFromLaterFeeders = Object.entries(gifts).reduce((s, [feeder, n]) => s + (firstPlay(feeder) > play.index ? n : 0), 0);
        row.resourcesFromEarlierFeeders = Object.entries(gifts).reduce((s, [feeder, n]) => s + (firstPlay(feeder) < play.index ? n : 0), 0);
        // Credited elsewhere: what feeders played after this card put here, and what trades and colonies did.
        const elsewhere = row.resourcesFromColonies + Object.entries(gifts).reduce((s, [feeder, n]) => s + (firstPlay(feeder) > play.index ? n : 0), 0);
        row.vpNetOfGifts = round2(row.vp > 0 ? Math.max(0, row.vp - elsewhere * rate) : row.vp);
      }
      put('VP', (row.vpNetOfGifts ?? row.vp) * U.vp);
      if (type === 'corporation') put('M€', raw.startingMegaCredits || 0);
      row.tiles = {greeneries: w0.greeneries + (w1?.greeneries || 0), cities: w0.cities + (w1?.cities || 0), cityVp: w0.cityPoints + (w1?.cityPoints || 0),
        cityVpUnknown: w0.cityUnknown + (w1?.cityUnknown || 0), bonusValue: round2(w0.bonusValue + (w1?.bonusValue || 0))};

      // Action uses after the play.
      const uses = (g.uses[playedBy][name] || []).filter((u) => u.index > play.index);
      if (card.hasAction) {
        const byGen = {};
        let net = 0, costUnknown = 0;
        const options = {}, gained = {};
        for (const u of uses) {
          for (const unit of UNITS) {
            if (u.stock[unit]) gained[unit] = (gained[unit] || 0) + u.stock[unit];
            if (u.prod[unit]) gained[`${unit} production`] = (gained[`${unit} production`] || 0) + u.prod[unit];
          }
          if (u.cards) gained.cards = (gained.cards || 0) + u.cards;
          if (u.trFromSteps + u.trDirect) gained.TR = (gained.TR || 0) + u.trFromSteps + u.trDirect;
          byGen[u.gen] = (byGen[u.gen] || 0) + 1;
          const Uu = pricesAt(u.gen, u.globals, snap), f = m(L - u.gen) / m(j);
          const w = blockWorth(u, Uu, creditGift);
          let worth = sumValues(w.parts);
          const spend = u.optionSpend || {};
          for (const unit of UNITS) if (spend[unit] && u.stock[unit] >= 0) worth -= spend[unit] * stockPrice(Uu, unit);
          if (spend.cards) worth -= spend.cards;
          if (!card.action) costUnknown++;
          if (u.option) options[u.option] = (options[u.option] || 0) + 1;
          net += worth * f;
        }
        put('action', net);
        const gensUsed = Object.keys(byGen).map(Number);
        row.action = {uses: uses.length, usesByGeneration: byGen, generationsAvailable: j + 1, generationsUsed: gensUsed.length,
          usedWhenPlayed: gensUsed.includes(gen), laterGenerations: j, laterGenerationsUsed: gensUsed.filter((x) => x > gen).length,
          options, gained, costNotInLog: costUnknown > 0 || undefined,
          resourcesAdded: uses.reduce((s, u) => s + u.selfAdd, 0), resourcesSpent: uses.reduce((s, u) => s + u.selfSpend, 0)};
      }

      // Discounts and metal bonuses, over the project cards this player played afterwards.
      const later = myPlays.filter((b) => b.index > play.index && b.pay !== null && DB[b.card]);
      if ((card.cardDiscount || []).length > 0) {
        let total = 0, raw0 = 0;
        for (const b of later) { const off = discountOn(card.cardDiscount, DB[b.card]); raw0 += off; total += off * m(L - b.gen) / m(j); }
        put('discount', total);
        row.discount = {laterProjectCards: later.length, megacreditsOff: raw0};
      }
      for (const [key, unit] of [['steelValue', 'steel'], ['titaniumValue', 'titanium']]) {
        if (!card.onPlay?.[key]) continue;
        let total = 0, units = 0;
        for (const b of later) { const n = b.pay[unit] || 0; units += n; total += n * card.onPlay[key] * m(L - b.gen) / m(j); }
        put('metal', total);
        row.metal = {unit, unitsPaidOnLaterCards: units};
      }

      // Gains the log ties to this card by name.
      const credits = (g.explicit[playedBy][name] || []).filter((x) => x.gen >= gen);
      if (credits.length > 0) {
        let total = 0;
        const sums = {};
        for (const x of credits) {
          const Ux = pricesAt(x.gen, x.globals, snap), f = m(L - x.gen) / m(j);
          const each = x.kind === 'prod' ? Ux[x.unit + 'Prod'] ?? 0 : x.kind === 'stock' ? stockPrice(Ux, x.unit) : x.kind === 'cards' ? Ux.card : 0.7 * Ux.card;
          total += x.n * each * f;
          const label = x.kind === 'prod' ? `${x.unit} production` : x.kind === 'swap' ? 'card swaps' : x.unit;
          sums[label] = (sums[label] || 0) + x.n;
        }
        put('explicit', total);
        row.explicit = {lines: credits.length, sums};
      }
      for (const key of Object.keys(real)) real[key] = round2(real[key]);
      row.real = {parts: real, total: round2(sumValues(real))};
      row.unitPrices = {vp: round2(U.vp), tr: round2(U.tr), megacreditsProd: round2(U.megacreditsProd), card: round2(U.card)};
      rows.push(row);
    });
  }
  return {rows, parsed: g};
}

/** Per player of one game: cards kept, bought, drawn, played, sold and left in hand (all measured counts). */
export function cardFlow(rec, parsed) {
  return rec.final.players.map((p) => {
    const c = parsed.counts[p.color];
    return {game: rec.summary.name, player: p.name, color: p.color, keptAtStart: c.kept, boughtInResearch: c.bought, drawn: c.drew,
      projectCardsPlayed: c.played, sold: c.sold, inHandAtEnd: p.cardsInHandNbr ?? null};
  });
}
