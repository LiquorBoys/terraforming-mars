import {execFile} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

// The guards and figures added after the audits of 2026-12-27 (Residual Optics Current, Erratic Fusion Link), each
// reproduced from the recorded moment first. The positions are the games' spectator snapshots turned into this
// seat's view (tests/fixtures/guards, names replaced by colours), with the prompt rebuilt from the transcript.
// tm.js is a command line and is run as one against a stub of the game server, as in skillPrompts.spec.ts.

const TM_JS = path.resolve(__dirname, '../claude-skill/terraforming-mars/scripts/tm.js');
const req = createRequire(import.meta.url);
type Prompt = {type: string; title: string; options?: Array<Prompt>; [k: string]: unknown};
type Answer = {type: string; index?: number; response?: Answer; [k: string]: unknown};
type Score = {color: string; score: number};
type Player = Record<string, unknown> & {color: string};
type View = {game: Record<string, unknown> & {awards: Array<{name: string; scores: Array<Score>}>; generation: number}; players: Array<Player>;
  thisPlayer: Player; cardsInHand: Array<{name: string}>; waitingFor?: Prompt | null};
type Verdict = {name: string; verdict: string; why: string; price: number};
const E = req('../claude-skill/terraforming-mars/scripts/endgame.js') as {awardVp: (v: View) => Array<Verdict>};
const G = req('../claude-skill/terraforming-mars/scripts/guards.js') as {
  fundUndone: (v: View, verdicts: Array<Verdict>, rec: unknown) => Array<string>;
  fundRecord: (rec: unknown, gen: number, verdicts: Array<Verdict>) => {gen: number; fund: Record<string, string>};
};

const fixture = (name: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/guards', name), 'utf8')) as View;
const clone = <X>(x: X): X => JSON.parse(JSON.stringify(x)) as X;

// ---------- stub server ----------

let server: http.Server;
let url = '';
let views: Array<View> = [];
let sent: Array<Answer> = [];
beforeAll(async () => {
  server = http.createServer((rq, res) => {
    const json = (code: number, body: unknown) => { res.writeHead(code, {'Content-Type': 'application/json'}); res.end(JSON.stringify(body)); };
    const p = new URL(rq.url ?? '/', 'http://x').pathname;
    if (p === '/api/player') return json(200, views[0]);
    if (p === '/api/waitingfor') return json(200, {result: 'WAIT', waitingFor: []});
    if (p === '/api/game/logs') return json(200, []);
    if (p === '/player/input') {
      let body = '';
      rq.on('data', (c) => { body += c; });
      rq.on('end', () => {
        const {requestId: _ignored, ...r} = JSON.parse(body) as Answer & {requestId?: string};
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

const newCache = () => fs.mkdtempSync(path.join(os.tmpdir(), 'tm-guards-'));
const tm = async (seq: Array<View>, args: Array<string>, cache = newCache()) => {
  views = seq; sent = [];
  const out = await new Promise<string>((done, fail) => execFile('node', [TM_JS, url, ...args], {env: {...process.env, TM_CACHE_DIR: cache}, timeout: 60_000},
    (err, stdout) => (err && !stdout ? fail(err) : done(String(stdout)))));
  return {out, sent: [...sent], cache};
};
const last = (text: string) => text.trim().split('\n').filter((l) => !/^\[notice above/.test(l)).slice(-1)[0] ?? '';

// ---------- item 1: the pass guard for a fundable award ----------

// Residual Optics Current, generation 4. The action menu as the transcript printed it (#321), trimmed to what the
// guards read: the fund option lists the six awards; pass is the last option.
const AWARDS = ['Miner', 'Thermalist', 'A. Manufacturer', 'Collector', 'Visionary', 'Contractor'];
const MENU: Prompt = {type: 'or', title: 'Take your next action', options: [
  {type: 'or', title: 'Fund an award (8 M€)', options: AWARDS.map((a) => ({type: 'option', title: a}))},
  {type: 'option', title: 'Pass for this generation'}]};
const PASS: Answer = {type: 'or', index: 1, response: {type: 'option'}};
const roc4 = fixture('residual-optics-current-gen4-pass.json');
const setScores = (v: View, award: string, scores: Record<string, number>) => {
  for (const s of v.game.awards.find((a) => a.name === award)!.scores) if (scores[s.color] !== undefined) s.score = scores[s.color]!;
};
const at = (v: View, me: Record<string, unknown>, wf: Prompt | null = MENU): View => {
  const w = clone(v);
  Object.assign(w.thisPlayer, me);
  w.game = {...w.game, phase: 'action', passedPlayers: ['black'], gameAge: 100, undoCount: 0};
  w.waitingFor = wf;
  return w;
};
// At the pass: 8 M€, 2 steel, 1 titanium; Miner 3 to blue's 1 (the snapshot).
const atPass = at(roc4, {});
// When `awards` printed "FUND Miner: lead of 8 over black holds" (#288): 24 M€, 4 steel, 4 titanium, Miner 8-0-0.
const atAwards = (() => { const w = at(roc4, {megacredits: 24, steel: 4, titanium: 4}); setScores(w, 'Miner', {orange: 8, blue: 0, black: 0}); return w; })();

describe('pass refuses while the award advice says FUND and the fee is in hand (ROC E1)', () => {
  it('reads the recorded verdicts: FUND Miner at #288, WAIT Miner at the pass', () => {
    expect(E.awardVp(atAwards).find((a) => a.name === 'Miner')).toMatchObject({verdict: 'fund', price: 8});
    expect(E.awardVp(atPass).find((a) => a.name === 'Miner')).toMatchObject({verdict: 'wait', why: expect.stringMatching(/^lead of 2 over blue is thin/)});
  });

  it('refuses the recorded pass, after `awards` said FUND Miner earlier in the generation', async () => {
    const cache = newCache();
    const a = await tm([atAwards], ['awards'], cache);
    expect(a.out).toMatch(/^ {2}FUND Miner: us \+5/m);
    const r = await tm([atPass], ['pass'], cache);
    expect(r.sent).toEqual([]);
    expect(last(r.out)).toMatch(/^NOT PASSED: still on offer this generation: an award the driver said to fund earlier this generation: Miner \(then FUND: lead of 8 over black holds \(\d+ needed\); now WAIT: lead of 2 over blue is thin \(\d+ needed\); 8 M€, you hold 8; you still lead it\)/);
  });

  it('refuses a pass while the verdict is FUND now, with no record', async () => {
    const r = await tm([atAwards], ['pass']);
    expect(r.sent).toEqual([]);
    expect(last(r.out)).toMatch(/an award the driver says to fund: Miner \(FUND: lead of 8 over black holds/);
  });

  it('passes in the same position with no FUND this generation (an ordinary pass)', async () => {
    const r = await tm([atPass, at(roc4, {}, null)], ['pass']);
    expect(r.sent).toEqual([PASS]);
  });

  it('passes when the fee is not covered, and when a FUND was from an earlier generation', async () => {
    const poor = await tm([at(atAwards, {megacredits: 7}), at(roc4, {}, null)], ['pass']);
    expect(poor.sent).toEqual([PASS]);
    expect(G.fundUndone(atPass, E.awardVp(atPass), {gen: 3, fund: {Miner: 'lead of 8'}})).toEqual([]);
  });

  it('does not name an award a rival now leads, whatever was said before', () => {
    const w = clone(atPass); setScores(w, 'Miner', {blue: 5});
    expect(G.fundUndone(w, E.awardVp(w), {gen: 4, fund: {Miner: 'lead of 8'}})).toEqual([]);
  });

  it('is an ERROR inside a batch, and --force passes only as a command of its own', async () => {
    const b = await tm([atAwards], ['batch', JSON.stringify([['pass', '--force']])]);
    expect(b.sent).toEqual([]);
    expect(b.out).toContain('ERROR at pass: ERROR: NOT PASSED');
    const f = await tm([atAwards, at(roc4, {}, null)], ['pass', '--force']);
    expect(f.sent).toEqual([PASS]);
  });

  it('keeps one record per generation', () => {
    const v = E.awardVp(atAwards);
    expect(G.fundRecord(undefined, 4, v).fund).toEqual({Miner: expect.stringMatching(/^lead of 8 over black holds/)});
    expect(G.fundRecord({gen: 3, fund: {Collector: 'x'}}, 4, []).fund).toEqual({});
    expect(G.fundRecord({gen: 4, fund: {Collector: 'x'}}, 4, v).fund).toMatchObject({Collector: 'x'});
  });
});

describe('in the last generation a WAIT ("fund it as the last action if we lead then") refuses the pass while we lead', () => {
  // Erratic Fusion Link, generation 11 (the last), at its start: 68 M€, one slot left at 14 M€; as recorded we trail
  // Tourist by 3 (NEVER). With Tourist moved to 10-8-7 the last-generation verdict is WAIT.
  const efl = fixture('erratic-fusion-link-gen11-start.json');
  const open = efl.game.awards.filter((a) => !(a as {color?: string}).color).map((a) => a.name);
  const menu11: Prompt = {type: 'or', title: 'Take your next action', options: [
    {type: 'or', title: 'Fund an award (14 M€)', options: open.map((a) => ({type: 'option', title: a}))}, {type: 'option', title: 'Pass for this generation'}]};
  const eflAt = (tourist?: Record<string, number>, mc?: number) => {
    const w = at(efl, mc === undefined ? {} : {megacredits: mc}, menu11);
    w.game.passedPlayers = [];
    if (tourist) setScores(w, 'Tourist', tourist);
    return w;
  };

  it('reads WAIT for a lead of 2 and NEVER as recorded', () => {
    expect(E.awardVp(eflAt({orange: 10, black: 8, blue: 7})).find((a) => a.name === 'Tourist')).toMatchObject({verdict: 'wait', lead: 2});
    expect(E.awardVp(eflAt()).find((a) => a.name === 'Tourist')).toMatchObject({verdict: 'never'});
  });

  it('refuses the pass while we lead, and passes as recorded, behind, or without the fee', async () => {
    const r = await tm([eflAt({orange: 10, black: 8, blue: 7})], ['pass']);
    expect(r.sent).toEqual([]);
    expect(last(r.out)).toMatch(/an award to fund as the last action while we lead: Tourist \(WAIT: fund it as the last action only if we lead then.*we lead by 2 and this pass is the last action; 14 M€, you hold 68\)/);
    expect(G.fundUndone(eflAt(), E.awardVp(eflAt()), undefined)).toEqual([]);
    const poor = eflAt({orange: 10, black: 8, blue: 7}, 13);
    expect(G.fundUndone(poor, E.awardVp(poor), undefined)).toEqual([]);
    const tied = eflAt({orange: 8, black: 8, blue: 7});
    expect(G.fundUndone(tied, E.awardVp(tied), undefined).filter((l) => /Tourist/.test(l))).toEqual([]);
  });
});

// ---------- item 2: a card prompt over cards in hand prints the model's values ----------

// Residual Optics Current, generation 4 (#342): the Pluto colony bonus, five cards in hand, no values printed; the
// seat discarded Domed Crater ("needs energy production we don't have").
const PLUTO_HAND = ['Artificial Lake', 'Minority Refuge', 'Shipment to Earth', 'Venus Allies', 'Domed Crater'];
const pluto = (() => {
  const w = at(roc4, {}, {type: 'card', title: 'Pluto colony bonus. Select a card to discard', min: 1, max: 1, selectBlueCardAction: false,
    cards: PLUTO_HAND.map((name) => ({name}))});
  w.cardsInHand = PLUTO_HAND.map((name) => ({name}));
  return w;
})();

describe('a discard over cards in hand prints each card\'s model line (ROC E2)', () => {
  it('prints a » line under every card of the recorded Pluto prompt, and the lowest', async () => {
    const r = await tm([pluto], ['pending']);
    const lines = r.out.split('\n');
    for (const n of PLUTO_HAND) {
      const i = lines.findIndex((l) => l.startsWith(`  - ${n}`));
      expect(i, n).toBeGreaterThan(0);
      expect(lines[i + 1], n).toMatch(/^ {6}» worth ~-?\d+ .* vs cost \d+: [+-]\d+ \| conf /);
    }
    expect(r.out).toMatch(/MODEL \(M€ net of play cost, an estimate: a prior to argue with\): lowest for us Minority Refuge [+-]\d+; highest .* \(discard the lowest unless a plan needs it\)/);
  });

  it('says that the Power Plant standard project buys Domed Crater\'s energy production, with the price', async () => {
    const r = await tm([pluto], ['pending']);
    const lines = r.out.split('\n');
    const dc = lines[lines.findIndex((l) => l.startsWith('  - Domed Crater')) + 1];
    expect(dc).toMatch(/needs 1 energy production to give up, have 0.* \| 1 energy production: the Power Plant standard project \(11 M€\) buys it; card and project together net [+-]\d+$/);
    // Only that card: the others are not short of a production.
    expect(lines.filter((l) => /Power Plant standard project/.test(l))).toHaveLength(1);
  });

  it('reads the price from the open menu when the server gives one (Thorgate pays 8)', () => {
    const V = req('../claude-skill/terraforming-mars/scripts/value.js');
    const w = clone(pluto);
    w.waitingFor = {type: 'or', title: 'Take your next action', options: [{type: 'projectCard', title: 'Standard projects', cards: [{name: 'Power Plant:SP', calculatedCost: 8}]}]};
    const r = (G as unknown as {handModel: (v: View, n: Array<string>, V: unknown) => {lines: Map<string, string>}}).handModel(w, ['Domed Crater'], V);
    expect(r.lines.get('Domed Crater')).toContain('the Power Plant standard project (8 M€) buys it');
  });

  it('leaves a draft pack and a blue-card action list as they were', async () => {
    const blue = at(roc4, {}, {type: 'card', title: 'Perform an action from a played card', min: 1, max: 1, selectBlueCardAction: true, cards: [{name: 'Titan Shuttles'}]});
    blue.cardsInHand = [{name: 'Titan Shuttles'}];
    const r = await tm([blue], ['pending']);
    expect(r.out).not.toContain('»');
  });
});

// ---------- item 3: paying with what a held card needs ----------

const T3 = req('../claude-skill/terraforming-mars/scripts/turn.js') as {turnText: (v: View, db: undefined, effects?: unknown) => string};
// Residual Optics Current, generation 4, #298: St. Joseph's cathedral, 5 M€, steel allowed; 17 M€, 4 steel, 4 titanium,
// 3 plants; Shipment to Earth (needs 3 plants and 3 steel) in hand; steel production 0. The seat paid 2 steel + 1 M€.
const HAND4 = ['Minority Refuge', 'Titan Shuttles', 'Artificial Lake', 'Shipment to Earth', 'Venus Allies'];
const JOSEPH_PAY: Prompt = {type: 'payment', title: 'Select how to pay for St. Joseph of Cupertino Mission action', amount: 5,
  paymentOptions: {heat: false, steel: true, titanium: false}};
const withHand = (v: View, names: Array<string>) => { v.cardsInHand = names.map((name) => ({name})); return v; };
const cathedral = withHand(at(roc4, {megacredits: 17, steel: 4, titanium: 4, plants: 3}, JOSEPH_PAY), HAND4);

describe('a payment keeps the steel a held card needs (ROC E3)', () => {
  it('prints what `pay auto` sends at the recorded prompt, and why', async () => {
    const r = await tm([cathedral], ['pending']);
    expect(r.out).toContain('pay auto: {"megacredits":3,"steel":1} (paid in M€ to keep 1 steel for Shipment to Earth (in hand; needs 3 steel, have 4, steel production 0))');
  });

  it('`pay auto` sends it, and says so on the result\'s first line', async () => {
    const r = await tm([cathedral, at(roc4, {}, null)], ['pay', 'auto']);
    expect(r.sent).toEqual([{type: 'payment', payment: expect.objectContaining({megacredits: 3, steel: 1, titanium: 0})}]);
    expect(r.out).toMatch(/^OK \(paid in M€ to keep 1 steel for Shipment to Earth/m);
  });

  it('spends the steel when no held card needs it (an ordinary payment)', async () => {
    const plain = withHand(clone(cathedral), ['Venus Allies']);
    const r = await tm([plain, at(roc4, {}, null)], ['pay', 'auto']);
    expect(r.sent).toEqual([{type: 'payment', payment: expect.objectContaining({megacredits: 1, steel: 2})}]);
    expect(r.out).not.toContain('paid in M€');
  });

  it('play pays a building card in M€ where the steel is reserved, when the M€ cover it', async () => {
    const menu: Prompt = {type: 'or', title: 'Take your next action', options: [
      {type: 'projectCard', title: 'Play project card', paymentOptions: {steel: true}, cards: [{name: 'Artificial Lake', calculatedCost: 15}]}, {type: 'option', title: 'Pass for this generation'}]};
    const v = withHand(at(roc4, {megacredits: 17, steel: 4, plants: 3}, menu), HAND4);
    const r = await tm([v, at(roc4, {}, null)], ['play', 'Artificial Lake']);
    expect(r.sent[0]).toMatchObject({type: 'or', index: 0, response: {type: 'projectCard', card: 'Artificial Lake', payment: {steel: 1, megacredits: 13}}});
    expect(r.out).toMatch(/^OK \(paid in M€ to keep 3 steel for Shipment to Earth/m);
    // Too few M€ to protect: the steel is spent as before.
    const poor = withHand(at(roc4, {megacredits: 8, steel: 4, plants: 3}, menu), HAND4);
    const p = await tm([poor, at(roc4, {}, null)], ['play', 'Artificial Lake']);
    expect(p.sent[0]).toMatchObject({response: {payment: {steel: 4, megacredits: 7}}});
  });

  it('a production that refills the reserve before next generation leaves the payment alone', () => {
    const G3 = G as unknown as {protectPay: (p: Record<string, number>, pay: Record<string, number>, needs: unknown) => {pay: Record<string, number>; kept: Array<unknown>}};
    const needs = {steel: {need: 3, card: 'Shipment to Earth'}};
    expect(G3.protectPay({megacredits: 17, steel: 4, steelValue: 2, steelProduction: 1}, {steel: 2, megacredits: 1}, needs).kept).toEqual([]);
    expect(G3.protectPay({megacredits: 17, steel: 4, steelValue: 2, steelProduction: 0}, {steel: 2, megacredits: 1}, needs).pay).toEqual({steel: 1, megacredits: 3});
  });

  it('TURNPLAN names the steel Shipment to Earth waits on (#321: 16 M€, 2 steel), not cash', () => {
    const menu: Prompt = {type: 'or', title: 'Take your first action', options: [
      {type: 'projectCard', title: 'Play project card', cards: [{name: 'Minority Refuge', calculatedCost: 5}, {name: 'Titan Shuttles', calculatedCost: 23},
        {name: 'Shipment to Earth', calculatedCost: 17, isDisabled: true}, {name: 'Venus Allies', calculatedCost: 30, isDisabled: true}]},
      {type: 'option', title: 'Pass for this generation'}]};
    const v = withHand(at(roc4, {megacredits: 16, steel: 2, titanium: 4, plants: 3}, menu), HAND4);
    const text = T3.turnText(v, undefined);
    expect(text).toMatch(/Shipment to Earth: waiting on needs 3 steel \(have 2, steel production 0\): next generation's production does not refill it/);
    expect(text).not.toMatch(/Shipment to Earth: not playable yet[^|]*next generation's cash covers it/);
  });
});

describe('the reserve holds only a need met now', () => {
  it('spends steel freely once the held card is short anyway (2 of 3, production 0)', () => {
    const G3 = G as unknown as {protectPay: (p: Record<string, number>, pay: Record<string, number>, needs: unknown) => {kept: Array<unknown>}};
    expect(G3.protectPay({megacredits: 17, steel: 2, steelValue: 2, steelProduction: 0}, {steel: 2, megacredits: 9}, {steel: {need: 3, card: 'Shipment to Earth'}}).kept).toEqual([]);
  });
});

// ---------- item 4: the city standard project in TURNPLAN ----------

describe('TURNPLAN prices the city standard project on its best space (EFL E1, ROC city-early)', () => {
  const spMenu = (city = true): Prompt => ({type: 'or', title: 'Take your next action', options: [
    {type: 'projectCard', title: 'Standard projects', cards: [{name: 'City', calculatedCost: 25, isDisabled: !city}, {name: 'Power Plant:SP', calculatedCost: 11}]},
    {type: 'option', title: 'Pass for this generation'}]});
  // Erratic Fusion Link, start of generation 9: space 56 touches four of our greeneries; black holds 52 M€. Black
  // built there this generation. Research is over: 40 M€ left (the snapshot was taken in the draft).
  const efl9 = at(fixture('erratic-fusion-link-gen9-start.json'), {megacredits: 40}, spMenu());
  efl9.game.passedPlayers = [];

  it('plays the city at 56 first, naming the rival who can take the space', () => {
    const text = T3.turnText(efl9, undefined);
    expect(text).toMatch(/^1\. standard project city at 56 \[25 M€\]: \+\d+ \| FIRST: black \(52 M€\)(, blue \(\d+ M€\))? can pay for a city at 56 and score the 4 greeneries beside it/m);
    const G4 = G as unknown as {cityPlan: (v: View) => {id: string; vpNow: number; net: number; line: string}};
    expect(G4.cityPlan(efl9)).toMatchObject({id: '56', vpNow: 4});
    expect(G4.cityPlan(efl9).line).toMatch(/^CITY: standard project city at 56 \[25 M€\]: \+\d+ net \(worth \d+: 4 VP from greeneries beside it now and ~[\d.]+ VP expected from greeneries to come at [\d.]+ M€\/VP/);
  });

  it('prices nothing when the city is not on offer or cannot be paid for', () => {
    const G4 = G as unknown as {cityPlan: (v: View) => unknown};
    expect(T3.turnText(at(efl9, {}, spMenu(false)), undefined)).not.toMatch(/city at/);
    expect(G4.cityPlan(at(efl9, {megacredits: 24}))).toBeUndefined();
  });

  it('prints nothing when the space does not pay for the project (priced from the open menu)', () => {
    const G4 = G as unknown as {cityPlan: (v: View) => {net: number} | undefined};
    const dear = (price: number): Prompt => ({type: 'or', title: 'Take your next action', options: [
      {type: 'projectCard', title: 'Standard projects', cards: [{name: 'City', calculatedCost: price}]}, {type: 'option', title: 'Pass for this generation'}]});
    const net = G4.cityPlan(at(roc4, {megacredits: 60}, dear(25)))!.net;
    expect(G4.cityPlan(at(roc4, {megacredits: 60}, dear(Math.ceil(25 + net + 1))))).toBeUndefined();
    expect(T3.turnText(at(roc4, {megacredits: 60}, dear(Math.ceil(25 + net + 1))), undefined)).not.toMatch(/city at/);
  });
});

// ---------- item 5: BUY ADVICE prints each card's own margin and the price per card ----------

describe('BUY ADVICE: a purchase\'s own margin, at the price the view carries (ROC E5)', () => {
  const P5 = req('../claude-skill/terraforming-mars/scripts/plan.js') as {buyAdviceCommand: (v: View, a: Array<string>, o: unknown) => {text: string}};
  // Residual Optics Current, generation 6 purchase (#469): Polyphemos pays 5 M€ a card. The recorded line was
  // "BUY 1 of 4: Martian Survey -> worth +45 M€ now". The hand is the three cards the transcript shows held then.
  const offered = ['Martian Survey', 'Giant Space Mirror', 'Cartel', 'Insulation'];
  const v = clone(fixture('residual-optics-current-gen6-start.json'));
  v.game.phase = 'research';
  v.cardsInHand = ['Shipment to Earth', 'Minority Refuge', 'Artificial Lake'].map((name) => ({name}));
  v.waitingFor = {type: 'card', title: 'Select card(s) to buy', min: 0, max: 4, cards: offered.map((name) => ({name}))};

  it('labels the card\'s own margin apart from the whole hand\'s plan, and prints 5 M€ a card', () => {
    const head = P5.buyAdviceCommand(v, [], {}).text.split('\n')[0]!;
    const m = /^BUY ADVICE gen 6 \(37 M€, last gen \d+\): BUY 1 of 4 at 5 M€ a card: Martian Survey \(own margin ([+-][\d.]+)\) -> whole hand's plan ([+-][\d.]+) M€ now .* after the 5 M€; ([+-][\d.]+) over buying nothing$/.exec(head);
    expect(m, head).not.toBeNull();
    const [own, whole, overNone] = [Number(m![1]), Number(m![2]), Number(m![3])];
    expect(own).toBe(overNone); // one card bought: its margin is the purchase's
    expect(whole - own).toBeGreaterThan(5); // the old "worth" figure was the whole plan
  });
});

// ---------- item 6: `board` names empty land beside our greeneries ----------

describe('board flags the space beside our greeneries a rival city can take (EFL wish)', () => {
  it('names 56 with four greeneries at the start of generation 9, and nothing on a board without two together', async () => {
    const r = await tm([at(fixture('erratic-fusion-link-gen9-start.json'), {}, null)], ['board']);
    expect(r.out).toMatch(/^EXPOSED \(empty land a city may take, beside our greeneries: a rival city there scores them\): 56 \(4\)/m);
    const g1 = await tm([at(roc4, {}, null)], ['board']);
    expect(g1.out).not.toContain('EXPOSED');
  });
});
