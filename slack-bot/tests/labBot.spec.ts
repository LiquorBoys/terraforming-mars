import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
// The lab bot is plain ES modules with no types; these imports are checked by the tests, not by tsc.
// @ts-expect-error no declaration file
import * as protocol from '../claude-lab/bot/protocol.mjs';
// @ts-expect-error no declaration file
import * as simple from '../claude-lab/bot/policy-simple.mjs';
// @ts-expect-error no declaration file
import * as advised from '../claude-lab/bot/policy-advised.mjs';
// @ts-expect-error no declaration file
import * as arena from '../claude-lab/bot/arena.mjs';
// @ts-expect-error no declaration file
import * as tune from '../claude-lab/bot/tune.mjs';

type Card = {name: string; cost?: number; tags?: Array<string>; type?: string; victoryPoints?: unknown; requirements?: Array<unknown>; startingMegaCredits?: number};
const db = new Map<string, Card>([
  ['Soil Enrichment', {name: 'Soil Enrichment', cost: 6, tags: ['microbe', 'plant'], type: 'event'}],
  ['Bushes', {name: 'Bushes', cost: 10, tags: ['plant'], type: 'automated'}],
  ['Space Port', {name: 'Space Port', cost: 22, tags: ['city', 'building'], type: 'automated'}],
  ['Comet', {name: 'Comet', cost: 21, tags: ['space'], type: 'event'}],
  ['Stratospheric Birds', {name: 'Stratospheric Birds', cost: 12, tags: ['venus', 'animal'], type: 'active'}],
  ['Birds', {name: 'Birds', cost: 10, tags: ['animal'], type: 'active', victoryPoints: {resourcesHere: {}}}],
  ['Colonizer Training Camp', {name: 'Colonizer Training Camp', cost: 8, tags: ['jovian', 'building'], type: 'automated', victoryPoints: 2}],
]);

/** A player with nothing but what `p` gives it. */
function player(p: Record<string, unknown> = {}) {
  return {color: 'red', megacredits: 0, steel: 0, titanium: 0, plants: 0, heat: 0, energy: 0, steelValue: 2, titaniumValue: 3, terraformRating: 20,
    megacreditProduction: 0, tableau: [], tags: {}, cardCost: 3, ...p};
}
/** 63 spaces as the server sends them now: two colony spaces, then Mars 03..63, no coordinates. */
function spaces(tiles: Record<string, {tileType: number; color?: string}> = {}, bonus: Record<string, Array<number>> = {}) {
  const out: Array<Record<string, unknown>> = [{id: 'c01', spaceType: 'colony', bonus: []}, {id: 'c02', spaceType: 'colony', bonus: []}];
  for (let i = 3; i <= 63; i++) {
    const id = String(i).padStart(2, '0');
    out.push({id, spaceType: 'land', bonus: bonus[id] ?? [], ...(tiles[id] ?? {})});
  }
  return out;
}
function view(p: Record<string, unknown> = {}, game: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) {
  const me = player(p);
  return {thisPlayer: me, players: [me], cardsInHand: [], requestId: 'r1',
    game: {generation: 1, phase: 'action', temperature: -30, oxygenLevel: 0, oceans: 0, venusScaleLevel: 0, spaces: spaces(), passedPlayers: [], awards: [], milestones: [], colonies: [], ...game},
    ...extra};
}
const pay = (p: Record<string, number | undefined>) => protocol.payment(p);
const projectInput = (extra: Record<string, unknown> = {}) => ({type: 'projectCard', title: 'Play project card', paymentOptions: {}, microbes: 0, floaters: 0, seeds: 0, graphene: 0,
  lunaArchivesScience: 0, auroraiData: 0, spireScience: 0, kuiperAsteroids: 0, cards: [], ...extra});

describe('lab bot', () => {
  for (const run of [
    // Rows of the 61-space board: 03-07, 08-13, 14-20, 21-28, 29-37, 38-45, 46-52, 53-58, 59-63.
    {id: '33', expected: '24 25 32 34 41 42'},
    {id: '41', expected: '32 33 40 42 48 49'},
    {id: '50', expected: '42 43 49 51 56 57'},
    {id: '03', expected: '04 08 09'},
    {id: '37', expected: '28 36 45'},
    {id: '59', expected: '53 54 60'},
  ] as const) {
    it('neighbours without coordinates from the server ' + JSON.stringify(run), () => {
      const b = protocol.board(view());
      expect(b.known).toBe(true);
      expect(b.nbrs(b.byId.get(run.id)).map((s: {id: string}) => s.id).sort().join(' ')).toBe(run.expected);
    });
  }

  it('finds no neighbours, and says so, when the spaces fit no hexagon', () => {
    const b = protocol.board(view({}, {spaces: spaces().slice(0, 40)}));
    expect(b.known).toBe(false);
    expect(b.nbrs(b.byId.get('10'))).toEqual([]);
  });

  for (const run of [
    // 3 steel at 2 cover 6 of 11, the rest in megacredits.
    {name: 'steel then megacredits', cost: 11, mc: 20, freely: [{key: 'steel', have: 3, value: 2}], expected: {megacredits: 5, steel: 3}, covered: true},
    // 5 steel cover 10 of 11 and there is no megacredit for the last one: a sixth steel overpays by 1.
    {name: 'overpays in steel when short of megacredits', cost: 11, mc: 0, freely: [{key: 'steel', have: 6, value: 2}], expected: {megacredits: 0, steel: 6}, covered: true},
    {name: 'never overpays when megacredits suffice', cost: 11, mc: 1, freely: [{key: 'steel', have: 6, value: 2}], expected: {megacredits: 1, steel: 5}, covered: true},
    {name: 'cannot cover', cost: 23, mc: 10, freely: [{key: 'steel', have: 5, value: 2}], expected: {megacredits: 10, steel: 5}, covered: false},
    // Helion: megacredits first, heat only for the 6 that are missing.
    {name: 'heat for the shortfall only', cost: 10, mc: 4, freely: [], reluctantly: [{key: 'heat', have: 9, value: 1}], expected: {megacredits: 4, heat: 6}, covered: true},
  ]) {
    it('cover: ' + run.name, () => {
      const r = protocol.cover(run.cost, run.mc, run.freely, run.reluctantly ?? []);
      expect(r.payment).toEqual(pay(run.expected));
      expect(r.covered).toBe(run.covered);
    });
  }

  for (const run of [
    // The engine refuses to play Soil Enrichment with every microbe spent ("Cannot spend all microbes"): one stays.
    {name: 'Soil Enrichment keeps a microbe', card: {name: 'Soil Enrichment', calculatedCost: 6}, me: {megacredits: 10}, input: {microbes: 3}, expected: {microbes: 2, megacredits: 2}},
    {name: 'another plant card spends them all', card: {name: 'Bushes', calculatedCost: 10}, me: {megacredits: 10}, input: {microbes: 3}, expected: {microbes: 3, megacredits: 4}},
    {name: 'Stratospheric Birds keeps a floater', card: {name: 'Stratospheric Birds', calculatedCost: 12}, me: {megacredits: 12}, input: {floaters: 2}, expected: {floaters: 1, megacredits: 9}},
    {name: 'steel on a building tag', card: {name: 'Space Port', calculatedCost: 22}, me: {megacredits: 30, steel: 4, titanium: 5}, input: {}, expected: {steel: 4, megacredits: 14}},
    {name: 'titanium on a space tag at 3', card: {name: 'Comet', calculatedCost: 21}, me: {megacredits: 30, steel: 4, titanium: 4}, input: {}, expected: {titanium: 4, megacredits: 9}},
    {name: 'titanium worth 4', card: {name: 'Comet', calculatedCost: 21}, me: {megacredits: 30, titanium: 10, titaniumValue: 4}, input: {}, expected: {titanium: 5, megacredits: 1}},
    {name: 'reserved steel stays', card: {name: 'Space Port', calculatedCost: 22, reserveUnits: {megacredits: 0, steel: 3, titanium: 0, plants: 0, energy: 0, heat: 0}}, me: {megacredits: 30, steel: 4}, input: {}, expected: {steel: 1, megacredits: 20}},
    {name: 'a city project takes no steel', card: {name: 'City', calculatedCost: 25, standardProjectCanPayWith: {}}, me: {megacredits: 30, steel: 9}, input: {}, expected: {megacredits: 25}},
    {name: 'unless the project says it does', card: {name: 'City', calculatedCost: 25, standardProjectCanPayWith: {steel: true}}, me: {megacredits: 30, steel: 9}, input: {}, expected: {steel: 9, megacredits: 7}},
    {name: 'Helion heat tops up megacredits', card: {name: 'Bushes', calculatedCost: 10}, me: {megacredits: 7, heat: 20}, input: {paymentOptions: {heat: true}}, expected: {megacredits: 7, heat: 3}},
    {name: 'heat is not money without Helion', card: {name: 'Bushes', calculatedCost: 10}, me: {megacredits: 7, heat: 20}, input: {}, expected: undefined},
  ]) {
    it('payFor: ' + run.name, () => {
      const got = protocol.payFor(view(run.me), projectInput(run.input), run.card, db);
      expect(got).toEqual(run.expected === undefined ? undefined : pay(run.expected));
    });
  }

  it('an optional prompt and a finished game are not prompts to answer', () => {
    const wf = {type: 'card', title: 'You can change your selection until all players have picked', cards: [], min: 1, max: 1};
    expect(protocol.pending({game: {phase: 'drafting'}, waitingFor: {...wf, optional: true}})).toBeUndefined();
    expect(protocol.pending({game: {phase: 'end'}, waitingFor: wf})).toBeUndefined();
    expect(protocol.pending({game: {phase: 'drafting'}})).toBeUndefined();
    expect(protocol.pending({game: {phase: 'drafting'}, waitingFor: wf})).toBe(wf);
  });

  for (const run of [
    // Stormcraft: heat + 2 x floaters must reach 8 with neither overspent. 5 heat at most, so 2 floaters and 4 heat.
    {title: 'Select how to spend 8 heat', max: [5, 4], expected: [4, 2]},
    {title: 'Select how to spend 8 heat', max: [8, 0], expected: [8, 0]},
    {title: 'Select how to spend 7 heat', max: [0, 4], expected: [0, 4]},
    // "Add 3 resources": every option allows the whole count and the amounts must add up to it.
    {title: '', max: [3, 3, 3], expected: [3, 0, 0]},
  ]) {
    it('amounts that must add up ' + JSON.stringify(run), () => {
      const wf = {type: 'and', title: run.title, options: run.max.map((max) => ({type: 'amount', title: 'x', min: 0, max}))};
      const r = new protocol.Policy({db, rng: () => 0}).answer(wf, view());
      expect(r.responses.map((x: {amount: number}) => x.amount)).toEqual(run.expected);
    });
  }

  it('flattens the action menu into moves with complete responses', () => {
    const option = (title: string) => ({type: 'option', title});
    const wf = {type: 'or', title: 'Take your first action', options: [
      {type: 'or', title: 'Claim a milestone', options: [option('Builder'), option('Mayor')]},
      {type: 'space', title: 'Convert 8 plants into greenery', spaces: ['21', '22']},
      option('Convert 8 heat into temperature'),
      {type: 'card', title: 'Perform an action from a played card', selectBlueCardAction: true, min: 1, max: 1, cards: [{name: 'Birds'}, {name: 'Fish', isDisabled: true}]},
      projectInput({cards: [{name: 'Bushes', calculatedCost: 10}, {name: 'Comet', calculatedCost: 21}, {name: 'Space Port', calculatedCost: 22, isDisabled: true}]}),
      {type: 'and', title: 'Trade with a colony tile', options: [
        {type: 'or', title: 'Pay trade fee', options: [option('Pay 3 energy'), option('Pay 9 M€')]},
        {type: 'colony', title: 'Select colony tile for trade', coloniesModel: [{name: 'Luna', trackPosition: 3, colonies: []}, {name: 'Io', trackPosition: 1, colonies: []}]}]},
      {type: 'or', title: {message: 'Fund an award (${0} M€)', data: [{type: 0, value: '14'}]}, options: [option('Banker')]},
      {...projectInput({cards: [{name: 'Asteroid:SP', calculatedCost: 14, standardProjectCanPayWith: {}}, {name: 'City', calculatedCost: 25, standardProjectCanPayWith: {}, isDisabled: true},
        {name: 'Build Colony', calculatedCost: 17, standardProjectCanPayWith: {}}]}), title: 'Standard projects'},
      option('Pass for this generation'),
      {type: 'card', title: 'Sell patents', min: 1, max: 2, cards: [{name: 'Bushes'}, {name: 'Comet'}]},
      option('Undo last action'),
    ]};
    const moves = protocol.enumerateMoves(view({megacredits: 20, titanium: 2}, {}, {waitingFor: wf}), db);
    expect(moves.map((m: {key: string}) => m.key)).toEqual([
      'milestone:Builder', 'milestone:Mayor', 'greenery:Convert plants', 'heat:Convert heat', 'action:Birds',
      'play:Bushes', 'play:Comet',
      'trade:Luna:Pay 3 energy', 'trade:Io:Pay 3 energy', 'trade:Luna:Pay 9 M€', 'trade:Io:Pay 9 M€',
      'award:Banker', 'standardProject:Asteroid:SP', 'buildColony:Build Colony', 'pass:Pass', 'sell:Sell patents']);
    const by = (key: string) => moves.find((m: {key: string}) => m.key === key);
    expect(by('milestone:Mayor').response).toEqual({type: 'or', index: 0, response: {type: 'or', index: 1, response: {type: 'option'}}});
    // Comet: 21 with 2 titanium at 3 = 6, then 15 megacredits.
    expect(by('play:Comet').response).toEqual({type: 'or', index: 4, response: {type: 'projectCard', card: 'Comet', payment: pay({titanium: 2, megacredits: 15})}});
    expect(by('trade:Io:Pay 9 M€').response).toEqual({type: 'or', index: 5, response: {type: 'and', responses: [
      {type: 'or', index: 1, response: {type: 'option'}}, {type: 'colony', colonyName: 'Io'}]}});
    expect(by('trade:Io:Pay 9 M€').cost).toBe(9);
    expect(by('award:Banker').cost).toBe(14);
    expect(protocol.withSpace(by('greenery:Convert plants'), '22').response).toEqual({type: 'or', index: 1, response: {type: 'space', spaceId: '22'}});
    expect(by('sell:Sell patents').cards).toEqual(['Bushes', 'Comet']);
  });

  it('leaves out a card the player cannot pay for, and is empty off the menu', () => {
    const wf = {type: 'or', title: 'Take your next action', options: [projectInput({cards: [{name: 'Comet', calculatedCost: 21}]}), {type: 'option', title: 'Pass for this generation'}]};
    expect(protocol.enumerateMoves(view({megacredits: 5, titanium: 5}, {}, {waitingFor: wf}), db).map((m: {key: string}) => m.key)).toEqual(['pass:Pass']);
    expect(protocol.enumerateMoves(view({}, {}, {waitingFor: {type: 'or', title: 'Select one option', options: []}}), db)).toEqual([]);
  });

  it('after two rejections walks the alternatives without repeating one', () => {
    const wf = {type: 'or', title: 'Select one option', options: [{type: 'space', title: 'Select space', spaces: ['05', '06']}, {type: 'option', title: 'Do nothing'}]};
    const p = new protocol.Policy({db, rng: () => 0});
    const tries: Array<{response: unknown; error: string}> = [];
    const seen: Array<string> = [];
    for (let i = 0; i < 5; i++) {
      const r = p.respond(view({}, {}, {waitingFor: wf}), tries);
      if (r === undefined) break;
      seen.push(JSON.stringify(r));
      tries.push({response: r, error: 'no'});
    }
    // Two tries of the policy's own (the same first choice twice), then every alternative once, declining first.
    expect(seen.slice(2)).toEqual([
      JSON.stringify({type: 'or', index: 1, response: {type: 'option'}}),
      JSON.stringify({type: 'or', index: 0, response: {type: 'space', spaceId: '06'}}),
    ]);
  });

  it('the dummy passes, and takes the first choices of its opening hand', () => {
    const d = new protocol.DummyPolicy({db});
    const menu = {type: 'or', title: 'Take your first action', options: [projectInput({cards: [{name: 'Bushes', calculatedCost: 10}]}), {type: 'option', title: 'Pass for this generation'}]};
    expect(d.respond(view({megacredits: 50}, {}, {waitingFor: menu}))).toEqual({type: 'or', index: 1, response: {type: 'option'}});
    const card = (title: string, names: Array<string>, min: number, max: number) => ({type: 'card', title, min, max, cards: names.map((name) => ({name}))});
    const initial = {type: 'initialCards', title: ' ', options: [card('Select corporation', ['A', 'B'], 1, 1), card('Select 2 Prelude cards', ['P', 'Q', 'R'], 2, 2), card('Select initial cards to buy', ['X', 'Y'], 0, 10)]};
    expect(d.respond(view({}, {}, {waitingFor: initial}))).toEqual({type: 'initialCards', responses: [{type: 'card', cards: ['A']}, {type: 'card', cards: ['P', 'Q']}, {type: 'card', cards: []}]});
  });

  for (const run of [
    {name: 'the first generation is not the last', me: {megacredits: 40}, game: {}, expected: {steps: 42, lastGen: false, gensLeft: 10}},
    // One ocean left and 40 M€: two projects at 17 are within reach, so this generation ends the game.
    {name: 'one step left and the money for it', me: {megacredits: 40}, game: {generation: 9, temperature: 8, oxygenLevel: 14, oceans: 8}, expected: {steps: 1, lastGen: true, gensLeft: 1}},
    // Two oceans left and exactly the 34 M€ that two projects at 17 take.
    {name: 'two steps left and exactly the money for two', me: {megacredits: 34}, game: {generation: 9, temperature: 8, oxygenLevel: 14, oceans: 7}, expected: {steps: 2, lastGen: true, gensLeft: 1}},
    // Six steps left, 8 heat (one step) and 20 M€ (one more): four short, and nobody else at the table.
    {name: 'six steps left and the means for two', me: {megacredits: 20, heat: 8}, game: {generation: 9, temperature: 2, oxygenLevel: 13, oceans: 7}, expected: {steps: 6, lastGen: false, gensLeft: 2}},
  ]) {
    it('clock: ' + run.name, () => {
      const s = simple.situation(view(run.me, run.game));
      expect({steps: s.steps, lastGen: s.lastGen, gensLeft: s.gensLeft}).toEqual(run.expected);
    });
  }

  it('the simple policy puts a greenery beside its own city and a city beside greeneries', () => {
    const p = new simple.SimplePolicy({db});
    // Red city on 33 (touches 24 25 32 34 41 42); blue city on 50 (touches 42 43 49 51 56 57).
    const v = view({}, {spaces: spaces({'33': {tileType: 2, color: 'red'}, '50': {tileType: 2, color: 'blue'}, '10': {tileType: 0, color: 'blue'}, '11': {tileType: 0, color: 'blue'}})});
    expect(p.chooseSpace({type: 'space', title: 'Select space for greenery tile', spaces: ['05', '49', '42', '24']}, v)).toBe('24');
    // 42 touches both cities: one point for us, one handed to blue. 24 touches only ours.
    expect(p.chooseSpace({type: 'space', title: 'Select space for greenery tile', spaces: ['42', '24']}, v)).toBe('24');
    // 04 touches the greeneries on 10 and... 04's neighbours are 03 05 09 10; 05's are 04 06 10 11: two greeneries.
    expect(p.chooseSpace({type: 'space', title: 'Select space for city tile', spaces: ['60', '04', '05']}, v)).toBe('05');
  });

  it('the simple policy plays a card worth more than it costs and passes when nothing is', () => {
    const p = new simple.SimplePolicy({db});
    const menu = (cards: Array<unknown>) => ({type: 'or', title: 'Take your first action', options: [projectInput({cards}), {type: 'option', title: 'Pass for this generation'}]});
    // Generation 1: ten generations left, any green card earns its cost back.
    const early = view({megacredits: 30}, {}, {waitingFor: menu([{name: 'Bushes', calculatedCost: 10}])});
    expect(p.respond(early)).toEqual({type: 'or', index: 0, response: {type: 'projectCard', card: 'Bushes', payment: pay({megacredits: 10})}});
    // Last generation (nothing left to terraform): a production card is worth nothing, 2 VP for 8 is.
    const end = {generation: 9, temperature: 8, oxygenLevel: 14, oceans: 9};
    expect(p.respond(view({megacredits: 30}, end, {waitingFor: menu([{name: 'Bushes', calculatedCost: 10}])}))).toEqual({type: 'or', index: 1, response: {type: 'option'}});
    expect(p.respond(view({megacredits: 30}, end, {waitingFor: menu([{name: 'Bushes', calculatedCost: 10}, {name: 'Colonizer Training Camp', calculatedCost: 8}])})))
      .toEqual({type: 'or', index: 0, response: {type: 'projectCard', card: 'Colonizer Training Camp', payment: pay({megacredits: 8})}});
  });

  it('the advised policy falls back to the simple one, and counts it, when the modules are missing', () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'no-advice-'));
    const a = new advised.AdvisedPolicy({db, scripts: empty}), s = new simple.SimplePolicy({db, weights: {buyMargin: 0, playMargin: 0}});
    const v = view({megacredits: 30}, {spaces: spaces({'33': {tileType: 2, color: 'red'}})});
    expect(a.cardWorth('Bushes', v)).toBe(s.cardWorth('Bushes', v));
    expect(a.chooseSpace({type: 'space', title: 'Select space for greenery tile', spaces: ['05', '24']}, v)).toBe('24');
    expect(a.counts['advised:value']).toBeUndefined();
    expect(a.counts['fallback:value']).toBeGreaterThan(0);
    expect(a.counts['fallback:place']).toBeGreaterThan(0);
    expect(Object.keys(a.reasons).sort()).toEqual(['endgame: missing', 'place: missing', 'value: missing']);
  });

  it('value weights belong to one bot: a second bot and the shared module do not see them', () => {
    const shared = advised.loadAdvisor('value').mod;
    const before = shared.WEIGHTS.vpEnd;
    const a = new advised.AdvisedPolicy({db, weights: {value: {vpEnd: before * 2}}}), b = new advised.AdvisedPolicy({db});
    expect(a.A.value.mod.WEIGHTS.vpEnd).toBe(before * 2);
    expect(b.A.value.mod.WEIGHTS.vpEnd).toBe(before);
    expect(shared.WEIGHTS.vpEnd).toBe(before);
    expect(b.A.value.mod).toBe(shared);
    // The price of a point is what the weight sets, so the two bots price the same position differently.
    const v = view({megacredits: 30});
    expect(a.sit(v).V.vp).toBeCloseTo(2 * b.sit(v).V.vp, 6);
  });

  it('turns the first step of an endgame plan into the menu move, with its space, colony and cards', () => {
    const a = new advised.AdvisedPolicy({db});
    const move = (kind: string, name: string, extra: Record<string, unknown> = {}) => ({kind, name, key: `${kind}:${name}`, cost: 0, index: 0, response: {type: 'or', index: 0, response: {type: 'option'}}, ...extra});
    const moves = [move('standardProject', 'Asteroid:SP'), move('standardProject', 'Greenery'), move('buildColony', 'Build Colony'), move('play', 'Great Dam:promo'),
      move('trade', 'Luna', {fee: 'Pay 3 energy'}), move('trade', 'Luna', {fee: 'Pay 9 M€', key: 'trade:Luna:Pay 9 M€'}), move('greenery', 'Convert plants', {spaces: ['21', '22']}),
      move('sell', 'Sell patents', {cards: ['Bushes', 'Comet']}), move('pass', 'Pass')];
    const v = view();
    expect(a.moveFromPlan([{id: 'sp:asteroid', what: 'standard project asteroid'}], moves, v).key).toBe('standardProject:Asteroid:SP');
    expect(a.moveFromPlan([{id: 'sp:greenery', what: 'standard project greenery', notes: ['greenery at 34 (+1 city)']}], moves, v).key).toBe('standardProject:Greenery');
    expect(a.hint.space).toBe('34');
    expect(a.moveFromPlan([{id: 'colony:Triton', what: 'build colony on Triton'}], moves, v).key).toBe('buildColony:Build Colony');
    expect(a.hint.colony).toBe('Triton');
    expect(a.moveFromPlan([{id: 'card:Great Dam:promo', what: 'play Great Dam:promo'}], moves, v).key).toBe('play:Great Dam:promo');
    expect(a.moveFromPlan([{id: 'trade:Luna:megacredits', what: 'trade with Luna (9 M€)'}], moves, v).key).toBe('trade:Luna:Pay 9 M€');
    expect(a.moveFromPlan([{id: 'conv:plants', what: 'convert 8 plants -> greenery', notes: ['greenery at 22']}], moves, v).response.response).toEqual({type: 'space', spaceId: '22'});
    expect(a.moveFromPlan([{id: 'sell', what: 'sell patents: Comet', cards: ['Comet', 'Not In Hand']}], moves, v).response.response).toEqual({type: 'card', cards: ['Comet']});
    // A step that is not on the menu is skipped for the next one; a plan with nothing on the menu gives no move.
    expect(a.moveFromPlan([{id: 'ms:Mayor', what: 'claim Mayor'}, {id: 'sp:asteroid', what: 'standard project asteroid'}], moves, v).key).toBe('standardProject:Asteroid:SP');
    expect(a.moveFromPlan([{id: 'ms:Mayor', what: 'claim Mayor'}], moves, v)).toBeUndefined();
  });

  it('trims a live game to its newest saves and removes a finished one, leaving other games alone', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'arena-disk-'));
    fs.mkdirSync(path.join(dir, 'history'));
    fs.mkdirSync(path.join(dir, 'completed'));
    // A directory on the machine's own disk is refused: games played there would fill it.
    expect(() => new arena.Disk(dir)).toThrow(/not on a capped volume/);
    const disk = new arena.Disk(dir, {allowUncapped: true});
    const save = (id: string, n: number) => fs.writeFileSync(path.join(dir, 'history', `${id}-${String(n).padStart(5, '0')}.json`), '{}');
    for (let n = 0; n < 10; n++) { save('gaaa', n); save('gbbb', n); }
    fs.writeFileSync(path.join(dir, 'gaaa.json'), '{}');
    fs.writeFileSync(path.join(dir, 'gbbb.json'), '{}');
    fs.writeFileSync(path.join(dir, 'completed', 'gaaa.json'), '{}');
    const left = () => fs.readdirSync(path.join(dir, 'history')).filter((f) => f.startsWith('gaaa-')).sort();
    disk.trim('gaaa', 3);
    expect(left()).toEqual(['gaaa-00007.json', 'gaaa-00008.json', 'gaaa-00009.json']);
    save('gaaa', 10);
    disk.trim('gaaa', 3);
    expect(left()).toEqual(['gaaa-00008.json', 'gaaa-00009.json', 'gaaa-00010.json']);
    expect(disk.remove('gaaa')).toBe(5);
    expect(left()).toEqual([]);
    expect(fs.existsSync(path.join(dir, 'gaaa.json'))).toBe(false);
    expect(fs.readdirSync(path.join(dir, 'history')).length).toBe(10);
    expect(fs.existsSync(path.join(dir, 'gbbb.json'))).toBe(true);
  });

  it('writes the steps left at the start of a generation on every view of that generation', () => {
    const clock = new protocol.GenerationStart();
    const at = (generation: number, temperature: number, oceans: number) => clock.stamp({game: {generation, temperature, oxygenLevel: 0, oceans}}).game.stepsAtGenerationStart;
    // 19 temperature steps + 14 oxygen + 9 oceans = 42 at the start.
    expect(at(1, -30, 0)).toBe(42);
    // Two steps closed during generation 1: the field still says what the generation started with.
    expect(at(1, -28, 1)).toBe(42);
    expect(at(2, -28, 1)).toBe(40);
    expect(at(2, -20, 3)).toBe(40);
    expect(at(1, -20, 3)).toBe(42);
  });

  it('scores a comparison per deal: the lead in VP averaged over the two seatings, whole deals only', () => {
    const game = (seed: number, x: Array<number>, y: Array<number>, extra: Record<string, unknown> = {}) => ({seed, phase: 'end', generations: 9,
      players: [...x.map((vp) => ({policy: 'advised:x', vp})), ...y.map((vp) => ({policy: 'advised:y', vp}))], ...extra});
    const r = tune.paired([
      game(1, [80, 70], [60, 70]), // x leads by 75 - 65 = 10
      game(1, [60, 60], [64, 60]), // and trails by 2 with the seats swapped: the deal scores 4
      game(2, [50, 50], [50, 56]), // -3
      game(2, [70, 72], [70, 70]), // +1: the deal scores -1
      game(3, [90, 90], [10, 10]), // only one seating finished: the deal is left out
      game(3, [90, 90], [10, 10], {stalled: {why: 'x'}}),
    ], 'advised:x', 'advised:y', 2);
    expect(r.leads).toEqual([4, -1]);
    expect(r.games).toBe(5);
    expect(r.failed).toBe(1);
  });

  for (const run of [
    {key: 'tempo', from: 11, direction: 1, step: 0.25, expected: 13.8}, // 13.75 to three figures
    {key: 'tempo', from: 11, direction: -1, step: 0.25, expected: 8.25},
    {key: 'value.vpEnd', from: 12, direction: -1, step: 0.15, expected: 10.2},
    {key: 'value.steelUse', from: 0.9, direction: 1, step: 0.25, expected: 1}, // a share stops at 1
    {key: 'value.steelUse', from: 1, direction: 1, step: 0.25, expected: undefined},
    {key: 'buyMargin', from: 0, direction: -1, step: 0.25, expected: -1.5}, // starts at 0: an absolute step
    {key: 'buyMargin', from: 1.5, direction: -1, step: 0.25, expected: 0},
    {key: 'buyMargin', from: 0, direction: 1, step: 0.125, expected: 0.75},
  ]) {
    it('one step of a weight ' + JSON.stringify(run), () => {
      expect(tune.moved(run.key, run.from, run.direction, run.step)).toBe(run.expected);
    });
  }

  it('turns a tuned vector into a weights file the advised policy reads, and orders the search', () => {
    expect(tune.toWeights({'tempo': 13.8, 'value.vpEnd': 15, 'value.tag.science': 2.5})).toEqual({tempo: 13.8, value: {vpEnd: 15, tag: {science: 2.5}}});
    expect(tune.toWeights({})).toEqual({});
    const a = new advised.AdvisedPolicy({db, weights: tune.toWeights({'tempo': 13.8, 'value.tag.science': 2.5})});
    expect(a.W.tempo).toBe(13.8);
    expect(a.A.value.mod.WEIGHTS.tag.science).toBe(2.5);
    expect(a.A.value.mod.WEIGHTS.tag.jovian).toBe(advised.loadAdvisor('value').mod.WEIGHTS.tag.jovian);
    const order = tune.searchOrder();
    expect(order.slice(0, 3).map((o: {key: string}) => o.key)).toEqual(['tempo', 'buyMargin', 'playMargin']);
    // The price of a point touches every card with points and every TR step: nothing in value.js moves more.
    expect(order[3].key).toBe('value.vpEnd');
    const influence = order.slice(3).map((o: {influence: number}) => o.influence);
    expect(influence).toEqual([...influence].sort((x, y) => y - x));
    expect(order.some((o: {key: string}) => /lastGenPrior|milestoneVp|milestoneCost/.test(o.key))).toBe(false);
  });

  it('ranks seats by points, then megacredits, and shares a full tie', () => {
    const players = [{vp: 70, mc: 5}, {vp: 80, mc: 0}, {vp: 70, mc: 9}, {vp: 60, mc: 3}, {vp: 60, mc: 3}];
    expect(arena.rank(players)).toEqual([3, 1, 2, 4.5, 4.5]);
  });
});
