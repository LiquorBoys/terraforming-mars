#!/usr/bin/env node
// Paired comparison of the turn policy against the advised policy on the local server.
//
//   TM_SKILL_SCRIPTS=<skill scripts dir with turn.js> node turn-match.mjs --deals 300 --seed-base 5000 \
//        [--concurrency 6] [--tempo 0] [--out file.jsonl] [--shard i/n]
//
// Each deal (a seed: the same board, milestones, awards, colonies, deck order and dealt hands) is played twice
// at a four-player table, turn/advised/turn/advised and then with the two policies swapped, so each policy sees
// each deal from every seat. The figure of merit is the mean VP of the turn seats minus the mean VP of the
// advised seats, per deal, over the two games; its standard error is taken over deals.
// arena.mjs has no way to register a policy from outside, so this reuses its pieces (seeds, disk care, playGame).
import {appendFileSync, mkdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {BOARDS, Disk, Seeds, makePolicy, playGame, rngFrom} from './arena.mjs';
import {TurnPolicy} from './policy-turn.mjs';
import {GenerationStart, Seat, loadCardDb} from './protocol.mjs';

const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? d : process.argv[i + 1]; };
const deals = Number(arg('deals', 20)), seedBase = Number(arg('seed-base', 5000)), concurrency = Number(arg('concurrency', 6));
const [shard, shards] = arg('shard', '0/1').split('/').map(Number);
const out = arg('out'), base = 'http://127.0.0.1:8090', tempo = arg('tempo');
const dbDir = join(homedir(), 'tm-claude-spike/lab/server/db/files'), seedsFile = join(homedir(), 'tm-claude-spike/lab/bot/seeds.json');
const disk = new Disk(dbDir), seeds = new Seeds(seedsFile, base, disk), db = loadCardDb();
mkdirSync(dirname(seedsFile), {recursive: true});
// --turn-weights '{"guardMargin": 5}' overrides turn.js's WEIGHTS for the turn seats; --diff-log file records where the two policies part.
const turnWeights = {turn: {...(tempo === undefined ? {} : {tempo: Number(tempo)}), ...JSON.parse(arg('turn-weights', '{}')), ...(arg('diff-log') ? {diffLog: arg('diff-log')} : {})}};
const live = new Set();
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const id of live) disk.remove(id); process.exit(130); });

async function game(seed, rotation) {
  const order = ['turn', 'advised', 'turn', 'advised'].map((_, i, a) => a[(i + rotation) % 4]);
  const names = order.map((t, i) => `${t}-${i}`), board = BOARDS[seed % BOARDS.length];
  const g = await seeds.create(seed, names, {undo: false, board});
  live.add(g.id);
  try {
    const generationStart = new GenerationStart(), seats = [];
    for (const [i, p] of g.players.entries()) {
      const rng = rngFrom(seed * 131 + i * 7 + 1);
      const policy = order[i] === 'turn' ? new TurnPolicy({db, rng, weights: turnWeights}) : await makePolicy('advised', {db, rng});
      seats.push(new Seat(base, p.id, {color: p.color, label: names[i], policy, moves: 0, rejected: 0, generationStart}));
    }
    const rec = await playGame({base, game: g, seats, onProgress: () => disk.trim(g.id, 3)});
    return {seed, rotation, ...rec};
  } finally {
    live.delete(g.id);
    disk.remove(g.id);
    setTimeout(() => disk.remove(g.id), 3000).unref();
  }
}

const todo = [];
for (let d = 0; d < deals; d++) if (d % shards === shard) todo.push(seedBase + d);
const rows = [];
let next = 0, stopped;
const worker = async () => {
  while (next < todo.length && !stopped) {
    if (disk.free() < 2 ** 30) { stopped = 'STOPPED: under 1 GB free on the server volume'; break; }
    const seed = todo[next++], pair = [];
    for (const rotation of [0, 1]) {
      try { pair.push(await game(seed, rotation)); } catch (e) { pair.push({seed, rotation, error: String(e.message ?? e).slice(0, 300)}); }
    }
    const ok = pair.every((r) => !r.error && !r.stalled && r.phase === 'end');
    const vp = (name) => pair.flatMap((r) => r.players.filter((p) => p.policy === name).map((p) => p.vp));
    const mean = (x) => x.reduce((a, b) => a + b, 0) / x.length;
    const row = {seed, ok, diff: ok ? mean(vp('turn')) - mean(vp('advised')) : undefined, turn: ok ? mean(vp('turn')) : undefined, advised: ok ? mean(vp('advised')) : undefined,
      gens: pair.map((r) => r.generations), games: pair};
    rows.push(row);
    if (out) appendFileSync(out, JSON.stringify(row) + '\n');
    console.log(`${String(rows.length).padStart(4)}/${todo.length} seed ${seed} ${ok ? `turn ${row.turn.toFixed(1)} advised ${row.advised.toFixed(1)} diff ${row.diff >= 0 ? '+' : ''}${row.diff.toFixed(1)} gens ${row.gens.join('/')}` : `FAILED ${pair.map((r) => r.error ?? JSON.stringify(r.stalled ?? '').slice(0, 200)).join(' | ')}`}`);
  }
};
await Promise.all(Array.from({length: concurrency}, worker));
const d = rows.filter((r) => r.ok).map((r) => r.diff), n = d.length, mu = d.reduce((a, b) => a + b, 0) / (n || 1);
const se = n > 1 ? Math.sqrt(d.reduce((a, b) => a + (b - mu) ** 2, 0) / (n - 1) / n) : NaN;
console.log(`\n${n} deals (${rows.length - n} failed): turn minus advised = ${mu >= 0 ? '+' : ''}${mu.toFixed(2)} ± ${se.toFixed(2)} VP per seat (one standard error over deals)`);
const counts = {};
for (const r of rows) for (const g of r.games) for (const p of g.players ?? []) if (p.policy === 'turn') for (const [k, v] of Object.entries(p.counts ?? {})) if (k.startsWith('turn')) counts[k] = (counts[k] ?? 0) + v;
if (counts['turn: calls']) console.log(`turn.js: ${counts['turn: calls']} calls, ${(counts['turn: ms'] / counts['turn: calls']).toFixed(2)} ms each | ` + Object.entries(counts).filter(([k]) => !/ms|calls|gain|generations/.test(k)).map(([k, v]) => `${k} ${v}`).join(', ') +
  (counts['turn: generations'] ? ` | by the model's own prices the plan beats highest-net-first by ${(counts['turn: gain x10'] / 10 / counts['turn: generations']).toFixed(2)} M€ a generation (${counts['turn: generations']} generations)` : ''));
if (stopped) console.log(stopped);
console.log(disk.report());
await new Promise((r) => setTimeout(r, 3500));
