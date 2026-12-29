#!/usr/bin/env node
// Refits the pace model behind the driver's game-length forecast (scripts/clock.js `paceForecast`) from the
// league's finished games, and prints how well it forecast each game with that game left out of the fit, beside
// the steps-only table it replaced (2026-12-28) and, where seat snapshots are given, the capacity forecast.
//
//   node tools/fit-pace.mjs [directory with games.json | URL of games.json] [--write] [--snapshots <game dir>...]
//
// --write puts the fitted numbers in claude-skill/terraforming-mars/references/pace-prior.json, which is where
// the driver reads them. A <game dir> is a seat's game directory with snapshots/gen-NN-first.json.gz (the runner
// keeps them from 2026-12-27 on); the capacity forecast needs every player's production, which the league record
// does not keep for earlier generations.
//
// The model, its parameters and what each is estimated from:
//   steps closed in generation 1          = players x opening              (mean over games, per player)
//   steps closed in generation g > 1      = theta x players x growth x (g-1) (pooled over every generation but the
//                                           last, which is cut short by the end)
//   spread of a generation's steps        = overdispersion x its mean    (Pearson chi-square around each game's own theta)
//   theta, this game's pace               ~ gamma, mean 1, 1/priorGames = variance between games (moments)
//   certainAt                             = most steps left at a generation start that was always the last
//   winning score                         = winnerVpPerGeneration x generations (least squares through 0)
// Nothing in it depends on the number of players except through `players x`: the 3-player games (two, as of
// 2026-12-28) test that scaling rather than fit it. The output profiles players^alpha instead, to show how well
// the data pin it.
//
// references/pace-forecast.svg is this tool's leave-one-out table of 2026-12-28 drawn by hand (a one-off script,
// not regenerated): redraw it if the table moves.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, '..', 'claude-skill', 'terraforming-mars');
const C = createRequire(import.meta.url)(path.join(SKILL, 'scripts', 'clock.js'));
export const PRIOR_PATH = path.join(SKILL, 'references', 'pace-prior.json');

/** One finished game as the fit reads it: {id, name, players, generations, starts (steps left at the start of
 * generation g = starts[g - 1], plus one entry for the end), closed[g - 1], wgt, winner, gameOptions}. */
export function gameSteps(entry, record) {
  const fg = record.final.game, max = C.maxima(fg);
  const starts = [C.stepsLeft({temperature: -30, oxygenLevel: 0, oceans: 0}, max), ...fg.globalsPerGeneration.map((e) => C.stepsLeft(e, max))];
  return {id: entry.id, name: entry.name, players: entry.players.length, generations: entry.generations, starts,
    closed: starts.slice(1).map((s, i) => starts[i] - s), wgt: !!fg.gameOptions?.solarPhaseOption, gameOptions: fg.gameOptions,
    winner: Math.max(...entry.players.map((p) => p.vp)), meanVp: entry.players.reduce((t, p) => t + p.vp, 0) / entry.players.length};
}

/** The fitted model (the shape of pace-prior.json without its metadata). `alpha` scales players as players^alpha. */
export function fit(games, alpha = 1) {
  const eff = (g) => g.players ** alpha, solar = (g) => (g.wgt ? 1 : 0);
  let num = 0, den = 0, open = 0, openN = 0;
  for (const g of games) {
    open += g.closed[0]; openN += eff(g);
    for (let i = 1; i < g.generations - 1; i++) { num += g.closed[i] - solar(g); den += eff(g) * i; }
  }
  const growth = num / den, opening = open / openN;
  let chi = 0, dof = 0;
  const own = [];
  for (const g of games) {
    let O = 0, E = 0;
    for (let i = 1; i < g.generations - 1; i++) { O += g.closed[i] - solar(g); E += eff(g) * growth * i; }
    if (E <= 0) continue;
    const theta = O / E; own.push({theta, E});
    for (let i = 1; i < g.generations - 1; i++) { const mu = theta * eff(g) * growth * i; chi += (g.closed[i] - solar(g) - mu) ** 2 / mu; dof++; }
    dof--; // each game's theta
  }
  const overdispersion = chi / dof;
  const between = own.reduce((t, x) => t + (x.theta - 1) ** 2 - overdispersion / x.E, 0) / own.length;
  const priorGames = between > 0 ? 1 / between : 1000; // no spread beyond the counting noise: the league's pace for everyone
  // Every generation start at or below certainAt steps was the last.
  const starts = games.flatMap((g) => g.starts.slice(0, g.generations).map((s, i) => ({s, last: i === g.generations - 1})));
  const certainAt = Math.min(...starts.filter((x) => !x.last).map((x) => x.s)) - 1;
  const certainCount = starts.filter((x) => x.s <= certainAt).length;
  const sgg = games.reduce((t, g) => t + g.generations ** 2, 0);
  const winnerVpPerGeneration = games.reduce((t, g) => t + g.winner * g.generations, 0) / sgg;
  const winnerVpSd = Math.sqrt(games.reduce((t, g) => t + (g.winner - winnerVpPerGeneration * g.generations) ** 2, 0) / (games.length - 1));
  const counts = games.map((g) => g.players).sort((a, b) => a - b);
  return {growth, opening, overdispersion, priorGames, certainAt, certainCount,
    certainText: `all ${certainCount} times in the league, that generation was the last`,
    usualPlayers: counts[Math.floor(counts.length / 2)], winnerVpPerGeneration, winnerVpSd, alpha};
}

// The forecast this replaced (clock.js until 2026-12-28): generations left on steps left at the generation start.
const OLD_ROWS = [[4, 1], [8, 1.15], [12, 1.9], [16, 2.15], [22, 3], [28, 4.2]];
export function oldForecast(generation, steps) {
  const row = OLD_ROWS.find(([upTo]) => steps <= upTo);
  const left = row ? row[1] : Math.max(4, 3.57 + 0.116 * steps - 0.382 * generation);
  return {left, lastGen: Math.round(generation + left - 1)};
}

/** The forecast at the start of generation `gen` of finished game `g`, from model `m`. */
export function forecastAt(g, gen, m) {
  const starts = {};
  for (let k = 1; k <= gen; k++) starts[k] = g.starts[k - 1];
  return C.paceForecast({players: g.players ** (m.alpha ?? 1), generation: gen, stepsAtStart: g.starts[gen - 1], starts, wgt: g.wgt}, m);
}

/** Every generation start of every game, forecast with that game left out of the fit. */
export function leaveOneOut(games, opts = {}) {
  const rows = [];
  games.forEach((g, j) => {
    const m = {...fit(games.filter((_, i) => i !== j), opts.alpha ?? 1), ...(opts.override || {})};
    for (let gen = 1; gen <= g.generations; gen++) {
      const f = forecastAt(g, gen, m), o = oldForecast(gen, g.starts[gen - 1]);
      rows.push({game: g.name, players: g.players, gen, toEnd: g.generations - gen, ended: g.generations, last: gen === g.generations,
        median: f.lastGen, mean: f.expectedLastGen, pLast: f.pLast, pEnded: f.dist[g.generations - gen] ?? 0, old: o.lastGen, oldLeft: o.left});
    }
  });
  return rows;
}

/** The capacity forecast ("likely") at each generation's first snapshot of a seat's game directory: {name, byGen}. */
export function capacityForecasts(dir) {
  const snaps = path.join(dir, 'snapshots'), byGen = {};
  let name;
  for (const f of fs.readdirSync(snaps).filter((x) => /^gen-\d+-first\.json\.gz$/.test(x)).sort()) {
    const spec = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(snaps, f)))).spec;
    name = spec.game.name;
    const text = C.clock({v: {game: spec.game, players: spec.players, thisPlayer: spec.players[0]}});
    const m = /\| likely (\S+)/.exec(text);
    byGen[spec.game.generation] = m && /^\d+$/.test(m[1]) ? Number(m[1]) : spec.game.generation + 12; // '>+12': counted as +12, the least it says
  }
  return {name, byGen};
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const f2 = (x) => (x === undefined || Number.isNaN(x) ? '   - ' : x.toFixed(2).padStart(5));
const sg = (x) => (x === undefined || Number.isNaN(x) ? '   - ' : `${x >= 0 ? '+' : ''}${x.toFixed(2)}`.padStart(5));

export function validationTable(rows, capacity = []) {
  const cap = new Map();
  for (const c of capacity) for (const [gen, v] of Object.entries(c.byGen)) cap.set(`${c.name}|${gen}`, v);
  const L = ['generations before the end | players | starts | MAE old  new  (bias old  new) | capacity MAE (starts)'];
  const groups = [...[0, 1, 2, 3, 4, 5, 6].map((k) => [String(k), (r) => r.toEnd === k]), ['7+', (r) => r.toEnd >= 7], ['all', () => true]];
  const summary = {}, capErr = rows.filter((x) => cap.has(`${x.game}|${x.gen}`)).map((x) => cap.get(`${x.game}|${x.gen}`) - x.ended);
  if (capErr.length) summary.capacity = {starts: capErr.length, mae: +mean(capErr.map(Math.abs)).toFixed(2), bias: +mean(capErr).toFixed(2), games: capacity.map((c) => c.name)};
  for (const [label, pick] of groups) {
    for (const n of [3, 4, 5, 'all']) {
      const r = rows.filter((x) => pick(x) && (n === 'all' || x.players === n));
      if (!r.length) continue;
      const c = r.filter((x) => cap.has(`${x.game}|${x.gen}`)).map((x) => cap.get(`${x.game}|${x.gen}`) - x.ended);
      const s = {n: r.length, old: mean(r.map((x) => Math.abs(x.old - x.ended))), new: mean(r.map((x) => Math.abs(x.median - x.ended))),
        oldBias: mean(r.map((x) => x.old - x.ended)), newBias: mean(r.map((x) => x.median - x.ended))};
      if (label === 'all') summary[n] = {starts: s.n, maeOld: +s.old.toFixed(2), maeNew: +s.new.toFixed(2), biasOld: +s.oldBias.toFixed(2), biasNew: +s.newBias.toFixed(2)};
      L.push(`${label.padStart(26)} | ${String(n).padStart(7)} | ${String(r.length).padStart(6)} | ${f2(s.old)} ${f2(s.new)}  (${sg(s.oldBias)} ${sg(s.newBias)}) | ${c.length ? `${f2(mean(c.map(Math.abs)))} (${c.length}, bias ${sg(mean(c))})` : '-'}`);
    }
  }
  return {text: L.join('\n'), summary};
}

/** Chance given to "this generation is the last" against what happened, and the mean log score of the end. */
export function calibration(rows) {
  const L = ['chance this generation is the last | starts | mean chance | was the last'];
  for (const [lo, hi] of [[0, 0.05], [0.05, 0.3], [0.3, 0.7], [0.7, 0.95], [0.95, 1.01]]) {
    const r = rows.filter((x) => x.pLast >= lo && x.pLast < hi);
    if (r.length) L.push(`${`${lo}-${Math.min(1, hi)}`.padStart(34)} | ${String(r.length).padStart(6)} | ${f2(mean(r.map((x) => x.pLast)))}       | ${r.filter((x) => x.last).length}`);
  }
  const brier = mean(rows.map((x) => (x.pLast - Number(x.last)) ** 2));
  const brierOld = mean(rows.map((x) => (Number(x.oldLeft < 1.5) - Number(x.last)) ** 2));
  const logScore = mean(rows.map((x) => Math.log(Math.max(1e-4, x.pEnded))));
  L.push(`Brier score of "this is the last": new ${brier.toFixed(3)}, old (its last-generation call, 0 or 1) ${brierOld.toFixed(3)}; mean log chance of the real end ${logScore.toFixed(2)}`);
  return {text: L.join('\n'), brier, brierOld, logScore};
}

export function readLeague(src) {
  const games = JSON.parse(fs.readFileSync(path.join(src, 'games.json'), 'utf8'));
  return games.map((e) => gameSteps(e, JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(src, 'games', `${e.id}.json.gz`))))));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const si = args.indexOf('--snapshots');
  const snapDirs = si >= 0 ? args.slice(si + 1).filter((a) => !a.startsWith('--')) : [];
  const src = args.find((a, i) => !a.startsWith('--') && (si < 0 || i < si));
  if (!src) { console.error('usage: node tools/fit-pace.mjs <directory with games.json and games/> [--write] [--snapshots <game dir>...]'); process.exit(2); }
  const games = readLeague(src);
  const m = fit(games);
  const byPlayers = {};
  for (const g of games) byPlayers[g.players] = (byPlayers[g.players] || 0) + 1;
  console.log(`${games.length} games (${Object.entries(byPlayers).map(([n, k]) => `${k} with ${n} players`).join(', ')})`);
  console.log(`steps closed a generation: generation 1 ${m.opening.toFixed(3)} x players; generation g ${m.growth.toFixed(4)} x players x (g-1) x pace` +
    ` | spread ${m.overdispersion.toFixed(2)} x mean | pace between games sd ${(1 / Math.sqrt(m.priorGames)).toFixed(3)} (prior strength ${m.priorGames.toFixed(1)})` +
    ` | certain at ${m.certainAt} steps (${m.certainCount} starts) | winner ${m.winnerVpPerGeneration.toFixed(2)} VP a generation, sd ${m.winnerVpSd.toFixed(1)}`);
  for (const n of Object.keys(byPlayers)) {
    const sub = games.filter((g) => g.players === Number(n));
    console.log(`  ${n} players alone: growth ${fit(sub).growth.toFixed(4)}, opening ${fit(sub).opening.toFixed(2)}; lengths ${sub.map((g) => g.generations).join(' ')}; winners ${sub.map((g) => g.winner).join(' ')}`);
  }
  const capacity = snapDirs.map(capacityForecasts);
  const rows = leaveOneOut(games);
  const table = validationTable(rows, capacity), cal = calibration(rows);
  console.log('\nLEAVE-ONE-GAME-OUT: forecast of the last generation made at the start of each generation, minus the real one');
  console.log('(old: the steps-only table, fitted to 14 of these games, so in-sample for them; new: the median of the pace forecast)');
  console.log(table.text);
  console.log('\n' + cal.text);
  console.log('\nHOW WELL THE DATA PIN THE PLAYER SCALING (closing ~ players^alpha; 1 is the mechanism and what ships):');
  for (const alpha of [0, 0.5, 0.75, 1, 1.25, 1.5]) {
    const r = leaveOneOut(games, {alpha});
    console.log(`  alpha ${alpha.toFixed(2)}: MAE ${mean(r.map((x) => Math.abs(x.median - x.ended))).toFixed(3)}, 3-player MAE ${mean(r.filter((x) => x.players === 3).map((x) => Math.abs(x.median - x.ended))).toFixed(2)}, mean log chance of the real end ${mean(r.map((x) => Math.log(Math.max(1e-4, x.pEnded)))).toFixed(3)}`);
  }
  const still = leaveOneOut(games, {override: {priorGames: 1e9}});
  console.log(`  the league's pace alone, no updating on the game's own: MAE ${mean(still.map((x) => Math.abs(x.median - x.ended))).toFixed(3)}, log ${mean(still.map((x) => Math.log(Math.max(1e-4, x.pEnded)))).toFixed(3)}`);
  for (const c of capacity) {
    const g = games.find((x) => x.name === c.name);
    if (!g) continue;
    console.log(`\n${g.name} (${g.players} players, ended in ${g.generations}): gen: new median (chance last) | old | capacity`);
    console.log('  ' + rows.filter((x) => x.game === g.name).map((x) => `${x.gen}: ${x.median} (${Math.round(100 * x.pLast)}%) | ${x.old} | ${c.byGen[x.gen] ?? '-'}`).join('\n  '));
  }
  if (args.includes('--write')) {
    const out = {asOf: new Date().toLocaleDateString('sv'), games: games.length, gamesByPlayers: byPlayers,
      ...Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'number' && !Number.isInteger(v) ? Number(v.toFixed(4)) : v])),
      // The games themselves, so that a test can check these numbers are their fit (tests/skillPace.spec.ts).
      league: games.map((g) => ({id: g.id, name: g.name, players: g.players, generations: g.generations, starts: g.starts, closed: g.closed, wgt: g.wgt, winner: g.winner})),
      validation: {leaveOneOut: Object.fromEntries(Object.entries(table.summary).filter(([k]) => k !== 'capacity')), ...(table.summary.capacity ? {capacity: table.summary.capacity} : {}), brier: Number(cal.brier.toFixed(3)), brierOld: Number(cal.brierOld.toFixed(3))}};
    delete out.alpha;
    // One line per game and per array of numbers.
    const text = JSON.stringify(out, null, 1).replace(/\[\s*(-?[\d.]+(?:,\s*-?[\d.]+)*)\s*\]/g, (_, xs) => `[${xs.split(/,\s*/).join(', ')}]`)
      .replace(/\{\n\s*"id"[^{}]*\}/g, (x) => x.replace(/\n\s*/g, ' '));
    fs.writeFileSync(PRIOR_PATH, text + '\n');
    console.log(`\nwrote ${path.relative(process.cwd(), PRIOR_PATH)}`);
  }
}
