'use strict';
const path = require('path');
// Game-end forecast from CAPACITY (what each player can do to the global tracks), not from past pace.
// Per player: heat (+ energy, which turns into heat at production) -> temperature, plants -> greenery/oxygen, cash ->
// standard projects, blue-card global actions, hidden hand plays (assumed), WGT. Simulated gen by gen per track.

// Blue-card actions that move a global. rate = steps per gen (resource-cycling actions like "remove 2 microbes" = 0.5).
const ACTIONS = {
  'Aquifer Pumping': ['oceans', 1], 'Water Import From Europa': ['oceans', 1], 'Comet Aiming': ['oceans', 0.5],
  'Icy Impactors': ['oceans', 0.5], 'Directed Impactors': ['temperature', 0.5], 'Rotator Impacts': ['venus', 0.5],
  'GHG Producing Bacteria': ['temperature', 0.5], 'Palladin Shipping': ['temperature', 1],
  'Regolith Eaters': ['oxygen', 0.5], 'Ironworks': ['oxygen', 1], 'Steelworks': ['oxygen', 1], 'Ore Processor': ['oxygen', 1],
  'Water Splitting Plant': ['oxygen', 1], 'Voltagon': ['oxygen', 0.5], 'Robin Haulings': ['oxygen', 0.3],
  'Extractor Balloons': ['venus', 0.5], 'Forced Precipitation': ['venus', 0.5], 'Jet Stream Microscrappers': ['venus', 0.5],
  'World Government Advisor': ['any', 1], // prelude: 1 global step/gen, no TR (the only WG source in our games)
  'Thermophiles': ['venus', 0.5], 'Venus Magnetizer': ['venus', 1], 'Venus Shuttles': ['venus', 1], 'Cultivation of Venus': ['venus', 1],
};
const SP = {temperature: 14, oceans: 18, oxygen: 23}; // cheapest SP per step on each Mars track

/**
 * The top of each global track on this game's board, and where two of its bonuses sit: {temperature, oxygen,
 * oceans, venus, o2Bonus (the oxygen level that raises the temperature), venusTr}.
 *
 * The engine keys them on the board alone (src/common/boards/GlobalParameterMaximums.ts and
 * src/server/boards/GlobalParameterTracks.ts): the official Amazonis Planitia has longer tracks (14 C, 18%, 11
 * oceans, Venus 33%); every other board, the fan-made "Amazonis Planitia Fan" included, has the standard ones.
 * Every script reads the maxima here; nothing else may hard-code them.
 */
function maxima(game) {
  const board = String(game?.gameOptions?.boardName ?? '').toLowerCase(); // saved games from before 2026 carry lower-case names
  return board === 'amazonis planitia' ? {temperature: 14, oxygen: 18, oceans: 11, venus: 33, o2Bonus: 11, venusTr: 22} :
    {temperature: 8, oxygen: 14, oceans: 9, venus: 30, o2Bonus: 8, venusTr: 16};
}
/** Steps left on each Mars track: {temperature, oxygen, oceans}. `s` is a game, or one entry of `globalsPerGeneration`. */
const trackSteps = (s, max = maxima(s)) => ({temperature: Math.max(0, (max.temperature - s.temperature) / 2),
  oxygen: Math.max(0, max.oxygen - (s.oxygen ?? s.oxygenLevel)), oceans: Math.max(0, max.oceans - s.oceans)});
/**
 * Terraforming steps left (temperature, oxygen, oceans). `s` is a game, whose board gives the maxima, or anything
 * else with the three levels, for which `max` must be passed unless the board is a standard one.
 */
const stepsLeft = (s, max = maxima(s)) => { const l = trackSteps(s, max); return l.temperature + l.oxygen + l.oceans; };
/**
 * The pace model, fitted to this table's finished games by tools/fit-pace.mjs (references/pace-prior.json, which
 * holds the date, the games and the validation). Steps closed (temperature + oxygen + oceans) in generation g:
 *
 *   generation 1:   players x opening                 (preludes, mostly)
 *   generation g>1: theta x players x growth x (g - 1)  (each player's engine grows by about the same each generation)
 *
 * plus one a generation, after each generation but the last, when World Government Terraforming is on. theta is
 * this game's pace against the league's: 1 before any evidence, then the mean of a gamma prior (prior strength
 * `priorGames`) updated with the steps this game closed in generations 2 and on, whose spread around the mean is
 * `overdispersion` times a count's. The game ends in the first generation whose closing reaches the steps left.
 */
const PACE = require(path.join(__dirname, '..', 'references', 'pace-prior.json'));

// The normal distribution function (Abramowitz and Stegun 7.1.26, error under 2e-7).
function normalCdf(z) {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? (1 + erf) / 2 : (1 - erf) / 2;
}

/**
 * When the game ends, by the pace model: {dist, cdf, lastGen, expectedLastGen, pLast, low, high, phasesLeft, pace,
 * paceGens}. `dist[k]` is the chance that generation `generation + k` is the last (they sum to 1); `pLast` is
 * dist[0]; `lastGen` the median, `low` and `high` the 10th and 90th percentiles; `expectedLastGen` the mean, and
 * `phasesLeft` = expectedLastGen - generation, the production phases expected after this generation's.
 *
 * `s`: {players, generation, stepsAtStart (steps left when this generation started), starts (optional: steps left
 * at the start of earlier generations, {generation: steps}), wgt (World Government Terraforming on)}. `prior` is
 * the fitted model (references/pace-prior.json without it). With `stepsAtStart` at or below `prior.certainAt` this
 * generation is the last, as it was every time in the league.
 */
function paceForecast(s, prior = PACE) {
  const n = s.players, gen = s.generation, left = s.stepsAtStart, wgt = s.wgt ? 1 : 0, K = 20;
  // This game's evidence: the steps closed in each generation from 2 on whose start and end are both known.
  let O = 0, E = 0, paceGens = 0;
  for (const [k, at] of Object.entries(s.starts || {})) {
    const g = Number(k), next = s.starts[g + 1];
    if (g < 2 || g >= gen || next === undefined || !Number.isFinite(at) || !Number.isFinite(next)) continue;
    O += Math.max(0, at - next - wgt); E += n * prior.growth * (g - 1); paceGens++;
  }
  const a = prior.priorGames + O / prior.overdispersion, b = prior.priorGames + E / prior.overdispersion;
  const theta = a / b, thetaVar = a / (b * b);
  const cdf = [];
  if (left <= prior.certainAt) cdf.push(1);
  else {
    let mean = 0, scaled = 0;
    for (let k = 0; k < K; k++) {
      const g = gen + k;
      if (g === 1) mean += n * prior.opening;
      else { const m = n * prior.growth * (g - 1); mean += theta * m; scaled += m; }
      const sd = Math.sqrt(prior.overdispersion * mean + thetaVar * scaled * scaled);
      // Closed by the end of generation g, with the WGT steps of the generations before it; +0.5: steps are whole.
      const p = sd > 0 ? normalCdf((mean + wgt * k - left + 0.5) / sd) : Number(mean + wgt * k >= left);
      cdf.push(Math.max(p, cdf.length ? cdf[cdf.length - 1] : 0));
      if (cdf[k] > 0.9999) break;
    }
    cdf[cdf.length - 1] = 1; // the rest of the tail on the last generation looked at
  }
  const dist = cdf.map((c, k) => c - (k ? cdf[k - 1] : 0));
  const at = (q) => gen + cdf.findIndex((c) => c >= q - 1e-9);
  const expectedLastGen = gen + dist.reduce((t, p, k) => t + p * k, 0);
  return {dist, cdf, pLast: dist[0], lastGen: at(0.5), low: at(0.1), high: at(0.9), expectedLastGen,
    phasesLeft: expectedLastGen - gen, pace: theta, paceGens};
}

/** The winning score the league's games of this length had: {expected, sd, perGeneration} for a forecast `f`. */
const winningScore = (f, prior = PACE) => ({expected: prior.winnerVpPerGeneration * f.expectedLastGen, sd: prior.winnerVpSd,
  perGeneration: prior.winnerVpPerGeneration});

/**
 * When the game ends, from this table's pace (paceForecast) for a game in progress: everything paceForecast
 * returns, and {stepsAtStart, exact, players, playersAssumed, left, text}. `left` is the generations expected to
 * remain with this one included (expectedLastGen - generation + 1), so `left - 1` is the production phases
 * expected after this generation's; `lastGen` is the median last generation; `pLast` the chance this generation
 * is the last.
 *
 * `players` is their number, or the view's player list. Without it the league's usual number is assumed and
 * `playersAssumed` is true.
 *
 * The server reports the globals at each generation's end only once the game is over, so during a game the caller
 * must supply `game.stepsAtGenerationStart` (the driver records it the first time it sees a generation) and, for
 * this game's pace, `game.stepsByGenerationStart` ({generation: steps}, the driver's whole record). Without the
 * first the steps left right now are used, which reads too close to the end as a generation goes on; `exact` is
 * false then. Without the second the forecast is the league's pace alone.
 */
function tableForecast(game, players) {
  const per = game.globalsPerGeneration || [], max = maxima(game), gen = game.generation;
  const atOpening = stepsLeft({temperature: -30, oxygenLevel: 0, oceans: 0}, max); // 42, or 51 on Amazonis Planitia
  const starts = {1: atOpening};
  per.forEach((e, i) => { if (e && e.temperature !== undefined) starts[i + 2] = stepsLeft(e, max); });
  Object.assign(starts, game.stepsByGenerationStart || {});
  const known = game.stepsAtGenerationStart ?? starts[gen];
  const atStart = known ?? stepsLeft(game);
  const n = Array.isArray(players) ? players.length : players;
  const playersAssumed = !(n > 0);
  const N = playersAssumed ? PACE.usualPlayers : n;
  const f = paceForecast({players: N, generation: gen, stepsAtStart: atStart, starts, wgt: !!game.gameOptions?.solarPhaseOption});
  const pct = (p) => `${Math.round(100 * p)}%`;
  const shown = f.dist.map((p, k) => [gen + k, p]).filter(([, p]) => p >= 0.05);
  const text = atStart <= PACE.certainAt ?
    `with ${atStart} steps left at the start of a generation, ${PACE.certainText}` :
    `${N} players${playersAssumed ? ' (assumed)' : ''}, ${atStart} steps left at the start of generation ${gen}` +
    (f.paceGens ? `, closing at ${f.pace.toFixed(2)} times the league's pace over ${f.paceGens} generation(s)` : '') +
    `: the last generation will be ${shown.map(([g, p]) => `${g} ${pct(p)}`).join(', ')}; ` +
    `${f.phasesLeft.toFixed(1)} production phases expected after this one`;
  return {...f, stepsAtStart: atStart, exact: known !== undefined, players: N, playersAssumed, left: f.phasesLeft + 1, text};
}

function clock(T) {
  const v = T.v, g = v.game, me = v.thisPlayer.color;
  const max = maxima(g), left = trackSteps(g, max);
  // Steps left on a track at the moment its bonus fires: the oxygen level that raises the temperature, and 0 C, which places an ocean.
  const o2BonusAt = max.oxygen - max.o2Bonus, oceanBonusAt = max.temperature / 2;
  const wgt = !!g.gameOptions?.solarPhaseOption;
  // Stock is usable later this gen in drafting/research too (production already ran); only passed players are out, and only during the action phase.
  const actionPhase = ['action', 'drafting', 'research'].includes(g.phase);
  const passed = new Set(g.passedPlayers || []);
  const P = v.players.map((o) => {
    const acts = o.tableau.map((c) => [c.name, ACTIONS[c.name]]).filter(([, a]) => a);
    const flow = {heat: o.heatProduction + o.energyProduction, plants: o.plantProduction, cash: o.megacreditProduction + o.terraformRating};
    // Stock usable in the rest of THIS gen (0 if they already passed); next gens run on flow.
    const now = actionPhase && !(g.phase === 'action' && passed.has(o.color)) ? {heat: o.heat, plants: o.plants, cash: o.megacredits} : {heat: 0, plants: 0, cash: 0};
    return {o, acts, flow, now, hand: o.color === me ? 0 : (o.cardsInHandNbr ?? 0)};
  });
  const L = [];
  L.push(`CLOCK gen ${g.generation} ${g.phase}: steps left temp ${left.temperature} o2 ${left.oxygen} oceans ${left.oceans} = ${left.temperature + left.oxygen + left.oceans}` +
    `${wgt ? ' | WGT OPTION ON (+1 step/gen)' : ' | WGT option off'} | venus ${g.venusScaleLevel}% (not needed to end)`);
  L.push('capacity per player (this gen from stock | each later gen from production):');
  for (const p of P) {
    const s = (x) => `temp ${Math.floor(x.heat / 8)} o2 ${Math.floor(x.plants / 8)} SP-cash ${x.cash}`;
    L.push(`  ${p.o.name} (${p.o.color}${p.o.color === me ? ', us' : ''}): now ${s(p.now)} | per gen ${s(p.flow)}` +
      `${p.acts.length ? ' | actions ' + p.acts.map(([n, [k, r]]) => `${n}:${k}${r < 1 ? ' ' + r + '/gen' : ''}`).join(', ') : ''}` +
      `${p.hand ? ` | hand ${p.hand}` : ''}`);
  }
  // Simulate: each gen, heat/plants/actions/WGT + ~1 hidden hand step per opponent with cards. Cash never goes to
  // standard projects before the final gen (cards beat SPs until then); it only decides whether the table can CLOSE
  // what's left in a gen (share of the table's cash spent on the cheapest open SPs that gen).
  const sim = (cashShare) => {
    const l = {...left};
    const stock = P.map((p) => ({heat: p.now.heat, plants: p.now.plants})); // leftovers carry into the next gen
    for (let k = 0; k < 12; k++) {
      const first = k === 0;
      let heat = 0, plants = 0, cash = 0, hand = 0;
      const act = {temperature: 0, oxygen: 0, oceans: 0};
      P.forEach((p, i) => {
        const st = stock[i];
        if (!first) { st.heat += p.flow.heat; st.plants += p.flow.plants; }
        const h = Math.floor(st.heat / 8), q = Math.floor(st.plants / 8);
        heat += h; plants += q; st.heat -= 8 * h; st.plants -= 8 * q;
        cash += first ? p.now.cash : p.flow.cash;
        if (!first || (actionPhase && !passed.has(p.o.color))) {
          for (const [, [t, r]] of p.acts) if (act[t] !== undefined) act[t] += r; else if (t === 'any') hand += r;
          if (p.hand) hand += first ? 0.5 : 1;
        }
      });
      const o2Before = l.oxygen, tBefore = l.temperature;
      l.temperature -= heat + act.temperature; l.oxygen -= plants + act.oxygen; l.oceans -= act.oceans;
      if (o2Before > o2BonusAt && l.oxygen <= o2BonusAt) l.temperature -= 1; // oxygen bonus step (8%, or 11% on Amazonis Planitia)
      if (tBefore > oceanBonusAt && l.temperature <= oceanBonusAt) l.oceans -= 1; // 0°C ocean bonus
      if (wgt && !first) hand += 1;
      const order = () => Object.keys(l).filter((t) => l[t] > 0).sort((a, b) => SP[a] - SP[b]);
      for (; hand >= 1 && order().length; hand -= 1) { const t = Object.keys(l).sort((a, b) => l[b] - l[a])[0]; l[t] -= 1; }
      const closeCost = order().reduce((sum, t) => sum + Math.ceil(l[t]) * SP[t], 0);
      if (closeCost <= cash * cashShare) return g.generation + k;
    }
    return null;
  };
  const fmt = (x) => x ?? '>+12';
  const earliest = sim(1), likely = sim(0.5), slow = sim(0);
  L.push(`FORECAST last gen: earliest ${fmt(earliest)} (whole table's cash closes the rest with SPs that gen) | likely ${fmt(likely)}` +
    ` (half the table's cash: only players who gain from ending spend it) | slowest ${fmt(slow)} (no SPs at all)`);
  L.push('  SP cash counts only in the closing gen; production growth and our own plays are not modelled, so it runs late.');
  const h = tableForecast(g, v.players), w = winningScore(h), pct = (p) => `${Math.round(100 * p)}%`;
  L.push(`THIS TABLE'S HISTORY (pace of ${PACE.games} games): ${h.text}. Expect the last generation to be ${h.lastGen}` +
    ` (${h.low === h.high ? 'no other' : `${h.low} to ${h.high} 8 times in 10`}); chance this generation is the last: ${pct(h.pLast)}.`);
  L.push(`WINNING SCORE for that length: about ${Math.round(w.expected)} VP (the league's winners scored ${w.perGeneration.toFixed(1)} VP a generation of the game, give or take ${Math.round(w.sd)}` +
    `${h.low === h.high ? '' : `; ${Math.round(w.perGeneration * h.low)} if it ends in ${h.low}, ${Math.round(w.perGeneration * h.high)} in ${h.high}`}).`);
  // Production phases expected after generation h, for this generation and the next ones: E[max(0, last - h)].
  const after = (x) => h.dist.reduce((t, p, k) => t + p * Math.max(0, g.generation + k - x), 0);
  const flat = require('./value.js').WEIGHTS.flatGens;
  let cutoff;
  for (let x = g.generation; after(x) > flat; x++) cutoff = x;
  const shown = [...new Set([g.generation, cutoff, cutoff + 1].filter((x) => x >= g.generation))];
  L.push(`ENGINE CUTOFF: ${cutoff === undefined ? 'none left' : `generation ${cutoff}, the last with more than ${flat} production phases expected after it`}` +
    ` (production phases expected ${shown.map((x) => `after ${x}: ${after(x).toFixed(1)}`).join(', ')}).` +
    (cutoff === undefined ? ' Production and engine buys no longer pay back.' : ' Production and engine buys after it do not pay back.'));
  if (max.temperature !== maxima().temperature) L.push(`  This board's tracks are longer (${max.temperature}C, ${max.oxygen}%, ${max.oceans} oceans): ${stepsLeft({temperature: -30, oxygenLevel: 0, oceans: 0}, max)} steps from the opening, all counted above.`);
  const val = PACE.validation, cap = val.capacity;
  L.push(`  Plan on the history line, not the capacity one: left out of the fit, the history's last generation was off by ${val.leaveOneOut.all.maeNew.toFixed(2)} on average over ${val.leaveOneOut.all.starts} generation starts` +
    `${cap ? `; the capacity forecast's "likely" by ${cap.mae.toFixed(1)} over ${cap.starts} (${cap.bias >= 0 ? 'late' : 'early'} by ${Math.abs(cap.bias).toFixed(1)} on average, ${cap.games.join(' and ')})` : ''}.`);
  return L.join('\n');
}

module.exports = {clock, tableForecast, paceForecast, winningScore, stepsLeft, trackSteps, maxima, PACE};
