import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import path from 'node:path';
import {afterEach, describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load them the way the driver does.
type Dist = {mean: number; dist: Array<number>; atLeast: Array<number>; byGeneration?: Array<{generation: number; mean: number}>; cards: number};
type Forecast = {count: string; now: number; modelled: boolean; held: {cards: number; units: number; names: Array<string>; cost: number};
  pursue: Dist; baseline: Dist; binds: string; gensLeft: number; assumptions: Array<string>;
  supply: {pool: {cards: number; countCards: number}; shownPerGeneration: number; cardsExpected: number; units: number; depletion: {factor: number; source: string}};
  budget: {forLine: number; costPerCard: number; cards: number; megacredits: number; units: number}};
type PayerRow = {name: string; kind: string; where: string; timing: string; text: string; cost: number;
  worth: {pursue: number; without: number; gross?: number; playGeneration?: number; countAtPlay?: number; perUnit?: number; reach?: number; reachByEnd?: number; net?: number}};
type Thesis = {count: string; payers: Array<PayerRow>; now: number; forecast: Forecast; marginal: {perUnit: number; inModel: number; beyondModel: number};
  line: {needs: number; have: number; extraCards: number}; net: {pursue: number; without: number; delta: number}; failing: Array<{name: string; net: number}>};
type Rival = {color: string; count: string; now: number; expect: number; perUnit: number; inModel: number; payers: Array<{name: string; text: string}>};
type Payer = {name: string; kind: string; count: string; scope: string; timing: string; threshold?: number; pays: {unit: string; amount?: number; per?: number}; own?: number};
const require_ = createRequire(import.meta.url);
const T = require_('../claude-skill/terraforming-mars/scripts/thesis.js') as {
  hypergeometric: (N: number, K: number, n: number, k: number) => number;
  choose: (n: number, k: number) => number;
  supplyDistribution: (pool: {cards: number; countCards: number}, groups: Array<Array<{size: number; factor: number}>>) => {after: Array<Array<number>>; shown: Array<number>};
  takeChance: (x: number, size: number, factor: number, share: number) => number;
  countForecast: (view: unknown, count: string, opts?: Record<string, unknown>) => Forecast;
  thesisFor: (view: unknown, opts?: Record<string, unknown>) => {theses: Array<Thesis>; rivals: Array<Rival>; gensLeft: number};
  thesisLines: (view: unknown, context?: Record<string, unknown>) => Array<string>;
  thesisReport: (view: unknown, context?: Record<string, unknown>) => {lines: Array<string>; records: Array<Record<string, any>>};
  newRecords: (existing: string, records: Array<Record<string, any>>) => Array<Record<string, any>>;
  currentCount: (view: unknown, count: string, color?: string) => number;
  unitsOf: (name: string, count: string) => number;
  deckOf: (game: unknown) => Array<string>;
  parsePassed: (text: string) => Array<string>;
  setData: (d?: {payers?: unknown; priors?: unknown}) => void;
  DEFAULTS: Record<string, any>;
};
const V = require_('../claude-skill/terraforming-mars/scripts/value.js') as {
  WEIGHTS: Record<string, any>;
  unitValues: (ctx: unknown, gensLeft: number) => {tr: number; vp: number; megacreditsProd: number};
  contextFor: (view: unknown, color?: string) => unknown;
};
const PAYERS = require_('../claude-skill/terraforming-mars/references/payers.json') as {meta: {deckSize: number; perCount: Record<string, number>; skipped: {milestones: Array<string>}}; payers: Array<Payer>};
const effects = require_('../claude-skill/terraforming-mars/references/card-effects.json') as Record<string, {cost: number; tags: Array<string>; type: string}>;

// A five-player table by default; `me` is red. Only what thesis.js, value.js and clock.js read.
type PlayerPart = Record<string, unknown>;
const player = (color: string, o: PlayerPart = {}) => ({color, name: color.toUpperCase(), terraformRating: 20, megacredits: 0, megacreditProduction: 0,
  steel: 0, steelProduction: 0, steelValue: 2, titanium: 0, titaniumProduction: 0, titaniumValue: 3, plants: 0, plantProduction: 0, energy: 0,
  energyProduction: 0, heat: 0, heatProduction: 0, tableau: [] as Array<{name: string}>, tags: {} as Record<string, number>, cardsInHandNbr: 0, citiesCount: 0,
  coloniesCount: 0, fleetSize: 1, cardCost: 3, cardDiscount: 0, ...o});
const cards = (list: Array<string> = []) => list.map((name) => ({name}));
function view(o: {game?: PlayerPart; me?: PlayerPart; players?: Record<string, PlayerPart>; hand?: Array<string>; dealt?: Array<string>; corps?: Array<string>;
  preludes?: Array<string>; drafted?: Array<string>; waitingFor?: unknown; colors?: Array<string>} = {}) {
  const colors = o.colors ?? ['red', 'green', 'blue', 'yellow', 'black'];
  const players = colors.map((c) => player(c, c === 'red' ? o.me : o.players?.[c]));
  return {
    game: {generation: 1, phase: 'research', temperature: -30, oxygenLevel: 0, oceans: 0, venusScaleLevel: 0, deckSize: 300, discardPileSize: 0, spectatorId: 'stest', name: 'Test Game',
      step: 7, milestones: [] as Array<unknown>, awards: [] as Array<unknown>, spaces: [] as Array<unknown>, colonies: [] as Array<unknown>, passedPlayers: [] as Array<string>,
      gameOptions: {boardName: 'tharsis', draftVariant: true, bannedCards: [], includedCards: [],
        expansions: {corpera: true, promo: true, venus: true, colonies: true, prelude: true, prelude2: true, turmoil: false}}, ...(o.game ?? {})},
    players, thisPlayer: players[0], cardsInHand: cards(o.hand), dealtProjectCards: cards(o.dealt), dealtCorporationCards: cards(o.corps),
    dealtPreludeCards: cards(o.preludes), draftedCards: cards(o.drafted), pickedCorporationCard: [], waitingFor: o.waitingFor,
  };
}
// Measured parameters are replaced by stated ones in most tests, so that the arithmetic can be followed by hand.
const NONE = {priors: null};
// Element i of an array, as its element type (the config has noUncheckedIndexedAccess; a missing element fails the assertion that reads it).
const el = <X>(a: ReadonlyArray<X> | undefined, i: number): X => (a ?? [])[i] as X;
const defaultWeights = V.WEIGHTS.vpEnd === 12 && V.WEIGHTS.reinvestRate === 0.15 && V.WEIGHTS.flatGens === 2;

afterEach(() => T.setData({}));

describe('payers.json', () => {
  const find = (name: string, count: string) => PAYERS.payers.find((p) => p.name === name && p.count === count);
  it('holds the six cards that pay per Jovian tag, Saturn Systems and Rim Settler, with what each pays and when', () => {
    expect(find('Terraforming Ganymede', 'tag:jovian')).toMatchObject({kind: 'card', timing: 'once', scope: 'own', pays: {unit: 'tr', amount: 1}, own: 1});
    expect(find('Io Mining Industries', 'tag:jovian')).toMatchObject({timing: 'end', pays: {unit: 'vp', amount: 1}, own: 1});
    expect(find('Ganymede Colony', 'tag:jovian')).toMatchObject({timing: 'end', pays: {unit: 'vp', amount: 1}, own: 1});
    expect(find('Water Import From Europa', 'tag:jovian')).toMatchObject({timing: 'end', pays: {unit: 'vp', amount: 1}, own: 1});
    expect(find('Galilean Waystation', 'tag:jovian')).toMatchObject({timing: 'once', scope: 'all', pays: {unit: 'megacreditsProd', amount: 1}});
    expect(find('Hydrogen to Venus', 'tag:jovian')).toMatchObject({timing: 'once', pays: {unit: 'resource', resource: 'Floater', amount: 1}});
    expect(find('Saturn Systems', 'tag:jovian')).toMatchObject({kind: 'corporation', timing: 'continuous', scope: 'all', pays: {unit: 'megacreditsProd', amount: 1}, own: 1});
    expect(find('Rim Settler', 'tag:jovian')).toMatchObject({kind: 'milestone', timing: 'threshold', threshold: 3, pays: {unit: 'vp', amount: 5}});
  });
  it('is what the generator makes of the card data now', () => {
    // After card-effects.json, card-overrides.json or payer-exceptions.json changes: node tools/build-payers.cjs
    const out = execFileSync('node', [path.resolve(__dirname, '../tools/build-payers.cjs'), '--check'], {encoding: 'utf8'});
    expect(out).toMatch(/payers\.json is current/);
  });
  it('leaves out only the milestones known to count nothing a card adds to', () => {
    // Milestones are classified by the wording of their descriptions. When upstream rewords one (2026-12-27:
    // Philantropist, "non-negative VP" became "positive VP") it lands here after regeneration: teach build-payers.cjs
    // the new wording instead of adding the name to this list.
    expect(PAYERS.meta.skipped.milestones).toEqual([
      'Terraformer', 'Generalist', 'Polar Explorer', 'Networker', 'One Giant Step', 'Lunarchitect', 'Minimalist', 'Tropicalist',
      'Land Specialist', 'Martian', 'T. Collector', 'Firestarter', 'Terra Pioneer', 'Gambler', 'Coastguard', 'Irrigator',
      'Capitalist', 'Geologist', 'Tunneler', 'Risktaker', 'Purifier', 'Briber', 'Hydrologist', 'Landshaper', 'Lobbyist',
      'Merchant', 'Merchant3', 'Planetologist', 'Terraformer29', 'Thawer', 'Trader',
    ]);
    expect(find('Philantropist', 'cards:vp')).toMatchObject({kind: 'milestone', threshold: 5});
  });
  it('covers every kind of count, and reads "1 VP per 2" and "per 3" as printed', () => {
    for (const count of ['tag:science', 'tag:earth', 'tag:venus', 'events', 'cities', 'greeneries', 'colonies', 'resources:self', 'production:megacredits', 'cards:requirement']) {
      expect(PAYERS.meta.perCount[count], count).toBeGreaterThan(0);
    }
    expect(find('Medical Lab', 'tag:building')?.pays).toEqual({unit: 'megacreditsProd', amount: 1, per: 2}); // 1 M€ production per 2 building tags
    expect(find('Immigration Shuttles', 'cities')).toMatchObject({scope: 'all', timing: 'end', pays: {unit: 'vp', amount: 1, per: 3}});
    expect(find('Birds', 'resources:self')).toMatchObject({timing: 'end', pays: {unit: 'vp', amount: 1}});
    expect(find('Earth Office', 'tag:earth')?.pays).toMatchObject({unit: 'megacredits', amount: 3, discount: true});
    expect(find('Decomposers', 'tag:plant+microbe+animal')).toMatchObject({timing: 'continuous', pays: {unit: 'vp', amount: 1, per: 3}});
    expect(PAYERS.payers.length).toBe(Object.values(PAYERS.meta.perCount).reduce((a, b) => a + b, 0));
  });
});

describe('the deck and what counts', () => {
  it('builds the 396-card deck of these expansions, 24 of them Jovian', () => {
    const deck = T.deckOf(view().game);
    expect(deck.length).toBe(396); // 410 project cards in the modules, less 11 that need Turmoil, less the 3 base cards promo replaces
    expect(deck.length).toBe(PAYERS.meta.deckSize);
    expect(deck.filter((n) => T.unitsOf(n, 'tag:jovian') > 0).length).toBe(24);
    expect(deck).not.toContain('Deimos Down');
    expect(deck).toContain('Deimos Down:promo');
    // Without Venus the deck loses the Venus module and the cards that need it.
    const noVenus = T.deckOf({gameOptions: {expansions: {corpera: true, promo: true, prelude: true}}});
    expect(noVenus).not.toContain('Hydrogen to Venus');
    expect(noVenus).toContain('Terraforming Ganymede');
  });
  it('counts a tag only on cards that stay in play, and an event as an event', () => {
    expect(T.unitsOf('Terraforming Ganymede', 'tag:jovian')).toBe(1);
    expect(T.unitsOf('Research', 'tag:science')).toBe(2); // two science tags
    expect(T.unitsOf('Hydrogen to Venus', 'tag:space')).toBe(0); // an event: its space tag leaves play
    expect(T.unitsOf('Hydrogen to Venus', 'events')).toBe(1);
    expect(T.unitsOf('Hydrogen to Venus', 'events:space')).toBe(1);
    expect(T.unitsOf('Ganymede Colony', 'cities')).toBe(1);
    expect(T.unitsOf('Trees', 'tag:plant+microbe+animal')).toBe(1);
  });
  it('reads the count as it stands from the public view', () => {
    const v = view({me: {tags: {jovian: 2, event: 3, plant: 1, animal: 2}, citiesCount: 2, coloniesCount: 1, megacreditProduction: 7, tableau: [{name: 'Birds', resources: 4}]}});
    expect(T.currentCount(v, 'tag:jovian')).toBe(2);
    expect(T.currentCount(v, 'tag:plant+microbe+animal')).toBe(3);
    expect(T.currentCount(v, 'events')).toBe(3);
    expect(T.currentCount(v, 'cities')).toBe(2);
    expect(T.currentCount(v, 'colonies')).toBe(1);
    expect(T.currentCount(v, 'production:megacredits')).toBe(7);
    expect(T.currentCount(v, 'resources:Animal')).toBe(4);
    expect(T.currentCount(v, 'tag:jovian', 'green')).toBe(0);
  });
  it('reads the cards the driver recorded as passed, and nothing from the lines the seat wrote itself', () => {
    const text = 'gen 2 -> yellow: Directed Impactors, Luna Metropolis, Solar Logistics (kept: Hermetic Order of Mars)\ngen2 p1 -> yellow: Directed Impactors\ngen2 buy: Hermetic; dropped Convoy\ngen 3 -> black: Air Raid (kept: Saturn Surfing)\n';
    expect(T.parsePassed(text)).toEqual(['Directed Impactors', 'Luna Metropolis', 'Solar Logistics', 'Hermetic Order of Mars', 'Air Raid', 'Saturn Surfing']);
  });
});

describe('the supply arithmetic', () => {
  it('is hypergeometric', () => {
    expect(T.choose(10, 4)).toBe(210);
    // 4 cards from 10 of which 3 are marked: C(3,k) C(7,4-k) / 210 = 35, 105, 63, 7 over 210.
    expect(T.hypergeometric(10, 3, 4, 0)).toBeCloseTo(35 / 210, 12);
    expect(T.hypergeometric(10, 3, 4, 1)).toBeCloseTo(0.5, 12);
    expect(T.hypergeometric(10, 3, 4, 2)).toBeCloseTo(0.3, 12);
    expect(T.hypergeometric(10, 3, 4, 3)).toBeCloseTo(1 / 30, 12);
    expect(T.hypergeometric(10, 3, 4, 4)).toBe(0);
  });
  it('takes one card from a pack that shows any, with the pool shrinking between packs (a deck of 10, worked by hand)', () => {
    // Pool: 10 cards, 3 marked. A pack of 4 seen first-hand, then a pack of 3 that reaches us at half the deck rate.
    // Pack 1 shows X = 0, 1, 2, 3 marked with chance 1/6, 1/2, 3/10, 1/30; we take one unless X = 0.
    // Pack 2 is 3 of the 6 cards left, 3 - X of them marked; each marked card survives upstream with chance 1/2.
    //   X = 0: 0,1,2,3 marked with chance 1/20, 9/20, 9/20, 1/20 -> take with 0.5*9/20 + 0.75*9/20 + 0.875/20 = 0.60625
    //   X = 1: 0,1,2 marked with chance 4/20, 12/20, 4/20      -> take with 0.5*0.6 + 0.75*0.2 = 0.45
    //   X = 2: 1 marked among 6, in the pack with chance 1/2   -> take with 0.25
    //   X = 3: none left                                       -> 0
    // P(0 taken) = 1/6 * 0.39375 = 0.065625; P(2) = 0.5*0.45 + 0.3*0.25 = 0.3; P(1) = 0.634375; mean 1.234375.
    const r = T.supplyDistribution({cards: 10, countCards: 3}, [[{size: 4, factor: 1}, {size: 3, factor: 0.5}]]);
    expect(el(el(r.after, 0), 0)).toBeCloseTo(0.065625, 10);
    expect(el(el(r.after, 0), 1)).toBeCloseTo(0.634375, 10);
    expect(el(el(r.after, 0), 2)).toBeCloseTo(0.3, 10);
    expect(el(r.after, 0).reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
    expect(el(r.shown, 0)).toBeCloseTo(4 * 0.3 + 3 * 0.3 * 0.5, 12); // 1.65 marked cards shown
    // Independent packs at the deck share would give 1 - 0.7^4 = 0.76 for the first pack; the exact figure is 5/6.
    const first = T.supplyDistribution({cards: 10, countCards: 3}, [[{size: 4, factor: 1}]]);
    expect(el(el(first.after, 0), 1)).toBeCloseTo(5 / 6, 12);
  });
  it('gives the Jovian figures of the 396-card deck', () => {
    // 24 Jovian cards in 396. No Jovian card in a first pack of 4: (372*371*370*369)/(396*395*394*393) = 0.77797.
    const first = T.supplyDistribution({cards: 396, countCards: 24}, [[{size: 4, factor: 1}]]);
    expect(el(el(first.after, 0), 1)).toBeCloseTo(0.2220, 4);
    // All ten cards of a generation, nothing taken upstream: at least one Jovian with chance 0.469 (PRIORS.md section 2).
    const none = Array.from({length: 11}, (_, k) => T.hypergeometric(396, 24, 10, k));
    expect(1 - el(none, 0)).toBeCloseTo(0.469, 3);
    expect(none.reduce((s, p, k) => s + p * k, 0)).toBeCloseTo(0.606, 3); // 0.61 shown per generation
    // A pack that passed through hands where such cards go at 1.2 times the deck rate is richer, not poorer.
    expect(T.takeChance(0, 3, 1.2, 0.25)).toBeCloseTo(1 - Math.pow(1 - 0.2 * 0.25 / 0.75, 3), 12);
    expect(T.takeChance(2, 3, 0.75, 0.25)).toBeCloseTo(1 - 0.0625, 12);
  });
});

describe('countForecast', () => {
  const opening = () => view({dealt: ['Terraforming Ganymede', 'Trees', 'Sponsors', 'Mine', 'Birds', 'Lichen', 'Power Plant', 'Asteroid', 'Comet', 'Adaptation Technology'],
    corps: ['CrediCor', 'Ecoline'], preludes: ['Donation', 'Supplier', 'Biofuels', 'Loan'], waitingFor: {type: 'initialCards', title: 'Select', options: []}});

  it('at an opening with Terraforming Ganymede: the pool, the cards shown, and the two forecasts', () => {
    const f = T.countForecast(opening(), 'tag:jovian', {...NONE, gensLeft: 7});
    // The ten dealt cards are seen, one of them Jovian: 386 unseen, 23 Jovian.
    expect(f.supply.pool).toEqual({cards: 386, countCards: 23});
    // Shown per generation: 4 cards at 23/386 and 6 at 0.8 of that (depletion assumed): 8.8 * 23/386 = 0.524.
    expect(f.supply.shownPerGeneration).toBeCloseTo(0.52, 2);
    expect(f.supply.depletion).toMatchObject({factor: 0.8, source: 'assumed'});
    expect(f.assumptions.join('\n')).toMatch(/depletion 0\.8 assumed/);
    expect(f.assumptions.join('\n')).toMatch(/not trying: 0\.7 of a random draw assumed/);
    expect(f.assumptions.join('\n')).toMatch(/rivals assumed not to take these cards harder/);
    expect(f.assumptions.join('\n')).toMatch(/50% of cash and income assumed free/);
    expect(f.now).toBe(0);
    expect(f.held).toMatchObject({cards: 1, units: 1, names: ['Terraforming Ganymede'], cost: 36}); // 33 to play, 3 to keep
    // Seven drafts. A draft adds one card for each pack with a surviving Jovian card: about
    // 0.218 + 3*0.0596*0.8 + 2*0.0596*0.8 + 0.0596*0.8 = 0.50, so about 3.5 cards and 4.5 tags with its own.
    expect(f.supply.cardsExpected).toBeGreaterThan(3.3);
    expect(f.supply.cardsExpected).toBeLessThan(3.6);
    // The line's budget is half of about 300 M€: 36 for the card itself (a bare forecast charges every held card
    // to the line) and five more at 23, six cards in all. So the top of the distribution is cut off, and the mean
    // is a little under 1 + 3.5.
    expect(f.budget.cards).toBeGreaterThan(5.5);
    expect(f.pursue.mean).toBeLessThanOrEqual(1 + f.supply.cardsExpected);
    expect(f.pursue.mean).toBeGreaterThan(1 + f.supply.cardsExpected - 0.25);
    expect(el(f.pursue.atLeast, 8)).toBe(0);
    expect(f.binds).toBe('supply');
    expect(el(f.pursue.atLeast, 0)).toBeCloseTo(1, 6);
    expect(el(f.pursue.atLeast, 1)).toBeCloseTo(1, 6); // its own tag is certain
    expect(el(f.pursue.atLeast, 3)).toBeGreaterThan(el(f.pursue.atLeast, 5));
    expect(f.pursue.dist.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 3);
    // Not trying: value.js's cards played a generation (3.25) for 8 generations is 26 plays, a random draw from the
    // pool thinned to 0.7: 26 * 23/386 * 0.7 = 1.08 (Terraforming Ganymede itself is not played without the plan).
    const plays = Math.round(V.WEIGHTS.cardsPlayedPerGen * 8);
    expect(f.baseline.mean).toBeCloseTo(plays * 23 / 386 * 0.7, 2);
    if (V.WEIGHTS.cardsPlayedPerGen === 3.25) expect(f.baseline.mean).toBe(1.08);
    expect(el(f.pursue.byGeneration, 0)).toMatchObject({generation: 1});
    expect(el(f.pursue.byGeneration, 7).mean).toBeGreaterThan(el(f.pursue.byGeneration, 3).mean);
  });

  it('reads depletion and the untried count from the table\'s priors when they are there, and says which is measured', () => {
    const priors = {depletion: {laterPicksTagShare: {jovian: {ratio: 0.62, shrunkRatio: 0.75, k: 11}}},
      tagsAtEnd: {jovian: {all: {none: {value: 1.29, shrunk: 1.4, n: 41, prior: {value: 1.83}}}}}, table: {projectCardsPlayedPerGeneration: {value: 3.25}}};
    const f = T.countForecast(opening(), 'tag:jovian', {priors, gensLeft: 7});
    expect(f.supply.depletion).toMatchObject({factor: 0.75, source: 'measured', n: 11});
    expect(f.supply.shownPerGeneration).toBeCloseTo((4 + 6 * 0.75) * 23 / 386, 2); // 0.51
    expect(f.assumptions.join('\n')).not.toMatch(/depletion/);
    // 3.25 plays a generation for 8 generations = 26 plays; 26 * 23/386 * (1.4 / 1.83) = 1.185.
    expect(f.baseline.mean).toBeCloseTo(26 * 23 / 386 * 1.4 / 1.83, 2);
  });

  it('removes from the pool every card the seat has seen: tableaus, hand, the pack, what it passed', () => {
    const v = view({game: {generation: 3, phase: 'drafting'}, hand: ['Io Mining Industries'], drafted: [],
      players: {green: {tableau: [{name: 'Ganymede Colony'}, {name: 'Saturn Systems'}], tags: {jovian: 2}}},
      waitingFor: {type: 'card', title: 'Select a card to keep and pass the rest to green', cards: cards(['Jovian Lanterns', 'Trees', 'Mine', 'Sponsors'])}});
    const f = T.countForecast(v, 'tag:jovian', {...NONE, gensLeft: 5, passed: 'gen 2 -> green: Water Import From Europa, Comet (kept: Birds)\n'});
    // Seen: Io Mining, Ganymede Colony (Saturn Systems is not a project card), 4 in the pack, 3 in passed.md = 9 cards, 4 of them Jovian.
    expect(f.supply.pool).toEqual({cards: 387, countCards: 20});
    // Held: Io Mining Industries in hand and one card from the pack in front of us.
    expect(f.held.names).toEqual(['Io Mining Industries', 'Jovian Lanterns']);
    expect(f.held.cost).toBe(41 + 20 + 3);
    // This generation's draft still has packs of 3 and 2 and the last card to come; then five drafts.
    const noPack = T.countForecast(view({game: {generation: 3, phase: 'action'}}), 'tag:jovian', {...NONE, gensLeft: 5});
    expect(f.supply.cardsExpected).toBeGreaterThan(noPack.supply.cardsExpected * 0.95);
    // A rival's forecast uses the same pool and nothing from our hand.
    const g = T.countForecast(v, 'tag:jovian', {...NONE, gensLeft: 5, color: 'green'});
    expect(g.now).toBe(2);
    expect(g.held.cards).toBe(0);
  });

  it('is limited by the budget when the cards cost more than the seat can spare', () => {
    // Generation 9 of a game with two more production phases: income no longer grows. 10 M€ in hand and an income
    // of 20 (TR 20, no production) give 10, 30, 50 M€ by the end; half of it is free for the line: 25 M€.
    const v = view({game: {generation: 9, phase: 'action'}, me: {megacredits: 10}});
    const f = T.countForecast(v, 'tag:building', {...NONE, gensLeft: 2});
    const building = T.deckOf(v.game).map((n) => effects[n]).filter((c) => c !== undefined && c.type !== 'event' && c.tags.includes('building'));
    expect(building.length).toBe(96);
    const cost = building.reduce((s, c) => s + (c?.cost ?? 0), 0) / 96 + 3; // mean printed cost, plus 3 to keep the card
    expect(f.budget.megacredits).toBe(50);
    expect(f.budget.forLine).toBe(25);
    expect(f.budget.costPerCard).toBeCloseTo(cost, 2);
    expect(f.budget.cards).toBeCloseTo(25 / cost, 2); // about 1.7 cards
    // The supply would allow about 1.7 a draft (a first pack has one with chance 0.67), 3.4 in two drafts.
    expect(f.supply.cardsExpected).toBeGreaterThan(3);
    expect(f.binds).toBe('budget');
    expect(f.pursue.mean).toBeLessThanOrEqual(25 / cost + 0.01);
    expect(f.pursue.mean).toBeGreaterThan(25 / cost - 0.15); // short of the cap only when the supply fails too
    expect(el(f.pursue.atLeast, 3)).toBe(0); // never a third card
    // With money, the same seat is limited by what it is shown.
    const rich = T.countForecast(view({game: {generation: 9, phase: 'action'}, me: {megacredits: 200}}), 'tag:building', {...NONE, gensLeft: 2});
    expect(rich.binds).toBe('supply');
    expect(rich.pursue.mean).toBeCloseTo(rich.supply.cardsExpected * 1, 0);
  });

  it('says so when it has no supply model for a count', () => {
    const f = T.countForecast(view({me: {megacreditProduction: 4}}), 'production:megacredits');
    expect(f.modelled).toBe(false);
    expect(f.pursue.mean).toBe(4);
    expect(f.assumptions.join(' ')).toMatch(/no supply model/);
  });
});

describe('thesisFor', () => {
  // The last generation (no production phase to come): a TR and a VP are both worth vpEnd.
  const last = (jovian: number, o: PlayerPart = {}) => view({game: {generation: 9, phase: 'action', temperature: 6, oxygenLevel: 13, oceans: 9},
    hand: ['Terraforming Ganymede'], me: {megacredits: 40, tags: {jovian}, ...o}});
  const tg = (v: unknown) => {
    const t = T.thesisFor(v, {...NONE, gensLeft: 0}).theses.find((x) => x.count === 'tag:jovian');
    return {t, row: t?.payers.find((r) => r.name === 'Terraforming Ganymede')};
  };
  const W = V.WEIGHTS;
  // What value.js adds for the card's own two tags in the last generation: (jovian + space baseline) faded to a quarter.
  const tagsPart = (W.tag.jovian + W.tag.space) * Math.min(1, 1 / W.tagFadeGens);

  it('prices Terraforming Ganymede at one tag and at five', () => {
    const one = tg(last(0)), five = tg(last(4));
    const U = V.unitValues(V.contextFor(last(0)), 0);
    // With no other Jovian tag it raises TR once (its own tag) and scores 2 VP; with four in play, five times.
    expect(one.row?.worth.countAtPlay).toBe(1);
    expect(five.row?.worth.countAtPlay).toBe(5);
    expect(one.row?.worth.gross).toBeCloseTo(1 * U.tr + 2 * U.vp + tagsPart, 1);
    expect(five.row?.worth.gross).toBeCloseTo(5 * U.tr + 2 * U.vp + tagsPart, 1);
    expect(one.row).toMatchObject({where: 'hand', timing: 'once', text: '+1 TR per tag', cost: 33});
    expect(one.row?.worth.playGeneration).toBe(9);
    expect(five.t?.marginal.perUnit).toBeCloseTo(U.tr, 1); // one more Jovian tag is one more TR
    expect(five.t?.net.pursue).toBeCloseTo(5 * U.tr + 2 * U.vp + tagsPart - 33, 1);
  });
  it.runIf(defaultWeights)('with the default weights that is 36.5 and 84.5 M€ against a cost of 33', () => {
    // TR = VP = 12 in the last generation; tags (1.5 + 0.5) / 4 = 0.5. One tag: 12 + 24 + 0.5. Five: 60 + 24 + 0.5.
    expect(tg(last(0)).row?.worth.gross).toBe(36.5);
    expect(tg(last(4)).row?.worth.gross).toBe(84.5);
    expect(tg(last(4)).t?.net.pursue).toBe(51.5);
    expect(tg(last(4)).t?.marginal.perUnit).toBe(12);
  });

  it('waits for the money, and prices the wait: M€ of a later generation are worth less now', () => {
    // No card to come (packs of nothing), four Jovian tags in play, three production phases left, no cash and an
    // income of 20. Terraforming Ganymede (33) can be paid for after two incomes, with one phase left; waiting one
    // more generation would lose the last TR income. Then: 5 TR + 2 VP + its tags, less 33, in M€ of that time;
    // in M€ of now that is times m(1) / m(3), which is VP(3) / VP(1).
    const v = view({game: {generation: 9, phase: 'action'}, hand: ['Terraforming Ganymede'], me: {megacredits: 0, tags: {jovian: 4}}});
    const t = T.thesisFor(v, {...NONE, gensLeft: 3, packs: [0, 0, 0, 0]}).theses.find((x) => x.count === 'tag:jovian');
    const row = t?.payers.find((r) => r.name === 'Terraforming Ganymede');
    const ctx = V.contextFor(v);
    const U1 = V.unitValues(ctx, 1), U3 = V.unitValues(ctx, 3);
    const tags1 = (W.tag.jovian + W.tag.space) * Math.min(1, 2 / W.tagFadeGens);
    expect(t?.forecast.pursue.mean).toBe(5);
    expect(row?.worth.playGeneration).toBe(11);
    expect(row?.worth.gross).toBeCloseTo(5 * U1.tr + 2 * U1.vp + tags1, 1);
    expect(row?.worth.net).toBeCloseTo((5 * U1.tr + 2 * U1.vp + tags1 - 33) * U3.vp / U1.vp, 1);
    // Default weights: TR 13, VP 12, tags 1 with one phase left: 65 + 24 + 1 - 33 = 57 then, 57 / 1.15 = 49.6 now.
    if (defaultWeights) expect(row?.worth.net).toBe(49.6);
  });

  it('plays a one-shot payer late enough to count the tags, and not before it can be paid for', () => {
    const v = view({dealt: ['Terraforming Ganymede', 'Trees', 'Sponsors', 'Mine', 'Birds', 'Lichen', 'Power Plant', 'Asteroid', 'Comet', 'Adaptation Technology'],
      corps: ['Ecoline'], waitingFor: {type: 'initialCards', title: 'Select', options: []}});
    const t = T.thesisFor(v, {...NONE, gensLeft: 7}).theses.find((x) => x.count === 'tag:jovian');
    const row = t?.payers.find((r) => r.name === 'Terraforming Ganymede');
    // Each generation of waiting adds about half a tag, worth more than the TR income given up: the last generation.
    expect(row?.worth.playGeneration).toBe(8);
    expect(row?.worth.countAtPlay).toBeGreaterThan(4);
    expect(row?.cost).toBe(36);
    // Pursued, it is worth more than left to chance, and the difference is the extra tags at a TR each.
    expect(row?.worth.pursue).toBeGreaterThan(row?.worth.without ?? Infinity);
    expect(t?.net.delta).toBeGreaterThan(5);
    expect(t?.line.needs).toBeGreaterThan(60); // three or so Jovian cards at about 23 M€ each
    expect(t?.line.have).toBeGreaterThan(t?.line.needs ?? 0);
    // A poor seat cannot play it in generation 1: with 36 M€ and nothing else it is not played before it is paid for.
    const poor = T.thesisFor(view({game: {generation: 9, phase: 'action'}, hand: ['Terraforming Ganymede'], me: {megacredits: 20, terraformRating: 5}}), {...NONE, gensLeft: 0});
    expect(el(poor.theses.find((x) => x.count === 'tag:jovian')?.payers, 0).worth).toMatchObject({unaffordable: true});
  });

  it('prices what a Jovian card is worth to a rival holding Saturn Systems and Io Mining Industries', () => {
    const v = view({game: {generation: 5, phase: 'action'},
      players: {green: {tableau: cards(['Saturn Systems', 'Io Mining Industries']), tags: {jovian: 2, space: 1}, megacreditProduction: 6}}});
    const r = T.thesisFor(v, {...NONE, gensLeft: 4}).rivals.find((x) => x.color === 'green' && x.count === 'tag:jovian');
    const U = V.unitValues(V.contextFor(v, 'green'), 4);
    // One more Jovian tag: a step of M€ production (Saturn Systems) and a VP (Io Mining Industries).
    expect(r?.perUnit).toBeCloseTo(U.megacreditsProd + U.vp, 1);
    expect(r?.now).toBe(2);
    expect(r?.payers.map((p) => p.name).sort()).toEqual(['Io Mining Industries', 'Saturn Systems']);
    expect(r?.expect).toBeGreaterThan(2);
    // value.js already credits both in its line for that player (a trigger and a per-tag VP card in play).
    expect(r?.inModel).toBeGreaterThan(0);
    // A rival with nothing that pays per count is not listed.
    expect(T.thesisFor(v, {...NONE, gensLeft: 4}).rivals.filter((x) => x.color === 'blue')).toEqual([]);
  });
  it.runIf(defaultWeights)('with the default weights that is 12.2 M€: 3.14 for the production and 9.07 for the VP', () => {
    // Four phases left: m4 = 1.15^2 = 1.3225. VP = 12 / 1.3225 = 9.0737; production = (1 + 1 + 1 + 1.15) / 1.3225 = 3.1380.
    const v = view({game: {generation: 5, phase: 'action'}, players: {green: {tableau: cards(['Saturn Systems', 'Io Mining Industries']), tags: {jovian: 2}}}});
    expect(T.thesisFor(v, {...NONE, gensLeft: 4}).rivals.find((x) => x.color === 'green')?.perUnit).toBe(12.2);
  });

  it('prices a milestone as a race for a slot, not as a count', () => {
    const game = {generation: 2, phase: 'action', milestones: [{name: 'Rim Settler', scores: []}, {name: 'Mayor', scores: []}]};
    const v = view({game, hand: ['Ganymede Colony', 'Io Mining Industries'], me: {megacredits: 60, tags: {jovian: 1}}});
    // All three milestones gone by generation 4 in every recorded game but one: a late third tag wins nothing.
    const priors = {timing: {claims: {milestones: {bySlot: {3: {hist: {3: 5, 4: 5}}}}}}};
    const t = T.thesisFor(v, {priors, gensLeft: 6}).theses.find((x) => x.count === 'tag:jovian');
    const rim = t?.payers.find((r) => r.name === 'Rim Settler');
    // Two Jovian cards in hand make three tags at once: the threshold is met in the generation we are in.
    expect(rim?.worth.reach).toBeCloseTo(1, 6);
    // One card short, the race is open only while a slot is: generation 3 with chance (5 + 2.5) / 10, 4 with 2.5 / 10, then never.
    const short = T.thesisFor(view({game, hand: ['Ganymede Colony'], me: {megacredits: 60, tags: {jovian: 1}}}), {priors, gensLeft: 6}).theses.find((x) => x.count === 'tag:jovian');
    const rim2 = short?.payers.find((r) => r.name === 'Rim Settler');
    expect(rim2?.worth.reachByEnd).toBeGreaterThan(0.8); // a third Jovian tag by the end is likely
    expect(rim2?.worth.reach).toBeLessThan(0.45); // in time for a slot is not
    expect(rim2?.worth.reach).toBeGreaterThan(0.05);
    // A milestone that is claimed, or a game with three claimed, pays nothing.
    const gone = view({game: {...game, milestones: [{name: 'Rim Settler', color: 'blue', scores: []}]}, hand: ['Ganymede Colony'], me: {megacredits: 60, tags: {jovian: 1}}});
    expect(T.thesisFor(gone, {priors, gensLeft: 6}).theses.find((x) => x.count === 'tag:jovian')?.payers.some((r) => r.name === 'Rim Settler')).toBe(false);
  });

  it('does not count twice what value.js already puts in a tag card\'s own net', () => {
    // Io Mining Industries in play: value.js credits a Jovian card with its VP (the draft line says "scores on
    // their Io Mining Industries"). The thesis adds nothing beyond that for it.
    const v = view({game: {generation: 5, phase: 'action'}, me: {megacredits: 30, tableau: cards(['Io Mining Industries']), tags: {jovian: 1, space: 1}}});
    const t = T.thesisFor(v, {...NONE, gensLeft: 4}).theses.find((x) => x.count === 'tag:jovian');
    const U = V.unitValues(V.contextFor(v), 4);
    expect(t?.marginal.perUnit).toBeCloseTo(U.vp, 1);
    expect(t?.marginal.inModel).toBeCloseTo(U.vp, 0);
    expect(t?.marginal.beyondModel).toBeLessThan(1);
    // Terraforming Ganymede in hand is not in value.js's reading of a Jovian card at all.
    const held = view({game: {generation: 5, phase: 'action'}, hand: ['Terraforming Ganymede'], me: {megacredits: 30}});
    const h = T.thesisFor(held, {...NONE, gensLeft: 4}).theses.find((x) => x.count === 'tag:jovian');
    expect(h?.marginal.inModel).toBe(0);
    expect(h?.marginal.beyondModel).toBeGreaterThan(5);
  });
});

describe('thesisLines and the forecast log', () => {
  const opening = () => view({dealt: ['Terraforming Ganymede', 'Trees', 'Sponsors', 'Mine', 'Birds', 'Lichen', 'Power Plant', 'Asteroid', 'Comet', 'Adaptation Technology'],
    corps: ['Saturn Systems', 'Ecoline'], preludes: ['Donation', 'Supplier', 'Biofuels', 'Loan'], waitingFor: {type: 'initialCards', title: 'Select', options: []}});

  it('writes the opening thesis numbers first, on one line, and at most six lines', () => {
    const lines = T.thesisLines(opening(), {kind: 'opening', ...NONE});
    expect(lines.length).toBeGreaterThan(0);
    expect(lines.length).toBeLessThanOrEqual(6);
    const jovian = lines.find((l) => l.startsWith('THESIS jovian:'));
    expect(jovian).toMatch(/Terraforming Ganymede \(\+1 TR per tag\)/);
    expect(jovian).toMatch(/Saturn Systems \(\+1 M€ production per tag in play\)/);
    expect(jovian).toMatch(/Tags now 0 \(\+\d held\); if pursued expect \d\.\d by the end \(supply binds; 0\.5 shown per generation, depletion assumed 0\.8\), \d(\.\d)? if not/);
    expect(jovian).toMatch(/TG then worth ~\d+ played in generation \d with \d(\.\d)? against 36: [+-]\d+ now/);
    expect(jovian).toMatch(/each Jovian card adds ~\+\d+ beyond its own net; needs ~\d+ M€ of tag cards, you will have ~\d+/);
    expect(jovian).toMatch(/pursue [+-]\d+ against [+-]\d+: [+-]\d+\./);
    expect(jovian).not.toMatch(/NaN|undefined/);
  });

  it('warns in one line when a held payer has gone out of the money', () => {
    // The last generation, no Jovian tag in play, Io Mining Industries (41 M€) in hand: one VP for its own tag.
    const v = view({game: {generation: 9, phase: 'action'}, hand: ['Io Mining Industries'], me: {megacredits: 50}});
    const lines = T.thesisLines(v, {kind: 'brief', ...NONE, gensLeft: 0});
    expect(el(lines, 0)).toMatch(/^THESIS jovian failing: 0 tags at generation 9, expect 1; Io Mining Industries now nets -\d+: sell it or stop paying for tags$/);
    expect(lines.length).toBe(1);
  });

  it('at a draft prints the receiver of the pack first, then rivals the model\'s own line does not already cover', () => {
    const v = view({game: {generation: 4, phase: 'drafting'},
      players: {blue: {tableau: cards(['Martian Zoo']), tags: {earth: 3}}, black: {tableau: cards(['Point Luna']), tags: {earth: 2}},
        yellow: {tableau: cards(['Saturn Systems']), tags: {jovian: 1}}, green: {tableau: cards(['Earth Office']), tags: {earth: 1}}},
      waitingFor: {type: 'card', title: 'Select a card to keep and pass the rest to yellow', cards: cards(['Jovian Lanterns', 'Trees', 'Mine', 'Sponsors'])}});
    const lines = T.thesisLines(v, {kind: 'draft', receiver: 'yellow', ...NONE});
    const rivals = lines.filter((l) => l.startsWith('RIVAL'));
    expect(el(rivals, 0)).toMatch(/^RIVAL yellow \(gets this pack\) jovian: Saturn Systems \(\+1 M€ production per tag in play\) in play; 1 tag now, expect \d(\.\d)?; each Jovian card is worth ~\+\d+ to them on top of the card/);
    // Sponsors has an Earth tag. Martian Zoo's animal per Earth tag is not in value.js: printed.
    expect(rivals.some((l) => l.startsWith('RIVAL blue earth: Martian Zoo (+1 M€ production per tag) in play; 3 tags now'))).toBe(true);
    // Point Luna's card per Earth tag is already in the model's draft line for that player, and a discount in
    // play (Earth Office) is already in every card's cost: neither gets a line.
    expect(lines.join('\n')).not.toMatch(/Point Luna|Earth Office/);
    expect(lines.length).toBeLessThanOrEqual(6);
    // In `brief` there is no pack to filter by: the rivals a unit is worth most to.
    const brief = T.thesisLines({...v, waitingFor: undefined, game: {...v.game, phase: 'action'}}, {kind: 'brief', ...NONE});
    expect(brief.some((l) => l.startsWith('RIVAL'))).toBe(true);
  });

  it('returns one record per forecast shown, with the distribution, the limits and what was assumed', () => {
    const r = T.thesisReport(opening(), {kind: 'opening', ...NONE});
    const rec = r.records.find((x) => x.count === 'tag:jovian' && x.color === 'red');
    expect(rec).toMatchObject({game: 'stest', name: 'Test Game', generation: 1, kind: 'opening', color: 'red', viewer: 'red', count: 'tag:jovian', now: 0});
    expect(rec?.pursue.atLeast.length).toBe(11);
    expect(rec?.pursue.mean).toBeGreaterThan(rec?.baseline.mean);
    expect(rec?.limits).toMatchObject({binds: 'supply', pool: {cards: 386, countCards: 23}, depletion: {source: 'assumed'}});
    expect(rec?.assumptions.length).toBeGreaterThan(2);
    expect(() => JSON.stringify(r.records)).not.toThrow();
    expect(r.records.length).toBe(r.lines.length);
  });

  it('prints nothing, and does not throw, when nothing pays per count or the view is not a game in progress', () => {
    expect(T.thesisLines(view({game: {generation: 3, phase: 'action'}, hand: ['Trees']}), {...NONE})).toEqual([]);
    expect(T.thesisLines(view({game: {phase: 'end'}}))).toEqual([]);
    expect(T.thesisLines({})).toEqual([]);
  });
});

describe('score-forecasts', () => {
  it('sets each logged forecast beside the count at the end, once per moment', async () => {
    const tool = '../tools/score-forecasts.mjs';
    const S = await import(/* @vite-ignore */ tool) as {
      readForecasts: (text: string) => Array<Record<string, any>>;
      score: (record: unknown, forecasts: Array<Record<string, any>>) => {rows: Array<Record<string, any>>; summary: Array<Record<string, any>>; skipped: number};
      format: (r: unknown, name?: string) => string;
    };
    const v = view({dealt: ['Terraforming Ganymede', 'Trees'], corps: ['Ecoline'], waitingFor: {type: 'initialCards', title: 'Select', options: []}});
    const first = T.thesisReport(v, {kind: 'opening', ...NONE}).records.filter((r) => r.count === 'tag:jovian');
    expect(first.length).toBe(1);
    // The same prompt printed again adds nothing; a forecast of another game is left out of the score.
    const shown = el(first, 0);
    expect(T.newRecords(JSON.stringify(shown) + '\n', first)).toEqual([]);
    const other = {...shown, game: 'sother', name: 'Other', key: 'sother|x'};
    const text = [shown, shown, other].map((r) => JSON.stringify(r)).join('\n') + '\nnot json\n';
    const forecasts = S.readForecasts(text);
    expect(forecasts.length).toBe(2);
    // The game ended with red on 5 Jovian tags and green on 1.
    const end = view({game: {generation: 8, phase: 'end'}, me: {tags: {jovian: 5}}, players: {green: {tags: {jovian: 1}}}});
    const result = S.score({summary: {name: 'Test Game'}, final: {game: end.game, players: end.players}}, forecasts);
    expect(result.skipped).toBe(1);
    expect(result.rows.length).toBe(1);
    const row = el(result.rows, 0);
    expect(row).toMatchObject({count: 'tag:jovian', color: 'red', own: true, generation: 1, kind: 'opening', now: 0, ended: 5});
    expect(row.errorPursued).toBeCloseTo(shown.pursue.mean - 5, 2);
    expect(row.errorBaseline).toBeCloseTo(shown.baseline.mean - 5, 2);
    expect(row.pAtLeastEnded).toBe(shown.pursue.atLeast[5]);
    expect(result.summary).toEqual([expect.objectContaining({count: 'tag:jovian', whose: 'own', n: 1, meanErrorPursued: row.errorPursued})]);
    expect(S.format(result, 'Test Game')).toMatch(/FORECASTS AGAINST OUTCOME: Test Game \(1 forecasts; 1 in the file are for other games\)/);
  });
});
