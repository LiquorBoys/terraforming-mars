import {execFileSync, spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

// The playbook tools are plain JavaScript outside the TypeScript project; load them by path.
type Evidence = {game: string; date: string; gen: number | string; ref?: string; what: string; followed: boolean; vp: number | null; vpBasis?: string};
type Ledger = {applied: number; followed: number; vpFollowed: number; vpNotFollowed: number; value: number; games: number; unpriced: number; relative: number};
type Principle = {id: string; moment: string; status: string; basis?: string; when: string; do: string; why: string;
  numbers?: Array<{name: string; value: unknown; source: string}>; enforcedBy?: string; driverText?: Array<string>; evidence: Array<Evidence>; ledger: Ledger;
  trialFromGame?: number; proposedBy?: string; statusNote?: string; retiredReason?: string};
type Playbook = {thresholds?: Record<string, number>; games: Array<{key: string; name: string; date: string; decisions: number; counted: number; untagged: number}>;
  principles: Array<Principle>; retired?: Array<{id: string; origin?: string; text: string; reason: string}>};
type Report = {key: string; replaced: boolean; added: Array<string>; touched: Array<{id: string; before: string; after: string}>;
  moved: Array<{id: string; from: string; to: string; why: string}>; review: Array<{id: string; why: string}>;
  untagged: Array<{id: string}>; notApplicable: Array<{id: string; principle: string}>};
type Decision = Record<string, unknown>;
type Audit = {game: {name: string; date: string}; decisions: Array<Decision>};

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = path.join(HERE, '..', 'tools');
let R: {
  ledgerOf: (e: Array<Evidence>) => Ledger; ledgerText: (l: Ledger) => string; fill: (s: string, n?: Principle['numbers']) => string;
  problems: (pb: Playbook) => Array<string>; render: (pb: Playbook) => string; line: (p: Principle, o?: {moment?: string}) => string;
  check: (json?: string, md?: string) => Array<string>; MAX_LINES: number; JSON_PATH: string; MD_PATH: string;
};
let U: {
  applyAudit: (pb: Playbook, audit: Audit) => {playbook: Playbook; report: Report};
  auditProblems: (audit: unknown, pb: Playbook) => Array<string>;
};
let tmp: string;

beforeAll(async () => {
  const r = '../tools/render-playbook.mjs', u = '../tools/playbook-update.mjs';
  R = await import(/* @vite-ignore */ r) as typeof R;
  U = await import(/* @vite-ignore */ u) as typeof U;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'playbook-'));
});
afterAll(() => fs.rmSync(tmp, {recursive: true, force: true}));

const ev = (game: string, date: string, followed: boolean, vp: number | null, what = 'did a thing'): Evidence => ({game, date, gen: 3, what, followed, vp});
const principle = (id: string, over: Partial<Principle> = {}): Principle => {
  const p: Principle = {id, moment: 'draft', status: 'trial', basis: 'evidence', when: 'a pack is open', do: 'Take the best card', why: 'It scores',
    evidence: [], ledger: R.ledgerOf([]), trialFromGame: 0, ...over};
  p.ledger = R.ledgerOf(p.evidence);
  return p;
};
const game = (name: string, date: string) => ({key: `${date} ${name}`, name, date, decisions: 1, counted: 1, untagged: 0});
const playbook = (principles: Array<Principle>, games: Array<[string, string]> = []): Playbook =>
  ({thresholds: {promoteGames: 2, promoteVp: 3, retireVp: -3, expireGames: 6, maxActive: 25}, games: games.map(([n, d]) => game(n, d)), principles, retired: []});
const decision = (principleId: string | null, followed: boolean, vp: number | null, over: Decision = {}): Decision =>
  ({id: 'E1', gen: 4, what: 'Picked the wrong card.', principle: principleId, applies: true, followed, vp, ...over});

describe('the ledger', () => {
  it('counts cases and sums the VP on each side (values worked by hand)', () => {
    const l = R.ledgerOf([
      ev('Alpha', '2026-01-04', true, 4), ev('Alpha', '2026-01-04', true, 5),
      ev('Alpha', '2026-01-04', false, 6), ev('Beta', '2026-01-11', false, 8), ev('Beta', '2026-01-11', false, null),
    ]);
    // followed: 4 + 5 = 9. Not followed: 6 + 8 = 14 lost, written -14. Value: 9 + 14 = 23. Two games. One case unpriced.
    expect(l).toEqual({applied: 5, followed: 2, vpFollowed: 9, vpNotFollowed: -14, value: 23, games: 2, unpriced: 1, relative: 0});
    expect(R.ledgerText(l)).toBe('[applied 5, followed 2: +9 VP when followed, -14 when not; 1 not estimated]');
    expect(R.ledgerText({...l, unpriced: 0})).toBe('[applied 5, followed 2: +9 VP when followed, -14 when not]');
  });

  it('keeps the sign when following cost points or deviating gained them', () => {
    // Followed and it cost 1: -1 on the followed side. Not followed and that was right by 2: +2 on the other side.
    const l = R.ledgerOf([ev('Alpha', '2026-01-04', true, -1), ev('Alpha', '2026-01-04', false, -2)]);
    expect(l).toMatchObject({vpFollowed: -1, vpNotFollowed: 2, value: -3, games: 1});
    expect(R.ledgerText(l)).toBe('[applied 2, followed 1: -1 VP when followed, +2 when not]');
  });

  it('says how much of the total is VP a rival gained rather than VP the seat lost', () => {
    // 8 and 3 went to a rival; 2 came out of our own score. 13 lost in all, 11 of it relative.
    const l = R.ledgerOf([
      {...ev('Alpha', '2026-01-04', false, 8), vpBasis: 'relative'}, {...ev('Beta', '2026-01-11', false, 3), vpBasis: 'relative'},
      ev('Beta', '2026-01-11', false, 2)]);
    expect(l).toMatchObject({vpNotFollowed: -13, relative: 11});
    expect(R.ledgerText(l)).toBe('[applied 3, followed 0: -13 VP when not; 11 of it VP rivals gained, not VP we lost]');
  });

  it('says so when there is no case, or no estimate', () => {
    expect(R.ledgerText(R.ledgerOf([]))).toBe('[no audited case yet]');
    expect(R.ledgerText(R.ledgerOf([ev('Alpha', '2026-01-04', true, null), ev('Beta', '2026-01-11', true, null)]))).toBe('[applied 2, followed 2: VP not estimated]');
    expect(R.ledgerText(R.ledgerOf([ev('Alpha', '2026-01-04', false, 1.5)]))).toBe('[applied 1, followed 0: -1.5 VP when not]');
    expect(R.ledgerOf([ev('Alpha', '2026-01-04', false, 0)]).vpNotFollowed).toBe(0); // not -0, which JSON would write as 0 and a check would then call stale
    expect(Object.is(R.ledgerOf([ev('Alpha', '2026-01-04', false, 0)]).vpNotFollowed, -0)).toBe(false);
  });
});

describe('rendering', () => {
  const pb = (): Playbook => playbook([
    principle('late-thing', {moment: 'endgame', status: 'active', when: 'The game is ending.', do: 'Run `endgame`', why: 'It buys {more} VP',
      numbers: [{name: 'more', value: 4, source: 'a test'}], enforcedBy: '`endgame`', evidence: [ev('Alpha', '2026-01-04', false, 3)]}),
    principle('early-thing', {moment: 'opening', status: 'active'}),
    principle('trial-thing', {moment: 'action', status: 'trial'}),
    principle('gone-thing', {moment: 'draft', status: 'retired', retiredReason: 'it cost points'}),
  ], [['Alpha', '2026-01-04']]);

  it('puts a principle on one line with its numbers filled in and its ledger in brackets', () => {
    expect(R.line(pb().principles[0]!)).toBe(
      '- **late-thing**: when the game is ending, run `endgame`. Why: It buys 4 VP. Driver: `endgame`. [applied 1, followed 0: -3 VP when not]');
    expect(R.line(pb().principles[1]!)).toBe(
      '- **early-thing**: when a pack is open, take the best card. Why: It scores. Driver: nothing checks this. [no audited case yet]');
  });

  it('lists active principles by moment of the game, then the ones on trial, and never the retired ones', () => {
    const text = R.render(pb()), at = (s: string) => text.indexOf(s);
    expect(at('## Opening')).toBeGreaterThan(0);
    expect(at('## Opening')).toBeLessThan(at('**early-thing**'));
    expect(at('**early-thing**')).toBeLessThan(at('## Last two generations'));
    expect(at('## Last two generations')).toBeLessThan(at('**late-thing**'));
    expect(at('**late-thing**')).toBeLessThan(at('## On trial'));
    expect(at('## On trial')).toBeLessThan(at('**trial-thing** (action phase)'));
    expect(text).not.toContain('gone-thing');
    expect(text).not.toContain('## Draft'); // no active principle there, so no empty heading
    expect(text).toContain('Ledger: 1 audited games, the latest Alpha (2026-01-04).');
  });

  it('refuses text that names a number the principle does not define', () => {
    expect(() => R.fill('wait {n} turns', [])).toThrow(/\{n\}/);
    expect(R.fill('wait {n} turns', [{name: 'n', value: 2, source: 'x'}])).toBe('wait 2 turns');
    const bad = pb(); bad.principles[1]!.do = 'Keep {missing} cards';
    expect(R.problems(bad).join('\n')).toMatch(/early-thing.*\{missing\}/);
  });

  it('finds what is wrong with a playbook', () => {
    expect(R.problems(pb())).toEqual([]);
    const stale = pb(); stale.principles[0]!.ledger = {...stale.principles[0]!.ledger, applied: 7};
    expect(R.problems(stale).join('\n')).toMatch(/late-thing.*stored ledger.*not what its evidence gives/);
    const twice = pb(); twice.principles[2]!.id = 'early-thing';
    expect(R.problems(twice).join('\n')).toMatch(/used twice/);
    const moment = pb(); moment.principles[1]!.moment = 'midgame';
    expect(R.problems(moment).join('\n')).toMatch(/moment "midgame"/);
    const noReason = pb(); delete noReason.principles[3]!.retiredReason;
    expect(R.problems(noReason).join('\n')).toMatch(/gone-thing.*retiredReason/);
    const leak = pb(); leak.principles[0]!.evidence[0]!.what = 'see game g49878dc34cc0';
    leak.principles[0]!.ledger = R.ledgerOf(leak.principles[0]!.evidence);
    expect(R.problems(leak).join('\n')).toMatch(/player or game id/);
    const many = pb(); many.thresholds = {maxActive: 1};
    expect(R.problems(many).join('\n')).toMatch(/2 active principles, over the limit of 1/);
  });

  it('--check fails on a stale playbook.md and passes once it is rendered again', () => {
    const json = path.join(tmp, 'check', 'playbook.json'), md = path.join(tmp, 'check', 'playbook.md');
    fs.mkdirSync(path.dirname(json), {recursive: true});
    fs.writeFileSync(json, JSON.stringify(pb()));
    const run = (...args: Array<string>) => spawnSync('node', [path.join(TOOLS, 'render-playbook.mjs'), '--playbook', json, ...args], {encoding: 'utf8'});
    expect(run('--check').status).toBe(1); // no playbook.md yet
    expect(run().status).toBe(0);
    expect(run('--check').status).toBe(0);
    fs.writeFileSync(md, fs.readFileSync(md, 'utf8').replace('take the best card', 'take any card'));
    const stale = run('--check');
    expect(stale.status).toBe(1);
    expect(stale.stderr).toMatch(/playbook\.md is stale: line \d+ differs/);
    const edited = pb(); edited.principles[0]!.ledger.applied = 9; // a ledger edited by hand
    fs.writeFileSync(json, JSON.stringify(edited));
    expect(run('--check').stderr).toMatch(/stored ledger/);
  });
});

describe('the playbook in the skill', () => {
  it('is sound, and playbook.md is what it renders', () => {
    expect(R.check()).toEqual([]);
  });

  it('is short enough to read at every start gate, and every case names an audited game by name and date', () => {
    const pb = JSON.parse(fs.readFileSync(R.JSON_PATH, 'utf8')) as Playbook;
    expect(fs.readFileSync(R.MD_PATH, 'utf8').split('\n').length - 1).toBeLessThanOrEqual(R.MAX_LINES);
    expect(pb.principles.filter((p) => p.status === 'active').length).toBeLessThanOrEqual(25);
    const games = new Set(pb.games.map((g) => g.key));
    for (const p of pb.principles) for (const e of p.evidence) expect(games.has(`${e.date} ${e.game}`), `${p.id}: ${e.game}`).toBe(true);
    for (const p of pb.principles) if (p.basis === 'evidence' && p.status === 'active') expect(p.ledger.games, p.id).toBeGreaterThanOrEqual(2);
    expect(JSON.stringify(pb)).not.toMatch(/\b[pgs][0-9a-f]{10,40}\b/);
  });

  it('cites only driver output that the driver really prints, and numbers that are what their source says', () => {
    const pb = JSON.parse(fs.readFileSync(R.JSON_PATH, 'utf8')) as Playbook;
    const scripts = path.join(path.dirname(R.JSON_PATH), '..', 'scripts');
    const code = fs.readdirSync(scripts).filter((f) => f.endsWith('.js')).map((f) => fs.readFileSync(path.join(scripts, f), 'utf8')).join('\n');
    const cited = pb.principles.filter((p) => p.status !== 'retired').flatMap((p) => (p.driverText ?? []).map((text) => ({id: p.id, text})));
    expect(cited.length).toBeGreaterThan(20);
    for (const c of cited) expect(code.includes(c.text), `${c.id} cites "${c.text}", which no script in the skill contains`).toBe(true);
    const weights = (createRequire(import.meta.url)(path.join(scripts, 'value.js')) as {WEIGHTS: Record<string, unknown>}).WEIGHTS;
    const fromModel = pb.principles.flatMap((p) => (p.numbers ?? []).map((n) => ({id: p.id, n, key: /^scripts\/value\.js WEIGHTS\.(\w+)/.exec(n.source)?.[1]}))).filter((x) => x.key);
    expect(fromModel.length).toBeGreaterThanOrEqual(5);
    for (const x of fromModel) expect(weights[x.key!], `${x.id}: ${x.n.name} is ${String(x.n.value)} but value.js WEIGHTS.${x.key} is not`).toBe(x.n.value);
  });
});

describe('applying an audit', () => {
  // One principle on trial with one case from an earlier game, one active principle, one game in the ledger.
  const start = () => playbook([
    principle('pick-well', {evidence: [ev('Alpha', '2026-01-04', false, 2)]}),
    principle('trade-often', {moment: 'action', status: 'active', evidence: [ev('Alpha', '2026-01-04', true, 1)]}),
  ], [['Alpha', '2026-01-04']]);
  const beta = (decisions: Array<Decision>): Audit => ({game: {name: 'Beta', date: '2026-01-11'}, decisions});

  it('appends the cases, recomputes the ledgers and promotes a principle that has earned it', () => {
    const {playbook: pb, report} = U.applyAudit(start(), beta([
      decision('pick-well', false, 1.5),
      decision('trade-often', true, -1, {id: 'E2'}),
      decision(null, false, 0.4, {id: 'E3', what: 'A driver fault.'}),
      decision('trade-often', false, 9, {id: 'E4', applies: false}),
    ]));
    const pick = pb.principles.find((p) => p.id === 'pick-well')!, trade = pb.principles.find((p) => p.id === 'trade-often')!;
    // pick-well: 2 (Alpha) + 1.5 (Beta) = 3.5 lost by not following, in two games: over the bar of 2 games and 3 VP.
    expect(pick.ledger).toEqual({applied: 2, followed: 0, vpFollowed: 0, vpNotFollowed: -3.5, value: 3.5, games: 2, unpriced: 0, relative: 0});
    expect(pick.status).toBe('active');
    expect(pick.statusNote).toMatch(/^promoted when Beta \(2026-01-11\) was applied/);
    expect(pick.evidence[1]).toEqual({game: 'Beta', date: '2026-01-11', gen: 4, ref: 'E1', what: 'Picked the wrong card.', followed: false, vp: 1.5});
    // trade-often: +1 then -1 when followed; the decision marked applies: false is not a case.
    expect(trade.ledger).toMatchObject({applied: 2, followed: 2, vpFollowed: 0, value: 0});
    expect(report.moved).toEqual([expect.objectContaining({id: 'pick-well', from: 'trial', to: 'active'})]);
    expect(report.untagged.map((u) => u.id)).toEqual(['E3']);
    expect(report.notApplicable).toEqual([{id: 'E4', principle: 'trade-often'}]);
    expect(pb.games.map((g) => g.key)).toEqual(['2026-01-04 Alpha', '2026-01-11 Beta']);
    expect(pb.games[1]).toMatchObject({decisions: 4, counted: 2, untagged: 1});
    expect(R.problems(pb)).toEqual([]);
  });

  it('does not promote on one game, or on two games worth under 3 VP', () => {
    const oneGame = U.applyAudit(playbook([principle('pick-well')], []), beta([decision('pick-well', false, 10)])).playbook;
    expect(oneGame.principles[0]!.status).toBe('trial');
    const small = U.applyAudit(start(), beta([decision('pick-well', false, 0.9)])).playbook; // 2 + 0.9 = 2.9
    expect(small.principles[0]!.status).toBe('trial');
    const enough = U.applyAudit(start(), beta([decision('pick-well', false, 1)])).playbook; // 2 + 1 = 3
    expect(enough.principles[0]!.status).toBe('active');
  });

  it('retires a principle on trial when following it has cost 3 VP over two games', () => {
    const pb = playbook([principle('pick-well', {evidence: [ev('Alpha', '2026-01-04', true, -2)]})], [['Alpha', '2026-01-04']]);
    const out = U.applyAudit(pb, beta([decision('pick-well', true, -1)]));
    expect(out.playbook.principles[0]).toMatchObject({status: 'retired', retiredReason: expect.stringMatching(/following it cost: value -3 VP/)});
    expect(R.render(out.playbook)).not.toContain('pick-well');
    const notYet = U.applyAudit(pb, beta([decision('pick-well', true, -0.5)])).playbook; // -2.5
    expect(notYet.principles[0]!.status).toBe('trial');
  });

  it('retires a principle still on trial six audited games after it went on trial, and not after five', () => {
    const five: Array<[string, string]> = [1, 2, 3, 4, 5].map((n) => [`Game ${n}`, `2026-01-0${n}`]);
    const idle = () => principle('pick-well', {trialFromGame: 0});
    const sixth = U.applyAudit(playbook([idle()], five), beta([decision(null, false, 0)]));
    expect(sixth.playbook.principles[0]).toMatchObject({status: 'retired', retiredReason: expect.stringMatching(/still on trial after 6 audited games/)});
    const fifth = U.applyAudit(playbook([idle()], five.slice(0, 4)), beta([decision(null, false, 0)]));
    expect(fifth.playbook.principles[0]!.status).toBe('trial');
    // A principle that went on trial when two games were already in counts from there.
    const later = U.applyAudit(playbook([principle('pick-well', {trialFromGame: 2})], five), beta([decision(null, false, 0)]));
    expect(later.playbook.principles[0]!.status).toBe('trial');
  });

  it('puts a proposed principle on trial with its first case, and takes it out again if the proposal is withdrawn', () => {
    const proposal = {id: 'watch-oceans', moment: 'action', when: 'few oceans are left', do: 'Place ours first', why: 'A TR',
      numbers: [{name: 'few', value: 3, source: 'this audit'}], enforcedBy: 'nothing'};
    const first = U.applyAudit(start(), beta([decision(null, false, 2, {principle: undefined, new: proposal})]));
    const p = first.playbook.principles.find((x) => x.id === 'watch-oceans')!;
    expect(p).toMatchObject({status: 'trial', basis: 'evidence', proposedBy: '2026-01-11 Beta', trialFromGame: 2, when: 'few oceans are left'});
    expect(p.ledger).toMatchObject({applied: 1, followed: 0, vpNotFollowed: -2});
    expect(first.report.added).toEqual(['watch-oceans']);
    expect(R.render(first.playbook)).toContain('**watch-oceans** (action phase)');
    const withdrawn = U.applyAudit(first.playbook, beta([decision('pick-well', false, 1)]));
    expect(withdrawn.playbook.principles.map((x) => x.id)).toEqual(['pick-well', 'trade-often']);
  });

  it('changes nothing when the same audit is applied twice, and replaces a game when its audit is corrected', () => {
    const audit = beta([decision('pick-well', false, 1.5), decision('trade-often', true, 2, {id: 'E2'})]);
    const once = U.applyAudit(start(), audit), twice = U.applyAudit(once.playbook, audit);
    expect(JSON.stringify(twice.playbook)).toBe(JSON.stringify(once.playbook));
    expect(twice.report).toMatchObject({replaced: true, touched: [], moved: []});
    const corrected = U.applyAudit(once.playbook, beta([decision('pick-well', false, 4), decision('trade-often', true, 2, {id: 'E2'})]));
    const pick = corrected.playbook.principles.find((p) => p.id === 'pick-well')!;
    expect(pick.evidence.map((e) => e.vp)).toEqual([2, 4]); // the 1.5 is gone, not added to
    expect(pick.ledger).toMatchObject({applied: 2, vpNotFollowed: -6});
    expect(corrected.playbook.games).toHaveLength(2);
  });

  it('keeps cases in game order whatever order the audits arrive in', () => {
    const early: Audit = {game: {name: 'Aardvark', date: '2025-12-28'}, decisions: [decision('pick-well', false, 1)]};
    const pb = U.applyAudit(U.applyAudit(start(), beta([decision('pick-well', false, 1.5)])).playbook, early).playbook;
    expect(pb.principles[0]!.evidence.map((e) => e.game)).toEqual(['Aardvark', 'Alpha', 'Beta']);
    expect(pb.games.map((g) => g.name)).toEqual(['Aardvark', 'Alpha', 'Beta']);
  });

  it('never moves an active principle, and lists it for review when its evidence has turned against it', () => {
    const pb = playbook([principle('trade-often', {status: 'active', evidence: [
      ev('Alpha', '2026-01-04', true, -1), ev('Alpha', '2026-01-04', true, -1), ev('Alpha', '2026-01-04', true, -1)]})], [['Alpha', '2026-01-04']]);
    const out = U.applyAudit(pb, beta([decision('trade-often', true, -2)]));
    expect(out.playbook.principles[0]!.status).toBe('active');
    expect(out.report.review).toEqual([expect.objectContaining({id: 'trade-often'})]);
  });

  it('refuses an audit it cannot use, says everything that is wrong, and leaves the playbook alone', () => {
    const before = start(), copy = JSON.stringify(before);
    const bad: Audit = {game: {name: 'Beta', date: '11 Jan'}, decisions: [
      decision('no-such-principle', false, 1),
      decision('pick-well', false, 'two' as unknown as number, {id: 'E2'}),
      {id: 'E3', gen: 2, what: 'x', principle: 'pick-well', applies: true, vp: 1},
      decision('pick-well', false, 1, {id: 'E4', what: 'the seat p0123456789ab passed'}),
      decision('pick-well', false, 1, {id: 'E5', new: {id: 'x', moment: 'draft', when: 'a', do: 'b', why: 'c'}}),
    ]};
    let message = '';
    try { U.applyAudit(before, bad); } catch (e) { message = (e as Error).message; }
    expect(message).toMatch(/game\.date is missing or is not YYYY-MM-DD/);
    expect(message).toMatch(/E1: there is no principle "no-such-principle"/);
    expect(message).toMatch(/E2: "vp" must be a number, or null/);
    expect(message).toMatch(/E3: "followed" must be true or false/);
    expect(message).toMatch(/E4: "what" carries what looks like a player or game id/);
    expect(message).toMatch(/E5: give "principle" or "new", not both/);
    expect(JSON.stringify(before)).toBe(copy);
    expect(() => U.applyAudit(before, {game: {name: 'Beta', date: '2026-01-11'}} as unknown as Audit)).toThrow(/"decisions" is missing/);
  });

  it('runs from the command line: writes both files, and the result passes --check', () => {
    const dir = path.join(tmp, 'cli'); fs.mkdirSync(dir, {recursive: true});
    const json = path.join(dir, 'playbook.json'), auditFile = path.join(dir, 'audit.json');
    fs.writeFileSync(json, JSON.stringify(start()));
    fs.writeFileSync(auditFile, JSON.stringify(beta([decision('pick-well', false, 1.5)])));
    const out = execFileSync('node', [path.join(TOOLS, 'playbook-update.mjs'), auditFile, '--playbook', json], {encoding: 'utf8'});
    expect(out).toContain('pick-well (active): [applied 1, followed 0: -2 VP when not] -> [applied 2, followed 0: -3.5 VP when not]');
    expect(out).toContain('MOVED pick-well: trial -> active');
    expect(fs.readFileSync(path.join(dir, 'playbook.md'), 'utf8')).toContain('**pick-well**: when a pack is open, take the best card.');
    expect(R.check(json, path.join(dir, 'playbook.md'))).toEqual([]);
    const dry = fs.readFileSync(json, 'utf8');
    execFileSync('node', [path.join(TOOLS, 'playbook-update.mjs'), auditFile, '--playbook', json, '--dry-run'], {encoding: 'utf8'});
    expect(fs.readFileSync(json, 'utf8')).toBe(dry);
    fs.writeFileSync(auditFile, JSON.stringify(beta([decision('nope', false, 1)])));
    const fail = spawnSync('node', [path.join(TOOLS, 'playbook-update.mjs'), auditFile, '--playbook', json], {encoding: 'utf8'});
    expect(fail.status).toBe(1);
    expect(fail.stderr).toMatch(/there is no principle "nope"/);
    expect(fs.readFileSync(json, 'utf8')).toBe(dry);
  });
});
