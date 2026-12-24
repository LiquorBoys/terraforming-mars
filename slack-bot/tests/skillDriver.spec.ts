import {createRequire} from 'node:module';
import {describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the module the way the driver does.
const D = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/driver.js') as {
  layout: (notices: Array<string>, pointers: Array<string>, result: string) => string;
  recordPurchase: (rec: DraftRecord | undefined, generation: number, offered: Array<string>, bought: Array<string>, netOf?: (name: string) => number | undefined,
    word?: string) => {rec: DraftRecord; unbought: Array<string>; line: string | undefined};
  draftTotals: (rec: DraftRecord | undefined) => {picks: number; unbought: number};
  draftLine: (rec: DraftRecord | undefined, word?: string) => string | undefined;
};
type DraftRecord = {gens: Record<string, {picks: number; unbought: Array<string>}>};
type Card = {tags?: Array<string>; type?: string; requirements?: Array<unknown>};
type Group = {names: Array<string>; max?: number};
type Supply = Array<{name: string; n: number}>;
type MilestoneRow = {name: string; label: string; threshold: number; total: number; projects: Supply; preludes: Supply; corporations: Supply};
type Defs = Record<string, {description: string; threshold: number | null; tags: Array<string> | null}>;
const R = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/report.js') as {
  openingMilestones: (view: {game: {milestones: Array<{name: string; color?: string}>}}, offer: {corporations?: Group; preludes?: Group; projects?: Group},
    cardOf: (name: string) => Card | undefined, defs: Defs) => Array<MilestoneRow>;
  openingMilestoneLines: (rows: Array<MilestoneRow>) => Array<string>;
};
const MA = createRequire(import.meta.url)('../claude-skill/terraforming-mars/references/ma-effects.json') as {milestones: Defs};

describe('where the driver puts its notices (skill script driver.js)', () => {
  const NOTICE = ['=== GENERATION 7 has started: the gen-start routine is due (notice 1 of 3) ===', '  1. races and clock.'];
  const POINTER = ['generation 7 routine due: races, clock, schedule'];
  const last = (text: string, n: number) => text.split('\n').slice(-n);

  it('prints a result with no notice unchanged', () => {
    expect(D.layout([], [], 'OK\nroot <or> "Take your next action"')).toBe('OK\nroot <or> "Take your next action"');
  });

  it('ends an ordinary result with one pointer line, the notice block still first', () => {
    const text = D.layout(NOTICE, POINTER, 'OK\n(no input pending - waiting for others; use `wait`)');
    expect(text.split('\n')).toEqual([...NOTICE, '', 'OK', '(no input pending - waiting for others; use `wait`)',
      '[notice above: generation 7 routine due: races, clock, schedule]']);
  });

  it('names every notice in the one line', () => {
    const text = D.layout(['a', 'b'], ['generation 9 routine due: races, clock, schedule, endgame', '2 STOCK ALERTS: act on them first',
      'LAST GENERATION by table history: run endgame'], 'GO');
    expect(last(text, 2)).toEqual(['GO',
      '[notice above: generation 9 routine due: races, clock, schedule, endgame; 2 STOCK ALERTS: act on them first; LAST GENERATION by table history: run endgame]']);
  });

  it.each([
    'NOT PASSED: still on offer this generation: card actions: Ants. Do each one that is worth it, then pass',
    'NOT FUNDED: you do not lead Banker',
    'NOT SOLD: Research Colony can be played now for 2 VP',
    'ERROR: Not a valid OrOptionsResponse',
  ])('keeps a refusal as the last line, the pointer on the line before it: %s', (refusal) => {
    const text = D.layout(NOTICE, POINTER, refusal);
    expect(last(text, 2)).toEqual(['[notice above: generation 7 routine due: races, clock, schedule]', refusal]);
    expect(text.split('\n')).toHaveLength(NOTICE.length + 3);
  });

  it('keeps both lines of a server rejection together at the end', () => {
    const text = D.layout(NOTICE, POINTER, 'ERROR: Card not found (#x)\nsent: {"type":"card"}');
    expect(last(text, 3)).toEqual(['[notice above: generation 7 routine due: races, clock, schedule]', 'ERROR: Card not found (#x)', 'sent: {"type":"card"}']);
  });

  it('puts the pointer above the step that stopped a batch, after the steps that ran', () => {
    const text = D.layout(NOTICE, POINTER, 'play Mine: OK\nERROR at pass: ERROR: NOT PASSED: still on offer this generation: a trade\nBATCH STOPPED');
    expect(last(text, 4)).toEqual(['play Mine: OK', '[notice above: generation 7 routine due: races, clock, schedule]',
      'ERROR at pass: ERROR: NOT PASSED: still on offer this generation: a trade', 'BATCH STOPPED']);
    const guard = D.layout(NOTICE, POINTER, 'GUARD FAILED: mc >= 14\nBATCH STOPPED');
    expect(last(guard, 3)).toEqual(['[notice above: generation 7 routine due: races, clock, schedule]', 'GUARD FAILED: mc >= 14', 'BATCH STOPPED']);
  });

  it('does not take a card line that mentions an error for a refusal', () => {
    const text = D.layout(NOTICE, POINTER, 'OK\n  - Trial and ERROR $3\nNOT A REFUSAL');
    expect(last(text, 1)).toEqual(['[notice above: generation 7 routine due: races, clock, schedule]']);
  });
});

describe('the opening offer against the milestones (skill script report.js)', () => {
  // Tags and types as the recorded prompt printed them (rarefied-neutron-signal, 2026-12-06); Thorgate, Power
  // Generation and Research Coordination from the card sources.
  const CARDS: Record<string, Card> = {
    'PolderTECH Dutch': {type: 'corporation', tags: ['earth']}, 'Recyclon': {type: 'corporation', tags: ['microbe', 'building']},
    'Morning Star Inc.': {type: 'corporation', tags: ['venus']}, 'Thorgate': {type: 'corporation', tags: ['power']},
    'Biosphere Support': {type: 'prelude', tags: ['plant']}, 'Head Start': {type: 'prelude', tags: []},
    'Suitable Infrastructure': {type: 'prelude', tags: ['building']}, 'Colony Trade Hub': {type: 'prelude', tags: ['space']},
    'Power Generation': {type: 'prelude', tags: ['power']},
    'Sulphur Exports': {type: 'automated', tags: ['venus', 'space']}, 'Gyropolis': {type: 'automated', tags: ['city', 'building']},
    'Trans-Neptune Probe': {type: 'automated', tags: ['science', 'space']}, 'Gene Repair': {type: 'automated', tags: ['science'], requirements: [{tag: 'science', count: 3}]},
    'Ants': {type: 'active', tags: ['microbe'], requirements: [{oxygen: 4}]}, 'Giant Space Mirror': {type: 'automated', tags: ['power', 'space']},
    'Aqueduct Systems': {type: 'automated', tags: ['building'], requirements: [{cities: 1}, {oceans: 1}]}, 'Law Suit': {type: 'event', tags: ['earth']},
    'Power Supply Consortium': {type: 'automated', tags: ['power'], requirements: [{tag: 'power', count: 2}]},
    'Orbital Cleanup': {type: 'active', tags: ['earth', 'space']}, 'Research Coordination': {type: 'automated', tags: ['wild']},
  };
  const cardOf = (name: string) => CARDS[name];
  const game = (...names: Array<string>) => ({game: {milestones: names.map((name) => ({name}))}});
  const PROJECTS = ['Sulphur Exports', 'Gyropolis', 'Trans-Neptune Probe', 'Gene Repair', 'Ants', 'Giant Space Mirror', 'Aqueduct Systems', 'Law Suit',
    'Power Supply Consortium', 'Orbital Cleanup'];
  const RECORDED = {corporations: {names: ['PolderTECH Dutch', 'Recyclon', 'Morning Star Inc.'], max: 1},
    preludes: {names: ['Biosphere Support', 'Head Start', 'Suitable Infrastructure', 'Colony Trade Hub'], max: 2}, projects: {names: PROJECTS}};
  const lines = (view: ReturnType<typeof game>, offer: Parameters<typeof R.openingMilestones>[1]) => R.openingMilestoneLines(R.openingMilestones(view, offer, cardOf, MA.milestones));

  it('names the two power cards that were discarded 29 seconds into the recorded game', () => {
    // That game's six milestones. Agronomist has 1 of 4 on offer (Biosphere Support) and Terran 2 of 5 (Orbital
    // Cleanup and the corporation; Law Suit is an event, whose tags do not count): both under half, both left out.
    expect(lines(game('V. Electrician', 'Tropicalist', 'Generalist', 'T. Spacefarer', 'Agronomist', 'Terran'), RECORDED)).toEqual([
      'V. Electrician (4 power tags): Giant Space Mirror 1, Power Supply Consortium 1 -> 2 of 4 on offer',
      'T. Spacefarer (6 space tags): Sulphur Exports 1, Trans-Neptune Probe 1, Giant Space Mirror 1, Orbital Cleanup 1; prelude Colony Trade Hub 1 -> 5 of 6 on offer',
    ]);
  });

  it('counts one corporation and as many preludes as may be kept', () => {
    const offer = {corporations: {names: ['Thorgate', 'Recyclon'], max: 1}, preludes: {names: ['Power Generation', 'Head Start'], max: 2},
      projects: {names: ['Giant Space Mirror', 'Power Supply Consortium']}};
    expect(lines(game('V. Electrician'), offer)).toEqual([
      'V. Electrician (4 power tags): Giant Space Mirror 1, Power Supply Consortium 1; prelude Power Generation 1; corporation Thorgate 1 -> 4 of 4 on offer']);
    // Two corporations with the tag are one tag: only one of them is kept.
    const two = R.openingMilestones(game('Builder'), {corporations: {names: ['Recyclon', 'Recyclon'], max: 1}, projects: {names: ['Gyropolis', 'Aqueduct Systems', 'Gyropolis']}}, cardOf, MA.milestones);
    expect(two[0].total).toBe(4);
    expect(R.openingMilestoneLines(two)[0]).toMatch(/corporation Recyclon 1 or Recyclon 1 -> 4 of 8 on offer$/);
  });

  it('counts a wild tag toward any tag milestone and an event tag toward none', () => {
    expect(lines(game('Terran'), {projects: {names: ['Law Suit', 'Orbital Cleanup', 'Research Coordination']}, corporations: {names: ['PolderTECH Dutch'], max: 1}})).toEqual([
      'Terran (5 earth tags): Orbital Cleanup 1, Research Coordination 1; corporation PolderTECH Dutch 1 -> 3 of 5 on offer']);
  });

  it('leaves out a milestone the offer carries less than half way, one already claimed, and one that counts neither tags nor card types', () => {
    const three = {projects: {names: ['Giant Space Mirror']}};
    expect(lines(game('V. Electrician'), three)).toEqual([]); // 1 of 4
    expect(lines({game: {milestones: [{name: 'V. Electrician', color: 'red'}]}}, RECORDED)).toEqual([]);
    // T. Collector counts sets of green, blue and red cards, and Planetologist the fewest of three tags: neither is a sum.
    expect(lines(game('Mayor', 'Gardener', 'Hoverlord', 'Planetologist', 'Diversifier', 'T. Collector'), RECORDED)).toEqual([]);
  });

  it('counts card types where the rule does: events, cards with requirements, blue and green cards', () => {
    expect(lines(game('Legend'), {projects: {names: ['Law Suit', 'Law Suit', 'Law Suit']}})).toEqual(['Legend (5 events): Law Suit 1, Law Suit 1, Law Suit 1 -> 3 of 5 on offer']);
    expect(lines(game('Tactician'), RECORDED)).toEqual(['Tactician (5 cards with requirements): Gene Repair 1, Ants 1, Aqueduct Systems 1, Power Supply Consortium 1 -> 4 of 5 on offer']);
    // Nine of the ten are blue or green (Law Suit is an event); six are named and the rest counted.
    expect(lines(game('Tycoon'), RECORDED)).toEqual([
      'Tycoon (15 blue or green cards): Sulphur Exports 1, Gyropolis 1, Trans-Neptune Probe 1, Gene Repair 1, Ants 1, Giant Space Mirror 1 and 3 more -> 9 of 15 on offer']);
  });
});

describe('picks that were drafted and not bought (skill script driver.js)', () => {
  const NETS: Record<string, number> = {'Ants': 6.4, 'Asteroid Mining': -3.6, 'Birds': 11, 'Soletta': 0.2};
  const netOf = (name: string) => NETS[name];
  const PACK = ['Ants', 'Asteroid Mining', 'Birds', 'Soletta'];

  it('names each pick left out of the purchase with its model net, and counts them against the picks made', () => {
    const r = D.recordPurchase(undefined, 2, PACK, ['Birds'], netOf);
    expect(r.unbought).toEqual(['Ants', 'Asteroid Mining', 'Soletta']);
    expect(r.line).toBe('DRAFTED AND NOT BOUGHT this generation: Ants (model net +6), Asteroid Mining (-4), Soletta (+0) | so far 3 of 4 picks');
    expect(r.rec).toEqual({gens: {2: {picks: 4, unbought: ['Ants', 'Asteroid Mining', 'Soletta']}}});
  });

  it('keeps a running count over the generations', () => {
    let rec = D.recordPurchase(undefined, 2, PACK, ['Birds'], netOf).rec; // 3 of 4
    rec = D.recordPurchase(rec, 3, PACK, PACK, netOf).rec; // 0 of 4
    const r = D.recordPurchase(rec, 4, PACK, ['Ants', 'Soletta', 'Birds'], netOf); // 1 of 4
    expect(r.line).toBe('DRAFTED AND NOT BOUGHT this generation: Asteroid Mining (model net -4) | so far 4 of 12 picks');
    expect(D.draftTotals(r.rec)).toEqual({picks: 12, unbought: 4});
    expect(D.draftLine(r.rec)).toBe('drafted and not bought so far: 4 of 12 picks');
  });

  it('prints nothing when every pick was bought, and still counts the picks', () => {
    const r = D.recordPurchase(undefined, 2, PACK, ['ants', 'Asteroid Mining', 'Birds', 'Soletta'], netOf); // names match whatever their case
    expect(r.line).toBeUndefined();
    expect(D.draftLine(r.rec)).toBe('drafted and not bought so far: 0 of 4 picks');
  });

  it('counts a generation once when its purchase is recorded again', () => {
    const once = D.recordPurchase(undefined, 2, PACK, [], netOf).rec; // 4 of 4
    expect(D.draftTotals(D.recordPurchase(once, 2, PACK, ['Birds'], netOf).rec)).toEqual({picks: 4, unbought: 3});
  });

  it('names a card the model does not know without a number, and says nothing before the first purchase', () => {
    expect(D.recordPurchase(undefined, 5, ['Ants', 'Homemade Card'], [], netOf, 'dealt').line)
      .toBe('DEALT AND NOT BOUGHT this generation: Ants (model net +6), Homemade Card | so far 2 of 2 picks');
    expect(D.draftLine(undefined)).toBeUndefined();
    expect(D.draftLine({gens: {}})).toBeUndefined();
  });
});
