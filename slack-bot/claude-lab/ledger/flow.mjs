#!/usr/bin/env node
// Where the money goes: per seat of every recorded game, what was spent on what, what came in, and where the VP
// came from. Reads the league records and the ledger rows (build-ledger.mjs first).
//   node flow.mjs [league dir] [ledger.jsonl] [out dir = this directory]  -> flow.json, and a summary on stdout
// No model calls. Every quantity is labelled in flow.json's `about` as measured (a log line or the end state),
// derived (stated rule) or not in the record.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {DB, parseGame, readRecord} from './lib.mjs';
const num = (x) => Number(x) || 0;

const HERE = path.dirname(fileURLToPath(import.meta.url));
const league = process.argv[2] || process.env.LEAGUE_DIR || path.join(os.homedir(), 'tm-claude-spike', 'lab', 'league-copy');
const ledgerFile = process.argv[3] || path.join(HERE, 'ledger.jsonl');
const out = process.argv[4] || HERE;

// Printed standard project prices (src/server/cards/base/standardProjects, venus, colonies). Rebates and discounts
// on them (Standard Technology, Credicor, Thorgate, Cutting Edge) are not applied: an upper bound per project.
const SP_COST = {'Greenery': 23, 'City': 25, 'Asteroid:SP': 14, 'Aquifer': 18, 'Air Scrapping': 15, 'Power Plant:SP': 11,
  'Build Colony': 17, 'Buffer Gas': 7};
// M€ a unit of a non-M€ payment stands for. steel and titanium use the player's reconstructed value at the time.
// graphene 4 (Carbon Nanosystems), floater 3 (Dirigibles), microbe 2 (Psychrophiles), plants 3 (Martian Lumber Corp).
const PAY_UNIT = {graphene: 4, floater: 3, microbe: 2, plants: 3};
// Research price per card: 3, except these corporations.
const BUY_PRICE = {'Terralabs Research': 1, 'Polyphemos': 5};
const AWARD_COST = [8, 14, 20];

const rows = fs.readFileSync(ledgerFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const rowsBy = {};
for (const r of rows) (rowsBy[`${r.game.id}|${r.player.color}`] = rowsBy[`${r.game.id}|${r.player.color}`] || []).push(r);

const dir = path.join(league, 'games');
const files = fs.readdirSync(dir).filter((f) => /\.json(\.gz)?$/.test(f)).sort();
const seats = [];
for (const f of files) {
  const rec = readRecord(path.join(dir, f));
  const g = parseGame(rec);
  const L = g.L, S = rec.summary;
  const ranked = [...S.players].sort((a, b) => b.vp - a.vp);
  let awardsFunded = 0;
  const awardCostOf = new Map();
  for (const b of g.blocks) if (b.kind === 'other' && b.awardFunded) awardCostOf.set(b.index, AWARD_COST[Math.min(2, awardsFunded++)]);
  for (const p of rec.final.players) {
    const sp = S.players.find((x) => x.color === p.color);
    const color = p.color;
    const corps = sp.corps || [];
    const buyPrice = corps.map((c) => BUY_PRICE[c]).find((x) => x !== undefined) ?? 3;
    const perGen = [];
    for (let gen = 1; gen <= L; gen++) {
      const s = g.genStart[gen - 1][color];
      const c = g.countsByGen[color]?.[gen] || {kept: 0, bought: 0, drew: 0, sold: 0, played: 0};
      perGen.push({gen, income: s.tr + s.prod.megacredits + 2 * s.prod.steel + 3 * s.prod.titanium,
        bought: c.kept + c.bought, drew: c.drew, sold: c.sold, played: c.played,
        spend: {research: (c.kept + c.bought) * buyPrice, cards: 0, standard: 0, milestones: 0, awards: 0, tradesMc: 0}});
    }
    const plays = [], sps = {}, trades = {count: 0, energy: 0, megacredits: 0, titanium: 0, floater: 0};
    let milestones = 0, awards = 0;
    for (const b of g.blocks) {
      if (b.player !== color) continue;
      const pg = perGen[b.gen - 1];
      if (b.kind === 'play' && b.pay) {
        const card = DB[b.card];
        const sv = b.snap.steelValue, tv = b.snap.titaniumValue;
        let paid = 0;
        for (const [u, n] of Object.entries(b.pay)) paid += n * (u === 'megacredits' ? 1 : u === 'steel' ? sv : u === 'titanium' ? tv : PAY_UNIT[u] ?? 1);
        plays.push({card: b.card, gen: b.gen, printed: card?.cost ?? null, paidMc: b.pay.megacredits || 0, paidEq: paid,
          steel: b.pay.steel || 0, titanium: b.pay.titanium || 0});
        pg.spend.cards += paid;
      } else if (b.kind === 'standard' && SP_COST[b.card] !== undefined) {
        sps[b.card] = (sps[b.card] || 0) + 1;
        pg.spend.standard += SP_COST[b.card];
      } else if (b.kind === 'other' && b.milestone) { milestones++; pg.spend.milestones += 8; }
      else if (b.kind === 'other' && b.awardFunded) { awards++; pg.spend.awards += awardCostOf.get(b.index); }
      else if (b.kind === 'trade') {
        trades.count++;
        for (const [u, n] of Object.entries(b.tradePay || {})) trades[u] = (trades[u] || 0) + n;
        pg.spend.tradesMc += (b.tradePay?.megacredits || 0) + 3 * (b.tradePay?.titanium || 0);
      }
    }
    // Stock gains logged for this player anywhere (cards, actions, trades, colonies, tile bonuses), M€-equivalent
    // with steel 2 and titanium 3; plants, heat, energy listed apart. Production phases print nothing, so this is
    // what came in besides production. Measured from the log lines.
    const gains = {megacredits: 0, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0}, gainsInTrades = {megacredits: 0, steel: 0, titanium: 0, plants: 0, energy: 0, heat: 0};
    let kind = null;
    for (const genLines of rec.log) for (const line of genLines) {
      const m = line.message, d = line.data || [];
      if (/to trade with/.test(m)) kind = d[0]?.value === color ? 'trade' : null;
      else if (/ played | used | passed| standard /.test(m)) kind = null;
      if (!(d[0]?.type === 2 && d[0].value === color)) continue;
      let unit, n;
      if ((m === '${0} gained ${1}${2}' || m === '${0} gained ${1}${2} because of ${3}') && d[2]?.type !== 16) { unit = d[2].value; n = num(d[1].value); }
      else if (m === '${0} gained ${1}:r:mc: from ${2} ocean(s)') { unit = 'megacredits'; n = num(d[1].value); }
      else if (m === '${0} gained ${1} ${2} from ${3}') { unit = 'megacredits'; n = num(d[1].value); }
      else continue;
      if (gains[unit] === undefined) continue;
      gains[unit] += n;
      if (kind === 'trade') gainsInTrades[unit] += n;
    }
    const startMc = corps.reduce((s, c) => s + (DB[c]?.startingMegaCredits || 0), 0);
    const project = plays.filter((x) => x.printed !== null);
    const vpb = p.victoryPointsBreakdown;
    const myRows = rowsBy[`${S.id}|${color}`] || [];
    const rowSum = (f) => myRows.reduce((s, r) => s + (f(r) || 0), 0);
    const seat = {
      game: S.name, id: S.id, generations: L, players: rec.final.players.length, player: sp.name, color,
      claude: !!sp.claudeModel, model: sp.claudeModel || null, corps, rank: ranked.findIndex((x) => x.color === color) + 1,
      winner: ranked[0].vp === sp.vp, vp: sp.vp, gap: sp.vp - ranked.filter((x) => x.color !== color)[0].vp,
      income: perGen.reduce((s, x) => s + x.income, 0), perGen,
      startMc, endMc: p.megacredits, gains, gainsInTrades,
      gainsEq: gains.megacredits + 2 * gains.steel + 3 * gains.titanium,
      cards: {
        boughtResearch: perGen.reduce((s, x) => s + x.bought, 0), drawnByEffects: perGen.reduce((s, x) => s + x.drew, 0),
        played: g.counts[color].played, sold: g.counts[color].sold, inHandAtEnd: p.cardsInHandNbr ?? null,
        tableauAtEnd: p.tableau.length,
        printedCostMean: project.length ? project.reduce((s, x) => s + x.printed, 0) / project.length : null,
        paidMean: project.length ? project.reduce((s, x) => s + x.paidEq, 0) / project.length : null,
        paidMcMean: project.length ? project.reduce((s, x) => s + x.paidMc, 0) / project.length : null,
        // M€ off the printed price: discounts and, for metals, the value above 2 / 3 a unit (Advanced Alloys etc.)
        // is inside paidEq, so printed - paidEq is the discount alone.
        discountMean: project.length ? project.reduce((s, x) => s + Math.max(0, x.printed - x.paidEq), 0) / project.length : null,
        metalShare: project.length ? project.reduce((s, x) => s + x.paidEq - x.paidMc, 0) / Math.max(1, project.reduce((s, x) => s + x.paidEq, 0)) : null,
        under10: project.filter((x) => x.printed < 10).length, over20: project.filter((x) => x.printed > 20).length,
      },
      spend: {
        research: perGen.reduce((s, x) => s + x.spend.research, 0), cards: perGen.reduce((s, x) => s + x.spend.cards, 0),
        standard: perGen.reduce((s, x) => s + x.spend.standard, 0), standardByType: sps,
        milestones: milestones * 8, awards: perGen.reduce((s, x) => s + x.spend.awards, 0), milestonesClaimed: milestones, awardsFunded: awards,
        trades,
      },
      vpBySource: {tr: vpb.terraformRating, milestones: vpb.milestones, awards: vpb.awards, greenery: vpb.greenery, city: vpb.city, cards: vpb.victoryPoints,
        // derived from the ledger rows: the card-VP part from cards that score per resource
        accumulators: rowSum((r) => (r.classes.includes('accumulator') || r.classes.includes('accumulatorPassive') ? r.vp : 0)),
        flat: rowSum((r) => (r.classes.includes('staticVP') ? r.vp : 0))},
    };
    seats.push(seat);
  }
}

fs.writeFileSync(path.join(out, 'flow.json'), JSON.stringify({builtFrom: league, seats}, null, 1) + '\n');

// ---------------------------------------------------------------------------------------------------------------
// The summary: Claude, humans, winners. Per generation and per 100 M€ of income; mean, s.d., n.
const stats = (xs) => {
  const v = xs.filter((x) => x !== null && Number.isFinite(x));
  const n = v.length, mu = v.reduce((s, x) => s + x, 0) / n;
  const sd = Math.sqrt(v.reduce((s, x) => s + (x - mu) ** 2, 0) / Math.max(1, n - 1));
  return {n, mean: mu, sd, se: sd / Math.sqrt(n)};
};
export const METRICS = [
  ['income per generation', (s) => s.income / s.generations],
  ['score', (s) => s.vp],
  ['VP gained (score - 20)', (s) => s.vp - 20],
  ['M€ income per VP gained', (s) => s.income / (s.vp - 20)],
  ['cards bought in research per gen', (s) => s.cards.boughtResearch / s.generations],
  ['cards drawn by effects per gen', (s) => s.cards.drawnByEffects / s.generations],
  ['project cards played per gen', (s) => s.cards.played / s.generations],
  ['cards played per 100 M€ income', (s) => 100 * s.cards.played / s.income],
  ['cards sold (game)', (s) => s.cards.sold],
  ['cards in hand at end', (s) => s.cards.inHandAtEnd],
  ['tableau at end', (s) => s.cards.tableauAtEnd],
  ['printed cost per project card', (s) => s.cards.printedCostMean],
  ['M€-eq paid per project card', (s) => s.cards.paidMean],
  ['M€ paid in cash per project card', (s) => s.cards.paidMcMean],
  ['discount per project card', (s) => s.cards.discountMean],
  ['share of card payment in metal', (s) => s.cards.metalShare],
  ['research M€ per gen', (s) => s.spend.research / s.generations],
  ['card-play M€-eq per gen', (s) => s.spend.cards / s.generations],
  ['standard projects M€ per gen', (s) => s.spend.standard / s.generations],
  ['milestones+awards M€ (game)', (s) => s.spend.milestones + s.spend.awards],
  ['trades (game)', (s) => s.spend.trades.count],
  ['stock gains M€-eq per gen (not production)', (s) => s.gainsEq / s.generations],
  ['of which in trades, per gen', (s) => (s.gainsInTrades.megacredits + 2 * s.gainsInTrades.steel + 3 * s.gainsInTrades.titanium) / s.generations],
  ['plants+heat+energy gained in stock per gen', (s) => (s.gains.plants + s.gains.heat + s.gains.energy) / s.generations],
  ['corp starting M€', (s) => s.startMc],
  ['M€ left at end', (s) => s.endMc],
  ['cards played per 100 M€ (income+start+gains)', (s) => 100 * s.cards.played / (s.income + s.startMc + s.gainsEq)],
  ['spend accounted / income', (s) => (s.spend.research + s.spend.cards + s.spend.standard + s.spend.milestones + s.spend.awards) / s.income],
  ['TR at end', (s) => s.vpBySource.tr],
  ['card VP', (s) => s.vpBySource.cards],
  ['card VP from accumulators', (s) => s.vpBySource.accumulators],
  ['card VP flat', (s) => s.vpBySource.flat],
  ['greenery VP', (s) => s.vpBySource.greenery],
  ['city VP', (s) => s.vpBySource.city],
  ['milestone+award VP', (s) => s.vpBySource.milestones + s.vpBySource.awards],
];
const groups = {Claude: seats.filter((s) => s.claude), humans: seats.filter((s) => !s.claude), winners: seats.filter((s) => s.winner && !s.claude),
  'humans at Claude tables': seats.filter((s) => !s.claude && seats.some((t) => t.id === s.id && t.claude))};
const table = METRICS.map(([name, f]) => ({name, ...Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, stats(v.map(f))]))}));
fs.writeFileSync(path.join(out, 'flow.summary.json'), JSON.stringify({groups: Object.fromEntries(Object.entries(groups).map(([k, v]) => [k, v.length])), table}, null, 1) + '\n');
const fmt = (s) => `${s.mean.toFixed(2)} ±${s.se.toFixed(2)} (sd ${s.sd.toFixed(2)}, n ${s.n})`;
console.log(['metric', ...Object.keys(groups)].join(' | '));
for (const t of table) console.log([t.name, ...Object.keys(groups).map((k) => fmt(t[k]))].join(' | '));
