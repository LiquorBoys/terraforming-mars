import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

// The Cards tab of the stats page reads public/stats/card-values.json, written by tools/export-card-values.cjs
// from the valuation model (scripts/value.js) and the realized-value ledger of the league's games.
type Points = {vp: number | undefined; basis: string; resources?: number};
type LedgerRow = Record<string, unknown>;
type Unit = {group: string; key: string; label: string; sp?: {name: string; price: number}; early: number; middle: number; late: number; end: number};
type Out = {cards: Array<Record<string, any>>; league?: {games: number; plays: number}; units?: {stages: Record<string, string>; rows: Array<Unit>; assumptions: Array<string>}};
const require = createRequire(import.meta.url);
const V = require('../claude-skill/terraforming-mars/scripts/value.js') as {
  expectedPoints: (name: string, ctx: unknown, opts?: {gensLeft?: number}) => Points; neutralContext: (x: Record<string, number>) => unknown; WEIGHTS: Record<string, any>};
const X = require('../tools/export-card-values.cjs') as {
  build: (ledger?: {rows: Array<LedgerRow>; games: number; lastGame?: string}, previous?: Out) => Out; modelHalf: (file: Out) => string;
  leagueOf: (rows: Array<LedgerRow>) => Record<string, Record<string, unknown>>; vpForm: (card: Record<string, unknown>) => string; FILE: string};

describe('card values for the stats page (value.js expectedPoints, tools/export-card-values.cjs)', () => {
  // Generation 2 of a four-player game is 7.5 production phases from the end: an action is used in 8 later
  // generations and half of the one the card is played in.
  const early = () => V.neutralContext({generation: 2}), late = () => V.neutralContext({gensLeft: 2});

  for (const run of [
    // Spend 1 titanium, add 1 fighter, 1 VP each: 8 x 0.90 (measured use of a paid VP action) + 0.5 x 0.76.
    {card: 'Security Fleet', ctx: early, expected: {vp: 7.6, basis: 'resources', resources: 7.6}},
    // With 2 phases left: the generation it is played (0.76) and two more (0.90 each).
    {card: 'Security Fleet', ctx: late, expected: {vp: 2.6, basis: 'resources', resources: 2.6}},
    // A free action adds 1 animal, 1 VP per 2: 8 x 0.96 + 0.5 x 0.95 = 8.155, plus the measured inflow from feeders
    // and colonies (0.27 + 0.17) x 8 = 3.52: 11.675 animals, / 2 less the 0.25 lost to rounding down.
    {card: 'Small Animals', ctx: early, expected: {vp: 5.6, basis: 'resources', resources: 11.7}},
    {card: 'Earth Catapult', ctx: early, expected: {vp: 2, basis: 'printed'}},
    // Animals arrive when anyone places a city: the model holds a hand rating in M€ for that, not a count.
    {card: 'Pets', ctx: early, expected: {vp: undefined, basis: 'rated', resources: 1}},
    {card: 'Power Plant', ctx: early, expected: {vp: 0, basis: 'none'}},
    {card: 'Search For Life', ctx: early, expected: {vp: undefined, basis: 'special'}},
  ] as const) {
    it(`expects the points of ${run.card} with ${run.ctx === early ? 7.5 : 2} phases left`, () => {
      expect(V.expectedPoints(run.card, run.ctx())).toEqual(run.expected);
    });
  }

  it('counts points on tags the player is expected to hold, more of them with more game left', () => {
    // 1 VP per Jovian tag: its own tag and the growth the weights give a player with none.
    const growth = V.WEIGHTS.tagGrowthPerGen.jovian ?? V.WEIGHTS.tagGrowthPerGen.default;
    expect(V.expectedPoints('Ganymede Colony', early())).toEqual({vp: Math.round((1 + growth * 7.5) * 10) / 10, basis: 'count'});
    expect(V.expectedPoints('Ganymede Colony', early(), {gensLeft: 0})).toEqual({vp: 1, basis: 'count'});
  });

  for (const run of [
    {card: {victoryPoints: 2}, expected: '2'},
    {card: {victoryPoints: null}, expected: ''},
    {card: {victoryPoints: 'special'}, expected: 'special'},
    {card: {victoryPoints: {resourcesHere: {}, per: 2}, resourceType: 'Animal'}, expected: '1 per 2 animals here'},
    {card: {victoryPoints: {resourcesHere: {}, each: 2}, resourceType: 'Science'}, expected: '2 per science here'},
    {card: {victoryPoints: {tag: 'jovian'}}, expected: '1 per jovian tag'},
    {card: {victoryPoints: {cities: {}, per: 3}}, expected: '1 per 3 cities'},
    {card: {victoryPoints: {oceans: {}, nextToThis: {}}}, expected: '1 per adjacent ocean'},
  ] as const) {
    it('says how a card scores ' + JSON.stringify(run), () => {
      expect(X.vpForm(run.card)).toBe(run.expected);
    });
  }

  it('averages what a card did in the league from the ledger rows, and marks a lower bound', () => {
    const game = {id: 'g1', players: 4};
    const row = (extra: LedgerRow): LedgerRow => ({game, card: 'Security Fleet', vp: 0, genPlayed: 1, gensAfter: 8, ...extra});
    const league = X.leagueOf([
      row({vp: 9, genPlayed: 1, gensAfter: 8, paid: {titanium: 4}, pred: {comparable: 12.4, parts: {action: 12.4}}, real: {total: 31.4},
        action: {laterGenerations: 8, laterGenerationsUsed: 8}}),
      row({vp: 2, genPlayed: 6, gensAfter: 3, paid: {megacredits: 12}, pred: {comparable: 9, parts: {action: 9}}, real: {total: 6},
        action: {laterGenerations: 3, laterGenerationsUsed: 2}}),
      row({card: 'Mars University', vp: 1, genPlayed: 3, gensAfter: 6, paid: {megacredits: 2, steel: 3}, pred: {comparable: 18, parts: {rated: 18}}, real: {total: 15}}),
      row({card: 'Not a card', vp: 5}),
    ]);
    expect(Object.keys(league).sort()).toEqual(['Mars University', 'Security Fleet']);
    // Titanium at 3: 12 and 12 M€. Model at the same timings, 8 and 3 phases left: 0.76 + 8 x 0.90 = 7.96 and
    // 0.76 + 3 x 0.90 = 3.46 fighters, each rounded to a tenth: (8.0 + 3.5) / 2.
    expect(league['Security Fleet']).toEqual({plays: 2, vp: 5.5, vpMax: 9, gen: 3.5, modelVp: 5.8, paid: 12, real: 18.7, pred: 10.7, lowerBound: false, used: 0.91});
    expect(league['Mars University']).toMatchObject({plays: 1, vp: 1, paid: 8, real: 15, pred: 18, lowerBound: true, used: null});
  });

  it('publishes what the model pays for things that are not cards, a point first', () => {
    const units = X.build().units!;
    const row = (key: string) => units.rows.find((r) => r.key === key)!;
    expect(Object.keys(units.stages)).toEqual(['early', 'middle', 'late', 'end']);
    // A point is 12 M€ in the last two generations and discounted 15% a generation before that: 12 / 1.15^5.5
    // with 7.5 phases left, 12 / 1.15^2.5 with 4.5.
    expect(row('vp')).toMatchObject({group: 'Points and the board', early: 5.6, middle: 8.5, late: 12, end: 12});
    expect(units.rows.map((r) => r.key).indexOf('vp')).toBe(0);
    // A rating step is a point and 1 M€ a generation: nothing but the point once no production phase is left.
    expect(row('tr')).toMatchObject({end: 12, sp: {name: 'asteroid', price: 14}});
    expect(row('megacreditsProd')).toMatchObject({late: 2, end: 0});
    // Steel and titanium in hand at 80% and 90% of face value, whenever.
    expect(row('steel')).toMatchObject({early: 1.6, end: 1.6});
    expect(row('titanium')).toMatchObject({early: 2.7, end: 2.7});
    // Energy production is worth more while it is short of a trade fee, and the same once the game is nearly over.
    expect(row('energyProd').early).toBeGreaterThan(row('energyProdPlain').early);
    expect(row('energyProd').late).toBe(row('energyProdPlain').late);
    expect(units.rows.filter((r) => r.sp).map((r) => `${r.key} ${r.sp!.price}`)).toEqual(['tr 14', 'greenery 23', 'ocean 18', 'city 25', 'colony 17', 'energyProd 11']);
    expect(units.assumptions.join(' ')).toContain('priced at 12 M€ at the end');
  });

  it('is published with the numbers the model gives now (run node tools/export-card-values.cjs if this fails)', () => {
    const published = JSON.parse(fs.readFileSync(X.FILE, 'utf8')) as Out;
    const fresh = X.build(undefined, published);
    expect(fresh.cards.length).toBeGreaterThan(400);
    expect(X.modelHalf(published)).toBe(X.modelHalf(fresh));
    expect(published.units?.rows.length).toBe(fresh.units?.rows.length);
    // Regenerating without a ledger keeps the league half that is there.
    expect(fresh.league).toEqual(published.league);
    expect(fresh.cards.filter((c) => c.league).length).toBe(published.cards.filter((c) => c.league).length);
    expect(path.basename(X.FILE)).toBe('card-values.json');
  });
});
