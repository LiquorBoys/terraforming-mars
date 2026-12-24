#!/usr/bin/env node
// Runs bot games on the local Terraforming Mars server and records the results.
//
//   node arena.mjs --games 200 --players 4 --policies simple,advised,advised,dummy --concurrency 6 \
//                  --seed-base 1 --out results.jsonl
//
// --procs N plays the games in N processes of this script (process i takes the games whose index is i mod N) and
// prints one summary. A process is one core: use it when the policies' own thinking is the limit (the summary
// says what share of a core the arena used). The server is one core as well, and is the limit after that.
//
// Policies: random, dummy, simple, advised, each optionally `name:label` where --weights label=file.json
// gives that instance its weights (e.g. --policies advised:a,advised:b --weights a=a.json --weights b=b.json).
// The token `open` (or --open-seat NAME) leaves a seat for an outside player: its URL is printed, the bots
// answer instantly and the game waits for that seat however long it takes.
//
// Disk. The server writes the whole game to disk after every move and never deletes anything; left alone that
// is hundreds of megabytes per bot game, and on 2026-12-21 it filled the machine. So the arena
// - refuses to run unless the server's data directory is its own small (capped) volume,
// - trims a game's saves while it is played and deletes every file of the game when it ends, however it ends,
// - checks the volume before each game and starts no more once less than --min-free-gb (1) is free,
// - prints the volume's use (start, peak, end) with the summary.
// Only the seed templates (one small save each) stay. --keep-saves turns the deleting off for a game or two
// that somebody wants to look at; it still stops at the free-space floor.
//
// Seeds. This server ignores the `seed` of /api/creategame (it draws from the OS), so a seed here names a
// template game: created once, never played, listed in seeds.json, and cloned for every game played on that
// seed. A clone has the same board, milestones, awards, colonies, deck order and dealt hands. Policies rotate
// over the seats by game index, so each policy meets each deal from different seats.
import {execFileSync, spawn} from 'node:child_process';
import {appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, statfsSync, unlinkSync, writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {DummyPolicy, GenerationStart, Policy, Seat, loadCardDb, pending, title} from './protocol.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const COLORS = ['red', 'green', 'blue', 'yellow', 'black', 'purple', 'orange', 'pink'];
export const BOARDS = ['Tharsis', 'Hellas', 'Elysium'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function parseArgs(argv) {
  const a = {games: 10, players: 4, policies: 'simple,simple,simple,simple', concurrency: 6, 'seed-base': 1, out: undefined,
    base: 'http://127.0.0.1:8090', 'stall-ms': 30000, weights: [], 'open-seat': undefined, undo: undefined, 'keep-saves': false,
    'db-dir': join(homedir(), 'tm-claude-spike/lab/server/db/files'), 'seeds-file': join(homedir(), 'tm-claude-spike/lab/bot/seeds.json'), quiet: false,
    'max-tries': 40, boards: BOARDS.join(','), fresh: false, 'min-free-gb': 1, 'allow-uncapped': false, procs: 1, shard: '', rotations: 1,
    'server-pid-file': join(homedir(), 'tm-claude-spike/lab/out/server.pid'), 'max-server-gb': 3.6};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (!(k in a)) throw new Error(`unknown option ${argv[i]}`);
    if (typeof a[k] === 'boolean' || (a[k] === undefined && k === 'undo')) { a[k] = true; continue; }
    const v = argv[++i];
    if (Array.isArray(a[k])) a[k].push(v); else a[k] = typeof a[k] === 'number' ? Number(v) : v;
  }
  return a;
}

/** A small seedable generator (mulberry32) so that a bot's random choices repeat for the same game and seat. */
export function rngFrom(seed) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const policyClasses = {random: Policy, dummy: DummyPolicy};
/** Builds the policy named by `token` (`kind` or `kind:label`); `weightsByLabel` maps a label to its weights. */
export async function makePolicy(token, {db, rng, weightsByLabel = {}}) {
  const [kind, label] = token.split(':');
  if (!policyClasses[kind]) {
    if (kind === 'simple') policyClasses.simple = (await import('./policy-simple.mjs')).SimplePolicy;
    else if (kind === 'advised') policyClasses.advised = (await import('./policy-advised.mjs')).AdvisedPolicy;
    else throw new Error(`unknown policy "${kind}" (random, dummy, simple, advised, open)`);
  }
  return new policyClasses[kind]({db, rng, weights: weightsByLabel[label] ?? {}, name: token});
}

/** The friends' settings: corporate era, promo, venus, colonies, prelude, prelude 2, draft, random milestones and awards. */
export function gameConfig(names, {board = 'Tharsis', undo = false} = {}) {
  return {
    players: names.map((name, i) => ({name, color: COLORS[i], beginner: false, handicap: 0, first: i === 0})),
    expansions: {corpera: true, promo: true, venus: true, colonies: true, prelude: true, prelude2: true, turmoil: false,
      community: false, ares: false, moon: false, pathfinders: false, ceo: false, starwars: false, underworld: false, deltaProject: false},
    boards: [board], seed: 0, randomFirstPlayer: false,
    undoOption: undo, showTimers: false, fastModeOption: false, showVP: 'all',
    aresExtremeVariant: false, politicalAgendasExtension: 'Standard', solarPhaseOption: false,
    removeNegativeGlobalEventsOption: false, modularMA: false,
    draftVariant: true, initialDraft: false, preludeDraftVariant: false, ceosDraftVariant: false,
    startingCorporations: 3, shuffleMapOption: false, randomMA: 'Limited synergy', includeFanMA: true, soloTR: false,
    customCorporationsList: [], bannedCards: [], includedCards: [], customColoniesList: [], customPreludes: [],
    requiresMoonTrackCompletion: false, requiresVenusTrackCompletion: false,
    moonStandardProjectVariant: false, moonStandardProjectVariant1: false, altVenusBoard: false,
    twoCorpsVariant: false, customCeos: [], startingCeos: 3, startingPreludes: 4,
  };
}

async function post(base, path, body) {
  // Game creation is limited to one per millisecond per address, and other programs share this address.
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(base + path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
    const t = await r.text();
    if (r.status === 429 && attempt < 200) { await sleep(3 + Math.random() * 20); continue; }
    if (!r.ok) throw new Error(`POST ${path} ${r.status}: ${t.slice(0, 300)}`);
    return JSON.parse(t);
  }
}

/**
 * Seed -> template game id, kept in a file so that later runs replay the same deals.
 *
 * Several arena processes may share the file: it is read again before a template is created and merged when written.
 */
export class Seeds {
  constructor(file, base, disk) { this.file = file; this.base = base; this.disk = disk; this.map = {}; this.pending = new Map(); this.stale = new Set(); this.refresh(); }
  refresh() {
    try { Object.assign(this.map, JSON.parse(readFileSync(this.file, 'utf8'))); } catch { /* no file yet, or caught mid-write: keep what we have */ }
    for (const [k, id] of Object.entries(this.map)) if (this.stale.has(id)) delete this.map[k];
  }
  remember(key, id) {
    this.refresh();
    this.map[key] = id;
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.map, null, 1));
    renameSync(tmp, this.file);
  }
  key(seed, players, undo, board) { return `${this.base}|${players}p|${board}|undo=${undo}|${seed}`; }
  /** The template game of a seed, created on the server if this file does not know one. Returns its game id. */
  async template(seed, players, {undo, board}) {
    const key = this.key(seed, players, undo, board);
    if (!this.map[key]) this.refresh();
    if (!this.map[key]) {
      if (!this.pending.has(key)) {
        const names = Array.from({length: players}, (_, i) => `T${i}`);
        this.pending.set(key, post(this.base, '/api/creategame', gameConfig(names, {board, undo})).then((g) => {
          this.remember(key, g.id); this.pending.delete(key);
          // A clone reads only the template's save number 0 from history/; its current-state file is dead weight.
          const main = join(this.disk.dir, `${g.id}.json`);
          for (const ms of [0, 2000]) setTimeout(() => { try { unlinkSync(main); } catch { /* not there */ } }, ms).unref();
        }));
      }
      await this.pending.get(key);
    }
    return this.map[key];
  }
  /** Creates a game for `names` that is a clone of the seed's template, making the template first if needed. */
  async create(seed, names, {undo, board}) {
    const key = this.key(seed, names.length, undo, board);
    const config = gameConfig(names, {board, undo});
    for (let attempt = 0; attempt < 2; attempt++) {
      const id = await this.template(seed, names.length, {undo, board});
      try {
        return await post(this.base, '/api/creategame', {...config, clonedGamedId: id});
      } catch (e) {
        if (attempt === 1) throw e;
        // The template is gone from the server's disk (a wipe): make a new one. The deal on this seed changes.
        if (this.stale.size === 0) console.error(`seed ${seed}: its template game is no longer on the server (${String(e.message).slice(0, 80)}); creating new templates, so these seeds are new deals`);
        this.stale.add(id);
        delete this.map[key];
      }
    }
    throw new Error('unreachable');
  }
  templates() { return new Set(Object.values(this.map)); }
}

const compact = (wf) => {
  const s = JSON.stringify(wf, (k, v) => (k === 'cards' && Array.isArray(v) ? v.map((c) => c.name + (c.isDisabled ? ' (disabled)' : '')) : v));
  return s.length > 1500 ? s.slice(0, 1500) + '…' : s;
};

/**
 * Plays one game to the end. `seats` are Seat objects carrying `policy` (undefined for an open seat),
 * `color` and `label`. Returns the result record.
 */
export async function playGame({base, game, seats, stallMs = 30000, maxTries = 40, maxMoves = 6000, log = () => {}, onProgress}) {
  const started = Date.now();
  const bots = seats.filter((s) => s.policy), byColor = new Map(seats.map((s) => [s.color, s]));
  const rejections = [];
  let lastProgress = Date.now(), stalled, last, toCheck = bots, gameAge = 0, undoCount = 0;
  const stall = (seat, why, v) => ({seat: seat?.label, policy: seat?.policy?.name, why, generation: v?.game?.generation, phase: v?.game?.phase,
    promptType: v?.waitingFor?.type, promptTitle: v?.waitingFor ? title(v.waitingFor) : undefined, prompt: v?.waitingFor ? compact(v.waitingFor) : undefined});

  outer: for (;;) {
    for (const seat of toCheck) {
      let v = await seat.fetchView(), tries = [];
      while (pending(v)) {
        if (seat.moves >= maxMoves) { stalled = stall(seat, `runaway: ${seat.moves} accepted answers from one seat`, v); break outer; }
        let response;
        try { response = seat.policy.respond(v, tries); } catch (e) {
          // A policy that throws is treated like a rejected answer: the fallbacks in `respond` take over.
          seat.errors = (seat.errors ?? 0) + 1;
          rejections.push({seat: seat.label, policy: seat.policy.name, threw: String(e.stack ?? e).slice(0, 400), promptTitle: title(v.waitingFor), promptType: v.waitingFor.type});
          tries.push({response: null, error: String(e), key: seat.policy.lastMove?.key});
          if (tries.length < 2) tries.push(tries[0]);
          if (tries.length > maxTries) { stalled = stall(seat, `policy threw: ${e}`, v); break outer; }
          continue;
        }
        if (response === undefined) { stalled = stall(seat, `no answer left after ${tries.length} rejections; last: ${tries.at(-1)?.error}`, v); break outer; }
        const r = await seat.send(response);
        if (r.ok) { seat.moves++; tries = []; v = r.view; lastProgress = Date.now(); continue; }
        if (r.stale) { seat.stale = (seat.stale ?? 0) + 1; v = await seat.fetchView(); tries = []; if (seat.stale > 500) { stalled = stall(seat, 'request id stale 500 times', v); break outer; } continue; }
        seat.rejected++;
        const rec = {seat: seat.label, policy: seat.policy.name, error: r.error, generation: v.game.generation, promptType: v.waitingFor.type, promptTitle: title(v.waitingFor),
          move: seat.policy.lastMove?.key, response: JSON.stringify(response).slice(0, 400), attempt: tries.length};
        rejections.push(rec); log('rejected', rec);
        tries.push({response, error: r.error, key: seat.policy.lastMove?.key});
        if (tries.length > maxTries) { stalled = stall(seat, `${tries.length} answers rejected; last: ${r.error}`, v); break outer; }
      }
      last = v; gameAge = v.game.gameAge; undoCount = v.game.undoCount;
      onProgress?.();
      if (v.game.phase === 'end') break outer;
    }
    // Who has a prompt now? The spectator's waitingfor lists the colours without building any views.
    for (;;) {
      const r = await fetch(`${base}/api/waitingfor?id=${game.spectatorId}&gameAge=${gameAge}&undoCount=${undoCount}`);
      const w = r.ok ? await r.json() : {waitingFor: []};
      const waiting = (w.waitingFor ?? []).map((c) => byColor.get(c)).filter(Boolean);
      toCheck = waiting.filter((s) => s.policy);
      if (toCheck.length) break;
      if (waiting.length) { lastProgress = Date.now(); await sleep(400); continue; } // only the open seat: wait for it
      last = await (bots[0] ?? seats[0]).fetchView();
      if (last.game.phase === 'end') break outer;
      if (pending(last) && bots.length) { toCheck = [bots[0]]; break; }
      if (Date.now() - lastProgress > stallMs) { stalled = stall(undefined, 'nobody has a prompt and the game is not over', last); break outer; }
      await sleep(200);
    }
    if (Date.now() - lastProgress > stallMs) { stalled = stall(toCheck[0], 'no progress', toCheck[0].view); break; }
  }

  const final = last ?? await seats[0].fetchView();
  const pub = new Map(final.players.map((p) => [p.color, p]));
  const players = seats.map((s, i) => {
    const p = pub.get(s.color), b = p?.victoryPointsBreakdown ?? {};
    return {seat: i, color: s.color, policy: s.policy?.name ?? `open:${s.label}`, vp: b.total ?? 0, mc: p?.megacredits ?? 0, rank: 0,
      breakdown: {tr: b.terraformRating, milestones: b.milestones, awards: b.awards, greenery: b.greenery, city: b.city, cards: b.victoryPoints},
      moves: s.moves, rejected: s.rejected, cardsPlayed: p?.tableau?.length, counts: s.policy?.counts, reasons: s.policy?.reasons};
  });
  rank(players).forEach((r, i) => { players[i].rank = r; });
  return {gameId: game.id, generations: final.game.generation, phase: final.game.phase, board: final.game.gameOptions.boardName,
    ms: Date.now() - started, stalled, players, rejections,
    globals: {temperature: final.game.temperature, oxygen: final.game.oxygenLevel, oceans: final.game.oceans, venus: final.game.venusScaleLevel}};
}

/** Ranks of [{vp, mc}], best 1. Ties on points are broken by megacredits, as the game does; full ties share the mean rank. */
export function rank(players) {
  const better = (a, b) => a.vp > b.vp || (a.vp === b.vp && a.mc > b.mc);
  return players.map((p) => players.filter((q) => better(q, p)).length + (players.filter((q) => q.vp === p.vp && q.mc === p.mc).length + 1) / 2);
}

const mean = (x) => x.reduce((a, b) => a + b, 0) / (x.length || 1);
const se = (x) => { if (x.length < 2) return NaN; const m = mean(x); return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1) / x.length); };

/** The per-policy table: seat-games, mean rank, mean VP, win rate, each with its standard error. */
export function summarize(results) {
  const by = new Map();
  const done = results.filter((r) => !r.stalled && r.phase === 'end');
  if (!done.length) return `no game finished (${results.length} stalled or failed)`;
  for (const r of done) for (const p of r.players) {
    if (!by.has(p.policy)) by.set(p.policy, {rank: [], vp: [], win: [], rejected: 0, moves: 0, counts: {}, reasons: {}});
    const b = by.get(p.policy);
    for (const [k, n] of Object.entries(p.counts ?? {})) b.counts[k] = (b.counts[k] ?? 0) + n;
    for (const [k, n] of Object.entries(p.reasons ?? {})) b.reasons[k] = (b.reasons[k] ?? 0) + n;
    b.rank.push(p.rank); b.vp.push(p.vp); b.win.push(p.rank === 1 ? 1 : 0); b.rejected += p.rejected; b.moves += p.moves;
  }
  const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-');
  const rows = [['policy', 'seat-games', 'mean rank', 'mean VP', 'win rate', 'rejected/moves']];
  for (const [name, b] of by) {
    rows.push([name, String(b.rank.length), `${f(mean(b.rank))} ± ${f(se(b.rank))}`, `${f(mean(b.vp), 1)} ± ${f(se(b.vp), 1)}`,
      `${f(mean(b.win))} ± ${f(se(b.win))}`, `${b.rejected}/${b.moves}`]);
  }
  const w = rows[0].map((_, i) => Math.max(...rows.map((r) => r[i].length)));
  const gens = done.map((r) => r.generations);
  const lines = rows.map((r) => r.map((c, i) => c.padEnd(w[i])).join('  '));
  lines.push('', `${done.length} finished, ${results.length - done.length} stalled or failed; generations mean ${f(mean(gens), 1)} ± ${f(se(gens))} (min ${Math.min(...gens)}, max ${Math.max(...gens)}); ` +
    `time per game mean ${f(mean(done.map((r) => r.ms)) / 1000, 1)} s`);
  for (const [name, b] of by) {
    if (!Object.keys(b.counts).length) continue;
    // Advice taken and fallbacks to the simple policy, per module call, with the commonest reasons.
    lines.push(`${name}: ` + Object.entries(b.counts).sort().map(([k, n]) => `${k} ${n}`).join(', '));
    const why = Object.entries(b.reasons).sort((x, y) => y[1] - x[1]).slice(0, 6).map(([k, n]) => `${n} x ${k}`);
    if (why.length) lines.push(`  fallback reasons: ${why.join('; ')}`);
  }
  lines.push('(± is one standard error over seat-games; seats of one policy in the same game are not independent, so it is a little too small when a policy fills several seats.)');
  return lines.join('\n');
}

/**
 * The server's data directory, which must be a small volume of its own.
 *
 * `trim` and `remove` delete the saves of one game; `free`, `used` and `peak` report on the volume.
 */
export class Disk {
  constructor(dir, {allowUncapped = false} = {}) {
    this.dir = dir; this.history = join(dir, 'history'); this.peak = 0; this.cursors = new Map();
    if (!existsSync(this.history)) throw new Error(`${this.history} does not exist: start the server with tools/server.sh (it mounts the capped volume)`);
    const fs = statfsSync(dir), total = fs.blocks * fs.bsize;
    this.capped = statSync(dir).dev !== statSync(homedir()).dev && total < 20 * 2 ** 30;
    if (!this.capped && !allowUncapped) {
      throw new Error(`${dir} is not on a capped volume of its own (it is on a ${(total / 2 ** 30).toFixed(0)} GB volume). ` +
        'Start the server with tools/server.sh; refusing to play games that would fill the machine\'s disk.');
    }
    this.start = this.used();
  }
  free() { const fs = statfsSync(this.dir); return fs.bavail * fs.bsize; }
  used() { const fs = statfsSync(this.dir); const u = (fs.blocks - fs.bfree) * fs.bsize; if (u > this.peak) this.peak = u; return u; }
  file(gameId, n) { return join(this.history, `${gameId}-${String(n).padStart(5, '0')}.json`); }
  /** Deletes all but the newest `keep` numbered saves of a game that is still being played. */
  trim(gameId, keep = 3) {
    const c = this.cursors.get(gameId) ?? {low: 0, top: -1};
    this.cursors.set(gameId, c);
    this.used();
    while (existsSync(this.file(gameId, c.top + 1))) c.top++;
    for (; c.low <= c.top - keep; c.low++) { try { unlinkSync(this.file(gameId, c.low)); } catch { /* already gone */ } }
  }
  /** Deletes every file the server wrote for a game. Returns the number deleted. */
  remove(gameId) {
    this.used();
    this.cursors.delete(gameId);
    let n = 0;
    const rm = (f) => { try { unlinkSync(f); n++; } catch { /* not there */ } };
    for (const f of readdirSync(this.history)) if (f.startsWith(gameId + '-')) rm(join(this.history, f));
    rm(join(this.dir, `${gameId}.json`));
    rm(join(this.dir, 'completed', `${gameId}.json`));
    return n;
  }
  report() {
    const gb = (x) => (x / 2 ** 30).toFixed(2);
    return `server volume ${this.dir}: ${gb(this.start)} GB used at start, peak ${gb(this.peak)} GB, ${gb(this.used())} GB at end, ${gb(this.free())} GB free`;
  }
}

/** Plays the games in `a.procs` child processes, one shard each, then merges their results and summarizes. */
async function fanOut(a, argv) {
  const t0 = Date.now(), disk = new Disk(a['db-dir'], {allowUncapped: a['allow-uncapped']});
  const watch = setInterval(() => disk.used(), 1000);
  const strip = (args, names) => args.filter((x, i) => !names.includes(x) && !names.includes(args[i - 1]));
  const base = strip(argv, ['--procs', '--out']);
  mkdirSync(dirname(a['seeds-file']), {recursive: true});
  const parts = Array.from({length: a.procs}, (_, i) => join(dirname(a['seeds-file']), `.arena-shard-${process.pid}-${i}.jsonl`));
  const children = parts.map((file, i) => spawn(process.execPath, [fileURLToPath(import.meta.url), ...base, '--shard', `${i}/${a.procs}`, '--out', file], {stdio: ['ignore', 'pipe', 'inherit']}));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { for (const c of children) c.kill(sig); });
  let cpu = 0, stopped = false;
  await Promise.all(children.map((c) => new Promise((done) => {
    let buf = '';
    c.stdout.on('data', (d) => {
      buf += d;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) {
        const m = /^SHARD cpu=(\S+)( STOPPED)?/.exec(line);
        if (m) { cpu += Number(m[1]); stopped ||= !!m[2]; } else if (line.trim()) console.log(line);
      }
    });
    c.on('close', done);
  })));
  clearInterval(watch);
  const results = [];
  for (const file of parts) {
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, 'utf8').split('\n')) if (line) { results.push(JSON.parse(line)); if (a.out) appendFileSync(a.out, line + '\n'); }
    unlinkSync(file);
  }
  results.sort((x, y) => x.k - y.k);
  report(results, a, {wall: (Date.now() - t0) / 1000, cpu, disk, concurrency: `${a.concurrency} in each of ${a.procs} processes`});
  if (stopped) process.exitCode = 3;
}

/** Prints the summary, throughput, CPU share, volume use, rejections and failed games of a run. */
function report(results, a, {wall, cpu, disk, concurrency}) {
  console.log('\n' + summarize(results));
  if (!results.length) { console.log(disk.report()); return; }
  console.log(`${results.length} games in ${wall.toFixed(1)} s = ${(results.length / wall * 60).toFixed(1)} games/minute at concurrency ${concurrency}`);
  // A process is one core. Near 100% of a core per process, the policies' own thinking is the limit and --procs helps;
  // well under it, the server (one core too) is the limit and nothing here helps.
  console.log(`arena used ${cpu.toFixed(1)} s of CPU in ${wall.toFixed(1)} s (${Math.round(cpu / wall * 100)}% of one core)`);
  console.log(disk.report());
  const rej = new Map();
  for (const r of results) for (const x of r.rejections ?? []) { const key = `${x.policy} | <${x.promptType}> ${x.promptTitle} | ${x.error ?? x.threw?.split('\n')[0]}`; rej.set(key, (rej.get(key) ?? 0) + 1); }
  if (rej.size) { console.log('\nrejected responses:'); for (const [k, n] of [...rej].sort((x, y) => y[1] - x[1]).slice(0, 40)) console.log(`${String(n).padStart(5)}  ${k}`); }
  const bad = results.filter((r) => r.stalled || r.error);
  if (bad.length) { console.log('\nstalled or failed games:'); for (const r of bad.slice(0, 20)) console.log(`  seed ${r.seed} game ${r.gameId}: ${r.error ?? JSON.stringify(r.stalled).slice(0, 700)}`); }
}

export async function main() {
  const argv = process.argv.slice(2);
  const a = parseArgs(argv);
  if (a.procs > 1 && !a.shard) {
    if (a['open-seat'] || a.policies.split(',').includes('open')) throw new Error('--procs is for bot-only runs: an open seat is one game at a time');
    return fanOut(a, argv);
  }
  const [shard, shards] = a.shard ? a.shard.split('/').map(Number) : [0, 1];
  let tokens = a.policies.split(',').map((s) => s.trim()).filter(Boolean);
  if (a['open-seat'] && !tokens.includes('open')) tokens[0] = 'open';
  while (tokens.length < a.players) tokens.push(tokens[tokens.length % Math.max(1, tokens.length)]);
  tokens = tokens.slice(0, a.players);
  const openName = a['open-seat'] ?? 'Open';
  const hasOpen = tokens.includes('open');
  const undo = a.undo ?? hasOpen;
  const concurrency = hasOpen && !process.argv.includes('--concurrency') ? 1 : a.concurrency;
  const weightsByLabel = Object.fromEntries(a.weights.map((w) => { const [label, file] = w.split('='); return [label, JSON.parse(readFileSync(file, 'utf8'))]; }));
  const boards = a.boards.split(',');
  const db = loadCardDb();
  const disk = new Disk(a['db-dir'], {allowUncapped: a['allow-uncapped']});
  const minFree = a['min-free-gb'] * 2 ** 30;
  const live = new Set(), ended = [];
  let stopped;
  // Whatever ends the run, the games in flight leave nothing behind.
  const cleanup = () => { if (!a['keep-saves']) for (const id of [...live, ...ended]) disk.remove(id); };
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { cleanup(); console.error(`\n${sig}: stopped; ${disk.report()}`); process.exit(130); });
  mkdirSync(dirname(a['seeds-file']), {recursive: true});
  const seeds = new Seeds(a['seeds-file'], a.base, disk);
  const results = [];
  const t0 = Date.now();
  let next = 0, finished = 0;

  const one = async (k) => {
    // --rotations R plays each seed R times, the policies moved one seat along each time: the same deal from
    // every side, which takes most of the luck of the seat out of a comparison. Without it the seat moves with k.
    const seed = a['seed-base'] + Math.floor(k / a.rotations), rotation = a.rotations > 1 ? k % a.rotations : k;
    const order = tokens.map((_, i) => tokens[(i + rotation) % tokens.length]);
    const names = order.map((t, i) => (t === 'open' ? openName : `${t.replace(/[^\w]/g, '-').slice(0, 14)}-${i}`));
    const board = boards[seed % boards.length];
    const rec = {seed, k, rotation: rotation % tokens.length, policies: order};
    let gameId;
    try {
      const game = a.fresh ? await post(a.base, '/api/creategame', gameConfig(names, {board, undo})) : await seeds.create(seed, names, {undo, board});
      gameId = game.id; live.add(gameId);
      const seats = [], generationStart = new GenerationStart();
      for (const [i, p] of game.players.entries()) {
        const policy = order[i] === 'open' ? undefined : await makePolicy(order[i], {db, rng: rngFrom(seed * 131 + i * 7 + 1), weightsByLabel});
        seats.push(new Seat(a.base, p.id, {color: p.color, label: names[i], policy, moves: 0, rejected: 0, generationStart}));
        if (!policy) console.log(`OPEN SEAT  game ${game.id}  seed ${seed}  ${names[i]} (${p.color}): ${a.base}/player?id=${p.id}`);
      }
      // With an open seat undo is on, and undo reads the save from two back; keep a margin.
      const onProgress = a['keep-saves'] ? undefined : () => disk.trim(game.id, hasOpen ? 30 : 3);
      Object.assign(rec, await playGame({base: a.base, game, seats, stallMs: a['stall-ms'], maxTries: a['max-tries'], onProgress}));
    } catch (e) {
      rec.error = String(e.stack ?? e).slice(0, 600);
    } finally {
      if (gameId) {
        live.delete(gameId);
        if (!a['keep-saves']) {
          // The server writes one more save just after it reports the end of the game, so delete now and again later.
          disk.remove(gameId);
          ended.push(gameId);
          setTimeout(() => disk.remove(gameId), 3000).unref();
        }
      }
      disk.used();
    }
    results.push(rec);
    finished++;
    if (a.out) appendFileSync(a.out, JSON.stringify(rec) + '\n');
    if (!a.quiet) {
      const what = rec.error ? `ERROR ${rec.error.split('\n')[0]}` : rec.stalled ? `STALLED (${rec.stalled.policy ?? '-'}: ${rec.stalled.why}) on <${rec.stalled.promptType}> "${rec.stalled.promptTitle}"` :
        `gen ${rec.generations}  ` + rec.players.map((p) => `${p.policy} ${p.vp}`).join(', ') + (rec.rejections.length ? `  [${rec.rejections.length} rejected]` : '');
      console.log(`${String(finished).padStart(4)}/${a.games}  seed ${seed}  ${(rec.ms / 1000 || 0).toFixed(1)}s  ${what}`);
    }
  };
  // The server's resident memory in GB, or 0 when it cannot be read (no pid file: not the lab's server).
  const serverGb = () => {
    try {
      const pid = readFileSync(a['server-pid-file'], 'utf8').trim();
      return Number(execFileSync('ps', ['-o', 'rss=', '-p', pid], {encoding: 'utf8'}).trim()) / 2 ** 20;
    } catch { return 0; }
  };
  const serverTooBig = () => {
    const gb = serverGb();
    if (gb > peakServerGb) peakServerGb = gb;
    return gb > a['max-server-gb'];
  };
  let peakServerGb = 0;
  const worker = async () => {
    while (next < a.games && !stopped) {
      if (next % shards !== shard) { next++; continue; }
      const free = disk.free();
      if (next % 10 === 0 && serverTooBig()) {
        stopped = `STOPPED before game ${next + 1} of ${a.games}: the server process holds more than ${a['max-server-gb']} GB. It keeps every finished game in memory ` +
          'unless it was started with GAME_CACHE="sweep=auto;eviction_age=1m;sweep_freq=1m" in the environment of tools/server.sh start, and dies near 4 GB. ' +
          'Restart it that way (stop, then start) and rerun with --seed-base ' + (a['seed-base'] + Math.floor(next / a.rotations)) + '.';
        break;
      }
      if (free < minFree) {
        stopped = `STOPPED before game ${next + 1} of ${a.games}: ${(free / 2 ** 30).toFixed(2)} GB free on the server's volume, less than the ${a['min-free-gb']} GB floor. ` +
          'Nothing was lost; free space (tools/server.sh wipe, between batches) and rerun with --seed-base ' + (a['seed-base'] + next) + '.';
        break;
      }
      await one(next++);
    }
  };
  await Promise.all(Array.from({length: Math.min(concurrency, a.games)}, worker));

  const wall = (Date.now() - t0) / 1000;
  if (ended.length) { await sleep(1500); cleanup(); }
  const used = process.cpuUsage(), cpu = (used.user + used.system) / 1e6;
  if (a.shard) { console.log(`SHARD cpu=${cpu.toFixed(2)}${stopped ? ' STOPPED' : ''}`); if (stopped) console.log(stopped); return; }
  report(results, a, {wall, cpu, disk, concurrency});
  if (stopped) { console.log(stopped); process.exitCode = 3; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main().catch((e) => { console.error(`arena: ${e.message ?? e}`); process.exit(1); });
