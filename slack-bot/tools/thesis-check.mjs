#!/usr/bin/env node
// Runs scripts/thesis.js on the positions the Claude seat actually faced in its recorded games, and sets each
// forecast beside how the count ended. It is how references/THESIS.md got its "checked on real positions" table.
//
//   node tools/thesis-check.mjs [--lab ~/tm-claude-spike/lab] [--game dense-plasma-source] [--lines] [--json out.json]
//                               [--forecasts out.jsonl]   the records the driver would have logged, for score-forecasts.mjs
//
// It needs the lab checkout (branch seat-lab) for two readers it does not copy: claude-lab/priors/build-priors.mjs
// (`readLeague`, `readSeats`, `transcriptEvents`: the packs the seat was shown, from its transcripts) and
// claude-lab/ledger/lib.mjs (`parseGame`: each player's tags, TR and production before every card they played).
//
// A position is rebuilt, not replayed, so some of it is assumed and the output says so:
//   - cash at a draft is one income (TR + M€ production): what was left over from the generation before is unknown
//   - a player's TR, production and tableau are those before the first card they played in that generation
//   - the hand is what the seat bought earlier and had not yet played (cards drawn by effects are missing)
//   - milestones and awards are those claimed in earlier generations
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require_ = createRequire(import.meta.url);
const SKILL = path.join(HERE, '..', 'claude-skill', 'terraforming-mars');
const T = require_(path.join(SKILL, 'scripts', 'thesis.js'));
const CLOCK = require_(path.join(SKILL, 'scripts', 'clock.js'));
const DB = require_(path.join(SKILL, 'references', 'card-effects.json'));

const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i >= 0 ? process.argv[i + 1] : fallback; };
const LAB = arg('--lab', path.join(os.homedir(), 'tm-claude-spike', 'lab'));
const only = arg('--game');
const P = await import(path.join(LAB, 'branch', 'slack-bot', 'claude-lab', 'priors', 'build-priors.mjs'));
const L = await import(path.join(LAB, 'branch', 'slack-bot', 'claude-lab', 'ledger', 'lib.mjs'));

const recs = P.readLeague(path.join(LAB, 'league-copy'));
const seats = P.readSeats(path.join(LAB, 'games'), recs).filter((s) => !only || s.slug === only);

// What the transcript says about the opening: the corporations and preludes on offer and what the seat took.
function openingOf(slug) {
  const logs = path.join(LAB, 'games', slug, 'logs');
  const events = fs.readdirSync(logs).filter((f) => /^run-\d+\.jsonl$/.test(f)).sort().flatMap((f) => P.transcriptEvents(path.join(logs, f)));
  const out = {corporations: [], preludes: [], taken: null};
  for (const e of events) {
    if (e.kind === 'command') {
      const m = /\binitial\s+'(\{[^']*\})'/.exec(e.text);
      if (m && !out.taken) { try { out.taken = JSON.parse(m[1]); } catch { /* not the command */ } }
      continue;
    }
    const lines = e.text.split('\n');
    lines.forEach((line, i) => {
      for (const [key, re, tag] of [['corporations', /"Select corporation"/, /^\s+- (.+?) \(corporation\)/], ['preludes', /"Select \d+ Prelude cards?"/, /^\s+- (.+?) \(prelude\)/]]) {
        if (!re.test(line) || out[key].length) continue;
        for (let j = i + 1; j < lines.length; j++) {
          const m = tag.exec(lines[j]);
          if (m) out[key].push(m[1]);
          else if (!/^\s+(»|MODEL|\()/.test(lines[j])) break;
        }
      }
    });
  }
  return out;
}

const blank = (p) => ({color: p.color, name: p.name, terraformRating: 20, megacredits: 0, megacreditProduction: 0, steel: 0, steelProduction: 0, steelValue: 2,
  titanium: 0, titaniumProduction: 0, titaniumValue: 3, plants: 0, plantProduction: 0, energy: 0, energyProduction: 0, heat: 0, heatProduction: 0,
  tableau: [], tags: {}, cardsInHandNbr: 0, citiesCount: 0, coloniesCount: 0, fleetSize: 1, cardCost: 3, cardDiscount: 0});

// The view the seat had at the start of generation `gen` (1: the opening), rebuilt from the record.
function viewAt(seat, parsed, claims, opening, gen, pack) {
  const rec = seat.rec, fin = rec.final;
  const per = fin.game.globalsPerGeneration || [];
  const g0 = gen > 1 && per[gen - 2] ? per[gen - 2] : {temperature: -30, oxygen: 0, oceans: 0, venus: 0};
  const before = (color) => parsed.blocks.find((b) => b.player === color && b.snap && b.gen >= gen)?.snap ?? parsed.blocks.filter((b) => b.player === color && b.snap).pop()?.snap;
  const players = fin.players.map((p) => {
    const o = blank(p);
    if (gen === 1) return o;
    const snap = before(p.color);
    if (!snap) return o;
    const events = snap.tableau.filter((n) => DB[n]?.type === 'event').length;
    Object.assign(o, {terraformRating: snap.tr, megacreditProduction: snap.prod.megacredits, steelProduction: snap.prod.steel, titaniumProduction: snap.prod.titanium,
      plantProduction: snap.prod.plants, energyProduction: snap.prod.energy, heatProduction: snap.prod.heat, steelValue: snap.steelValue, titaniumValue: snap.titaniumValue,
      megacredits: snap.tr + snap.prod.megacredits, tableau: snap.tableau.map((name) => ({name, resources: snap.res?.[name] || 0})), tags: {...snap.tags, event: events},
      citiesCount: snap.cities?.mine ?? 0, coloniesCount: snap.coloniesCount?.mine ?? 0});
    return o;
  });
  const me = players.find((p) => p.color === seat.color);
  const claimed = (kind) => new Map(claims.filter((c) => c.kind === kind && c.gen < gen).map((c) => [c.name, c.color]));
  const ms = claimed('milestone'), aw = claimed('award');
  const game = {generation: gen, phase: gen === 1 ? 'research' : 'drafting', temperature: g0.temperature, oxygenLevel: g0.oxygen, oceans: g0.oceans, venusScaleLevel: g0.venus ?? 0,
    deckSize: 300, discardPileSize: 0, spectatorId: fin.game.spectatorId, name: rec.summary.name, step: gen, gameOptions: fin.game.gameOptions, spaces: [], colonies: [], passedPlayers: [],
    milestones: fin.game.milestones.map((m) => ({name: m.name, scores: [], ...(ms.has(m.name) ? {color: ms.get(m.name)} : {})})),
    awards: fin.game.awards.map((a) => ({name: a.name, scores: [], ...(aw.has(a.name) ? {color: aw.get(a.name)} : {})}))};
  game.stepsAtGenerationStart = CLOCK.stepsLeft(game);
  const view = {game, players, thisPlayer: me, cardsInHand: [], dealtProjectCards: [], dealtCorporationCards: [], dealtPreludeCards: [], draftedCards: [], pickedCorporationCard: []};
  // Everything the seat had seen in drafts before this one.
  const seen = [...(seat.initial || [])];
  seat.drafts.slice(0, Math.max(0, gen - 2)).forEach((d) => { for (const k of d.packs) seen.push(...k.cards); seen.push(...(d.purchase || [])); });
  if (gen === 1) {
    view.dealtProjectCards = (seat.initial || []).map((name) => ({name}));
    view.dealtCorporationCards = opening.corporations.map((name) => ({name}));
    view.dealtPreludeCards = opening.preludes.map((name) => ({name}));
    view.waitingFor = {type: 'initialCards', title: ' ', options: []};
  } else {
    const played = new Set(me.tableau.map((c) => c.name));
    const bought = [...(opening.taken?.projects || [])];
    seat.drafts.slice(0, gen - 2).forEach((d) => bought.push(...(d.bought || [])));
    view.cardsInHand = bought.filter((n) => !played.has(n)).map((name) => ({name}));
    me.cardsInHandNbr = view.cardsInHand.length;
    view.waitingFor = {type: 'card', title: `Select a card to keep and pass the rest to ${pack.to}`, cards: pack.cards.map((name) => ({name}))};
  }
  return {view, seen};
}

const finalView = (rec, color) => ({game: rec.final.game, players: rec.final.players, thisPlayer: rec.final.players.find((p) => p.color === color)});
const round = (x) => Math.round(x * 100) / 100;

const rows = [], rivalRows = [], text = [], records = [];
for (const seat of seats) {
  const rec = seat.rec;
  const parsed = L.parseGame(rec);
  const claims = P.claimsOf(rec);
  const opening = openingOf(seat.slug);
  const corp = rec.summary.players.find((p) => p.color === seat.color)?.corps?.[0];
  text.push(`\n== ${rec.summary.name}: ${rec.summary.players.length} players, ${rec.summary.generations} generations; the seat is ${seat.color} (${corp})`);
  for (let gen = 1; gen <= rec.summary.generations; gen++) {
    const draft = gen > 1 ? seat.drafts[gen - 2] : null;
    if (gen > 1 && (!draft || !draft.packs.length)) continue;
    const pack = draft ? draft.packs[0] : null;
    let made;
    try { made = viewAt(seat, parsed, claims, opening, gen, pack); } catch (e) { text.push(`  generation ${gen}: could not rebuild the position (${e.message})`); continue; }
    const context = gen === 1 ? {kind: 'opening', seen: made.seen} : {kind: 'draft', pack: pack.cards, receiver: pack.to, seen: made.seen};
    let t, report;
    try { t = T.thesisFor(made.view, context); report = T.thesisReport(made.view, context); } catch (e) { text.push(`  generation ${gen}: thesis.js threw (${e.message})`); continue; }
    if (process.argv.includes('--lines') || gen === 1) for (const line of report.lines) text.push(`  g${gen} ${line}`);
    records.push(...report.records);
    for (const x of t.theses) {
      const cards = x.payers.filter((r) => r.kind !== 'milestone' && r.kind !== 'award');
      if (!cards.length) continue;
      const actual = T.currentCount(finalView(rec, seat.color), x.count, seat.color);
      const others = rec.final.players.filter((p) => p.color !== seat.color).map((p) => T.currentCount(finalView(rec, p.color), x.count, p.color));
      rows.push({game: seat.slug, players: rec.summary.players.length, length: rec.summary.generations, generation: gen, count: x.count,
        payers: cards.map((r) => `${r.name} (${r.where})`), now: x.now, held: x.forecast.held.units, pursue: x.forecast.pursue.mean, baseline: x.forecast.baseline.mean,
        binds: x.forecast.binds, gensLeft: round(x.forecast.gensLeft), actual, others, delta: x.net.delta,
        pAtLeastActual: actual <= 10 ? x.forecast.pursue.atLeast[actual] : null});
    }
    for (const r of t.rivals) {
      const actual = T.currentCount(finalView(rec, r.color), r.count, r.color);
      rivalRows.push({game: seat.slug, generation: gen, color: r.color, count: r.count, payers: r.payers.map((p) => p.name), now: r.now, pursue: r.expect, baseline: r.baseline, actual, perUnit: r.perUnit});
    }
  }
}

// One line per forecast: what was forecast, and how it ended.
const fmt = (r) => `  ${r.game.padEnd(24)} g${String(r.generation).padEnd(2)} ${r.count.padEnd(22)} now ${String(r.now).padStart(2)}${r.held ? ` +${r.held} held` : '        '.slice(0, 8)}  pursued ${String(r.pursue).padStart(5)}  not ${String(r.baseline).padStart(5)}  ended ${String(r.actual).padStart(2)}  others ${r.others.join(',')}  [${r.binds}]  ${r.payers.join(', ')}`;
const stats = (list, key) => {
  if (!list.length) return 'n 0';
  const err = list.map((r) => r[key] - r.actual);
  const mean = err.reduce((a, b) => a + b, 0) / err.length, mae = err.reduce((a, b) => a + Math.abs(b), 0) / err.length;
  return `mean error ${mean >= 0 ? '+' : ''}${mean.toFixed(2)}, mean absolute error ${mae.toFixed(2)} (n ${list.length})`;
};
console.log(text.join('\n'));
console.log('\n== Own counts with a payer in reach: forecast against the count at the end');
for (const r of rows.filter((x) => x.count.startsWith('tag:') || x.count === 'events' || x.count === 'cities' || x.count === 'colonies')) console.log(fmt(r));
const tagRows = rows.filter((r) => r.count.startsWith('tag:') && !r.count.includes('+'));
console.log('\n== Single-tag counts, forecast minus outcome');
for (const [label, list] of [['opening', tagRows.filter((r) => r.generation === 1)], ['generations 2 to 4', tagRows.filter((r) => r.generation >= 2 && r.generation <= 4)], ['generation 5 on', tagRows.filter((r) => r.generation >= 5)], ['all', tagRows]]) {
  console.log(`  ${label.padEnd(20)} if pursued: ${stats(list, 'pursue')}; if not: ${stats(list, 'baseline')}`);
}
const tagRivals = rivalRows.filter((r) => r.count.startsWith('tag:') && !r.count.includes('+'));
console.log('\n== Rivals with a payer in play (single tags), forecast minus outcome');
for (const [label, list] of [['generations 2 to 4', tagRivals.filter((r) => r.generation <= 4)], ['generation 5 on', tagRivals.filter((r) => r.generation >= 5)], ['all', tagRivals]]) {
  console.log(`  ${label.padEnd(20)} if pursued: ${stats(list, 'pursue')}; if not: ${stats(list, 'baseline')}`);
}
const out = arg('--json');
if (out) fs.writeFileSync(out, JSON.stringify({rows, rivalRows}, null, 1));
const log = arg('--forecasts');
if (log) fs.writeFileSync(log, T.newRecords('', records).map((r) => JSON.stringify(r)).join('\n') + '\n');
