import fs from 'node:fs';
import {createRequire} from 'node:module';
import path from 'node:path';
import {describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the module the way the driver does.
type Parts = {money: number; plants: number; heat: number; cards: number; cities: number; ma: number};
type Row = {color: string; us: boolean; vp: number; projected: number; edge: number; parts: Parts; worth: number; place: number};
type Race = {settled: boolean; runawayGap: number | null; us: string; leader: string; rivals: Array<{color: string; gap: number; ahead: number; share: number}>; racing: Array<string>; out: Array<string>};
type Forecast = {gensLeft: number; usual: number; spread: number; reliable: boolean; players: Array<Row>; race: Race; lines: Array<string>; text: string};
type Rival = {color: string; corp?: string; vp: number; projected: number; place: number; gap: number; leader: boolean; share: number;
  engine: Array<{kind: string; what: string; size: number}>; sources: {tr: number; cards: number; tiles: number; milestones: number; awards: number};
  closest: Array<string>; threat: {cash: number; metal: number; hand: number; greeneries: number; greeneryNext: boolean; tempSteps: number; passed: boolean}; line: string};
type Attack = {attack: {kind: string; resource: string; amount: number}; rows: Array<{label: string; color: string; loss: number; gain: number; before: number; after: number; places: number; helps?: string}>;
  best?: {label: string; color: string}; worth: boolean; canSkip: boolean; lines: Array<string>; text: string};
type View = {game: Record<string, any>; players: Array<Record<string, any>>; thisPlayer: Record<string, any>; cardsInHand: Array<unknown>};
const Tb = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/table.js') as {
  forecast: (view: View) => Forecast;
  rivalRead: (view: View) => {rivals: Array<Rival>; lines: Array<string>; text: string};
  attackAdvice: (view: View, title: string, candidates: Array<string>) => Attack | undefined;
  parseAttack: (title: string) => {kind: string; resource: string; amount: number} | undefined;
  briefLines: (view: View) => Array<string>;
  draftLines: (view: View, to: string, rows?: Array<{name: string; them?: {net: number}}>) => Array<string>;
  promptLines: (view: View, wf: Record<string, unknown>) => Array<string>;
};

/** A player as the server's public model has it, with nothing; `vp` is the VP total shown for them. */
function player(color: string, o: Record<string, any> = {}): Record<string, any> {
  return {color, name: color, megacredits: 0, megacreditProduction: 0, steel: 0, steelProduction: 0, steelValue: 2, titanium: 0, titaniumProduction: 0,
    titaniumValue: 3, plants: 0, plantProduction: 0, energy: 0, energyProduction: 0, heat: 0, heatProduction: 0, terraformRating: 20, tags: {}, tableau: [],
    cardsInHandNbr: 0, citiesCount: 0, coloniesCount: 0, fleetSize: 1, actionsThisGeneration: [], ...o,
    victoryPointsBreakdown: {total: o.vp ?? 20, ...(o.breakdown ?? {})}};
}
/** A view seen by the first player; no Venus and no colonies, so that every price below can be worked by hand. */
function view(game: Record<string, any>, players: Array<Record<string, any>>): View {
  return {game: {phase: 'action', passedPlayers: [], milestones: [], awards: [], spaces: [], venusScaleLevel: 0,
    gameOptions: {expansions: {venus: false, colonies: false}}, ...game}, players, thisPlayer: players[0] as Record<string, any>, cardsInHand: []};
}

/**
 * The final generation (3 steps left at its start: the table's history says it is the last), with temperature and
 * oxygen full. Prices then, from value.js: a VP is 12 M€, steel 1.6, titanium 2.7, production nothing, heat nothing,
 * a greenery 12 + 2.1 = 14.1 so a plant 14.1 / 8 x 0.9 = 1.58625 M€ = 0.1321875 VP.
 *   red (us) 60 VP: 24 M€ + 5 steel = 32 M€ = 2.6667 VP; 8 plants = 1.0575                         worth 3.7242
 *   blue     58 VP: 60 M€ + 4 titanium = 70.8 M€ = 5.9; 9 plants = 1.1897; Birds, one more use x 0.85   worth 7.9397
 *   green    70 VP: 12 M€ = 1; 20 heat = 0; 3 plants = 0.3966                                       worth 1.3966
 * The table's average worth is 4.3535, and a player with one generation left usually gains 14.3.
 */
const last = () => view({generation: 9, temperature: 8, oxygenLevel: 14, oceans: 6, stepsAtGenerationStart: 3}, [
  player('red', {megacredits: 24, steel: 5, plants: 8, vp: 60}),
  player('blue', {megacredits: 60, titanium: 4, plants: 9, plantProduction: 1, vp: 58, tableau: [{name: 'Teractor'}, {name: 'Birds', resources: 3}]}),
  player('green', {megacredits: 12, heat: 20, plants: 3, vp: 70})]);

/**
 * Generation 5 with 20 steps left at its start, three players: clock.js's pace forecast expects 5.01 generations
 * with this one (three players close about 0.26 steps each per generation of the game: 3.2 in this one, then 3.9,
 * 4.7, 5.5, ...), so 4.01 production phases. Green has passed, so a third of this generation counts as played.
 * (Until 2026-12-28 the steps-only table said three generations here, for any number of players.)
 */
const middle = () => view({generation: 5, temperature: -10, oxygenLevel: 8, oceans: 4, stepsAtGenerationStart: 20, passedPlayers: ['green'],
  milestones: [{name: 'Mayor', scores: [{color: 'red', score: 0, claimable: false}, {color: 'blue', score: 2, claimable: false}, {color: 'green', score: 1, claimable: false}]},
    {name: 'Gardener', color: 'blue', scores: []}],
  awards: [{name: 'Banker', color: 'red', scores: [{color: 'red', score: 5}, {color: 'blue', score: 15}, {color: 'green', score: 4}]},
    {name: 'Scientist', scores: [{color: 'red', score: 1}, {color: 'blue', score: 4}, {color: 'green', score: 1}]}]}, [
  player('red', {megacredits: 30, megacreditProduction: 5, terraformRating: 25, vp: 28}),
  player('blue', {megacredits: 40, megacreditProduction: 15, steel: 2, titanium: 1, plants: 9, plantProduction: 2, heat: 17, heatProduction: 3, terraformRating: 27,
    cardsInHandNbr: 6, tags: {earth: 2, animal: 1}, tableau: [{name: 'Teractor'}, {name: 'Birds', resources: 4}, {name: 'Earth Office'}], vp: 46,
    breakdown: {terraformRating: 27, victoryPoints: 6, greenery: 2, city: 1, milestones: 5, awards: 5}}),
  player('green', {megacredits: 10, megacreditProduction: 4, terraformRating: 24, vp: 26})]);

const by = <T extends {color: string}>(rows: Array<T>, color: string): T => rows.find((r) => r.color === color) as T;

describe('table.js forecast', () => {
  it('prices each position and projects VP now + the usual gain + worth above the table average', () => {
    const f = Tb.forecast(last());
    expect(f.gensLeft).toBe(1);
    expect(f.usual).toBeCloseTo(14.3, 6);
    expect(by(f.players, 'red').parts).toMatchObject({money: expect.closeTo(2.6667, 3), plants: expect.closeTo(1.0575, 4), heat: 0, cards: 0, cities: 0, ma: 0});
    expect(by(f.players, 'blue').parts).toMatchObject({money: expect.closeTo(5.9, 4), plants: expect.closeTo(1.1897, 3), cards: expect.closeTo(0.85, 6)});
    expect(by(f.players, 'green').parts).toMatchObject({money: expect.closeTo(1, 6), heat: 0, plants: expect.closeTo(0.3966, 3)});
    // 60 + 14.3 + (3.7242 - 4.3535), 58 + 14.3 + (7.9397 - 4.3535), 70 + 14.3 + (1.3966 - 4.3535)
    expect(by(f.players, 'red').projected).toBeCloseTo(73.671, 2);
    expect(by(f.players, 'blue').projected).toBeCloseTo(75.886, 2);
    expect(by(f.players, 'green').projected).toBeCloseTo(81.343, 2);
    expect(f.players.map((p) => p.color)).toEqual(['green', 'blue', 'red']);
    expect(by(f.players, 'red')).toMatchObject({us: true, place: 3});
  });

  it('says who we are racing: the chance of finishing ahead of each rival and their share of our race', () => {
    // Spread 5.5 a player with one generation left, so 5.5 x sqrt 2 = 7.778 between two players.
    // Blue is 2.216 ahead: z = 0.2848, we finish ahead with 1 - Phi(0.2848) = 0.388, weight exp(-z^2/2) = 0.9602.
    // Green is 7.672 ahead: z = 0.9864, 1 - Phi(0.9864) = 0.162, weight 0.6148. Shares 0.9602 / 1.5750 and the rest.
    const {race, reliable, lines} = Tb.forecast(last());
    expect(reliable).toBe(true);
    expect(race.leader).toBe('green');
    expect(by(race.rivals, 'blue')).toMatchObject({gap: expect.closeTo(2.216, 2), ahead: expect.closeTo(0.388, 3), share: expect.closeTo(0.610, 3)});
    expect(by(race.rivals, 'green')).toMatchObject({gap: expect.closeTo(7.672, 2), ahead: expect.closeTo(0.162, 3), share: expect.closeTo(0.390, 3)});
    expect(race.racing).toEqual(['blue', 'green']);
    expect(lines[0]).toBe('RACE (projected final VP, each +-6; 1 generation left with this one): green 81, blue 76, US 74. We are 3rd. ' +
      'Next place up: blue, 2 ahead. Taking from a rival counts most against blue (61% of our race), green (39% of our race).');
  });

  it('counts the part of the generation already played, and calls nobody out of the race with five generations left', () => {
    const f = Tb.forecast(middle());
    expect(f.gensLeft).toBeCloseTo(5.0096, 4);
    // Usual gain at 5.0096 generations: 41.6 + 0.0096 x 4.5 = 41.643, and 36.846 at one fewer; one of three players
    // has passed: 41.643 - 4.797 / 3 = 40.044.
    expect(f.usual).toBeCloseTo(40.044, 3);
    // Money: cash, metal and (M€ production + TR) over 4.01 phases, at value.js's prices for that many (regression pins:
    // the 12 M€ VP and undiscounted production of the old three-generation position no longer apply).
    expect(by(f.players, 'blue').parts.money).toBeCloseTo(19.635, 3);
    expect(by(f.players, 'red').parts.money).toBeCloseTo(13.717, 3);
    expect(by(f.players, 'green').parts.money).toBeCloseTo(10.816, 3);
    // Birds: this generation's use and four more. Mayor is one city away (5 x 0.25); they lead an unfunded award (5 x 0.35).
    expect(by(f.players, 'blue').parts.cards).toBeCloseTo(4.258, 3);
    expect(by(f.players, 'blue').parts.ma).toBeCloseTo(3, 6);
    // Blue is far ahead, but with five generations left nothing is settled (settledGensLeft is 2).
    expect(f.race.settled).toBe(false);
    expect(f.race.out).toEqual([]);
    expect(f.race.racing).toEqual(['green']);
  });

  it('calls a rival out of our race only late, and only past the measured gap', () => {
    // The last generation: blue is projected 2 ahead of us (76 against 74). The gap that has never been overturned
    // with one generation left is 11: 8 more VP for blue leaves them in the race (10), 10 more takes them out (12).
    const near = last(); near.players[1]!.victoryPointsBreakdown.total += 8;
    expect(Tb.forecast(near).race.settled).toBe(true);
    expect(Tb.forecast(near).race.out).toEqual([]);
    const far = last(); far.players[1]!.victoryPointsBreakdown.total += 10;
    expect(Tb.forecast(far).race.out).toEqual(['blue']);
    expect(Tb.forecast(far).race.runawayGap).toBe(11);
  });

  it('does not call the order known far from the end', () => {
    const v = view({generation: 2, temperature: -30, oxygenLevel: 0, oceans: 0, stepsAtGenerationStart: 40}, [player('red'), player('blue', {megacreditProduction: 10, vp: 22})]);
    const f = Tb.forecast(v);
    expect(f.reliable).toBe(false);
    expect(f.lines[0]).toContain('little better than a guess');
    expect(Tb.draftLines(v, 'blue', [{name: 'X', them: {net: 20}}]).join('\n')).not.toContain('DENIAL');
  });
});

describe('table.js rivalRead', () => {
  it('reads engine, VP sources, what is near and the threat this generation', () => {
    const {rivals, lines} = Tb.rivalRead(middle());
    const blue = by(rivals, 'blue');
    expect(blue).toMatchObject({corp: 'Teractor', vp: 46, place: 1, leader: true, sources: {tr: 27, cards: 6, tiles: 3, milestones: 5, awards: 5}});
    // Birds: 4 animals now and 5.01 more uses (the generations expected, this one included) = 9.01 VP. M€ +15 over
    // 4.01 production phases at value.js's prices: 5.2 VP.
    expect(blue.engine.map((e) => e.what)).toEqual(['Birds[4] 1 VP each (+1/gen)', 'M€ +15', '-6 on earth cards (2 earth tags)']);
    expect(blue.engine[0]?.size).toBeCloseTo(9.0096, 4);
    expect(blue.engine[1]?.size).toBeCloseTo(5.203, 3);
    expect(blue.closest).toEqual(['Mayor 2/3', '1st Banker', 'leads Scientist (unfunded)']);
    expect(blue.threat).toEqual({cash: 40, metal: 7, hand: 6, greeneries: 1, greeneryNext: false, tempSteps: 2, passed: false});
    // No LEADER mark five generations from the end: the race is not reliable that far out.
    expect(blue.line).toBe('blue Teractor: proj 101 (1st, 40 ahead of us) | VP 46: TR 27, cards 6, tiles 3, ms 5, aw 5 | ' +
      'engine: Birds[4] 1 VP each (+1/gen); M€ +15; -6 on earth cards (2 earth tags) | near: Mayor 2/3, 1st Banker, leads Scientist (unfunded) | ' +
      'now: 40 M€ +7 metal, hand 6, 1 greenery ready (plants 9), 2 temp steps ready (heat 17)');
    const green = by(rivals, 'green');
    expect(green.engine).toEqual([]);
    expect(green.threat.passed).toBe(true);
    expect(green.line).toBe('green green: proj 57 (3rd, 5 behind us) | VP 26: TR 24 | engine: nothing that stands out | PASSED; holds: 10 M€, hand 0');
    // One line for the race and one per rival: five rivals are six lines.
    expect(lines).toHaveLength(3);
    expect(Tb.briefLines(middle())).toHaveLength(4);
  });

  it('a recorded game at its end: the projection is the result, and the reads match the record', () => {
    // Residual Oxygen Drift (2026-11-22), the league's record of the final state, seen from Claude's seat (orange).
    const v = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'fixtures/table/residual-oxygen-drift-end.json'), 'utf8')) as View;
    const f = Tb.forecast(v);
    expect(f.players.map((p) => [p.color, p.projected])).toEqual([['blue', 78], ['black', 76], ['yellow', 73], ['orange', 54]]);
    expect(f.lines).toEqual(['RACE: final blue 78, black 76, yellow 73, US 54']);
    const {rivals} = Tb.rivalRead(v);
    // Black scored 38 of 76 on cards: Physics Complex held 4 science resources at 2 VP each.
    expect(by(rivals, 'black').sources).toEqual({tr: 26, cards: 38, tiles: 2, milestones: 0, awards: 10});
    expect(by(rivals, 'black').engine[0]?.what).toBe('Physics Complex[4] 2 VP each (+1/gen)');
    // Scientist: black 8, yellow 7. Tourist: black 7, orange and blue 6.
    expect(by(rivals, 'black').closest).toEqual(['1st Scientist (by 1)', '1st Tourist (by 1)']);
    expect(by(rivals, 'yellow').sources).toEqual({tr: 33, cards: 16, tiles: 10, milestones: 10, awards: 4});
    expect(by(rivals, 'yellow').engine.map((e) => e.what)).toEqual(['Security Fleet[6] 1 VP each (+1/gen)']);
    expect(by(rivals, 'yellow').closest).toEqual(['2nd Scientist (-1)']);
    expect(by(rivals, 'blue')).toMatchObject({leader: true, sources: {tr: 54, cards: 12, tiles: 3, milestones: 5, awards: 4}, closest: ['2nd Tourist (-1)']});
  });
});

describe('table.js attackAdvice', () => {
  const options = ['Remove 5 plants from blue', 'Remove 3 plants from green', 'Skip removing plants'];

  it('reads the attack from the prompt title', () => {
    expect(Tb.parseAttack('Select player to remove up to 5 plants')).toEqual({kind: 'plants', resource: 'plants', amount: 5});
    expect(Tb.parseAttack('Select player to decrease heat production by 2 step(s)')).toEqual({kind: 'production', resource: 'heat', amount: 2});
    expect(Tb.parseAttack('Select player to steal up to 2 titanium from')).toEqual({kind: 'steal', resource: 'titanium', amount: 2});
    expect(Tb.parseAttack('Select card to remove 2 Animal(s)')).toEqual({kind: 'cardResource', resource: 'animal', amount: 2});
    expect(Tb.parseAttack('Select player to remove up to 4 M€ from')).toEqual({kind: 'stock', resource: 'megacredits', amount: 4});
    expect(Tb.parseAttack('Take your first action')).toBeUndefined();
    expect(Tb.attackAdvice(last(), 'Take your first action', ['blue'])).toBeUndefined();
  });

  it('in the final generation counts greeneries lost, and picks the target that moves our place', () => {
    // Blue: 9 plants + 1 production = one final greenery; 5 fewer leaves none: 1 VP (oxygen is full, no TR).
    // Our chance of finishing ahead of blue goes from 1 - Phi(2.210 / 7.778) = 0.388 to 1 - Phi(1.210 / 7.778) = 0.438.
    // Green: 3 plants were never a greenery: nothing lost.
    const a = Tb.attackAdvice(last(), 'Select player to remove up to 5 plants', options) as Attack;
    expect(a.canSkip).toBe(true);
    expect(by(a.rows, 'blue')).toMatchObject({loss: 1, gain: 0, before: expect.closeTo(0.388, 3), after: expect.closeTo(0.438, 3), places: expect.closeTo(0.05, 3)});
    expect(by(a.rows, 'green')).toMatchObject({loss: 0, places: 0});
    expect(a.best?.color).toBe('blue');
    expect(a.worth).toBe(true);
    expect(a.lines[0]).toBe('ATTACK (5 plants): hit blue. It moves our finish most (they lose ~1 VP; 39% -> 44% to finish ahead of them).');
    expect(a.lines[1]).toContain('breaks a greenery they could place now');
  });

  it('says none is worth it when every target is far from us, and who the hit would help', () => {
    const v = last();
    v.players[0]!.victoryPointsBreakdown.total = 90; // we are 28 and 22 clear of them
    const a = Tb.attackAdvice(v, 'Select player to remove up to 5 plants', options) as Attack;
    expect(a.worth).toBe(false);
    expect(a.lines[0]).toBe('ATTACK (5 plants): NONE WORTH IT for our place. No target is a player we are racing; a hit on blue mostly helps green. ' +
      'Skip it, or if it costs nothing take it from green, the highest placed of them.');
  });

  it('values resources on a card, a production step and a steal', () => {
    // Two of Birds' three animals in the final generation: 2 VP. Ahead of blue: 0.388 -> 1 - Phi(0.210 / 7.778) = 0.489.
    const card = Tb.attackAdvice(last(), 'Select card to remove 2 Animal(s)', ['Birds']) as Attack;
    expect(card.rows[0]).toMatchObject({label: 'blue Birds', loss: 2, after: expect.closeTo(0.489, 3)});
    // A step of plant production in the final generation: blue still has 9 + 0 plants, one greenery either way.
    const prod = Tb.attackAdvice(last(), 'Select player to decrease plants production by 1 step(s)', ['blue', 'red']) as Attack;
    expect(by(prod.rows, 'blue').loss).toBe(0);
    expect(prod.worth).toBe(false);
    expect(prod.lines[0]).toContain('No target loses anything that scores');
    // 4.01 production phases left: two steps of M€ production are 0.694 VP at value.js's prices, and blue has 15 to lose.
    const mid = Tb.attackAdvice(middle(), 'Select player to decrease megacredits production by 2 step(s)', ['blue', 'green']) as Attack;
    expect(by(mid.rows, 'blue').loss).toBeCloseTo(0.6938, 4);
    expect(mid.best?.color).toBe('green'); // blue is out of reach; green is the one behind us
    // A steal of 2 titanium at 2.7 M€ each: they lose 0.45 VP and we gain 0.45.
    const steal = Tb.promptLines(last(), {type: 'or', title: 'Select one option', options: [
      {type: 'option', title: {message: 'Steal ${0} ${1} from ${2}', data: [{value: '2'}, {value: 'titanium'}, {value: 'blue'}]}}, {type: 'option', title: 'Do not steal'}]});
    expect(steal[0]).toBe('ATTACK (2 titanium): hit blue. It moves our finish most (they lose ~0.5 VP, we gain ~0.5; 39% -> 43% to finish ahead of them).');
    expect(Tb.promptLines(last(), {type: 'or', title: 'Take your first action', options: [{type: 'option', title: 'Pass for this generation'}]})).toEqual([]);
  });
});

describe('table.js draftLines', () => {
  it('prices denial by the receiver\'s share of our race', () => {
    // In the final-generation view blue is 61% of our race: a card worth +12 to them is worth 7 to us to take away.
    const L = Tb.draftLines(last(), 'blue', [{name: 'X', them: {net: 12}}, {name: 'Y', them: {net: 2}}]);
    expect(L[1]?.startsWith('PACK GOES TO blue Teractor: proj 76 (2nd, 2 ahead of us)')).toBe(true);
    expect(L[2]).toBe('DENIAL, in M€ to us on top of the card\'s own worth: X ~7 (61% of their +12)');
    // A receiver out of our race (the last generation, blue 12 ahead): nothing. In mid-game nobody is out.
    const far = last(); far.players[1]!.victoryPointsBreakdown.total += 10;
    expect(Tb.draftLines(far, 'blue', [{name: 'X', them: {net: 12}}])[2]).toBe('DENIAL: none. blue is out of our race; take our own best card.');
    expect(Tb.draftLines(middle(), 'blue', [{name: 'X', them: {net: 12}}]).some((l: string) => /out of our race/.test(l))).toBe(false);
  });
});
