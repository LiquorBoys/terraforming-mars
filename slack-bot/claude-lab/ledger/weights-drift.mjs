#!/usr/bin/env node
// Prints, for every weight of value.js that can be read off the ledger, the current default beside the ledger's
// estimate, how many observations it rests on, and the value the evidence supports. For the weekly maintenance
// run: as games accumulate, a line marked DRIFT is a weight whose default has moved away from what was measured.
//
//   node build-ledger.mjs && node weights-drift.mjs [--value path/to/value.js] [--dir ledger dir] [--json]
//
// Without --value the weights come from the value.js the ledger was built with (lib.mjs). Exit status is 0
// whatever it finds; --json prints the same rows for a script to read.
//
// The supported value shrinks the measurement toward the default it would replace:
//   supported = default + w x (observed - default),  w = n / (n + k),  k = (sd of one observation / prior sd)^2
// with prior sd = 30% of the default (the defaults were reasoned estimates, good to about a third). A noisy
// quantity seen a few times barely moves; a steady one seen often replaces the default. `n` counts the units that
// vary independently: cards for card measures, players or games for table rates, never generation-slots.
// DRIFT marks a default more than DRIFT_SE standard errors of the measurement away from it, and at least 10%.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {V as LEDGER_V, cardOf} from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (name) => { const i = process.argv.indexOf(name); return i === -1 ? undefined : process.argv[i + 1]; };
const dir = arg('--dir') || HERE;
const W = (arg('--value') ? createRequire(import.meta.url)(path.resolve(arg('--value'))) : LEDGER_V).WEIGHTS;
const PRIOR_SD_SHARE = 0.3, DRIFT_SE = 2, DRIFT_MIN = 0.1;

const rows = fs.readFileSync(path.join(dir, 'ledger.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((r) => !r.unmatched && r.pred && !r.pred.error);
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'ledger.meta.json'), 'utf8'));
const games = meta.games;
const sum = (a) => a.reduce((s, x) => s + x, 0);
const mean = (a) => (a.length ? sum(a) / a.length : NaN);
const sd = (a) => { if (a.length < 2) return NaN; const mu = mean(a); return Math.sqrt(sum(a.map((x) => (x - mu) ** 2)) / (a.length - 1)); };
const PROJECT = new Set(['automated', 'active', 'event']);
const key = (r) => r.game.id + r.player.color;

/** One line of the table: `xs` are the independent observations of the quantity `current` is the default for. */
const out = [];
function line(weight, current, xs, unit, note = '', minPriorSd = 0, compareOnly = false) {
  const n = xs.length, observed = mean(xs), s = sd(xs);
  if (current === undefined || !n) { out.push({weight, current, observed, n, unit, note: note || 'no observations'}); return; }
  const k = Number.isFinite(s) ? (s / Math.max(1e-9, minPriorSd, PRIOR_SD_SHARE * Math.abs(current))) ** 2 : Infinity;
  const w = n / (n + k);
  const se = s / Math.sqrt(n);
  const drift = !compareOnly && Number.isFinite(se) && Math.abs(observed - current) > DRIFT_SE * se && Math.abs(observed - current) >= DRIFT_MIN * Math.abs(current);
  out.push({weight, current, observed, sd: s, se, n, unit, supported: compareOnly ? undefined : current + w * (observed - current), w, drift, note});
}
const pick = (o, ...keys) => keys.reduce((x, k) => (x === undefined || x === null ? undefined : x[k]), o);

// --- tiles: the placement bonus and ocean rebate logged with the tile, for cards placing exactly one ---------------
const one = (what) => rows.filter((r) => r.play.tiles.length === 1 && r.play.tiles[0].what === what && r.type !== 'corporation');
// Tharsis Republic pays its owner on each city with no card named in the log; those players' cities are left out.
const tharsis = new Set(rows.filter((r) => r.card === 'Tharsis Republic').map(key));
line('oceanBonus', W.oceanBonus, one('ocean tile').map((r) => r.tiles.bonusValue), 'cards placing one ocean');
line('cityBonus', W.cityBonus, one('city tile').filter((r) => !tharsis.has(key(r))).map((r) => r.tiles.bonusValue), 'cards placing one city');
line('greeneryBonus', W.greeneryBonus, one('greenery tile').map((r) => r.tiles.bonusValue), 'cards placing one greenery');
const special = rows.filter((r) => r.play.tiles.length === 1 && !['ocean tile', 'greenery tile', 'city tile'].includes(r.play.tiles[0].what) && r.type !== 'corporation');
line('specialTileBonus', W.specialTileBonus, special.map((r) => r.tiles.bonusValue), 'cards placing one special tile');

// --- city VP: greeneries next to a card-placed city on the final board, by phases left when it was placed ---------
const city = rows.filter((r) => r.tiles.cities === 1 && r.tiles.cityVpUnknown === 0 && r.play.tiles.some((t) => t.what === 'city tile' && /^\d+$/.test(t.space)));
const gensFull = W.cityVpGens ?? 4;
line(`cityVpEarly (${gensFull}+ phases left)`, W.cityVpEarly, city.filter((r) => r.gensAfter >= gensFull).map((r) => r.tiles.cityVp), 'cities placed by cards');
line('cityVpLate (last generation)', W.cityVpLate, city.filter((r) => r.gensAfter === 0).map((r) => r.tiles.cityVp), 'cities placed by cards');
for (const j of [1, 2, 3]) {
  const model = W.cityVpLate + (W.cityVpEarly - W.cityVpLate) * Math.min(1, j / gensFull);
  line(`city VP with ${j} phase${j > 1 ? 's' : ''} left (cityVpGens ${gensFull} gives this)`, model, city.filter((r) => r.gensAfter === j).map((r) => r.tiles.cityVp), 'cities placed by cards');
}

// --- cards played: project cards per player-generation, by phases left in that generation --------------------------
const seat = new Map();
for (const r of rows) {
  if (!seat.has(key(r))) seat.set(key(r), {game: r.game.id, L: r.gameLength, plays: [], all: Infinity});
  const p = seat.get(key(r));
  if (PROJECT.has(r.type)) p.plays.push(r.genPlayed);
  if ((cardOf(r.card)?.cardDiscount || []).length > 0) p.all = Math.min(p.all, r.type === 'corporation' || r.type === 'prelude' ? 0 : r.genPlayed);
}
const playsAt = (p, g) => p.plays.filter((x) => x === g).length;
const profile = W.cardsPlayedByPhasesLeft;
const last = profile ? profile.length - 1 : 6;
for (let left = 0; left <= last; left++) {
  // One observation per game: the table's mean for the generations with that many phases left.
  const perGame = games.map((g) => {
    const xs = [];
    for (const p of seat.values()) if (p.game === g.id) for (let gen = 1; gen <= p.L; gen++) if (Math.min(last, p.L - gen) === left) xs.push(playsAt(p, gen));
    return mean(xs);
  }).filter(Number.isFinite);
  line(`cardsPlayed with ${left}${left === last ? '+' : ''} phases left`, profile ? profile[left] : W.cardsPlayedPerGen, perGame, 'games (table mean)',
    profile ? '' : 'the model has one figure for every generation (cardsPlayedPerGen)');
}
{
  // Holders of a card discount (on every card or on a tag) against everyone else at the same point of the game:
  // one ratio per holder.
  const base = {};
  for (const p of seat.values()) for (let gen = 1; gen <= p.L; gen++) if (!(gen > p.all)) (base[Math.min(6, p.L - gen)] = base[Math.min(6, p.L - gen)] || []).push(playsAt(p, gen));
  const ratios = [];
  for (const p of seat.values()) {
    let got = 0, expected = 0;
    for (let gen = Math.max(1, p.all + 1); gen <= p.L; gen++) { got += playsAt(p, gen); expected += mean(base[Math.min(6, p.L - gen)]); }
    if (expected > 0) ratios.push(got / expected);
  }
  line('discountHolderBoost', W.discountHolderBoost ?? 1, ratios, 'players holding a card discount',
    W.discountHolderBoost === undefined ? 'the model has no such weight (1 = none)' : 'cards they played against others at the same phases left; partly who they are, not the discount');
}

// --- actions: generations with a use, by kind of action and by whether a use costs a standard resource -------------
// Declarative actions only (the card's `action` in the effects data): a hand-written action has no kind on record.
const STANDARD = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'];
const act = rows.filter((r) => r.action);
const declared = act.filter((r) => cardOf(r.card)?.action);
const optionsOf = (r) => { const a = cardOf(r.card).action; return a.or || [a]; };
const kindOf = (r) => (r.classes.includes('accumulator') ? 'vpResource' : /"global"|"tr"|"oceans"/.test(JSON.stringify(cardOf(r.card).action)) ? 'track' : 'other');
const costOf = (r) => (optionsOf(r).some((o) => o.spend && STANDARD.some((u) => o.spend[u])) ? 'paid' : 'free');
const laterRate = (rs) => rs.filter((r) => r.action.laterGenerations > 0).map((r) => r.action.laterGenerationsUsed / r.action.laterGenerations);
const later = (kind, cost) => (W.actionUseLater ? W.actionUseLater[kind]?.[cost] : W.actionUseProb);
const first = (cost) => (typeof W.actionUseFirstGen === 'object' ? W.actionUseFirstGen[cost] : W.actionUseFirstGen ?? 1);
const LABEL = {vpResource: 'adds a VP resource to its own card', track: 'raises a track or TR', other: 'everything else'};
for (const kind of ['vpResource', 'track', 'other']) for (const cost of ['free', 'paid']) {
  line(`actionUseLater.${kind}.${cost}`, later(kind, cost), laterRate(declared.filter((r) => kindOf(r) === kind && costOf(r) === cost)), 'action cards with a later generation',
    `${LABEL[kind]}, ${cost === 'paid' ? 'some option spends a standard resource' : 'no option spends a standard resource'}; share of later generations used, one figure per card`);
}
for (const cost of ['free', 'paid']) {
  line(`actionUseFirstGen.${cost}`, first(cost), declared.filter((r) => costOf(r) === cost).map((r) => (r.action.usedWhenPlayed ? 1 : 0)), 'action cards', 'used in the generation it was played');
}
line('actionUseProb (any action, later generations)', W.actionUseProb, laterRate(act), 'action cards with a later generation', 'the one-figure summary; hand-written actions included');
{
  const claude = new Set(games.filter((g) => g.claudeSeat).map((g) => g.id + g.claudeSeat));
  line('  (the same, without the Claude seat)', W.actionUseProb, laterRate(act.filter((r) => !claude.has(key(r)))), 'action cards with a later generation', 'for comparison only', 0, true);
  line('  (the same, the Claude seat alone)', W.actionUseProb, laterRate(act.filter((r) => claude.has(key(r)))), 'action cards with a later generation', 'for comparison only', 0, true);
}

// --- resources a converter receives from outside its own play and action ------------------------------------------
// Cards that hold a resource, score nothing for it and have an option spending it (Extractor Balloons, GHG Producing
// Bacteria): what was spent or left at the end beyond what the card's own play and action added, per generation
// in play. It came from other cards and from colonies; the model prices none of it for the converter otherwise.
{
  const converters = rows.filter((r) => { const c = cardOf(r.card); return c?.resourceType && c.action && !c.victoryPoints?.resourcesHere && (c.action.or || [c.action]).some((o) => o.spend?.resourcesHere); });
  for (const type of ['Floater', 'Microbe']) {
    const xs = converters.filter((r) => cardOf(r.card).resourceType === type)
      .map((r) => Math.max(0, (r.action?.resourcesSpent || 0) + r.resourcesAtEnd - (r.play.addedHere || 0) - (r.action?.resourcesAdded || 0)) / (r.gensAfter + 1));
    // The weight is HALF the inflow by design (the card that delivers a resource is priced for it too), so the
    // observations are halved before they are compared with it.
    line(`converterInflowPerGen.${type}`, W.converterInflowPerGen?.[type] ?? 0, xs.map((x) => x / 2), 'converter cards',
      W.converterInflowPerGen ? 'half the measured inflow, as the weight is defined' : 'the model has no such weight (0 = none); half the measured inflow', 0.1);
  }
}

// --- table rates: one observation per game --------------------------------------------------------------------------
const perPG = (f) => games.map((g) => f(g) / (g.players * g.generations));
line('tradesPerGen', W.tradesPerGen, perPG((g) => g.trades), 'games', 'trades per player-generation; the weight is per fleet, and fleets are not in the log');
line('citiesPerGenPerPlayer', W.citiesPerGenPerPlayer, perPG((g) => g.citiesPlaced), 'games');
line('coloniesPerGenPerPlayer', W.coloniesPerGenPerPlayer, perPG((g) => g.coloniesBuilt), 'games');
line('venusStepsPerGen', W.venusStepsPerGen, games.map((g) => g.globalsPerGeneration[g.globalsPerGeneration.length - 1].venus / 2 / g.generations), 'games');
{
  // Share of the game still to come when temperature reached its maximum: (generations after the one it closed
  // in) / (generations played). The maximum is the value the game ended on (one board runs to +14).
  const shares = games.map((g) => {
    const per = g.globalsPerGeneration, top = per[per.length - 1].temperature;
    const closed = per.findIndex((x) => x.temperature >= top) + 1;
    return (g.generations - closed) / g.generations;
  });
  line('tempClosesEarly', W.tempClosesEarly, shares, 'games', 'share of the game left when temperature closed; also in claude-lab/priors/PRIORS.md section 9');
}
{
  // tagAffinity cannot be read off the ledger. The table-parameters job measures an upper bound on it: tags held
  // by players with a payoff on that tag over what a random draw of their cards would hold (priors.json).
  let range;
  try {
    const priors = JSON.parse(fs.readFileSync(path.join(HERE, '..', 'priors', 'priors.json'), 'utf8'));
    const ratios = Object.values(priors.tagsAtEnd).map((t) => t.all).filter((t) => t?.payoff?.n >= 10 && t.all?.prior?.value > 0).map((t) => t.payoff.value / t.all.prior.value);
    if (ratios.length) range = ratios;
  } catch { /* the priors job has not been run here */ }
  if (range) line('tagAffinity (upper bound, by tag)', W.tagAffinity, range, 'tags with 10+ payoff holders', 'claude-lab/priors: holders of any payoff on a tag over the deck-random count; who they are as much as what the discount does', 0, true);
}
line('lastGenPrior (4 and 5 players)', pick(W, 'lastGenPrior', 4), games.map((g) => g.generations), 'games', 'only neutralContext reads it; a real view uses clock.js');

// --- hand ratings (card-overrides.json): cards with at least three plays --------------------------------------------
// Cards whose every effect leaves a line in the log, so that "realized" is the card and not a lower bound: the
// VP of a trigger-fed host, M€ and cards the log names the card for, production and tiles gained in its block.
// Decided by reading each card; a card not listed is a lower bound.
// Cards whose log misses a COST, so that "realized" overstates them and a LOW mark means nothing.
const MISSES_A_COST = {'Sponsored Academies': 'the card every opponent draws', 'Established Methods': 'the two standard projects it must be spent on',
  'Kaguya Tech': 'the greenery it turns into the city'};
const COMPLETE = new Set(['Red Ships', 'Hospitals', 'Public Plans', 'Mining Rights', 'Mining Area', 'Robotic Workforce', 'Standard Technology',
  'Insulation', 'Venus Orbital Survey', 'Pets', 'Venusian Animals', 'Decomposers', 'Urbanized Area', 'Mars University', 'Olympus Conference',
  'Optimal Aerobraking', 'Mars Nomads', 'Community Services', 'Great Dam:promo']);
const rated = {};
for (const r of rows.filter((r) => r.pred.parts.rated !== undefined)) (rated[r.card] = rated[r.card] || []).push(r);
const ratings = Object.entries(rated).filter(([, rs]) => rs.length >= 3).map(([card, rs]) => {
  const gaps = rs.map((r) => r.real.total - r.pred.comparable);
  const predicted = mean(rs.map((r) => r.pred.comparable)), s = sd(gaps), priorSd = Math.max(5, PRIOR_SD_SHARE * Math.abs(predicted));
  const w = rs.length / (rs.length + (s / priorSd) ** 2);
  return {card, plays: rs.length, phasesLeft: mean(rs.map((r) => r.gensAfter)), predicted, realized: mean(rs.map((r) => r.real.total)), gap: mean(gaps), se: s / Math.sqrt(rs.length),
    complete: COMPLETE.has(card), supported: COMPLETE.has(card) ? predicted + w * mean(gaps) : undefined, w,
    parts: [...new Set(rs.flatMap((r) => Object.keys(r.real.parts)))].join(' ')};
}).sort((a, b) => a.gap - b.gap);

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({builtFrom: meta.builtFrom, games: games.length, rows: rows.length, weights: out, ratings}, null, 1));
} else {
  const f = (x, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : 'n/a');
  console.log(`Weights of value.js against the ledger: ${rows.length} card rows from ${games.length} games (${meta.builtFrom}).`);
  console.log(`supported = default + n/(n+k) x (observed - default), k = (sd / ${PRIOR_SD_SHARE} x default)^2. DRIFT: default off by more than ${DRIFT_SE} s.e. and ${100 * DRIFT_MIN}%.\n`);
  console.log(`${'weight'.padEnd(52)} ${'default'.padStart(7)} ${'observed'.padStart(8)} ${'s.e.'.padStart(6)} ${'n'.padStart(4)}  ${'supported'.padStart(9)}        rests on`);
  for (const x of out) {
    console.log(`${x.weight.padEnd(52)} ${f(x.current).padStart(7)} ${f(x.observed).padStart(8)} ${f(x.se).padStart(6)} ${String(x.n).padStart(4)}  ${f(x.supported).padStart(9)} ${x.drift ? 'DRIFT' : '     '}  ${x.unit}${x.note ? ` (${x.note})` : ''}`);
  }
  console.log('\nHand ratings with at least three plays (M€ at the time of play). "whole" = every effect of the card is in the log, so');
  console.log('realized is the card and a supported rating is given; otherwise realized is a lower bound, and only a rating BELOW it is');
  console.log('refuted. LOW: the rating is under what was realized by more than 2 s.e. and 3 M€; HIGH: over, for a whole card.\n');
  console.log(`${'card'.padEnd(34)} plays  left  rated-as  realized    gap ± s.e.   supported              realized parts`);
  for (const x of ratings) {
    // A rating above a lower bound is not refuted; only a whole card can be rated too high.
    const off = Math.abs(x.gap) > 2 * x.se && Math.abs(x.gap) >= 3;
    const mark = off && x.gap > 0 ? 'LOW ' : off && x.complete ? 'HIGH' : '    ';
    console.log(`${x.card.padEnd(34)} ${String(x.plays).padStart(5)} ${f(x.phasesLeft, 1).padStart(5)} ${f(x.predicted, 1).padStart(9)} ${f(x.realized, 1).padStart(9)} ${((x.gap >= 0 ? '+' : '') + f(x.gap, 1)).padStart(6)} ± ${f(x.se, 1).padEnd(5)} ${(x.complete ? f(x.supported, 1) : '').padStart(9)}  ${mark} ${x.complete ? 'whole ' : 'bound '} ${x.parts}${MISSES_A_COST[x.card] ? ` (not a bound: the log misses ${MISSES_A_COST[x.card]})` : ''}`);
  }
}
