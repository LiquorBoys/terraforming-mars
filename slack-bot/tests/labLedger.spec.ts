import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
// @ts-expect-error plain ES module with no types
import {buildRows, matchOption, parseGame, parsePayment, readRecord, cardOf} from '../claude-lab/ledger/lib.mjs';

// Every expected value below was read by hand from the raw record (the log lines and the end state of the game
// "Active Carbon Cloud", 7 generations, 5 players, kept as a fixture), not from the ledger's own output.
const fixture = path.join(__dirname, '..', 'claude-lab', 'ledger', 'fixtures', 'g11dbaf8204c4.json.gz');
const rec = readRecord(fixture);
type Row = Record<string, any>;
const {rows, parsed} = buildRows(rec) as {rows: Array<Row>; parsed: Record<string, any>};
const row = (card: string, color?: string): Row => {
  const r = rows.find((x) => x.card === card && (!color || x.player.color === color));
  if (!r) throw new Error(`no row for ${card}`);
  return r;
};

describe('ledger: payment strings', () => {
  it('reads units and amounts', () => {
    expect(parsePayment('-3:r:titanium: -17:r:mc:')).toEqual({titanium: 3, megacredits: 17});
    expect(parsePayment('-8:r:steel: -6:r:mc:')).toEqual({steel: 8, megacredits: 6});
    expect(parsePayment('-1:cr:graphene: -30:r:mc:')).toEqual({graphene: 1, megacredits: 30});
    expect(parsePayment('0')).toEqual({});
  });
});

describe('ledger: rows pinned from the raw record', () => {
  it('has one row per card in a tableau at the end', () => {
    const inTableaus = rec.final.players.reduce((s: number, p: {tableau: Array<unknown>}) => s + p.tableau.length, 0);
    expect(rows.length).toBe(inTableaus);
    expect(rows.every((r) => r.gameLength === 7 && !r.unmatched)).toBe(true);
  });

  it('a prelude: Allied Bank gave 4 M€ production and 3 M€, with no payment line', () => {
    const r = row('Allied Bank', 'blue');
    expect(r.type).toBe('prelude');
    expect(r.genPlayed).toBe(1);
    expect(r.gensAfter).toBe(6);
    expect(r.paid).toBeNull();
    expect(r.play.production).toEqual({megacredits: 4});
    expect(r.play.stock).toEqual({megacredits: 3});
  });

  it('a corporation is marked as one', () => {
    expect(row('Tharsis Republic', 'yellow').type).toBe('corporation');
    expect(row('Poseidon', 'black').genPlayed).toBe(1);
  });

  it('Giant Ice Asteroid (red, generation 3): two oceans, two temperature steps, six plants removed', () => {
    const r = row('Giant Ice Asteroid', 'red');
    expect(r.genPlayed).toBe(3);
    expect(r.paid).toEqual({megacredits: 36});
    expect(r.printedCost).toBe(36);
    expect(r.play.tiles).toEqual([{what: 'ocean tile', space: '46'}, {what: 'ocean tile', space: '40'}]);
    // Placement bonuses in the log: 1 plant and 1 titanium on 46; 2 steel and 2 M€ (one adjacent ocean) on 40.
    expect(r.play.tileBonus).toEqual({megacredits: 2, steel: 2, titanium: 1, plants: 1});
    expect(r.tr.steps).toEqual({temperature: 2});
    expect(r.tr.fromSteps).toBe(4);
    expect(r.vp).toBe(0);
  });

  it('Space Port (black, generation 4): production both ways, a city worth 2 VP at the end', () => {
    const r = row('Space Port', 'black');
    expect(r.genPlayed).toBe(4);
    expect(r.gensAfter).toBe(3);
    expect(r.paid).toEqual({steel: 8, megacredits: 6});
    expect(r.play.production).toEqual({megacredits: 4, energy: -1});
    expect(r.play.tiles).toEqual([{what: 'city tile', space: '39'}]);
    expect(r.play.tileBonus).toEqual({megacredits: 4, plants: 1});
    // Space 39 touches 30, 31, 38, 40, 46, 47; at the end 30 and 38 are greeneries, 31, 40 and 46 oceans.
    expect(r.tiles.cityVp).toBe(2);
  });

  it('Regolith Eaters (green): five uses in seven generations, three of them oxygen steps', () => {
    const r = row('Regolith Eaters', 'green');
    expect(r.genPlayed).toBe(1);
    expect(r.action.uses).toBe(5);
    expect(r.action.usesByGeneration).toEqual({1: 1, 2: 1, 3: 1, 4: 1, 5: 1});
    expect(r.action.generationsAvailable).toBe(7);
    expect(r.action.laterGenerations).toBe(6);
    expect(r.action.laterGenerationsUsed).toBe(4);
    expect(r.action.resourcesAdded).toBe(2);
    expect(r.action.resourcesSpent).toBe(6);
    expect(r.action.options).toEqual({'Remove 2 microbes to raise oxygen level 1 step': 3, 'Add 1 microbe to this card': 2});
    expect(r.resourcesAtEnd).toBe(0);
  });

  it('Mars Nomads (black): a hand-written action used in every generation', () => {
    const r = row('Mars Nomads', 'black');
    expect(r.paid).toEqual({megacredits: 13});
    expect(r.action.generationsUsed).toBe(7);
    expect(r.action.generationsAvailable).toBe(7);
    expect(r.action.costNotInLog).toBe(true);
  });

  it('Fish (blue, generation 6): 4 VP, two animals its own, two from a card played later', () => {
    const r = row('Fish', 'blue');
    expect(r.genPlayed).toBe(6);
    expect(r.paid).toEqual({megacredits: 9});
    expect(r.vp).toBe(4);
    expect(r.resourcesAtEnd).toBe(4);
    expect(r.action.uses).toBe(2);
    expect(r.action.resourcesAdded).toBe(2);
    expect(r.resourcesFromOtherCards).toEqual({'Imported Hydrogen': 2});
    expect(r.vpNetOfGifts).toBe(2);
  });

  it('Sulphur-Eating Bacteria (green): eight microbes cashed for 24 M€ in the last generation', () => {
    const r = row('Sulphur-Eating Bacteria', 'green');
    expect(r.genPlayed).toBe(4);
    expect(r.paid).toEqual({});
    expect(r.action.usesByGeneration).toEqual({4: 1, 5: 1, 6: 1, 7: 1});
    expect(r.action.resourcesSpent).toBe(8);
    const cashing = parsed.uses.green['Sulphur-Eating Bacteria'][3];
    expect(cashing.gen).toBe(7);
    expect(cashing.stock.megacredits).toBe(24);
  });

  it('Earth Catapult (green, generation 3): 28 project cards followed it', () => {
    const r = row('Earth Catapult', 'green');
    expect(r.paid).toEqual({megacredits: 18});
    expect(r.vp).toBe(2);
    expect(r.discount.laterProjectCards).toBe(28);
  });

  it('gains the log names a card for go to that card: Saturn Systems, Arctic Algae', () => {
    // Ten lines "black gained 1 megacredits [production] because of Saturn Systems" in the log.
    expect(row('Saturn Systems', 'black').explicit.sums).toEqual({'megacredits production': 10});
    // Eight lines "yellow gained 2 plants from Arctic Algae": the eight oceans placed after it was played.
    expect(row('Arctic Algae', 'yellow').explicit.sums).toEqual({plants: 16});
    // ... and none of that is counted for the card whose ocean set it off.
    expect(row('Giant Ice Asteroid', 'red').play.stock).toEqual({});
  });
});

describe('ledger: the reconstruction agrees with the record', () => {
  it('terraform rating of every player at the end', () => {
    // From the end state: blue 30, green 34, yellow 37, red 36, black 27.
    const tr = Object.fromEntries(Object.entries(parsed.players).map(([c, p]) => [c, (p as {tr: number}).tr]));
    expect(tr).toEqual({blue: 30, green: 34, yellow: 37, red: 36, black: 27});
  });
  it('the tracks at the end of generation 3 (the record says -12 C, 3% oxygen, 4 oceans, Venus 8%)', () => {
    const c = parsed.checks.globals.find((x: {gen: number}) => x.gen === 3);
    expect(c.recorded).toMatchObject({temperature: -12, oxygen: 3, oceans: 4, venus: 8});
    expect(c.reconstructed).toEqual({temperature: -12, oxygen: 3, oceans: 4, venus: 8});
  });
});

describe('ledger: which option of an action a use took', () => {
  const block = (o: Record<string, unknown>) => ({selfAdd: 0, selfSpend: 0, otherAdd: {}, stock: {megacredits: 0, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0},
    prod: {megacredits: 0, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}, textGain: null, ...o});
  it('resources removed from the card mean the spending option', () => {
    expect(matchOption(cardOf('Regolith Eaters'), block({selfSpend: 2})).global).toEqual({oxygen: 1});
    expect(matchOption(cardOf('Regolith Eaters'), block({selfAdd: 1})).global).toBeUndefined();
  });
  it('a single declared option is always the one', () => {
    expect(matchOption(cardOf('Ironworks'), block({})).global).toEqual({oxygen: 1});
  });
  it('nothing in the log, several options: undecided', () => {
    expect(matchOption(cardOf('Regolith Eaters'), block({}))).toBeUndefined();
  });
});

// The rest of the league is not in the repository. Where the lab's copy is present, pin the card the ledger was
// built to answer for: every Security Fleet played, read from the raw records (generation played, fighters at
// the end, uses per generation), and a card that ended in another player's tableau.
const league = path.join(os.homedir(), 'tm-claude-spike', 'lab', 'league-copy', 'games');
describe.skipIf(!fs.existsSync(league))('ledger: the league copy', () => {
  const game = (id: string) => (buildRows(readRecord(path.join(league, `${id}.json.gz`))) as {rows: Array<Row>}).rows;
  it('Security Fleet: fighters at the end of each of the five plays', () => {
    const expected: Array<[string, number, number, number, number]> = [
      // game, generation played, game length, fighters, generations used
      ['g3d690060904d', 1, 9, 9, 9],
      ['g4a795f8530a0', 5, 8, 4, 4],
      ['g73740e84b671', 2, 8, 6, 6],
      ['g922df0c7a586', 3, 8, 6, 6],
      ['g9a59a6d805bd', 8, 8, 1, 1],
    ];
    for (const [id, gen, length, fighters, used] of expected) {
      const r = game(id).find((x) => x.card === 'Security Fleet')!;
      expect([id, r.genPlayed, r.gameLength, r.resourcesAtEnd, r.vp, r.action.generationsUsed]).toEqual([id, gen, length, fighters, fighters, used]);
    }
  });
  it('Law Suit sits in the tableau of the player it was played on', () => {
    const r = game('g922df0c7a586').find((x) => x.card === 'Law Suit')!;
    expect(r.player.color).toBe('green');
    expect(r.playedBy).toBe('blue');
    expect(r.genPlayed).toBe(6);
    expect(r.vp).toBe(-1);
  });
});
