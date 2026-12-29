import {createRequire} from 'node:module';
import {describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the module the way the driver does.
type Part = {what: string; value: number};
type Entry = {id: string; score: number; parts: Array<Part>; note: string};
type Opts = {gensLeft?: number; ownGreeneries?: number; weights?: Record<string, unknown>; color?: string};
type Kind = 'city' | 'greenery' | 'ocean' | 'other' | 'cathedral';
type Space = {id: string; spaceType: string; bonus: Array<number>; tileType?: number; color?: string; highlight?: string; cube?: number; x?: number; y?: number};
type View = {thisPlayer: Record<string, unknown>; players: Array<Record<string, unknown>>; game: Record<string, unknown> & {spaces: Array<Space>}};
const place = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/place.js') as {
  WEIGHTS: {vpNow: number; vpLater: number; deny: number; oceanRebate: number};
  scoreSpaces: (view: View, spaceIds: ReadonlyArray<string>, kind: Kind, opts?: Opts) => Array<Entry>;
  placeText: (view: View, spaceIds: ReadonlyArray<string>, kind: Kind, opts?: Opts) => string;
  kindFromTitle: (title: string) => Kind;
  coordinates: (spaces: ReadonlyArray<Space>) => Map<string, {x: number; y: number}>;
};

const GREENERY = 0, OCEAN = 1, CITY = 2;
type Tile = [id: string, tileType: number, color?: string];
type Layout = {size?: number; ocean?: Array<string>; bonus?: Record<string, Array<number>>; volcanic?: Array<string>; tiles?: Array<Tile>;
  /** Anything else a space carries: a land claim (`color` with no tile), a cube, the Noctis highlight. */
  patch?: Record<string, Partial<Space>>};

/**
 * The spaces of a board as the server sends them: no coordinates, two colony spaces, then `size` Mars spaces
 * numbered from 03. Everything is plain land unless `layout` says otherwise.
 *
 * Rows of the 61-space board, for working out neighbours by hand: 03-07, 08-13, 14-20, 21-28, 29-37, 38-45, 46-52,
 * 53-58, 59-63. So 33 touches 32 34 24 25 41 42; 41 touches 40 42 32 33 48 49; 50 touches 49 51 42 43 56 57.
 */
function spaces(layout: Layout = {}): Array<Space> {
  const out: Array<Space> = [{id: 'c01', spaceType: 'colony', bonus: []}, {id: 'c02', spaceType: 'colony', bonus: []}];
  for (let n = 3; n < 3 + (layout.size ?? 61); n++) {
    const id = String(n).padStart(2, '0');
    const space: Space = {id, spaceType: layout.ocean?.includes(id) ? 'ocean' : 'land', bonus: layout.bonus?.[id] ?? []};
    if (layout.volcanic?.includes(id)) space.highlight = 'volcanic';
    const tile = layout.tiles?.find((t) => t[0] === id);
    if (tile) {
      space.tileType = tile[1];
      if (tile[2] !== undefined) space.color = tile[2];
    }
    out.push({...space, ...layout.patch?.[id]});
  }
  return out;
}

type Seat = {color: string; plants?: number; plantProduction?: number; megacredits?: number};
/** A view fragment for `seats[0]`, on the board `layout` describes. */
function view(layout: Layout, seats: Array<Seat> = [{color: 'orange'}], game: Record<string, unknown> = {}): View {
  const players = seats.map((s) => ({plants: 0, plantProduction: 0, megacredits: 0, tableau: [], ...s}));
  return {thisPlayer: players[0]!, players, game: {spaces: spaces(layout), generation: 5, milestones: [], awards: [], ...game}};
}
const byId = (entries: Array<Entry>, id: string): Entry => entries.find((e) => e.id === id)!;
const part = (entry: Entry, what: RegExp): Part | undefined => entry.parts.find((p) => what.test(p.what));

// Elysium as recorded in the league file of "Erratic Vacuum Charge" (the board is static; only tiles change).
const ELYSIUM: Layout = {
  ocean: ['03', '04', '05', '06', '11', '12', '18', '19', '24', '26', '27', '32'],
  bonus: {'04': [0], '05': [3], '06': [1], '07': [3], '08': [0], '13': [1, 1], '14': [0, 0], '16': [3], '18': [2], '20': [3, 3, 3],
    '21': [2], '22': [2], '23': [2], '24': [2, 2], '25': [2], '26': [2], '27': [2], '28': [2, 1], '29': [2, 2], '30': [2, 2],
    '31': [2, 2], '32': [2, 2], '33': [2, 2], '34': [2, 2, 2], '35': [2, 2], '36': [2, 2], '37': [2, 0], '38': [1], '39': [2],
    '40': [2], '41': [2], '42': [2], '43': [2], '44': [2], '46': [0], '47': [1], '50': [1], '53': [1, 1], '57': [1, 1],
    '59': [1], '61': [3], '62': [3], '63': [1, 1]},
  volcanic: ['08', '14', '20', '37'],
};

describe('skill place.js', () => {
  it('rebuilds hex coordinates from the id order, for 61 and 91 spaces', () => {
    const small = place.coordinates(spaces());
    expect([small.get('03'), small.get('29'), small.get('33'), small.get('63')]).toEqual([{x: 4, y: 0}, {x: 0, y: 4}, {x: 4, y: 4}, {x: 8, y: 8}]);
    expect(small.has('c01')).toBe(false);
    // Amazonis Planitia: rows of 6 to 11 and back.
    const large = place.coordinates(spaces({size: 91}));
    expect([large.get('03'), large.get('43'), large.get('53'), large.get('93')]).toEqual([{x: 5, y: 0}, {x: 0, y: 5}, {x: 10, y: 5}, {x: 10, y: 10}]);
    expect(place.coordinates(spaces({size: 60})).size).toBe(0);
    const given = [{id: '03', spaceType: 'land', bonus: [], x: 7, y: 2}];
    expect(place.coordinates(given).get('03')).toEqual({x: 7, y: 2});
  });

  // 33 touches our greeneries 32 and 34 and four open spaces; 55 touches six open spaces and prints two cards.
  const twoGreeneries = view({tiles: [['32', GREENERY, 'orange'], ['34', GREENERY, 'orange']], bonus: {'55': [3, 3]}});
  for (const run of [
    // Last generation, no greenery to come: 2 VP on the board at 8 against two cards at 3.5, worth 0.4 of that now.
    {name: 'late', opts: {gensLeft: 1, ownGreeneries: 0}, expected: {'33': 16, '55': 2.8}},
    // Mid-game with ~4 greeneries to come, spread over 2, 4 and 7: four open spaces hold 0.3*2 + 0.4*4 + 0.3*4 = 3.4
    // of them, six hold 0.3*2 + 0.4*4 + 0.3*6 = 4; an expected VP is 5.5. 16 + 18.7 against 22 + 7.
    {name: 'mid-game', opts: {gensLeft: 6, ownGreeneries: 4}, expected: {'33': 34.7, '55': 29}},
  ] as const) {
    it(`city next to two own greeneries beats a 2-card bonus with nothing adjacent: ${run.name}`, () => {
      const ranked = place.scoreSpaces(twoGreeneries, ['55', '33'], 'city', run.opts);
      expect(ranked.map((e) => e.id)).toEqual(['33', '55']);
      expect(Object.fromEntries(ranked.map((e) => [e.id, e.score]))).toEqual(run.expected);
    });
  }

  it('makes every score the sum of its parts', () => {
    const ranked = place.scoreSpaces(twoGreeneries, ['55', '33'], 'city', {gensLeft: 6, ownGreeneries: 4});
    expect(byId(ranked, '33').parts).toEqual([
      {what: '2 greeneries adjacent now', value: 16},
      {what: '4 open land beside it for ~4 more of our greeneries', value: 18.7},
    ]);
    for (const e of ranked) expect(e.score).toBeCloseTo(e.parts.reduce((sum, p) => sum + p.value, 0), 5);
  });

  it('counts a rival greenery beside a city as much as one of ours', () => {
    const v = view({tiles: [['32', GREENERY, 'blue'], ['34', GREENERY, 'orange']]}, [{color: 'orange'}, {color: 'blue'}]);
    const [entry] = place.scoreSpaces(v, ['33'], 'city', {gensLeft: 1, ownGreeneries: 0});
    expect(entry!.parts[0]).toEqual({what: '2 greeneries adjacent now (1 rival)', value: 16});
  });

  it('gives a city less for neighbours that are ocean spaces', () => {
    // 3 greeneries to come, spread over 1.5, 3 and 5.25. Six open neighbours hold 0.45 + 1.2 + 1.575 = 3.225 of them;
    // three (the others reserved for oceans) hold 0.45 + 1.2 + 0.9 = 2.55.
    const v = view({ocean: ['24', '25', '32']});
    const ranked = place.scoreSpaces(v, ['33', '44'], 'city', {gensLeft: 6, ownGreeneries: 3});
    expect(ranked.map((e) => [e.id, e.score])).toEqual([['44', 17.7], ['33', 14]]);
    expect(byId(ranked, '33').note).toBe('open land 3, ocean space or blocked 3');
  });

  it('expects rivals to plant in the spaces a city shares with one of their cities', () => {
    // 43 shares 50 and 51 with blue's city 57. Blue has greeneries to place (0.8 * (8 + 4*6) / 8 + 0.3 * 5 = 4.7), so
    // each shared space gets one with chance 0.08 + 0.25; we fill half the six spaces ourselves (3 expected).
    // 2 * 0.33 * 0.5 = 0.33 VP at 5.5.
    const v = view({tiles: [['57', CITY, 'blue']]}, [{color: 'orange'}, {color: 'blue', plants: 8, plantProduction: 4}]);
    const [entry] = place.scoreSpaces(v, ['43'], 'city', {gensLeft: 6, ownGreeneries: 3});
    expect(entry!.parts).toEqual([
      {what: '6 open land beside it for ~3 more of our greeneries', value: 17.7},
      {what: 'rivals likely to plant beside it', value: 1.8},
    ]);
  });

  it('does not count neighbours no greenery of ours can go on', () => {
    // Around 33: 32 is the Noctis City space, 34 is blue's land claim, 24 and 25 touch a Red City (tile 37) at 17,
    // 41 holds a cube. Only 42 is left, and it takes one greenery in every case of the spread.
    const patch = {'32': {highlight: 'noctis'}, '34': {color: 'blue'}, '41': {cube: 1}};
    const v = view({patch, tiles: [['17', 37, 'blue']]}, [{color: 'orange'}, {color: 'blue'}]);
    const [entry] = place.scoreSpaces(v, ['33'], 'city', {gensLeft: 6, ownGreeneries: 3});
    expect(entry).toEqual({id: '33', score: 5.5, note: 'open land 1, ocean space or blocked 5',
      parts: [{what: '1 open land beside it for ~3 more of our greeneries', value: 5.5}]});
  });

  it('guesses the generations left from the pace of the table when the caller gives none', () => {
    // Generation 4, 21 of 42 steps done: 21 / 3.5 generations, half again for engines growing, is 9 a generation,
    // so 21 more steps take 3 generations. A TR step is then 8 + 2, and the Hellas ocean space nets 10 + 2 - 6.
    const v = view({bonus: {'61': [5]}}, [{color: 'orange'}, {color: 'blue'}], {generation: 4, temperature: -16, oxygenLevel: 7, oceans: 7});
    expect(place.scoreSpaces(v, ['61'], 'other', {ownGreeneries: 0})[0]!.parts).toEqual([{what: 'pay 6 M€ for an ocean (+1 TR)', value: 6}]);
  });

  it('values a second city only for what it adds to the room our greeneries already have', () => {
    // Our city at 33 has six open neighbours and one greenery is expected: a city at 55 shares none of them, so its
    // open land adds nothing. A city at 50 shares 42, which would then score twice: at most 1.75 greeneries land,
    // the first on 42, so 0.3*(2*0.5) + 0.4*2 + 0.3*(2 + 0.75) = 1.925 with it against 0.15 + 0.4 + 0.525 = 1.075.
    const v = view({tiles: [['33', CITY, 'orange']]});
    const ranked = place.scoreSpaces(v, ['55', '50'], 'city', {gensLeft: 4, ownGreeneries: 1});
    expect(ranked.map((e) => [e.id, e.score])).toEqual([['50', 4.7], ['55', 0]]);
    expect(byId(ranked, '55').parts[0]!.what).toMatch(/adds nothing/);
  });

  it('greenery next to our own city beats greenery next to a rival city', () => {
    // 41 touches our city 33: +8. Three of its empty neighbours (40, 48, 49) could take a rival city, each with
    // chance 0.25 * 3/6 * 1.5 = 0.1875, at 3 M€ a conceded VP: -1.7.
    // 50 touches blue's city 57: -3. Two exposed neighbours (43, 49): -1.1.
    const v = view({tiles: [['33', CITY, 'orange'], ['57', CITY, 'blue']]}, [{color: 'orange'}, {color: 'blue'}]);
    const ranked = place.scoreSpaces(v, ['50', '41'], 'greenery', {gensLeft: 3, ownGreeneries: 1});
    expect(ranked.map((e) => [e.id, e.score])).toEqual([['41', 6.3], ['50', -4.1]]);
    expect(byId(ranked, '41').parts).toEqual([
      {what: 'next to 1 city of ours', value: 8},
      {what: '3 empty beside it open to a rival city', value: -1.7},
    ]);
    expect(byId(ranked, '50').parts).toEqual([
      {what: 'feeds blue (1 city)', value: -3},
      {what: 'leaves 6 open beside our cities', value: 0},
      {what: '2 empty beside it open to a rival city', value: -1.1},
    ]);
  });

  it('discounts a space beside our city that our later greeneries would fill anyway', () => {
    // Our city 33 has two open neighbours left (41, 42) and four more greeneries are expected after this one
    // (spread over 2, 4 and 7, each enough for both). Both spaces get filled either way, so taking 41 now only moves
    // one VP from expected (5.5) to banked (8). With none expected after this one the space is worth the full 8.
    const CAPITAL = 3;
    const v = view({tiles: [['33', CAPITAL, 'orange'], ['32', 6, 'orange'], ['34', 6, 'orange'], ['24', 6, 'orange'], ['25', 6, 'orange']]});
    const [early] = place.scoreSpaces(v, ['41'], 'greenery', {gensLeft: 4, ownGreeneries: 5});
    expect(early!.parts).toEqual([
      {what: 'next to 1 city of ours', value: 8},
      {what: 'room we would fill later anyway (~4 more greeneries)', value: -5.5},
    ]);
    expect(early!.score).toBe(2.5);
    expect(place.scoreSpaces(v, ['41'], 'greenery', {gensLeft: 1, ownGreeneries: 1})[0]!.score).toBe(8);
  });

  it('still ranks a legal list in which every space is bad', () => {
    // Blue's city 57 and yellow's city 49. 51 feeds one city (-3) with three exposed neighbours (-1.7); 50 and 56
    // each feed both (-6) with one exposed neighbour (-0.6). Ties keep the order the server gave.
    const v = view({tiles: [['57', CITY, 'blue'], ['49', CITY, 'yellow']]}, [{color: 'orange'}, {color: 'blue'}, {color: 'yellow'}]);
    const opts = {gensLeft: 3, ownGreeneries: 1};
    const ranked = place.scoreSpaces(v, ['50', '56', '51'], 'greenery', opts);
    expect(ranked.map((e) => [e.id, e.score])).toEqual([['51', -4.7], ['50', -6.6], ['56', -6.6]]);
    const lines = place.placeText(v, ['50', '56', '51'], 'greenery', opts).split('\n');
    expect(lines).toHaveLength(4);
    expect(lines[0]).toMatch(/^1\. 51 -4\.7: feeds blue \(1 city\) -3; /);
    expect(lines[3]).toBe('worst: 56 -6.6 (1.9 below the best): feeds blue and yellow (2 cities) -6; 1 empty beside it open to a rival city -0.6');
  });

  it('adds the printed bonus and 2 M€ for each ocean tile beside the space', () => {
    const v = view({bonus: {'33': [2, 2]}, tiles: [['24', OCEAN], ['32', OCEAN]]});
    const [entry] = place.scoreSpaces(v, ['33'], 'greenery', {gensLeft: 3, ownGreeneries: 1});
    expect(entry!.parts).toEqual([{what: 'bonus 2 plant', value: 4.4}, {what: '2 oceans adjacent', value: 4}]);
    expect(entry!.score).toBe(8.4);
  });

  for (const run of [
    // A TR step is 8 + 1 M€ for each of the two generations after this one. Hellas: + 2 for the ocean's own
    // placement, less the 6 M€ the space charges.
    {name: 'Hellas south pole', bonus: [5], game: {}, expected: {what: 'pay 6 M€ for an ocean (+1 TR)', value: 6}},
    {name: 'Hellas south pole, oceans full', bonus: [5], game: {oceans: 9}, expected: {what: 'ocean bonus spent (no oceans left)', value: 0}},
    {name: 'Vastitas north pole', bonus: [18], game: {}, expected: {what: 'pay 4 M€ for a temperature step (+1 TR)', value: 6}},
    {name: 'Vastitas north pole, temperature full', bonus: [18], game: {temperature: 8}, expected: {what: 'temperature bonus spent (track is full)', value: 0}},
    // A colony is worth min(12, 3 per generation left) less the 5 M€ the space charges.
    {name: 'Terra Cimmeria colony space', bonus: [17], game: {}, expected: {what: 'pay 5 M€ to build a colony', value: 4}},
  ] as const) {
    it(`prices the space that charges for its bonus: ${run.name}`, () => {
      const v = view({bonus: {'61': [...run.bonus]}}, [{color: 'orange'}], run.game);
      const [entry] = place.scoreSpaces(v, ['61'], 'other', {gensLeft: 3, ownGreeneries: 0});
      expect(entry!.parts).toEqual([run.expected]);
    });
  }

  it('adds value for a tile that moves us toward an open milestone, and none for a claimed one', () => {
    const scores = (score: number) => [{color: 'orange', score, claimable: false}, {color: 'blue', score: 0, claimable: false}];
    const milestones = [
      {name: 'Mayor', scores: scores(2)},
      {name: 'Polar Explorer', scores: scores(1)},
      {name: 'Tropicalist', color: 'blue', playerName: 'B', scores: scores(2)},
    ];
    const v = view({}, [{color: 'orange'}, {color: 'blue'}], {milestones});
    const ranked = place.scoreSpaces(v, ['33', '61', '55', '50'], 'city', {gensLeft: 3, ownGreeneries: 0});
    // Claiming is worth 5 VP at 8 less the 8 M€ fee, 0.85 of the time; one tile short of it, 0.4 of that value.
    expect(part(byId(ranked, '33'), /Mayor/)).toEqual({what: 'reaches Mayor', value: 27.2});
    expect(part(byId(ranked, '61'), /Polar/)).toEqual({what: 'Polar Explorer 2/3', value: 12.8});
    // The two bottom rows are 53-58 and 59-63; 50 is in the row above them. 33 is in the tropics, but blue has that one.
    expect(part(byId(ranked, '55'), /Polar/)).toEqual({what: 'Polar Explorer 2/3', value: 12.8});
    expect(part(byId(ranked, '50'), /Polar/)).toBeUndefined();
    expect(part(byId(ranked, '33'), /Polar|Tropicalist/)).toBeUndefined();
    expect(ranked[0]!.id).toBe('61');
  });

  it('adds value for a tile that moves us up a tile-counting award', () => {
    // Tied 2-2 on tiles next to oceans with two generations left: a tie is half of first place (2.5 VP), one ahead
    // is all of it (5 VP); the 2.5 VP gained count as expected VP at 5.5. An unfunded award counts 0.3 of that.
    const tiles: Array<Tile> = [['32', OCEAN]];
    const scores = [{color: 'orange', score: 2}, {color: 'blue', score: 2}];
    const funded = view({tiles}, [{color: 'orange'}, {color: 'blue'}], {awards: [{name: 'Estate Dealer', color: 'blue', playerName: 'B', scores}]});
    const unfunded = view({tiles}, [{color: 'orange'}, {color: 'blue'}], {awards: [{name: 'Estate Dealer', scores}]});
    const opts = {gensLeft: 2, ownGreeneries: 1};
    expect(part(byId(place.scoreSpaces(funded, ['33', '44'], 'greenery', opts), '33'), /Estate/)).toEqual({what: 'Estate Dealer award +1', value: 13.8});
    expect(part(byId(place.scoreSpaces(funded, ['33', '44'], 'greenery', opts), '44'), /Estate/)).toBeUndefined();
    expect(part(byId(place.scoreSpaces(unfunded, ['33'], 'greenery', opts), '33'), /Estate/)).toEqual({what: 'Estate Dealer award +1 (unfunded)', value: 4.1});
    // With six generations left a one-tile lead is worth less: standings count over a width of 4, so 0.5 -> 0.75.
    expect(part(byId(place.scoreSpaces(funded, ['33'], 'greenery', {gensLeft: 6, ownGreeneries: 1}), '33'), /Estate/)).toEqual({what: 'Estate Dealer award +1', value: 6.9});
  });

  it('counts the edge of the map for Suburbian: the top and bottom rows and both ends of every row', () => {
    const awards = [{name: 'Suburbian', color: 'blue', playerName: 'B', scores: [{color: 'orange', score: 0}, {color: 'blue', score: 0}]}];
    const v = view({}, [{color: 'orange'}, {color: 'blue'}], {awards});
    const ranked = place.scoreSpaces(v, ['29', '05', '37', '33', '30'], 'greenery', {gensLeft: 2, ownGreeneries: 1});
    // 0-0 with two generations left: one tile ahead turns half of first place into all of it, 2.5 VP at 5.5.
    expect(Object.fromEntries(ranked.map((e) => [e.id, part(e, /Suburbian/)?.value]))).toEqual({'29': 13.8, '05': 13.8, '37': 13.8, '33': undefined, '30': undefined});
  });

  it('scores an ocean by its bonus, the oceans beside it, who builds beside it later, and the tiles it makes coastal', () => {
    // 32 touches the ocean tile 24 (+2) and four empty land spaces. Two of those (33, 40) touch our greenery 41, so
    // we are the likelier builder there: 0.6 * 2 * (3 - 1 * 3/8) / 4 = 0.7875 each. The other two (23, 31) are
    // anyone's: 0.6 * 2 * (1 - 3/8) / 2 = 0.375 each. Our greenery 41 had no ocean beside it and now does, which
    // breaks the 0-0 tie for Estate Dealer two generations from the end: 2.5 VP at 5.5.
    const awards = [{name: 'Estate Dealer', color: 'blue', playerName: 'B', scores: [{color: 'orange', score: 0}, {color: 'blue', score: 0}]}];
    const v = view({ocean: ['12', '24', '32'], tiles: [['24', OCEAN], ['41', GREENERY, 'orange']]}, [{color: 'orange'}, {color: 'blue'}], {awards});
    const ranked = place.scoreSpaces(v, ['12', '32'], 'ocean', {gensLeft: 2});
    expect(ranked[0]).toEqual({id: '32', score: 18.1, note: 'our greenery 1, ocean 1, open land 4', parts: [
      {what: 'later rebates beside it, net of the rivals\' share', value: 2.3},
      {what: '1 ocean adjacent', value: 2},
      {what: 'Estate Dealer award +1', value: 13.8},
    ]});
  });

  it('charges a special tile for the greenery room it takes beside our city, and credits it beside a rival city', () => {
    // As above: 41 is one of two spaces left beside our city 33 and our greeneries would have filled both.
    const tiles: Array<Tile> = [['33', CITY, 'orange'], ['32', 6, 'orange'], ['34', 6, 'orange'], ['24', 6, 'orange'], ['25', 6, 'orange'], ['57', CITY, 'blue']];
    const v = view({tiles}, [{color: 'orange'}, {color: 'blue'}]);
    const ranked = place.scoreSpaces(v, ['41', '50', '60'], 'other', {gensLeft: 4, ownGreeneries: 5});
    expect(ranked.map((e) => [e.id, e.parts])).toEqual([
      ['50', [{what: 'takes greenery room from 1 rival city', value: 1.5}]],
      ['60', []],
      ['41', [{what: 'takes greenery room beside our city', value: -5.5}]],
    ]);
  });

  it('takes its megacredit values from opts.weights', () => {
    const opts = {gensLeft: 1, ownGreeneries: 0};
    const [entry] = place.scoreSpaces(twoGreeneries, ['33'], 'city', {...opts, weights: {vpNow: 10}});
    expect(entry!.score).toBe(20);
    const [bonus] = place.scoreSpaces(twoGreeneries, ['55'], 'city', {...opts, weights: {bonus: {card: 5}}});
    expect(bonus!.score).toBe(4);
    expect(place.WEIGHTS).toMatchObject({vpNow: 8, vpLater: 5.5, deny: 3, oceanRebate: 2});
  });

  it('writes at most six lines, best first, and ends on the worst legal space', () => {
    // Three greeneries to come, spread over 1.5, 3 and 5.25: the four open spaces beside 33 hold 0.45 + 1.2 + 1.2 =
    // 2.85 of them; the three beside a corner hold 0.45 + 1.2 + 0.9 = 2.55. Ties keep the order given, so 63 is last.
    const ids = ['33', '55', '44', '21', '29', '59', '03', '63'];
    const lines = place.placeText(twoGreeneries, ids, 'city', {gensLeft: 6, ownGreeneries: 3}).split('\n');
    expect(lines).toHaveLength(6);
    expect(lines[0]).toBe('1. 33 +31.7: 2 greeneries adjacent now +16; 4 open land beside it for ~3 more of our greeneries +15.7 [our greenery 2, open land 4]');
    expect(lines[5]).toBe('worst: 63 +14 (17.7 below the best): 3 open land beside it for ~3 more of our greeneries +14 [open land 3, off the board 3]');
    expect(place.placeText(twoGreeneries, ['33'], 'city').split('\n')[1]).toBe('only legal space');
    expect(place.placeText(twoGreeneries, [], 'city')).toBe('no legal spaces');
  });

  it('scores off-Mars and unknown spaces without failing', () => {
    const ranked = place.scoreSpaces(twoGreeneries, ['c01', 'zz', '33'], 'city', {gensLeft: 1, ownGreeneries: 0});
    expect(ranked.map((e) => [e.id, e.score, e.note])).toEqual([
      ['33', 16, 'our greenery 2, open land 4'], ['c01', 0, 'off-Mars space'], ['zz', 0, 'unknown space']]);
  });

  it('prices a cathedral by whose city it is, never by bonuses or oceans (Residual Optics Current)', () => {
    // StJosephOfCupertinoMission.ts: 1 VP wherever it goes; the city's owner may pay 2 M€ to draw a card. A city
    // on a steel bonus beside two oceans earns the cathedral nothing.
    const v = view({ocean: ['03', '04'], bonus: {'09': [1, 1]}, tiles: [['03', OCEAN], ['04', OCEAN], ['09', CITY, 'orange'], ['20', CITY, 'red']]},
      [{color: 'orange'}, {color: 'red'}]);
    const r = place.scoreSpaces(v, ['20', '09'], 'cathedral');
    expect(r.map((e) => [e.id, e.score])).toEqual([['09', 1.5], ['20', -1.5]]);
    expect(r[0]!.parts).toEqual([{what: 'our city: we may buy a card for 2 M€', value: 1.5}]);
  });

  it('keeps pricing a funded award while a tile can still change who wins it (Tourist)', () => {
    // Tourist funded, us 3 against red 3: a greenery at 33 beside our city at 32 opens empties for us.
    const tourist = {name: 'Tourist', color: 'orange', playerName: 'Claude', scores: [{color: 'orange', score: 3}, {color: 'red', score: 3}]};
    const v = view({tiles: [['32', CITY, 'orange'], ['60', CITY, 'red']]}, [{color: 'orange'}, {color: 'red'}], {awards: [tourist]});
    const e = byId(place.scoreSpaces(v, ['33'], 'greenery', {gensLeft: 0}), '33');
    expect(part(e, /^Tourist award \+\d/)).toBeDefined();
  });

  for (const run of [
    {title: 'Select space for greenery tile', expected: 'greenery'},
    {title: 'Select space reserved for ocean to place greenery tile', expected: 'greenery'},
    {title: 'Select space for first ocean', expected: 'ocean'},
    {title: 'Select a land space to place an ocean tile', expected: 'ocean'},
    {title: 'Select space for city tile', expected: 'city'},
    {title: 'Select place next to no other tile for city', expected: 'city'},
    {title: 'Select space for Mining Area tile', expected: 'other'},
    {title: 'Select new space for St. Joseph of Cupertino Mission', expected: 'cathedral'},
  ] as const) {
    it(`reads the tile kind from the prompt title: ${run.title}`, () => {
      expect(place.kindFromTitle(run.title)).toBe(run.expected);
    });
  }

  // Recorded game "Erratic Vacuum Charge" (Elysium, five players, Claude is orange). Tiles are the final board less
  // every placement logged later; player numbers are from the driver's `brief` in the transcript at that moment.
  it('recorded: the generation 3 city Claude put next to nothing ranks below the spaces beside a greenery', () => {
    const tiles: Array<Tile> = [['05', OCEAN], ['24', OCEAN], ['32', OCEAN], ['20', GREENERY, 'green'], ['25', 6, 'yellow'],
      ['31', 13, 'yellow'], ['33', CITY, 'yellow'], ['34', GREENERY, 'yellow']];
    const seats = [{color: 'orange', plants: 4, plantProduction: 4, megacredits: 32}, {color: 'yellow', plants: 4, plantProduction: 1, megacredits: 28},
      {color: 'black', megacredits: 23}, {color: 'green', plants: 3, megacredits: 38}, {color: 'blue', plants: 2, plantProduction: 1, megacredits: 36}];
    const v = view({...ELYSIUM, tiles}, seats, {generation: 3, temperature: -28, oxygenLevel: 2, oceans: 3});
    // Every empty land space with no city beside it.
    const legal = ['07', '08', '09', '10', '13', '14', '15', '16', '17', '21', '22', '23', '28', '29', '30', '35', '36', '37', '38', '39', '40',
      '43', '44', '45', '46', '47', '48', '49', '50', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63'];
    const ranked = place.scoreSpaces(v, legal, 'city');
    // 36 of 42 steps left at 6 a generation (1.2 per player): 6 generations. 0.8 * (4 + 4*6) / 8 + 0.3 * 5 = 4.3
    // greeneries to come, spread over 2.15, 4.3 and 7.5: six open spaces hold 0.645 + 1.72 + 1.8 = 4.165 at 5.5.
    expect(byId(ranked, '44')).toEqual({id: '44', score: 25.1, note: 'open land 6', parts: [
      {what: '6 open land beside it for ~4.3 more of our greeneries', value: 22.9}, {what: 'bonus plant', value: 2.2}]});
    expect(ranked.findIndex((e) => e.id === '44')).toBe(7);
    // 43 has five of those spaces (0.645 + 1.72 + 1.5 = 3.865) and yellow's greenery 34 already beside it.
    expect(ranked[0]).toMatchObject({id: '43', score: 31.9});
    expect(ranked[0]!.parts.slice(0, 2)).toEqual([
      {what: '1 greenery adjacent now (1 rival)', value: 8}, {what: '5 open land beside it for ~4.3 more of our greeneries', value: 21.3}]);
    expect(ranked[ranked.length - 1]!.id).toBe('07');
  });

  it('recorded: the last-generation greenery beside our city also feeds a rival city, and still ranks first', () => {
    const tiles: Array<Tile> = [['04', OCEAN], ['05', OCEAN], ['08', 7, 'green'], ['12', OCEAN], ['13', GREENERY, 'green'], ['18', OCEAN], ['19', OCEAN],
      ['20', GREENERY, 'green'], ['21', GREENERY, 'blue'], ['22', GREENERY, 'blue'], ['24', OCEAN], ['25', 6, 'yellow'], ['26', OCEAN], ['27', OCEAN],
      ['28', GREENERY, 'orange'], ['29', GREENERY, 'blue'], ['30', CITY, 'blue'], ['31', 13, 'yellow'], ['32', OCEAN], ['33', CITY, 'yellow'],
      ['34', GREENERY, 'yellow'], ['35', GREENERY, 'orange'], ['36', GREENERY, 'orange'], ['37', CITY, 'orange'], ['38', GREENERY, 'blue'],
      ['41', GREENERY, 'yellow'], ['42', GREENERY, 'yellow'], ['43', GREENERY, 'orange'], ['44', CITY, 'orange'], ['45', GREENERY, 'orange'],
      ['50', CITY, 'yellow'], ['52', GREENERY, 'orange'], ['57', GREENERY, 'yellow']];
    const seats = [{color: 'orange', plants: 2, plantProduction: 7, megacredits: 19}, {color: 'yellow', plants: 8, plantProduction: 6, megacredits: 37},
      {color: 'black', plants: 4, megacredits: 46}, {color: 'green', plants: 4, plantProduction: 1, megacredits: 67}, {color: 'blue', plants: 1, plantProduction: 1, megacredits: 43}];
    const v = view({...ELYSIUM, tiles}, seats, {generation: 8, temperature: -4, oxygenLevel: 14, oceans: 9});
    const ranked = place.scoreSpaces(v, ['58', '51'], 'greenery');
    // Six temperature steps left at the table's pace of 7.2: the last generation. 0.8 * (2 + 7) / 8 + 19/23 = 1.73
    // greeneries, 0.73 after this one; 51 is the only space left beside our cities, and 0.3*0.36 + 0.4*0.73 + 0.3 = 0.70
    // of a later greenery would have landed there.
    expect(ranked.map((e) => [e.id, e.score])).toEqual([['51', 0.9], ['58', -0.2]]);
    expect(byId(ranked, '51').parts).toEqual([
      {what: 'next to 1 city of ours', value: 8},
      {what: 'feeds yellow (1 city)', value: -3},
      {what: 'room we would fill later anyway (~0.7 more greeneries)', value: -3.8},
      {what: '1 empty beside it open to a rival city', value: -0.3},
    ]);
  });
});
