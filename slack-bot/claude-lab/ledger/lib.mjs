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
const SKILL = path.join(HERE, '..', '..', 'claude-skill', 'terraforming-mars');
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
    textGain: null, afterTile: false, lines: 0, stepsDeclared: 0};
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
  const blocks = [], plays = {}, uses = {}, explicit = {}, counts = {};
  for (const c of Object.keys(P)) { plays[c] = {}; uses[c] = {}; explicit[c] = {}; counts[c] = {kept: 0, bought: 0, drew: 0, sold: 0, played: 0}; }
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
    if (gi > 0 && per[gi - 1]) {
      checks.globals.push({gen: gi, reconstructed: {...G}, recorded: per[gi - 1]});
      Object.assign(G, {temperature: per[gi - 1].temperature, oxygen: per[gi - 1].oxygen, oceans: per[gi - 1].oceans, venus: per[gi - 1].venus});
    }
    for (const line of log[gi]) {
      const msg = line.message, d = line.data || [];
      const who = d[0]?.type === 2 ? d[0].value : null;
      const mine = cur && who === cur.player;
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
          if (['automated', 'active', 'event'].includes(card.type)) counts[who].played++;
          const e = card.onPlay;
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
      if (TRADE.test(msg)) { open(newBlock('trade', who, null, gen, blocks.length)); continue; }
      if (OTHER_ANCHOR.has(msg)) { open(newBlock('other', who, null, gen, blocks.length)); continue; }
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
          if (mine && inCard) cur.cardsBought += n; else counts[who].bought += n;
        } else if (pendingDraw[who]) {
          credit(who, pendingDraw[who].card, {kind: pendingDraw[who].kind, unit: 'cards', n}, gen);
          delete pendingDraw[who];
        } else {
          counts[who].drew += n;
          if (mine && inCard) { if (cur.afterTile) cur.bonusCards += n; else cur.cards += n; } else if (cur && inCard) unattributed.otherPlayerInCardBlock++;
        }
        continue;
      }
      if (msg === '${0} drew ${1}') { counts[who].drew += d[1].value.length; if (mine && inCard) cur.cards += d[1].value.length; continue; }
      if (msg === '${0} bought ${1}') { if (mine && inCard) cur.cardsBought += d[1].value.length; continue; }
      if (msg === '${0} kept ${1} project cards') { counts[who].kept += num(d[1].value); continue; }
      if (msg === '${0} sold ${1} patents') { counts[who].sold += num(d[1].value); continue; }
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
        if (mine && inCard) { cur.tiles.push({what, space, tr}); cur.trFromSteps += tr; cur.afterTile = true; }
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
  return {L, rules, players: P, blocks, plays, uses, explicit, counts, unattributed, checks, board};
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
