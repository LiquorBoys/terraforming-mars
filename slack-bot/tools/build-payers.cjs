#!/usr/bin/env node
// Writes claude-skill/terraforming-mars/references/payers.json: every card, corporation, prelude, milestone and
// award of the expansions the league plays whose worth scales with a count its owner controls (tags of a kind,
// events, cities, greeneries, colonies, resources on a card, a production level, cards of a type), with what it
// pays per unit and when. scripts/thesis.js reads it.
//
//   node tools/build-payers.cjs            write the file and print the number of payers per count
//   node tools/build-payers.cjs --check    exit 1 if the committed file differs from what the data gives now
//
// Sources, in this order:
//   references/card-effects.json   countables in victoryPoints, onPlay, action and firstAction, and cardDiscount
//   references/card-overrides.json the same keys of a hand-written `effect`
//   references/payer-exceptions.json  reviewed by hand: triggers written in a card's class, which no data holds
//   references/ma-effects.json     milestones (threshold) and awards, by the tags they count or their description
// Run it again after card-effects.json or card-overrides.json is regenerated.
const fs = require('fs');
const path = require('path');
const REF = path.join(__dirname, '..', 'claude-skill', 'terraforming-mars', 'references');
const read = (f) => JSON.parse(fs.readFileSync(path.join(REF, f), 'utf8'));
const DB = read('card-effects.json'), OVERRIDES = read('card-overrides.json'), EXC = read('payer-exceptions.json'), MA = read('ma-effects.json');
// The expansions of the league's games (value.js FRIENDS_MODULES), and the three base cards promo replaces
// (src/server/cards/promo/PromoCardManifest.ts `cardsToRemove`).
const MODULES = ['base', 'corpera', 'promo', 'venus', 'colonies', 'prelude', 'prelude2'];
const PROMO_REMOVES = ['Deimos Down', 'Great Dam', 'Magnetic Field Generators'];
const inGame = (c) => MODULES.includes(c.module) && (c.compatibility || []).every((m) => MODULES.includes(m)) && !PROMO_REMOVES.includes(c.name);
const KIND = {automated: 'card', active: 'card', event: 'card', corporation: 'corporation', prelude: 'prelude'};
const TAG_ORDER = ['building', 'space', 'science', 'power', 'earth', 'jovian', 'venus', 'plant', 'microbe', 'animal', 'city', 'wild'];
const tagKey = (tags) => 'tag:' + [].concat(tags).filter((t) => t !== 'wild' && t !== 'clone').sort((a, b) => TAG_ORDER.indexOf(a) - TAG_ORDER.indexOf(b)).join('+');

// The count a countable reads, or undefined when it is a plain number or counts nothing a player owns.
function countOf(c) {
  if (!c || typeof c !== 'object') return undefined;
  const scope = c.others ? 'others' : c.all ? 'all' : 'own';
  const out = [];
  if (c.tag !== undefined) out.push({count: tagKey(c.tag), scope});
  if (c.cities !== undefined && c.nextToThis === undefined) out.push({count: 'cities', scope: c.all === false ? 'own' : 'all', where: c.cities.where});
  if (c.greeneries !== undefined && c.nextToThis === undefined) out.push({count: 'greeneries', scope: c.all === false ? 'own' : 'all'});
  if (c.colonies !== undefined) out.push({count: 'colonies', scope: c.all ? 'all' : 'own'});
  if (c.resourcesHere !== undefined) out.push({count: 'resources:self', scope: 'own'});
  if (c.floaters !== undefined) out.push({count: 'resources:Floater', scope: 'own'});
  if (c.eventsPlayed !== undefined) out.push({count: 'events', scope: c.all ? 'all' : 'own'});
  return out.length ? out.map((o) => ({...o, amount: c.each ?? 1, per: c.per ?? 1})) : undefined;
}

const payers = [];
const push = (card, entry) => {
  const p = {name: card.name, kind: KIND[card.type], type: card.type, cost: card.cost || 0, tags: card.tags, ...entry};
  if (p.scope === undefined) p.scope = 'own';
  // Units of its own count the payer brings when played (Terraforming Ganymede counts its own Jovian tag).
  if (p.count.startsWith('tag:') && card.type !== 'event') {
    const want = p.count.slice(4).split('+');
    const own = card.tags.filter((t) => want.includes(t)).length;
    if (own) p.own = own;
  }
  for (const k of Object.keys(p)) if (p[k] === undefined) delete p[k];
  payers.push(p);
};

// Walks one effect record: every countable under production, stock, tr, a resource count or a draw count.
function fromEffect(card, e, timing, source, spend) {
  if (!e || typeof e !== 'object') return;
  const emit = (countable, pays) => {
    for (const c of countOf(countable) || []) {
      const {amount, per, ...rest} = c;
      push(card, {...rest, timing, pays: {...pays, amount: (pays.amount ?? 1) * amount, ...(per !== 1 ? {per} : {})}, source, ...(spend ? {costPerUse: spend} : {})});
    }
  };
  for (const [r, c] of Object.entries(e.production || {})) emit(c, {unit: r + 'Prod'});
  for (const [r, c] of Object.entries(e.stock || {})) emit(c, {unit: r});
  emit(e.tr, {unit: 'tr'});
  for (const a of e.addResources || []) emit(a.count, {unit: 'resource', resource: a.type || (a.to === 'self' ? card.resourceType : undefined), to: a.to});
  if (e.drawCards) emit(e.drawCards.count, {unit: 'card'});
  for (const o of e.or || []) fromEffect(card, o, timing, source, o.spend || spend);
}

const seen = new Set();
for (const card of Object.values(DB)) {
  if (!inGame(card) || !KIND[card.type]) continue;
  const eff = OVERRIDES[card.name]?.effect || {};
  for (const [src, source] of [[card, 'data'], [eff, 'override']]) {
    // Victory points per unit: scored at the end, whenever the card was played.
    for (const c of countOf(src.victoryPoints) || []) {
      const {amount, per, ...rest} = c;
      push(card, {...rest, timing: 'end', pays: {unit: 'vp', amount, ...(per !== 1 ? {per} : {})}, source,
        ...(rest.count === 'resources:self' ? {resource: card.resourceType} : {})});
    }
    fromEffect(card, src.onPlay, 'once', source);
    fromEffect(card, src.firstAction, 'once', source);
    fromEffect(card, src.action, 'continuous', source, src.action?.spend);
    for (const d of src.cardDiscount || []) {
      if (d.tag) push(card, {count: tagKey(d.tag), timing: 'continuous', pays: {unit: 'megacredits', amount: d.amount, discount: true}, source});
    }
  }
}
// The same payer found in the extracted data and in its override counts once (the override is the fuller reading).
const key = (p) => [p.name, p.count, p.scope, p.timing, p.pays.unit, p.pays.resource || ''].join('|');
const byKey = new Map();
for (const p of payers) if (!byKey.has(key(p)) || p.source === 'override') byKey.set(key(p), p);
payers.length = 0;
payers.push(...byKey.values());
for (const p of payers) seen.add(p.name);

// Hand-reviewed triggers.
const problems = [];
for (const x of EXC.payers) {
  const card = DB[x.name];
  if (!card || !inGame(card)) { problems.push(`payer-exceptions.json names ${x.name}, which is not a card of these expansions`); continue; }
  const count = x.count.startsWith('tag:') ? tagKey(x.count.slice(4).split('+')) : x.count;
  push(card, {count, scope: x.scope || 'own', timing: x.timing, pays: x.pays, source: 'exception', note: x.note});
  seen.add(x.name);
}
// Every card with a hook that fires when a card or tag is played, and a tag named in its text, must have been
// looked at: it is a payer above or it is listed under notPayers with the reason.
const HOOK = /^(onCardPlayed|onNonCardTagAdded|onCardPlayedByAnyPlayer|onNonCardTagAddedByAnyPlayer|onTilePlaced|onColonyAddedByAnyPlayer|onResourceAdded)$/;
for (const card of Object.values(DB)) {
  if (!inGame(card) || !KIND[card.type] || !(card.hooks || []).some((h) => HOOK.test(h))) continue;
  if (!/\b(when|each time|after)\b/i.test(card.text || '')) continue;
  if (!EXC.payers.some((x) => x.name === card.name) && EXC.notPayers[card.name] === undefined) problems.push(`${card.name} has a trigger (${card.hooks.filter((h) => HOOK.test(h)).join(', ')}) and is in neither list of payer-exceptions.json: "${card.text}"`);
}

// Milestones and awards. A milestone pays 5 VP once at its threshold (8 M€ to claim, three per game); an award
// pays 5 VP to the highest count and 2 to the second at the end.
const NOT_IN_GAME = /moon|mars tags|crime|underground|delegate|party|hazard|adjacency bonus/i;
function maCount(def) {
  const d = def.description || '';
  if (def.tags && !/any one type/i.test(d) && !def.tags.includes('mars') && !def.tags.includes('crime')) {
    if (/2 Earth tags, 2 Venus tags, and 2 Jovian/i.test(d)) return undefined; // three thresholds at once
    return {count: tagKey(def.tags)};
  }
  if (NOT_IN_GAME.test(d)) return undefined;
  const tests = [
    [/event pile/i, 'events'], [/project cards in play \(not events/i, 'cards:project'], [/blue and green cards in play/i, 'cards:project'],
    [/cards with requirements/i, 'cards:requirement'], [/cost of 20 M€ or more|base cost of at least 20/i, 'cards:cost20'],
    [/base cost of at most 10/i, 'cards:cost10'], [/(?:non-negative|positive) VP/i, 'cards:vp'], [/cards with no tags/i, 'cards:notags'],
    [/automated \(green\) project cards/i, 'cards:automated'], [/active \(blue\) project cards/i, 'cards:active'],
    [/cards in (your )?hand/i, 'cards:hand'], [/different tags in play/i, 'tagTypes'],
    [/^Own \d+ city tiles|own the most cities$/i, 'cities'], [/^Own \d+ greenery tiles|most greenery tiles/i, 'greeneries'],
    [/^Have \d+ colonies/i, 'colonies'], [/Colonies and Cities combined/i, 'cities+colonies'],
    [/floater resources/i, 'resources:Floater'], [/animal and microbe resources/i, 'resources:Animal+Microbe'], [/most animal resources/i, 'resources:Animal'],
    [/most resources on cards/i, 'resources:any'],
    [/\d+ energy production/i, 'production:energy'], [/\d+ heat production/i, 'production:heat'], [/\d+ plant production|most plant production/i, 'production:plants'],
    [/\d+ M€ production|most M€ production/i, 'production:megacredits'], [/steel and titanium production|production of steel and titanium/i, 'production:steel+titanium'],
    [/energy and heat production/i, 'production:energy+heat'], [/plant and heat production/i, 'production:plants+heat'],
    [/production of steel and heat/i, 'production:steel+heat'], [/production of any resource/i, 'production:any'],
    [/combined total production/i, 'production:total'], [/production \(excluding M€\) combined/i, 'production:nonmegacredits'],
  ];
  for (const [re, count] of tests) if (re.test(d)) return {count};
  return undefined;
}
const skipped = {milestones: [], awards: []};
for (const [name, def] of Object.entries(MA.milestones || {})) {
  const c = maCount(def);
  if (!c || def.threshold === null || def.threshold === undefined) { skipped.milestones.push(name); continue; }
  payers.push({name, kind: 'milestone', count: c.count, scope: 'own', timing: 'threshold', threshold: def.threshold, pays: {unit: 'vp', amount: 5, claimCost: 8}, source: 'ma'});
}
for (const [name, def] of Object.entries(MA.awards || {})) {
  const c = maCount(def);
  if (!c) { skipped.awards.push(name); continue; }
  payers.push({name, kind: 'award', count: c.count, scope: 'own', timing: 'end', pays: {unit: 'vp', first: 5, second: 2}, source: 'ma'});
}

if (problems.length) { console.error(problems.join('\n')); process.exit(1); }

const rank = {card: 0, corporation: 1, prelude: 2, milestone: 3, award: 4};
payers.sort((a, b) => a.count.localeCompare(b.count) || rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name));
const perCount = {};
for (const p of payers) perCount[p.count] = (perCount[p.count] || 0) + 1;
const deck = Object.values(DB).filter((c) => inGame(c) && KIND[c.type] === 'card');
const out = {
  meta: {
    about: 'Generated by slack-bot/tools/build-payers.cjs from card-effects.json, card-overrides.json, payer-exceptions.json and ma-effects.json. Do not edit: change the sources and run it again.',
    modules: MODULES, removedByPromo: PROMO_REMOVES, deckSize: deck.length,
    payers: payers.length, perCount,
    fields: {
      count: 'what is counted: tag:<tag>[+<tag>] (tags in play, events excluded), events, events:space, cities, greeneries, colonies, resources:self (on the payer itself), resources:<Type>, production:<unit>, cards:<class>, tagTypes',
      scope: 'own (the owner\'s count), all (every player\'s), others',
      timing: 'once (counted when the payer is played), continuous (each unit added after it is in play, or each use of its action), end (counted at the end of the game), threshold (a milestone)',
      pays: 'per unit of the count: {unit, amount, per}; unit is a key of value.js unitValues (vp, tr, megacreditsProd, megacredits, plants, card ...) or `resource`; `per` divides (1 VP per 2)',
      own: 'units of its own count the payer adds when played',
      source: 'data (extracted from the engine), override (hand-written effect in card-overrides.json), exception (payer-exceptions.json), ma (ma-effects.json)',
    },
    skipped,
  },
  payers,
};
// One payer per line: the file is reviewed in diffs.
const text = '{\n"meta": ' + JSON.stringify(out.meta, null, 1) + ',\n"payers": [\n' + payers.map((p) => JSON.stringify(p)).join(',\n') + '\n]\n}\n';
const file = path.join(REF, 'payers.json');
if (process.argv.includes('--check')) {
  const same = fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text;
  console.log(same ? 'payers.json is current' : 'payers.json differs from what the data gives: run node tools/build-payers.cjs');
  process.exit(same ? 0 : 1);
}
fs.writeFileSync(file, text);
console.log(`${payers.length} payers written to ${path.relative(process.cwd(), file)}`);
for (const [c, n] of Object.entries(perCount)) console.log(`  ${c}: ${n}`);
