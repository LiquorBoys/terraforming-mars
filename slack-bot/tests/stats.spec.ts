import {describe, expect, it} from 'vitest';

// The stats page is plain JavaScript served as-is from public/; load it by path.
type Player = Record<string, unknown> & {key: string; rank: number};
type Game = {id: string; name: string; createdAt: string; generations: number; players: Array<Player>; awards?: Array<unknown>};
type League = {
  games: Array<{index: number; players: Array<{key: string; ratingDelta: number; displayName: string}>}>;
  players: Array<{key: string; name: string; color: string | null; rating: number; games: number; wins: number; unspentAvg: number; unspentMax: number;
    awardsFunded: number; awardsGifted: number; secondsPerAction: number | null; history: Array<{rating: number}>}>;
  corporations: Array<{name: string; plays: number; wins: number; score: number; thin: boolean; surpriseSum: number}>;
  cards: Array<{name: string; plays: number; wins: number; people: number; avgRank: number; rawSurprise: number; score: number; thin: boolean}>;
};
const load = async () => {
  const path = '../public/stats/compute.js';
  return await import(/* @vite-ignore */ path) as {
    computeLeague: (games: Array<Game>) => League; START_RATING: number; K: number; THIN_PLAYS: number; SHRINK: number;
    disagreements: (league: Array<{name: string; plays: number; score: number}>, model: Array<{name: string; middle?: {net: number}}>, minPlays?: number) =>
      {compared: number; modelHigher: Array<{name: string; gap: number}>; leagueHigher: Array<{name: string; gap: number}>};
    rateGame: (players: Array<Player>, ratingOf: (key: string) => number) => Array<{key: string; delta: number; surprise: number}>;
    withoutPlayers: (league: League, keys: Array<string>) => League & {hidden: Array<string>; achievements: Array<{id: string; holders: Array<{key: string}>}>};
    cardPoints: (model: Array<Record<string, unknown>>, minPlays?: number) => {compared: number; most: Array<{name: string; vp: number}>;
      over: Array<{name: string; gap: number}>; under: Array<{name: string; gap: number}>};
    cardReturns: (model: Array<Record<string, unknown>>, minPlays?: number) => {compared: number; more: Array<{name: string; gap: number}>; less: Array<{name: string; gap: number}>};
  };
};

const p = (key: string, rank: number, extra: Record<string, unknown> = {}): Player => ({
  key, name: key, color: key, rank, vp: 100 - rank * 10, corps: ['Corp ' + key], megacredits: 0,
  steel: 0, steelValue: 2, titanium: 0, titaniumValue: 3, actions: 100, clockMs: 100_000, ...extra,
});
const game = (n: number, players: Array<Player>, awards: Array<unknown> = []): Game =>
  ({id: 'g' + n, name: 'Game ' + n, createdAt: `2026-11-${String(n).padStart(2, '0')}T00:00:00.000Z`, generations: 10, players, awards});

describe('ratings', () => {
  it('moves equal-rated players by rank and sums to zero', async () => {
    const {rateGame, K} = await load();
    const rows = rateGame([p('a', 1), p('b', 2), p('c', 3)], () => 1500);
    expect(rows.map((r) => Math.round(r.delta))).toEqual([K / 2, 0, -K / 2]);
    expect(rows.reduce((s, r) => s + r.delta, 0)).toBeCloseTo(0);
  });

  it('gives a favourite less for winning than an underdog, and nothing in a one-player game', async () => {
    const {rateGame} = await load();
    const ratings: Record<string, number> = {strong: 1700, weak: 1300};
    const favouriteWins = rateGame([p('strong', 1), p('weak', 2)], (k) => ratings[k]!);
    const upset = rateGame([p('strong', 2), p('weak', 1)], (k) => ratings[k]!);
    expect(favouriteWins[0]!.delta).toBeGreaterThan(0);
    expect(upset[1]!.delta).toBeGreaterThan(favouriteWins[0]!.delta * 5);
    expect(rateGame([p('solo', 1)], () => 1500)[0]!.delta).toBe(0);
  });

  it('plays games in date order whatever order they arrive in, and treats level finishes as draws', async () => {
    const {computeLeague, START_RATING} = await load();
    const league = computeLeague([game(2, [p('a', 1), p('b', 1)]), game(1, [p('a', 1), p('b', 2)])]);
    expect(league.games.map((g) => g.index)).toEqual([1, 2]);
    const a = league.players.find((x) => x.key === 'a')!;
    expect(a.history).toHaveLength(2);
    // After winning game 1, a level finish against a lower-rated player costs a little.
    expect(a.history[0]!.rating).toBeGreaterThan(START_RATING);
    expect(a.history[1]!.rating).toBeLessThan(a.history[0]!.rating);
    expect(a.wins).toBe(2);
  });

  it('rates Claude separately per model and names the seat by it', async () => {
    const {computeLeague} = await load();
    const league = computeLeague([
      game(1, [p('u_x', 2, {name: 'Alice'}), p('claude-opus', 1, {name: 'Claude', claudeModel: 'opus'})]),
      game(2, [p('u_x', 1, {name: 'Alice B'}), p('claude-sonnet', 2, {name: 'Claude', claudeModel: 'sonnet'})]),
    ]);
    expect(league.players.map((x) => x.name).sort()).toEqual(['Alice B', 'Claude (Opus)', 'Claude (Sonnet)']);
    expect(league.players.find((x) => x.key === 'claude-opus')!.games).toBe(1);
  });

  it('gives each player the colour they usually play, the latest one on a tie', async () => {
    const {computeLeague} = await load();
    const league = computeLeague([
      game(1, [p('a', 1, {color: 'black'}), p('b', 2, {color: 'red'}), p('c', 3, {color: 'green'})]),
      game(2, [p('a', 1, {color: 'blue'}), p('b', 2, {color: 'red'}), p('c', 3, {color: undefined})]),
      game(3, [p('a', 1, {color: 'black'}), p('b', 2, {color: 'yellow'})]),
      game(4, [p('b', 1, {color: 'yellow'}), p('c', 2, {color: 'pink'})]),
    ]);
    const color = (key: string) => league.players.find((x) => x.key === key)!.color;
    expect(color('a')).toBe('black'); // black twice, blue once
    expect(color('b')).toBe('yellow'); // red twice and yellow twice: the one played last
    expect(color('c')).toBe('pink'); // green once and pink once, pink last; the game without a colour counts for neither
    expect(Object.keys(league.players[0]!)).not.toContain('colorCounts');
  });

  it('leaves a hidden player off the lists without changing anyone else or the games', async () => {
    const {computeLeague, withoutPlayers} = await load();
    const full = computeLeague([
      game(1, [p('u_x', 2, {name: 'Alice'}), p('claude-opus', 1, {name: 'Claude', claudeModel: 'opus'})]),
      game(2, [p('u_x', 1, {name: 'Alice', megacreditProduction: 12}), p('claude-sonnet', 2, {name: 'Claude', claudeModel: 'sonnet', megacreditProduction: 50})]),
    ]);
    const shown = withoutPlayers(full, ['claude-sonnet']);
    expect(shown.players.map((x) => x.key).sort()).toEqual(['claude-opus', 'u_x']);
    expect(shown.hidden).toEqual(['claude-sonnet']);
    // Alice's rating still carries the game she won against the hidden seat.
    expect(shown.players.find((x) => x.key === 'u_x')).toEqual(full.players.find((x) => x.key === 'u_x'));
    expect(shown.games).toBe(full.games);
    expect(shown.games[1]!.players.map((x) => x.key)).toContain('claude-sonnet');
    // Tycoon (50 M€ production) was earned by the hidden seat alone: nobody is listed for it.
    const tycoon = (l: unknown) => (l as {achievements: Array<{id: string; holders: Array<{key: string}>}>}).achievements.find((a) => a.id === 'tycoon')!.holders.map((h) => h.key);
    expect(tycoon(full)).toEqual(['claude-sonnet']);
    expect(tycoon(shown)).toEqual([]);
  });
});

describe('corporations', () => {
  it('credits a game to every corporation the player had', async () => {
    const {computeLeague} = await load();
    const league = computeLeague([game(1, [p('a', 1, {corps: ['Valley Trust', 'Poseidon']}), p('b', 2, {corps: ['Splice']})])]);
    expect(league.corporations.map((c) => [c.name, c.plays, c.wins]).sort()).toEqual([['Poseidon', 1, 1], ['Splice', 1, 0], ['Valley Trust', 1, 1]]);
  });

  it('shrinks small samples toward zero and marks them thin', async () => {
    const {computeLeague, THIN_PLAYS, SHRINK} = await load();
    const league = computeLeague([game(1, [p('a', 1, {corps: ['Helion']}), p('b', 2, {corps: ['Ecoline']})])]);
    const helion = league.corporations.find((c) => c.name === 'Helion')!;
    expect(helion).toMatchObject({plays: 1, wins: 1, thin: true});
    expect(helion.score).toBeCloseTo(helion.surpriseSum / (1 + SHRINK));
    expect(helion.score).toBeGreaterThan(0);
    expect(league.corporations[0]!.name).toBe('Helion');
    expect(THIN_PLAYS).toBeGreaterThan(1);
  });
});

describe('cards', () => {
  it('counts each card a player had in play, leaving corporations out', async () => {
    const {computeLeague, SHRINK} = await load();
    // Two unrated players: the winner beats a 50% expectation by half a game, the loser falls short by half.
    const league = computeLeague([game(1, [p('a', 1, {cards: ['Corp a', 'Ants', 'Pets']}), p('b', 2, {cards: ['Corp b', 'Ants']})])]);
    expect(league.cards.map((c) => c.name)).toEqual(['Ants', 'Pets']);
    const [ants, pets] = league.cards;
    expect(ants).toMatchObject({plays: 2, wins: 1, people: 2, avgRank: 1.5, thin: true});
    expect(ants!.rawSurprise).toBeCloseTo(0);
    expect(pets).toMatchObject({plays: 1, wins: 1, people: 1, avgRank: 1});
    expect(pets!.rawSurprise).toBeCloseTo(0.5);
    expect(pets!.score).toBeCloseTo(0.5 / (1 + SHRINK));
  });
});

describe('model against league', () => {
  it('ranks each card both ways and lists the widest gaps in each direction', async () => {
    const {disagreements} = await load();
    const league = [
      {name: 'A', plays: 6, score: -0.2}, {name: 'B', plays: 6, score: 0}, {name: 'C', plays: 6, score: 0.2},
      {name: 'Thin', plays: 2, score: 0.9}, {name: 'Unpriced', plays: 9, score: 0.5},
    ];
    const model = [{name: 'A', middle: {net: 20}}, {name: 'B', middle: {net: 5}}, {name: 'C', middle: {net: -3}}, {name: 'Thin', middle: {net: 30}}];
    const d = disagreements(league, model, 5);
    // A is the model's top (1) and the league's bottom (0); C the reverse; B is in the middle on both.
    expect(d.compared).toBe(3);
    expect(d.modelHigher).toMatchObject([{name: 'A', gap: 1}]);
    expect(d.leagueHigher).toMatchObject([{name: 'C', gap: -1}]);
  });
});

describe('points and returns in our games', () => {
  const card = (name: string, vpBasis: string, league: Record<string, unknown>) => ({name, vpBasis, league: {plays: 4, vpMax: 9, gen: 5, ...league}});

  it('lists the cards that scored most, and where the score parts from the model, leaving fixed scores out', async () => {
    const {cardPoints} = await load();
    const d = cardPoints([
      card('Host', 'resources', {vp: 6.2, modelVp: 4}),
      card('Tags', 'count', {vp: 2.5, modelVp: 3.1}),
      card('Printed', 'printed', {vp: 2, modelVp: 2}),
      card('Rated', 'rated', {vp: 8, modelVp: null}),
      card('No points', 'none', {vp: 0, modelVp: 0}),
      card('Thin', 'resources', {vp: 20, modelVp: 1, plays: 2}),
      {name: 'Never played', vpBasis: 'resources'},
    ]);
    // Rated has no count to compare and Printed cannot differ: only Host and Tags are compared.
    expect(d.compared).toBe(2);
    expect(d.most.map((r) => r.name)).toEqual(['Rated', 'Host', 'Tags', 'Printed']);
    expect(d.over).toMatchObject([{name: 'Host', gap: 2.2}]);
    expect(d.under).toMatchObject([{name: 'Tags', gap: -0.6}]);
  });

  it('lists what returned more and less than predicted, and never calls a lower bound a shortfall', async () => {
    const {cardReturns} = await load();
    const d = cardReturns([
      card('Engine', 'none', {real: 44.8, pred: 23.3}),
      card('Dud', 'none', {real: 8.8, pred: 26.4}),
      card('Bounded', 'none', {real: 5, pred: 18, lowerBound: true}),
      card('Bounded and over', 'none', {real: 30, pred: 18, lowerBound: true}),
      card('No figures', 'none', {real: null, pred: null}),
      card('Thin', 'none', {real: 90, pred: 1, plays: 1}),
    ]);
    expect(d.compared).toBe(4);
    expect(d.more).toMatchObject([{name: 'Engine', gap: 21.5}, {name: 'Bounded and over', gap: 12}]);
    expect(d.less).toMatchObject([{name: 'Dud', gap: -17.6}]);
  });
});

describe('achievements', () => {
  const holders = (league: unknown, id: string) => (league as {achievements: Array<{id: string; holders: Array<{name: string; count: number}>}>})
    .achievements.find((a) => a.id === id)!.holders.map((h) => `${h.name}×${h.count}`);

  it('gives Tycoon for 50 M€ production and counts repeats', async () => {
    const {computeLeague} = await load();
    const league = computeLeague([
      game(1, [p('a', 1, {megacreditProduction: 50}), p('b', 2, {megacreditProduction: 49})]),
      game(2, [p('a', 1, {megacreditProduction: 61}), p('b', 2, {megacreditProduction: 12})]),
    ]);
    expect(holders(league, 'tycoon')).toEqual(['a×2']);
  });

  it('wants every card of a set, counting an expansion card only when that expansion was in the game', async () => {
    const {computeLeague} = await load();
    const core = ['Research Outpost', 'Earth Catapult', 'Anti-Gravity Technology'];
    const withColonies = {...game(1, [p('a', 1, {cards: core}), p('b', 2, {cards: [...core, 'Sky Docks']})]), expansions: ['colonies', 'promo']};
    const without = {...game(2, [p('a', 1, {cards: core}), p('b', 2, {cards: ['Advanced Alloys']})]), expansions: []};
    const league = computeLeague([withColonies, without] as never);
    expect(holders(league, 'bulk-buyer').sort()).toEqual(['a×1', 'b×1']);
    // Without the promo set, Advanced Alloys alone is every metal card there is.
    expect(holders(league, 'metallurgist')).toEqual(['b×1']);
  });

  it('gives Benefactor only for funding all three awards and coming last in each', async () => {
    const {computeLeague} = await load();
    const award = (fundedBy: string, a: number, b: number, c: number) => ({name: 'x', fundedBy, scores: [{color: 'a', score: a}, {color: 'b', score: b}, {color: 'c', score: c}]});
    const three = (awards: Array<unknown>, n: number) => game(n, [p('a', 1), p('b', 2), p('c', 3)], awards);
    const league = computeLeague([
      three([award('a', 0, 4, 9), award('a', 1, 1, 5), award('a', 2, 3, 3)], 1), // a funded all three, last or level-last in each
      three([award('b', 5, 0, 9), award('b', 5, 1, 9), award('c', 5, 0, 9)], 2), // b last in all, but did not fund the third
      three([award('c', 5, 9, 0), award('c', 5, 9, 0)], 3), // c funded both and lost both, but only two were funded
      three([award('b', 5, 0, 9), award('b', 5, 1, 9), award('b', 5, 5, 5)], 4), // all level on the third: that is not last
    ]);
    expect(holders(league, 'benefactor')).toEqual(['a×1']);
  });

  it('gives Conglomerate for three corporations, or four where everyone starts with two', async () => {
    const {computeLeague} = await load();
    const league = computeLeague([
      game(1, [p('a', 1, {corps: ['Teractor', 'EcoTec', 'Ecoline']}), p('b', 2, {corps: ['Valley Trust', 'Poseidon']})]),
      {...game(2, [p('a', 1, {corps: ['Helion', 'Vitor', 'Arklight']}), p('b', 2, {corps: ['Helion', 'Vitor', 'Arklight', 'Splice']})]), options: {twoCorps: true}},
    ] as never);
    expect(holders(league, 'conglomerate').sort()).toEqual(['a×1', 'b×1']);
  });

  it('gives Free rider only to a winner who raised no global parameter at all', async () => {
    const {computeLeague} = await load();
    const none = {oceans: 0, oxygen: 0, temperature: 0, venus: 0};
    const league = computeLeague([
      game(1, [p('a', 1, {globalSteps: none}), p('b', 2, {globalSteps: {...none, oxygen: 6}})]), // a won on cards alone
      game(2, [p('a', 1, {globalSteps: {...none, venus: 1}}), p('b', 2, {globalSteps: none})]), // one Venus step spoils it; b raised nothing but lost
      game(3, [p('b', 1), p('a', 2)]), // an old record without the count proves nothing
      game(4, [p('b', 1, {globalSteps: none})]), // alone at the table is not a win
    ]);
    expect(holders(league, 'free-rider')).toEqual(['a×1']);
  });

  it("gives Fence builder to whoever sealed in someone else's Nomads, not to their owner", async () => {
    const {computeLeague} = await load();
    const sealed = {...game(1, [p('a', 1), p('b', 2)]), nomads: {space: '20', owner: 'b', boxedIn: true, sealedBy: 'a'}};
    const ownGoal = {...game(2, [p('a', 1), p('b', 2)]), nomads: {space: '20', owner: 'b', boxedIn: true, sealedBy: 'b'}};
    const free = {...game(3, [p('a', 1), p('b', 2)]), nomads: {space: '20', owner: 'b', boxedIn: false, sealedBy: null}};
    expect(holders(computeLeague([sealed, ownGoal, free] as never), 'fence-builder')).toEqual(['a×1']);
  });
});

describe('the silly ones', () => {
  it('values leftover steel and titanium at what they were worth to that player', async () => {
    const {computeLeague} = await load();
    const league = computeLeague([
      game(1, [p('a', 1, {steel: 10, steelValue: 3, titanium: 2, titaniumValue: 4}), p('b', 2)]),
      game(2, [p('a', 1), p('b', 2)]),
    ]);
    const a = league.players.find((x) => x.key === 'a')!;
    expect(a.unspentMax).toBe(38);
    expect(a.unspentAvg).toBe(19);
  });

  it('takes the final production phase back off, since the record is read after it', async () => {
    const {computeLeague} = await load();
    const league = computeLeague([game(1, [
      // 6 titanium, all of it from the last production: nothing was left unspent.
      p('income', 1, {steel: 2, steelValue: 2, steelProduction: 2, titanium: 6, titaniumValue: 3, titaniumProduction: 6}),
      // 3 titanium and 1 steel with no production: all of it was left unspent.
      p('hoarder', 2, {steel: 1, steelValue: 2, steelProduction: 0, titanium: 3, titaniumValue: 3, titaniumProduction: 0}),
      // Negative production never adds stock back.
      p('negative', 3, {steel: 4, steelValue: 2, steelProduction: -1, titanium: 0, titaniumValue: 3, titaniumProduction: 0}),
    ])]);
    const of = (k: string) => league.players.find((x) => x.key === k)!.unspentMax;
    expect([of('income'), of('hoarder'), of('negative')]).toEqual([0, 11, 8]);
  });

  it('counts an award as given away only when its funder is not level on the top score', async () => {
    const {computeLeague} = await load();
    const awards = [
      {name: 'Banker', fundedBy: 'a', scores: [{color: 'a', score: 3}, {color: 'b', score: 9}]},
      {name: 'Miner', fundedBy: 'a', scores: [{color: 'a', score: 5}, {color: 'b', score: 5}]},
      {name: 'Scientist', fundedBy: 'b', scores: [{color: 'a', score: 1}, {color: 'b', score: 4}]},
    ];
    const league = computeLeague([game(1, [p('a', 1), p('b', 2)], awards)]);
    expect(league.players.find((x) => x.key === 'a')).toMatchObject({awardsFunded: 2, awardsGifted: 1});
    expect(league.players.find((x) => x.key === 'b')).toMatchObject({awardsFunded: 1, awardsGifted: 0});
  });

  it('measures the clock per action, and leaves out anyone without one', async () => {
    const {computeLeague} = await load();
    const league = computeLeague([game(1, [p('a', 1, {clockMs: 300_000, actions: 60}), p('b', 2, {clockMs: null})])]);
    expect(league.players.find((x) => x.key === 'a')!.secondsPerAction).toBe(5);
    expect(league.players.find((x) => x.key === 'b')!.secondsPerAction).toBeNull();
  });
});
