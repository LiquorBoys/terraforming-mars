import {afterEach, describe, expect, it, vi} from 'vitest';
import type {WebClient} from '@slack/web-api';
import {
  dispatchClaudeSeat,
  notifyGameCreated,
  runnerConfig,
  signRunnerRequest,
  verifyRunnerSignature,
} from '../src/runner.js';
import {
  formatClaudeStatus,
  onClaudeStatus,
  parseClaudeStatus,
} from '../src/handlers/onClaudeStatus.js';
import {buildHostSummaryFromGameModel, dmHostSummary} from '../src/slack/notify.js';

const SECRET = 's'.repeat(64);
const NOW = 1_800_000_000;
const SEAT = {playerUrl: 'https://tm.example/player?id=pc0ffee', gameName: 'Mars-42', hostUserId: 'U0HOST123', gameId: 'gabc123'};

afterEach(() => {
  delete process.env.CLAUDE_RUNNER_URL;
  delete process.env.CLAUDE_RUNNER_SECRET;
  delete process.env.SLACK_LOG_CHANNEL;
});

describe('runner config', () => {
  it('needs both the URL and the secret', () => {
    expect(runnerConfig()).toBeUndefined();
    process.env.CLAUDE_RUNNER_URL = 'https://runner.example/';
    expect(runnerConfig()).toBeUndefined();
    process.env.CLAUDE_RUNNER_SECRET = SECRET;
    expect(runnerConfig()).toEqual({url: 'https://runner.example', secret: SECRET});
  });
});

describe('request signing', () => {
  it('produces the same signature as the runner implementation', async () => {
    // The runner is plain JavaScript outside the TypeScript project; load it by path.
    const path = '../claude-runner/sign.mjs';
    const runner = await import(/* @vite-ignore */ path) as {
      sign: (secret: string, ts: string, body: string) => string;
      verify: (secret: string, ts: string, sig: string, body: string, now: number) => string | undefined;
    };
    const body = JSON.stringify(SEAT);
    const ours = signRunnerRequest(SECRET, String(NOW), body);
    expect(ours).toBe(runner.sign(SECRET, String(NOW), body));
    expect(runner.verify(SECRET, String(NOW), ours, body, NOW)).toBeUndefined();
    expect(verifyRunnerSignature(SECRET, String(NOW), runner.sign(SECRET, String(NOW), body), body, NOW)).toBeUndefined();
  });

  it('rejects a wrong secret, a changed body, an old timestamp and missing headers', () => {
    const body = '{"a":1}';
    const sig = signRunnerRequest(SECRET, String(NOW), body);
    expect(verifyRunnerSignature(SECRET, String(NOW), sig, body, NOW)).toBeUndefined();
    expect(verifyRunnerSignature('x'.repeat(64), String(NOW), sig, body, NOW)).toBe('signature does not match');
    expect(verifyRunnerSignature(SECRET, String(NOW), sig, '{"a":2}', NOW)).toBe('signature does not match');
    expect(verifyRunnerSignature(SECRET, String(NOW), sig, body, NOW + 301)).toMatch(/more than 300s/);
    expect(verifyRunnerSignature(SECRET, undefined, sig, body, NOW)).toMatch(/X-TM-Timestamp/);
    expect(verifyRunnerSignature(SECRET, String(NOW), undefined, body, NOW)).toMatch(/X-TM-Signature/);
  });
});

describe('dispatchClaudeSeat', () => {
  const cfg = {url: 'https://runner.example', secret: SECRET};

  it('POSTs a verifiable request to /seat', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{"accepted":true}', {status: 202}));
    expect(await dispatchClaudeSeat(cfg, SEAT, fetchImpl as unknown as typeof fetch)).toEqual({ok: true});
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://runner.example/seat');
    const headers = init!.headers as Record<string, string>;
    const body = init!.body as string;
    expect(JSON.parse(body)).toEqual(SEAT);
    expect(verifyRunnerSignature(SECRET, headers['X-TM-Timestamp'], headers['X-TM-Signature'], body)).toBeUndefined();
  });

  it("passes the runner's own reason through when it declines", async () => {
    const fetchImpl = vi.fn(async () => new Response('{"error":"Claude is already playing 2 games, which is the limit."}', {status: 429}));
    expect(await dispatchClaudeSeat(cfg, SEAT, fetchImpl as unknown as typeof fetch))
      .toEqual({ok: false, reason: 'Claude is already playing 2 games, which is the limit.'});
  });

  it('reports an unreachable runner instead of throwing', async () => {
    const fetchImpl = vi.fn(async () => { throw Object.assign(new TypeError('fetch failed'), {cause: {code: 'ECONNREFUSED'}}); });
    expect(await dispatchClaudeSeat(cfg, SEAT, fetchImpl as unknown as typeof fetch))
      .toEqual({ok: false, reason: "Claude's machine could not be reached (ECONNREFUSED)"});
  });
});

describe('notifyGameCreated', () => {
  it('POSTs the game, seed included, to /game', async () => {
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{"accepted":true}', {status: 202}));
    const game = {
      gameId: 'gabc123', spectatorId: 'sabc123', name: 'Mars-42', seed: 0.25,
      players: [{color: 'red', name: 'Alice', slackUserId: 'U_ALICE'}, {color: 'orange', name: 'Claude', claude: true as const}],
    };
    expect(await notifyGameCreated({url: 'https://runner.example', secret: SECRET}, game, fetchImpl as unknown as typeof fetch)).toEqual({ok: true});
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe('https://runner.example/game');
    expect(JSON.parse(init!.body as string)).toEqual(game);
  });
});

describe('league records (claude-runner/league.mjs)', () => {
  const player = (color: string, name: string, vp: number, mc: number, extra: Record<string, unknown> = {}) => ({
    id: 'p' + color, color, name, terraformRating: 30, megacredits: mc, steel: 4, steelValue: 2, titanium: 3, titaniumValue: 3,
    cardsInHandNbr: 1, actionsTakenThisGame: 50, timer: {sumElapsed: 600000}, tableau: [{name: 'Corp ' + color}, {name: 'A card'}],
    victoryPointsByGeneration: [20, vp],
    victoryPointsBreakdown: {terraformRating: 30, milestones: 5, awards: 0, greenery: 3, city: 2, victoryPoints: vp - 40, total: vp},
    ...extra,
  });
  const spec = {
    game: {
      name: 'Mars-42', generation: 9, phase: 'end',
      gameOptions: {boardName: 'tharsis', expansions: {prelude: true, turmoil: false}, twoCorpsVariant: false, draftVariant: true, solarPhaseOption: false, randomMA: 'Limited synergy'},
      awards: [{name: 'Banker', color: 'red', playerName: 'Alice', scores: [{color: 'red', score: 3}, {color: 'blue', score: 9}]}, {name: 'Miner', scores: []}],
      milestones: [{name: 'Mayor', color: 'blue', playerName: 'Bob', scores: []}, {name: 'Builder', scores: []}],
    },
    players: [player('red', 'Alice', 70, 10), player('blue', 'Bob', 80, 0), player('orange', 'Claude', 70, 25)],
  };
  const meta = {
    gameId: 'gabc123', name: 'Mars-42', createdAt: '2026-11-18T00:00:00.000Z', seed: 0.25,
    players: [{color: 'red', name: 'Alice', key: 'u_aaa'}, {color: 'blue', name: 'Bob', key: 'u_bbb'}, {color: 'orange', name: 'Claude', key: 'claude-opus', claudeModel: 'opus'}],
  };
  type League = {
    buildSummary: (meta: unknown, spec: unknown, endedAt: string) => {
      seed: number; expansions: Array<string>; awards: Array<unknown>; milestones: Array<unknown>;
      players: Array<{key: string; rank: number; corps: Array<string>; claudeModel?: string; cardsPlayed: number; vpParts: Record<string, number>}>;
    };
    buildFull: (summary: unknown, spec: unknown, logs: unknown) => unknown;
    personKey: (salt: string, id: string) => string;
  };
  const load = async () => { const path = '../claude-runner/league.mjs'; return await import(/* @vite-ignore */ path) as League; };

  it('ranks by VP then M€, and records corporation, seed, model and who funded what', async () => {
    const {buildSummary} = await load();
    const s = buildSummary(meta, spec, '2026-11-18T02:00:00.000Z');
    expect(s.players.map((p) => [p.key, p.rank])).toEqual([['u_aaa', 3], ['u_bbb', 1], ['claude-opus', 2]]);
    expect(s.players[2]).toMatchObject({corps: ['Corp orange'], claudeModel: 'opus', cardsPlayed: 1});
    expect(s.players[0]!.vpParts).toEqual({terraformRating: 30, milestones: 5, awards: 0, greenery: 3, city: 2, victoryPoints: 30, other: 0});
    expect(s.seed).toBe(0.25);
    // Global-parameter steps are carried through only when the server reported them.
    type WithSteps = {globalSteps?: Record<string, number>};
    expect((s.players[0] as unknown as WithSteps).globalSteps).toBeUndefined();
    const counted = {...spec, players: spec.players.map((q, i) => ({...q, globalParameterSteps: i === 0 ? {oceans: 2, oxygen: 0, temperature: 5, venus: 0, 'moon-habitat': 0} : {}}))};
    const s2 = buildSummary(meta, counted, 'x');
    expect((s2.players[0] as unknown as WithSteps).globalSteps).toEqual({oceans: 2, oxygen: 0, temperature: 5, venus: 0});
    expect((s2.players[1] as unknown as WithSteps).globalSteps).toBeUndefined();
    expect(s.expansions).toEqual(['prelude']);
    expect(s.awards).toEqual([{name: 'Banker', fundedBy: 'red', scores: [{color: 'red', score: 3}, {color: 'blue', score: 9}]}]);
    expect(s.milestones).toEqual([{name: 'Mayor', claimedBy: 'blue'}]);
  });

  it('finds a corporation merged in with the Merger prelude, and both in the two-corporation variant', async () => {
    const path = '../claude-runner/league.mjs';
    const {corporationsOf} = await import(/* @vite-ignore */ path) as {corporationsOf: (tableau: Array<{name: string}>, two: boolean) => Array<string>};
    const t = (...names: Array<string>) => names.map((name) => ({name}));
    expect(corporationsOf(t('Valley Trust', 'Metals Company', 'Merger', 'Poseidon', 'Smelting Plant'), false)).toEqual(['Valley Trust', 'Poseidon']);
    expect(corporationsOf(t('Splice', 'Biosphere Support', 'Ants'), false)).toEqual(['Splice']);
    expect(corporationsOf(t('Helion', 'Ecoline', 'Merger', 'Vitor'), true)).toEqual(['Helion', 'Ecoline', 'Vitor']);
    expect(corporationsOf(t('Helion', 'Merger'), false)).toEqual(['Helion']);
  });

  it('finds a second merger made with Double Down from the game log', async () => {
    const path = '../claude-runner/league.mjs';
    const {corporationsOf, mergedCorporations} = await import(/* @vite-ignore */ path) as {
      corporationsOf: (tableau: Array<{name: string}>, two: boolean, merged?: Array<string>) => Array<string>;
      mergedCorporations: (color: string, logs: unknown) => Array<string>;
    };
    const played = (color: string, card: string) => ({message: '${0} played ${1}', data: [{type: 2, value: color}, {type: 3, value: card}]});
    // The first generation of a real game: blue plays Merger, then Double Down copies it.
    const log = [[played('blue', 'Teractor'), played('green', 'Tharsis Republic'), played('blue', 'Merger'), played('blue', 'EcoTec'),
      played('blue', 'Double Down'), played('blue', 'Merger'), played('green', 'Board of Directors'), played('blue', 'Ecoline')]];
    expect(mergedCorporations('blue', log)).toEqual(['EcoTec', 'Ecoline']);
    expect(mergedCorporations('green', log)).toEqual([]);
    const tableau = ['Teractor', 'Merger', 'EcoTec', 'Double Down', 'Ecoline', 'Sponsors'].map((name) => ({name}));
    expect(corporationsOf(tableau, false, mergedCorporations('blue', log))).toEqual(['Teractor', 'EcoTec', 'Ecoline']);
  });

  it('works out whether the Mars Nomads ended boxed in, and who sealed them', async () => {
    const path = '../claude-runner/league.mjs';
    const {neighbours, nomadsAtEnd} = await import(/* @vite-ignore */ path) as {
      neighbours: (id: string) => Array<string>;
      nomadsAtEnd: (spec: unknown, logs: unknown) => {space: string; owner: string | null; boxedIn: boolean; sealedBy: string | null} | undefined;
    };
    // Corner of the top row and the centre space, worked out by hand from the grid layout.
    expect(neighbours('03').sort()).toEqual(['04', '08', '09']);
    expect(neighbours('33').sort()).toEqual(['24', '25', '32', '34', '41', '42']);

    const around = neighbours('33');
    const board = (openId?: string) => [
      {id: '33', spaceType: 'land', bonus: [], nomads: true},
      ...around.map((id) => (id === openId ? {id, spaceType: 'land', bonus: []} :
        id === '24' ? {id, spaceType: 'ocean', bonus: []} : // an empty ocean space is reserved, so it does not free them
          {id, spaceType: 'land', bonus: [], tileType: 2, color: 'red'})),
    ];
    const players = [{color: 'blue', tableau: [{name: 'Helion'}, {name: 'Mars Nomads'}]}, {color: 'red', tableau: [{name: 'Ecoline'}]}];
    const placed = (color: string, id: string) => ({message: '${0} ${1} ${2} at ${3}', data: [{type: 2, value: color}, {type: 0, value: 'placed'}, {type: 0, value: 'city tile'}, {type: 13, value: id}]});
    const logs = [[placed('blue', '25'), placed('red', '60')], [placed('red', '42')]];

    expect(nomadsAtEnd({game: {spaces: board()}, players}, logs)).toEqual({space: '33', owner: 'blue', boxedIn: true, sealedBy: 'red'});
    expect(nomadsAtEnd({game: {spaces: board('41')}, players}, logs)).toEqual({space: '33', owner: 'blue', boxedIn: false, sealedBy: null});
    expect(nomadsAtEnd({game: {spaces: [{id: '33', spaceType: 'land', bonus: []}]}, players}, logs)).toBeUndefined();
  });

  it('keeps player ids and Slack ids out of what gets published', async () => {
    const {buildSummary, buildFull, personKey} = await load();
    const full = JSON.stringify(buildFull(buildSummary(meta, spec, 'x'), spec, [[]]));
    expect(full).not.toContain('"id":"pred"');
    const key = personKey('salt', 'U0ALICE1234');
    expect(key).toMatch(/^u_[0-9a-f]{12}$/);
    expect(key).toBe(personKey('salt', 'U0ALICE1234'));
    expect(key).not.toBe(personKey('other salt', 'U0ALICE1234'));
  });
});

describe('host summary when a runner is configured', () => {
  const players = [
    {id: 'pALICE', name: 'Alice', color: 'red' as const},
    {id: 'pCLAUDE', name: 'Claude', color: 'orange' as const},
  ];
  const claude = {color: 'orange' as const, operatorUserId: 'U_OP'};
  const summaryFor = (claudeResult: Parameters<typeof buildHostSummaryFromGameModel>[2][number]) =>
    buildHostSummaryFromGameModel(players, {red: 'U_ALICE'}, [{slackUserId: 'U_ALICE', ok: true, color: 'red'}, claudeResult],
      'https://tm.example', 'Mars-42', 'https://tm.example/game?id=g1', undefined, undefined, claude);
  const hostText = async (summary: ReturnType<typeof summaryFor>) => {
    const posted: Array<{blocks: unknown}> = [];
    const client = {
      conversations: {open: async () => ({channel: {id: 'D1'}})},
      chat: {postMessage: async (a: {blocks: unknown}) => { posted.push(a); return {ok: true}; }},
    } as unknown as WebClient;
    await dmHostSummary(client, 'U_HOST', summary);
    return JSON.stringify(posted[0]!.blocks);
  };

  it('says Claude is joining on its own when the runner took the seat', async () => {
    const summary = summaryFor({slackUserId: 'U_OP', ok: true, color: 'orange', viaRunner: true});
    expect(summary.players.find((p) => p.color === 'orange')).toMatchObject({isClaude: true, claudeAuto: true, dmFailed: false});
    const text = await hostText(summary);
    expect(text).toContain('joining on its own');
    expect(text).not.toContain('link sent to');
  });

  it('says why the runner declined when the seat fell back to the operator', async () => {
    const summary = summaryFor({slackUserId: 'U_OP', ok: true, color: 'orange', runnerNote: 'Claude is already playing 2 games, which is the limit.'});
    expect(summary.players.find((p) => p.color === 'orange')!.claudeAuto).toBeUndefined();
    const text = await hostText(summary);
    expect(text).toContain('Claude could not join on its own: Claude is already playing 2 games');
    expect(text).toContain('link sent to <@U_OP>');
  });
});

describe('status reports from the runner', () => {
  const standings = [
    {name: 'Alice', color: 'red', vp: 80},
    {name: 'Claude', color: 'orange', vp: 71},
    {name: 'Bob', color: 'blue', vp: 60},
  ];

  it('parses well-formed payloads and rejects the rest', () => {
    expect(parseClaudeStatus('nope')).toBeUndefined();
    expect(parseClaudeStatus('{"event":"joined","gameName":"g","hostUserId":"U1"}')).toBeUndefined();
    expect(parseClaudeStatus('{"event":"failed","gameName":"g"}')).toBeUndefined();
    expect(parseClaudeStatus(JSON.stringify({event: 'failed', gameName: 'g', hostUserId: 'U0HOST123', detail: 'd', playerUrl: 'https://tm.example/player?id=p1'})))
      .toEqual({event: 'failed', gameName: 'g', hostUserId: 'U0HOST123', detail: 'd', playerUrl: 'https://tm.example/player?id=p1'});
  });

  it('gives the host the reason and the seat link on failure, and keeps the link out of the log', () => {
    const s = {event: 'failed' as const, gameName: 'Mars <42>', hostUserId: 'U0HOST123', detail: 'the per-game budget of $300 was reached', playerUrl: 'https://tm.example/player?id=p1'};
    const dm = formatClaudeStatus(s, true);
    expect(dm).toContain('Claude has stopped playing in *Mars &lt;42&gt;*: the per-game budget of $300 was reached.');
    expect(dm).toContain('https://tm.example/player?id=p1');
    expect(formatClaudeStatus(s, false)).not.toContain('player?id=');
  });

  it("reports Claude's place and the winner at the end", () => {
    const s = {event: 'ended' as const, gameName: 'Mars-42', hostUserId: 'U0HOST123', detail: '', claudeColor: 'orange', standings};
    expect(formatClaudeStatus(s, true)).toBe(':checkered_flag: *Mars-42* is over. Claude finished 2nd of 3 with 71 VP; Alice won with 80.');
    expect(formatClaudeStatus({...s, claudeColor: 'red'}, true)).toBe(':checkered_flag: *Mars-42* is over. Claude finished 1st of 3 with 80 VP.');
    expect(formatClaudeStatus({...s, standings: undefined}, true)).toBe(':checkered_flag: *Mars-42* is over. Claude played to the end.');
  });

  it('DMs the host and posts to the log channel', async () => {
    process.env.SLACK_LOG_CHANNEL = 'C_LOG';
    const posted: Array<{channel: string; text: string}> = [];
    const client = {
      conversations: {open: vi.fn(async ({users}: {users: string}) => ({channel: {id: `D_${users}`}}))},
      chat: {postMessage: vi.fn(async (a: {channel: string; text: string}) => { posted.push(a); return {ok: true}; })},
    } as unknown as WebClient;
    await onClaudeStatus(client, {event: 'failed', gameName: 'Mars-42', hostUserId: 'U0HOST123', detail: 'boom', playerUrl: 'https://tm.example/player?id=p1'});
    expect(posted.map((p) => p.channel)).toEqual(['D_U0HOST123', 'C_LOG']);
    expect(posted[0]!.text).toContain('player?id=p1');
    expect(posted[1]!.text).not.toContain('player?id=');

    posted.length = 0;
    await onClaudeStatus(client, {event: 'failed', gameName: 'test', hostUserId: 'not-a-slack-id', detail: 'boom'});
    expect(posted.map((p) => p.channel)).toEqual(['C_LOG']);
  });
});
