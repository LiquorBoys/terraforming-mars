#!/usr/bin/env node
// Scores the count forecasts a seat was shown during a game against how the game ended.
//
//   node tools/score-forecasts.mjs <league record .json or .json.gz> <forecasts.jsonl> [--json]
//
// The driver appends one record to <cache>/forecasts.jsonl for every forecast it prints (scripts/thesis.js
// `forecastRecord`): the count, whose it is, the generation, the forecast if pursued and if not, which limit
// bound, and what was assumed. The league record (claude-runner/league.mjs: {summary, log, final}) holds every
// player's end state. This prints, per count and generation, forecast against outcome, and the mean error of each
// forecast. Whether a line was in fact pursued is not something either file knows: both errors are printed, and
// the reader (or the audit) says which applies.
import fs from 'node:fs';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';
import path from 'node:path';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const T = createRequire(import.meta.url)(path.join(HERE, '..', 'claude-skill', 'terraforming-mars', 'scripts', 'thesis.js'));

export function readRecord(file) {
  const raw = fs.readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw);
}
/** The records of a forecasts.jsonl text, one per key (the last written wins); lines that do not parse are skipped. */
export function readForecasts(text) {
  const byKey = new Map();
  for (const line of String(text).split('\n')) {
    if (!line.trim()) continue;
    let r;
    try { r = JSON.parse(line); } catch { continue; }
    if (r && r.count && r.pursue) byKey.set(r.key ?? `${r.game}|${r.color}|${r.count}|g${r.generation}|${r.kind}|${r.step}`, r);
  }
  return [...byKey.values()];
}

const KIND_ORDER = {opening: 0, draft: 1, research: 2, action: 3};
/**
 * Every forecast of this game beside the outcome: {rows, summary, skipped}. A row: {count, color, player, own
 * (the forecast is about the seat itself), generation, kind, now, pursued, baseline, ended, errorPursued,
 * errorBaseline, pAtLeastEnded (the chance the pursued forecast gave to ending at least this high), binds,
 * assumed (number of assumptions behind it)}. `summary` groups by count and by own / rival.
 */
export function score(record, forecasts) {
  const fin = record.final;
  const ids = new Set([fin.game.spectatorId, fin.game.id, record.summary?.id, record.summary?.name, fin.game.name].filter(Boolean));
  const mine = forecasts.filter((f) => ids.has(f.game) || ids.has(f.name));
  const view = (color) => ({game: fin.game, players: fin.players, thisPlayer: fin.players.find((p) => p.color === color)});
  const rows = [];
  for (const f of mine) {
    if (!fin.players.some((p) => p.color === f.color)) continue;
    const ended = T.currentCount(view(f.color), f.count, f.color);
    rows.push({count: f.count, color: f.color, player: f.player, own: f.color === f.viewer, generation: f.generation, kind: f.kind, now: f.now,
      pursued: f.pursue.mean, baseline: f.baseline.mean, ended, errorPursued: round(f.pursue.mean - ended), errorBaseline: round(f.baseline.mean - ended),
      pAtLeastEnded: ended <= 10 ? f.pursue.atLeast?.[ended] ?? null : null, binds: f.limits?.binds ?? '-', assumed: (f.assumptions || []).length});
  }
  rows.sort((a, b) => a.count.localeCompare(b.count) || Number(b.own) - Number(a.own) || a.color.localeCompare(b.color) || a.generation - b.generation || (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9));
  const groups = new Map();
  for (const r of rows) {
    const key = `${r.count}|${r.own ? 'own' : 'rival'}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  }
  const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const summary = [...groups].map(([key, list]) => ({count: key.split('|')[0], whose: key.split('|')[1], n: list.length,
    meanErrorPursued: round(mean(list.map((r) => r.errorPursued))), meanAbsErrorPursued: round(mean(list.map((r) => Math.abs(r.errorPursued)))),
    meanErrorBaseline: round(mean(list.map((r) => r.errorBaseline))), meanAbsErrorBaseline: round(mean(list.map((r) => Math.abs(r.errorBaseline))))}));
  return {rows, summary, skipped: forecasts.length - mine.length};
}
const round = (x) => Math.round(x * 100) / 100;

export function format({rows, summary, skipped}, name = '') {
  const L = [];
  const sg = (x) => `${x >= 0 ? '+' : ''}${x.toFixed(2)}`;
  L.push(`FORECASTS AGAINST OUTCOME${name ? `: ${name}` : ''} (${rows.length} forecasts${skipped ? `; ${skipped} in the file are for other games` : ''})`);
  L.push('count                  whose          gen kind      now  pursued    not  ended  err(pursued)  err(not)  P(>=ended)  binds');
  for (const r of rows) {
    L.push(`${r.count.padEnd(22)} ${(r.own ? 'own' : `${r.color}`).padEnd(14)} ${String(r.generation).padStart(3)} ${r.kind.padEnd(8)} ${String(r.now).padStart(4)}  ${r.pursued.toFixed(2).padStart(7)} ${r.baseline.toFixed(2).padStart(6)}  ${String(r.ended).padStart(5)}  ${sg(r.errorPursued).padStart(12)}  ${sg(r.errorBaseline).padStart(8)}  ${(r.pAtLeastEnded === null ? '-' : r.pAtLeastEnded.toFixed(2)).padStart(10)}  ${r.binds}`);
  }
  L.push('');
  L.push('MEAN ERROR PER COUNT (forecast minus outcome; the forecasts of one count are not independent of each other)');
  for (const s of summary) {
    L.push(`${s.count.padEnd(22)} ${s.whose.padEnd(6)} n ${String(s.n).padStart(3)}  if pursued ${sg(s.meanErrorPursued)} (absolute ${s.meanAbsErrorPursued.toFixed(2)})  if not ${sg(s.meanErrorBaseline)} (absolute ${s.meanAbsErrorBaseline.toFixed(2)})`);
  }
  L.push('');
  L.push('"pursued" is the count if every such card shown was taken and played; "not" is the count left to chance. Which one the game tested depends on what the seat did: say so when citing a row.');
  return L.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [recordFile, forecastFile] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!recordFile || !forecastFile) {
    console.error('usage: node tools/score-forecasts.mjs <league record .json or .json.gz> <forecasts.jsonl> [--json]');
    process.exit(2);
  }
  const record = readRecord(recordFile);
  const result = score(record, readForecasts(fs.readFileSync(forecastFile, 'utf8')));
  console.log(process.argv.includes('--json') ? JSON.stringify(result, null, 1) : format(result, record.summary?.name));
}
