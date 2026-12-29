#!/usr/bin/env node
// Writes public/stats/card-values.json, what the Cards tab of the stats page shows: for every project card in
// the expansions the league plays, the valuation model's worth, its parts and the points it expects, for a
// player with nothing special in play at three points in a game; and, from the realized-value ledger of the
// league's own games, what each card scored and returned when it was played.
//
//   node tools/export-card-values.cjs [--ledger <ledger.jsonl>] [--check]
//
// The model half is recomputed every time. The league half needs the ledger (claude-lab/ledger/ledger.jsonl on
// branch seat-lab, rebuilt there by build-ledger.mjs from a copy of the league's records); without --ledger the
// league half already in the file is kept as it is. --check writes nothing and fails when the model half of the
// file is not what the scripts now give (tests/cardValues.spec.ts runs the same comparison).
//
// Run it after anything that changes the numbers: an upstream merge that touches cards (after regenerating
// references/card-effects.json), a change to scripts/value.js or references/card-overrides.json, and every week
// with the rebuilt ledger so the page follows the games.
const fs = require('fs');
const path = require('path');
const SKILL = path.join(__dirname, '..', 'claude-skill', 'terraforming-mars');
const V = require(path.join(SKILL, 'scripts', 'value.js'));
const db = require(path.join(SKILL, 'references', 'card-effects.json'));
const FILE = path.join(__dirname, '..', 'public', 'stats', 'card-values.json');

const STAGES = {
  early: {label: 'generation 2', ctx: () => V.neutralContext({generation: 2})},
  middle: {label: 'generation 5', ctx: () => V.neutralContext({generation: 5})},
  late: {label: 'two generations from the end', ctx: () => V.neutralContext({gensLeft: 2})},
};
const round = (n) => Math.round(n * 10) / 10;
const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
const isProject = (c) => V.FRIENDS_MODULES.includes(c.module) && ['automated', 'active', 'event'].includes(c.type);

/** How the card scores, in words: "2", "1 per 2 animals", "1 per jovian tag", "special", or '' for none. */
function vpForm(c) {
  const vp = c.victoryPoints;
  if (vp === null || vp === undefined) return '';
  if (typeof vp === 'number') return String(vp);
  if (vp === 'special') return 'special';
  const each = vp.each ?? 1, per = vp.per ?? 1, of = (what) => `${each} per ${per > 1 ? per + ' ' : ''}${what}`;
  if (vp.resourcesHere !== undefined) return of(`${(c.resourceType || 'resource').toLowerCase()}${per > 1 ? 's' : ''} here`);
  if (vp.tag !== undefined) return of(`${vp.tag} tag${per > 1 ? 's' : ''}`);
  if (vp.nextToThis !== undefined) return of(`adjacent ${vp.oceans !== undefined ? 'ocean' : vp.cities !== undefined ? 'city' : 'tile'}`);
  if (vp.cities !== undefined) return of(per > 1 ? 'cities' : 'city');
  if (vp.colonies !== undefined) return of(per > 1 ? 'colonies' : 'colony');
  return 'special';
}

/** The model half of one card: worth, net, parts and expected points at each stage. */
function modelOf(c) {
  const out = {name: c.name, cost: c.cost, type: c.type, tags: c.tags, module: c.module, text: String(c.text || '').slice(0, 320), vpForm: vpForm(c)};
  let confidence = 'high', note = '';
  for (const [key, s] of Object.entries(STAGES)) {
    const ctx = s.ctx(), v = V.valueCard(c.name, ctx), pts = V.expectedPoints(c.name, ctx);
    const parts = {};
    for (const p of v.parts) parts[p.what] = round((parts[p.what] || 0) + p.value);
    out[key] = {value: round(v.value), net: round(v.net), vp: pts.vp === undefined ? null : pts.vp, parts};
    out.vpBasis = pts.basis;
    if (v.confidence === 'low' || (v.confidence === 'med' && confidence === 'high')) confidence = v.confidence;
    if (key === 'early') note = v.note || '';
  }
  return {...out, confidence, note: note.slice(0, 400)};
}

/**
 * The league half, by card name, from ledger rows (one per card that reached a tableau): plays, the points the
 * card held at the end, when it was played, what was paid, and realized against predicted M€ at the moment of
 * play. `modelVp` is the model's expected points for a neutral player at the same timings, to set beside `vp`.
 */
function leagueOf(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!db[r.card] || !isProject(db[r.card])) continue;
    if (!by.has(r.card)) by.set(r.card, []);
    by.get(r.card).push(r);
  }
  const out = {};
  for (const [name, rs] of by) {
    const paid = rs.filter((r) => r.paid).map((r) => (r.paid.megacredits || 0) + 2 * (r.paid.steel || 0) + 3 * (r.paid.titanium || 0));
    const both = rs.filter((r) => r.pred && r.real && typeof r.pred.comparable === 'number' && typeof r.real.total === 'number');
    const expected = rs.map((r) => V.expectedPoints(name, V.neutralContext({gensLeft: r.gensAfter, players: r.game.players})).vp).filter((x) => x !== undefined);
    const acts = rs.filter((r) => r.action && r.action.laterGenerations > 0);
    out[name] = {
      plays: rs.length,
      vp: round(mean(rs.map((r) => r.vp || 0))),
      vpMax: Math.max(...rs.map((r) => r.vp || 0)),
      gen: round(mean(rs.map((r) => r.genPlayed))),
      modelVp: expected.length === rs.length ? round(mean(expected)) : null,
      paid: paid.length ? round(mean(paid)) : null,
      real: both.length ? round(mean(both.map((r) => r.real.total))) : null,
      pred: both.length ? round(mean(both.map((r) => r.pred.comparable))) : null,
      // A hand-rated card's realized figure counts only what the log shows: a lower bound.
      lowerBound: both.some((r) => r.pred.parts && r.pred.parts.rated !== undefined),
      used: acts.length ? Math.round(100 * acts.reduce((s, r) => s + r.action.laterGenerationsUsed, 0) / acts.reduce((s, r) => s + r.action.laterGenerations, 0)) / 100 : null,
    };
  }
  return out;
}

/** The whole file's content. `ledger`: {rows, games, lastGame} or undefined to keep `previous`'s league half. */
function build(ledger, previous) {
  const cards = Object.values(db).filter(isProject).map(modelOf).sort((a, b) => a.name.localeCompare(b.name));
  let league = previous && previous.league, per = {};
  if (ledger) {
    per = leagueOf(ledger.rows);
    league = {games: ledger.games, plays: Object.values(per).reduce((s, c) => s + c.plays, 0), lastGame: ledger.lastGame};
  } else if (previous) {
    for (const c of previous.cards || []) if (c.league) per[c.name] = c.league;
  }
  for (const c of cards) if (per[c.name]) c.league = per[c.name];
  const contexts = Object.fromEntries(Object.entries(STAGES).map(([k, s]) => [k, s.label]));
  const out = {contexts, ...(league ? {league} : {}), cards};
  // The date says when the numbers last changed, so a run that changes nothing leaves the file as it was.
  const {generated, ...before} = previous || {};
  return {generated: generated && JSON.stringify(before) === JSON.stringify(out) ? generated : new Date().toISOString(), ...out};
}

/** The model half alone, for comparing a file with what the scripts give now. */
const modelHalf = (file) => JSON.stringify((file.cards || []).map(({league, ...model}) => model));

function readLedger(file) {
  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const games = new Map(rows.map((r) => [r.game.id, r.game]));
  let lastGame;
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(path.dirname(file), 'ledger.meta.json'), 'utf8'));
    lastGame = meta.games.map((g) => g.endedAt).sort().pop();
  } catch { /* the meta file is optional */ }
  return {rows, games: games.size, lastGame};
}

function main(argv) {
  const at = argv.indexOf('--ledger'), ledgerFile = at >= 0 ? argv[at + 1] : undefined;
  if (at >= 0 && !ledgerFile) throw new Error('--ledger needs the path of ledger.jsonl');
  const previous = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : undefined;
  if (argv.includes('--check')) {
    if (!previous || modelHalf(previous) !== modelHalf(build(undefined, previous))) {
      console.error('card-values.json is stale: the model gives other numbers now. Run node tools/export-card-values.cjs (with --ledger when the ledger was rebuilt).');
      process.exit(1);
    }
    console.log(`card-values.json: the model half is current (${previous.cards.length} cards)`);
    return;
  }
  const out = build(ledgerFile ? readLedger(ledgerFile) : undefined, previous);
  fs.writeFileSync(FILE, JSON.stringify(out) + '\n');
  const withLeague = out.cards.filter((c) => c.league).length;
  console.log(`${out.cards.length} cards written to ${path.relative(process.cwd(), FILE)} (${Math.round(fs.statSync(FILE).size / 1024)} KB); ` +
    (ledgerFile ? `league half from ${out.league.games} games, ${out.league.plays} plays of ${withLeague} cards` :
      withLeague ? `league half kept from the previous file (${withLeague} cards; pass --ledger to refresh it)` : 'no league half (pass --ledger)'));
}

if (require.main === module) main(process.argv.slice(2));
module.exports = {build, modelHalf, leagueOf, vpForm, FILE};
