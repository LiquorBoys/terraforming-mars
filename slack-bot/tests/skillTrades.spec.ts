import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

// Colony trades: the yield tables, the price of energy production short of a trade fee, the TURNPLAN line that
// says so, and the league measurement's track reconstruction (slack-bot/tools/trade-gap.mjs). References:
// claude-skill/terraforming-mars/references/TRADES.md.
type View = {game: Record<string, any>; thisPlayer: Record<string, any>; players: Array<Record<string, any>>; cardsInHand: Array<unknown>; waitingFor?: unknown};
const require = createRequire(import.meta.url);
const V = require('../claude-skill/terraforming-mars/scripts/value.js') as {
  WEIGHTS: Record<string, any>; contextFromView: (v: View) => any; unitValues: (ctx: any, j: number) => {energyProd: number; perGen: number; [k: string]: number}; makeContext: (x: any) => any;
  valueCard: (name: string, ctx: any) => {value: number}};
const T = require('../claude-skill/terraforming-mars/scripts/turn.js') as {
  COLONY: Record<string, any>; tradeWorth: (name: string, pos: number, own: number, ctx: any, U: any, effects?: any) => number;
  turnText: (view: View, db: unknown, effects: unknown) => string; tradeFeeLine: (view: View, ctx: any, U: any) => string | undefined};
const fixture = (name: string) => JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/guards', name), 'utf8')) as View;
const clone = <X>(x: X): X => JSON.parse(JSON.stringify(x)) as X;

describe('colony trades (turn.js, value.js, tools/trade-gap.mjs)', () => {
  it('pays what src/server/colonies/*.ts pays, with the owner bonus of each own colony', () => {
    const U = {card: 5.2, steel: 1.6, titanium: 2.7, heat: 1.2, energy: 1.6, plants: 1.9, megacreditsProd: 4.6, energyProd: 7, plantsProd: 6, vp: 5};
    const ctx = {tableau: []};
    // Luna.ts trade quantity [1, 2, 4, 7, 10, 13, 17], colony bonus 2 M€: position 4 with one own colony.
    expect(T.tradeWorth('Luna', 4, 1, ctx, U)).toBe(12);
    // Position past the end of the track reads the last entry (the server caps the track at 6).
    expect(T.tradeWorth('Luna', 7, 0, ctx, U)).toBe(17);
    // Callisto.ts [0, 2, 3, 5, 7, 10, 13] energy, bonus 3 energy: position 6, no colony.
    expect(T.tradeWorth('Callisto', 6, 0, ctx, U)).toBeCloseTo(13 * 1.6, 9);
    // Pluto.ts draws [0, 1, 2, 2, 3, 3, 4]; the owner bonus is draw one, discard one (half a card).
    expect(T.tradeWorth('Pluto', 3, 1, ctx, U)).toBeCloseTo(2.5 * 5.2, 9);
    // Europa.ts: production by position (M€, M€, energy, energy, plants, ...), bonus 1 M€.
    expect(T.tradeWorth('Europa', 0, 1, ctx, U)).toBeCloseTo(4.6 + 1, 9);
    expect(T.tradeWorth('Europa', 3, 0, ctx, U)).toBe(7);
    // Miranda pays animals: nothing without a host, the card bonus only.
    expect(T.tradeWorth('Miranda', 5, 1, ctx, U)).toBeCloseTo(5.2, 9);
  });

  it('prices energy production short of a trade fee at the measured premium, and only then', () => {
    // Residual Optics Current, generation 6 start: the seat has 2 energy production and one fleet, so the next step
    // is short of a fee; the step is worth (1.6 - 0.6) a generation more than at 3, over every phase to come
    // (perGen - the current generation's share). Fails before 2026-12-28, when the premium was 0.6 at any level.
    const v = fixture('residual-optics-current-gen6-start.json');
    const ctx = V.contextFromView(v), U = V.unitValues(ctx, ctx.gensLeft);
    const full = V.unitValues({...ctx, production: {...ctx.production, energy: 3}}, ctx.gensLeft);
    expect(V.WEIGHTS.energyPremiumTradeFee).toBe(1.6);
    expect(U.energyProd - full.energyProd).toBeCloseTo((1.6 - 0.6) * (U.perGen - V.WEIGHTS.currentGenShare), 6);
    // Colonies out of the game: no fee to pay, the step is the plain premium.
    const none = V.unitValues({...ctx, colonies: false}, ctx.gensLeft), noneFull = V.unitValues({...ctx, colonies: false, production: {...ctx.production, energy: 3}}, ctx.gensLeft);
    expect(none.energyProd).toBeCloseTo(noneFull.energyProd, 9);
  });

  // Giant Space Mirror is +3 energy production and nothing else. The premium a step is 1.6 - 0.6 over 10.7537 / 2.313061
  // (the pins in skillValue.spec.ts): 4.649 M€. A wrong answer this catches: the premium on every step of a card.
  for (const run of [
    {energy: 0, premiumSteps: 3},
    {energy: 2, premiumSteps: 1},
    {energy: 3, premiumSteps: 0},
    {energy: 5, premiumSteps: 0},
  ] as const) {
    it('carries the trade-fee premium only on the steps gained toward the fee ' + JSON.stringify(run), () => {
      const at = (energy: number, extra: Record<string, unknown> = {}) =>
        V.valueCard('Giant Space Mirror', V.makeContext({generation: 2, gensLeft: 8, players: 4, production: {steel: 1, titanium: 1, energy}, ...extra})).value;
      expect(at(run.energy) - at(run.energy, {colonies: false}) - (at(5) - at(5, {colonies: false}))).toBeCloseTo(run.premiumSteps * 4.649, 0);
    });
  }

  it('says in TURNPLAN what the missing energy steps are worth, on the recorded generation-6 start', () => {
    const v = fixture('residual-optics-current-gen6-start.json');
    const ctx = V.contextFromView(v), U = V.unitValues(ctx, ctx.gensLeft);
    const text = T.turnText(v, undefined, undefined);
    const m = /TRADE FEE: energy production 2 of the 3 that pay a trade a generation; 1 more step\(s\) are worth (\d+) M€ now \(([\d.]+) a step/.exec(text);
    expect(m, text).not.toBeNull();
    expect(Number(m![2])).toBeCloseTo(U.energyProd, 1);
    expect(Number(m![1])).toBe(Math.round(U.energyProd));
    // The seat owns colonies on Luna and Pluto: no "a colony now" clause.
    expect(text).not.toMatch(/a colony now/);
    // At 3 energy production, or with no colonies on the table, there is no line.
    const three = clone(v); three.thisPlayer.energyProduction = 3;
    expect(T.tradeFeeLine(three, V.contextFromView(three), U)).toBeUndefined();
    const bare = clone(v); bare.game.colonies = [];
    expect(T.tradeFeeLine(bare, V.contextFromView(bare), U)).toBeUndefined();
    // Two fleets need 6.
    const two = clone(three); two.thisPlayer.fleetSize = 2;
    expect(T.tradeFeeLine(two, V.contextFromView(two), U)).toMatch(/energy production 3 of the 6 .* 3 more step\(s\)/);
  });

  it('reconstructs the track position at each trade from the public log', async () => {
    // @ts-expect-error: a plain .mjs tool with no declarations
    const {gameTrades} = await import('../tools/trade-gap.mjs') as {gameTrades: (rec: unknown) => {trades: Array<any>; starts: Record<number, Record<string, number>>}};
    const L = (message: string, ...values: Array<string>) => ({message, data: values.map((value) => ({value}))});
    const rec = {
      final: {game: {colonies: [{name: 'Luna'}, {name: 'Callisto'}]}},
      log: [
        // Generation 1: Early Colonization raises every track 2 (1 -> 3), unlogged; a colony on Luna keeps 3.
        [L('${0} played ${1}', 'black', 'Early Colonization'), L('${0} built a colony on ${1}', 'black', 'Luna'),
          L('${0} spent ${1}:r:energy: to trade with ${2}', 'blue', '3', 'Callisto')],
        // Generation 2 (Luna 4, Callisto 0 + 1 = 1): black trades Luna with Trade Envoys, which logs its raise after the
        // trade line: the trade is at 5, then the track drops to the one colony.
        [L('${0} spent ${1}:r:titanium: to trade with ${2}', 'black', '3', 'Luna'), L('${0} increased ${1} colony track ${2} step(s)', 'black', 'Luna', '1'),
          L('${0} gained ${1}${2}', 'black', '13', 'megacredits'), L('${0} spent ${1}:r:mc: to trade with ${2}', 'red', '9', 'Luna')],
      ],
    };
    const {trades, starts} = gameTrades(rec);
    expect(starts[1]).toEqual({Luna: 1, Callisto: 1});
    expect(starts[2]).toEqual({Luna: 4, Callisto: 1});
    expect(trades.map((x: any) => [x.gen, x.player, x.colony, x.pos, x.fee, x.own])).toEqual([
      [1, 'blue', 'Callisto', 3, 'energy', 0],
      [2, 'black', 'Luna', 5, 'titanium', 1],
      [2, 'red', 'Luna', 1, 'megacredits', 0],
    ]);
    // Luna at 5 with one own colony: 13 + 2 M€.
    expect(trades[1].meq).toBe(15);
  });
});
