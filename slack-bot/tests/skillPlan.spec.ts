import {createRequire} from 'node:module';
import {describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the module the way the driver does.
// Every expected number below is worked by hand in the comment above it, from the rules and from card facts in
// references/card-effects.json (costs, tags, requirements): none is read back from the code under test.
type Any = Record<string, any>;
type View = {game: Any; thisPlayer: Any; players: Array<Any>; cardsInHand: Array<{name: string; calculatedCost?: number}>; waitingFor?: Any};
const P = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/plan.js') as {
  rollout: (view: View, plan: unknown, opts?: Any) => Any;
  compare: (view: View, plans: Array<unknown>, opts?: Any) => Any;
  buyAdvice: (view: View, offered: Array<string>, opts?: Any) => Any;
  parsePlans: (text: string, view?: View) => Array<Any>;
  pricePlan: (view: View, text: string, args?: Array<string>, opts?: Any) => {text: string; records: Array<Any>};
  buyAdviceCommand: (view: View, args?: Array<string>, opts?: Any) => {text: string; advice: Array<Any>};
  forecastRecord: (view: View, r: Any) => Any;
  rolloutText: (r: Any) => string;
  compareText: (c: Any) => string;
  buyAdviceText: (a: Any) => string;
  PACE: Array<number>;
};

const SEAT = {megacredits: 0, megacreditProduction: 0, steel: 0, steelProduction: 0, steelValue: 2, titanium: 0, titaniumProduction: 0, titaniumValue: 3,
  plants: 0, plantProduction: 0, energy: 0, energyProduction: 0, heat: 0, heatProduction: 0, terraformRating: 20, tags: {}, tableau: [],
  citiesCount: 0, coloniesCount: 0, fleetSize: 1, tradesThisGeneration: 0, actionsThisGeneration: [], cardCost: 3};
type Setup = {game?: Any; me?: Any; hand?: Array<[name: string, cost?: number]>; tableau?: Array<[name: string, resources?: number]>; waitingFor?: Any};
/**
 * Orange's view at the start of generation 8 against red and blue, no Venus, no colonies. Unless `setup.game`
 * says otherwise the temperature and the oxygen are at their maxima and one ocean is left, so that no track
 * gives TR by accident and the table's pace (56% of one step) closes nothing before the last generation.
 */
function view(setup: Setup = {}): View {
  const me = {...SEAT, color: 'orange', name: 'Claude', ...setup.me, tableau: (setup.tableau ?? []).map(([name, resources]) => ({name, resources: resources ?? 0}))};
  const red = {...SEAT, color: 'red', name: 'Red'}, blue = {...SEAT, color: 'blue', name: 'Blue'};
  return {thisPlayer: me, players: [me, red, blue], cardsInHand: (setup.hand ?? []).map(([name, calculatedCost]) => ({name, calculatedCost})), waitingFor: setup.waitingFor,
    game: {generation: 8, phase: 'research', spectatorId: 's-test', temperature: 8, oxygenLevel: 14, oceans: 8, venusScaleLevel: undefined, spaces: [], milestones: [], awards: [],
      colonies: [], passedPlayers: [], gameOptions: {boardName: 'Tharsis', expansions: {venus: false}}, ...setup.game}};
}
const RAW = {lastGen: 9, fill: false, sensitivity: false, means: false};

describe('rollout: a two-generation plan with a production card and a standard project', () => {
  // Generation 8 of 9. 30 M€, M€ production 5, TR 25. Temperature -10 (9 steps left), oxygen 10 (4), oceans 5 (4).
  const v = () => view({me: {megacredits: 30, megacreditProduction: 5, terraformRating: 25}, hand: [['Sponsors', 6]], game: {temperature: -10, oxygenLevel: 10, oceans: 5}});
  const plan = {name: 'main', gens: {8: ['Sponsors'], 9: ['sp asteroid']}};

  it('steps cash, production, TR and the tracks exactly', () => {
    const r = P.rollout(v(), plan, RAW);
    // Gen 8: Sponsors costs 6 -> 24 M€, M€ production 7.
    expect(r.gens[0]).toMatchObject({gen: 8, cashBefore: 30, cashAfter: 24, tr: 25});
    expect(r.gens[0].production.megacredits).toBe(7);
    // Between the generations the table closes 56% of what is open: temperature 0.56 x 9 = 5.04 -> 5 steps (-10 -> 0),
    // oxygen 0.56 x 4 = 2.24 -> 2 (10 -> 12), oceans 2 (5 -> 7). Income 7 + TR 25 = 32 -> 56 M€.
    expect(r.gens[1].cashBefore).toBe(56);
    // Gen 9: the asteroid costs 14 -> 42 M€, temperature 0 -> 2, TR 26. No ocean bonus: 0 C was reached by the table.
    expect(r.gens[1]).toMatchObject({cashAfter: 42, tr: 26});
    expect(r.gens[1].globals).toMatchObject({temperature: 2, oxygen: 12, oceans: 7});
    // The view carries no VP breakdown, so the total is the TR alone: 25 now, 26 at the end.
    expect(r.vpNow).toBe(25);
    expect(r.vp).toBe(26);
    expect(r.bySource).toEqual({terraformRating: 26, milestones: 0, awards: 0, greenery: 0, city: 0, victoryPoints: 0});
    expect(r.left.megacredits).toBe(42);
  });

  it('prices each play: 14 M€ per VP for the asteroid, none for Sponsors', () => {
    const r = P.rollout(v(), plan, RAW);
    expect(r.plays.map((p: Any) => [p.label, p.gen, p.paid, p.vp, p.perVp])).toEqual([['Sponsors', 8, 6, 0, undefined], ['sp Asteroid', 9, 14, 1, 14]]);
  });

  it('shows by leave-one-out that production bought one generation from the end returns less than it cost', () => {
    const r = P.rollout(v(), plan, {...RAW, marginal: true});
    // Without Sponsors: 30 + 5 + 25 = 60 at gen 9, asteroid -> 46 M€ and the same 26 VP. With it: 42 M€.
    expect(r.plays[0].marginalVp).toBe(0);
    expect(r.plays[1].marginalVp).toBe(1);
    const without = P.rollout(v(), {gens: {9: ['sp asteroid']}}, RAW);
    expect(without.left.megacredits).toBe(46);
  });

  it('says what the plan scores if the game ends a generation sooner', () => {
    const r = P.rollout(v(), plan, {lastGen: 9, fill: false});
    // Gen 8 is then the last: Sponsors is played, the asteroid never. 25 VP.
    expect(r.early).toEqual({lastGen: 8, vp: 25, lost: ['sp Asteroid']});
  });

  it('logs the prediction in the shape the scorer reads', () => {
    const r = P.rollout(v(), plan, RAW);
    expect(P.forecastRecord(v(), r)).toEqual({key: 's-test|orange|plan|main|g8|research|9|26|2', kind: 'plan', v: 1, game: 's-test', name: undefined, color: 'orange', player: 'Claude', viewer: 'orange', generation: 8, phase: 'research', plan: 'main',
      lastGen: 9, lastGenSource: 'given', vp: 26, vpBySource: {terraformRating: 26, milestones: 0, awards: 0, greenery: 0, city: 0, victoryPoints: 0}, vpPlan: 26, vpFill: 0,
      cashByGen: {8: {before: 30, after: 24}, 9: {before: 56, after: 42}}, trByGen: {8: 25, 9: 26}, playGen: {'Sponsors': 8, 'sp:asteroid': 9}, unplayed: [], theses: []});
  });
});

describe('rollout: payment', () => {
  it('steel pays for a building card and for nothing else', () => {
    // Last generation, 5 M€ and 10 steel (2 M€ each). Sponsors (earth, 6) cannot be paid: 1 short, steel is no use.
    // Medical Lab (science + building, 13): 6 steel = 12, then 1 M€. Left: 4 M€, 4 steel. Its 1 VP is the only card VP.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 5, steel: 10}, hand: [['Sponsors', 6], ['Medical Lab', 13]]}), {gens: {9: ['Sponsors', 'Medical Lab']}}, RAW);
    expect(r.gens[0].failed.map((f: Any) => [f.label, f.short])).toEqual([['Sponsors', 1]]);
    expect(r.plays.map((p: Any) => [p.label, p.pay.megacredits, p.pay.steel, p.paid])).toEqual([['Medical Lab', 1, 6, 13]]);
    expect(r.left).toMatchObject({megacredits: 4, steel: 4});
    expect(r.unplayed.map((f: Any) => f.label)).toEqual(['Sponsors']);
    expect(r.firstInfeasible).toMatchObject({label: 'Sponsors', gen: 9, madeIn: undefined});
    expect(r.bySource.victoryPoints).toBe(1);
  });

  it('overpays with one more steel when the megacredits run out, and never pays a building card with titanium', () => {
    // 13 M€ from steel alone: 6 steel is 12, so a seventh is spent (14). Titanium is worth nothing here.
    const steel = P.rollout(view({game: {generation: 9}, me: {steel: 10}, hand: [['Medical Lab', 13]]}), {gens: {9: ['Medical Lab']}}, RAW);
    expect(steel.plays[0].pay).toMatchObject({megacredits: 0, steel: 7});
    expect(steel.left.steel).toBe(3);
    const ti = P.rollout(view({game: {generation: 9}, me: {titanium: 10}, hand: [['Medical Lab', 13]]}), {gens: {9: ['Medical Lab']}}, RAW);
    expect(ti.plays).toEqual([]);
    expect(ti.gens[0].failed[0].short).toBe(13);
  });

  it('counts a card\'s own tag in what it pays per tag', () => {
    // Medical Lab: +1 M€ production per 2 building tags, itself included. With 3 in play: 4 / 2 = 2.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 13, tags: {building: 3}}, hand: [['Medical Lab', 13]]}), {gens: {9: ['Medical Lab']}}, RAW);
    expect(r.gens[0].production.megacredits).toBe(2);
  });

  it('applies a discount card played earlier in the plan, and charges 3 M€ more for a card not yet in hand', () => {
    // Earth Office (1 M€) takes 3 off earth cards: Sponsors then costs 3. Micro-Mills is not in hand: 3 + 3.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 20}, hand: [['Earth Office', 1], ['Sponsors', 6]]}), {gens: {9: ['Earth Office', 'Sponsors', 'Micro-Mills']}}, RAW);
    expect(r.plays.map((p: Any) => [p.label, p.paid, !!p.bought])).toEqual([['Earth Office', 1, false], ['Sponsors', 3, false], ['Micro-Mills', 6, true]]);
    expect(r.left.megacredits).toBe(10);
  });

  it('prices a card that is only described: cost, tags and VP as written', () => {
    // "Big Rock cost 20 [space] vp 2", not in hand: 3 M€ to buy, then 20 = 4 titanium (12) + 8 M€. 2 VP.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 15, titanium: 4}}), {gens: {9: ['Big Rock cost 20 [space] vp 2']}}, RAW);
    expect(r.plays[0].pay).toMatchObject({megacredits: 11, titanium: 4});
    expect(r.plays[0]).toMatchObject({paid: 23, vp: 2, perVp: 11.5});
    expect(r.left).toMatchObject({megacredits: 4, titanium: 0});
  });

  it('refuses a card whose production loss cannot be taken', () => {
    // Strip Mine lowers energy production 2 steps; with 1 it cannot be played.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 30, energyProduction: 1}, hand: [['Strip Mine', 25]]}), {gens: {9: ['Strip Mine']}}, RAW);
    expect(r.plays).toEqual([]);
    expect(r.gens[0].failed[0].why).toMatch(/needs 2 energy production/);
  });
});

describe('rollout: requirements against the table\'s pace', () => {
  // Generation 7 of 9. Temperature -12: 10 steps left. Trees (13 M€, 1 VP, +3 plant production, +1 plant) needs -4 C.
  const v = () => view({game: {generation: 7, temperature: -12}, me: {megacredits: 20}, hand: [['Trees', 13]]});

  it('carries a card to the generation the pace opens it in, and says so', () => {
    const r = P.rollout(v(), {gens: {7: ['Trees']}}, RAW);
    // Gen 7 has three generations left: the table closes 0.41 x 10 = 4.1 -> 4 steps, -12 -> -4 at the start of gen 8.
    expect(r.gens[0].failed[0]).toMatchObject({label: 'Trees', gen: 7});
    expect(r.gens[0].failed[0].gaps[0]).toMatchObject({short: 4, opens: 8, track: 'temperature'});
    expect(r.firstInfeasible).toMatchObject({label: 'Trees', gen: 7, madeIn: 8});
    // Gen 8: 20 + TR 20 = 40 M€, Trees 13 -> 27. Gen 9: 27 + 20 = 47 M€; plants 1 + 3 = 4.
    expect(r.plays.map((p: Any) => [p.label, p.planned, p.gen])).toEqual([['Trees', 7, 8]]);
    expect(r.gens.map((g: Any) => [g.cashBefore, g.cashAfter])).toEqual([[20, 20], [40, 27], [47, 47]]);
    expect(r.left.plants).toBe(4);
    // TR 20 + the card's 1 VP. The 4 plants and the last production's 3 make 7: no eighth for a greenery.
    expect(r.vp).toBe(21);
    // Between gen 8 and 9: 0.56 x 6 open steps = 3.36, with the 0.1 carried: 3 steps, -4 -> 2.
    expect(r.gens[2].globals.temperature).toBe(2);
  });

  it('drops it instead when deferral is off', () => {
    const r = P.rollout(v(), {gens: {7: ['Trees']}}, {...RAW, defer: false});
    expect(r.plays).toEqual([]);
    expect(r.vp).toBe(20);
  });

  it('never retries a card whose window has closed', () => {
    // Colonizer Training Camp needs oxygen at 5% or less; it is at 14%.
    const r = P.rollout(view({game: {generation: 7}, me: {megacredits: 20}, hand: [['Colonizer Training Camp', 8]]}), {gens: {7: ['Colonizer Training Camp']}}, RAW);
    expect(r.gens.map((g: Any) => g.failed.length)).toEqual([1, 0, 0]);
    expect(r.unplayed[0].never).toBe(true);
  });

  it('counts a tag requirement against tags the plan itself plays first', () => {
    // Quantum Extractor needs 4 science tags; 2 in play and Medical Lab (science) played before it make 3: still short.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 40, tags: {science: 2}}, hand: [['Medical Lab', 13], ['Quantum Extractor', 13]]}),
      {gens: {9: ['Medical Lab', 'Quantum Extractor']}}, RAW);
    expect(r.gens[0].failed[0].why).toBe('needs 4 science tags (have 3)');
    const ok = P.rollout(view({game: {generation: 9}, me: {megacredits: 40, tags: {science: 3}}, hand: [['Medical Lab', 13], ['Quantum Extractor', 13]]}),
      {gens: {9: ['Medical Lab', 'Quantum Extractor']}}, RAW);
    expect(ok.plays.map((p: Any) => p.label)).toEqual(['Medical Lab', 'Quantum Extractor']);
  });
});

describe('rollout: the production phase, tiles, tracks, actions, milestones, trades', () => {
  it('turns energy into heat and pays every production once a generation', () => {
    // Energy 3 (+2), heat 1 (+1), plants 2 (+1), steel 0 (+1), titanium 1 (+0), 10 M€ (+ -2, TR 20).
    const r = P.rollout(view({me: {megacredits: 10, megacreditProduction: -2, energy: 3, energyProduction: 2, heat: 1, heatProduction: 1, plants: 2, plantProduction: 1, steelProduction: 1, titanium: 1}}), {gens: {}}, RAW);
    expect(r.gens[1].stockBefore).toEqual({megacredits: 28, steel: 1, titanium: 1, plants: 3, energy: 2, heat: 5});
  });

  it('follows the track bonuses: 8% oxygen raises the temperature, 0 C places an ocean', () => {
    // A greenery standard project (23) with oxygen 7 -> 8, temperature -2 -> 0, oceans 5 -> 6: 1 VP + 3 TR for 23 M€.
    const r = P.rollout(view({game: {generation: 9, oxygenLevel: 7, temperature: -2, oceans: 5}, me: {megacredits: 23}}), {gens: {9: ['sp greenery']}}, RAW);
    expect(r.bySource).toMatchObject({terraformRating: 23, greenery: 1, city: 0});
    expect(r.gens[0].globals).toMatchObject({oxygen: 8, temperature: 0, oceans: 6});
    expect(r.plays[0].perVp).toBe(5.8); // 23 / 4
  });

  it('gives heat production at -24 C and -20 C on the standard tracks', () => {
    // Two asteroids from -28: -26, then -24 (+1 heat production). 28 M€, 2 TR.
    const r = P.rollout(view({game: {generation: 9, temperature: -28}, me: {megacredits: 28}}), {gens: {9: ['sp asteroid x2']}}, RAW);
    expect(r.gens[0].production.heat).toBe(1);
    expect(r.bySource.terraformRating).toBe(22);
  });

  it('scores a greenery beside our own city while the city has room, and refuses a standard project that buys nothing', () => {
    // One city of ours and no board in the view: room for 3 greeneries beside it. Oxygen is at 14%: no TR.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 60, citiesCount: 1}}), {gens: {9: ['sp greenery', 'sp greenery', 'sp asteroid']}}, RAW);
    expect(r.bySource).toMatchObject({greenery: 2, city: 2, terraformRating: 20});
    expect(r.gens[0].failed[0].why).toMatch(/temperature track is at its maximum/);
    expect(r.left.megacredits).toBe(14);
  });

  it('converts complete sets of plants and heat at the end of a generation, and reports them as fill', () => {
    // Gen 8 of 9: 9 plants -> a greenery (1 VP, oxygen 10 -> 11: 1 TR), 17 heat -> two temperature steps (2 TR).
    const r = P.rollout(view({me: {plants: 9, heat: 17}, game: {temperature: -10, oxygenLevel: 10}}), {gens: {}}, {lastGen: 9, sensitivity: false, maxNodes: 2000});
    expect(r.gens[0].fill.map((s: Any) => [s.what, s.vp])).toEqual([['plants -> greenery', 2], ['heat -> temperature', 1], ['heat -> temperature', 1]]);
    expect(r.gens[0]).toMatchObject({tr: 23});
    expect(r.gens[0].stock).toMatchObject({plants: 1, heat: 1});
    expect(r.vpFill.conversions).toBe(4);
  });

  it('spends what is left in the last generation with the end-game solver, and reports that apart', () => {
    // Last generation, 14 M€, one temperature step open and nothing else: the solver buys the asteroid, +1 TR.
    const r = P.rollout(view({game: {generation: 9, temperature: 6, oceans: 9}, me: {megacredits: 14}}), {gens: {}}, {lastGen: 9, sensitivity: false});
    expect(r.vpFill).toEqual({conversions: 0, endgame: 1, total: 1});
    expect(r.vpPlan).toBe(20);
    expect(r.vp).toBe(21);
    expect(r.bySource.terraformRating).toBe(21);
    expect(r.left.megacredits).toBe(0);
  });

  it('uses a blue card once a generation and counts the VP on it', () => {
    // Birds with 2 animals (2 VP in the breakdown). The action written twice in gen 8 is used once; the second
    // use is carried to gen 9, where the one written for gen 9 then finds the card used. 4 animals: 4 VP.
    const v = view({tableau: [['Birds', 2]], me: {victoryPointsBreakdown: {terraformRating: 20, milestones: 0, awards: 0, greenery: 0, city: 0, victoryPoints: 2, total: 22}}});
    const r = P.rollout(v, {gens: {8: ['action Birds', 'action Birds'], 9: ['action Birds']}}, RAW);
    expect(r.plays.map((p: Any) => [p.label, p.gen, p.vp])).toEqual([['action Birds', 8, 1], ['action Birds', 9, 1]]);
    expect(r.gens[0].failed[0].why).toBe('already used this generation');
    expect(r.bySource.victoryPoints).toBe(4);
    expect(r.vp).toBe(24);
  });

  it('claims a milestone only once the plan has reached its threshold', () => {
    // Builder needs 8 building tags; 7 in play. Mine (building, 4 M€) makes 8; the claim costs 8 M€ for 5 VP.
    const ms = [{name: 'Builder', scores: [{color: 'orange', score: 7, claimable: false}]}];
    const early = P.rollout(view({game: {generation: 9, milestones: ms}, me: {megacredits: 12, tags: {building: 7}}, hand: [['Mine', 4]]}), {gens: {9: ['claim Builder', 'Mine']}}, RAW);
    expect(early.gens[0].failed[0].why).toMatch(/threshold is not met/);
    expect(early.bySource.milestones).toBe(0);
    const r = P.rollout(view({game: {generation: 9, milestones: ms}, me: {megacredits: 12, tags: {building: 7}}, hand: [['Mine', 4]]}), {gens: {9: ['Mine', 'claim Builder']}}, RAW);
    expect(r.bySource.milestones).toBe(5);
    expect(r.plays[1]).toMatchObject({label: 'claim Builder', paid: 8, vp: 5, perVp: 1.6});
    expect(r.left.megacredits).toBe(0);
  });

  it('trades with a colony at its track position and resets the track', () => {
    // Luna at position 3 pays 7 M€ for 3 energy. The track falls to 0 (no colonies) and climbs 1 by the next
    // generation, where the fee is 9 M€ (no energy left) for 2 M€. Cash: 10 + 7 = 17; then 17 + 20 - 9 + 2 = 30.
    const col = [{name: 'Luna', trackPosition: 3, colonies: [], isActive: true}];
    const r = P.rollout(view({game: {colonies: col}, me: {megacredits: 10, energy: 3}}), {gens: {8: ['trade Luna'], 9: ['trade Luna']}}, RAW);
    expect(r.gens.map((g: Any) => g.cashAfter)).toEqual([17, 30]);
    expect(r.plays.map((p: Any) => p.pay)).toEqual([{energy: 3}, {megacredits: 9}]);
  });
});

describe('rollout: the end of the game, awards, the server\'s own prices', () => {
  it('places a last greenery from the plants of the final production when the solver is off', () => {
    // 5 plants and 3 plant production: 8 after the last production, one greenery, no city of ours beside it.
    const r = P.rollout(view({game: {generation: 9}, me: {plants: 5, plantProduction: 3}}), {gens: {}}, RAW);
    expect(r.bySource).toMatchObject({greenery: 1, city: 0, terraformRating: 20});
    expect(r.vp).toBe(21);
  });

  it('funds awards at 8 then 14 M€ and scores them on the standings shown', () => {
    // Banker: we lead alone, 5 VP. Scientist: red leads, we are second of three, 2 VP. 22 M€ for 7 VP.
    const awards = [{name: 'Banker', scores: [{color: 'orange', score: 9}, {color: 'red', score: 5}, {color: 'blue', score: 1}]},
      {name: 'Scientist', scores: [{color: 'orange', score: 3}, {color: 'red', score: 6}, {color: 'blue', score: 1}]}];
    const r = P.rollout(view({game: {generation: 9, awards}, me: {megacredits: 30}}), {gens: {9: ['fund Banker', 'fund scientist']}}, RAW);
    expect(r.plays.map((p: Any) => [p.label, p.paid, p.vp])).toEqual([['fund Banker', 8, 5], ['fund Scientist', 14, 2]]);
    expect(r.bySource.awards).toBe(7);
    expect(r.left.megacredits).toBe(8);
  });

  it('takes the server\'s price for a hand card over its own reading of the discounts', () => {
    // The view prices Sponsors at 4 (a discount the data does not carry); the printed 6 is not charged.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 10}, hand: [['Sponsors', 4]]}), {gens: {9: ['Sponsors']}}, RAW);
    expect(r.left.megacredits).toBe(6);
  });
});

describe('rollout: sets and fractions', () => {
  it('converts only complete sets: 7 heat and 7 plants buy nothing', () => {
    const r = P.rollout(view({game: {generation: 9, temperature: 0, oxygenLevel: 10}, me: {heat: 7, plants: 7}}), {gens: {9: ['convert heat', 'convert plants']}}, RAW);
    expect(r.plays).toEqual([]);
    expect(r.gens[0].failed.map((f: Any) => [f.label, f.short])).toEqual([['convert heat', 1], ['convert plants', 1]]);
    expect(r.vp).toBe(20);
  });

  it('scores a card that pays 1 VP per 2 resources in whole VP', () => {
    // Tardigrades: 1 VP per 4 microbes, action: add 1 microbe. 3 microbes (0 VP so far); a use in gen 8 makes 4 (1 VP), one in gen 9 makes 5 (still 1).
    const v = view({tableau: [['Tardigrades', 3]], me: {victoryPointsBreakdown: {terraformRating: 20, milestones: 0, awards: 0, greenery: 0, city: 0, victoryPoints: 0, total: 20}}});
    const r = P.rollout(v, {gens: {8: ['action Tardigrades'], 9: ['action Tardigrades']}}, RAW);
    expect(r.plays.map((p: Any) => p.vp)).toEqual([1, 0]);
    expect(r.bySource.victoryPoints).toBe(1);
  });
});

describe('rollout: what the board and the rivals add, as league means', () => {
  it('pays the mean placement bonuses in whole units as they accumulate, and a share of a rival greenery per new city', () => {
    // Last generation, 100 M€, oxygen at its maximum. A city (25), then two greeneries (23 each): 29 M€ left before bonuses.
    // Each tile: 1.15 M€ for oceans beside it -> 1.15, 2.30, 3.45: 1 M€ each time (3 in all). Land bonuses per tile:
    // 0.55 plants -> 0.55, 1.10, 1.65: one plant, with the second tile; 0.22 steel and 0.14 titanium never reach 1.
    // City VP: the two greeneries go beside the new city (2), plus 0.71 of a rival greenery, rounded: 3.
    const r = P.rollout(view({game: {generation: 9}, me: {megacredits: 100}}), {gens: {9: ['sp city', 'sp greenery', 'sp greenery']}}, {lastGen: 9, fill: false, sensitivity: false});
    expect(r.left).toMatchObject({megacredits: 32, plants: 1, steel: 0, titanium: 0});
    expect(r.bySource).toMatchObject({greenery: 2, city: 3, terraformRating: 20});
    expect(r.plays.map((p: Any) => p.vp)).toEqual([1, 2, 2]);
    const bare = P.rollout(view({game: {generation: 9}, me: {megacredits: 100}}), {gens: {9: ['sp city', 'sp greenery', 'sp greenery']}}, RAW);
    expect(bare.left).toMatchObject({megacredits: 29, plants: 0});
    expect(bare.bySource.city).toBe(2);
  });

  it('counts rivals\' tags as the view shows them, the way the engine counts', () => {
    // Toll Station (12 M€, space): +1 M€ production per space tag the OTHER players have: red 3 + blue 2 = 5; ours do not count.
    // Galilean Waystation (15 M€, space): +1 per Jovian tag of ALL players: ours 2 + red 1 = 3.
    const v = view({game: {generation: 9}, me: {megacredits: 27, tags: {space: 4, jovian: 2}}, hand: [['Toll Station', 12], ['Galilean Waystation', 15]]});
    v.players[1]!.tags = {space: 3, jovian: 1};
    v.players[2]!.tags = {space: 2};
    const r = P.rollout(v, {gens: {9: ['Toll Station', 'Galilean Waystation']}}, RAW);
    expect(r.gens[0].production.megacredits).toBe(8);
  });

  it('pays the fee of a trade whose income it cannot count, and says so', () => {
    const col = [{name: 'Pluto', trackPosition: 2, colonies: [], isActive: true}];
    const r = P.rollout(view({game: {generation: 9, colonies: col}, me: {megacredits: 10}}), {gens: {9: ['trade Pluto']}}, RAW);
    expect(r.left.megacredits).toBe(1);
    expect(r.notes.join(' ')).toMatch(/trade with Pluto: the fee is paid/);
  });
});

describe('compare', () => {
  it('rolls two plans out side by side and says where they part', () => {
    const v = view({me: {megacredits: 30, megacreditProduction: 5, terraformRating: 25}, hand: [['Sponsors', 6]], game: {temperature: -10, oxygenLevel: 10, oceans: 5}});
    // A: Sponsors, then an asteroid: 26 VP (worked above). B: two asteroids now (28 M€, TR 27, -10 -> -6), then one more.
    // B between the generations: the table's 5 temperature steps include our 2, so rivals add 3: -6 -> 0. Cash 2 + 5 + 27 = 34;
    // third asteroid -> 20 M€, TR 28.
    const c = P.compare(v, [{name: 'A', gens: {8: ['Sponsors'], 9: ['sp asteroid']}}, {name: 'B', gens: {8: ['sp asteroid x2'], 9: ['sp asteroid']}}], RAW);
    expect(c.rollouts.map((r: Any) => [r.name, r.vp, r.left.megacredits])).toEqual([['A', 26, 42], ['B', 28, 20]]);
    expect(c.best).toBe('B');
    expect(c.diffs[1]).toMatchObject({name: 'B', diff: 2});
    expect(c.diffs[1].bySource.terraformRating).toBe(2);
    expect(c.diverge).toEqual({gen: 8, plays: {A: 'Sponsors', B: 'sp Asteroid; sp Asteroid'}});
    expect(c.rollouts[1].gens[1].globals.temperature).toBe(2);
    const text = P.compareText(c);
    expect(text.split('\n')[0]).toBe('COMPARE to gen 9: A 26 VP | B 28 VP -> B by 2');
    expect(text.split('\n').length).toBeLessThanOrEqual(15);
  });
});

describe('buyAdvice: the purchase as a knapsack', () => {
  // Generation 8 of 9 (money does not grow in the last two generations, so worths add without discounting).
  // 20 M€, income 20. In hand: Asteroid (14 M€), worth 20 played now and 5 played next generation.
  // Offered at 3 M€ each: Earth Office (1 M€ to play, worth 6 whenever), Micro-Mills (3 M€, worth 5), Sabotage (1 M€, worth 4).
  const worth = (name: string, gen: number) => ({'Asteroid': gen === 8 ? 20 : 5, 'Earth Office': 6, 'Micro-Mills': 5, 'Sabotage': 4} as Record<string, number>)[name];
  const v = () => view({me: {megacredits: 20}, hand: [['Asteroid', 14]], game: {temperature: -10}});
  const offered = ['Earth Office', 'Micro-Mills', 'Sabotage'];

  it('buys the two cards that leave the better play affordable, not all three', () => {
    const a = P.buyAdvice(v(), offered, {lastGen: 9, worth});
    // Nothing: Asteroid now, 20. Two cards (6 M€): 14 left, Asteroid now (20), both cards next generation: 20 + 6 + 5 - 6 = 25.
    // All three (9 M€): 11 left, Asteroid waits a generation and is worth 5: 5 + 6 + 5 + 4 - 9 = 11.
    expect(a.subsets).toBe(8);
    expect(a.best.buy).toEqual(['Earth Office', 'Micro-Mills']);
    expect(a.best).toMatchObject({worth: 25, cost: 6, vpEq: 2.1}); // 25 M€ at 12 M€ a VP
    expect(a.best.schedule.map((s: Any) => [s.name, s.gen, s.worth, s.bought])).toEqual([['Asteroid', 8, 20, false], ['Earth Office', 9, 6, true], ['Micro-Mills', 9, 5, true]]);
    expect(a.none.worth).toBe(20);
    // Runner-up: Earth Office and Sabotage, 20 + 6 + 4 - 6 = 24.
    expect(a.runnerUp.buy).toEqual(['Earth Office', 'Sabotage']);
    expect(a.runnerUp.worth).toBe(24);
  });

  it('says what the excluded card would have displaced', () => {
    const a = P.buyAdvice(v(), offered, {lastGen: 9, worth});
    expect(a.excluded).toHaveLength(1);
    expect(a.excluded[0]).toMatchObject({name: 'Sabotage', delta: -14, displaced: [{name: 'Asteroid', from: 8, to: 9}]});
    expect(a.excluded[0].reason).toBe('playable in gen 9, but only by displacing Asteroid (gen 8 -> 9)');
    const text = P.buyAdviceText(a);
    expect(text.split('\n')[0]).toBe('BUY ADVICE gen 8 (20 M€, last gen 9): BUY 2 of 3 at 3 M€ a card: Earth Office (own margin +3), Micro-Mills (own margin +2) -> whole hand\'s plan +25 M€ now (+2.1 VP) after the 6 M€; +5 over buying nothing');
    expect(text).toContain('NOT Sabotage (-14): playable in gen 9, but only by displacing Asteroid (gen 8 -> 9)');
    expect(text.split('\n').length).toBeLessThanOrEqual(15);
  });

  it('waits with a card that gains by waiting, and discounts what is played later to today\'s money', () => {
    // Generation 5 of 9: money held now is worth 1.15^2 = 1.3225 of the last generation's, next generation 1.15.
    // Sponsors is worth 2 if played now and 10 from generation 6 on. Now: 2 against 10 x 1.15 / 1.3225 = 8.7 by waiting: wait.
    // In gen 6: 10 against 10 x 1 / 1.15 = 8.7 by waiting again: play. In today's money 8.7; less the 3 M€ to buy: 5.7.
    // A VP now costs 12 / 1.3225 = 9.07 M€: 5.7 M€ is 0.6 VP.
    const a = P.buyAdvice(view({game: {generation: 5, temperature: -10}, me: {megacredits: 20}}), ['Sponsors'], {lastGen: 9, worth: (_n: string, gen: number) => (gen === 5 ? 2 : 10)});
    expect(a.best.buy).toEqual(['Sponsors']);
    expect(a.best.schedule).toEqual([{name: 'Sponsors', gen: 6, worth: 8.7, bought: true}]);
    expect(a.best).toMatchObject({worth: 5.7, vpEq: 0.6});
  });

  it('only tries the subsets the cash can buy', () => {
    // 5 M€ buys one card at most: nothing, or one of three.
    expect(P.buyAdvice(view({me: {megacredits: 5}}), offered, {lastGen: 9, worth}).subsets).toBe(4);
  });

  it('with the real valuation, does not buy a card that cannot be played before the end', () => {
    // Last generation, 60 M€. Interstellar Colony Ship (24 M€, 4 VP) needs 5 science tags and we have none: 3 M€ for nothing.
    const a = P.buyAdvice(view({game: {generation: 9}, me: {megacredits: 60}}), ['Interstellar Colony Ship'], {lastGen: 9});
    expect(a.best.buy).toEqual([]);
    expect(a.excluded[0].reason).toBe('not played by gen 9: needs 5 science tags (have 0)');
    // With the five tags it is 4 VP for 27 M€ in the last generation, and bought.
    const b = P.buyAdvice(view({game: {generation: 9}, me: {megacredits: 60, tags: {science: 5}}}), ['Interstellar Colony Ship'], {lastGen: 9});
    expect(b.best.buy).toEqual(['Interstellar Colony Ship']);
  });

  it('with the real valuation, buys cheap production early and not in the last generation', () => {
    const early = P.buyAdvice(view({game: {generation: 2, temperature: -30, oxygenLevel: 0, oceans: 0}, me: {megacredits: 40}}), ['Sponsors'], {lastGen: 9});
    expect(early.best.buy).toEqual(['Sponsors']);
    expect(early.best.schedule[0]).toMatchObject({name: 'Sponsors', gen: 2});
    const late = P.buyAdvice(view({game: {generation: 9}, me: {megacredits: 40}}), ['Sponsors'], {lastGen: 9});
    expect(late.best.buy).toEqual([]);
  });

  it('reads the offer from the pending purchase prompt', () => {
    const wf = {type: 'card', title: 'Select card(s) to buy', cards: offered.map((name) => ({name}))};
    const out = P.buyAdviceCommand(view({me: {megacredits: 20}, hand: [['Asteroid', 14]], game: {temperature: -10}, waitingFor: wf}), [], {lastGen: 9, worth});
    expect(out.advice[0]!.best.buy).toEqual(['Earth Office', 'Micro-Mills']);
    expect(P.buyAdviceCommand(view(), []).text).toMatch(/no purchase prompt is pending/);
    const pack = {type: 'card', title: {message: 'Select a card to keep and pass the rest to ${0}', data: [{type: 2, value: 'blue'}]}, cards: offered.map((name) => ({name}))};
    const draft = P.buyAdviceCommand(view({me: {megacredits: 20}, hand: [['Asteroid', 14]], game: {temperature: -10}, waitingFor: pack}), [], {lastGen: 9, worth}).text.split('\n');
    expect(draft[0]).toBe('(a draft pack, not a purchase: priced as if every card of it could be bought)');
    expect(draft[1]).toMatch(/^BUY ADVICE gen 8/);
    expect(draft.length).toBeLessThanOrEqual(15);
  });
});

describe('the plan block', () => {
  const held = view({hand: [['Io Mining Industries'], ['House Printing'], ['Jovian Embassy'], ['Ganymede Colony'], ['Methane From Titan'], ['Sponsors']], tableau: [['Birds', 0]],
    game: {milestones: [{name: 'Builder', scores: []}], awards: [{name: 'Banker', scores: []}]}});

  it('reads a fenced block: plays in order, ranges, repeats, described cards, theses, what it cannot read', () => {
    const text = ['## ROLLING SCHEDULE', '```plan A', 'gen 4: Sponsors; sp city x2, action Birds', 'gen 5-6: sp greenery',
      'gen 6: claim builder; fund Banker; trade Luna (energy); convert heat; buy 2', 'gen 7: Big Rock cost 27 [space] vp 2; Flurbl',
      'thesis jovian: IMI, Ganymede Colony (5 by gen 8)', 'last: 9', '```', 'gen 9: this line is outside the block'].join('\n');
    const [first, ...rest] = P.parsePlans(text, held);
    const p = first!;
    expect(rest).toEqual([]);
    const brief = (items: Array<Any>) => items.map((x) => [x.kind, x.name, x.n ?? x.fee ?? x.cost].filter((y) => y !== undefined));
    expect(p.name).toBe('A');
    expect(brief(p.gens[4])).toEqual([['card', 'Sponsors'], ['sp', 'city'], ['sp', 'city'], ['action', 'Birds']]);
    expect(brief(p.gens[5])).toEqual([['sp', 'greenery']]);
    expect(brief(p.gens[6])).toEqual([['sp', 'greenery'], ['claim', 'Builder'], ['fund', 'Banker'], ['trade', 'Luna', 'energy'], ['convert', 'heat'], ['buy', undefined, 2].filter((y) => y !== undefined)]);
    expect(p.gens[7][0]).toMatchObject({kind: 'card', name: 'Big Rock', cost: 27, tags: ['space'], vp: 2});
    expect(p.unknown).toEqual(['gen 7: Flurbl']);
    expect(p.theses).toEqual([{name: 'jovian', text: 'IMI, Ganymede Colony (5 by gen 8)'}]);
    expect(p.lastGen).toBe(9);
  });

  it('reads the seat\'s free-form schedule when there is no block', () => {
    // The schedule the seat wrote in Dense Plasma Source (2026-12-13), verbatim.
    const p = P.parsePlans('## ROLLING SCHEDULE\ngen1: play IMI (41) + House Printing (steel). gen2+: Embassy, Ganymede, Methane once O2>=2.', held)[0]!;
    expect(p.name).toBe('main');
    expect(p.gens[1].map((x: Any) => x.name)).toEqual(['Io Mining Industries', 'House Printing']);
    expect(p.gens[2].map((x: Any) => x.name)).toEqual(['Jovian Embassy', 'Ganymede Colony', 'Methane From Titan']);
  });

  it('takes a name that is both a card and a standard project for the card only when we hold it', () => {
    const a = P.parsePlans('gen 8: asteroid; power plant', view({hand: [['Asteroid', 14]]}))[0]!;
    expect(a.gens[8].map((x: Any) => [x.kind, x.name])).toEqual([['card', 'Asteroid'], ['sp', 'power plant']]);
  });

  it('keeps two named blocks apart for --compare', () => {
    const text = '```plan A\ngen 8: Sponsors\ngen 9: sp asteroid\n```\ntext\n```plan B\ngen 8: sp asteroid x2\ngen 9: sp asteroid\n```';
    const v = view({me: {megacredits: 30, megacreditProduction: 5, terraformRating: 25}, hand: [['Sponsors', 6]], game: {temperature: -10, oxygenLevel: 10, oceans: 5}});
    const out = P.pricePlan(v, text, ['--compare', 'A', 'B'], RAW);
    expect(out.text.split('\n')[0]).toBe('COMPARE to gen 9: A 26 VP | B 28 VP -> B by 2');
    expect(out.records.map((r) => [r.plan, r.vp])).toEqual([['A', 26], ['B', 28]]);
  });
});

describe('the text', () => {
  it('puts the totals first, the first infeasible play second, and stays within fifteen lines', () => {
    const v = view({game: {generation: 7, temperature: -12}, me: {megacredits: 20}, hand: [['Trees', 13]]});
    const out = P.pricePlan(v, '```plan\ngen 7: Trees\n```', [], {lastGen: 9, fill: false, sensitivity: false, marginal: false});
    const lines = out.text.split('\n');
    expect(lines[0]).toBe('PLAN main: 21 VP at the end of gen 9 (now 20) = TR 20 + cards 1 | plan\'s plays +1, conversions +0, last-generation fill +0 | left: 47 M€, 4 plants');
    expect(lines[1]).toBe('!! FIRST INFEASIBLE: gen 7 Trees: temperature -12 C < -4 C (4 steps short; the table\'s pace opens it in gen 8) -> made in gen 8');
    expect(lines[2]).toBe('gen 7: 20 -> 20 M€ (income 20) | no plays | NOT: Trees (4 steps short) | TR 20');
    expect(lines[3]).toBe('gen 8: 40 -> 27 M€ (income 20) | Trees (planned gen 7) 13 [+1 VP] | TR 20');
    expect(out.records).toHaveLength(1);
  });

  it('stays within fifteen lines for a twelve-generation plan', () => {
    const gens = Object.fromEntries(Array.from({length: 12}, (_, i) => [i + 1, ['sp asteroid']]));
    const r = P.rollout(view({game: {generation: 1, temperature: -30, oxygenLevel: 0, oceans: 0}, me: {megacredits: 40, megacreditProduction: 5}}), {name: 'long', gens}, {lastGen: 12, fill: false});
    const lines = P.rolloutText(r).split('\n');
    expect(lines.length).toBeLessThanOrEqual(15);
    expect(lines[0]).toMatch(/^PLAN long: \d+ VP at the end of gen 12/);
    expect(lines[lines.length - 1]).toMatch(/^assumes: last generation 12/);
  });

  it('explains the block format when the plan file has none, and still prices the empty plan', () => {
    const out = P.pricePlan(view({me: {megacredits: 5}}), '# Plan\nno schedule here', [], RAW);
    expect(out.text.split('\n')[0]).toMatch(/^PLAN no plan: 20 VP/);
    expect(out.text).toContain('```plan');
    expect(out.records).toEqual([]);
  });
});
