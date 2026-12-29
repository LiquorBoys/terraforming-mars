import {createRequire} from 'node:module';
import {afterEach, describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the module the way the driver does.
type Part = {what: string; value: number};
type Valuation = {value: number; cost: number; net: number; parts: Array<Part>; confidence: string; note: string;
  costParts?: {play: number; buy: number}; usable?: boolean; worth?: boolean; reasons?: Array<string>};
type Ctx = Record<string, unknown> & {gensLeft: number; hand: Array<string>; tableau: Array<string>};
type Units = Record<string, number>;
type Line = {name: string; line: string; playable: boolean; gaps: Array<string>};
const require_ = createRequire(import.meta.url);
const V = require_('../claude-skill/terraforming-mars/scripts/value.js') as {
  WEIGHTS: Record<string, unknown>;
  makeContext: (partial?: Record<string, unknown>) => Ctx;
  neutralContext: (o?: {gensLeft?: number; generation?: number; players?: number}) => Ctx;
  unitValues: (ctx: Ctx, gensLeft: number) => Units;
  valueCard: (name: string, ctx: Ctx, opts?: Record<string, unknown>) => Valuation;
  valueAction: (name: string, ctx: Ctx) => Valuation;
  valueLine: (name: string, ctx: Ctx, opts?: Record<string, unknown>) => string;
  contextFor: (view: unknown, color?: string) => Ctx & Record<string, any>;
  gensLeftOf: (view: unknown) => {gensLeft: number; lastGen: number; source: string};
  draftLines: (view: unknown, cards: ReadonlyArray<string>, receiver?: string) => Array<Line & {us: Valuation; them?: Valuation; reasons: Array<string>}>;
  handLines: (view: unknown, opts?: {heldSince?: Record<string, number>}) => Array<Line & {value: Valuation; verdict: string}>;
  playGaps: (name: string, ctx: Ctx) => Array<string>;
  contextFromView: (view: unknown) => Ctx & Record<string, any>;
  setOverrides: (o: unknown) => void;
  MA_RULES: {milestones: Record<string, unknown>; awards: Record<string, unknown>};
  FRIENDS_MODULES: Array<string>;
};
const effects = require_('../claude-skill/terraforming-mars/references/card-effects.json') as
  Record<string, {module: string; type: string; customLevel: string; tags: Array<string>}>;
const overrides = require_('../claude-skill/terraforming-mars/references/card-overrides.json') as Record<string, {v8: number; reason: string}>;

// Every expected number below was worked by hand from the default weights, not read off the code:
//   m(j) = 1.15^max(0, j-2): m0..m8 = 1, 1, 1, 1.15, 1.3225, 1.520875, 1.749006, 2.011357, 2.313061
//   M(j) = m0 + ... + m(j-1): M2 = 2, M5 = 5.4725, M7 = 8.742381, M8 = 10.753738
//   VP = 12 / m, M€ production = M / m, TR = VP + M€ production
//     8 phases left: VP 5.1879, production 4.6491, TR 9.8370
//     5 phases left: VP 7.8902, production 3.5982, TR 11.4884
//     2 phases left: VP 12, production 2, TR 14          0 left: VP 12, production 0, TR 12
//   "per generation from now" = 0.5 + M€ production: 5.1491 at 8, 2.5 at 2
// Weights measured from the league's games (2026-12-24) that the pins below use:
//   tiles: ocean bonus 4.5, city bonus 3.2, greenery bonus 2.1; a city scores 2.4 VP with 2+ phases left, 1.65 at 0
//   cards a player plays with 0, 1, 2, ... phases left: 5.2, 4.2, 3.75, 3.3, 2.65, 2.4, 2.35 (6 or more);
//     a discount holder plays 1.25 times that. "Plays ahead", each counted at what 1 M€ then is worth now:
//     8 left: 0.5 x 2.35 + (5.2 + 4.2 + 3.75 + 3.3 x 1.15 + 2.65 x 1.3225 + 2.4 x 1.520875 + 2.35 x 1.749006
//             + 2.35 x 2.011357) / 2.313061 = 1.175 + 32.936578 / 2.313061 = 15.4144
//     2 left: 0.5 x 3.75 + 5.2 + 4.2 = 11.275
//   an action is used in the generation its card is played 0.95 of the time when a use is free, 0.76 when it
//     costs a standard resource; in a later generation 0.96 / 0.90 (adds a VP resource), 0.75 / 0.57 (raises a
//     track), 0.92 / 0.75 (anything else)
//   temperature is expected to close with 10% of the remaining game to come
// A value is rounded to 0.1 by the module, so pins are compared within 0.06.
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(0.06);

/** Generation 2, 8 production phases left, 4 players, nothing on the table, 1 steel, titanium and energy production. */
const early = () => V.makeContext({generation: 2, gensLeft: 8, players: 4, production: {steel: 1, titanium: 1, energy: 1}});
/** Generation 8, 2 phases left: temperature 0 (4 steps left), oxygen 11 (3), oceans 7 (2); 3 science and 1 Jovian tag. */
const late = () => V.makeContext({generation: 8, gensLeft: 2, players: 4, tags: {science: 3, jovian: 1},
  production: {megacredits: 14, steel: 3, titanium: 2, plants: 4, energy: 3, heat: 6},
  globals: {temperature: 0, oxygen: 11, oceans: 7, venus: 16}});

// Erratic Vacuum Charge (2026-12-20, 5 players) at its generation-3 draft, rebuilt from the public log: each
// tableau is what that player had played in generations 1 and 2, tags are counted from those cards, the globals are
// the recorded ones. Stock and production were not recorded; every player gets the same plausible figures.
const PLAYED: Record<string, Array<string>> = {
  green: ['Teractor', 'UNMI Contractor', 'Business Empire', 'Heavy Taxation', 'Psychrophiles', 'Venus Allies', 'Topsoil Contract'],
  blue: ['Vitor', 'Industrial Complex', 'Giant Solar Collector', 'Nitrite Reducing Bacteria', 'Rego Plastics', 'Solar Power'],
  yellow: ['Recyclon', 'Great Aquifer', 'Self-Sufficient Settlement', 'Restricted Area', 'Industrial Center', 'Static Harvesting',
    'Electro Catapult', 'Martian Survey'],
  black: ['Saturn Systems', 'Space Lanes', 'Acquired Space Agency', 'Advanced Alloys', 'Solar Wind Power', 'Mercurian Alloys',
    'Dusk Laser Mining', 'Extremophiles', 'Imported Hydrogen', 'Directed Impactors', 'Dirigibles', 'Space Mirrors'],
  orange: ['Nirgal Enterprises', 'Allied Bank', 'Established Methods', 'Hermetic Order of Mars', 'Underground Detonations',
    'Productive Outpost', 'Designed Microorganisms', 'Cartel', 'Moss'],
};
function tagsOf(names: ReadonlyArray<string>): Record<string, number> {
  const tags: Record<string, number> = {};
  for (const name of names) {
    const card = effects[name]!;
    for (const tag of card.type === 'event' ? ['event'] : card.tags) tags[tag] = (tags[tag] ?? 0) + 1;
  }
  return tags;
}
function gen3View(patch: Record<string, unknown> = {}) {
  const players = Object.keys(PLAYED).map((color) => ({color, name: color, tableau: PLAYED[color]!.map((name) => ({name, resources: 0})),
    tags: tagsOf(PLAYED[color]!), megacredits: 30, steel: 2, titanium: 2, plants: 0, energy: 0, heat: 0, megacreditProduction: 5,
    steelProduction: 1, titaniumProduction: 1, plantProduction: 0, energyProduction: 1, heatProduction: 0, terraformRating: 22,
    steelValue: 2, titaniumValue: 3, cardCost: 3, cardDiscount: 0, cardsInHandNbr: 4, citiesCount: 0, coloniesCount: 0, fleetSize: 1}));
  const scores = (score: number) => players.map((p) => ({color: p.color, score, claimable: false}));
  return {
    thisPlayer: players.find((p) => p.color === 'orange'), players, cardsInHand: [{name: 'Trees'}, {name: 'Sponsors'}],
    // The server reports no history during a game; the driver records the steps left when each generation starts.
    game: {generation: 3, phase: 'drafting', temperature: -28, oxygenLevel: 2, oceans: 3, venusScaleLevel: 6,
      stepsAtGenerationStart: 36, globalsPerGeneration: [],
      milestones: [{name: 'Tactician', scores: scores(0)}, {name: 'Architect', scores: scores(0)}],
      awards: [{name: 'Physicist', scores: scores(0)}, {name: 'Industrialist', scores: scores(0)}],
      spaces: [], colonies: [], gameOptions: {expansions: {venus: true, colonies: true, turmoil: false}}, passedPlayers: [], ...patch},
  };
}

describe('value', () => {
  afterEach(() => V.setOverrides(undefined));

  for (const run of [
    {gensLeft: 8, vp: 5.1879, tr: 9.8370, megacreditsProd: 4.6491, perGen: 5.1491},
    {gensLeft: 5, vp: 7.8902, tr: 11.4884, megacreditsProd: 3.5982, perGen: 4.0982},
    {gensLeft: 2, vp: 12, tr: 14, megacreditsProd: 2, perGen: 2.5},
    {gensLeft: 0, vp: 12, tr: 12, megacreditsProd: 0, perGen: 0.5},
  ]) {
    it(`unit values with ${run.gensLeft} phases left`, () => {
      const u = V.unitValues(V.makeContext({gensLeft: run.gensLeft}), run.gensLeft);
      for (const k of ['vp', 'tr', 'megacreditsProd', 'perGen'] as const) expect(u[k]).toBeCloseTo(run[k], 3);
    });
  }

  it('prices heat and energy production by the temperature steps they can still take', () => {
    // 8 phases left, 19 temperature steps left. Heat arriving with i phases left is worth TR(i)/8 x 0.85 x chance the
    // track is open; the track is expected to run out when 10% of the game remains, so steps expected at i=0 are
    // 19 x ((1/9 - 0.1) / 0.9) = 0.2346, chance 0.2346 / 1.5 = 0.1564; from i=1 (2.58 steps) the chance is 1.
    // Heat x m(i) = 0.10625 x (12 + M(i)) x chance: 0.1994, 1.3813, 1.4875, 1.5938, 1.7159, 1.8565, 2.0180, 2.2039
    // = 12.4560; / m(8) = 5.385. Energy is next generation's heat plus a premium a generation: 0.6, or 1.6 while
    // energy production is short of one trade fee a fleet (here 1 of 3, colonies in the game; measured 2026-12-28,
    // references/TRADES.md): (10.2523 + 1.6 x 10.7537) / 2.313061 = 11.871; at 3 production (10.2523 + 0.6 x
    // 10.7537) / 2.313061 = 7.222, and with colonies out of the game 0.3: (10.2523 + 0.3 x 10.7537) / 2.313061 = 5.827.
    const u = V.unitValues(early(), 8);
    expect(u.heatProd).toBeCloseTo(5.385, 2);
    expect(u.energyProd).toBeCloseTo(11.871, 2);
    const at = (production: Record<string, number>, extra: Record<string, unknown> = {}) =>
      V.unitValues(V.makeContext({generation: 2, gensLeft: 8, players: 4, production, ...extra}), 8).energyProd;
    expect(at({steel: 1, titanium: 1, energy: 3})).toBeCloseTo(7.222, 2);
    // Two fleets need 6: 3 is still short. Without colonies there is no fee to pay.
    expect(at({steel: 1, titanium: 1, energy: 3}, {fleets: 2})).toBeCloseTo(11.871, 2);
    expect(at({steel: 1, titanium: 1, energy: 1}, {colonies: false})).toBeCloseTo(5.827, 2);
    // A plant: greenery (VP 5.1879 + TR 9.8370 + 2.1 bonus) / 8 x 0.9.
    expect(u.plants).toBeCloseTo(1.9266, 3);
  });

  // [card, early value, early cost, late value, late cost]; net is value - cost. The arithmetic is beside each.
  for (const run of [
    // +2 M€ production, Earth tag (1, x0.75 late: tags fade over the last 4 phases). 2 x 4.6491 + 1; 2 x 2 + 0.75.
    {card: 'Sponsors', early: 10.30, late: 4.75, cost: 9},
    // +3 M€ production, Earth tag. 13.947 + 1; 6 + 0.75.
    {card: 'Acquired Company', early: 14.95, late: 6.75, cost: 13},
    // Draw 2 (5.2 each: a card entering a hand, measured 2026-12-28), 1 VP, two science tags (2 each).
    // 10.4 + 5.188 + 4; 10.4 + 12 + 3.
    {card: 'Research', early: 19.59, late: 25.4, cost: 14},
    // 1 VP, science and space tags (2 + 0.5). 5.188 + 2.5; 12 + 1.875.
    {card: 'Trans-Neptune Probe', early: 7.69, late: 13.88, cost: 9},
    // 2 M€ off every card, 2 VP, Earth tag. Plays ahead 15.4144 (11.275 late) x 1.25 for a discount holder:
    // 2 x 1.25 x 15.4144 + 10.376 + 1; 2 x 1.25 x 11.275 + 24 + 0.75.
    {card: 'Earth Catapult', early: 49.91, late: 52.94, cost: 26},
    // 2 temperature steps and 2 oceans (4 TR), 2 x 4.5 ocean bonus, up to 6 plants off one of 3 opponents (x0.7 / 3).
    // 39.348 + 9 + 6 x 1.92655 x 0.7 / 3; late 56 + 9 + 6 x 3.16125 x 0.7 / 3 (plant = (12 + 14 + 2.1) / 8 x 0.9).
    {card: 'Giant Ice Asteroid', early: 51.05, late: 69.43, cost: 39},
    // Steel and titanium worth 1 more. Expected production: steel 2 (typical; player has 1, 8 phases to grow), titanium
    // 1.5, plus 0.5 a generation each from bonuses: 0.8 x 2.5 x 5.1491 + 0.9 x 2 x 5.1491 + science tag 2.
    // Late (steel 3, titanium 2): 0.8 x 3.5 x 2.5 + 0.9 x 2.5 x 2.5 + 1.5.
    {card: 'Advanced Alloys', early: 21.57, late: 14.13, cost: 12},
    // City (2.4 VP with 2 or more phases left, + 3.2 bonus), 1 M€ off every card, science/city/building tags.
    // (2.4 x 5.1879 + 3.2) + 1.25 x 15.4144 + 3; (2.4 x 12 + 3.2) + 1.25 x 11.275 + 2.25.
    {card: 'Research Outpost', early: 37.92, late: 48.34, cost: 21},
    // +2 titanium production (2.7 each x 4.6491), +2 M€ production, 1 VP per Jovian tag: own 1 + 0.35 a generation.
    // 25.105 + 9.298 + 3.8 x 5.1879 + 2; late (1 Jovian held): 10.8 + 4 + 2.7 x 12 + 1.5.
    {card: 'Io Mining Industries', early: 56.12, late: 48.7, cost: 44},
    // Action: 1 titanium (2.7) for 1 VP, once a generation: adds a VP resource and costs a resource, so it is
    // used 0.76 of the time this generation and 0.90 in each later one.
    // [0.76 x (12 - 2.7 x 2.313061) + 0.90 x (8 x 12 - 2.7 x 10.753738)] / 2.313061 + 0.5;
    // late 0.76 x 9.3 + 0.90 x 18.6 + 0.375.
    {card: 'Security Fleet', early: 28.45, late: 24.18, cost: 15},
    // +7 heat production, space tag. 7 x 5.385 + 0.5; late heat production 2.2627 (chance 0.6914 then 1):
    // 15.839 + 0.375.
    {card: 'Soletta', early: 38.20, late: 16.21, cost: 38},
    // City 15.651, -1 energy (7.222: a step lost carries no trade-fee premium) +3 M€ production (13.947), 3 plants
    // (5.780), 1 VP, city and building tags. Late: oxygen 11 is past its maximum of 7, so it can never be played.
    {card: 'Domed Crater', early: 34.34, late: 0, cost: 27},
    // Look at 4, keep 2: 2 x (5.2 + 0.75 x 2 / 2). An event's tags do not stay.
    {card: 'Business Contacts', early: 11.9, late: 11.9, cost: 10},
    // +3 M€ production, 2 VP, Jovian and space tags. 13.947 + 10.376 + 2; 6 + 24 + 1.5.
    {card: 'Callisto Penal Mines', early: 26.32, late: 31.5, cost: 27},
    // Needs 0 C. Late: 2 oceans (2 left) 28 + 9, 2 VP 24. Early: 15 steps away at 19 / 8 / 0.9 = 2.639 a generation
    // = 5.6842 generations, so played with 2.3158 left: m = 1.045124, VP 11.4819, TR 13.6977, worth
    // 27.395 + 9 + 22.964 = 59.359 then; x (1.045124 / 2.313061) x 0.9^5.6842 = 0.248248 -> 14.736, plus the 18 M€
    // cost not paid now x 0.751752 = 13.532.
    {card: 'Lake Marineris', early: 28.27, late: 61, cost: 21},
    // +1 titanium production, 2 VP, action: 1 steel (1.6) for 5 M€, costing a resource: used 0.76 now, 0.75 later.
    // 3.4 x (0.76 + 0.75 x 4.6491) + 12.553 + 10.376 + 1; late 3.4 x (0.76 + 0.75 x 2) + 5.4 + 24 + 0.75.
    {card: 'Space Elevator', early: 38.37, late: 37.83, cost: 30},
  ]) {
    it(`${run.card} early and late`, () => {
      const e = V.valueCard(run.card, early()), l = V.valueCard(run.card, late());
      near(e.value, run.early);
      near(e.net, run.early - run.cost);
      near(l.value, run.late);
      near(l.net, run.late - run.cost);
      expect(e.cost).toBe(run.cost);
      // Each part is rounded on its own, so the parts add up to the value only within that rounding.
      for (const v of [e, l]) expect(Math.abs(v.parts.reduce((s, p) => s + p.value, 0) - v.value)).toBeLessThanOrEqual(0.05 * (v.parts.length + 1));
    });
  }

  it('gives a card whose requirement window has closed no value, and says why', () => {
    const v = V.valueCard('Domed Crater', late());
    expect(v).toMatchObject({value: 0, net: -27, confidence: 'high'});
    expect(v.note).toBe('unplayable: oxygen is past 7 (now 11)');
    expect(V.valueLine('Domed Crater', late())).toBe('worth 0 (unplayable: oxygen is past 7 (now 11)) vs cost 24+3: -27 | conf high');
  });

  it('charges the price of keeping a card only when it is not already in hand, and applies tag discounts', () => {
    const ctx = early();
    expect(V.valueCard('Sponsors', ctx).costParts).toEqual({play: 6, buy: 3});
    const held = {...ctx, hand: ['Sponsors'], discounts: {all: 0, byTag: {earth: 3}, requirement: 0}};
    expect(V.valueCard('Sponsors', held).costParts).toEqual({play: 3, buy: 0});
    near(V.valueCard('Sponsors', held).net, 10.30 - 3);
    expect(V.valueLine('Sponsors', ctx)).toBe('worth ~10 now (prod 9, tags 1) vs cost 6+3: +1 | conf high');
    expect(V.valueLine('Lake Marineris', ctx)).toBe('worth ~28 in ~6 gen (TR 7, VP 6, tiles 2) vs cost 18+3: +7 | conf med');
  });

  it('counts what the tableau pays for the tags played', () => {
    // Point Luna draws a card (5.2) for an Earth tag: Sponsors' tags go from 1 to 6.2.
    const luna = V.valueCard('Sponsors', {...early(), tableau: ['Point Luna']});
    near(luna.parts.find((p) => p.what === 'tags')!.value, 6.2);
    // Io Mining Industries scores 1 VP per Jovian tag: Callisto Penal Mines' Jovian tag is worth a VP more (5.188).
    const io = V.valueCard('Callisto Penal Mines', {...early(), tableau: ['Io Mining Industries']});
    near(io.value, 26.32 + 5.19);
    // A held card that needs science is brought closer by a science tag: 2 M€ per tag, here both of Research's.
    const unlock = V.valueCard('Research', {...early(), hand: ['AI Central']}, {buy: true});
    near(unlock.value, 19.59 + 4);
  });

  it('delays and discounts a card whose tag requirement is not met', () => {
    // AI Central needs 3 science. With 3 it is playable now; with 1 it waits 2 x 1.2 generations at 0.9^2 odds.
    const ready = V.valueCard('AI Central', {...early(), tags: {...(early().tags as object), science: 3}});
    const waiting = V.valueCard('AI Central', {...early(), tags: {...(early().tags as object), science: 1}});
    expect(ready.note).toBe('');
    expect(waiting.note).toBe('playable in ~2 gen: needs 3 science (have 1)');
    expect(waiting.net).toBeLessThan(ready.net - 5);
    expect(waiting.confidence).toBe('med');
  });

  it('values one use of an action against what it spends', () => {
    // Underground Detonations: 10 M€ for 2 heat production. 2 x 5.385 early; 2 x 2.2627 with 2 phases left.
    const e = V.valueAction('Underground Detonations', {...early(), stock: {megacredits: 30, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}});
    near(e.value, 10.77);
    expect(e.cost).toBe(10);
    near(e.net, 0.77);
    expect(e.usable).toBe(true);
    const l = V.valueAction('Underground Detonations', late());
    near(l.value, 4.53);
    near(l.net, -5.47);
    expect(l.usable).toBe(false); // the late context holds no cash
    // Equatorial Magnetizer late: -1 energy production (0.6 + 0.8815 + 0.6 = 2.0815) for 1 TR (14).
    near(V.valueAction('Equatorial Magnetizer', late()).net, 11.92);
    // Security Fleet early: 1 VP (5.188) for 1 titanium (2.7); not usable without titanium.
    const fleet = V.valueAction('Security Fleet', {...early(), stock: {megacredits: 0, steel: 0, titanium: 1, plants: 0, energy: 0, heat: 0}});
    near(fleet.net, 2.49);
    expect(fleet.usable).toBe(true);
    expect(V.valueAction('Security Fleet', early()).usable).toBe(false);
    expect(V.valueAction('Sponsors', early())).toMatchObject({net: 0, note: 'no action', usable: false});
  });

  it('calls an action usable only with the production it gives up (Erratic Fusion Link, Venus Magnetizer)', () => {
    // Venus Magnetizer: -1 energy production for a Venus step. In the last generation the seat held it with 0
    // energy production; the engine's canExecute refuses it (production may not go below 0).
    const last = (energy: number) => ({...V.neutralContext({gensLeft: 0}), production: {megacredits: 15, steel: 0, titanium: 1, plants: 5, energy, heat: 2}});
    expect(V.valueAction('Venus Magnetizer', last(0))).toMatchObject({usable: false, worth: false, note: 'cannot pay for it now'});
    expect(V.valueAction('Venus Magnetizer', last(1))).toMatchObject({usable: true, worth: true});
    // Refugee Camps: -1 M€ production for a camp; M€ production may go to -5 (StockBase.minMegacredits).
    const camps = (megacredits: number) => V.valueAction('Refugee Camps', {...V.neutralContext({gensLeft: 0}), production: {megacredits, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}});
    expect(camps(-4).usable).toBe(true);
    expect(camps(-5).usable).toBe(false);
    // Hospitals spends a disease from any own card; Development Center 1 energy; Electro Catapult a plant or a steel.
    const bare = {...V.neutralContext({gensLeft: 0}), stock: {megacredits: 0, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}, cardResources: {}};
    expect(V.valueAction('Development Center', bare).usable).toBe(false);
    expect(V.valueAction('Development Center', {...bare, stock: {...bare.stock, energy: 1}}).usable).toBe(true);
    expect(V.valueAction('Electro Catapult', bare).usable).toBe(false);
    expect(V.valueAction('Electro Catapult', {...bare, stock: {...bare.stock, steel: 1}}).usable).toBe(true);
  });

  it('values Red Ships from the board: Erratic Fusion Link paid 0, 0, 0 and 1 M€ in generations 8 to 11', () => {
    // 1 M€ per city or special tile next to an ocean (RedShips.ts). The boards at the start of generations 8-11
    // (spectator snapshots) hold 0, 0, 0 and 1 such tiles; the rating used before expected 3.8 to 4 a use.
    const boards = require_('./fixtures/endgame/erratic-fusion-link-boards.json') as Record<string, unknown>;
    const at = (g: number) => V.valueAction('Red Ships', V.contextFromView(boards[`gen${g}`]));
    expect([8, 9, 10, 11].map((g) => at(g).value)).toEqual([0, 0, 0, 1]);
    expect(at(11)).toMatchObject({confidence: 'high', note: 'cities and special tiles next to an ocean: 1 now'});
  });

  it('values Red Ships without a board from the league average count', () => {
    // tools/measure-lastgen.cjs: 3.69 with no generation after, 2.06 with two; a later use adds the growth of the
    // average to the count now. Card with 2 phases left: 0.95 x 2.06 + 0.92 x (2.81 + 3.69) = 7.94.
    near(V.valueAction('Red Ships', V.neutralContext({gensLeft: 0})).value, 3.7);
    near(V.valueAction('Red Ships', V.neutralContext({gensLeft: 2})).value, 2.1);
    near(V.valueCard('Red Ships', V.neutralContext({gensLeft: 2}), {buy: false}).value, 7.9);
    // With the board showing 1 such tile and 2 generations to go: 0.95 x 1 + 0.92 x (1 + 0.75) + 0.92 x (1 + 1.63) = 4.98.
    near(V.valueCard('Red Ships', {...V.neutralContext({gensLeft: 2}), board: {redShips: 1}}, {buy: false}).value, 4.98);
  });

  it('values Power Infrastructure by the energy held, and not at all without any', () => {
    const last = {...V.neutralContext({gensLeft: 0}), stock: {megacredits: 0, steel: 0, titanium: 0, plants: 0, energy: 5, heat: 0}};
    expect(V.valueAction('Power Infrastructure', last)).toMatchObject({usable: true, confidence: 'high'});
    near(V.valueAction('Power Infrastructure', last).value, 5 * (1 - (V.unitValues(last, 0).energy as number)));
    expect(V.valueAction('Power Infrastructure', {...last, stock: {...last.stock, energy: 0}}).usable).toBe(false);
  });

  it('prices a two-step action by its cycle', () => {
    // Icy Impactors: 10 M€ for 2 asteroids, or 1 asteroid for an ocean (TR 9.837 + 4.5 bonus = 14.337 early).
    // An asteroid is worth (14.337 + 10) / (1 + 2) = 8.112, so either option nets 2 x 8.112 - 10 = 6.22 a use.
    const ctx = {...early(), stock: {megacredits: 30, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}, cardResources: {'Icy Impactors': 1}};
    near(V.valueAction('Icy Impactors', ctx).net, 6.22);
  });

  // Erratic Vacuum Charge, 2026-12-20, 5 players, 8 generations. In generation 1 the eventual winner played
  // Advanced Alloys from the opening hand and Claude played Underground Detonations, whose action it never used.
  it('recorded game: Advanced Alloys against Underground Detonations in generation 1', () => {
    const gen1 = V.makeContext({generation: 1, gensLeft: 7, players: 5});
    // 7 phases left, no production yet: per generation 0.5 + 8.742381 / 2.011357 = 4.8465;
    // 0.8 x (2 + 0.5) x 4.8465 + 0.9 x (1.5 + 0.5) x 4.8465 + science tag 2 = 20.42, against 9 + 3.
    const alloys = V.valueCard('Advanced Alloys', gen1);
    near(alloys.value, 20.42);
    near(alloys.net, 8.42);
    // Heat production is worth 5.2211 with 7 left ((0.10625 x 12 x 0.3519 + 10.0529) / 2.011357), so the action
    // (2 steps for 10 M€) nets 0.44 in generation 1 and nothing after it (4.85 a step with 6 left). A paid action
    // is used 0.76 of the time when played: 0.76 x 0.44 + the building tag 0.5 = 0.84, against 6 + 3.
    const detonations = V.valueCard('Underground Detonations', gen1);
    near(detonations.value, 0.84);
    near(detonations.net, -8.16);
    near(V.valueAction('Underground Detonations', gen1).net, 0.44);
    // Start of generation 5 as recorded (-20 C, 4% oxygen, 5 oceans), 3 phases left: heat production
    // 0.10625 x 39 / 1.15 = 3.6033, so a use is 7.21 for 10. It was right not to use it; the mistake was the purchase.
    const gen5 = V.makeContext({generation: 5, gensLeft: 3, players: 5, globals: {temperature: -20, oxygen: 4, oceans: 5, venus: 8}});
    near(V.valueAction('Underground Detonations', gen5).net, -2.79);
  });

  it('runs the formula on a hand-written effect, and falls back to the hand rating without one', () => {
    V.setOverrides({
      'Terraforming Ganymede': {v8: 20, v5: 27, v2: 52, effect: {onPlay: {tr: {tag: 'jovian'}}}, reason: 'TR per Jovian tag'},
      'Mars University': {v8: 17, v5: 18, v2: 17, reason: 'a card swap per science tag'},
      'Immigrant City': {v8: 20, v5: 22, v2: 22, effect: {onPlay: {production: {energy: -1, megacredits: -1}, cities: 1}},
        extra8: 18, extra5: 12, extra2: 3, reason: 'city; later cities pay'},
    });
    // 1 TR for its own Jovian tag (9.837), 2 VP (10.376), Jovian and space tags (2).
    const none = V.valueCard('Terraforming Ganymede', early());
    near(none.value, 22.21);
    expect(none.confidence).toBe('med');
    // With 3 Jovian tags in play: 4 TR.
    near(V.valueCard('Terraforming Ganymede', {...early(), tags: {...(early().tags as object), jovian: 3}}).value, 22.21 + 3 * 9.837);
    // No effect: the rating at 8 phases left, plus science and building tags (2.5).
    near(V.valueCard('Mars University', early()).value, 19.5);
    // Between the rated points the rating is interpolated: 6.5 phases left is halfway from 18 to 17.
    near(V.valueCard('Mars University', early(), {gensLeft: 6.5}).parts.find((p) => p.what === 'rated')!.value, 17.5);
    // Effect plus extra: city 15.651, -1 energy 7.222 (a step lost carries no trade-fee premium), -1 M€ production
    // 4.649, extra 18, city and building tags 1.
    near(V.valueCard('Immigrant City', early()).value, 22.78);
    // A rating may give `v0`, the worth when played in the last generation; below 2 phases it is used instead of
    // continuing the line from 5 through 2. A rating of 12 at 2 and 4 at 0 gives 8 with one phase left; without v0
    // the line gives 12 - 3.5 x 1/3 = 10.83. (Red Ships, which carried this rating, is now valued from the board.)
    const ships = {v8: 12, v5: 15.5, v2: 12, v0: 4, reason: 'pays per use'};
    V.setOverrides({'Mars University': ships});
    const rated = (gensLeft: number) => V.valueCard('Mars University', early(), {gensLeft, ignoreRequirements: true}).parts.find((p) => p.what === 'rated')!.value;
    near(rated(1), 8);
    near(rated(0), 4);
    near(rated(3.5), 13.75);
    V.setOverrides({'Mars University': {...ships, v0: undefined}});
    near(rated(1), 10.83);
    // A custom card with no entry is valued on what the data shows and marked low confidence.
    V.setOverrides({});
    expect(V.valueCard('Mars University', early())).toMatchObject({confidence: 'low', note: 'not modelled: custom effects'});
  });

  it('takes generations left from the table history, keyed on the steps the driver recorded at the generation start', () => {
    // 36 steps left at the start of generation 3 (18 + 12 + 6), five players: clock.js's pace forecast puts the last
    // generation at 7 to 10 (0.115, 0.381, 0.321, 0.130, ...), 8.63 expected, so 5.63 production phases after this one.
    const ctx = V.contextFromView(gen3View());
    expect(ctx.gensLeft).toBeCloseTo(5.626, 3);
    expect(ctx).toMatchObject({generation: 3, players: 5, color: 'orange', gensLeftSource: 'table', hand: ['Trees', 'Sponsors'], handSize: 2});
    // 40 at the start, whatever the board shows now: four more steps put the end 0.4 of a generation later.
    expect(V.gensLeftOf(gen3View({stepsAtGenerationStart: 40}))).toMatchObject({source: 'table'});
    expect(V.gensLeftOf(gen3View({stepsAtGenerationStart: 40})).gensLeft).toBeCloseTo(6.024, 3);
    // Not recorded: the steps left now stand in (36 here) and the source says so. Nothing reads globalsPerGeneration,
    // which the server leaves empty until the game is over.
    const now = V.gensLeftOf(gen3View({stepsAtGenerationStart: undefined}));
    expect(now.source).toBe('table-now');
    expect(now.gensLeft).toBeCloseTo(5.626, 3);
    // Generation 1 is always 42 steps: five players are expected to end in 8.60, so 7.60 phases after this one.
    expect(V.gensLeftOf(gen3View({generation: 1, stepsAtGenerationStart: undefined})).gensLeft).toBeCloseTo(7.603, 3);
    expect(V.gensLeftOf(gen3View({phase: 'end'}))).toMatchObject({gensLeft: 0, source: 'end'});
  });

  it('shares wild tags between tag requirements the way the engine does', () => {
    // Engine: one requirement counts the tag plus every wild tag (TagCardRequirement); with several tag
    // requirements each tag must be showing or have a wild tag of its own (Tags.playerHas).
    const gaps = (name: string, tags: Record<string, number>) => V.playGaps(name, V.makeContext({gensLeft: 5, tags, stock: {megacredits: 50}}));
    // Luxury Foods needs a Venus, an Earth and a Jovian tag. Earth + 1 wild: two missing, one wild.
    expect(gaps('Luxury Foods', {earth: 1, wild: 1})).toEqual(['needs 1 more of venus, jovian (1 wild covers only 1)']);
    expect(gaps('Luxury Foods', {earth: 1, wild: 2})).toEqual([]);
    expect(gaps('Luxury Foods', {earth: 1, venus: 1, jovian: 1})).toEqual([]);
    expect(gaps('Luxury Foods', {wild: 3})).toEqual([]);
    expect(gaps('Luxury Foods', {})).toEqual(['needs 1 venus, have 0', 'needs 1 earth, have 0', 'needs 1 jovian, have 0']);
    // Venus Trade Hub needs 2 Venus tags: a wild tag is one of them, and the line shows which part is wild.
    expect(gaps('Venus Trade Hub', {earth: 1, wild: 1})).toEqual(['needs 2 venus, have 0 + 1 wild']);
    expect(gaps('Venus Trade Hub', {venus: 1, wild: 1})).toEqual([]);
    // The value follows: one tag away is a delay, not "playable now".
    const ctx = V.makeContext({gensLeft: 5, tags: {earth: 1, wild: 1}});
    expect(V.valueCard('Luxury Foods', ctx).note).toBe('playable in ~1 gen: needs 1 more of venus, jovian (1 wild covers only 1)');
    expect(V.valueCard('Luxury Foods', {...ctx, tags: {...(ctx.tags as object), wild: 2}}).note).toBe('');
    // Other counted requirements read naturally.
    expect(gaps('Martian Zoo', {})).toEqual(['needs 2 cities on the board, have 0']);
    expect(gaps('Space Port', {})).toEqual(['needs 1 colony, have 0', 'needs 1 energy production to give up, have 0']);
  });

  it('takes the server\'s word for what can be played and what it costs, when the view carries it', () => {
    // Our turn in the action phase: the menu's "Play project card" lists exactly the playable cards, with costs.
    // Here the server offers Trees (which the model would hold back: it needs -4 C) and Sponsors at 3 M€ (the
    // model knows no discount), and does not offer Research (which the model sees nothing against).
    const view = gen3View({phase: 'action'}) as ReturnType<typeof gen3View> & {waitingFor?: unknown};
    view.cardsInHand = [{name: 'Trees', calculatedCost: 13}, {name: 'Sponsors', calculatedCost: 3}, {name: 'Research', calculatedCost: 11}] as never;
    view.waitingFor = {type: 'or', title: 'Take your first action', options: [
      {type: 'projectCard', title: 'Play project card', cards: [{name: 'Trees', calculatedCost: 13}, {name: 'Sponsors', calculatedCost: 3}]},
      {type: 'option', title: 'Pass for this generation'}]};
    const [trees, sponsors, research] = V.handLines(view);
    expect(trees).toMatchObject({playable: true, gaps: [], verdict: 'server'});
    expect(trees!.line).toMatch(/^Trees: worth ~\d+ now \(.*\) vs cost 13: \+\d+ \| conf \w+ \| playable$/);
    // +2 M€ production at 5.6 phases left (M = 5.4725 + 0.6 x 1.520875 = 6.385, m = 1.15^3.6 = 1.6539: 3.861 each)
    // + Earth tag 1 = 8.72, against the server's 3.
    expect(sponsors!.value.costParts).toEqual({play: 3, buy: 0});
    near(sponsors!.value.net, 8.72 - 3);
    expect(sponsors!.line).toBe('Sponsors: worth ~9 now (prod 8, tags 1) vs cost 3: +6 | conf high | playable');
    expect(research).toMatchObject({playable: false, verdict: 'server'});
    expect(research!.gaps).toEqual(['not playable now (the server does not offer it; reason not known to the model)']);
    // A disabled entry is not playable either.
    view.waitingFor = {type: 'or', title: 'Take your first action', options: [
      {type: 'projectCard', title: 'Play project card', cards: [{name: 'Sponsors', calculatedCost: 3, isDisabled: true}]},
      {type: 'option', title: 'Pass for this generation'}]};
    expect(V.handLines(view)[1]).toMatchObject({playable: false, verdict: 'server'});
    // An action menu with no "Play project card" at all: nothing is playable. Trees keeps the model's reason.
    view.waitingFor = {type: 'or', title: 'Take your next action', options: [{type: 'option', title: 'Pass for this generation'}]};
    expect(V.handLines(view).map((r) => r.playable)).toEqual([false, false, false]);
    expect(V.handLines(view)[0]!.gaps).toEqual(['needs temperature -4, now -28']);
    // No menu (draft, research, someone else's turn): the model's own reading, marked as one.
    delete view.waitingFor;
    const estimate = V.handLines(view);
    expect(estimate.map((r) => r.verdict)).toEqual(['estimate', 'estimate', 'estimate']);
    expect(estimate[0]).toMatchObject({playable: false, gaps: ['needs temperature -4, now -28']});
    expect(estimate[2]!.line).toMatch(/\| playable \(estimate\)$/);
  });

  it('builds any player\'s context from the public part of the view', () => {
    const black = V.contextFor(gen3View(), 'black');
    expect(black).toMatchObject({color: 'black', hand: [], handSize: 4});
    expect(black.tags).toMatchObject({space: 6, science: 2, power: 2, venus: 2, jovian: 1, event: 1});
    // Space Lanes: 2 M€ off Jovian, Earth and Venus tags.
    expect(black.discounts).toEqual({all: 0, byTag: {jovian: 2, earth: 2, venus: 2}, requirement: 0});
    expect(black.ma.milestones.map((m: {name: string}) => m.name)).toEqual(['Tactician', 'Architect']);
    expect(black.ma.milestones[1]).toMatchObject({threshold: 3, need: 3, tags: ['city']});
    expect(() => V.contextFor(gen3View(), 'purple')).toThrow('no player with color purple');
  });

  // The audit's costliest draft: Claude kept Bushes and passed Stratopolis to black, who could play it that turn
  // and scored 5 VP of floaters on it; the next pack gave black Stratospheric Expedition.
  it('recorded game: the generation-3 draft shows what the pack is worth to the receiver', () => {
    const [bushes, stratopolis] = V.draftLines(gen3View(), ['Bushes', 'Stratopolis'], 'black');
    expect(stratopolis!.gaps).toEqual(['needs 2 science, have 1']);
    expect(stratopolis!.playable).toBe(false);
    expect(stratopolis!.them!.net).toBeGreaterThan(stratopolis!.us.net + 10);
    expect(stratopolis!.reasons).toEqual(['hosts their floaters (Dirigibles)']);
    expect(stratopolis!.line).toMatch(/^Stratopolis: us \+\d+ \(worth ~\d+ vs 22\+3\), needs 2 science, have 1 \| black \+\d+: hosts their floaters \(Dirigibles\) !!$/);
    // The receiver is named only when the card matters to them; the number is in the entry either way.
    expect(bushes!.line).toMatch(/^Bushes: us \+\d+ \(worth ~\d+ vs 10\+3\), needs temperature -10, now -28$/);
    expect(bushes!.them!.net).toBeLessThan(8);
    const [expedition] = V.draftLines(gen3View(), ['Stratospheric Expedition'], 'black');
    expect(expedition!.line).toContain('!!');
    // No receiver: our side only.
    expect(V.draftLines(gen3View(), ['Bushes'])[0]!.line).not.toContain('|');
  });

  it('lists the hand with what each card is worth now and what stops it being played', () => {
    const [trees, sponsors] = V.handLines(gen3View(), {heldSince: {Trees: 1}});
    expect(trees).toMatchObject({name: 'Trees', playable: false, gaps: ['needs temperature -4, now -28']});
    expect(trees!.line).toMatch(/^Trees: worth ~\d+ in ~\d gen \(.*\) vs cost 13: [+-]\d+ \| conf med \| needs temperature -4, now -28 \(estimate\) \| held 2 gen$/);
    expect(sponsors!.line).toBe('Sponsors: worth ~9 now (prod 8, tags 1) vs cost 6: +3 | conf high | playable (estimate)');
    // Cash: 30 M€ and 2 titanium (3 each) pay for a 36 M€ space card; without the titanium it is 3 short.
    const poor = gen3View();
    poor.cardsInHand = [{name: 'Giant Ice Asteroid'}];
    expect(V.handLines(poor)[0]!.gaps).toEqual([]);
    (poor.thisPlayer as {titanium: number}).titanium = 1;
    expect(V.handLines(poor)[0]!.gaps).toEqual(['costs 36, cash 33']);
  });

  it('credits a card that completes a milestone or passes an award leader', () => {
    // V. Electrician needs 4 power tags; the player has 3 and one of three milestones is unclaimed. Power Plant
    // (power and building tags, +1 energy production toward a trade fee): 11.871 + tags 1 + (5 VP x 5.1879 - 8 M€)
    // x 0.6 = 23.64.
    const ma = {milestonesLeft: 1, awardsLeft: 3, awards: [], milestones: [{name: 'V. Electrician', score: 3, threshold: 4, need: 1, claimable: false}]};
    const v = V.valueCard('Power Plant', {...early(), ma});
    near(v.value, 23.64);
    expect(v.reasons).toEqual(['completes V. Electrician 4/4']);
    // Two short: one tag leaves it one short, a quarter of the prize (2.69); the card alone is 11.871 + 1 = 12.87.
    const short = V.valueCard('Power Plant', {...early(), ma: {...ma, milestones: [{...ma.milestones[0], score: 2, need: 2}]}});
    near(short.value, 12.87 + 2.69);
    expect(short.reasons).toEqual(['one short of V. Electrician 3/4']);
    // All three claimed: nothing.
    near(V.valueCard('Power Plant', {...early(), ma: {...ma, milestonesLeft: 0}}).value, 12.87);
    // A funded Scientist award, level with the leader at 2: Research's two science tags take the lead,
    // 3 VP x 5.1879 x 0.7 = 10.89.
    const award = {milestonesLeft: 0, awardsLeft: 2, milestones: [], awards: [{name: 'Scientist', score: 2, lead: 2, rank: 1, funded: true, tags: ['science']}]};
    const research = V.valueCard('Research', {...early(), ma: award});
    near(research.value, 19.59 + 10.89);
    expect(research.reasons).toEqual(['takes the lead in Scientist 4 to 2']);
  });

  it('tells a pass guard whether an unused action is worth taking', () => {
    const cash = {megacredits: 30, steel: 0, titanium: 1, plants: 0, energy: 0, heat: 0};
    expect(V.valueAction('Underground Detonations', {...early(), stock: cash})).toMatchObject({usable: true, worth: false});
    expect(V.valueAction('Security Fleet', {...early(), stock: cash})).toMatchObject({usable: true, worth: true});
    expect(V.valueAction('Security Fleet', early())).toMatchObject({usable: false, worth: false});
  });

  it('has a hand rating for every custom card of the friends\' expansions, and values every card to a finite number', () => {
    const friends = Object.entries(effects).filter(([, c]) => V.FRIENDS_MODULES.includes(c.module));
    const unrated = friends.filter(([name, c]) => c.customLevel === 'effect' && overrides[name] === undefined).map(([name]) => name);
    expect(unrated).toEqual([]);
    for (const ctx of [V.neutralContext({generation: 2}), V.neutralContext({gensLeft: 2}), V.neutralContext({gensLeft: 0})]) {
      for (const [name, c] of friends) {
        const v = V.valueCard(name, ctx);
        expect(Number.isFinite(v.value) && Number.isFinite(v.net), `${name} at ${ctx.gensLeft}`).toBe(true);
        if (c.customLevel === 'effect' && !v.note.startsWith('unplayable')) expect(v.confidence, name).not.toBe('high');
      }
    }
  });

  it('counts how often an action gets used by what it is for and whether a use costs anything', () => {
    // Penguins: add an animal, 1 VP each, free. Used 0.95 when played, 0.96 in each of the 8 later generations;
    // every VP is 12 at the end: (0.95 x 12 + 0.96 x 96) / 2.313061 = 44.77, plus the animal tag 0.5. And the
    // animals later feeders and colonies send a scoring host, half credited (measured 2026-12-28: 0.53 and 0.35
    // a generation over 61 hosts): (0.27 + 0.17) x 8.5 generations x 12 / 2.313061 = 19.40. 64.67 in all.
    near(V.valueCard('Penguins', early(), {ignoreRequirements: true}).value, 64.67);
    // GHG Producing Bacteria: add a microbe, or 2 microbes for a temperature step, so a use is a third of a step:
    // (12 + M(i)) / 3 in final-generation M€ with i phases left, times the steps expected then (0.2346 at 0, 1
    // from 1 on). Free, raises a track: 0.95 when played (i = 8: 22.7537), 0.75 later (i = 0..7: 2.8148 + 13 + 14
    // + 15 + 16.15 + 17.4725 + 18.9934 + 20.7424 = 118.1731). (0.75 x 118.1731 + 0.95 x 22.7537) / 3 / 2.313061
    // = 15.887. It turns microbes into steps, so it is also credited 0.2 microbes a generation from other cards
    // and colonies: 0.2 x (118.1731 + 22.7537) / 3 / 2.313061 = 4.062. Science and microbe tags 2.5.
    near(V.valueCard('GHG Producing Bacteria', early(), {ignoreRequirements: true}).value, 22.45);
    // Once the track has closed a microbe on it is worth nothing: nothing is credited for adding one.
    const closed = V.makeContext({generation: 8, gensLeft: 1, globals: {temperature: 8, oxygen: 10, oceans: 7, venus: 10}});
    near(V.valueAction('GHG Producing Bacteria', closed).net, 0);
  });

  it('credits a scoring host with what later feeders and colonies send it, and with feeders in hand', () => {
    // From the league record (claude-lab/FLOW.md, 2026-12-28): hosts realised 1.68 times their prediction counting
    // every VP on them, because the model credited a resource only to the card that sent it. Half the measured
    // inflow is credited now. A wrong answer this still passes: any split of 0.44 between feeders and colonies
    // other than 0.27 / 0.17 is caught only by the no-colonies line.
    const f = (ctx: Parameters<typeof V.valueCard>[1]) => V.valueCard('Penguins', ctx, {ignoreRequirements: true}).value;
    // Without colonies in the game only the feeder part: 0.27 x 8.5 x 12 / 2.313061 = 11.91 over 45.27.
    near(f({...early(), colonies: false}), 57.18);
    // Imported Nitrogen in hand adds 2 animals to any card: half of 2 VP at 5.188 = 5.19 more.
    near(f({...early(), hand: ['Imported Nitrogen']}), 69.86);
    // With a host scoring animals as well already in play (Fish), later animals go there: no inflow, as before.
    near(f({...early(), tableau: ['Fish']}), 45.27);
  });

  it('lets the holder of an action that spends energy build the energy to pay for it', () => {
    // Physics Complex (6 energy for a science resource worth 2 VP) at energy production 3. Holders of such cards
    // added 0.49 energy production a generation after playing them (n 19, 2026-12-28); Physics Complex holders
    // went from 3.3 to 5.8 and used it in 0.89 of later generations. With production frozen at 3 every use runs
    // at half (20.8 in all); with the growth the first use is at 0.5, rising to 1 by two phases left: 35.1.
    const ctx = {...early(), production: {...(early().production as object), energy: 3}};
    near(V.valueCard('Physics Complex', ctx).value, 35.1);
    const saved = V.WEIGHTS.spendProdGrowthPerGen;
    try {
      V.WEIGHTS.spendProdGrowthPerGen = {};
      near(V.valueCard('Physics Complex', ctx).value, 20.8);
    } finally {
      V.WEIGHTS.spendProdGrowthPerGen = saved;
    }
  });

  it('credits milestones and awards only where the score is a plain count of what the card adds', () => {
    expect([Object.keys(V.MA_RULES.milestones).length, Object.keys(V.MA_RULES.awards).length]).toEqual([40, 33]);
    for (const name of ['T. Collector', 'Diversifier', 'Planetologist', 'Landshaper', 'Specialist', 'Trader']) expect(V.MA_RULES.milestones[name], name).toBeUndefined();
    for (const name of ['Curator', 'Collector']) expect(V.MA_RULES.awards[name], name).toBeUndefined();
    // A view at T. Collector 2 of 3 (it counts sets of a green, a blue and a red card): no card completes it.
    const at = (name: string, score: number) => {
      const view = gen3View();
      view.game.milestones = [{name, scores: view.players.map((p) => ({color: p.color, score, claimable: false}))}];
      view.game.awards = [];
      return view;
    };
    const collector = V.contextFromView(at('T. Collector', 2));
    expect(collector.ma.milestones[0]).toMatchObject({name: 'T. Collector', score: 2, threshold: 3, need: 1});
    for (const card of ['Sponsors', 'Research Outpost', 'Business Contacts']) {
      const v = V.valueCard(card, collector);
      expect(v.parts.find((p) => p.what === 'M&A'), card).toBeUndefined();
      expect(v.reasons, card).toEqual([]);
    }
    expect(V.draftLines(at('T. Collector', 2), ['Sponsors'])[0]!.line).not.toContain('T. Collector');
    // Tycoon is a plain count of green and blue cards: at 14 of 15 a green card completes it, an event does not.
    // 5.626 phases left: VP 12 / 1.15^3.626 = 7.2292, so (5 x 7.2292 - 8) x 0.6 = 16.89.
    const tycoon = V.contextFromView(at('Tycoon', 14));
    const sponsors = V.valueCard('Sponsors', tycoon);
    near(sponsors.parts.find((p) => p.what === 'M&A')!.value, 16.89);
    expect(sponsors.reasons).toEqual(['completes Tycoon 15/15']);
    expect(V.valueCard('Business Contacts', tycoon).reasons).toEqual([]);
    // Legend counts the event pile: the event completes it, the green card does not.
    expect(V.valueCard('Business Contacts', V.contextFromView(at('Legend', 4))).reasons).toEqual(['completes Legend 5/5']);
    expect(V.valueCard('Sponsors', V.contextFromView(at('Legend', 4))).reasons).toEqual([]);
    // Hydrologist counts oceans placed: Lake Marineris places 2, from 2 of 4.
    expect(V.valueCard('Lake Marineris', V.contextFromView(at('Hydrologist', 2)), {ignoreRequirements: true}).reasons).toEqual(['completes Hydrologist 4/4']);
  });

  it('ranks the engine cards high early and the points cards high late', () => {
    const project = Object.entries(effects).filter(([, c]) => V.FRIENDS_MODULES.includes(c.module) && ['automated', 'active', 'event'].includes(c.type));
    const rank = (ctx: Ctx) => {
      const order = project.map(([name]) => ({name, net: V.valueCard(name, ctx).net})).sort((a, b) => b.net - a.net).map((r) => r.name);
      return (name: string) => order.indexOf(name) + 1;
    };
    const early2 = rank(V.neutralContext({generation: 2})), late2 = rank(V.neutralContext({gensLeft: 2}));
    for (const name of ['Earth Catapult', 'Research Outpost', 'Advanced Alloys']) expect(early2(name), name).toBeLessThanOrEqual(40);
    // A seat with no energy production in a game with colonies: four energy sources (Giant Space Mirror, Geothermal
    // Power, Peroxide Power, Nuclear Power) rank above Mars University since the trade-fee premium (2026-12-28).
    expect(early2('Mars University')).toBeLessThanOrEqual(45);
    for (const name of ['Giant Space Mirror', 'Geothermal Power']) expect(early2(name), name).toBeLessThanOrEqual(40);
    // Immigrant City is a good card at this table (7 plays realized 30.9 M€ for 16), but not an engine card.
    for (const name of ['Earth Catapult', 'Research Outpost']) expect(early2('Immigrant City')).toBeGreaterThan(early2(name));
    expect(early2('Underground Detonations')).toBeGreaterThan(300);
    for (const name of ['Lake Marineris', 'Advanced Ecosystems', 'Magnetic Shield', 'Immigration Shuttles']) expect(late2(name), name).toBeLessThanOrEqual(40);
    for (const name of ['Earth Catapult', 'Advanced Alloys', 'Sponsors', 'Soletta']) expect(late2(name), name).toBeGreaterThan(early2(name));
  });
});
