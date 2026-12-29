import {execFile} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

// The prompts the seat met in the two games of 2026-12-27 (Residual Optics Current, Erratic Fusion Link), as the
// server sends them. The transcripts hold only the driver's rendering of each prompt; the JSON here is rebuilt from
// that rendering (title, type, options, cards, spaces, players: every field the rendering prints) and from the
// engine's models in src/common/models/PlayerInputModel.ts.
//
// tm.js is a command line and cannot be loaded by a test, so it is run as one, against a stub of the game server
// that serves a sequence of views, checks each answer's type the way the server does, and records what was sent.

const TM_JS = path.resolve(__dirname, '../claude-skill/terraforming-mars/scripts/tm.js');
const D = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/driver.js') as {
  answerHint: (wf: Prompt | undefined) => string | undefined;
  route: (cmd: string, wf: Prompt | undefined) => {index?: number; error?: string; answer?: string};
  batchStep: (cmd: string, wf: Prompt | undefined, steps: Array<Array<string>>, sent: boolean) => {run?: true; first?: number; skip?: string; stop?: string};
  discardPick: (wf: Prompt | undefined, list: Array<string> | undefined) => Array<string> | undefined;
};

type Prompt = {type: string; title: string | {message: string; data: Array<{type: number; value: string}>}; options?: Array<Prompt>; [k: string]: unknown};
type Answer = {type: string; index?: number; response?: Answer; [k: string]: unknown};
type View = Record<string, unknown> & {waitingFor?: Prompt};

const base = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/table/residual-oxygen-drift-end.json'), 'utf8')) as View & {game: Record<string, unknown>; thisPlayer: Record<string, unknown>};
const view = (waitingFor: Prompt | undefined, me: Record<string, unknown> = {}): View => ({
  ...base, game: {...base.game, phase: 'action', generation: 8, gameAge: 100, undoCount: 0, spectatorId: 'stest'},
  thisPlayer: {...base.thisPlayer, ...me}, waitingFor,
});

// ---------- the recorded prompts ----------

// Erratic Fusion Link, after the last generation: `space 24` here was "Not a valid OrOptionsResponse".
const FINAL_GREENERY: Prompt = {type: 'or', title: 'Place any final greenery from plants', options: [
  {type: 'space', title: 'Select space for greenery tile', spaces: ['24', '25', '26', '32', '35', '41', '42', '48']},
  {type: 'option', title: 'Don\'t place a greenery'}]};
// Residual Optics Current, Small Animals: answered with raw send.
// Titles built with message() reach the client as {message, data} (DecreaseAnyProduction.ts, Executor.ts).
const SMALL_ANIMALS: Prompt = {type: 'player', title: {message: 'Select player to decrease ${0} production by ${1} step(s)', data: [{type: 1, value: 'plants'}, {type: 0, value: '1'}]}, players: ['black', 'blue', 'orange']};
// Erratic Fusion Link, Applied Science: answered with raw send twice.
const STANDARD_RESOURCE: Prompt = {type: 'resource', title: {message: 'Gain ${0} units of a standard resource', data: [{type: 0, value: '1'}]}, include: ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat']};
// Residual Optics Current, off-turn, three times (generations 2, 4 and 8): UNKNOWN PROMPT each time.
const PLUTO: Prompt = {type: 'card', title: 'Pluto colony bonus. Select a card to discard', min: 1, max: 1, selectBlueCardAction: false,
  cards: [{name: 'Artificial Lake'}, {name: 'Black Polar Dust'}, {name: 'Minority Refuge'}]};
// St. Joseph of Cupertino Mission's action: the payment prompt (only when steel could pay), then the city.
const MENU: Prompt = {type: 'or', title: 'Take your next action', options: [
  {type: 'card', title: 'Perform an action from a played card', selectBlueCardAction: true, min: 1, max: 1,
    cards: [{name: 'St. Joseph of Cupertino Mission'}, {name: 'Titan Shuttles'}]},
  {type: 'option', title: 'Pass for this generation'}]};
const JOSEPH_PAY: Prompt = {type: 'payment', title: 'Select how to pay for St. Joseph of Cupertino Mission action', amount: 5,
  paymentOptions: {heat: false, steel: true, titanium: false}};
const JOSEPH_SPACE: Prompt = {type: 'space', title: 'Select new space for St. Joseph of Cupertino Mission', spaces: ['17']};
// Erratic Fusion Link, Eccentric Sponsor: `pick "Protected Valley"` was "Not a valid SelectProjectCardToPlayResponse".
const SPONSOR: Prompt = {type: 'projectCard', title: 'Play project card', paymentOptions: {},
  cards: [{name: 'Protected Valley', calculatedCost: 0}, {name: 'Rover Construction', calculatedCost: 0}]};

// ---------- stub server ----------

const NAMES: Record<string, string> = {or: 'OrOptions', space: 'SelectSpace', card: 'SelectCard', player: 'SelectPlayer', payment: 'SelectPayment',
  projectCard: 'SelectProjectCardToPlay', resource: 'SelectResource', option: 'SelectOption', amount: 'SelectAmount'};
const invalid = (wf: Prompt, r: Answer): string | undefined => {
  if (r.type !== wf.type) return `Not a valid ${NAMES[wf.type] ?? wf.type}Response`;
  if (wf.type !== 'or') return undefined;
  const o = wf.options?.[r.index ?? -1];
  return o && r.response ? invalid(o, r.response) : 'Invalid index';
};

let server: http.Server;
let url = '';
let views: Array<View> = [];
let sent: Array<Answer> = [];
beforeAll(async () => {
  server = http.createServer((req, res) => {
    const json = (code: number, body: unknown) => { res.writeHead(code, {'Content-Type': 'application/json'}); res.end(JSON.stringify(body)); };
    const p = new URL(req.url ?? '/', 'http://x').pathname;
    if (p === '/api/player') return json(200, views[0]);
    if (p === '/api/waitingfor') return json(200, {result: 'WAIT', waitingFor: []});
    if (p === '/api/game/logs') return json(200, []);
    if (p === '/player/input') {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        const {requestId: _ignored, ...r} = JSON.parse(body) as Answer & {requestId?: string};
        const wf = views[0]?.waitingFor;
        const bad = wf ? invalid(wf, r) : 'Not your turn';
        if (bad) return json(400, {message: bad});
        sent.push(r);
        if (views.length > 1) views.shift();
        return json(200, views[0]);
      });
      return undefined;
    }
    res.writeHead(404); res.end('not found');
    return undefined;
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/player?id=p0123456789ab`;
});
afterAll(() => { server.close(); });

const tm = async (seq: Array<View>, ...args: Array<string>) => {
  views = seq; sent = [];
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-prompts-'));
  const out = await new Promise<string>((done, fail) => execFile('node', [TM_JS, url, ...args], {env: {...process.env, TM_CACHE_DIR: cache}, timeout: 30_000},
    (err, stdout) => (err && !stdout ? fail(err) : done(String(stdout)))));
  return {out, sent: [...sent], cache};
};
const last = (text: string) => text.trim().split('\n').filter((l) => !/^\[notice above/.test(l)).slice(-1)[0] ?? '';

// ---------- fault 4: the final greenery ----------

describe('the final greenery: an or around a space prompt', () => {
  it('names `space <id>` in the prompt', () => {
    expect(D.answerHint(FINAL_GREENERY)).toBe('space <id> (24, 25, 26, 32, 35, 41, ...) (takes [0] "Select space for greenery tile") | or 1 ("Don\'t place a greenery")');
  });

  it('sends `space 24` into the option that takes a space', async () => {
    const r = await tm([view(FINAL_GREENERY), view(undefined)], 'space', '24');
    expect(r.sent).toEqual([{type: 'or', index: 0, response: {type: 'space', spaceId: '24'}}]);
    expect(r.out).toMatch(/^OK$/m);
  });

  it('prints the command on the first line of the rendered prompt', async () => {
    const r = await tm([view(FINAL_GREENERY)], 'pending');
    expect(r.out).toContain('root <or> "Place any final greenery from plants" — answer: space <id> (24, 25, 26, 32, 35, 41, ...) (takes [0]');
    expect(r.sent).toEqual([]);
  });
});

// ---------- fault 2: a player prompt ----------

describe('a player prompt (Small Animals: whose plant production falls)', () => {
  it('is answered by `player <color>`', async () => {
    const r = await tm([view(SMALL_ANIMALS), view(undefined)], 'player', 'blue');
    expect(r.sent).toEqual([{type: 'player', player: 'blue'}]);
    expect(r.out).toMatch(/^OK$/m);
  });

  it('refuses a colour that is not offered, sending nothing', async () => {
    const r = await tm([view(SMALL_ANIMALS)], 'player', 'green');
    expect(r.sent).toEqual([]);
    expect(last(r.out)).toBe('ERROR: colour "green" is not one of black, blue, orange ("Select player to decrease plants production by 1 step(s)"). Nothing was sent');
  });

  it('names the command in the rendered prompt', async () => {
    const r = await tm([view(SMALL_ANIMALS)], 'pending');
    expect(r.out.split('\n')[0]).toBe('root <player> "Select player to decrease plants production by 1 step(s)" players: black,blue,orange — answer: player <color> (black, blue, orange)');
  });

  it('a standard-resource prompt (Applied Science) is answered by `resource <name>`', async () => {
    const r = await tm([view(STANDARD_RESOURCE), view(undefined)], 'resource', 'plants');
    expect(r.sent).toEqual([{type: 'resource', resource: 'plants'}]);
    const bad = await tm([view(STANDARD_RESOURCE)], 'resource', 'plant');
    expect(bad.sent).toEqual([]);
    expect(last(bad.out)).toMatch(/^ERROR: resource "plant" is not one of megacredits, steel, titanium, plants, energy, heat/);
  });
});

// ---------- fault 3: St. Joseph's payment and city in either order ----------

describe('a batch whose follow-up prompts come in another order (St. Joseph of Cupertino Mission)', () => {
  const steelless = {steel: 0};
  const action = {type: 'or', index: 0, response: {type: 'card', cards: ['St. Joseph of Cupertino Mission']}};

  it('runs the space step first when the server took the payment by itself (no steel), and skips the pay step', async () => {
    // The recorded tree was [action, pay 5]: the city prompt came at once and the pay step was skipped.
    const steps = JSON.stringify([['action', 'St. Joseph of Cupertino Mission'], ['pay', '5'], ['space', '17']]);
    const r = await tm([view(MENU, steelless), view(JOSEPH_SPACE, steelless), view(MENU, steelless)], 'batch', steps);
    expect(r.sent).toEqual([action, {type: 'space', spaceId: '17'}]);
    expect(r.out).toContain('space runs before pay: the open prompt is <space> "Select new space for St. Joseph of Cupertino Mission"');
    expect(r.out).toMatch(/pay 5: skipped, nothing to pay/);
    expect(r.out).not.toContain('BATCH STOPPED');
  });

  it('answers payment then space when steel could pay, from the same steps', async () => {
    const steps = JSON.stringify([['action', 'St. Joseph of Cupertino Mission'], ['pay', '{"steel":2,"megacredits":1}'], ['space', '17']]);
    const r = await tm([view(MENU), view(JOSEPH_PAY), view(JOSEPH_SPACE), view(MENU)], 'batch', steps);
    expect(r.sent.map((x) => x.type)).toEqual(['or', 'payment', 'space']);
    expect(r.sent[1]).toMatchObject({type: 'payment', payment: {steel: 2, megacredits: 1}});
  });

  it('answers them when the steps were written the other way round', async () => {
    const steps = JSON.stringify([['action', 'St. Joseph of Cupertino Mission'], ['space', '17'], ['pay', '{"steel":2,"megacredits":1}']]);
    const r = await tm([view(MENU), view(JOSEPH_PAY), view(JOSEPH_SPACE), view(MENU)], 'batch', steps);
    expect(r.sent.map((x) => x.type)).toEqual(['or', 'payment', 'space']);
    expect(r.out).toContain('pay runs before space');
  });

  it('stops, naming the open prompt and its command, when no step answers it', async () => {
    const steps = JSON.stringify([['action', 'St. Joseph of Cupertino Mission'], ['pay', '5']]);
    const r = await tm([view(MENU, steelless), view(JOSEPH_SPACE, steelless)], 'batch', steps);
    expect(r.sent).toEqual([action]);
    expect(r.out).toContain('ERROR at pay: ERROR: pay answers a <payment> prompt; the open prompt is <space> "Select new space for St. Joseph of Cupertino Mission", and no later step of this batch answers it. Nothing was sent. Answer it with: space <id> (17)');
    expect(last(r.out)).toBe('BATCH STOPPED');
  });

  it('does not send a follow-up step to the action menu when its prompt never came (Titan Shuttles, generation 8)', async () => {
    // Recorded: rule shut [action Titan Shuttles, or 0]; the action resolved without its choice and ["or","0"] reached
    // the menu, where option 0 is the card-action list ("Not a valid SelectCardResponse"; another index would have played).
    const steps = JSON.stringify([['action', 'Titan Shuttles'], ['or', '0']]);
    const r = await tm([view(MENU), view(MENU)], 'batch', steps);
    expect(r.sent).toEqual([{type: 'or', index: 0, response: {type: 'card', cards: ['Titan Shuttles']}}]);
    expect(r.out).toContain('ERROR at or: ERROR: or answers a <or> prompt and the open prompt is <or> "Take your next action": the prompt this step was written for did not come');
  });
});

// ---------- fault 1: the Pluto discard in the autopilot ----------

describe('the Pluto colony-bonus discard in the autopilot', () => {
  const tree = (cache: string, body: unknown) => { const f = path.join(cache, 'tree.json'); fs.writeFileSync(f, JSON.stringify(body)); return f; };

  it('stops naming the prompt and the command when the tree has no discard list', async () => {
    const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-tree-'));
    const r = await tm([view(PLUTO)], 'autopilot', tree(cache, {rules: []}), '5', '200');
    expect(r.sent).toEqual([]);
    expect(r.out).toMatch(/^NEEDS DECISION \(discard: "Pluto colony bonus. Select a card to discard"\)$/m);
    expect(r.out).toContain('answer with: tm.sh p0123456789ab pick "<card to discard>", then relaunch the tree');
    expect(r.out).not.toContain('UNKNOWN PROMPT');
  });

  it('discards the first card of the tree\'s list that is offered, and plays on', async () => {
    const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-tree-'));
    const r = await tm([view(PLUTO), view(undefined)], 'autopilot', tree(cache, {rules: [], discard: ['Shipment to Earth', 'Black Polar Dust', 'Artificial Lake']}), '2', '200');
    expect(r.sent).toEqual([{type: 'card', cards: ['Black Polar Dust']}]);
    expect(r.out).toContain('discard: Black Polar Dust (from Artificial Lake, Black Polar Dust, Minority Refuge)');
  });

  it('wants a list that covers the prompt', () => {
    expect(D.discardPick(PLUTO, ['Venus Allies'])).toBeUndefined();
    expect(D.discardPick(PLUTO, undefined)).toBeUndefined();
    expect(D.discardPick({...PLUTO, title: 'Select a card to keep'}, ['Black Polar Dust'])).toBeUndefined();
  });
});

// ---------- the rest: commands sent to a prompt they do not answer ----------

describe('a follow-up command at a prompt it does not answer', () => {
  it('names `play` for a project-card prompt (Eccentric Sponsor) and sends nothing', async () => {
    const r = await tm([view(SPONSOR)], 'pick', 'Protected Valley');
    expect(r.sent).toEqual([]);
    expect(last(r.out)).toBe('ERROR: pick answers a <card> prompt; the open prompt is <projectCard> "Play project card". Nothing was sent. Answer it with: play "<card>" [payjson]');
  });

  it('never goes into the action menu', () => {
    expect(D.route('pick', MENU).error).toBeDefined();
    expect(D.route('or', MENU)).toEqual({});
    expect(D.batchStep('or', MENU, [], false)).toEqual({run: true}); // a batch may start at the menu
    expect(D.batchStep('pay', MENU, [], true).skip).toMatch(/^skipped, nothing to pay/); // the 2026-12-06 case, unchanged
  });
});
