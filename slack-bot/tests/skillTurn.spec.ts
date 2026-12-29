import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the modules the way the driver does.
type Pay = {megacredits: number; steel: number; titanium: number};
type Play = {id: string; what: string; kind: string; net: number; value: number; pay: Pay; first?: string; why?: string; certain: boolean};
type Held = {name: string; id: string; why: string; netNow?: number; netLater: number; planned: boolean};
type Plan = {last: boolean; plays: Array<Play>; worth: number; later: number; held: Array<Held>; cash: Pay; cashFor: string; cut: boolean;
  ledger: Array<{id: string; decision: string}>; greedy: {ids: Array<string>; total: number}; gain: number};
type Ctx = {tags: Record<string, number>; gensLeft: number};
type Worth = {value: number; cost: number; net: number; confidence: string; reasons: Array<string>; parts: Array<unknown>; note: string};
type Model = Record<string, unknown>;
type Opts = {model?: Model; weights?: Record<string, unknown>; last?: boolean};
type View = {game: Record<string, any>; thisPlayer: Record<string, any>; players: Array<Record<string, any>>; cardsInHand: Array<{name: string; calculatedCost: number}>; waitingFor?: unknown};
type Effects = Record<string, Record<string, unknown>>;
const require = createRequire(import.meta.url);
const V = require('../claude-skill/terraforming-mars/scripts/value.js') as {WEIGHTS: Record<string, any>; contextFromView: (view: View) => Ctx};
const T = require('../claude-skill/terraforming-mars/scripts/turn.js') as {
  WEIGHTS: {guardMargin: number};
  turn: (view: View, db: Map<string, unknown> | undefined, effects: Effects | undefined, opts?: Opts) => Plan;
  turnText: (view: View, db: Map<string, unknown> | undefined, effects: Effects | undefined, opts?: Opts) => string;
  worthPlayingNow: (view: View, db: Map<string, unknown> | undefined, effects: Effects | undefined, opts?: Opts) => Array<string>;
};

/**
 * The cards of these tests, with worths chosen so the sums can be done by hand. `worth` is what value.js would
 * return as `value`; it does not change with the generation, so a card kept for a generation loses only the
 * discount below.
 */
type Card = {cost: number; tags?: Array<string>; worth: (ctx: Ctx) => number; gaps?: Array<string>; reasons?: Array<string>; note?: string};
const CARDS: Record<string, Card> = {
  // Pays 20 for each Jovian tag, its own included.
  'Payer': {cost: 30, tags: ['jovian'], worth: (ctx) => 20 * ((ctx.tags.jovian ?? 0) + 1)},
  'Jovian Works': {cost: 20, tags: ['jovian'], worth: () => 26},
  'Windfall': {cost: 20, worth: () => 70},
  'Small Gain': {cost: 6, worth: () => 9},
  'Big Later': {cost: 40, worth: () => 65, gaps: ['needs oxygen 9, now 7'], note: 'playable in ~1 gen: needs oxygen 9 (now 7)'},
  'Large': {cost: 40, worth: () => 50},
  'Medium A': {cost: 20, worth: () => 28},
  'Medium B': {cost: 20, worth: () => 28},
  'Foundry': {cost: 14, tags: ['building'], worth: () => 30},
  'Last Builder': {cost: 10, tags: ['building'], worth: () => 20, reasons: ['completes Builder 8/8']},
  'Marginal': {cost: 10, worth: () => 14},
};
const effects: Effects = Object.fromEntries(Object.entries(CARDS).map(([name, c]) =>
  [name, {name, type: 'automated', cost: c.cost, tags: c.tags ?? [], requirements: [], onPlay: null, action: null, hasAction: false}]));

/**
 * Pricing for the tests: four production phases to come, and round unit prices (a VP 9, a TR 12).
 *
 * With value.js's time value (15% a generation until two from the end) money kept from 4 phases left to 3 is
 * worth 1.15 / 1.3225 = 0.8696 of itself, and a kept card is played as planned 9 times in 10: a net of N next
 * generation counts N x 0.8696 x 0.9 = N x 0.7826 now.
 */
const model: Model = {
  ...V,
  WEIGHTS: {...V.WEIGHTS, reinvestRate: 0.15, flatGens: 2, delayProbPerGen: 0.9, milestoneVp: 5, milestoneCost: 8, actionWorthMargin: 1},
  contextFromView: (view: View) => ({...V.contextFromView(view), gensLeft: 4}),
  unitValues: () => ({vp: 9, tr: 12, megacreditsProd: 3, greenery: 20, ocean: 14, city: 18, colony: 8, energyProd: 4, steel: 1.6, titanium: 2.7, plants: 2, heat: 1, energy: 1.5, card: 3.5}),
  valueCard: (name: string, ctx: Ctx, opts: {gensLeft?: number} = {}): Worth => {
    const c = CARDS[name]!, value = c.worth(opts.gensLeft === undefined ? ctx : {...ctx, gensLeft: opts.gensLeft});
    return {value, cost: c.cost, net: value - c.cost, confidence: 'high', reasons: c.reasons ?? [], parts: [], note: c.note ?? ''};
  },
  playGaps: (name: string) => CARDS[name]?.gaps ?? [],
};
const LATER = 1.15 / 1.3225 * 0.9;

type Setup = {megacredits: number; tr?: number; steel?: number; tags?: Record<string, number>; hand: Array<string>; listed?: Array<string>;
  milestones?: Array<Record<string, unknown>>; claim?: Array<string>; menu?: boolean};
/**
 * Orange's view against red and blue in mid-game (23 steps left, so not the last generation), with the action
 * menu up: the cards in `listed` (default: all of the hand) are the ones the server offers to play. Income is
 * the TR (20 unless given): there is no production.
 */
function view(s: Setup): View {
  const seat = (color: string) => ({color, megacredits: 0, megacreditProduction: 0, steel: 0, steelProduction: 0, steelValue: 2, titanium: 0, titaniumProduction: 0, titaniumValue: 3,
    plants: 0, plantProduction: 0, energy: 0, energyProduction: 0, heat: 0, heatProduction: 0, terraformRating: 20, tags: {}, tableau: [], citiesCount: 0, coloniesCount: 0,
    fleetSize: 1, tradesThisGeneration: 0, actionsThisGeneration: [], actionsTakenThisRound: 0});
  const me = {...seat('orange'), megacredits: s.megacredits, steel: s.steel ?? 0, terraformRating: s.tr ?? 20, tags: s.tags ?? {}};
  const hand = s.hand.map((name) => ({name, calculatedCost: CARDS[name]!.cost}));
  const spaces = Array.from({length: 61}, (_, i) => ({id: String(i + 3).padStart(2, '0'), spaceType: 'land', bonus: []}));
  const v: View = {thisPlayer: me, players: [me, seat('red'), seat('blue')], cardsInHand: hand,
    game: {generation: 5, phase: 'action', temperature: -10, oxygenLevel: 6, oceans: 3, venusScaleLevel: 10, spaces, milestones: s.milestones ?? [], awards: [], colonies: [],
      passedPlayers: [], gameOptions: {boardName: 'Tharsis', expansions: {venus: true, colonies: false}}}};
  if (s.menu !== false) {
    const listed = s.listed ?? s.hand;
    v.waitingFor = {type: 'or', title: 'Take your first action', options: [
      ...(s.claim ? [{type: 'or', title: 'Claim a milestone', options: s.claim.map((title) => ({type: 'option', title}))}] : []),
      {type: 'projectCard', title: 'Play project card', paymentOptions: {heat: false}, cards: hand.filter((c) => listed.includes(c.name))},
      {type: 'projectCard', title: 'Standard projects', cards: []},
      {type: 'option', title: 'Pass for this generation'}]};
  }
  return v;
}
// The tests do their sums without the margin a card must clear before it is kept back; one test puts it back.
const plan = (s: Setup, opts: Opts = {}): Plan => T.turn(view(s), undefined, effects, {model, weights: {holdMargin: 0}, ...opts});
const ids = (p: Plan): Array<string> => p.plays.map((x) => x.id);

describe('the plays of a generation (skill script turn.js)', () => {
  describe('holding a card that pays per count', () => {
    // One Jovian tag in play. Payer is worth 20 a tag with its own: 40 now, 60 once Jovian Works is down.
    const hand = ['Payer', 'Jovian Works'];

    it('plays the tag first and keeps the payer when the cash covers only one of them', () => {
      // 32 M€, income 20. Payer now nets +10, more than Jovian Works (+6), and playing whatever nets most would
      // take it: 10, then Jovian Works next generation for 6 x 0.7826 = 4.7: 14.7 in all.
      // Jovian Works now (+6) leaves 12; with 20 of income the Payer comes down next generation on two tags,
      // (60 - 30) x 0.7826 = 23.5: 29.5 in all.
      const r = plan({megacredits: 32, tags: {jovian: 1}, hand});
      expect(ids(r)).toEqual(['card:Jovian Works']);
      expect(r.worth).toBe(6);
      expect(r.later).toBeCloseTo(30 * LATER, 1);
      expect(r.later).toBe(23.5);
      expect(r.cash.megacredits).toBe(12);
      expect(r.held).toEqual([expect.objectContaining({name: 'Payer', netLater: 23.5, planned: true})]);
      expect(r.held[0]!.why).toBe('no cash left for it this generation (30 M€); planned for the next');
      expect(r.cashFor).toBe('next generation (with income 20): Payer 30');
      // Highest net first takes the Payer and then cannot pay for Jovian Works: 10 + 4.7 = 14.7, against 29.5.
      expect(r.greedy).toEqual({ids: ['card:Payer'], total: 14.7});
      expect(r.gain).toBe(14.8);
    });

    it('plays both, the tag before the payer, when the cash covers both', () => {
      const r = plan({megacredits: 62, tags: {jovian: 1}, hand});
      expect(ids(r)).toEqual(['card:Jovian Works', 'card:Payer']);
      expect(r.plays.map((x) => x.net)).toEqual([6, 30]);
      expect(r.worth).toBe(36);
      expect(r.held).toEqual([]);
    });

    it('plays the payer alone when nothing else in hand would raise its count', () => {
      const r = plan({megacredits: 32, tags: {jovian: 1}, hand: ['Payer']});
      expect(ids(r)).toEqual(['card:Payer']);
      expect(r.worth).toBe(10);
    });
  });

  describe('the order within a turn', () => {
    const mayor = (redCan: boolean) => [{name: 'Mayor', scores: [{color: 'orange', score: 3, claimable: true}, {color: 'red', score: redCan ? 3 : 1, claimable: redCan}, {color: 'blue', score: 0, claimable: false}]}];

    it('claims the milestone a rival can also claim before a play that nets more', () => {
      // Windfall nets +50, the claim 5 VP x 9 - 8 = +37. A rival who can claim it moves between our turns, so the
      // claim is the first action whatever else is worth more.
      const r = plan({megacredits: 50, hand: ['Windfall'], milestones: mayor(true), claim: ['Mayor']});
      expect(ids(r)).toEqual(['ms:Mayor', 'card:Windfall']);
      expect(r.plays[0]).toMatchObject({net: 37, first: 'red can claim it on the next turn', pay: {megacredits: 8}});
      expect(r.plays[1]!.net).toBe(50);
      expect(r.worth).toBe(87);
    });

    it('still claims it, without the hurry, when no rival is near', () => {
      const r = plan({megacredits: 50, hand: ['Windfall'], milestones: mayor(false), claim: ['Mayor']});
      expect([...ids(r)].sort()).toEqual(['card:Windfall', 'ms:Mayor']);
      expect(r.plays.find((x) => x.id === 'ms:Mayor')!.first).toBeUndefined();
    });

    it('spends the last 8 M€ on the contested claim, not on the card', () => {
      // 20 M€: the claim (+37) and Marginal (+4, 10 M€) both fit; Windfall (20 M€) does not fit beside the claim.
      // Claim + Marginal = 41 now, Windfall next generation (2 + 20 of income covers it) 50 x 0.7826 = 39.1.
      const r = plan({megacredits: 20, hand: ['Windfall', 'Marginal'], milestones: mayor(true), claim: ['Mayor']});
      expect(ids(r)).toEqual(['ms:Mayor', 'card:Marginal']);
      expect(r.later).toBe(39.1);
    });

    it('puts the card that completes a milestone ahead of the others and says to claim at once', () => {
      const r = plan({megacredits: 60, hand: ['Windfall', 'Last Builder']});
      expect(ids(r)).toEqual(['card:Last Builder', 'card:Windfall']);
      expect(r.plays[0]!.why).toBe('completes Builder 8/8: claim it with the very next action (8 M€)');
    });
  });

  describe('awards', () => {
    // Orange leads Banker 14 to 4: by endgame.js's verdict the lead holds (a swing of 2 a generation over the 5
    // generations clock.js expects for three players with 23 steps left in generation 5). Funding nets (5 - 2) VP x 9 x 0.85 - 8 = +15.
    const banker = {name: 'Banker', scores: [{color: 'orange', score: 14}, {color: 'red', score: 4}, {color: 'blue', score: 1}]};
    const miner = (red: number) => ({name: 'Miner', scores: [{color: 'orange', score: 0}, {color: 'red', score: red}, {color: 'blue', score: 0}]});
    const taken = (name: string) => ({name, color: 'blue', playerName: 'blue', scores: []});
    const game = (awards: Array<Record<string, unknown>>, redCash: number) => {
      const v = view({megacredits: 20, hand: ['Marginal']});
      v.game.awards = awards;
      v.players[1]!.megacredits = redCash;
      (v.waitingFor as {options: Array<unknown>}).options.push({type: 'or', title: 'Fund an award (20 M€)', options: [{type: 'option', title: 'Banker'}, {type: 'option', title: 'Miner'}]});
      return v;
    };

    it('funds the award first when a rival who leads another can pay for the last slot', () => {
      // One slot left at 20 M€ and red, with 25 M€, leads Miner. Funding nets 3 x 9 x 0.85 - 20 = +2.95; next
      // generation the slot is there one time in four: 2.95 x 0.8696 x 0.25 = 0.6. Marginal (+4, 10 M€) cannot
      // be paid for as well, and comes down next generation for 4 x 0.7826 = 3.1: 6.1 in all, against 4 + 0.6.
      const r = T.turn(game([banker, miner(5), taken('Thermalist'), taken('Landlord')], 25), undefined, effects, {model, weights: {holdMargin: 0}});
      expect(ids(r)).toEqual(['aw:Banker']);
      expect(r.plays[0]!.first).toBe('1 award slot(s) left and 1 rival(s) lead an award they can fund');
      expect(r.plays[0]!.net).toBeCloseTo(2.95, 0); // 22.95 - 20, shown to one decimal
      expect(r.later).toBe(3.1);
    });

    it('plays the card and leaves the award for later when nobody else wants the slot', () => {
      // Red leads nothing: the slot is there next generation nine times in ten, 2.95 x 0.8696 x 0.9 = 2.3,
      // so Marginal now and the award next generation is 4 + 2.3 = 6.3, against 2.95 + 3.1 = 6.1.
      const r = T.turn(game([banker, miner(0), taken('Thermalist'), taken('Landlord')], 25), undefined, effects, {model, weights: {holdMargin: 0}});
      expect(ids(r)).toEqual(['card:Marginal']);
      expect(r.held).toEqual([expect.objectContaining({id: 'aw:Banker', planned: true})]);
    });
  });

  describe('cash kept for next generation', () => {
    it('leaves a cheap card that nets +3 unplayed when its 6 M€ are what next generation is short of', () => {
      // 14 M€, income 28. Big Later (40 M€, +25) cannot be played yet and will be next generation.
      // Small Gain now: +3, and 8 + 28 = 36 does not pay for Big Later: 3 in all.
      // Kept: 14 + 28 = 42 pays for Big Later, 25 x 0.9 = 22.5 (already in today's money, so only the 9 in 10).
      const r = plan({megacredits: 14, tr: 28, hand: ['Small Gain', 'Big Later'], listed: ['Small Gain']});
      expect(ids(r)).toEqual([]);
      expect(r.worth).toBe(0);
      expect(r.later).toBe(22.5);
      expect(r.cash.megacredits).toBe(14);
      expect(r.held.map((h) => h.name)).toEqual(['Big Later', 'Small Gain']);
      expect(r.held[1]).toMatchObject({netNow: 3, planned: false, why: 'the 6 M€ do more next generation (Big Later)'});
      expect(r.cashFor).toBe('next generation (with income 28): Big Later 40');
    });

    it('plays it when the cash covers both', () => {
      const r = plan({megacredits: 20, tr: 28, hand: ['Small Gain', 'Big Later'], listed: ['Small Gain']});
      expect(ids(r)).toEqual(['card:Small Gain']);
      expect(r.later).toBe(22.5);
    });

    it('takes the pair of cards over the single one that nets most', () => {
      // 40 M€, income 40. Large nets +10, each Medium +8.
      // Large now, the Mediums next generation: 10 + 16 x 0.7826 = 22.5. The Mediums now, Large next: 16 + 7.8 = 23.8.
      const r = plan({megacredits: 40, tr: 40, hand: ['Large', 'Medium A', 'Medium B']});
      expect(ids(r)).toEqual(['card:Medium A', 'card:Medium B']);
      expect(r.worth).toBe(16);
      expect(r.later).toBe(7.8);
      expect(r.held).toEqual([expect.objectContaining({name: 'Large', planned: true})]);
    });

    it('keeps a card back for a later worth only when that beats playing it now by the margin', () => {
      // Slow Riser is worth 32 now and 38 a generation on, for 30 M€: +2 now, 8 x 0.7826 = +6.3 next generation.
      CARDS['Slow Riser'] = {cost: 30, worth: (ctx) => (ctx.gensLeft < 4 ? 38 : 32)};
      effects['Slow Riser'] = {name: 'Slow Riser', type: 'automated', cost: 30, tags: [], requirements: [], onPlay: null, action: null, hasAction: false};
      const s = {megacredits: 30, hand: ['Slow Riser']};
      expect(ids(plan(s, {weights: {holdMargin: 2}}))).toEqual([]);
      expect(ids(plan(s, {weights: {holdMargin: 5}}))).toEqual(['card:Slow Riser']);
    });

    it('pays with steel on a building card and keeps the megacredits', () => {
      const r = plan({megacredits: 20, steel: 3, hand: ['Foundry']});
      expect(r.plays[0]).toMatchObject({id: 'card:Foundry', pay: {megacredits: 8, steel: 3, titanium: 0}});
      expect(r.cash).toMatchObject({megacredits: 12, steel: 0});
    });
  });

  describe('the pass guard', () => {
    it('names a card the server offers that nets at least the margin', () => {
      expect(T.WEIGHTS.guardMargin).toBe(5);
      expect(T.worthPlayingNow(view({megacredits: 50, hand: ['Windfall', 'Marginal']}), undefined, effects, {model}))
        .toEqual(["play Windfall: nets about +50 M€ at the model's prices (worth 70 for 20)"]);
    });

    it('does not name a card the plan keeps on purpose', () => {
      const lines = T.worthPlayingNow(view({megacredits: 32, tags: {jovian: 1}, hand: ['Payer', 'Jovian Works']}), undefined, effects, {model, weights: {holdMargin: 0}});
      expect(lines).toEqual(["play Jovian Works: nets about +6 M€ at the model's prices (worth 26 for 20)"]);
    });

    it('names nothing it cannot be sure is legal: without the action menu the list is empty', () => {
      expect(T.worthPlayingNow(view({megacredits: 50, hand: ['Windfall'], menu: false}), undefined, effects, {model})).toEqual([]);
    });
  });

  describe('the text', () => {
    it('fits twelve lines and names the plays in order, what is held and what the cash is for', () => {
      const text = T.turnText(view({megacredits: 32, tags: {jovian: 1}, hand: ['Payer', 'Jovian Works']}), undefined, effects, {model, weights: {holdMargin: 0}});
      const lines = text.split('\n');
      expect(lines.length).toBeLessThanOrEqual(12);
      expect(lines[0]).toBe("TURNPLAN gen 5 (4 production phases to come, by the table's history): plays worth +6 M€ at the model's prices now, +23 kept for next generation");
      expect(lines[1]).toBe('1. play Jovian Works [20 M€]: +6 (worth 26)');
      expect(lines[2]).toBe('HELD: Payer: no cash left for it this generation (30 M€); planned for the next');
      expect(lines[3]).toBe('cash left: 12 M€; next generation (with income 20): Payer 30');
    });
  });

  describe('with value.js itself', () => {
    const dir = path.resolve(__dirname, 'fixtures/endgame');
    const read = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
    const cards = new Map((read('cards.json') as Array<{name: string}>).map((c) => [c.name, c]));

    it('hands the last generation to endgame.js', () => {
      const v = read('rarefied-neutron-signal.json');
      const r = T.turn(v, cards, undefined);
      expect(r.last).toBe(true);
      expect(r.worth).toBe(15);
      expect(T.turnText(v, cards, undefined).split('\n')[0]).toMatch(/^ENDGAME gen 9, taken as the LAST generation/);
      expect(T.worthPlayingNow(v, cards, undefined)).toEqual([]);
    });

    it('offers a card action only with the production it gives up (Venus Magnetizer)', () => {
      const db = new Map([['Venus Magnetizer', {name: 'Venus Magnetizer', type: 'active', cost: 7, tags: ['venus'], hasAction: true}]]);
      const at = (energyProduction: number) => {
        const v = view({megacredits: 0, hand: [], menu: false});
        v.thisPlayer = {...v.thisPlayer, energyProduction, tableau: [{name: 'Venus Magnetizer'}]};
        v.players[0] = v.thisPlayer;
        return T.turn(v, db, undefined).plays.map((x) => x.id);
      };
      expect(at(0)).not.toContain('act:Venus Magnetizer');
      expect(at(1)).toContain('act:Venus Magnetizer');
    });

    it('plans a recorded position that is not the last generation, from cards in hand only', () => {
      const v = read('dense-plasma-source.json');
      const r = T.turn(v, cards, undefined);
      expect(r.last).toBe(false);
      const hand = new Set(v.cardsInHand.map((c: {name: string}) => `card:${c.name}`));
      for (const p of r.plays.filter((x) => x.kind === 'card')) expect(hand.has(p.id)).toBe(true);
      expect(r.plays.map((x) => x.id)).toContain('conv:heat');
      expect(r.cash.megacredits).toBeGreaterThanOrEqual(0);
    });
  });
});
