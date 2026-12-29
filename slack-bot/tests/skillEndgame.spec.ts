import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the module the way the driver does.
type Cost = {megacredits: number; steel: number; titanium: number; heat: number; plants: number; energy: number};
type Option = {id: string; what: string; cost: Cost; vp: number; tr: number; rivalVp?: number; sideEffects: Array<string>; constraints: Array<string>; sure: boolean};
type Step = {id: string; what: string; pay: Partial<Cost> & {sold?: number}; vp: number; tr: number; notes: Array<string>; cards?: Array<string>};
type Solved = {plan: Array<Step>; vp: number; net: number; left: Cost & {cards: Array<string>}; marginal?: {what: string; perVp: number};
  skipped: Array<{what: string; why: string}>; assumes: Array<string>; exact: boolean; last: boolean};
type Award = {name: string; price: number; slotsLeft: number; mine: number; rivals: Record<string, number>; lead: number; verdict: 'fund' | 'wait' | 'never'; why: string; assumes: string};
type Card = {name: string; tags?: Array<string>; cost: number; type?: string; victoryPoints?: unknown; requirements?: Array<Record<string, unknown>>};
type Opts = {last?: boolean; immediate?: number; sell?: boolean};
type View = {game: Record<string, any>; thisPlayer: Record<string, any>; players: Array<Record<string, any>>; cardsInHand: Array<{name: string; calculatedCost: number}>; waitingFor?: unknown};
type Db = Map<string, Card>;
type Effects = Record<string, unknown> | undefined;
const E = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/endgame.js') as {
  options: (view: View, db: Db, effects: Effects, opts?: Opts) => Array<Option>;
  solve: (view: View, db: Db, effects: Effects, opts?: Opts) => Solved;
  lookahead: (view: View, db: Db, effects: Effects, opts?: Opts) => {best: 'spend' | 'bank'; spend: {total: number}; bank: {total: number};
    items: Array<{id: string; verdict: string; totalNow: number; totalLater: number}>; production: Array<{card: string; megacredits: number; payback: number}>};
  endgameText: (view: View, db: Db, effects: Effects, opts?: Opts) => string;
  priceOfVp: (view: View) => number;
  stillBuyable: (view: View, db: Db, effects: Effects) => Array<string>;
  sellWarnings: (view: View, names: Array<string>, db: Db, effects: Effects) => Array<string>;
  awardVp: (view: View) => Array<Award>;
  awardText: (view: View) => string;
  awardPlaces: (scores: Array<{color: string; score: number}>, me: string) => {mine: number; rivals: Record<string, number>};
  stage: (view: View) => {stage: 'last' | 'penultimate' | 'earlier'; left: number};
  loadEffects: () => Effects;
  slots: (view: View) => {greenery: Array<{id: string}>; city: Array<{id: string}>};
};

const CITY = 2;
type Tile = [id: string, tileType: number, color?: string];
/** The 61 Mars spaces as the server sends them (no coordinates), all plain land, with `tiles` placed. */
function spaces(tiles: Array<Tile> = []): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  for (let n = 3; n < 64; n++) {
    const id = String(n).padStart(2, '0'), tile = tiles.find((t) => t[0] === id);
    out.push({id, spaceType: 'land', bonus: [], ...(tile ? {tileType: tile[1], color: tile[2]} : {})});
  }
  return out;
}

type Setup = {game?: Record<string, unknown>; me?: Record<string, unknown>; red?: Record<string, unknown>; hand?: Array<[name: string, cost: number]>;
  tiles?: Array<Tile>; menu?: {playable?: Array<string>; sp?: Record<string, number | 'disabled'>}};
const SEAT = {megacredits: 0, megacreditProduction: 0, steel: 0, steelProduction: 0, steelValue: 2, titanium: 0, titaniumProduction: 0, titaniumValue: 3,
  plants: 0, plantProduction: 0, energy: 0, energyProduction: 0, heat: 0, heatProduction: 0, terraformRating: 20, tags: {}, tableau: [],
  citiesCount: 0, coloniesCount: 0, fleetSize: 1, tradesThisGeneration: 0, actionsThisGeneration: [], actionsTakenThisRound: 0};
/**
 * A view fragment for orange against red and blue. Unless `setup.game` says otherwise every track is at its
 * maximum (temperature 8, oxygen 14, oceans 9, Venus 30), so nothing yields TR and it is the last generation.
 * With `setup.menu` the view carries the action menu, as it does on our turn.
 */
function view(setup: Setup = {}): View {
  const me = {...SEAT, color: 'orange', ...setup.me}, red = {...SEAT, color: 'red', ...setup.red}, blue = {...SEAT, color: 'blue'};
  const hand = (setup.hand ?? []).map(([name, calculatedCost]) => ({name, calculatedCost}));
  const v: View = {thisPlayer: me, players: [me, red, blue], cardsInHand: hand,
    game: {generation: 9, phase: 'action', temperature: 8, oxygenLevel: 14, oceans: 9, venusScaleLevel: 30, spaces: spaces(setup.tiles), milestones: [], awards: [],
      colonies: [], passedPlayers: [], gameOptions: {boardName: 'Tharsis', expansions: {venus: true}}, ...setup.game}};
  if (setup.menu) {
    const sp: Record<string, number | 'disabled'> = {'Asteroid:SP': 14, 'Aquifer': 18, 'Greenery': 23, 'City': 25, 'Air Scrapping': 15, ...setup.menu.sp};
    v.waitingFor = {type: 'or', title: 'Take your first action', options: [
      {type: 'projectCard', title: 'Play project card', paymentOptions: {heat: false}, cards: hand.map((c) => ({...c, isDisabled: !(setup.menu?.playable ?? []).includes(c.name)}))},
      {type: 'projectCard', title: 'Standard projects', cards: Object.entries(sp).map(([name, c]) => ({name, calculatedCost: c === 'disabled' ? 0 : c, isDisabled: c === 'disabled', standardProjectCanPayWith: {}}))},
      {type: 'option', title: 'Pass for this generation'}]};
  }
  return v;
}
const db = (...cards: Array<Card>): Db => new Map(cards.map((c) => [c.name, {type: 'automated', tags: [], requirements: [], ...c}]));
const ids = (r: Solved): Array<string> => r.plan.map((s) => s.id);
/** A record of card-effects.json for a card with no hand-written logic. */
const plain = (name: string, cost: number, onPlay: Record<string, unknown> | null, victoryPoints: number | null = null) =>
  ({name, type: 'automated', cost, tags: [], requirements: [], victoryPoints, resourceType: null, onPlay, action: null, hasAction: false, custom: false, customLevel: 'none'});

describe('the end-game conversion solver (skill script endgame.js)', () => {
  describe('standard projects and shared tracks', () => {
    // One temperature step and four oxygen steps remain. An asteroid is +1 TR once; a greenery is 1 VP + 1 TR.
    const game = {temperature: 6, oxygenLevel: 10};

    it('buys an asteroid and a greenery with 37 M€, not two asteroids for the one step that is left', () => {
      const r = E.solve(view({game, me: {megacredits: 37}}), db(), undefined);
      expect(ids(r)).toEqual(['sp:asteroid', 'sp:greenery']);
      expect(r.vp).toBe(3);
      expect(r.left.megacredits).toBe(0);
      expect(r.exact).toBe(true);
    });

    it('buys the greenery alone with 28 M€: a second asteroid would raise nothing', () => {
      const r = E.solve(view({game, me: {megacredits: 28}}), db(), undefined);
      expect(ids(r)).toEqual(['sp:greenery']);
      expect(r.vp).toBe(2);
      expect(r.left.megacredits).toBe(5);
    });

    it('prices an asteroid at 0 TR once the temperature is at its maximum', () => {
      const asteroid = E.options(view({me: {megacredits: 50}}), db(), undefined).find((o) => o.id === 'sp:asteroid');
      expect(asteroid).toMatchObject({tr: 0, vp: 0, cost: {megacredits: 14}});
    });

    for (const run of [
      {name: 'a rival holding 8 heat takes the last temperature step when it is not our turn', opts: {}, expected: {ids: [], vp: 0}},
      {name: 'the step is ours when we still have an action before the rival moves', opts: {immediate: 1}, expected: {ids: ['sp:asteroid'], vp: 1}},
    ] as const) {
      it(run.name, () => {
        const r = E.solve(view({game: {temperature: 6}, me: {megacredits: 14}, red: {heat: 8}}), db(), undefined, run.opts);
        expect(ids(r)).toEqual(run.expected.ids);
        expect(r.vp).toBe(run.expected.vp);
      });
    }

    it('gives the oxygen bonus step: the greenery that reaches 8% oxygen also raises the temperature', () => {
      const r = E.solve(view({game: {temperature: 6, oxygenLevel: 7}, me: {megacredits: 23}}), db(), undefined, {last: true});
      expect(ids(r)).toEqual(['sp:greenery']);
      expect(r.plan[0]).toMatchObject({vp: 1, tr: 2});
    });
  });

  describe('greenery placement', () => {
    // 33 touches 32 34 24 25 41 42. Our city is on 33, so a greenery on any of those scores 1 for the tile and 1 for the city.
    const tiles: Array<Tile> = [['33', CITY, 'orange']];

    it('converts plants next to our own city: 2 VP with oxygen at its maximum', () => {
      const r = E.solve(view({tiles, me: {plants: 8}}), db(), undefined);
      expect(ids(r)).toEqual(['conv:plants']);
      expect(r.plan[0]).toMatchObject({vp: 2, tr: 0, notes: ['greenery at 24 (+1 city)']});
    });

    it('adds the TR while oxygen is open', () => {
      const r = E.solve(view({tiles, game: {oxygenLevel: 13}, me: {plants: 8}}), db(), undefined);
      expect(r.plan[0]).toMatchObject({vp: 2, tr: 1});
      expect(r.vp).toBe(3);
    });

    for (const run of [
      {name: 'counts the greenery placed after the final production in the last generation', opts: {last: true}, expected: {ids: ['final:greenery'], vp: 1}},
      {name: 'does not count it when another generation follows', opts: {last: false}, expected: {ids: [], vp: 0}},
    ] as const) {
      it(run.name, () => {
        const r = E.solve(view({me: {plants: 5, plantProduction: 3}}), db(), undefined, run.opts);
        expect(ids(r)).toEqual(run.expected.ids);
        expect(r.vp).toBe(run.expected.vp);
      });
    }
  });

  describe('paying for cards', () => {
    const cards = db({name: 'X Works', tags: ['building'], cost: 14, victoryPoints: 1}, {name: 'Y Institute', tags: ['science'], cost: 14, victoryPoints: 2});
    const hand: Array<[string, number]> = [['X Works', 14], ['Y Institute', 14]];

    for (const run of [
      // 5 steel are worth 10 M€, but only on the building card: X costs 4 M€ + 5 steel, and Y stays out of reach.
      {megacredits: 10, expected: {ids: ['card:X Works'], vp: 1, pay: {megacredits: 4, steel: 5}, left: {megacredits: 6, steel: 0}}},
      // 14 M€ pay for Y (2 VP); the steel alone cannot then pay for X.
      {megacredits: 14, expected: {ids: ['card:Y Institute'], vp: 2, pay: {megacredits: 14, steel: 0}, left: {megacredits: 0, steel: 5}}},
      {megacredits: 18, expected: {ids: ['card:X Works', 'card:Y Institute'], vp: 3, pay: {megacredits: 4, steel: 5}, left: {megacredits: 0, steel: 0}}},
    ] as const) {
      it(`spends steel only on the building card ${JSON.stringify({megacredits: run.megacredits, steel: 5})}`, () => {
        const r = E.solve(view({me: {megacredits: run.megacredits, steel: 5}, hand}), cards, undefined);
        expect(ids(r)).toEqual(run.expected.ids);
        expect(r.vp).toBe(run.expected.vp);
        expect(r.plan[0]?.pay).toMatchObject(run.expected.pay);
        expect(r.left).toMatchObject(run.expected.left);
      });
    }

    it('counts a card without effects data for its static VP and marks it unsure', () => {
      const o = E.options(view({me: {megacredits: 18}, hand}), cards, undefined).find((x) => x.id === 'card:Y Institute');
      expect(o).toMatchObject({vp: 2, tr: 0, sure: false, cost: {megacredits: 14}});
    });

    it('sells a card that is not worth playing to reach a price, in the last generation only', () => {
      const dud = db({name: 'Dud', cost: 5});
      const v = view({game: {temperature: 6}, me: {megacredits: 13}, hand: [['Dud', 5]]});
      const last = E.solve(v, dud, undefined, {last: true, immediate: 1});
      expect(ids(last)).toEqual(['sell', 'sp:asteroid']);
      expect(last.plan[0]?.cards).toEqual(['Dud']);
      expect(last.left.megacredits).toBe(0);
      expect(ids(E.solve(v, dud, undefined, {last: false, immediate: 1}))).toEqual([]);
    });
  });

  describe('requirements inside the plan', () => {
    it('raises the temperature with heat first so that the card that needs it can be played', () => {
      const cards = db({name: 'T Farm', cost: 10, victoryPoints: 2, requirements: [{temperature: 8, count: 8}]});
      const r = E.solve(view({game: {temperature: 6}, me: {megacredits: 10, heat: 8}, hand: [['T Farm', 10]]}), cards, undefined);
      expect(ids(r)).toEqual(['conv:heat', 'card:T Farm']);
      expect(r.vp).toBe(3);
    });

    it('leaves the card out when nothing in reach meets its requirement', () => {
      const cards = db({name: 'T Farm', cost: 10, victoryPoints: 2, requirements: [{temperature: 8, count: 8}]});
      const r = E.solve(view({game: {temperature: 6}, me: {megacredits: 10}, hand: [['T Farm', 10]]}), cards, undefined);
      expect(ids(r)).toEqual([]);
      expect(r.skipped).toContainEqual(expect.objectContaining({what: 'T Farm', why: 'requirement not met'}));
    });

    it('plays the card with an oxygen ceiling before the greenery that would close it', () => {
      const cards = db({name: 'M Lichen', cost: 5, victoryPoints: 1, requirements: [{oxygen: 13, count: 13, max: true}]});
      const r = E.solve(view({game: {oxygenLevel: 13}, me: {megacredits: 5, plants: 8}, hand: [['M Lichen', 5]]}), cards, undefined);
      expect(ids(r)).toEqual(['card:M Lichen', 'conv:plants']);
      expect(r.vp).toBe(3);
    });

    for (const run of [
      {megacredits: 13, expected: {ids: ['card:S Lab', 'card:L Institute'], vp: 2}},
      {megacredits: 12, expected: {ids: [], vp: 0}},
    ] as const) {
      it(`plays a pointless science card only when it unlocks the one that scores ${JSON.stringify(run)}`, () => {
        const cards = db({name: 'S Lab', tags: ['science'], cost: 3}, {name: 'L Institute', cost: 10, victoryPoints: 2, requirements: [{tag: 'science', count: 3}]});
        const r = E.solve(view({me: {megacredits: run.megacredits, tags: {science: 2}}, hand: [['S Lab', 3], ['L Institute', 10]]}), cards, undefined);
        expect(ids(r)).toEqual(run.expected.ids);
        expect(r.vp).toBe(run.expected.vp);
      });
    }
  });

  /**
   * An action is usable only with what it consumes (src/server/behavior/Executor.ts canExecute): Erratic Fusion
   * Link, generation 11, the seat's own printed state when `endgame` planned "play Venus Magnetizer, action Venus
   * Magnetizer: +1 TR" with 0 energy production (transcript run-001, the call after "greenery 33").
   */
  describe('card actions and what they consume', () => {
    const fx = E.loadEffects() as Record<string, Record<string, unknown>>;
    const real = (...names: Array<string>): Db => new Map(names.map((n) => [n, {name: n, type: fx[n]!.type as string, cost: fx[n]!.cost as number,
      tags: fx[n]!.tags as Array<string>, requirements: fx[n]!.requirements as Array<Record<string, unknown>>, victoryPoints: fx[n]!.victoryPoints, hasAction: true} as Card]));
    const erratic = (energyProduction: number) => view({game: {generation: 11, temperature: 4, oxygenLevel: 11, venusScaleLevel: 26},
      me: {megacredits: 45, steel: 3, titanium: 1, plants: 1, heat: 2, energyProduction, terraformRating: 48, tags: {venus: 3, earth: 2, space: 4, jovian: 4},
        tableau: [{name: 'GHG Producing Bacteria', resources: 0}, {name: 'Red Ships'}], actionsThisGeneration: ['GHG Producing Bacteria']},
      hand: [['Venus Magnetizer', 7], ['Corroder Suits', 8], ['Project Inspection', 0]]});
    const cards = real('Venus Magnetizer', 'Corroder Suits', 'Project Inspection', 'GHG Producing Bacteria', 'Red Ships', 'Equatorial Magnetizer', 'Refugee Camps');

    it('does not plan Venus Magnetizer\'s action with 0 energy production (the recorded position)', () => {
      const r = E.solve(erratic(0), cards, fx, {last: true});
      expect(ids(r)).not.toContain('act:Venus Magnetizer');
      expect(ids(r)).not.toContain('card:Venus Magnetizer'); // +0 VP without its action
      // 45 M€ and a patent sold: two greenery projects, 2 VP + 2 TR (oxygen 11 to 13).
      expect(ids(r).filter((id) => id === 'sp:greenery')).toHaveLength(2);
      expect(r.vp).toBe(4);
    });

    it('plans it with 1 energy production: 7 M€ for the card, +1 TR from one Venus step (26 to 28)', () => {
      // 7 + asteroid 14 + greenery 23 = 44 of 45 M€ for 1 + 1 + 2 VP, against two greeneries for the same 4 and no M€ left.
      const r = E.solve(erratic(1), cards, fx, {last: true});
      expect([...ids(r)].sort()).toEqual(['act:Venus Magnetizer', 'card:Venus Magnetizer', 'sp:asteroid', 'sp:greenery']);
      expect(r.plan.find((s) => s.id === 'act:Venus Magnetizer')).toMatchObject({tr: 1});
      expect(r).toMatchObject({vp: 4});
      expect(r.left.megacredits).toBe(1);
    });

    it('lets two actions share one step of energy production only once', () => {
      // Equatorial Magnetizer: -1 energy production for +1 TR. Venus Magnetizer: -1 energy production for a Venus step.
      const v = view({game: {venusScaleLevel: 26}, me: {energyProduction: 1, tableau: [{name: 'Venus Magnetizer'}, {name: 'Equatorial Magnetizer'}]}});
      const r = E.solve(v, cards, fx, {last: true});
      expect(r.plan.filter((s) => s.id.startsWith('act:'))).toHaveLength(1);
      expect(r.vp).toBe(1);
    });

    it('lets M€ production go to -5 and no lower, as the engine does', () => {
      // Refugee Camps: -1 M€ production for a camp, 1 VP per camp (src/server/player/StockBase.ts: minMegacredits -5).
      const at = (megacreditProduction: number) => E.solve(view({me: {megacreditProduction, tableau: [{name: 'Refugee Camps', resources: 0}]}}), cards, fx, {last: true});
      expect(ids(at(-4))).toEqual(['act:Refugee Camps']);
      expect(at(-4).vp).toBe(1);
      expect(ids(at(-5))).toEqual([]);
    });

    it('names what an option lacks, and which cards the data cannot decide (canact.js)', () => {
      const C = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/canact.js') as {
        blockers: (o: unknown, have: unknown) => Array<string>; undecided: (e: unknown) => string};
      const have = {stock: {megacredits: 5, steel: 1, titanium: 0, plants: 0, energy: 2, heat: 0}, production: {megacredits: 0, energy: 0}, steelValue: 2, here: 1, ownResources: {Floater: 1}, anyResources: {Animal: 0}};
      expect(C.blockers({spend: {megacredits: 8, canUseSteel: true}, oceans: 1}, have)).toEqual(['needs 8 M€ (has 7)']); // Aquifer Pumping: 5 + 1 steel at 2
      expect(C.blockers({spend: {energy: 3}, global: {oxygen: 1}}, have)).toEqual(['needs 3 energy (has 2)']);
      expect(C.blockers({production: {energy: -1}, global: {venus: 1}}, have)).toEqual(['needs 1 energy production (has 0)']);
      expect(C.blockers({spend: {resourcesHere: 2}, global: {venus: 1}}, have)).toEqual(['needs 2 resource(s) here (has 1)']);
      expect(C.blockers({removeResources: {type: 'Animal', count: 1, source: 'all'}}, have)).toEqual(['needs 1 Animal to remove']); // Predators
      expect(C.blockers({removeResources: {type: 'Floater', count: 1, source: 'self'}}, have)).toEqual([]); // Floater-Urbanism
      expect(C.undecided(fx['Venus Magnetizer'])).toBe('');
      expect(C.undecided(fx['Red Ships'])).toBe('action written by hand');
      expect(C.undecided(fx['Water Splitting Plant'])).toBe('legality check written by hand');
    });
  });

  describe('milestones and awards', () => {
    const award = (orange: number, red: number, blue: number) => ({name: 'Banker', scores: [{color: 'orange', score: orange}, {color: 'red', score: red}, {color: 'blue', score: blue}]});
    const funded = {name: 'Miner', color: 'red', playerName: 'red', scores: []};

    it('claims a claimable milestone: 8 M€ for 5 VP', () => {
      const milestones = [{name: 'Mayor', scores: [{color: 'orange', score: 3, claimable: true}]}, {name: 'Builder', color: 'red', scores: []}, {name: 'Planner', color: 'blue', scores: []}];
      const r = E.solve(view({game: {milestones}, me: {megacredits: 8}}), db(), undefined);
      expect(ids(r)).toEqual(['ms:Mayor']);
      expect(r.vp).toBe(5);
      expect(r.marginal).toMatchObject({perVp: 1.6});
    });

    it('offers no milestone once three are claimed', () => {
      const milestones = [{name: 'Mayor', scores: [{color: 'orange', score: 3, claimable: true}]}, ...['Builder', 'Planner', 'Gardener'].map((name) => ({name, color: 'red', scores: []}))];
      expect(ids(E.solve(view({game: {milestones}, me: {megacredits: 8}}), db(), undefined))).toEqual([]);
    });

    it('never funds an award that gives the rival 5 and us 2', () => {
      const v = view({game: {awards: [award(4, 9, 1)]}, me: {megacredits: 20}});
      expect(E.awardVp(v)).toEqual([expect.objectContaining({name: 'Banker', price: 8, slotsLeft: 3, mine: 2, rivals: {red: 5}, verdict: 'never'})]);
      const r = E.solve(v, db(), undefined);
      expect(ids(r)).toEqual([]);
      expect(r.skipped).toContainEqual({id: 'aw:Banker', what: 'fund Banker', why: 'helps red more'});
    });

    it('funds the award we lead, and reports what the runner-up gets from it', () => {
      const v = view({game: {awards: [award(9, 4, 1)]}, me: {megacredits: 20}});
      expect(E.awardVp(v)[0]).toMatchObject({mine: 5, rivals: {red: 2}, lead: 5, verdict: 'fund'});
      const r = E.solve(v, db(), undefined);
      expect(ids(r)).toEqual(['aw:Banker']);
      expect(r).toMatchObject({vp: 5, net: 3});
      expect(r.left.megacredits).toBe(12);
    });

    it('charges 14 M€ for the second award and offers none after the third', () => {
      expect(E.awardVp(view({game: {awards: [award(9, 4, 1), funded]}}))[0]).toMatchObject({price: 14, slotsLeft: 2});
      expect(E.awardVp(view({game: {awards: [award(9, 4, 1), funded, {...funded, name: 'Thermalist'}, {...funded, name: 'Landlord'}]}}))).toEqual([]);
    });

    it('waits on a lead of 1 when another generation follows, and says what it assumes', () => {
      // 8 temperature steps and 2 oxygen steps left: by the table history, one more generation after this one.
      const v = view({game: {temperature: -8, oxygenLevel: 12, awards: [award(9, 8, 1)]}, me: {megacredits: 20}});
      expect(E.stage(v).stage).toBe('penultimate');
      const a = E.awardVp(v)[0]!;
      expect(a).toMatchObject({mine: 5, lead: 1, verdict: 'wait'});
      expect(a.assumes).toMatch(/10% of the leading score .* 2 left/);
      expect(E.solve(v, db(), undefined).plan.map((s) => s.id)).not.toContain('aw:Banker');
    });

    for (const run of [
      {scores: [9, 9, 1], expected: {mine: 5, rivals: {red: 5}}}, // tied for first: both score 5 and nobody is second
      {scores: [9, 4, 4], expected: {mine: 5, rivals: {red: 2, blue: 2}}}, // tied for second: both score 2
      {scores: [4, 9, 4], expected: {mine: 2, rivals: {red: 5, blue: 2}}},
      {scores: [1, 9, 4], expected: {mine: 0, rivals: {red: 5, blue: 2}}},
    ] as const) {
      it(`scores award places as the engine does ${JSON.stringify(run.scores)}`, () => {
        expect(E.awardPlaces(award(run.scores[0], run.scores[1], run.scores[2]).scores, 'orange')).toEqual(run.expected);
      });
    }

    /**
     * Erratic Fusion Link, generation 11 (tests/fixtures/endgame/erratic-fusion-link-tourist.json, sources inside):
     * `awards` said "FUND Tourist: lead of 1 over blue holds (1 needed)" at us 8, blue 7, black 3. Black had not
     * passed; it placed four more tiles and finished 13 against our 10.
     */
    describe('awards in the last generation (Erratic Fusion Link, Tourist)', () => {
      const F = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/endgame/erratic-fusion-link-tourist.json'), 'utf8'));
      const tourist = (v: View) => E.awardVp(v).find((a) => a.name === 'Tourist') as Award & {now: number; last: number; rivalVp: number; bound: string; safe: boolean};

      it('does not fund at the recorded funding: waits for the last action', () => {
        // By hand with the adjacency prior (P(d >= k): k=1 0.46, 2 0.29, 5 0.15, 6 0.15), neither rival bounded:
        // us first or tied (1-0.29)(1-0.15) = 0.6035, alone (1-0.46)(1-0.15) = 0.459, second 0.29x0.85 + 0.15x0.71 = 0.353;
        // us 5x0.6035 + 2x0.353 = 3.72, best rival 5x(0.3965 + 0.1445) + 2x0.459 = 3.62; 14 M€ at 11.5 M€/VP = 1.22 VP.
        const a = tourist(F.funding);
        expect(a).toMatchObject({verdict: 'wait', mine: 3.7, rivalVp: 3.6, now: -1.1, last: 0.3, safe: false});
        expect(a.bound).toMatch(/^we lead black by 5, blue by 1; black can add at most 77 \(11 tile\(s\) x 6, each also 1 off ours/);
        expect(E.solve(F.funding, new Map(), E.loadEffects()).plan.map((s) => s.id)).not.toContain('aw:Tourist');
      });

      it('at the seat\'s last action black leads 9 to 8: funding loses', () => {
        const a = tourist(F.pass);
        expect(a.now).toBeLessThan(-3);
        expect(a.why).toMatch(/only if we lead then \(now behind black\)/);
        expect(E.awardText(F.pass)).toMatch(/we trail black by 1/);
      });

      it('funds now when no rival can reach us', () => {
        // Both rivals passed with no plants: neither can add to Tourist, so the lead of 1 is final.
        const v = JSON.parse(JSON.stringify(F.funding));
        v.game.passedPlayers = ['black', 'blue'];
        for (const p of v.players) if (p.color !== 'orange') p.plants = 0;
        const a = tourist(v);
        expect(a).toMatchObject({verdict: 'fund', mine: 5, rivalVp: 2, safe: true});
        expect(a.now).toBeCloseTo(3 - 14 / 11.5, 1);
      });

      it('a passed rival keeps only its final greeneries: 7 plants and 6 production make one, 6 at most on Tourist', () => {
        const v = JSON.parse(JSON.stringify(F.funding));
        v.game.passedPlayers = ['black'];
        const black = v.players.find((p: {color: string}) => p.color === 'black');
        black.plants = 7; black.plantProduction = 6;
        expect(tourist(v).bound).toMatch(/black can add at most 7 \(1 tile\(s\) x 6, each also 1 off ours: 1 from plants, passed\)/);
      });

      it('reads stock awards as they will stand after the final production', () => {
        // Thermalist counts heat; production turns energy into heat and adds heat production.
        const v = view({game: {awards: [{name: 'Thermalist', scores: [{color: 'orange', score: 9}, {color: 'red', score: 4}, {color: 'blue', score: 0}]}], passedPlayers: ['red', 'blue']},
          me: {megacredits: 30, heat: 9}, red: {heat: 4, energy: 3, heatProduction: 4}});
        const a = E.awardVp(v)[0]!;
        expect(a).toMatchObject({score: 9, lead: -2, verdict: 'never'}); // red: 4 + 3 + 4 = 11 against our 9
        // Residual Optics Current, generation 10: Miner shown tied 5-5 ("NEVER: tied with blue"); orange held 2 steel
        // and 3 titanium with +2 titanium production. With blue at 5 and no metal production: 7 against 5 after production.
        const miner = view({game: {awards: [{name: 'Miner', scores: [{color: 'orange', score: 5}, {color: 'red', score: 5}, {color: 'blue', score: 0}]}], passedPlayers: ['red', 'blue']},
          me: {megacredits: 30, steel: 2, titanium: 3, titaniumProduction: 2}, red: {titanium: 5}});
        expect(E.awardVp(miner)[0]).toMatchObject({score: 7, lead: 2, mine: 5, rivalVp: 2, verdict: 'fund', safe: true});
      });
    });

    it('gives no second place in a two-player game', () => {
      expect(E.awardPlaces([{color: 'orange', score: 4}, {color: 'red', score: 9}], 'orange')).toEqual({mine: 0, rivals: {red: 5}});
    });
  });

  describe('the generation before last', () => {
    it('counts the plants production makes by the end (Erratic Fusion Link, Kelp Farming in generation 10)', () => {
      // The seat held Kelp Farming (17 M€, 1 VP, +3 plant production) through generation 10 of 11; endgame ranked it
      // on its printed VP. 8 plants and 5 production (the snapshot at the start of generation 10): convert 8 now, then
      // 2 productions of 5 make 10 plants, one greenery; with Kelp's +3 they make 16, two.
      const fx = E.loadEffects();
      const kelp = db({name: 'Kelp Farming', cost: 17, tags: ['plant'], requirements: [{oceans: 6}], victoryPoints: 1});
      const v = view({game: {generation: 10, temperature: -4, oxygenLevel: 9, oceans: 6}, me: {megacredits: 17, plants: 8, plantProduction: 5, terraformRating: 44},
        red: {plants: 0}, hand: [['Kelp Farming', 17]]});
      expect(E.stage(v).stage).toBe('penultimate');
      const r = E.solve(v, kelp, fx);
      expect(ids(r)).toEqual(['conv:plants', 'card:Kelp Farming', 'final:greenery']);
      expect(r.plan[2]!.what).toBe('by the end, from plants and heat with 2 productions: 2 greenery, 0 temperature step(s)');
      expect(r.vp).toBe(7); // greenery now 1 VP + 1 TR, Kelp 1 VP, two greeneries later 2 VP + 2 TR (oxygen 10 to 12)
    });

    it('says a production card does not pay back with one generation to go', () => {
      const effects = {'P Mine': plain('P Mine', 10, {production: {megacredits: 3}})};
      const r = E.lookahead(view({me: {megacredits: 10}, hand: [['P Mine', 10]]}), db({name: 'P Mine', cost: 10}), effects);
      expect(r.production).toEqual([{card: 'P Mine', megacredits: 10, payback: 3}]);
    });

    it('banks when the money buys more next generation than now', () => {
      // 12 M€ now and an income of 12 (TR 12, no production). Now: the 12 M€ card for 1 VP, then nothing with 12 next generation.
      // Banked: 24 M€ next generation buy the greenery, 1 VP + 1 TR.
      const v = view({game: {oxygenLevel: 13}, me: {megacredits: 12, terraformRating: 12}, hand: [['V Statue', 12]]});
      const r = E.lookahead(v, db({name: 'V Statue', cost: 12, victoryPoints: 1}), undefined);
      expect(r).toMatchObject({best: 'bank', spend: {total: 1}, bank: {total: 2}});
      expect(r.items).toEqual([expect.objectContaining({id: 'card:V Statue', verdict: 'bank', totalNow: 1, totalLater: 2})]);
    });

    for (const run of [
      {steps: 'no history, 0 steps left', game: {}, expected: 'last'},
      // Three players: 16 steps at the start of generation 11 are more likely than not gone by the end of the next
      // (7.9 + 8.7 expected; chance 0.57 by clock.js's pace forecast); at the start of generation 3 they are not close.
      {steps: '16 steps at the start of generation 11, three players', game: {generation: 11, temperature: -6, oxygenLevel: 12, oceans: 5,
        stepsAtGenerationStart: 16}, expected: 'penultimate'},
      {steps: '16 steps at the start of generation 3, three players', game: {generation: 3, temperature: -6, oxygenLevel: 12, oceans: 5,
        globalsPerGeneration: [{}, {temperature: -8, oxygen: 11, oceans: 4}]}, expected: 'earlier'},
      {steps: '16 steps at the start, 4 left now', game: {generation: 3, temperature: 6, oxygenLevel: 12, oceans: 8,
        globalsPerGeneration: [{}, {temperature: -8, oxygen: 11, oceans: 4}]}, expected: 'last'},
      {steps: '30 steps left', game: {temperature: -20, oxygenLevel: 4, oceans: 3}, expected: 'earlier'},
    ] as const) {
      it(`places the generation by the table history: ${run.steps}`, () => {
        expect(E.stage(view({game: run.game})).stage).toBe(run.expected);
      });
    }
  });

  describe('the price of a VP', () => {
    for (const run of [
      {name: 'an asteroid while the temperature is open', game: {temperature: 6}, tiles: [], expected: 14},
      {name: 'a bare greenery when every track is at its maximum', game: {}, tiles: [], expected: 23},
      {name: 'a greenery by our city with oxygen open: 23 M€ for 3 VP', game: {oxygenLevel: 13}, tiles: [['33', CITY, 'orange']] as Array<Tile>, expected: 23 / 3},
    ]) {
      it(`is that of ${run.name}`, () => {
        expect(E.priceOfVp(view({game: run.game, tiles: run.tiles}))).toBeCloseTo(run.expected, 6);
      });
    }

    it('does not let free conversions price a VP at zero', () => {
      expect(E.priceOfVp(view({game: {temperature: 6}, me: {heat: 8, plants: 8}}))).toBe(14);
    });
  });

  describe('the pass and sell guards', () => {
    const effects = {'V Statue': plain('V Statue', 12, null, 1)};
    const cards = db({name: 'V Statue', cost: 12, victoryPoints: 1}, {name: 'Dud', cost: 5}, {name: 'Unknown Relic', cost: 5, victoryPoints: 3});
    const hand: Array<[string, number]> = [['V Statue', 12], ['Dud', 5], ['Unknown Relic', 5]];
    const menu = {playable: ['V Statue', 'Dud', 'Unknown Relic']};

    it('lists the certain VP still on sale, cheapest per VP first, each affordable on its own', () => {
      const v = view({game: {temperature: 6}, me: {megacredits: 20, heat: 8}, hand, menu});
      expect(E.stillBuyable(v, cards, effects)).toEqual([
        'convert 8 heat -> temperature: +1 VP for 8 heat',
        'play V Statue: +1 VP for 12 M€',
        'standard project asteroid: +1 VP for 14 M€',
      ]);
    });

    it('leaves out a card whose effects it cannot vouch for, and a standard project the server has disabled', () => {
      const v = view({game: {temperature: 6}, me: {megacredits: 20}, hand: [['Unknown Relic', 5]], menu: {playable: ['Unknown Relic'], sp: {'Asteroid:SP': 'disabled'}}});
      expect(E.stillBuyable(v, cards, effects)).toEqual([]);
    });

    it('is empty when nothing certain can be bought', () => {
      expect(E.stillBuyable(view({me: {megacredits: 22, heat: 8, plants: 8}, hand, menu: {playable: []}}), cards, effects)).toEqual([]);
    });

    it('lists the plant conversion only while it still raises oxygen', () => {
      const v = view({game: {oxygenLevel: 13}, me: {plants: 8}, menu: {}});
      expect(E.stillBuyable(v, cards, effects)).toEqual(['convert 8 plants -> greenery: +2 VP for 8 plants (greenery at 03)']);
    });

    it('warns about a card on its way to being sold that can be played now for VP', () => {
      const v = view({me: {megacredits: 20}, hand, menu});
      const w = E.sellWarnings(v, ['V Statue', 'Dud'], cards, effects);
      expect(w).toHaveLength(1);
      expect(w[0]).toMatch(/^V Statue: playable now for 12 M€ and worth \+1 VP/);
      expect(E.sellWarnings(view({me: {megacredits: 11}, hand, menu}), ['V Statue'], cards, effects)).toEqual([]);
    });
  });

  describe('the text', () => {
    it('stays within fifteen lines and names the plan, the total, what is left and what is not worth doing', () => {
      const cards = db({name: 'T Farm', cost: 10, victoryPoints: 2, requirements: [{temperature: 8, count: 8}]}, {name: 'Dud', cost: 5});
      const text = E.endgameText(view({game: {temperature: 6}, me: {megacredits: 12, heat: 8}, hand: [['T Farm', 10], ['Dud', 5]]}), cards, undefined);
      const lines = text.split('\n');
      expect(lines.length).toBeLessThanOrEqual(15);
      expect(lines[0]).toMatch(/^ENDGAME gen 9, taken as the LAST generation .*\+3 VP now$/);
      expect(lines[1]).toBe('1. convert 8 heat -> temperature [8 heat]: +1 TR');
      expect(lines[2]).toBe('2. play T Farm [10 M€]: +2 VP | unsure');
      expect(text).toMatch(/total \+3 VP \| left: 2 M€, 1 card\(s\) to sell for 1 M€/);
      expect(text).toMatch(/NOT: Dud \(no VP now\)/);
    });
  });

  /**
   * The start of Claude's last generation in three recorded games, rebuilt by claude-lab/tools/endgame/fixture.js
   * from the driver's `brief` output in the transcript and the league record rewound over that generation.
   * `claude` is what the seat's own actions bought that generation, counted the same way from the game log.
   */
  describe('recorded games', () => {
    const dir = path.resolve(__dirname, 'fixtures/endgame');
    const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const cards: Db = new Map((read('cards.json') as Array<Card>).map((c) => [c.name, c]));
    const effects = E.loadEffects();

    it('rarefied-neutron-signal, generation 9: 15 VP against the 14 Claude bought', () => {
      // By hand: 46 M€ = greenery project 23 (1 + 2 own cities, oxygen is full) + Contractor 14 (12 against 9: +5, blue +2)
      // + trade with Miranda 9 (3 animals on Penguins). Free: the Penguins action, and 7 plants + 3 production
      // make a greenery after the game (1 + 2 cities). Claude bought Earth Catapult (2 VP) for the 23 M€.
      const r = E.solve(read('rarefied-neutron-signal.json'), cards, effects);
      expect([...ids(r)].sort()).toEqual(['act:Penguins', 'aw:Contractor', 'final:greenery', 'sp:greenery', 'trade:Miranda:megacredits']);
      expect(r).toMatchObject({vp: 15, net: 13, exact: true, last: true});
      expect(r.left.megacredits).toBe(0);
      expect(r.skipped).toContainEqual(expect.objectContaining({what: 'Earth Catapult', why: 'dearer: 12 M€/VP'}));
    });

    it('silent-quartz-unit, generation 10: 18 VP against the 15 Claude bought', () => {
      // Claude played Ganymede Colony and Omnicourt (3 VP for 29 M€) where two greenery projects by its cities gave 7.
      const r = E.solve(read('silent-quartz-unit.json'), cards, effects);
      expect(r).toMatchObject({vp: 18, exact: true, last: true});
      expect(ids(r).filter((id) => id === 'sp:greenery')).toHaveLength(2);
      expect(ids(r)).toEqual(expect.arrayContaining(['conv:plants', 'card:Mangrove', 'act:Venusian Insects', 'act:Sub-zero Salt Fish']));
      expect(ids(r)).not.toContain('card:Ganymede Colony');
      expect(r.left.megacredits).toBe(2);
    });

    it('dense-plasma-source, generation 9: 13 VP against the 9 Claude bought', () => {
      // It began with 16 steps left, which the table history reads as not yet the last generation; it was (the 1 in 8).
      const v = read('dense-plasma-source.json');
      expect(E.stage(v).stage).toBe('penultimate');
      const r = E.solve(v, cards, effects, {last: true});
      expect(r).toMatchObject({vp: 13, exact: true});
      expect(ids(r)).toEqual(expect.arrayContaining(['card:Imported Hydrogen', 'card:Large Convoy', 'trade:Io:megacredits']));
      expect(ids(r).filter((id) => id === 'conv:plants')).toHaveLength(2);
      expect(r.left).toMatchObject({megacredits: 0, steel: 11});
    });
  });

  // The gate test of 2026-12-28 on Tharsis: the turn plan said "greenery at 31" and the server answered "Space not available".
  for (const run of [
    {boardName: 'Tharsis', expected: false},
    {boardName: 'Elysium', expected: true},
  ] as const) {
    it('offers space 31, reserved for Noctis City on Tharsis alone ' + JSON.stringify(run), () => {
      const s = E.slots(view({game: {gameOptions: {boardName: run.boardName, expansions: {}}}}));
      expect(s.greenery.some((x) => x.id === '31')).toBe(run.expected);
      expect(s.city.some((x) => x.id === '31')).toBe(run.expected);
      expect(s.greenery.some((x) => x.id === '32')).toBe(true);
    });
  }
});
