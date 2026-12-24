'use strict';
// Rebuilds a player-view fragment for the start of Claude's last generation in a recorded game.
// The raw view was never stored, so it is assembled from: the driver's `brief` lines in the transcript (resources,
// tags, hand, rivals, awards, colonies: copied verbatim into SPECS below), and the league record's final state
// rewound over the last generation's log (board tiles, tableau, card resources).
// Usage: node fixture.js <slug> [out.json]     (slugs: see SPECS)
const fs = require('fs'), path = require('path');
// The recorded games (league records and transcripts) are kept outside the repo.
const GAMES = process.env.TM_LAB_GAMES || path.join(require('os').homedir(), 'tm-claude-spike', 'lab', 'games');

const TRADE = {Luna: [1, 2, 4, 7, 10, 13, 17], Ceres: [1, 2, 3, 4, 6, 8, 10], Io: [2, 3, 4, 6, 8, 10, 13], Ganymede: [0, 1, 2, 3, 4, 5, 6],
  Triton: [0, 1, 1, 2, 3, 4, 5], Miranda: [0, 1, 1, 2, 2, 3, 3], Titan: [0, 1, 1, 2, 3, 3, 4], Enceladus: [0, 1, 2, 3, 4, 4, 5]};

const SPECS = {
  // transcript run-001 #160 (header, resources, tags at the first action of gen 9), #151 (rivals, awards, colonies)
  'dense-plasma-source': {
    header: 'GEN 9 phase action | temp -8C o2 12% oceans 4/9 venus 30%',
    me: ['ME Claude (orange) TR 34 VP 63 (TR 34 ms 0 aw 2 green 2 city 2 cards 23)',
      '  MC 42(+14) St 9(+3) Ti 4(+4) Pl 5(+2) En 0(+0) He 11(+4) | steel worth 2 ti worth 3 | cities 2 colonies 0 fleet 1 trades 0',
      '  tags: building8 space5 science2 power2 earth2 jovian7 venus2 plant1 city1 event4'],
    hand: [['Imported Hydrogen', 16], ['Tundra Farming', 16], ['Atalanta Planitia Lab', 10], ['Large Convoy', 36], ['GHG Producing Bacteria', 8]],
    // Rival lines are verbatim from the drafting-phase brief (#151), except blue's plants: 7 there, then per the log
    // +5 while playing Bushes, -8 for the greenery it placed before our first action, +1 from that tile = 5 (derived).
    opp: ['OPP DJ Johnlen (blue) TR 34', '  MC 47(+8) St 2(+1) Ti 0(+0) Pl 5(+4) En 5(+5) He 16(+11) | hand 9 | cities 2 colonies 0',
      'OPP Charlatan (black) TR 31', '  MC 40(+9) St 1(+0) Ti 0(+0) Pl 7(+2) En 1(+1) He 1(+1) | hand 11 | cities 2 colonies 2',
      'OPP The ethicist (yellow) TR 26', '  MC 65(+36) St 0(+0) Ti 4(+4) Pl 0(+0) En 7(+7) He 1(+0) | hand 13 | cities 4 colonies 1'],
    awards: 'Venuphile {blue:0 black:9 orange:2 yellow:2}; Estate Dealer {blue:1 black:3 orange:1 yellow:0}; A. Manufacturer {blue:7 black:18 orange:5 yellow:8}; Warmonger {blue:1 black:1 orange:1 yellow:1}; Constructor {blue:2 black:4 orange:2 yellow:5}; Thermalist FUNDED by blue {blue:32 black:3 orange:15 yellow:8}',
    milestones: 'Builder {}; Planner CLAIMED by black; Tactician CLAIMED by yellow; C. Forester CLAIMED by blue; Gardener {}; Gambler {}',
    colonies: ['Ceres - trade steel 2', 'Europa yellow trade prod en', 'Io - trade heat 8', 'Luna black trade MC 4', 'Miranda - trade animals 1', 'Pluto black trade cards 3'],
  },
  // transcript run-001 #231: full brief with the action menu at the first action of gen 9
  'rarefied-neutron-signal': {
    header: 'GEN 9 phase action | temp -2C o2 14% oceans 9/9 venus 16%',
    me: ['ME Claude (orange) TR 31 VP 57 (TR 31 ms 0 aw 5 green 4 city 7 cards 10)',
      '  MC 46(+13) St 2(+2) Ti 0(+0) Pl 7(+3) En 0(+0) He 5(+0) | steel worth 2 ti worth 3 | cities 3 colonies 1 fleet 2 trades 0',
      '  tags: building12 space4 science1 power3 earth1 jovian2 plant2 microbe1 animal2 city2 event1'],
    hand: [['Earth Catapult', 23]],
    opp: ['OPP The ethicist (yellow) TR 41', '  MC 99(+40) St 0(+0) Ti 1(+1) Pl 7(+4) En 6(+9) He 3(+1) | hand 8 | cities 3 colonies 1',
      'OPP DJ Johnlen (blue) TR 33', '  MC 46(+15) St 2(+2) Ti 2(+2) Pl 10(+7) En 8(+8) He 17(+3) | hand 13 | cities 2 colonies 0',
      'OPP Charlatan (black) TR 24', '  MC 39(+17) St 2(+1) Ti 6(+5) Pl 6(+3) En 6(+6) He 1(+0) | hand 6 | cities 3 colonies 2'],
    awards: 'Cosmic Settler {black:0 yellow:1 orange:0 blue:0}; Contractor {black:8 yellow:5 orange:12 blue:9}; Urbanist FUNDED by orange {black:4 yellow:4 orange:7 blue:2}; Promoter {black:0 yellow:2 orange:1 blue:4}; Warmonger {black:1 yellow:0 orange:0 blue:0}; Visionary {black:6 yellow:8 orange:1 blue:13}',
    milestones: 'V. Electrician CLAIMED by blue; Tropicalist CLAIMED by black; Generalist {}; T. Spacefarer {}; Agronomist {}; Terran CLAIMED by yellow',
    colonies: ['Ceres black trade steel 3', 'Enceladus INACTIVE - trade microbes 1', 'Ganymede - trade plants 1', 'Luna yellow/black/orange trade MC 7', 'Miranda - trade animals 3', 'Triton - trade ti 1'],
    resources: {'Ecological Zone': 3, 'Penguins': 2},
    menu: {actions: ['Aquifer Pumping', 'Rotator Impacts', 'Penguins'], playable: ['Earth Catapult'], fee: 'Pay 9 M€', tradeable: ['Ceres', 'Ganymede', 'Luna', 'Miranda', 'Triton']},
  },
  // transcript run-001 #263 (header, resources, tags at the first action of gen 10); hand from #253, #262, #268, #271.
  // No rival lines were printed at that point: rivals keep their final-state rows with heat and plants set to 0,
  // and colony tracks are unknown, so trades are switched off (Claude made none).
  'silent-quartz-unit': {
    header: 'GEN 10 phase action | temp 8C o2 6% oceans 9/9 venus 30%',
    me: ['ME Claude (orange) TR 30 VP 61 (TR 30 ms 0 aw 7 green 3 city 4 cards 17)',
      '  MC 56(+29) St 0(+0) Ti 1(+1) Pl 8(+4) En 1(+1) He 7(+2) | steel worth 2 ti worth 3 | cities 5 colonies 2 fleet 1 trades 0',
      '  tags: building10 space1 science5 power2 earth4 venus2 plant5 microbe4 animal1 city5 event6'],
    hand: [['Zeppelins', 12], ['Venus Trade Hub', 11], ['Omnicourt', 10], ['Ganymede Colony', 19], ['Quantum Extractor', 12], ['Bio Printing Facility', 6],
      ['Giant Solar Shade', 26], ['Mangrove', 11], ['Quantum Communications', 7], ['Lagrange Observatory', 8], ['Symbiotic Fungus', 3]],
    noRivalStock: true, noTrades: true,
  },
};

const num = (s) => Number(String(s).replace(/^\+/, ''));
function stock(line) {
  const o = {};
  for (const [label, key, prod] of [['MC', 'megacredits', 'megacreditProduction'], ['St', 'steel', 'steelProduction'], ['Ti', 'titanium', 'titaniumProduction'],
    ['Pl', 'plants', 'plantProduction'], ['En', 'energy', 'energyProduction'], ['He', 'heat', 'heatProduction']]) {
    const m = line.match(new RegExp(`${label} (-?\\d+)\\((\\+?-?\\d+)\\)`));
    if (m) { o[key] = num(m[1]); o[prod] = num(m[2]); }
  }
  for (const [re, key] of [[/cities (\d+)/, 'citiesCount'], [/colonies (\d+)/, 'coloniesCount'], [/fleet (\d+)/, 'fleetSize'], [/trades (\d+)/, 'tradesThisGeneration'],
    [/hand (\d+)/, 'cardsInHandNbr'], [/steel worth (\d+)/, 'steelValue'], [/ti worth (\d+)/, 'titaniumValue']]) {
    const m = line.match(re);
    if (m) o[key] = Number(m[1]);
  }
  return o;
}
const scores = (s) => [...s.matchAll(/(\w+):(-?\d+)(!?)/g)].map((m) => ({color: m[1], score: Number(m[2]), claimable: m[3] === '!'}));

function buildView(slug) {
  const spec = SPECS[slug];
  const league = JSON.parse(fs.readFileSync(path.join(GAMES, slug, `league-${slug}.json`), 'utf8'));
  const final = league.final, log = league.log[league.log.length - 1].map((l) => l.message.replace(/\$\{(\d+)\}/g, (_, i) => (l.data[i] ? l.data[i].value : '')));
  const h = spec.header.match(/GEN (\d+) phase (\w+) \| temp (-?\d+)C o2 (\d+)% oceans (\d+)\/\d+ venus (\d+)%/);
  const meColor = spec.me[0].match(/\((\w+)\)/)[1];
  // Everything from our first action of the generation on is undone.
  const first = log.findIndex((l) => l.startsWith(`${meColor} `) && !/ bought | drafted |First player/.test(l));
  const later = log.slice(first);
  const undone = new Set(later.map((l) => (l.match(/placed .* tile at (\d+)/) || [])[1]).filter(Boolean));
  const spaces = final.game.spaces.map((s) => { if (!undone.has(s.id)) return s; const {tileType, color, ...rest} = s; return rest; });
  const played = new Set(later.map((l) => (l.match(new RegExp(`^${meColor} played (.+?) \\[`)) || [])[1]).filter(Boolean));
  const fin = final.players.find((p) => p.color === meColor);
  const delta = {};
  for (const l of later) {
    let m = l.match(new RegExp(`^${meColor} added (\\d+)\\w+ to (.+)$`));
    if (m) delta[m[2]] = (delta[m[2]] || 0) - Number(m[1]);
    m = l.match(new RegExp(`removed (\\d+)\\w+ from ${meColor}'s (.+)$`));
    if (m) delta[m[2]] = (delta[m[2]] || 0) + Number(m[1]);
  }
  const tableau = fin.tableau.filter((c) => !played.has(c.name)).map((c) => ({name: c.name, resources: (spec.resources && spec.resources[c.name]) ?? Math.max(0, (c.resources || 0) + (delta[c.name] || 0))}));
  const tags = Object.fromEntries([...spec.me[2].matchAll(/([a-z]+)(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  const thisPlayer = {...fin, ...stock(spec.me[1]), tags, tableau, terraformRating: Number(spec.me[0].match(/TR (\d+)/)[1]), actionsThisGeneration: [], actionsTakenThisRound: 0, isActive: true};
  if (spec.noTrades) thisPlayer.tradesThisGeneration = thisPlayer.fleetSize;
  const players = final.players.map((p) => {
    if (p.color === meColor) return thisPlayer;
    const i = (spec.opp || []).findIndex((l) => l.startsWith('OPP') && l.includes(`(${p.color})`));
    if (i >= 0) return {...p, ...stock(spec.opp[i + 1]), terraformRating: Number(spec.opp[i].match(/TR (\d+)/)[1])};
    return spec.noRivalStock ? {...p, heat: 0, plants: 0} : p;
  });
  const fundedLate = new Set(later.map((l) => (l.match(/funded (.+) award/) || [])[1]).filter(Boolean));
  const claimedLate = new Set(later.map((l) => (l.match(/claimed (.+) milestone/) || [])[1]).filter(Boolean));
  const strip = (x) => { const {color, playerName, ...rest} = x; return rest; };
  let awards = final.game.awards.map((a) => (fundedLate.has(a.name) ? strip(a) : a));
  let milestones = final.game.milestones.map((m) => (claimedLate.has(m.name) ? strip(m) : m));
  if (spec.awards) awards = spec.awards.split('; ').map((s) => { const m = s.match(/^(.+?)( FUNDED by (\w+))? \{(.*)\}$/); return {name: m[1], ...(m[3] ? {color: m[3], playerName: m[3]} : {}), scores: scores(m[4])}; });
  if (spec.milestones) milestones = spec.milestones.split('; ').map((s) => { const c = s.match(/^(.+) CLAIMED by (\w+)$/); if (c) return {name: c[1], color: c[2], playerName: c[2], scores: []}; const m = s.match(/^(.+?) \{(.*)\}$/); return {name: m[1], scores: scores(m[2])}; });
  let colonies = final.game.colonies.map((c) => ({...c, visitors: []}));
  if (spec.colonies) colonies = spec.colonies.map((s) => {
    const m = s.match(/^(\w+)( INACTIVE)? (\S+)( visited:(\w+))? trade (\w+) (\w+)$/);
    const t = TRADE[m[1]], pos = t ? Math.max(0, t.indexOf(Number(m[7]))) : 1;
    return {name: m[1], isActive: !m[2], colonies: m[3] === '-' ? [] : m[3].split('/'), visitors: m[5] ? [m[5]] : [], trackPosition: pos};
  });
  const view = {
    game: {generation: Number(h[1]), phase: h[2], temperature: Number(h[3]), oxygenLevel: Number(h[4]), oceans: Number(h[5]), venusScaleLevel: Number(h[6]),
      gameOptions: final.game.gameOptions, spaces, awards, milestones, colonies, passedPlayers: [],
      globalsPerGeneration: (final.game.globalsPerGeneration || []).slice(0, Number(h[1]) - 1)},
    thisPlayer, players, cardsInHand: spec.hand.map(([name, calculatedCost]) => ({name, calculatedCost})),
  };
  if (spec.menu) {
    const card = (name) => ({name});
    view.waitingFor = {type: 'or', title: 'Take your first action', options: [
      {type: 'card', title: 'Perform an action from a played card', selectBlueCardAction: true, cards: spec.menu.actions.map(card)},
      {type: 'projectCard', title: 'Play project card', cards: spec.hand.map(([name, calculatedCost]) => ({name, calculatedCost, isDisabled: !spec.menu.playable.includes(name)})), paymentOptions: {heat: false}},
      {type: 'and', title: 'Trade with a colony tile', options: [{type: 'or', title: 'Pay trade fee', options: [{type: 'option', title: spec.menu.fee}]},
        {type: 'colony', title: 'Select colony tile for trade', coloniesModel: colonies.filter((c) => spec.menu.tradeable.includes(c.name))}]},
      {type: 'option', title: 'Pass for this generation'}]};
  }
  return view;
}

/** Trims a view to the fields the solver reads, for a test fixture. */
function trim(view) {
  const P = (p) => Object.fromEntries(['color', 'name', 'megacredits', 'megacreditProduction', 'steel', 'steelProduction', 'steelValue', 'titanium', 'titaniumProduction', 'titaniumValue',
    'plants', 'plantProduction', 'energy', 'energyProduction', 'heat', 'heatProduction', 'terraformRating', 'tags', 'tableau', 'citiesCount', 'coloniesCount', 'fleetSize',
    'tradesThisGeneration', 'actionsThisGeneration', 'actionsTakenThisRound', 'isActive'].filter((k) => p[k] !== undefined).map((k) => [k, k === 'tableau' ? p[k].map((c) => ({name: c.name, resources: c.resources || 0})) : p[k]]));
  // Seats are known by colour only: the players' names stay out of the repo.
  const anon = (x) => (x.playerName ? {...x, playerName: x.color} : x);
  const me = {...P(view.thisPlayer), name: view.thisPlayer.color};
  return {...view, game: {...view.game, awards: view.game.awards.map(anon), milestones: view.game.milestones.map(anon), gameOptions: {boardName: view.game.gameOptions.boardName, expansions: view.game.gameOptions.expansions},
    spaces: view.game.spaces.filter((s) => /^\d\d$/.test(s.id)).map((s) => ({id: s.id, spaceType: s.spaceType, bonus: s.bonus, ...(s.tileType !== undefined ? {tileType: s.tileType} : {}), ...(s.color ? {color: s.color} : {})}))},
  thisPlayer: me, players: view.players.map((p) => (p.color === me.color ? me : {...P(p), name: p.color, tableau: []}))};
}

module.exports = {buildView, trim, SPECS};
if (require.main === module) {
  const v = trim(buildView(process.argv[2]));
  if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(v));
  else console.log(JSON.stringify(v, null, 1).slice(0, 3000));
}
