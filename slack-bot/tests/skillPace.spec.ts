import {createRequire} from 'node:module';
import {describe, expect, it} from 'vitest';

// The game-length forecast (skill script clock.js `paceForecast` / `tableForecast`) against named positions of the
// league's games, and the fitted numbers in references/pace-prior.json against the games they were fitted to.
type Forecast = {stepsAtStart: number; exact: boolean; left: number; lastGen: number; expectedLastGen: number; pLast: number; low: number; high: number;
  dist: Array<number>; cdf: Array<number>; phasesLeft: number; pace: number; paceGens: number; players: number; text: string};
type LeagueGame = {id: string; name: string; players: number; generations: number; starts: Array<number>; closed: Array<number>; wgt: boolean; winner: number};
type Prior = Record<string, number> & {league: Array<LeagueGame>; validation: {leaveOneOut: Record<string, {maeNew: number; maeOld: number}>}};
const C = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/clock.js') as {
  tableForecast: (game: Record<string, unknown>, players?: number | Array<unknown>) => Forecast;
  paceForecast: (s: {players: number; generation: number; stepsAtStart: number; starts?: Record<number, number>; wgt?: boolean}) => Forecast;
  winningScore: (f: Forecast) => {expected: number; sd: number; perGeneration: number};
  clock: (T: {v: unknown}) => string;
  PACE: Prior;
};
const E = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/endgame.js') as {stage: (view: unknown) => {stage: string; pLast: number; left: number; text: string}};
const P = C.PACE;
const game = (name: string): LeagueGame => P.league.find((g) => g.name === name)!;

/** The game as the driver sees it at the start of generation `gen` of a recorded game: what genstart-<pid>.json holds by then. */
function at(name: string, gen: number): Record<string, unknown> {
  const g = game(name), by: Record<number, number> = {};
  for (let k = 1; k <= gen; k++) by[k] = g.starts[k - 1]!;
  return {generation: gen, phase: 'drafting', temperature: 0, oxygenLevel: 0, oceans: 0, stepsAtGenerationStart: g.starts[gen - 1], stepsByGenerationStart: by,
    gameOptions: {boardName: 'Tharsis', solarPhaseOption: g.wgt}};
}
const forecast = (name: string, gen: number) => C.tableForecast(at(name, gen), game(name).players);

describe('the pace forecast on the league\'s own games (skill script clock.js)', () => {
  it('reads the step counts the brief and the league record agree on', () => {
    // Steps left at the start of each generation, from final.game.globalsPerGeneration (an entry is the state at the
    // END of a generation) against each board's maxima. The three "amazonis p." games finished at 8 C, 14%, 9
    // oceans: standard tracks, so their opening is 42, not 51; only Massive Stellar Cloud is the long board.
    expect(game('Residual Optics Current').starts).toEqual([42, 34, 34, 31, 29, 27, 23, 16, 13, 4, 0]);
    expect(game('Erratic Fusion Link').starts).toEqual([42, 41, 39, 37, 37, 32, 32, 26, 20, 14, 8, 0]);
    expect(game('Binary Pressure Unit').starts[0]).toBe(42);
    expect(game('Massive Stellar Cloud').starts[0]).toBe(51);
    expect(P.league.filter((g) => g.wgt)).toEqual([]);
  });

  it('gives both 3-player games the length they had, from generation 1, where the steps-only table said 8', () => {
    // Residual Optics Current ended in generation 10, Erratic Fusion Link in 11. A forecast that ignored the players
    // (8 or 9 at generation 1, as the old table had it) or one that said 11 for every 3-player position fails here.
    const roc = [1, 5, 8].map((gen) => forecast('Residual Optics Current', gen));
    const efl = [1, 5, 8].map((gen) => forecast('Erratic Fusion Link', gen));
    expect(roc.map((f) => f.lastGen)).toEqual([11, 10, 10]);
    expect(efl.map((f) => f.lastGen)).toEqual([11, 11, 11]);
    expect(roc.map((f) => f.expectedLastGen)).toEqual([expect.closeTo(11.06, 2), expect.closeTo(10.33, 2), expect.closeTo(10.12, 2)]);
    expect(efl.map((f) => f.expectedLastGen)).toEqual([expect.closeTo(11.06, 2), expect.closeTo(11.45, 2), expect.closeTo(11.54, 2)]);
    // Generation 1 has no evidence of this game's pace; by generation 8 six generations of it have been read.
    expect([roc[0]!.paceGens, roc[2]!.paceGens]).toEqual([0, 6]);
    expect(roc.every((f) => f.pLast < 0.01)).toBe(true);
    // The range: 9 to 13 at the start of either game.
    expect([roc[0]!.low, roc[0]!.high]).toEqual([9, 13]);
  });

  it('gives the chance that a generation is the last, and is sure only where the league always was', () => {
    // Erratic Fusion Link, generation 11, 8 steps left: three players close about 7.9 in a generation that late,
    // an even chance (it was the last). Residual Optics Current, generation 10, 4 steps: certain (it was the last;
    // all 7 starts with 4 steps or fewer were). Volatile Matter Stream, generation 11, 5 steps: 0.88 (it was NOT the
    // last: the one start above 4 steps where a game went on).
    expect(forecast('Erratic Fusion Link', 11).pLast).toBeCloseTo(0.519, 3);
    expect(forecast('Residual Optics Current', 10)).toMatchObject({pLast: 1, lastGen: 10, left: 1, phasesLeft: 0});
    expect(forecast('Volatile Matter Stream', 11).pLast).toBeCloseTo(0.879, 3);
    expect(P.certainAt).toBe(4);
    // The chances of each last generation add up to one, and the expectation is their mean.
    const f = forecast('Erratic Fusion Link', 5);
    expect(f.dist.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
    expect(f.dist.reduce((t, p, k) => t + p * (5 + k), 0)).toBeCloseTo(f.expectedLastGen, 9);
  });

  it('scales with the players and reads the game\'s own pace', () => {
    // Same position, 32 steps at the start of generation 3: five players end sooner than three.
    expect(C.paceForecast({players: 5, generation: 3, stepsAtStart: 32}).lastGen).toBe(8);
    expect(C.paceForecast({players: 3, generation: 3, stepsAtStart: 32}).lastGen).toBe(10);
    // Volatile Matter Stream (4 players, 12 generations) closed slowly: by generation 9 it reads 0.80 of the league's
    // pace and puts the end in 12, where the league's pace alone says 11.
    const slow = forecast('Volatile Matter Stream', 9);
    expect(slow.pace).toBeCloseTo(0.801, 3);
    expect(slow.lastGen).toBe(12);
    expect(C.paceForecast({players: 4, generation: 9, stepsAtStart: 27}).lastGen).toBe(11);
    // Active Carbon Cloud (5 players, 7 generations) closed fast: 1.06 by generation 5, the end in 8, expected 7.77.
    expect(forecast('Active Carbon Cloud', 5)).toMatchObject({pace: expect.closeTo(1.062, 3), lastGen: 8, expectedLastGen: expect.closeTo(7.77, 2)});
    // World Government Terraforming adds a step after each generation but the last: the end comes no later, and sooner on average.
    const off = C.paceForecast({players: 3, generation: 3, stepsAtStart: 32}), on = C.paceForecast({players: 3, generation: 3, stepsAtStart: 32, wgt: true});
    expect(on.expectedLastGen).toBeLessThan(off.expectedLastGen - 0.3);
    // And a game that closed 4 a generation with WGT on owes one of each to WGT: it reads a slower pace (1.068
    // against 1.116), though its end still comes sooner (9.14 against 9.51) for the steps WGT will add.
    const starts = {1: 42, 2: 38, 3: 34, 4: 30, 5: 26};
    expect(C.paceForecast({players: 3, generation: 5, stepsAtStart: 26, starts}).pace).toBeCloseTo(1.116, 3);
    expect(C.paceForecast({players: 3, generation: 5, stepsAtStart: 26, starts, wgt: true})).toMatchObject({pace: expect.closeTo(1.068, 3), expectedLastGen: expect.closeTo(9.14, 2)});
  });

  it('prices the winning score by the length', () => {
    // The league's winners: 10.34 VP a generation of the game (least squares through 0 over 16 games, sd 6.9):
    // 105 and 121 in the 3-player games of 10 and 11 generations, against 103 and 114 so priced.
    expect(P.winnerVpPerGeneration).toBeCloseTo(10.3369, 4);
    const w = C.winningScore(forecast('Residual Optics Current', 1));
    expect(w.expected).toBeCloseTo(10.3369 * 11.064, 1);
  });

  it('has the numbers that are the fit of the games it lists', async () => {
    // pace-prior.json is written by tools/fit-pace.mjs --write; this refits from the games it lists. A hand edit of a
    // number, or games added without a refit, fails here.
    const tool = '../tools/fit-pace.mjs';
    const F = await import(/* @vite-ignore */ tool) as {fit: (games: Array<LeagueGame>) => Record<string, number>};
    const m = F.fit(P.league);
    for (const k of ['growth', 'opening', 'overdispersion', 'priorGames', 'winnerVpPerGeneration', 'winnerVpSd']) expect(P[k], k).toBeCloseTo(m[k]!, 3);
    expect([P.certainAt, P.certainCount, P.usualPlayers, P.games]).toEqual([m.certainAt, m.certainCount, m.usualPlayers, P.league.length]);
    // The values, as fitted to the 16 games of 2026-12-28.
    expect([P.growth, P.opening]).toEqual([expect.closeTo(0.2628, 4), expect.closeTo(0.9722, 4)]);
  });
});

describe('what the driver prints and decides from it', () => {
  const seat = (color: string) => ({color, name: color, megacredits: 30, megacreditProduction: 10, steel: 0, steelProduction: 0, steelValue: 2, titanium: 0,
    titaniumProduction: 0, titaniumValue: 3, plants: 0, plantProduction: 2, energy: 0, energyProduction: 1, heat: 0, heatProduction: 2, terraformRating: 25,
    tags: {}, tableau: [], cardsInHandNbr: 5, citiesCount: 0, coloniesCount: 0, fleetSize: 1, tradesThisGeneration: 0, actionsThisGeneration: []});
  const view = (name: string, gen: number) => {
    const players = Array.from({length: game(name).players}, (_, i) => seat(['red', 'blue', 'green', 'yellow', 'black'][i]!));
    return {thisPlayer: players[0], players, cardsInHand: [], game: {...at(name, gen), temperature: -10, oxygenLevel: 6, oceans: 4, venusScaleLevel: 10,
      spaces: [], milestones: [], awards: [], colonies: [], passedPlayers: []}};
  };

  it('prints the forecast with its chances and the winning score, and no longer says to plan for the earlier forecast', () => {
    const text = C.clock({v: view('Erratic Fusion Link', 8)});
    expect(text).toContain("THIS TABLE'S HISTORY (pace of 16 games): 3 players, 26 steps left at the start of generation 8");
    expect(text).toContain('Expect the last generation to be 11 (10 to 13 8 times in 10); chance this generation is the last: 0%.');
    expect(text).toContain('WINNING SCORE for that length: about 119 VP');
    expect(text).not.toContain('EARLIER');
  });

  it('calls the last generation on the chance, and on the steps left now', () => {
    expect(E.stage(view('Erratic Fusion Link', 11))).toMatchObject({stage: 'last', pLast: expect.closeTo(0.519, 3)});
    expect(E.stage(view('Erratic Fusion Link', 10))).toMatchObject({stage: 'penultimate'});
    expect(E.stage(view('Erratic Fusion Link', 8))).toMatchObject({stage: 'earlier'});
  });
});
