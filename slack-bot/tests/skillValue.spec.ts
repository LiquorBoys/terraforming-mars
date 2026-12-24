import {createRequire} from 'node:module';
import {afterEach, describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the module the way the driver does.
type Part = {what: string; value: number};
type Valuation = {value: number; cost: number; net: number; parts: Array<Part>; confidence: string; note: string;
  costParts?: {play: number; buy: number}; usable?: boolean};
type Ctx = Record<string, unknown> & {gensLeft: number; hand: Array<string>; tableau: Array<string>};
type Units = Record<string, number>;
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
  contextFromView: (view: unknown) => Ctx & Record<string, any>;
  setOverrides: (o: unknown) => void;
  FRIENDS_MODULES: Array<string>;
};
const effects = require_('../claude-skill/terraforming-mars/references/card-effects.json') as
  Record<string, {module: string; type: string; customLevel: string}>;
const overrides = require_('../claude-skill/terraforming-mars/references/card-overrides.json') as Record<string, {v8: number; reason: string}>;

// Every expected number below was worked by hand from the default weights, not read off the code:
//   m(j) = 1.15^max(0, j-2): m0..m8 = 1, 1, 1, 1.15, 1.3225, 1.520875, 1.749006, 2.011357, 2.313061
//   M(j) = m0 + ... + m(j-1): M2 = 2, M5 = 5.4725, M7 = 8.742381, M8 = 10.753738
//   VP = 12 / m, M€ production = M / m, TR = VP + M€ production
//     8 phases left: VP 5.1879, production 4.6491, TR 9.8370
//     5 phases left: VP 7.8902, production 3.5982, TR 11.4884
//     2 phases left: VP 12, production 2, TR 14          0 left: VP 12, production 0, TR 12
//   "per generation from now" = 0.5 + M€ production: 5.1491 at 8, 2.5 at 2
// A value is rounded to 0.1 by the module, so pins are compared within 0.06.
const near = (actual: number, expected: number) => expect(Math.abs(actual - expected), `${actual} vs ${expected}`).toBeLessThanOrEqual(0.06);

/** Generation 2, 8 production phases left, 4 players, nothing on the table, 1 steel, titanium and energy production. */
const early = () => V.makeContext({generation: 2, gensLeft: 8, players: 4, production: {steel: 1, titanium: 1, energy: 1}});
/** Generation 8, 2 phases left: temperature 0 (4 steps left), oxygen 11 (3), oceans 7 (2); 3 science and 1 Jovian tag. */
const late = () => V.makeContext({generation: 8, gensLeft: 2, players: 4, tags: {science: 3, jovian: 1},
  production: {megacredits: 14, steel: 3, titanium: 2, plants: 4, energy: 3, heat: 6},
  globals: {temperature: 0, oxygen: 11, oceans: 7, venus: 16}});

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
    // track is open; the track is expected to run out when 20% of the game remains, so chance = 0 at i=0, 0.352 at
    // i=1 (0.528 steps expected / 1.5), 1 from i=2. Heat x m(i): 0, 0.4861, 1.4875, 1.5938, 1.7159, 1.8564, 2.0180,
    // 2.2039 = 11.3616; / m(8) = 4.912. Energy is next generation's heat plus 0.6 a generation:
    // (9.1577 + 0.6 x 10.7537) / 2.313061 = 6.749.
    const u = V.unitValues(early(), 8);
    expect(u.heatProd).toBeCloseTo(4.912, 2);
    expect(u.energyProd).toBeCloseTo(6.749, 2);
    // A plant: greenery (VP 5.1879 + TR 9.8370 + 1.5 bonus) / 8 x 0.9.
    expect(u.plants).toBeCloseTo(1.8591, 3);
  });

  // [card, early value, early cost, late value, late cost]; net is value - cost. The arithmetic is beside each.
  for (const run of [
    // +2 M€ production, Earth tag (1, x0.75 late: tags fade over the last 4 phases). 2 x 4.6491 + 1; 2 x 2 + 0.75.
    {card: 'Sponsors', early: 10.30, late: 4.75, cost: 9},
    // +3 M€ production, Earth tag. 13.947 + 1; 6 + 0.75.
    {card: 'Acquired Company', early: 14.95, late: 6.75, cost: 13},
    // Draw 2 (3.5 each), 1 VP, two science tags (2 each). 7 + 5.188 + 4; 7 + 12 + 3.
    {card: 'Research', early: 16.19, late: 22, cost: 14},
    // 1 VP, science and space tags (2 + 0.5). 5.188 + 2.5; 12 + 1.875.
    {card: 'Trans-Neptune Probe', early: 7.69, late: 13.88, cost: 9},
    // 2 M€ off every card, 3 cards a generation, 2 VP, Earth tag. 6 x 5.1491 + 10.376 + 1; 6 x 2.5 + 24 + 0.75.
    {card: 'Earth Catapult', early: 42.27, late: 39.75, cost: 26},
    // 2 temperature steps and 2 oceans (4 TR), 2 x 2.5 ocean bonus, up to 6 plants off one of 3 opponents (x0.7 / 3).
    // 39.348 + 5 + 6 x 1.8591 x 0.7 / 3; late 56 + 5 + 6 x 3.09375 x 0.7 / 3 (plant = (12 + 14 + 1.5) / 8 x 0.9).
    {card: 'Giant Ice Asteroid', early: 46.95, late: 65.33, cost: 39},
    // Steel and titanium worth 1 more. Expected production: steel 2 (typical; player has 1, 8 phases to grow), titanium
    // 1.5, plus 0.5 a generation each from bonuses: 0.8 x 2.5 x 5.1491 + 0.9 x 2 x 5.1491 + science tag 2.
    // Late (steel 3, titanium 2): 0.8 x 3.5 x 2.5 + 0.9 x 2.5 x 2.5 + 1.5.
    {card: 'Advanced Alloys', early: 21.57, late: 14.13, cost: 12},
    // City (2.2 VP early, 1.7 with 2 phases left, + 2 bonus), 1 M€ off 3 cards a generation, science/city/building tags.
    // (2.2 x 5.1879 + 2) + 3 x 5.1491 + 3; (1.7 x 12 + 2) + 7.5 + 2.25.
    {card: 'Research Outpost', early: 31.86, late: 32.15, cost: 21},
    // +2 titanium production (2.7 each x 4.6491), +2 M€ production, 1 VP per Jovian tag: own 1 + 0.35 a generation.
    // 25.105 + 9.298 + 3.8 x 5.1879 + 2; late (1 Jovian held): 10.8 + 4 + 2.7 x 12 + 1.5.
    {card: 'Io Mining Industries', early: 56.12, late: 48.7, cost: 44},
    // Action: 1 titanium (2.7) for 1 VP, once a generation; this generation's use is certain, later ones 0.85.
    // [(12 - 2.7 x 2.313061) + 0.85 x (8 x 12 - 2.7 x 10.753738)] / 2.313061 + 0.5; late 9.3 + 0.85 x 18.6 + 0.375.
    {card: 'Security Fleet', early: 27.60, late: 25.49, cost: 15},
    // +7 heat production, space tag. 7 x 4.912 + 0.5; late heat production 1.9479 (chance 0.444 then 1): 13.635 + 0.375.
    {card: 'Soletta', early: 34.88, late: 14.01, cost: 38},
    // City 13.413, -1 energy (6.749) +3 M€ production (13.947), 3 plants (5.577), 1 VP, city and building tags.
    // Late: oxygen 11 is past its maximum of 7, so it can never be played.
    {card: 'Domed Crater', early: 32.38, late: 0, cost: 27},
    // Look at 4, keep 2: 2 x (3.5 + 0.75 x 2 / 2). An event's tags do not stay.
    {card: 'Business Contacts', early: 8.5, late: 8.5, cost: 10},
    // +3 M€ production, 2 VP, Jovian and space tags. 13.947 + 10.376 + 2; 6 + 24 + 1.5.
    {card: 'Callisto Penal Mines', early: 26.32, late: 31.5, cost: 27},
    // Needs 0 C. Late: 2 oceans (2 left) 28 + 5, 2 VP 24. Early: 15 steps away at 19 / 8 / 0.8 = 2.969 a generation
    // = 5.0526 generations, so played with 2.9474 left: m = 1.14158, VP 10.5118, TR 13.0937, worth 52.211 then;
    // x (1.14158 / 2.313061) x 0.9^5.0526 = 0.28982 -> 15.131, plus the 18 M€ cost not paid now x 0.71018 = 12.783.
    {card: 'Lake Marineris', early: 27.92, late: 57, cost: 21},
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
    expect(V.valueLine('Lake Marineris', ctx)).toBe('worth ~28 in ~5 gen (TR 8, VP 6, tiles 1) vs cost 18+3: +7 | conf med');
  });

  it('counts what the tableau pays for the tags played', () => {
    // Point Luna draws a card (3.5) for an Earth tag: Sponsors' tags go from 1 to 4.5.
    const luna = V.valueCard('Sponsors', {...early(), tableau: ['Point Luna']});
    near(luna.parts.find((p) => p.what === 'tags')!.value, 4.5);
    // Io Mining Industries scores 1 VP per Jovian tag: Callisto Penal Mines' Jovian tag is worth a VP more (5.188).
    const io = V.valueCard('Callisto Penal Mines', {...early(), tableau: ['Io Mining Industries']});
    near(io.value, 26.32 + 5.19);
    // A held card that needs science is brought closer by a science tag: 2 M€ per tag, here both of Research's.
    const unlock = V.valueCard('Research', {...early(), hand: ['AI Central']}, {buy: true});
    near(unlock.value, 16.19 + 4);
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
    // Underground Detonations: 10 M€ for 2 heat production. 2 x 4.912 early; 2 x 1.9479 with 2 phases left.
    const e = V.valueAction('Underground Detonations', {...early(), stock: {megacredits: 30, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}});
    near(e.value, 9.82);
    expect(e.cost).toBe(10);
    near(e.net, -0.18);
    expect(e.usable).toBe(true);
    const l = V.valueAction('Underground Detonations', late());
    near(l.value, 3.90);
    near(l.net, -6.10);
    expect(l.usable).toBe(false); // the late context holds no cash
    // Equatorial Magnetizer late: -1 energy production (0.6 + 1.1667 = 1.7667) for 1 TR (14).
    near(V.valueAction('Equatorial Magnetizer', late()).net, 12.23);
    // Security Fleet early: 1 VP (5.188) for 1 titanium (2.7); not usable without titanium.
    const fleet = V.valueAction('Security Fleet', {...early(), stock: {megacredits: 0, steel: 0, titanium: 1, plants: 0, energy: 0, heat: 0}});
    near(fleet.net, 2.49);
    expect(fleet.usable).toBe(true);
    expect(V.valueAction('Security Fleet', early()).usable).toBe(false);
    expect(V.valueAction('Sponsors', early())).toMatchObject({net: 0, note: 'no action', usable: false});
  });

  it('prices a two-step action by its cycle', () => {
    // Icy Impactors: 10 M€ for 2 asteroids, or 1 asteroid for an ocean (TR 9.837 + 2.5 bonus = 12.337 early).
    // An asteroid is worth (12.337 + 10) / (1 + 2) = 7.446, so either option nets 2 x 7.446 - 10 = 4.89 a use.
    const ctx = {...early(), stock: {megacredits: 30, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}, cardResources: {'Icy Impactors': 1}};
    near(V.valueAction('Icy Impactors', ctx).net, 4.89);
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
    // Heat production is worth 4.855 with 7 left, so the action (2 steps for 10 M€) never pays: the card is worth
    // its building tag, 0.5, against 6 + 3.
    const detonations = V.valueCard('Underground Detonations', gen1);
    near(detonations.value, 0.5);
    near(detonations.net, -8.5);
    near(V.valueAction('Underground Detonations', gen1).net, -0.29);
    // Start of generation 5 as recorded (-20 C, 4% oxygen, 5 oceans), 3 phases left: heat production 3.1413, so
    // a use is 6.28 for 10. It was right not to use it; the mistake was the purchase.
    const gen5 = V.makeContext({generation: 5, gensLeft: 3, players: 5, globals: {temperature: -20, oxygen: 4, oceans: 5, venus: 8}});
    near(V.valueAction('Underground Detonations', gen5).net, -3.72);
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
    // Effect plus extra: city 13.413, -1 energy 6.749, -1 M€ production 4.649, extra 18, city and building tags 1.
    near(V.valueCard('Immigrant City', early()).value, 21.01);
    // A custom card with no entry is valued on what the data shows and marked low confidence.
    V.setOverrides({});
    expect(V.valueCard('Mars University', early())).toMatchObject({confidence: 'low', note: 'not modelled: custom effects'});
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

  it('ranks the engine cards high early and the points cards high late', () => {
    const project = Object.entries(effects).filter(([, c]) => V.FRIENDS_MODULES.includes(c.module) && ['automated', 'active', 'event'].includes(c.type));
    const rank = (ctx: Ctx) => {
      const order = project.map(([name]) => ({name, net: V.valueCard(name, ctx).net})).sort((a, b) => b.net - a.net).map((r) => r.name);
      return (name: string) => order.indexOf(name) + 1;
    };
    const early2 = rank(V.neutralContext({generation: 2})), late2 = rank(V.neutralContext({gensLeft: 2}));
    for (const name of ['Earth Catapult', 'Research Outpost', 'Advanced Alloys', 'Mars University']) expect(early2(name), name).toBeLessThanOrEqual(40);
    expect(early2('Immigrant City')).toBeGreaterThan(40);
    expect(early2('Underground Detonations')).toBeGreaterThan(300);
    for (const name of ['Lake Marineris', 'Advanced Ecosystems', 'Magnetic Shield', 'Immigration Shuttles']) expect(late2(name), name).toBeLessThanOrEqual(40);
    for (const name of ['Earth Catapult', 'Advanced Alloys', 'Sponsors', 'Soletta']) expect(late2(name), name).toBeGreaterThan(early2(name));
  });
});
