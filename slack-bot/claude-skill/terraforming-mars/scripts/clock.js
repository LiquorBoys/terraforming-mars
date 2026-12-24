'use strict';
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

// How this table's games have actually ended, from the 14 games recorded between 2026-11-22 and 2026-12-20
// (4 and 5 players, lengths 7 to 12, median 8.5). Key: terraforming steps left (temperature + oxygen + oceans) at
// the START of a generation. Value: generations that remained, that one included. The table closes fast: the last
// three generations took a median of 9, 7 and 5 steps, and once took 16 in the final one.
const HISTORY = [
  {upTo: 4, left: 1, text: 'all 7 times, that generation was the last'},
  {upTo: 8, left: 1.2, text: '5 times in 6, that generation was the last'},
  {upTo: 12, left: 1.9, text: '8 times in 9 there was exactly one more generation after it; once it ended at once'},
  {upTo: 16, left: 2.25, text: 'of 8 times: 1 ended at once, 4 had one more generation, 3 had two more'},
  {upTo: 22, left: 3, text: 'all 5 times there were exactly two more generations after it'},
  {upTo: 28, left: 4.2, text: 'of 21 times, 15 had two or three more generations after it and 6 had more'},
];
const stepsLeft = (s) => Math.max(0, (8 - s.temperature) / 2) + Math.max(0, 14 - (s.oxygen ?? s.oxygenLevel)) + Math.max(0, 9 - s.oceans);
/**
 * Generations left in the game, the current one included, as this table's history has it. The history is keyed
 * on the steps left when a generation STARTED; steps closed during it do not bring the end nearer by this measure.
 *
 * The server reports the globals at each generation's end only once the game is over, so during a game the caller
 * must supply `game.stepsAtGenerationStart` (the driver records it the first time it sees a generation). Without
 * it the steps left right now are used, which reads too close to the end as a generation goes on; `exact` is
 * false then.
 */
function tableForecast(game) {
  const per = game.globalsPerGeneration || [];
  const known = game.stepsAtGenerationStart ?? (game.generation > 1 && per[game.generation - 2] ? stepsLeft(per[game.generation - 2]) : game.generation === 1 ? 42 : undefined);
  const atStart = known ?? stepsLeft(game);
  const row = HISTORY.find((h) => atStart <= h.upTo);
  // Above 28 steps the history is too spread for a table; a line fitted to the same games (error about one generation).
  const left = row ? row.left : Math.max(4, 3.57 + 0.116 * atStart - 0.382 * game.generation);
  return {stepsAtStart: atStart, exact: known !== undefined, left, lastGen: Math.round(game.generation + left - 1),
    text: row ? `with ${atStart} steps left at the start of a generation, ${row.text}` : `about ${left.toFixed(1)} generations left, this one included (fitted, give or take one)`};
}

function clock(T) {
  const v = T.v, g = v.game, me = v.thisPlayer.color;
  const left = {temperature: Math.max(0, (8 - g.temperature) / 2), oxygen: Math.max(0, 14 - g.oxygenLevel), oceans: Math.max(0, 9 - g.oceans)};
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
      if (o2Before > 6 && l.oxygen <= 6) l.temperature -= 1; // 8% oxygen bonus step
      if (tBefore > 4 && l.temperature <= 4) l.oceans -= 1; // 0°C ocean bonus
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
  L.push('  SP cash counts only in the closing gen. Production growth and our own plays are not modelled: err early.');
  const h = tableForecast(g);
  L.push(`THIS TABLE'S HISTORY (14 games): ${h.text}. Expect the last generation to be ${h.lastGen}.`);
  L.push('  When the two forecasts disagree, plan for the EARLIER one: the capacity forecast said "likely 10" at the start of the final generation of a 9-generation game.');
  return L.join('\n');
}

module.exports = {clock, tableForecast, stepsLeft};
