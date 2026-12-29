#!/usr/bin/env node
'use strict';
// What the league's game logs say about two things the last-generation advice assumes. Rerun it as games
// accumulate and move the weights it names by what it prints.
//
//   node tools/measure-lastgen.cjs <league-copy directory with games/*.json.gz> [--json]
//
// 1. Red Ships (value.js LIVE['Red Ships']): the board is rebuilt at every use of the action from the final board
//    and the logged tile placements; the count of cities and special tiles next to an ocean is printed beside what
//    the log says the action paid. Then that count at the start of each generation, by generations before the end.
// 2. Awards in the last generation (endgame.js AWARD_PRIOR): for the awards whose count the log can rebuild (tiles
//    on Mars and off it, colonies, tags and kinds of cards played), the count of every player at moments of the
//    last generation (its start, a quarter, half and three quarters through its log, and every funding in it) and
//    at the end. For the leader at each moment against each rival: the lead, how far the rival moved relative to
//    the leader by the end, and who finished ahead. Awards counting resources or production are not rebuilt.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const {coordinates} = require('../claude-skill/terraforming-mars/scripts/place.js');
const effects = require('../claude-skill/terraforming-mars/references/card-effects.json');

const dir = process.argv[2];
if (!dir) { console.error('usage: measure-lastgen.cjs <league-copy dir> [--json]'); process.exit(2); }
const asJson = process.argv.includes('--json');
// --board <game id> <generation> <log line>: print the Mars spaces as they stood just before that line (for fixtures).
const boardAt = process.argv.indexOf('--board');
const files = fs.readdirSync(path.join(dir, 'games')).filter((f) => f.endsWith('.json.gz')).sort();
const games = files.map((f) => JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(dir, 'games', f)))));

const text = (t) => t.message.replace(/\$\{(\d+)\}/g, (_, i) => (t.data[i] ? t.data[i].value : ''));
// src/common/TileType.ts and src/server/boards/Board.ts.
const GREENERY = 0;
const OCEANS = new Set([1, 20, 21, 22, 36, 43]); // OCEAN_TILES
const CITY = new Set([2, 3, 20, 37, 43]); // CITY_TILES
const HAZARD = new Set([23, 24, 25, 26]);
const NOT_SPECIAL = new Set([0, 1, 2, 29, 30, 31, 23, 24, 25, 26, 38, 41]); // isSpecialTile is false for these
// Cards whose city goes off Mars (a colony space): from card-effects.json, a city with a named space.
const OFF_MARS = new Set(Object.entries(effects).filter(([, c]) => c.onPlay && c.onPlay.cities && (c.onPlay.citySpace || c.onPlay.cityOn)).map(([n]) => n));

// ---------- the board at any moment ----------
function boardOf(game) {
  const spaces = game.final.game.spaces;
  const xy = coordinates(spaces);
  const maxY = Math.max(...[...xy.values()].map((c) => c.y)), mid = maxY / 2;
  const at = new Map([...xy].map(([id, c]) => [`${c.x},${c.y}`, id]));
  const nbrs = new Map();
  for (const [id, {x, y}] of xy) {
    const diag = y < mid ? [[x, y - 1], [x + 1, y - 1], [x - 1, y + 1], [x, y + 1]] :
      y === mid ? [[x, y - 1], [x + 1, y - 1], [x, y + 1], [x + 1, y + 1]] : [[x - 1, y - 1], [x, y - 1], [x, y + 1], [x + 1, y + 1]];
    nbrs.set(id, [[x - 1, y], [x + 1, y], ...diag].map(([a, b]) => at.get(`${a},${b}`)).filter(Boolean));
  }
  // When each tile went down: the last logged placement on its space (a land claim is logged as a placement
  // too, before the tile); off Mars, the n-th off-Mars city card its owner played.
  const when = new Map();
  game.log.forEach((gen, gi) => gen.forEach((t, ti) => {
    if (t.message === '${0} ${1} ${2} at ${3}' && t.data[1].value === 'placed') when.set(t.data[3].value, [gi, ti]);
  }));
  const offPlays = {};
  game.log.forEach((gen, gi) => gen.forEach((t, ti) => {
    const m = /^\$\{0\} played \$\{1\}/.test(t.message) && t.data[1] && OFF_MARS.has(t.data[1].value);
    if (m) (offPlays[t.data[0].value] = offPlays[t.data[0].value] || []).push([gi, ti]);
  }));
  const offSeen = {};
  for (const s of spaces) {
    if (s.tileType == null || xy.has(s.id)) continue;
    const k = offSeen[s.color] = (offSeen[s.color] || 0) + 1;
    when.set(s.id, (offPlays[s.color] || [])[k - 1] || [0, 0]);
  }
  const before = (w, gi, ti) => w && (w[0] < gi || (w[0] === gi && w[1] < ti));
  /** The spaces as they stood just before log line `ti` of generation index `gi` (Infinity: the end). */
  const state = (gi, ti) => spaces.map((s) => (s.tileType != null && (gi === Infinity || before(when.get(s.id), gi, ti)) ? s : {...s, tileType: undefined, color: undefined}));
  return {xy, mid, nbrs, state, onMars: (id) => xy.has(id)};
}

// ---------- award counts the board and the log can rebuild ----------
const real = (s) => s.tileType != null && !HAZARD.has(s.tileType); // Board.hasRealTile
function boardScore(name, B, sp, color) {
  const byId = new Map(sp.map((s) => [s.id, s]));
  const mine = sp.filter((s) => s.tileType != null && real(s) && s.color === color);
  const near = (s, f) => (B.nbrs.get(s.id) || []).some((id) => f(byId.get(id)));
  const isOcean = (s) => s && OCEANS.has(s.tileType);
  switch (name) {
    case 'Landlord': return mine.filter((s) => s.tileType !== 1).length;
    case 'Cultivator': return mine.filter((s) => s.tileType === GREENERY && B.onMars(s.id)).length;
    case 'Desert Settler': return mine.filter((s) => B.onMars(s.id) && B.xy.get(s.id).y > B.mid).length;
    case 'Estate Dealer': return mine.filter((s) => B.onMars(s.id) && near(s, isOcean)).length;
    case 'Tourist': return sp.filter((s) => B.onMars(s.id) && s.spaceType !== 'restricted' && !real(s) &&
      near(s, (o) => o && o.tileType != null && real(o) && o.color === color)).length;
    case 'Urbanist': return mine.filter((s) => CITY.has(s.tileType) && B.onMars(s.id))
      .reduce((t, s) => t + (B.nbrs.get(s.id) || []).filter((id) => byId.get(id).tileType === GREENERY).length, 0);
    case 'Cosmic Settler': return mine.filter((s) => CITY.has(s.tileType) && !B.onMars(s.id)).length;
    case 'Metropolist': return mine.filter((s) => CITY.has(s.tileType)).length;
    case 'Highlander': return mine.filter((s) => B.onMars(s.id) && !OCEANS.has(s.tileType) && !near(s, isOcean)).length;
    default: return undefined;
  }
}
const BOARD_AWARDS = new Set(['Landlord', 'Cultivator', 'Desert Settler', 'Estate Dealer', 'Tourist', 'Urbanist', 'Cosmic Settler', 'Metropolist', 'Highlander']);
// Awards counted from the cards a player has played: what one card adds.
const TAGS = {Scientist: ['science'], Contractor: ['building'], Venuphile: ['venus'], 'Space Baron': ['space'], Physicist: ['science', 'space'],
  Biologist: ['microbe', 'plant', 'animal'], Voyager: ['jovian'], Investor: ['earth'], Traveller: ['jovian', 'earth'], Electrician: ['power']};
const KIND = {Magnate: (c) => c.type === 'automated', 'A. Manufacturer': (c) => c.type === 'active', Promoter: (c) => c.type === 'event',
  Celebrity: (c) => c.type !== 'event' && ['automated', 'active'].includes(c.type) && c.cost >= 20,
  Incorporator: (c) => c.type !== 'event' && ['automated', 'active'].includes(c.type) && c.cost <= 10,
  Forecaster: (c) => c.type !== 'event' && (c.requirements || []).length > 0};
function cardAdds(name, card) {
  if (!card) return 0;
  if (TAGS[name]) return card.type === 'event' ? 0 : (card.tags || []).filter((t) => TAGS[name].includes(t)).length;
  if (KIND[name]) return KIND[name](card) ? 1 : 0;
  return undefined;
}
// Family of an award for the prior (endgame.js AWARD_KIND uses the same names).
const family = (name) => (name === 'Tourist' || name === 'Urbanist' ? 'adjacency' : BOARD_AWARDS.has(name) || name === 'Constructor' ? 'tiles' : TAGS[name] || KIND[name] ? 'cards' : 'other');

/** Count of `award` for `color` before log line (gi, ti), or undefined when the log cannot rebuild it. */
function countAt(game, B, award, color, gi, ti, finalScore) {
  if (BOARD_AWARDS.has(award)) return boardScore(award, B, B.state(gi, ti), color);
  const after = (fn) => {
    let n = 0;
    game.log.forEach((gen, g) => gen.forEach((t, i) => { if (g > gi || (g === gi && i >= ti)) n += fn(t); }));
    return n;
  };
  if (award === 'Constructor') {
    const tiles = boardScore('Metropolist', B, B.state(Infinity), color) - boardScore('Metropolist', B, B.state(gi, ti), color);
    const cols = after((t) => (t.message === '${0} built a colony on ${1}' && t.data[0].value === color ? 1 : 0));
    return finalScore - tiles - cols;
  }
  if (cardAdds(award, {}) === undefined && !TAGS[award] && !KIND[award]) return undefined;
  const played = after((t) => (/^\$\{0\} played \$\{1\}/.test(t.message) && t.data[0].value === color ? cardAdds(award, effects[t.data[1].value]) || 0 : 0));
  return finalScore - played;
}

// ---------- 1. Red Ships ----------
function redShips(game, B) {
  const uses = [];
  game.log.forEach((gen, gi) => gen.forEach((t, ti) => {
    if (text(t).match(/^\w+ used Red Ships action$/)) {
      const next = gen.slice(ti + 1, ti + 3).map(text).find((m) => /from Red Ships action|gained \d+megacredits/.test(m)) || '';
      const paid = Number((next.match(/gained (\d+)/) || [])[1]);
      uses.push({gen: gi + 1, board: yieldCount(B, B.state(gi, ti)), paid});
    }
  }));
  return uses;
}
function yieldCount(B, sp) {
  const byId = new Map(sp.map((s) => [s.id, s]));
  return sp.filter((s) => B.onMars(s.id) && s.tileType != null && s.tileType !== 44 && (CITY.has(s.tileType) || !NOT_SPECIAL.has(s.tileType)) &&
    (B.nbrs.get(s.id) || []).some((id) => OCEANS.has(byId.get(id).tileType))).length;
}

if (boardAt > 0) {
  const [id, gen, line] = process.argv.slice(boardAt + 1, boardAt + 4);
  const game = games.find((x) => x.summary.id === id);
  const B = boardOf(game);
  console.log(JSON.stringify(B.state(Number(gen) - 1, Number(line))));
  process.exit(0);
}
const out = {redShipsUses: [], redShipsByLeft: {}, awardRows: [], fundings: [], checks: []};
for (const game of games) {
  const B = boardOf(game), G = game.log.length;
  out.redShipsUses.push(...redShips(game, B).map((u) => ({game: game.summary.name, ...u})));
  for (let gi = 0; gi < G; gi++) {
    const left = G - 1 - gi; // generations after this one
    (out.redShipsByLeft[left] = out.redShipsByLeft[left] || []).push(yieldCount(B, B.state(gi, 0)));
  }
  // The rebuilt final counts against the server's.
  for (const a of game.final.game.awards) {
    if (!BOARD_AWARDS.has(a.name)) continue;
    for (const s of a.scores) out.checks.push({game: game.summary.name, award: a.name, color: s.color, server: s.score, rebuilt: boardScore(a.name, B, B.state(Infinity), s.color)});
  }
  // 2. The last generation.
  const gi = G - 1, gen = game.log[gi];
  const finalAt = gen.findIndex((t) => t.message === 'Final greenery placement');
  const span = finalAt > 0 ? finalAt : gen.length;
  const moments = [0, 0.25, 0.5, 0.75].map((f) => ({ti: Math.floor(f * span), at: `${f}`}));
  gen.forEach((t, ti) => { const m = text(t).match(/^(\w+) funded (.+) award$/); if (m) moments.push({ti, at: 'funding', funder: m[1], award: m[2]}); });
  for (const a of game.final.game.awards) {
    const fam = family(a.name);
    for (const mo of moments) {
      if (mo.at === 'funding' && mo.award !== a.name) continue;
      const passed = new Set(gen.slice(0, mo.ti).map(text).filter((m) => / passed$/.test(m)).map((m) => m.split(' ')[0]));
      const rows = a.scores.map((s) => ({color: s.color, end: s.score, now: countAt(game, B, a.name, s.color, gi, mo.ti, s.score), passed: passed.has(s.color)}));
      if (rows.some((r) => r.now === undefined)) {
        if (mo.at === 'funding') out.fundings.push({game: game.summary.name, award: a.name, family: fam, funder: mo.funder, rebuilt: false});
        continue;
      }
      const top = Math.max(...rows.map((r) => r.now)), leaders = rows.filter((r) => r.now === top);
      const endTop = Math.max(...rows.map((r) => r.end));
      if (mo.at === 'funding') {
        const f = rows.find((r) => r.color === mo.funder);
        out.fundings.push({game: game.summary.name, award: a.name, family: fam, funder: mo.funder, rebuilt: true, frac: +(mo.ti / span).toFixed(2),
          funderLead: f.now - Math.max(...rows.filter((r) => r !== f).map((r) => r.now)), funderNow: f.now, funderEnd: f.end,
          funderFirst: f.end === endTop, alone: rows.filter((r) => r.end === endTop).length === 1, counts: rows.map((r) => `${r.color} ${r.now}->${r.end}`).join(', ')});
      }
      if (leaders.length !== 1) continue;
      const L = leaders[0];
      for (const r of rows) {
        if (r === L) continue;
        out.awardRows.push({game: game.summary.name, award: a.name, family: fam, at: mo.at, lead: L.now - r.now, leaderGain: L.end - L.now, rivalGain: r.end - r.now,
          d: (r.end - r.now) - (L.end - L.now), rivalPassed: r.passed, overtaken: r.end > L.end, tied: r.end === L.end});
      }
    }
  }
}

// ---------- printing ----------
const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
const mean = (xs) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : NaN);
const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
if (asJson) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

const bad = out.checks.filter((c) => c.server !== c.rebuilt);
console.log(`${games.length} games. Board awards rebuilt from the final board: ${out.checks.length - bad.length} of ${out.checks.length} counts equal the server's.`);
for (const c of bad) console.log(`  differs: ${c.game} ${c.award} ${c.color}: server ${c.server}, rebuilt ${c.rebuilt}`);

console.log('\n1. Red Ships uses: board count at the use against what the log says it paid');
const known = out.redShipsUses.filter((u) => Number.isFinite(u.paid));
console.log(`  ${out.redShipsUses.length} uses, ${known.length} with the payment logged; board count = payment in ${known.filter((u) => u.board === u.paid).length}`);
for (const u of out.redShipsUses) console.log(`  ${u.game} gen ${u.gen}: board ${u.board}, paid ${Number.isFinite(u.paid) ? u.paid : '?'}`);
console.log('  cities and special tiles next to an ocean at the start of a generation, by generations after it (all games):');
for (const left of Object.keys(out.redShipsByLeft).map(Number).sort((a, b) => a - b).slice(0, 9)) {
  const xs = out.redShipsByLeft[left];
  console.log(`    ${left} after: mean ${mean(xs).toFixed(2)} (n ${xs.length}, median ${q(xs, 0.5)}, range ${Math.min(...xs)}-${Math.max(...xs)})`);
}

console.log('\n2. Award fundings in the last generation (count rebuilt at the funding: funder now -> end)');
for (const f of out.fundings) {
  console.log(`  ${f.game}: ${f.award} by ${f.funder}` + (f.rebuilt ? ` at ${f.frac} of the generation: lead ${f.funderLead}; ${f.counts}; funder ${f.funderFirst ? (f.alone ? 'first' : 'tied first') : 'not first'}` : ' (count not rebuilt from the log)'));
}
const fr = out.fundings.filter((f) => f.rebuilt);
console.log(`  funder led at funding in ${fr.filter((f) => f.funderLead > 0).length} of ${fr.length}; finished first or tied first in ${fr.filter((f) => f.funderFirst).length} of ${fr.length}`);

console.log('\n   Leader at a moment of the last generation against each rival, by family and lead (rival not yet passed):');
console.log('   family | at | lead | pairs | rival ended ahead | tied | rival gain median (max) | leader gain median (max) | d = rival gain - leader gain: median, 90th pct, max');
const fams = ['tiles', 'adjacency', 'cards'];
const buckets = [[1, 1], [2, 2], [3, 4], [5, 99]];
for (const fam of fams) {
  for (const at of ['0', '0.25', '0.5', '0.75', 'funding']) {
    for (const [lo, hi] of buckets) {
      const r = out.awardRows.filter((x) => x.family === fam && x.at === at && !x.rivalPassed && x.lead >= lo && x.lead <= hi);
      if (!r.length) continue;
      const d = r.map((x) => x.d);
      console.log(`   ${fam} | ${at} | ${lo === hi ? lo : `${lo}-${hi === 99 ? '' : hi}`} | ${r.length} | ${pct(r.filter((x) => x.overtaken).length, r.length)} | ${pct(r.filter((x) => x.tied).length, r.length)} | ` +
        `${q(r.map((x) => x.rivalGain), 0.5)} (${Math.max(...r.map((x) => x.rivalGain))}) | ${q(r.map((x) => x.leaderGain), 0.5)} (${Math.max(...r.map((x) => x.leaderGain))}) | ${q(d, 0.5)}, ${q(d, 0.9)}, ${Math.max(...d)}`);
    }
  }
}
console.log('\n   d by family, all moments of the last generation pooled (rival not yet passed): the prior AWARD_PRIOR uses');
for (const fam of fams) {
  const r = out.awardRows.filter((x) => x.family === fam && !x.rivalPassed && x.at !== 'funding');
  const games_ = new Set(r.map((x) => x.game + x.award)).size;
  const d = r.map((x) => x.d);
  const cdf = [0, 1, 2, 3, 4, 5, 6, 8, 10].map((k) => `P(d>=${k}) ${pct(d.filter((x) => x >= k).length, d.length)}`).join(', ');
  console.log(`   ${fam}: ${r.length} rows from ${games_} awards in ${new Set(r.map((x) => x.game)).size} games; ${cdf}`);
}

console.log('\n   As endgame.js AWARD_PRIOR (P(d >= k) for k = -4 .. 12; "pooled" is the three families together, used for awards the log cannot rebuild):');
for (const fam of [...fams, 'pooled']) {
  const r = out.awardRows.filter((x) => (fam === 'pooled' || x.family === fam) && !x.rivalPassed && x.at !== 'funding');
  const d = r.map((x) => x.d);
  const ge = []; for (let k = -4; k <= 12; k++) ge.push(+(d.filter((x) => x >= k).length / d.length).toFixed(2));
  console.log(`   ${fam}: {n: ${r.length}, games: ${new Set(r.map((x) => x.game)).size}, from: -4, ge: [${ge.join(', ')}]},`);
}

// 3. Award slots in the last generation: is a slot free at a moment still free at the end?
console.log('\n3. Award slots: free at a moment of the last generation, still free at its end');
for (const f of [0, 0.25, 0.5, 0.75]) {
  let open = 0, kept = 0, one = 0, oneKept = 0;
  for (const game of games) {
    const gen = game.log[game.log.length - 1];
    const before = game.log.slice(0, -1).flat().filter((t) => / funded \$\{1\} award$|funded .* award$/.test(text(t))).length;
    const finalAt = gen.findIndex((t) => t.message === 'Final greenery placement');
    const ti = Math.floor(f * (finalAt > 0 ? finalAt : gen.length));
    const atT = before + gen.slice(0, ti).filter((t) => / funded .* award$/.test(text(t))).length;
    const atEnd = before + gen.filter((t) => / funded .* award$/.test(text(t))).length;
    if (atT < 3) { open++; if (atEnd < 3) kept++; }
    if (atT === 2) { one++; if (atEnd < 3) oneKept++; }
  }
  console.log(`  at ${f}: a slot free in ${open} games, one still free at the end in ${kept} (${pct(kept, open)}); exactly one free in ${one}, still free in ${oneKept} (${pct(oneKept, one)})`);
}
