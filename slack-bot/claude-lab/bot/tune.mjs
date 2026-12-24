#!/usr/bin/env node
// Tunes value.js's WEIGHTS (and the bot's own `tempo`, `buyMargin`, `playMargin`) by self-play on the local
// server. No model is called: it is the arena playing advised bots against each other.
//
//   nohup nice -n 10 node tune.mjs --until 07:30 > ~/tm-claude-spike/lab/bot/scratch/tune/run.log 2>&1 &
//   node tune.mjs --summary        what has happened so far (safe at any time, reads the log only)
//   node tune.mjs --prepare        create every seed template the run will need, then stop
//   node tune.mjs --final          only the held-out evaluation of best.json
//   touch <tune dir>/STOP          finish the game batch in hand, run the held-out evaluation, exit
//   kill <pid in tune.pid>         stop at once (the arena deletes its live games); --final can be run later
//
// THE SEARCH. Coordinate search, one weight at a time. A candidate is the incumbent (the best vector so far) with
// one weight moved up or down by a relative step: 25% in the first pass over the weights, 15% in the second,
// 10% after that. If a move is accepted the same weight is moved again in the same direction until a move
// fails; if the first move up fails, down is tried.
//
// THE ORDER. `tempo`, `buyMargin` and `playMargin` first: they are the bot's own thresholds on value.js's numbers
// (tempo alone sets the length of a game). Then value.js's weights by influence, most first, where influence is
// how far a 25% change up and down moves what the module says: the mean absolute change in the net worth of
// each of the friends' project cards and in the unit prices of a TR step, an ocean, a greenery, a city and a
// colony, for a typical player with 8, 5 and 2 production phases left. Weights that move nothing are skipped,
// as are rule constants (milestoneVp, milestoneCost) and the prior that the table's clock replaces (lastGenPrior).
//
// THE ACCEPTANCE RULE. Every comparison is two seats of the candidate against two of the incumbent, each deal
// played twice with the seats swapped (--rotations 2), and is scored per deal: the candidate seats' mean VP minus
// the incumbent seats' mean VP, averaged over the two seatings. A candidate replaces the incumbent only if
//   1. it is ahead on the first 120 evaluation deals (otherwise it is dropped at once: this can only reject),
//   2. on all 300 evaluation deals its mean lead is at least 2 standard errors,
//   3. four seats of it finish in 10.5 generations or fewer on average (40 games): a vector that wins bot games
//      by stretching them is no use against people who finish in 8 or 9,
//   4. on 200 deals it has never been evaluated on (a fresh block for each confirmation) it is ahead again, by at
//      least 1 standard error.
// The 300 evaluation deals are the same for every candidate, so the search can fit them; that is what rule 4
// and the held-out deals are for.
//
// HELD OUT. Deals nothing above ever touches. At the end (the --until time less 20 minutes, or STOP): the best
// vector against value.js's untuned defaults on 300 held-out deals (600 games), reported as the VP difference
// with its standard error; the best vector against three `simple` bots (200 games) with the game length; and
// the length of four-best games beside four-default games.
//
// FILES, all in ~/tm-claude-spike/lab/bot/scratch/tune/: log.jsonl (one line per batch of games and per verdict:
// weight, from, to, games, VP difference, standard error, accepted or not, why), best.json (the incumbent; it is
// a weights file for `arena.mjs --policies advised:x --weights x=best.json`), state.json (where the search is,
// so a restart resumes), final.json, arena.log (the arena's own output), tune.pid.
//
// THE SERVER. Games run through arena.mjs, so its disk rules hold (saves deleted as games end, stop under 1 GB
// free). The server keeps every finished game in memory unless it was started with
// GAME_CACHE="sweep=auto;eviction_age=1m;sweep_freq=1m" in the environment of tools/server.sh start; the arena
// stops when the server passes 3.2 GB and this script then waits and retries, and gives up after an hour.
// Load is two arena processes with two games each, niced; the server's answer time is logged with every batch.
import {spawn} from 'node:child_process';
import {appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {homedir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {BOARDS, Disk, Seeds} from './arena.mjs';
import {ADVISED_WEIGHTS, SCRIPTS, loadAdvisor} from './policy-advised.mjs';
import {DEFAULT_WEIGHTS} from './policy-simple.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const ARENA = join(HERE, 'arena.mjs');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mean = (x) => x.reduce((a, b) => a + b, 0) / (x.length || 1);
const se = (x) => { if (x.length < 2) return NaN; const m = mean(x); return Math.sqrt(x.reduce((a, b) => a + (b - m) ** 2, 0) / (x.length - 1) / x.length); };
const round = (x, digits = 3) => (x === 0 ? 0 : Number(x.toPrecision(digits)));
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : '-');
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : '-');

export const RULE = {evalDeals: 300, firstLook: 120, z: 2, lengthGames: 40, maxGenerations: 10.5, confirmDeals: 200, confirmZ: 1,
  steps: [0.25, 0.15, 0.1], finalMinutes: 20};
export const SEEDS = {evaluation: 100000, confirmation: 200000, confirmationBlocks: 12, heldOut: 900000, heldOutDeals: 300,
  againstSimple: 910000, againstSimpleDeals: 50, length: 920000, lengthDeals: 60};
const POLICY_KEYS = ['tempo', 'buyMargin', 'playMargin'];
const ABSOLUTE_STEP = {buyMargin: 1.5, playMargin: 1.5}; // these start at 0, where a relative step goes nowhere
const SKIP = /^(lastGenPrior\.|milestoneVp$|milestoneCost$)/;
const AT_MOST_ONE = /(Use|Prob|Share|Available|Factor)$|^(tempClosesEarly|handMultiplier|delayProbPerGen)$/;

function parseArgs(argv) {
  const a = {until: '07:30', dir: join(homedir(), 'tm-claude-spike/lab/bot/scratch/tune'), base: 'http://127.0.0.1:8090', procs: 2, concurrency: 2,
    summary: false, prepare: false, final: false, fresh: false, smoke: false, 'max-candidates': Infinity};
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i].replace(/^--/, '');
    if (!(k in a)) throw new Error(`unknown option ${argv[i]}`);
    if (typeof a[k] === 'boolean') a[k] = true; else a[k] = typeof a[k] === 'number' ? Number(argv[++i]) : argv[++i];
  }
  return a;
}

// ---------------------------------------------------------------- weights

const flatten = (o, prefix = '') => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? flatten(v, `${prefix}${k}.`) : [[prefix + k, v]]));
const setPath = (o, path, v) => { const ks = path.split('.'); let at = o; for (const k of ks.slice(0, -1)) at = (at[k] ??= {}); at[ks.at(-1)] = v; };
const valueDefaults = () => Object.fromEntries(flatten(loadAdvisor('value').mod.WEIGHTS).filter(([, v]) => typeof v === 'number'));
/** The untuned value of a key: `tempo` and the two margins are the bot's, `value.<path>` is value.js's. */
export function defaultOf(key) {
  if (key === 'tempo') return DEFAULT_WEIGHTS.tempo;
  if (key === 'buyMargin' || key === 'playMargin') return ADVISED_WEIGHTS[key];
  return valueDefaults()[key.replace(/^value\./, '')];
}
/** A vector ({key: number}, only what differs from the defaults) as a weights file for the advised policy. */
export function toWeights(vector) {
  const out = {};
  for (const [k, v] of Object.entries(vector)) { if (k.startsWith('value.')) setPath((out.value ??= {}), k.slice(6), v); else out[k] = v; }
  return out;
}

/** The next value of a weight one step up (direction 1) or down (-1), or undefined when it cannot move that way. */
export function moved(key, from, direction, step) {
  let to = key in ABSOLUTE_STEP ? from + direction * ABSOLUTE_STEP[key] * (step / RULE.steps[0]) : from * (1 + direction * step);
  if (AT_MOST_ONE.test(key.replace(/^value\./, ''))) to = Math.min(1, to);
  to = round(to);
  return to === from || (!(key in ABSOLUTE_STEP) && to <= 0) ? undefined : to;
}

/**
 * value.js's weights in the order they are searched, most influential first: [{key, influence}].
 *
 * Influence is the mean absolute change, in megacredits, of every project card's net worth and of five unit
 * prices when the weight goes down and up by a quarter, for a typical player at 8, 5 and 2 phases left.
 */
export function searchOrder() {
  const base = loadAdvisor('value').mod;
  const effects = createRequire(import.meta.url)(join(SCRIPTS, '../references/card-effects.json'));
  const cards = Object.keys(effects).filter((n) => base.FRIENDS_MODULES.includes(effects[n].module) && ['automated', 'active', 'event'].includes(effects[n].type));
  const sample = (mod) => {
    const out = [];
    for (const j of [8, 5, 2]) {
      const ctx = mod.neutralContext({gensLeft: j});
      for (const n of cards) out.push(mod.valueCard(n, ctx, {buy: true}).net);
      const V = mod.unitValues(ctx, j);
      for (const k of ['tr', 'ocean', 'greenery', 'city', 'colony']) out.push(V[k]);
    }
    return out;
  };
  const reference = sample(base), order = [];
  for (const [path, v] of Object.entries(valueDefaults())) {
    if (SKIP.test(path) || v === 0) continue;
    let influence = 0;
    for (const factor of [0.75, 1.25]) {
      const w = {};
      setPath(w, path, v * factor);
      const got = sample(loadAdvisor('value', w).mod);
      influence += mean(got.map((x, i) => Math.abs(x - reference[i]))) / 2;
    }
    if (influence >= 0.02) order.push({key: `value.${path}`, influence: round(influence)});
  }
  order.sort((x, y) => y.influence - x.influence);
  return [...POLICY_KEYS.map((key) => ({key, influence: null})), ...order];
}

// ---------------------------------------------------------------- playing

/** Per-deal scores of policy `a` against policy `b` from arena records: the lead in VP, averaged over a deal's seatings. */
export function paired(records, a, b, rotations) {
  const byDeal = new Map();
  let games = 0;
  for (const r of records) {
    if (r.error || r.stalled || r.phase !== 'end') continue;
    games++;
    const vp = (name) => mean(r.players.filter((p) => p.policy === name).map((p) => p.vp));
    if (!byDeal.has(r.seed)) byDeal.set(r.seed, []);
    byDeal.get(r.seed).push({lead: vp(a) - vp(b), generations: r.generations});
  }
  const whole = [...byDeal.values()].filter((x) => x.length === rotations);
  return {leads: whole.map((x) => mean(x.map((y) => y.lead))), generations: whole.flatMap((x) => x.map((y) => y.generations)), games,
    failed: records.length - games};
}
const stats = (leads) => ({deals: leads.length, diff: round(mean(leads), 4), se: round(se(leads), 3), z: round(mean(leads) / se(leads), 3)});

class Tuner {
  constructor(a) {
    this.a = a; this.dir = a.dir;
    mkdirSync(this.dir, {recursive: true});
    this.file = (name) => join(this.dir, name);
    this.best = existsSync(this.file('best.json')) && !a.fresh ? JSON.parse(readFileSync(this.file('best.json'), 'utf8')).vector ?? {} : {};
    this.state = existsSync(this.file('state.json')) && !a.fresh ? JSON.parse(readFileSync(this.file('state.json'), 'utf8')) : undefined;
  }
  log(entry) { appendFileSync(this.file('log.jsonl'), JSON.stringify({t: new Date().toISOString(), ...entry}) + '\n'); }
  save(name, data) { writeFileSync(this.file(name + '.tmp'), JSON.stringify(data, null, 1)); renameSync(this.file(name + '.tmp'), this.file(name)); }
  saveBest() {
    this.save('best.json', {...toWeights(this.best), vector: this.best, note: 'the incumbent of tune.mjs; `vector` lists what differs from the defaults', updated: new Date().toISOString()});
  }
  stopAsked() { return existsSync(this.file('STOP')); }

  /** Runs the arena on `deals` deals from `seedBase`; returns its records. Waits and retries while the server or the disk refuses. */
  async arena(policies, weights, seedBase, deals, rotations) {
    const out = this.file(`.batch-${process.pid}.jsonl`);
    const args = [ARENA, '--games', String(deals * rotations), '--rotations', String(rotations), '--seed-base', String(seedBase), '--policies', policies,
      '--procs', String(this.a.procs), '--concurrency', String(this.a.concurrency), '--base', this.a.base, '--quiet', '--out', out, '--seeds-file', this.file('seeds.json')];
    for (const [label, vector] of Object.entries(weights)) {
      this.save(`w-${label}.json`, toWeights(vector));
      args.push('--weights', `${label}=${this.file(`w-${label}.json`)}`);
    }
    for (let attempt = 0; ; attempt++) {
      if (existsSync(out)) unlinkSync(out);
      const started = Date.now(), probes = [];
      // While the batch plays, time a small request every five seconds: what anyone else on the server would feel.
      const probe = setInterval(async () => {
        const t = performance.now();
        try { await (await fetch(`${this.a.base}/`)).text(); probes.push(performance.now() - t); } catch { probes.push(Infinity); }
      }, 5000);
      const code = await new Promise((done) => {
        this.child = spawn(process.execPath, args, {stdio: ['ignore', 'pipe', 'pipe']});
        const sink = (d) => appendFileSync(this.file('arena.log'), d);
        this.child.stdout.on('data', sink); this.child.stderr.on('data', sink);
        this.child.on('close', done);
      });
      this.child = undefined;
      clearInterval(probe);
      probes.sort((x, y) => x - y);
      const serverMs = probes.length ? {median: round(probes[Math.floor(probes.length / 2)]), worst: round(probes.at(-1))} : null;
      const records = existsSync(out) ? readFileSync(out, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
      if (existsSync(out)) unlinkSync(out);
      const whole = records.filter((r) => !r.error && !r.stalled && r.phase === 'end').length;
      if (code === 0 && whole >= 0.95 * deals * rotations) return {records, seconds: (Date.now() - started) / 1000, serverMs};
      // Exit 3 is the arena's clean stop (disk floor or server memory); anything else is a failed batch.
      this.log({kind: 'trouble', code, finished: whole, wanted: deals * rotations, attempt, note: code === 3 ? 'the arena stopped itself (disk or server memory): see arena.log' : 'batch failed: see arena.log'});
      if (attempt >= 6) throw new Error(`the arena failed ${attempt + 1} times in a row (last exit code ${code}); see ${this.file('arena.log')}`);
      await sleep(code === 3 ? 10 * 60000 : 60000);
    }
  }
  /** Two seats of vector `x` against two of `y` on `deals` deals, each played with the seats both ways round. */
  async versus(x, y, seedBase, deals) {
    const r = await this.arena('advised:x,advised:y,advised:x,advised:y', {x, y}, seedBase, deals, 2);
    return {...paired(r.records, 'advised:x', 'advised:y', 2), seconds: r.seconds, serverMs: r.serverMs};
  }
  /** Mean length of games between four seats of `x`. */
  async length(x, seedBase, games) {
    const r = await this.arena('advised:x', {x}, seedBase, games, 1);
    const g = r.records.filter((q) => q.phase === 'end' && !q.stalled).map((q) => q.generations);
    return {games: g.length, generations: round(mean(g), 4), se: round(se(g), 3)};
  }

  /** Creates the template game of every deal the run can use, so that none is created (and kept in the server's memory) during it. */
  async prepare() {
    const disk = new Disk(join(homedir(), 'tm-claude-spike/lab/server/db/files'));
    const seeds = new Seeds(this.file('seeds.json'), this.a.base, disk);
    const ranges = [[SEEDS.evaluation, RULE.evalDeals], [SEEDS.confirmation, SEEDS.confirmationBlocks * RULE.confirmDeals], [SEEDS.heldOut, SEEDS.heldOutDeals],
      [SEEDS.againstSimple, SEEDS.againstSimpleDeals], [SEEDS.length, SEEDS.lengthDeals]];
    let n = 0;
    for (const [from, count] of ranges) {
      for (let s = from; s < from + count; s++) { await seeds.template(s, 4, {undo: false, board: BOARDS[s % BOARDS.length]}); n++; }
    }
    await sleep(2500); // the templates' current-state files are deleted two seconds after creation
    console.log(`${n} deals have a template game; ${disk.report()}`);
  }

  /** Tries one move of one weight. Returns true when the candidate became the incumbent. */
  async candidate(key, from, to, pass) {
    const id = ++this.state.candidates;
    const cand = {...this.best, [key]: to};
    if (to === defaultOf(key)) delete cand[key];
    const head = {id, pass, weight: key, from, to};
    const verdict = (accepted, why, extra = {}) => { this.log({kind: 'verdict', ...head, accepted, why, ...extra}); return accepted; };
    let games = 0;

    const first = await this.versus(cand, this.best, SEEDS.evaluation, RULE.firstLook);
    games += first.games;
    this.log({kind: 'evaluation', ...head, stage: `first ${RULE.firstLook} deals`, batch: first.games, games: first.games, ...stats(first.leads), serverMs: first.serverMs, seconds: round(first.seconds)});
    if (!(mean(first.leads) > (RULE.z < 0 ? -Infinity : 0))) return verdict(false, `behind after the first ${RULE.firstLook} evaluation deals`, {games, evaluation: stats(first.leads)});
    if (this.overtime()) return verdict(false, 'abandoned: out of time', {games});

    const rest = await this.versus(cand, this.best, SEEDS.evaluation + RULE.firstLook, RULE.evalDeals - RULE.firstLook);
    games += rest.games;
    const evaluation = stats([...first.leads, ...rest.leads]);
    const generations = round(mean([...first.generations, ...rest.generations]), 4);
    this.log({kind: 'evaluation', ...head, stage: `all ${RULE.evalDeals} deals`, batch: rest.games, games, ...evaluation, generations, serverMs: rest.serverMs, seconds: round(rest.seconds)});
    if (!(evaluation.z >= RULE.z)) return verdict(false, `ahead by ${evaluation.z} standard errors on the evaluation deals, under ${RULE.z}`, {games, evaluation});
    if (this.overtime()) return verdict(false, 'abandoned: out of time', {games, evaluation});

    const length = await this.length(cand, SEEDS.evaluation, RULE.lengthGames);
    games += length.games;
    this.log({kind: 'length', ...head, batch: length.games, ...length});
    if (!(length.generations <= RULE.maxGenerations)) return verdict(false, `four of it take ${length.generations} generations, over ${RULE.maxGenerations}`, {games, evaluation, length});

    const block = this.state.confirmations++ % SEEDS.confirmationBlocks;
    this.save('state.json', this.state);
    const c = await this.versus(cand, this.best, SEEDS.confirmation + block * RULE.confirmDeals, RULE.confirmDeals);
    games += c.games;
    const confirmation = {...stats(c.leads), block};
    this.log({kind: 'confirmation', ...head, batch: c.games, games: c.games, ...confirmation, serverMs: c.serverMs, seconds: round(c.seconds)});
    if (!((confirmation.diff > 0 || RULE.confirmZ < 0) && confirmation.z >= RULE.confirmZ)) {
      return verdict(false, `not confirmed on fresh deals (${confirmation.diff} ± ${confirmation.se})`, {games, evaluation, length, confirmation});
    }
    this.best = cand;
    this.saveBest();
    return verdict(true, 'ahead by two standard errors on the evaluation deals, short enough, and ahead again on fresh deals', {games, evaluation, length, confirmation, best: this.best});
  }

  overtime() { return Date.now() > this.searchUntil || this.stopAsked(); }

  async search() {
    if (!this.state) {
      this.state = {started: new Date().toISOString(), order: searchOrder(), pass: 0, index: 0, direction: 1, movedHere: false, candidates: 0, confirmations: 0};
      this.log({kind: 'start', rule: RULE, seeds: SEEDS, order: this.state.order, load: `${this.a.procs} arena processes x ${this.a.concurrency} games, niced`});
      this.saveBest();
    } else this.log({kind: 'resume', at: {pass: this.state.pass, index: this.state.index, direction: this.state.direction}, best: this.best});
    this.save('state.json', this.state);
    const s = this.state;
    while (!this.overtime() && s.candidates < this.a['max-candidates']) {
      const {key} = s.order[s.index];
      const step = RULE.steps[Math.min(s.pass, RULE.steps.length - 1)];
      const from = this.best[key] ?? defaultOf(key);
      const to = moved(key, from, s.direction, step);
      const accepted = to === undefined ? false : await this.candidate(key, from, to, s.pass);
      if (this.overtime() && !accepted) break; // an abandoned candidate is tried again on resume
      if (accepted) s.movedHere = true;
      else if (s.direction === 1 && !s.movedHere) s.direction = -1;
      else {
        s.index++; s.direction = 1; s.movedHere = false;
        if (s.index >= s.order.length) { s.index = 0; s.pass++; }
      }
      this.save('state.json', s);
    }
  }

  /** The held-out evaluation of the incumbent: against the untuned defaults, against three simple bots, and its game length. */
  async final(why) {
    const moves = Object.keys(this.best).length;
    const out = {kind: 'final', why, best: this.best};
    if (moves) {
      const h = await this.versus(this.best, {}, SEEDS.heldOut, SEEDS.heldOutDeals);
      out.heldOut = {games: h.games, ...stats(h.leads), generations: round(mean(h.generations), 4)};
    } else out.heldOut = {games: 0, note: 'no move was accepted: the best vector is the defaults'};
    const r = await this.arena('advised:x,simple,simple,simple', {x: this.best}, SEEDS.againstSimple, SEEDS.againstSimpleDeals, 4);
    const done = r.records.filter((q) => q.phase === 'end' && !q.stalled);
    const mine = done.map((q) => q.players.find((p) => p.policy === 'advised:x'));
    const gens = done.map((q) => q.generations);
    out.againstThreeSimple = {games: done.length, generations: round(mean(gens), 4), generationsSe: round(se(gens), 3), rank: round(mean(mine.map((p) => p.rank)), 4),
      won: mine.filter((p) => p.rank === 1).length, vp: round(mean(mine.map((p) => p.vp)), 4),
      simpleVp: round(mean(done.flatMap((q) => q.players.filter((p) => p.policy === 'simple').map((p) => p.vp))), 4)};
    out.fourBest = await this.length(this.best, SEEDS.length, SEEDS.lengthDeals);
    if (moves) out.fourDefault = await this.length({}, SEEDS.length, SEEDS.lengthDeals);
    out.batch = (out.heldOut.games ?? 0) + out.againstThreeSimple.games + out.fourBest.games + (out.fourDefault?.games ?? 0);
    this.log(out);
    this.save('final.json', out);
  }
}

// ---------------------------------------------------------------- reading the log

/** The run so far, from log.jsonl, as text. */
export function summary(dir) {
  const file = join(dir, 'log.jsonl');
  if (!existsSync(file)) return `no log at ${file}: the tuner has not run`;
  const log = readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  const start = log.find((e) => e.kind === 'start'), verdicts = log.filter((e) => e.kind === 'verdict' && !/^abandoned/.test(e.why)), final = log.filter((e) => e.kind === 'final').at(-1);
  const games = log.reduce((n, e) => n + (e.batch ?? 0), 0);
  const accepted = verdicts.filter((v) => v.accepted), lines = [];
  const pm = (s) => (s ? `${s.diff >= 0 ? '+' : ''}${f2(s.diff)} ± ${f2(s.se)} VP` : '-');
  lines.push(`Tuning run in ${dir}`);
  lines.push(`started ${start?.t ?? '?'}; last entry ${log.at(-1)?.t}; ${verdicts.length} candidates decided, ${accepted.length} accepted; about ${games} games played`);
  lines.push(`rule: a candidate must lead the incumbent on the first ${RULE.firstLook} evaluation deals, by >= ${RULE.z} standard errors on all ${RULE.evalDeals}, ` +
    `finish four-advised games in <= ${RULE.maxGenerations} generations, and lead again by >= ${RULE.confirmZ} standard error on ${RULE.confirmDeals} fresh deals`);
  lines.push(`(a deal is played twice, seats swapped; the score is the candidate seats' mean VP minus the incumbent seats', per deal)`);
  lines.push('', accepted.length ? 'WEIGHTS THAT MOVED (each step measured against the vector before it):' : 'NO WEIGHT HAS MOVED YET.');
  for (const v of accepted) {
    lines.push(`  ${v.weight}: ${v.from} -> ${v.to}   evaluation ${pm(v.evaluation)} (${v.evaluation.z} s.e.), fresh deals ${pm(v.confirmation)}, four of it ${f1(v.length?.generations)} generations`);
  }
  const net = {};
  for (const v of accepted) net[v.weight] = {from: net[v.weight]?.from ?? v.from, to: v.to};
  if (accepted.length) {
    lines.push('', 'NET CHANGE FROM THE DEFAULTS:');
    for (const [k, c] of Object.entries(net)) lines.push(`  ${k}: ${c.from} -> ${c.to} (${c.to > c.from ? '+' : ''}${Math.round((c.to / c.from - 1) * 100)}%)`);
    lines.push(`  sum of the confirmation leads of the accepted steps: ${f1(accepted.reduce((n, v) => n + v.confirmation.diff, 0))} VP (not the held-out result; steps need not add up)`);
  }
  const rejected = verdicts.filter((v) => !v.accepted), why = {};
  for (const v of rejected) { const k = v.why.replace(/[-\d.]+( ±)? ?/g, '').replace(/\(.*\)/, '').trim(); why[k] = (why[k] ?? 0) + 1; }
  lines.push('', `REJECTED: ${rejected.length}`);
  for (const [k, n] of Object.entries(why).sort((x, y) => y[1] - x[1])) lines.push(`  ${String(n).padStart(4)}  ${k}`);
  const near = rejected.filter((v) => v.evaluation && v.evaluation.deals >= RULE.evalDeals).sort((x, y) => y.evaluation.z - x.evaluation.z).slice(0, 8);
  if (near.length) {
    lines.push('', 'NEAREST MISSES (full evaluation, not accepted):');
    for (const v of near) lines.push(`  ${v.weight}: ${v.from} -> ${v.to}   evaluation ${pm(v.evaluation)} (${v.evaluation.z} s.e.)${v.confirmation ? `, fresh deals ${pm(v.confirmation)}` : ''}; ${v.why}`);
  }
  const last = verdicts.at(-1), open = log.filter((e) => e.kind === 'evaluation').at(-1);
  if (start && last) {
    const at = start.order.findIndex((o) => o.key === (open?.weight ?? last.weight));
    lines.push('', `SEARCH: pass ${(open?.pass ?? last.pass) + 1}, weight ${at + 1} of ${start.order.length} (${open?.weight ?? last.weight}); order: ${start.order.slice(0, 12).map((o) => o.key.replace(/^value\./, '')).join(', ')}, ...`);
  }
  const ms = log.filter((e) => e.serverMs?.median != null).map((e) => e.serverMs);
  if (ms.length) lines.push(`server answer time to a small request while batches play: median ${f1(ms.map((x) => x.median).sort((x, y) => x - y)[Math.floor(ms.length / 2)])} ms, worst ${f1(Math.max(...ms.map((x) => x.worst)))} ms`);
  const trouble = log.filter((e) => e.kind === 'trouble');
  if (trouble.length) lines.push(`TROUBLE: ${trouble.length} batches failed or were stopped by the arena's guards; last: ${trouble.at(-1).note} (${trouble.at(-1).t})`);
  lines.push('');
  if (final) {
    const h = final.heldOut, s = final.againstThreeSimple;
    lines.push(`HELD OUT (${final.t}, ${final.why}):`);
    lines.push(h.games ? `  best vector against the untuned defaults, ${h.games} games on ${h.deals} deals never tuned on: ${pm(h)} per deal (${h.z} s.e.)` : `  ${h.note}`);
    lines.push(`  best vector against three simple bots, ${s.games} games: ${f2(s.generations)} ± ${f2(s.generationsSe)} generations; it wins ${s.won}, mean rank ${f2(s.rank)}, ${f1(s.vp)} VP against ${f1(s.simpleVp)}`);
    lines.push(`  four of the best vector: ${f2(final.fourBest.generations)} ± ${f2(final.fourBest.se)} generations` + (final.fourDefault ? `; four of the defaults: ${f2(final.fourDefault.generations)} ± ${f2(final.fourDefault.se)}` : ''));
  } else lines.push('HELD OUT: not evaluated yet (it runs when the search ends; `node tune.mjs --final` runs it now).');
  return lines.join('\n');
}

/** The next time the clock reads `hhmm` (local), as a timestamp. */
function nextTime(hhmm) {
  const [h, m] = hhmm.split(':').map(Number), d = new Date();
  d.setHours(h, m, 0, 0);
  if (d.getTime() <= Date.now()) d.setDate(d.getDate() + 1);
  return d.getTime();
}

async function main() {
  const a = parseArgs(process.argv.slice(2));
  if (a.summary) { console.log(summary(a.dir)); return; }
  if (a.smoke) {
    // A plumbing test: tiny batches and a rule anything passes, so that every path runs in a few minutes.
    Object.assign(RULE, {evalDeals: 10, firstLook: 4, z: -99, lengthGames: 4, maxGenerations: 99, confirmDeals: 6, confirmZ: -99});
    Object.assign(SEEDS, {heldOutDeals: 6, againstSimpleDeals: 2, lengthDeals: 4});
  }
  const t = new Tuner(a);
  if (a.prepare) { await t.prepare(); return; }
  const until = nextTime(a.until);
  t.searchUntil = until - RULE.finalMinutes * 60000;
  writeFileSync(t.file('tune.pid'), String(process.pid));
  if (existsSync(t.file('STOP'))) unlinkSync(t.file('STOP'));
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.on(sig, () => { t.child?.kill('SIGTERM'); t.log({kind: 'stop', why: `${sig}: stopped at once, no held-out evaluation`}); setTimeout(() => process.exit(130), 4000); });
  }
  console.log(`tune.mjs pid ${process.pid}: searching until ${new Date(t.searchUntil).toLocaleTimeString()}, then the held-out evaluation, done by ${new Date(until).toLocaleTimeString()}`);
  if (!a.final) await t.search();
  const why = a.final ? 'asked for with --final' : t.stopAsked() ? 'STOP file' : Date.now() > t.searchUntil ? `reached ${a.until} less ${RULE.finalMinutes} minutes` : 'candidate limit';
  await t.final(why);
  t.log({kind: 'stop', why});
  console.log(summary(a.dir));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) await main().catch((e) => { console.error(`tune: ${e.stack ?? e}`); process.exit(1); });
