import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
// @ts-expect-error plain ES module with no types
import * as P from '../claude-lab/priors/build-priors.mjs';
// @ts-expect-error plain ES module with no types
import {renderMarkdown} from '../claude-lab/priors/render.mjs';
// @ts-expect-error plain ES module with no types
import {depletionChart, tagsChart} from '../claude-lab/priors/charts.mjs';

// Expected values were worked out by hand from the raw record of "Active Carbon Cloud" (g11dbaf8204c4: 7 generations,
// 5 players; the fixture the ledger tests keep) by reading its log lines and end state, and from the engine's rules.
// None of them is the builder's own output read back. Aggregates over all games are not pinned: they are meant to
// move every time a game is recorded.
const fixtures = path.join(__dirname, '..', 'claude-lab', 'ledger', 'fixtures');
const rec = P.readRecord(path.join(fixtures, 'g11dbaf8204c4.json.gz'));
const EXPANSIONS = ['corpera', 'promo', 'venus', 'colonies', 'prelude', 'prelude2'];

describe('priors: statistics', () => {
  it('mean, sample sd and quartiles', () => {
    const d = P.dist([1, 2, 3, 4]);
    expect(d.n).toBe(4);
    expect(d.mean).toBe(2.5);
    expect(d.sd).toBeCloseTo(Math.sqrt(5 / 3), 10); // squared deviations 2.25 + 0.25 + 0.25 + 2.25 = 5, over n - 1
    expect(d.median).toBe(2.5);
    expect(d.q25).toBe(1.75);
    expect(P.dist([]).mean).toBe(null);
  });
  it('a mean with a t interval: 3 values use t = 4.30, not 1.96', () => {
    const p = P.meanParam([2, 4, 6], 'how', 'source');
    expect(p.value).toBe(4);
    expect(p.n).toBe(3);
    expect(p.small).toBe(true);
    // sd 2, se 2 / sqrt(3) = 1.1547, times 4.3 = 4.97
    expect(p.interval).toEqual([-0.97, 8.97]);
  });
  it('Wilson interval', () => {
    expect(P.wilson(5, 10)).toEqual([0.237, 0.763]);
    // No successes in 49: the upper end is z^2 / (n + z^2) = 3.8416 / 52.8416
    expect(P.wilson(0, 49)).toEqual([0, 0.073]);
    expect(P.wilson(0, 0)).toBe(null);
  });
  it('shrinks toward the prior with the weight of 10 observations', () => {
    expect(P.shrink(3, 25, 1.83)).toBeCloseTo((75 + 18.3) / 35, 10);
    expect(P.shrink(null, 0, 1.83)).toBe(1.83);
  });
  it('chance of at least one marked card in a draw without replacement', () => {
    expect(P.pAtLeastOne(4, 1, 2)).toBeCloseTo(0.5, 10); // 1 - C(3,2)/C(4,2) = 1 - 3/6
    let none = 1;
    for (let i = 0; i < 10; i++) none *= (372 - i) / (396 - i);
    expect(P.pAtLeastOne(396, 24, 10)).toBeCloseTo(1 - none, 10);
    expect(P.pAtLeastOne(10, 0, 4)).toBe(0);
  });
  it('compact JSON parses back to the same object', () => {
    const o = {a: {value: 1, n: 2, interval: [0, 2], spread: {sd: 1}}, b: [{x: 1}, {x: [1, 2]}], c: {d: {e: [{f: {g: 1}}]}}, s: 'q"uote'};
    expect(JSON.parse(P.stringifyCompact(o))).toEqual(o);
  });
});

describe('priors: the deck and the draft, from the rules', () => {
  const deck = P.deckFor(EXPANSIONS);
  const names = new Set(deck.map((c: {name: string}) => c.name));
  it('has the 396 project cards the recorded games account for', () => {
    // deck + discard + project cards in tableaus + hands at the end of this game: 141 + 144 + 111 + 0
    expect(rec.final.game.deckSize + rec.final.game.discardPileSize).toBe(285);
    expect(deck.length).toBe(396);
  });
  it('drops what promo replaces, what needs an expansion that is off, and the fork\'s extras', () => {
    expect(names.has('Deimos Down')).toBe(false);
    expect(names.has('Deimos Down:promo')).toBe(true);
    expect(names.has('Great Dam')).toBe(false);
    expect(names.has('Jovian Envoys')).toBe(false); // needs Turmoil
    expect(names.has('Floyd Continuum')).toBe(false); // module "extras", off
    expect(names.has('Saturn Systems')).toBe(false); // a corporation
  });
  it('counts 24 Jovian cards', () => {
    const jovian = deck.filter((c: {tags: Array<string>}) => c.tags.includes('jovian')).map((c: {name: string}) => c.name).sort();
    expect(jovian).toEqual(['Asteroid Mining', 'Asteroid Mining Consortium', 'Atmoscoop', 'Beam From A Thorium Asteroid', 'Callisto Penal Mines', 'Cloud Tourism',
      'Colonizer Training Camp', 'Ganymede Colony', 'Io Mining Industries', 'Io Sulphur Research', 'Jovian Embassy', 'Jovian Lanterns', 'Jupiter Floating Station',
      'Methane From Titan', 'Miranda Resort', 'Nitrogen from Titan', 'Red Spot Observatory', 'Saturn Surfing', 'Terraforming Ganymede', 'Titan Air-scrapping',
      'Titan Floating Launch-pad', 'Titan Shuttles', 'Vesta Shipyard', 'Water Import From Europa']);
    const s = P.supply(deck).jovian;
    expect(s.cards).toBe(24);
    expect(s.value).toBe(0.061); // 24 / 396
    expect(s.firstPackPerGeneration).toBe(0.24); // 4 x 24 / 396
    expect(s.shownPerGenerationIfUndepleted).toBe(0.61); // a seat sees 4 + 3 + 2 + 1 = 10 cards
    expect(s.dealtToTablePerGeneration).toEqual({4: 0.97, 5: 1.21}); // 16 and 20 cards dealt
  });
  it('an event carries the event tag and adds nothing else to a count', () => {
    expect(P.tagsAdded(P.DB['Giant Ice Asteroid'])).toEqual({event: 1}); // a space event
    expect(P.tagsAdded(P.DB['Terraforming Ganymede'])).toEqual({jovian: 1, space: 1});
    expect(P.carries(P.DB['Giant Ice Asteroid'], 'space')).toBe(true);
    expect(P.carries(P.DB['Giant Ice Asteroid'], 'event')).toBe(true);
    expect(P.supply(deck).event.cards).toBe(deck.filter((c: {type: string}) => c.type === 'event').length);
  });
  it('draft sizes as Draft.ts has them', () => {
    expect(P.DRAFT).toEqual({dealt: 4, packs: [4, 3, 2, 1], seenPerGeneration: 10, draftedPerGeneration: 4, initialDeal: 10});
  });
});

describe('priors: cards that pay per tag', () => {
  const payoff = P.payoffCards();
  it('Jovian: the owner\'s examples and their analogues, by kind', () => {
    expect(payoff.jovian).toEqual({
      'Ganymede Colony': 'scaling', 'Water Import From Europa': 'scaling', 'Io Mining Industries': 'scaling', 'Terraforming Ganymede': 'scaling',
      'Saturn Systems': 'trigger', 'Hydrogen to Venus': 'scaling', 'Galilean Waystation': 'scaling', 'Space Lanes': 'discount',
    });
  });
  it('a tag named as a target or a resource is not a payoff', () => {
    expect(payoff.jovian['Titan Shuttles']).toBeUndefined(); // "add 2 floaters to any Jovian card"
    expect(payoff.venus['Stratospheric Expedition']).toBeUndefined(); // "draw 2 Venus cards"
    expect(payoff.animal['Venusian Animals']).toBeUndefined(); // triggers on science, holds animals
    expect(payoff.science['Venusian Animals']).toBe('trigger');
    expect(payoff.plant['Recyclon']).toBeUndefined(); // triggers on building, raises plant production
    expect(payoff.building['Recyclon']).toBe('trigger');
  });
  it('opponents\' tags and a trigger that costs its owner are not payoffs', () => {
    expect(payoff.space['Toll Station']).toBeUndefined();
    expect(payoff.space['Satellites']).toBe('scaling');
    expect(payoff.microbe['Pharmacy Union']).toBeUndefined();
    expect(payoff.science['Pharmacy Union']).toBe('trigger');
  });
  it('reads the tags named right before the word tag', () => {
    expect(P.tagsNamedAsTags('Effect: When you play an animal, plant, or microbe tag, including this, add a microbe to this card').sort()).toEqual(['animal', 'microbe', 'plant']);
    expect(P.tagsNamedAsTags('When you play a science tag, including this, add 1 animal to this card')).toEqual(['science']);
    expect(P.tagsNamedAsTags('When you get a new type of tag in play [event cards do not count], increase your M€ production 1 step')).toEqual([]);
  });
});

describe('priors: one record read by hand', () => {
  const payoff = P.payoffCards();
  const plays = P.playsOf(rec);
  it('payment strings and play lines', () => {
    expect(P.parsePayment('-4:r:titanium: -19:r:mc:')).toEqual({titanium: 4, megacredits: 19});
    expect(P.parsePayment('0')).toEqual({});
    // Generation 2: "yellow played Giant Solar Shade [ -4 titanium -19 mc ]"
    expect(plays.find((p: {card: string}) => p.card === 'Giant Solar Shade')).toEqual({gen: 2, color: 'yellow', card: 'Giant Solar Shade', pay: {titanium: 4, megacredits: 19}});
    // A corporation has no payment in its line; a card played for nothing has "[ 0 ]".
    expect(plays.find((p: {card: string}) => p.card === 'Teractor')).toEqual({gen: 1, color: 'green', card: 'Teractor', pay: null});
    expect(plays.find((p: {card: string}) => p.card === 'Ishtar Expedition')).toEqual({gen: 7, color: 'green', card: 'Ishtar Expedition', pay: {}});
  });
  it('Jovian tags at the end, and who held a payoff', () => {
    const rows = P.playerRows([rec], payoff);
    const by = Object.fromEntries(rows.map((r: {color: string}) => [r.color, r]));
    // End state: blue 1, green 3, yellow 2, red 0, black 4.
    expect(rows.map((r: {color: string; tags: {jovian: number}}) => [r.color, r.tags.jovian])).toEqual([['blue', 1], ['green', 3], ['yellow', 2], ['red', 0], ['black', 4]]);
    expect(by.blue.holds.jovian).toBeUndefined();
    expect(by.red.holds.jovian).toBeUndefined();
    // green: the prelude Space Lanes (a discount) in generation 1, before any Jovian tag; all 3 came after.
    expect(by.green.holds.jovian).toEqual({cards: ['Space Lanes'], kinds: ['discount'], firstGen: 1, before: 0, after: 3});
    // yellow: Galilean Waystation (a space tag, no Jovian tag of its own) in generation 5, after Colonizer Training Camp
    // (generation 3) and Jovian Embassy (generation 4): nothing came after.
    expect(by.yellow.holds.jovian).toEqual({cards: ['Galilean Waystation'], kinds: ['scaling'], firstGen: 5, before: 2, after: 0});
    // black: the corporation Saturn Systems, whose own tag is the first of 4.
    expect(by.black.holds.jovian).toEqual({cards: ['Saturn Systems'], kinds: ['trigger'], firstGen: 1, before: 0, after: 4});
    // 20 cards in blue's tableau: a corporation, 3 preludes, 16 project cards of which 3 events (Small Asteroid, Deimos Down:promo, Imported Hydrogen).
    expect(by.blue.projectCards).toBe(16);
    expect(by.blue.events).toBe(3);
  });
  it('milestones and awards in the order and generation the log gives', () => {
    expect(P.claimsOf(rec)).toEqual([
      {kind: 'award', name: 'Thermalist', color: 'red', gen: 1, slot: 1},
      {kind: 'milestone', name: 'Terran', color: 'green', gen: 2, slot: 1},
      {kind: 'award', name: 'Naturalist', color: 'red', gen: 2, slot: 2},
      {kind: 'award', name: 'Cosmic Settler', color: 'red', gen: 2, slot: 3},
      {kind: 'milestone', name: 'Pioneer', color: 'black', gen: 3, slot: 2},
      {kind: 'milestone', name: 'Diversifier', color: 'blue', gen: 3, slot: 3},
    ]);
  });
  it('how each funded award came out for red, who funded all three', () => {
    const scores = (name: string) => rec.summary.awards.find((a: {name: string}) => a.name === name).scores;
    // Naturalist: blue 13, red 12, green 4, black 3, yellow 0.
    expect(P.awardOutcome(scores('Naturalist'), 'red')).toEqual({place: 2, tiedFirst: false, margin: 1, funderVp: 2, bestRivalVp: 5});
    // Thermalist: blue 35, black 32, red 29, green 19, yellow 0.
    expect(P.awardOutcome(scores('Thermalist'), 'red')).toEqual({place: 3, tiedFirst: false, margin: 3, funderVp: 0, bestRivalVp: 5});
    // Cosmic Settler: green 1, red 1, the rest 0: a tie for first pays both 5 and nobody 2.
    expect(P.awardOutcome(scores('Cosmic Settler'), 'red')).toEqual({place: 1, tiedFirst: true, margin: 0, funderVp: 5, bestRivalVp: 5});
    expect(P.awardOutcome([{color: 'a', score: 3}, {color: 'b', score: 3}, {color: 'c', score: 2}], 'c').funderVp).toBe(0);
  });
  it('when the tracks got where', () => {
    // End of each generation: temperature -22 -20 -12 -12 0 8 8; oxygen 2 3 3 6 10 14 14; oceans 1 2 4 4 6 7 9; venus 2 8 8 8 8 8 12.
    const g = rec.final.game.globalsPerGeneration;
    expect(P.generationReached(g, 'temperature', -14)).toBe(3);
    expect(P.generationReached(g, 'temperature', 8)).toBe(6);
    expect(P.generationReached(g, 'oxygen', 4)).toBe(4);
    expect(P.generationReached(g, 'oxygen', 3, true)).toBe(4); // above 3
    expect(P.generationReached(g, 'oceans', 9)).toBe(7);
    expect(P.generationReached(g, 'venus', 8, true)).toBe(7);
    expect(P.generationReached(g, 'venus', 30)).toBe(null);
    expect(P.trackMax('arabia terra')).toEqual({temperature: 8, oxygen: 14, oceans: 9, venus: 30});
    expect(P.trackMax('amazonis planitia').oxygen).toBe(18);
  });
  it('the final generation, summed from its log lines', () => {
    const rows = Object.fromEntries(P.lastGeneration(rec).map((r: {color: string}) => [r.color, r]));
    // blue: bought 1 card (3); Imported Hydrogen 16, Breathing Filters 9, Trees 13; one final greenery. VP 57 -> 62.
    // End state 42 M€ with production 9 and TR 30, so 3 were left before the last income.
    expect(rows.blue).toMatchObject({cards: 38, standardProjects: 0, research: 3, trades: 0, spent: 41, vpGained: 5, finalGreeneries: 1, megacreditsLeft: 3});
    // yellow (the winner): bought 2; Large Convoy 4 titanium + 28 (titanium is worth 2 to yellow in this record: 36, the printed cost),
    // Luxury Foods 8, Magnetic Shield 24; City 25; one plant conversion. VP 64 -> 76. 57 - 16 - 37 = 4 left.
    expect(rows.yellow).toMatchObject({cards: 68, standardProjects: 25, research: 6, spent: 99, vpGained: 12, plantConversions: 1, megacreditsLeft: 4});
    // black: bought 2; Callisto Penal Mines 8 titanium (24), Supermarkets 9, Molecular Printing 11; Greenery twice and City (71).
    expect(rows.black).toMatchObject({cards: 44, standardProjects: 71, research: 6, spent: 121, vpGained: 10, finalGreeneries: 1, megacreditsLeft: 1});
    // green: bought 1 (and "bought 0" through Inventors' Guild); twelve cards for 1+8+5+0+3+4+14+10+15+0+0+1 = 61;
    // a Greenery (23); a trade paid with 9 M€; one plant conversion.
    expect(rows.green).toMatchObject({cards: 61, standardProjects: 23, research: 3, trades: 9, spent: 96, vpGained: 13, plantConversions: 1, megacreditsLeft: 5});
    // red: bought 2; Shipment to Earth 15, Phobos Space Haven 23, Carbonate Processing 6.
    expect(rows.red).toMatchObject({cards: 44, standardProjects: 0, research: 6, spent: 50, vpGained: 6, megacreditsLeft: 1});
  });
  it('awards by slot, milestones, titanium trades and metal at the player\'s rate, on a made-up final generation', () => {
    const line = (message: string, ...values: Array<string>) => ({message, data: values.map((value) => ({value}))});
    const made = {
      summary: {id: 'gx', generations: 2, players: [{color: 'red', rank: 1, vpByGeneration: [20, 31], megacredits: 50, megacreditProduction: 10, tr: 25, steelValue: 3, titaniumValue: 3}]},
      log: [
        [line('${0} funded ${1} award', 'red', 'Banker')],
        [line('${0} ${1} ${2} card(s)', 'red', 'bought', '2'), line('${0} funded ${1} award', 'red', 'Miner'), line('${0} funded ${1} award', 'red', 'Scientist'),
          line('${0} claimed ${1} milestone', 'red', 'Mayor'), line('${0} used ${1} standard project', 'red', 'Asteroid:SP'),
          line('${0} spent ${1}:r:titanium: to trade with ${2}', 'red', '3', 'Luna'), line('${0} played ${1} [ ${2} ]', 'red', 'Mine', '-2:r:steel: -5:r:mc:'),
          line('${0} used ${1} standard action', 'red', 'Convert Heat')],
      ],
    };
    // second and third awards 14 + 20, milestone 8, asteroid 14, trade 3 titanium at 3, 2 cards at 3, Mine 2 steel at 3 plus 5.
    expect(P.lastGeneration(made)[0]).toMatchObject({awardsAndMilestones: 42, standardProjects: 14, trades: 9, research: 6, cards: 11, spent: 82, vpGained: 11, heatConversions: 1, megacreditsLeft: 15});
  });
});

describe('priors: the whole build on the one record', async () => {
  const priors = await P.buildPriors({league: fixtures, games: path.join(os.tmpdir(), 'no-such-games-dir')});
  it('Jovian tags: holders against the rest', () => {
    const j = priors.tagsAtEnd.jovian.all;
    expect([j.all.value, j.all.n]).toEqual([2, 5]); // (1 + 3 + 2 + 0 + 4) / 5
    expect([j.payoff.value, j.payoff.n]).toEqual([3, 3]); // green 3, yellow 2, black 4
    expect([j.none.value, j.none.n]).toEqual([0.5, 2]); // blue 1, red 0
    expect([j.scaling.value, j.scaling.n]).toEqual([2, 1]); // yellow
    expect(j.addedAfterPayoff.value).toBe(2.33); // (3 + 0 + 4) / 3
    expect(j.payoff.hist).toEqual({2: 1, 3: 1, 4: 1});
    expect(j.payoff.small).toBe(true);
  });
  it('par counted back from the end', () => {
    // The winner (yellow) 25 33 35 44 52 64 76; the table's median 25 34 40 43 49 57 62.
    const rows = priors.par.vp.all.byGenerationsBeforeEnd;
    expect(rows.map((r: any) => [r.winner.value, r.median.value])).toEqual([[76, 62], [64, 57], [52, 49], [44, 43], [35, 40], [33, 34], [25, 25]]);
    // yellow led at the end of generations 5, 6 and 7 only (blue had 47 to 44 after generation 4).
    expect(rows.map((r: any) => r.leaderWon.k)).toEqual([1, 1, 1, 0, 0, 0, 0]);
    expect(priors.par.vp[4].byGeneration).toEqual([]);
  });
  it('timing and the last generation', () => {
    expect(priors.timing.claims.milestones.bySlot[3].value).toBe(3);
    expect(priors.timing.claims.awards.bySlot[1].value).toBe(1);
    expect(priors.timing.claims.awards.funderWon).toMatchObject({k: 1, n: 3, tiedFirst: 1});
    expect(priors.timing.claims.awards.funderVp.value).toBe(2.33); // (0 + 2 + 5) / 3
    expect(priors.timing.tracks.maximum.temperature.value).toBe(6);
    expect(priors.timing.tracks.maximum.venus.neverReached).toBe(1);
    // 41 + 99 + 121 + 96 + 50 = 407 M€ for 5 + 12 + 10 + 13 + 6 = 46 VP
    expect(priors.lastGeneration.megacreditsPerVp.pooled).toBe(8.85);
    expect(priors.table.gameLength.all.value).toBe(7);
  });
  it('no transcripts: the seat sections are empty, not broken, and the report still renders', () => {
    expect(priors.meta.checks.seatDrafts.drafts).toBe(0);
    expect(priors.depletion.positions[1].net.n).toBe(0);
    expect(priors.funnel.total.shown).toBe(0);
    expect(JSON.stringify(priors)).not.toMatch(/NaN|Infinity/);
    const md = renderMarkdown(priors);
    expect(md).toContain('# Priors');
    expect(md).not.toMatch(/NaN|undefined|Infinity/);
    for (const svg of [tagsChart(priors), depletionChart(priors)]) {
      expect(svg.startsWith('<svg')).toBe(true);
      expect(svg).not.toMatch(/NaN|undefined|Infinity/);
    }
    // Jovian in this game: holders 3 and non-holders 0.5 on a 0 to 10 axis from x = 110 to x = 730.
    expect(tagsChart(priors)).toContain('cx="296"');
    expect(tagsChart(priors)).toContain('cx="141"');
  });
});

describe('priors: draft packs from a transcript', () => {
  const result = (text: string, main = true) => ({kind: 'result', main, text});
  const command = (text: string, main = true) => ({kind: 'command', main, text});
  const pack = (to: string, ...cards: Array<string>) => `root <card> "Select a card to keep and pass the rest to ${to}" pick 1-1\n${cards.map((c) => `  - ${c}`).join('\n')}`;

  it('the driver\'s output before 2026-12-23: repeats, a pack cut short by tail, a late repeat, a purchase', () => {
    const events = [
      result('GEN 1 phase action | temp -30C'),
      result('root <card> "Select initial cards to buy" pick 0-10\n  - Trees $13 [plant] 1VP — text\n  - Mine $4 [building] — text'),
      // Seen through `tail -3`: only the last two cards of the first pack, and no title.
      result('  - Bushes $10 [plant] req:temperature>=-10 — text\n  - Indentured Workers $0 (event) -1VP — text'),
      result(pack('blue', 'Moss $4 [plant] req:oceans>=3 — text', 'Robotic Workforce $9 [science] — text', 'Bushes $10 [plant] req:temperature>=-10 — text', 'Indentured Workers $0 (event) -1VP — text')),
      command('cd /games/x; $S x pick "Moss" 2>&1 | tail -8'),
      // A subagent is shown the same pack again.
      result(`GEN 2 phase drafting | temp -30C\n${pack('blue', 'Moss $4 [plant] — text', 'Robotic Workforce $9 [science] — text', 'Bushes $10 [plant] — text', 'Indentured Workers $0 (event) — text')}`, false),
      // The tail of the prompt before (the card just taken, shown disabled), then the next pack.
      result(`  - Moss $4 [plant] DISABLED — text\n${pack('blue', 'Insulation $2 — text', 'Shuttles $10 (active) [space] req:oxygen>=5 1VP — text', 'Rad-Suits $6 req:cities>=2 1VP — text')}`),
      // The same pack again through `head -3`: the title and the first two cards. The whole pack stays.
      result(pack('blue', 'Insulation $2 — text', 'Shuttles $10 (active) [space] req:oxygen>=5 1VP — text'), false),
      command('$S x pick "Rad-Suits"'),
      result(pack('blue', 'Local Heat Trapping $1 (event) — text', 'Solar Probe $9 (event) [space,science] 1VP — text')),
      command('$S x pick "Solar Probe"'),
      // The purchase prompt, first cut short by head, then whole.
      result('root <card> "Select card(s) to buy" pick 0-4\n  - Moss $4 [plant] — text\n  - Rad-Suits $6 — text'),
      result('root <card> "Select card(s) to buy" pick 0-4\n  - Moss $4 [plant] — text\n  - Rad-Suits $6 — text\n  - Solar Probe $9 (event) — text\n  - Air Raid $0 (event) — text'),
      result('root <card> "Select card(s) to buy" pick 0-4\n  - Moss $4 [plant] — text'),
      // A tree file that mentions pick, and a subagent's command, are not the purchase.
      command('cat > tree.json <<EOF\n{"do": [["pick", "Local Shading"]]}\nEOF'),
      command('$S x pick "Air Raid"', false),
      command('echo "buy-skip: Solar Probe" >> passed.md; $S x pick "Moss" "Rad-Suits" "Air Raid" 2>&1 | tail -4'),
      // A subagent's report arrives late with the first pack of the generation just closed.
      result(pack('blue', 'Moss $4 [plant] — text', 'Robotic Workforce $9 [science] — text', 'Bushes $10 [plant] — text', 'Indentured Workers $0 (event) — text'), false),
      result('GEN 3 phase drafting | temp -28C'),
      result(pack('black', 'Tardigrades $4 (active) [microbe] — text', 'Ecology Research $21 — text', 'Lunar Exports $19 [earth,space] — text', '16 Psyche $31 [space] 2VP — text')),
      result(pack('black', 'Sterling Vents $5 — text', 'Homeostasis Bureau $16 — text', 'Trade Envoys $6 — text')),
      result(pack('black', 'Wave Power $8 — text', 'Micro-Mills $3 — text')),
      result('root <card> "Select card(s) to buy" pick 0-4\n  - Lunar Exports $19 — text\n  - Trade Envoys $6 — text\n  - Wave Power $8 — text\n  - Vermin $8 — text'),
      command('$S x pick 2>&1 | tail -3'),
    ];
    const {initial, drafts} = P.parseDrafts(events);
    expect(initial).toEqual(['Trees', 'Mine']);
    expect(drafts.length).toBe(2);
    expect(drafts[0].packs.map((k: {cards: Array<string>}) => k.cards)).toEqual([
      ['Moss', 'Robotic Workforce', 'Bushes', 'Indentured Workers'], ['Insulation', 'Shuttles', 'Rad-Suits'], ['Local Heat Trapping', 'Solar Probe']]);
    expect(drafts[0].packs[0].to).toBe('blue');
    expect(drafts[0].purchase).toEqual(['Moss', 'Rad-Suits', 'Solar Probe', 'Air Raid']);
    expect(drafts[0].bought).toEqual(['Moss', 'Rad-Suits', 'Air Raid']);
    const first = P.completeDraft(drafts[0]);
    expect(first.picks).toEqual(['Moss', 'Rad-Suits', 'Solar Probe']);
    expect(first.last).toBe('Air Raid'); // the 4th card, which no pack showed
    expect(drafts[1].bought).toEqual([]); // a bare `pick` buys nothing
    expect(P.completeDraft(drafts[1]).picks).toEqual(['Lunar Exports', 'Trade Envoys', 'Wave Power']);
    expect(drafts[1].genMarker).toBe(3);
  });

  it('a purchase prompt that was never shown: the 4th distinct pack starts the next draft', () => {
    const {drafts} = P.parseDrafts([
      result(pack('blue', 'A $1 — t', 'B $1 — t', 'C $1 — t', 'D $1 — t')), result(pack('blue', 'E $1 — t', 'F $1 — t', 'G $1 — t')), result(pack('blue', 'H $1 — t', 'I $1 — t')),
      result(pack('black', 'J $1 — t', 'K $1 — t', 'L $1 — t', 'M $1 — t')),
    ]);
    expect(drafts.map((d: {packs: Array<{cards: Array<string>}>}) => d.packs.map((k) => k.cards.length))).toEqual([[4, 3, 2], [4]]);
    expect(drafts[0].purchase).toBe(null);
  });

  it('a draft is not complete without all three packs or with a pick it cannot place', () => {
    expect(P.completeDraft({packs: [{cards: ['A', 'B', 'C']}, {cards: ['D', 'E']}], purchase: ['A', 'D', 'X', 'Y']})).toBe(null);
    expect(P.completeDraft({packs: [{cards: ['A', 'B', 'C', 'D']}, {cards: ['E', 'F', 'G']}, {cards: ['H', 'I']}], purchase: ['A', 'B', 'E', 'H']})).toBe(null);
    expect(P.completeDraft({packs: [{cards: ['A', 'B', 'C', 'D']}, {cards: ['E', 'F', 'G']}, {cards: ['H', 'I']}], purchase: null})).toBe(null);
    // The 4th card is the one of the purchase that no pack held, wherever the prompt lists it.
    const d = P.completeDraft({packs: [{cards: ['A', 'B', 'C', 'D']}, {cards: ['E', 'F', 'G']}, {cards: ['H', 'I']}], purchase: ['X', 'I', 'F', 'C']});
    expect(d.picks).toEqual(['C', 'F', 'I']);
    expect(d.last).toBe('X');
  });

  it('the driver\'s output since 2026-12-23: a MODEL line under the prompt and a model line under each card', () => {
    const text = [
      'root <card> "Select a card to keep and pass the rest to yellow" pick 1-1',
      '  MODEL (M€ net of cost, an estimate: a prior to argue with, not an order): best for us Extractor Balloons +11; worth most to yellow: Extractor Balloons +7',
      '  - Rim Freighters $3 (active) [space] — Effect: When you trade, you pay 1 less resource for it.',
      '      » us -2 (worth ~4 vs 3+3), playable',
      '  - Equatorial Magnetizer $10 (active) [building] — Action: Decrease your energy production 1 step to increase your terraform rating 1 step.',
      '      » us -6 (worth ~7 vs 10+3), playable',
      '  - Extractor Balloons $20 (active) [venus] — Action: Add 1 floater to this card, or remove 2 floaters here to raise Venus 1 step. | ...',
      '      » us +11 (worth ~34 vs 20+3), playable [triggers our CrediCor]',
      '  - Sub-Crust Measurements $19 (active) [science,building,earth] req:sciencetag>=2 2VP — Requires 2 science tags. | Action: Draw a card.',
      '      » us +8 (worth ~30 vs 19+3), needs 2 science, have 1',
      'something else',
    ].join('\n');
    const {drafts, shownNet} = P.parseDrafts([result(text)]);
    expect(drafts[0].packs[0].cards).toEqual(['Rim Freighters', 'Equatorial Magnetizer', 'Extractor Balloons', 'Sub-Crust Measurements']);
    expect(shownNet).toEqual({'Rim Freighters': -2, 'Equatorial Magnetizer': -6, 'Extractor Balloons': 11, 'Sub-Crust Measurements': 8});
  });

  it('reads a stream-json transcript: tool results and Bash commands, main thread or subagent', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'priors-'));
    const file = path.join(dir, 'run-001.jsonl');
    fs.writeFileSync(file, [
      JSON.stringify({type: 'assistant', message: {content: [{type: 'tool_use', name: 'Bash', input: {command: '$S x pick "Moss"'}}]}}),
      'not json',
      JSON.stringify({type: 'user', parent_tool_use_id: 'toolu_1', message: {content: [{type: 'tool_result', content: [{type: 'text', text: 'GEN 2 phase drafting'}]}]}}),
      JSON.stringify({type: 'user', message: {content: [{type: 'tool_result', content: 'OK'}]}}),
      JSON.stringify({type: 'system', subtype: 'init'}),
    ].join('\n'));
    expect(P.transcriptEvents(file)).toEqual([
      {kind: 'command', main: true, text: '$S x pick "Moss"'},
      {kind: 'result', main: false, text: 'GEN 2 phase drafting'},
      {kind: 'result', main: true, text: 'OK'},
    ]);
    fs.rmSync(dir, {recursive: true});
  });
});

describe('priors: the model references a pack is measured against', () => {
  const deck = P.deckFor(EXPANSIONS);
  const ref = P.packReference(deck, 4, 5);
  it('a pack nobody has picked from looks like the deck; each pick by the model\'s favourite leaves less', () => {
    expect(Math.abs(ref.greedy[0].net - ref.mean)).toBeLessThan(0.3); // 20000 samples of a mean of 4
    expect(Math.abs(ref.greedy[0].high - 0.25)).toBeLessThan(0.02);
    for (let k = 1; k < 4; k++) {
      expect(ref.greedy[k].net).toBeLessThan(ref.greedy[k - 1].net);
      expect(ref.greedy[k].high).toBeLessThan(ref.greedy[k - 1].high);
    }
    // The last of four random cards is the worst of them: almost never in the top quarter (0.25^4 = 0.004).
    expect(ref.greedy[3].high).toBeLessThan(0.01);
  });
  it('is the same on every run', () => {
    expect(P.packReference(deck, 4, 5)).toBe(ref);
    expect(P.neutralNet('No Such Card', 4, 5)).toBe(null);
  });
});

// The seat's own transcripts are not in the repository. Where the lab copy is on the machine, one draft read by hand
// from the raw transcript of "Erratic Vacuum Charge" (generation 2) is checked against the parser.
const transcripts = path.join(os.homedir(), 'tm-claude-spike', 'lab', 'games', 'erratic-vacuum-charge', 'logs');
describe.skipIf(!fs.existsSync(path.join(transcripts, 'run-002.jsonl')))('priors: a real transcript', () => {
  it('generation 2 of Erratic Vacuum Charge', () => {
    const events = ['run-001.jsonl', 'run-002.jsonl'].flatMap((f) => P.transcriptEvents(path.join(transcripts, f)));
    const {initial, drafts} = P.parseDrafts(events);
    expect(initial).toEqual(['Industrial Microbes', 'Solarnet', 'Mars University', 'Law Suit', 'Hermetic Order of Mars', 'CEO\'s Favorite Project', 'Designed Microorganisms',
      'Research Colony', 'Underground Detonations', 'Productive Outpost']);
    expect(drafts.length).toBe(7); // an 8-generation game
    const d = P.completeDraft(drafts[0]);
    expect(d.packs.map((k: {cards: Array<string>}) => k.cards)).toEqual([['Cartel', 'Topsoil Contract', 'Industrial Center', 'Fuel Factory'],
      ['Microgravity Nutrition', 'Lunar Mining', 'Neutralizer Factory'], ['Jet Stream Microscrappers', 'Caretaker Contract']]);
    expect(d.packs[0].to).toBe('green');
    expect(d.picks).toEqual(['Cartel', 'Lunar Mining', 'Caretaker Contract']);
    expect(d.last).toBe('Moss');
    expect(d.bought).toEqual(['Cartel', 'Moss']);
  });
});
