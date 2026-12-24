#!/usr/bin/env node
// Reads ledger.jsonl and ledger.meta.json (build-ledger.mjs writes them) and writes REPORT.md and gap-by-class.svg.
//   node report.mjs [dir = this directory]
// Every number in the report is computed here from the ledger; nothing is typed in.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {V, CLOCK, DB, cardOf} from './lib.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const dir = process.argv[2] || HERE;
const all = fs.readFileSync(path.join(dir, 'ledger.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const meta = JSON.parse(fs.readFileSync(path.join(dir, 'ledger.meta.json'), 'utf8'));
const rows = all.filter((r) => !r.unmatched && r.pred && !r.pred.error);
const W = V.WEIGHTS;

// ---------------------------------------------------------------------------------------------------------------
const sum = (a) => a.reduce((s, x) => s + x, 0);
const mean = (a) => (a.length ? sum(a) / a.length : NaN);
const sd = (a) => { if (a.length < 2) return NaN; const mu = mean(a); return Math.sqrt(sum(a.map((x) => (x - mu) ** 2)) / (a.length - 1)); };
const se = (a) => sd(a) / Math.sqrt(a.length);
const median = (a) => { const s = [...a].sort((x, y) => x - y); return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : NaN; };
const f1 = (x) => (Number.isFinite(x) ? x.toFixed(1) : 'n/a');
const f2 = (x) => (Number.isFinite(x) ? x.toFixed(2) : 'n/a');
const signed = (x) => (Number.isFinite(x) ? (x >= 0 ? '+' : '') + x.toFixed(1) : 'n/a');
const pct = (a, b) => (b ? `${Math.round(100 * a / b)}%` : 'n/a');
const table = (head, body) => [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...body.map((r) => `| ${r.join(' | ')} |`)].join('\n');
const has = (r, c) => r.classes.includes(c);
const part = (r, key, which = 'pred') => (key === 'total' ? (which === 'real' ? r.real.total : r[which].comparable) : (which === 'real' ? r.real.parts[key] : r[which].parts[key]) || 0);
const out = [];
const P = (...lines) => out.push(...lines, '');

// ---------------------------------------------------------------------------------------------------------------
const games = meta.games;
const lengths = games.map((g) => g.generations);
P('# Realized-value ledger: what cards returned, against what the valuation model said',
  `Built from ${games.length} recorded games (ended ${games.map((g) => g.endedAt).sort()[0]?.slice(0, 10)} to ${games.map((g) => g.endedAt).sort().pop()?.slice(0, 10)}; lengths ${Math.min(...lengths)} to ${Math.max(...lengths)} generations), ` +
  `${all.length} cards in tableaus at the end, ${rows.length} of them matched to a play in the log. ` +
  'Regenerate with `node build-ledger.mjs && node report.mjs` (about a second; no model calls).',
  'Units: M€ of the moment the card was played, at the model\'s own unit prices (`value.js` `unitValues`) with the number of production phases that really remained. ' +
  '"Predicted" is `valueCard` less its `tags` and `pay` parts, which have no realized counterpart. Two predictions are given: with the true number of phases left (isolates what the card did from how long the game ran), ' +
  'and with the phases `clock.js` `tableForecast` would have given at the start of that generation (what the seat would have been shown).');

// --- what is measured ---------------------------------------------------------------------------------------------
const C = meta.checks, U = meta.unattributed;
P('## What each column is',
  table(['Quantity', 'Status', 'How'], [
    ['Generation played, game length, phases remaining', 'measured', 'the log is stored per generation; "${0} played ${1}"'],
    ['Payment', 'measured for project cards', 'the play line carries it ("-3 titanium -17 M€"); preludes and corporations print none'],
    ['VP scored by the card, resources on it at the end', 'measured', '`victoryPointsBreakdown.detailsCards`, `tableau[].resources` in the end state'],
    ['Action uses, and in which generations', 'measured', '"${0} used ${1} action" lines after the play'],
    ['Whether an unused action could have been used', 'not recoverable', 'stock (titanium, energy, M€) is not in the record'],
    ['Production, resources, cards and tiles a card gave', 'derived by sequence', 'the acting player\'s gains between the card\'s line and the next action line; the log names no source'],
    ['Gains the log names a card for ("because of", "from")', 'measured', `credited to the named card, not to the card being played`],
    ['Track steps and TR', 'derived', 'tiles are logged; other raises come from the card\'s declared effect, capped by the running track; checked below'],
    ['Production phases a production step was received for', 'derived', 'phases remaining after the play; a later loss of that production is not traced back'],
    ['City VP', 'derived', 'greeneries adjacent to the logged space on the final board (61-hex boards only)'],
    ['Discount given', 'derived', 'the card\'s declared discount applied to each project card the player played later'],
    ['Cost of an action use', 'declared, not logged', 'the option the log shows was taken, priced at the time of the use; hand-written actions have no cost on record'],
    ['What a plant, a heat, a drawn card or a VP was worth', 'not tested', 'the model\'s price is used on both sides; the ledger tests quantities and timing, not prices'],
  ]),
  'The reconstruction that the derived columns rest on, against what the record states at the end: ' +
  `terraform rating exact for ${C.terraformRatingExact} of ${C.players} players; steps raised per player and track ${C.trackStepsPerPlayerExact} of ${C.trackStepsPerPlayer}; ` +
  `track values at each generation's end ${C.trackValuesAtGenerationEndExact} of ${C.trackValuesAtGenerationEnd}; resources on cards ${C.cardResourcesExact} of ${C.cardResources}; ` +
  `production ${C.productionsExact} of ${C.productions} exact and ${C.productionsWithin2} more within 2 (production feeds only the prediction's context).`,
  `Left out because the log ties them to nothing the sequence rule can place: ${U.otherPlayerInCardBlock} gains by another player inside a card's block (untagged triggers such as a city bonus), ` +
  `${U.otherPlayerInTradeOrColony} inside trades and colony builds (colony bonuses), ${U.unmatchedActionOption} action uses whose option the log does not decide ` +
  `(${Object.entries(U.unmatchedActionCards || {}).map(([c, n]) => `${c} ${n}`).join(', ')}), ${U.ambiguousGlobalChoice} unresolved choices of track.`,
  'The prediction\'s context is rebuilt from the log at the moment of play: tags, production, tableau, resources on cards, discounts, tracks, cities, greeneries and colonies. ' +
  'Not available: the hand (so no hand synergies), stock (only the metals actually paid), milestone and award standing (no M&A part).');

// --- 1. by effect class -------------------------------------------------------------------------------------------
const notRated = (r) => !has(r, 'rated');
const CLASSES = [
  ['VP per resource, with an action', (r) => has(r, 'accumulator') && notRated(r), 'total'],
  ['VP per resource, fed by triggers only', (r) => has(r, 'accumulatorPassive'), 'total'],
  ['Static VP', (r) => has(r, 'staticVP') && notRated(r), 'VP'],
  ['VP counted on the table (per tag, city, colony)', (r) => has(r, 'variableVP') && notRated(r), 'VP'],
  ...['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'].map((u) => [`${u === 'megacredits' ? 'M€' : u} production (cards giving only that kind)`, (r) => has(r, `prodOnly:${u}`) && notRated(r), 'prod']),
  ['TR and track raises', (r) => has(r, 'TR') && notRated(r), 'TR'],
  ['Card draw on play', (r) => has(r, 'draw') && notRated(r), 'cards'],
  ['Discounts', (r) => has(r, 'discount') && notRated(r), 'discount'],
  ['City placers (tile part)', (r) => has(r, 'city') && notRated(r), 'tiles'],
  ['Ocean placers (placement bonus; the TR is above)', (r) => has(r, 'ocean') && !has(r, 'city') && notRated(r), 'tiles'],
  ['Greenery and special tiles (placement bonus)', (r) => (has(r, 'greenery') || has(r, 'specialTile')) && !has(r, 'city') && !has(r, 'ocean') && notRated(r), 'tiles'],
  ['Actions without VP per resource', (r) => has(r, 'action') && !has(r, 'accumulator') && notRated(r) && !!cardOf(r.card)?.action, 'action'],
  ['Hand-rated cards: realized is a lower bound', (r) => has(r, 'rated') && r.type !== 'corporation', 'total'],
];
const classStats = CLASSES.map(([label, test, key]) => {
  const rs = rows.filter(test);
  const pf = rs.map((r) => part(r, key, 'predForecast')), pt = rs.map((r) => part(r, key, 'pred')), re = rs.map((r) => part(r, key, 'real'));
  const gap = re.map((x, i) => x - pt[i]);
  return {label, key, n: rs.length, cards: new Set(rs.map((r) => r.card)).size, pf: mean(pf), pt: mean(pt), re: mean(re), gap: mean(gap), se: se(gap), sd: sd(gap),
    high: gap.filter((x) => x < -1).length, low: gap.filter((x) => x > 1).length};
}).filter((c) => c.n > 0);
P('## 1. By effect class: predicted against realized',
  'Mean M€ per card of the part named, for the cards of each class. "High" and "low" count rows where the model was more than 1 M€ above or below what happened. ' +
  'The standard error treats rows as independent, which they are not (the same player, the same game), so read it as a floor.',
  table(['Class', 'Part', 'Rows (cards)', 'Predicted, forecast length', 'Predicted, true length', 'Realized', 'Gap (realized - predicted) ± s.e.', 's.d.', 'Model high / low'],
    classStats.map((c) => [c.label, c.key, `${c.n} (${c.cards})`, f1(c.pf), f1(c.pt), f1(c.re), `${signed(c.gap)} ± ${f1(c.se)}`, f1(c.sd), `${c.high} / ${c.low}`])),
  '![Realized minus predicted by effect class](gap-by-class.svg)');
const flagged = classStats.filter((c) => c.n >= 10 && Math.abs(c.gap) > 2 * c.se && Math.abs(c.gap) >= 1);
P('Classes where the gap is more than two standard errors and at least 1 M€ a card:',
  flagged.length ? flagged.sort((a, b) => Math.abs(b.gap) - Math.abs(a.gap)).map((c) => `- ${c.label}: model ${c.gap > 0 ? 'low' : 'high'} by ${f1(Math.abs(c.gap))} M€ a card (${Math.round(100 * Math.abs(c.gap) / Math.max(1e-9, Math.abs(c.pt)))}% of the prediction), ${c.n} rows.`).join('\n') : '- none');

// Production: phases forecast against phases received.
const prodRows = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'].map((u) => {
  const rs = rows.filter((r) => (r.play.production[u] || 0) > 0);
  const steps = sum(rs.map((r) => r.play.production[u]));
  const w = (f) => sum(rs.map((r) => r.play.production[u] * f(r))) / steps;
  return [u === 'megacredits' ? 'M€' : u, rs.length, steps, f2(w((r) => r.forecast.g)), f2(w((r) => r.gensAfter)),
    pct(sum(rs.filter((r) => r.gensAfter <= 1).map((r) => r.play.production[u])), steps), pct(sum(rs.filter((r) => r.gensAfter === 0).map((r) => r.play.production[u])), steps)];
});
P('Production is where length matters most. Steps of production gained in a card\'s block, the phases the forecast promised and the phases that came:',
  table(['Kind', 'Rows', 'Steps gained', 'Phases forecast (mean per step)', 'Phases received', 'Steps with at most 1 phase left', 'with none'], prodRows));

// VP that depends on the table: counts.
const varVp = rows.filter((r) => has(r, 'variableVP') && notRated(r) && r.unitPrices.vp > 0);
if (varVp.length) {
  const byCard = {};
  for (const r of varVp) (byCard[r.card] = byCard[r.card] || []).push(r);
  P('VP counted on the table, in VP (prediction divided by the VP price at the time):',
    table(['Card', 'Plays', 'VP expected', 'VP scored'], Object.entries(byCard).filter(([, rs]) => rs.length >= 2).sort((a, b) => b[1].length - a[1].length)
      .map(([c, rs]) => [c, rs.length, f1(mean(rs.map((r) => (r.pred.parts.VP || 0) / r.unitPrices.vp))), f1(mean(rs.map((r) => r.vp)))])));
}

// Card draw in cards, not M€: the realized column prices a drawn card flat, the prediction adds a premium for choice.
{
  const rs = rows.filter((r) => has(r, 'draw') && notRated(r)).map((r) => ({r, d: cardOf(r.card).onPlay.drawCards})).filter((x) => x.d && typeof x.d.count === 'number');
  const declared = sum(rs.map((x) => x.d.keep ?? x.d.count)), logged = sum(rs.map((x) => x.r.play.cards));
  P(`Card draw on play in cards: ${declared} declared on ${rs.length} rows with a plain count, ${logged} logged in those cards' blocks. ` +
    'The M€ gap in the table is the premium the model adds for "look at more, keep fewer" and for filtered draws, which the realized column does not price: a price, not a quantity.');
}
// Discounts card by card.
{
  const byCard = {};
  for (const r of rows.filter((x) => x.discount && notRated(x))) (byCard[r.card] = byCard[r.card] || []).push(r);
  P('Discount cards, the M€ they took off later cards (not discounted for time) against the plays that followed:',
    table(['Card', 'Plays', 'Mean phases left when played', 'Project cards played afterwards', 'M€ off in total', 'Predicted discount part', 'Realized'],
      Object.entries(byCard).filter(([, rs]) => rs.length >= 2).sort((a, b) => b[1].length - a[1].length).map(([c, rs]) => [c, rs.length, f1(mean(rs.map((r) => r.gensAfter))),
        f1(mean(rs.map((r) => r.discount.laterProjectCards))), f1(mean(rs.map((r) => r.discount.megacreditsOff))), f1(mean(rs.map((r) => r.pred.parts.discount || 0))), f1(mean(rs.map((r) => r.real.parts.discount || 0)))])));
}

// Where accumulators' resources came from.
const acc = rows.filter((r) => has(r, 'accumulator') || has(r, 'accumulatorPassive'));
{
  const gifts = (r) => sum(Object.values(r.resourcesFromOtherCards || {}));
  const total = sum(acc.map((r) => r.resourcesAtEnd)), col = sum(acc.map((r) => r.resourcesFromColonies || 0)), gift = sum(acc.map(gifts));
  const own = sum(acc.map((r) => (r.action?.resourcesAdded || 0) + (r.play.addedHere || 0)));
  P(`Cards scoring per resource held ${total} resources at the end over ${acc.length} rows (${sum(acc.map((r) => r.vp))} VP). Added over the game: ${own} by the card's own play and action, ` +
    `${gift} by other cards' effects, ${col} with trades and colonies; the rest by the card's own triggers, less what was spent or removed. ` +
    `The model prices a host by its own action and, for feeders already in play, by them; colony income onto a card is priced nowhere. ` +
    `Realized VP above is net of what colonies and later-played feeders added (${f1(sum(acc.map((r) => r.vpNetOfGifts ?? r.vp)))} VP of the ${sum(acc.map((r) => r.vp))}).`);
}

// --- 2. action cards ---------------------------------------------------------------------------------------------
const act = rows.filter((r) => r.action);
const rate = (rs) => ({later: sum(rs.map((r) => r.action.laterGenerationsUsed)), slots: sum(rs.map((r) => r.action.laterGenerations)),
  first: rs.filter((r) => r.action.usedWhenPlayed).length, n: rs.length, never: rs.filter((r) => r.action.uses === 0).length});
const R = rate(act);
const lateOnly = act.filter((r) => r.gensAfter >= 1);
P('## 2. Action cards: how often the action was used',
  `The model assumes one use in the generation the card is played and ${W.actionUseProb} of a use in each later generation. Over ${R.n} action cards in play: ` +
  `used in the generation played ${R.first} times of ${R.n} (${f2(R.first / R.n)}); in later generations ${R.later} of ${R.slots} generation-slots (**${f2(R.later / R.slots)}**). ` +
  `${R.never} cards were never used at all (${rate(lateOnly).never} of the ${lateOnly.length} that had a later generation). ` +
  'A use is a generation with at least one "used ... action" line; whether the player could have paid for a use that did not happen is not in the record.');
{
  const claudeNames = new Set(meta.cardFlow.filter((x) => games.some((g) => g.name === x.game && g.claudeSeat === x.color)).map((x) => x.player));
  const human = rate(act.filter((r) => !claudeNames.has(r.player.name))), bot = rate(act.filter((r) => claudeNames.has(r.player.name)));
  if (bot.n) P(`Without the Claude seat: ${human.later} of ${human.slots} later generation-slots (${f2(human.later / human.slots)}), used when played ${f2(human.first / human.n)}. ` +
    `The Claude seat alone: ${bot.later} of ${bot.slots} (${f2(bot.later / bot.slots)}), used when played ${f2(bot.first / bot.n)}, ${bot.never} of its ${bot.n} action cards never used.`);
}
const split = [['VP per resource', (r) => has(r, 'accumulator')], ['Raises a track or TR by its action', (r) => { const a = JSON.stringify(cardOf(r.card)?.action || {}); return /"global"|"tr"|"oceans"/.test(a); }],
  ['Draws cards by its action', (r) => has(r, 'drawAction')], ['Hand-written action', (r) => !cardOf(r.card)?.action], ['All others', () => true]];
{
  const taken = new Set();
  P(table(['Kind of action', 'Cards in play', 'Used when played', 'Later generations used / available', 'Rate', 'Never used'], split.map(([label, test]) => {
    const rs = act.filter((r) => !taken.has(r) && test(r));
    rs.forEach((r) => taken.add(r));
    const x = rate(rs);
    return [label, x.n, `${x.first} (${f2(x.first / x.n)})`, `${x.later} / ${x.slots}`, f2(x.later / x.slots), x.never];
  })));
}
{
  const byPlayer = {};
  for (const r of act) (byPlayer[r.player.name] = byPlayer[r.player.name] || []).push(r);
  P('By player:', table(['Player', 'Action cards', 'Used when played', 'Later generations used / available', 'Rate'],
    Object.entries(byPlayer).map(([name, rs]) => [name, rate(rs)]).sort((a, b) => b[1].slots - a[1].slots)
      .map(([name, x]) => [name, x.n, f2(x.first / x.n), `${x.later} / ${x.slots}`, x.slots ? f2(x.later / x.slots) : 'n/a'])));
  const byCard = {};
  for (const r of act) (byCard[r.card] = byCard[r.card] || []).push(r);
  const cardRates = Object.entries(byCard).map(([c, rs]) => ({c, ...rate(rs), slotsAll: sum(rs.map((r) => r.action.generationsAvailable)), used: sum(rs.map((r) => r.action.generationsUsed))}))
    .filter((x) => x.n >= 3 && x.slotsAll >= 8).sort((a, b) => a.used / a.slotsAll - b.used / b.slotsAll);
  P('Action cards used least (at least three plays and eight generations in play; all generations, the one played included):',
    table(['Card', 'Plays', 'Generations used / in play', 'Rate', 'Never used'], cardRates.slice(0, 15).map((x) => [x.c, x.n, `${x.used} / ${x.slotsAll}`, f2(x.used / x.slotsAll), x.never])),
    'and most:', table(['Card', 'Plays', 'Generations used / in play', 'Rate'], cardRates.slice(-8).reverse().map((x) => [x.c, x.n, `${x.used} / ${x.slotsAll}`, f2(x.used / x.slotsAll)])));
}

// --- 3. the cards the model ranks highest early --------------------------------------------------------------------
// The same computation as claude-lab/tools/rank-cards.cjs 40 (net value in the neutral context of generation 2).
const neutral = V.neutralContext({generation: 2});
const ranking = Object.values(DB).filter((c) => V.FRIENDS_MODULES.includes(c.module) && ['automated', 'active', 'event'].includes(c.type))
  .map((c) => ({name: c.name, net: V.valueCard(c.name, neutral).net})).sort((a, b) => b.net - a.net);
const top = ranking.slice(0, 40);
const rankOf = Object.fromEntries(ranking.map((x, i) => [x.name, i + 1]));
const first5 = ['Security Fleet', 'Refugee Camps', 'Hospitals', 'Red Ships', 'Jovian Lanterns'];
const order = [...first5, ...top.map((x) => x.name).filter((n) => !first5.includes(n))];
const cardLine = (name) => {
  const rs = rows.filter((r) => r.card === name);
  const gap = rs.map((r) => r.real.total - r.pred.comparable);
  const paid = rs.map((r) => (r.paid ? (r.paid.megacredits || 0) + 2 * (r.paid.steel || 0) + 3 * (r.paid.titanium || 0) : NaN)).filter(Number.isFinite);
  return [name + (rs.some((r) => r.pred.parts.rated !== undefined) ? ' †' : ''), rankOf[name], f1(top.find((x) => x.name === name)?.net ?? ranking.find((x) => x.name === name).net), rs.length, f1(mean(rs.map((r) => r.genPlayed))),
    f1(mean(rs.map((r) => r.predForecast.comparable))), f1(mean(rs.map((r) => r.pred.comparable))), f1(mean(rs.map((r) => r.real.total))), `${signed(mean(gap))} ± ${f1(se(gap))}`,
    f1(mean(paid) + 3)];
};
const enough = order.filter((n) => rows.filter((r) => r.card === n).length >= 3);
const few = order.filter((n) => rows.filter((r) => r.card === n).length < 3);
P('## 3. The cards the model ranks highest early',
  `The top 40 of \`rank-cards.cjs 40\` (net value for a typical player in generation 2). ${enough.length} were played at least three times. ` +
  'Values are gross M€ at the moment each was actually played, so a card ranked for generation 2 and played in generation 7 is compared at generation 7. ' +
  '† marks a card whose prediction has a hand-rated part: its realized figure counts only what the log shows and is a lower bound, except where the whole card is in the log ' +
  '(Red Ships: the action\'s M€ is the card; Hospitals: its VP, its energy and the M€ of each use).',
  table(['Card', 'Rank at gen 2', 'Net at gen 2', 'Plays', 'Mean generation played', 'Predicted, forecast', 'Predicted, true length', 'Realized', 'Gap ± s.e.', 'Mean paid + 3'], enough.map(cardLine)),
  `Played fewer than three times: ${few.map((n) => `${n} (${rows.filter((r) => r.card === n).length})`).join(', ')}.`);
for (const name of first5) {
  const rs = rows.filter((r) => r.card === name);
  if (!rs.length) continue;
  P(`**${name}**, every play:`, table(['Game', 'Player', 'Played', 'Phases left', 'Generations used / in play', 'Logged gains of the uses', 'Resources at end', 'VP', 'Predicted', 'Realized', 'Realized parts'],
    rs.map((r) => [r.game.name, r.player.name, `gen ${r.genPlayed} of ${r.gameLength}`, r.gensAfter, r.action ? `${r.action.generationsUsed} / ${r.action.generationsAvailable}` : '',
      Object.entries(r.action?.gained || {}).map(([k, v]) => `${v} ${k === 'megacredits' ? 'M€' : k}`).join(', '), r.resourcesAtEnd, r.vp,
      f1(r.pred.comparable), f1(r.real.total), Object.entries(r.real.parts).map(([k, v]) => `${k} ${f1(v)}`).join(', ')])));
}
{
  const sf = rows.filter((r) => r.card === 'Security Fleet');
  if (sf.length) {
    const expected = sf.map((r) => 1 + W.actionUseProb * r.gensAfter);
    P(`Security Fleet in one line: the model's rule (one fighter when played, ${W.actionUseProb} in each later generation) expects ${f1(sum(expected))} fighters over these ${sf.length} plays; ` +
      `they got ${sum(sf.map((r) => r.resourcesAtEnd))}. The one played in generation 2 has ${sf.filter((r) => r.genPlayed === 2).map((r) => r.resourcesAtEnd).join(', ') || 'no'} fighters. ` +
      `Mean generation played: ${f1(mean(sf.map((r) => r.genPlayed)))}, not 2.`);
  }
}
{
  // How early the early-ranked cards were actually played.
  const early = rows.filter((r) => top.some((x) => x.name === r.card));
  P(`The 40 were played ${early.length} times, at generation ${f1(mean(early.map((r) => r.genPlayed)))} on average (median ${median(early.map((r) => r.genPlayed))}); ` +
    `${early.filter((r) => r.genPlayed <= 3).length} of those plays were in generations 1 to 3.`);
}

// --- 4. game length -----------------------------------------------------------------------------------------------
{
  const pts = [];
  for (const g of games) {
    for (let gen = 1; gen <= g.generations; gen++) {
      const f = CLOCK.tableForecast({generation: gen, globalsPerGeneration: g.globalsPerGeneration});
      const prior = Math.max(1, (W.lastGenPrior[g.players] ?? 9) - gen + 1);
      pts.push({game: g.name, board: g.board, gen, actual: g.generations - gen + 1, forecast: f.left, prior, cards: rows.filter((r) => r.game.id === g.id && r.genPlayed === gen && r.type !== 'corporation').length});
    }
  }
  const err = (p) => p.forecast - p.actual;
  const line = (label, ps) => [label, ps.length, f2(mean(ps.map((p) => p.actual))), f2(mean(ps.map((p) => p.forecast))), signed(mean(ps.map(err))), f2(mean(ps.map((p) => Math.abs(err(p))))),
    f2(mean(ps.map((p) => Math.abs(p.prior - p.actual)))), pct(ps.filter((p) => err(p) >= 0.75).length, ps.length), pct(ps.filter((p) => err(p) <= -0.75).length, ps.length)];
  const buckets = [['Generations 1 to 3', (p) => p.gen <= 3], ['Generations 4 to 6', (p) => p.gen >= 4 && p.gen <= 6], ['Generation 7 and later', (p) => p.gen >= 7]];
  const wmean = (f) => sum(pts.map((p) => p.cards * f(p))) / sum(pts.map((p) => p.cards));
  P('## 4. How many generations remained, against the table-history forecast',
    '`tableForecast` at the start of each generation, given the track values the record has for the end of the one before (what the driver supplies as `stepsAtGenerationStart`). ' +
    '"Left" counts the current generation. The forecast\'s table was built from these same games, so this is a fit, not a test; a new game is the test.',
    table(['Generation-starts', 'n', 'Actually left', 'Forecast left', 'Bias', 'Mean abs. error', 'Mean abs. error of the flat prior', 'Forecast long by 0.75+', 'short by 0.75+'],
      [line('All', pts), ...buckets.map(([l, t]) => line(l, pts.filter(t)))]),
    `Weighted by the cards played in each generation (${sum(pts.map((p) => p.cards))} plays): forecast ${f2(wmean((p) => p.forecast))} left, actually ${f2(wmean((p) => p.actual))}; ` +
    `mean absolute error ${f2(wmean((p) => Math.abs(err(p))))} generations.`);
  const worst = [...pts].sort((a, b) => Math.abs(err(b)) - Math.abs(err(a))).slice(0, 6);
  P('Largest misses:', table(['Game', 'Board', 'Generation', 'Forecast left', 'Actually left'], worst.map((p) => [p.game, p.board, p.gen, f2(p.forecast), p.actual])));
  const long = games.filter((g) => /amazonis planitia/i.test(g.board));
  if (long.length) {
    P(`${long.map((g) => g.name).join(', ')} was played on the long-track board (temperature to +14, oxygen to 18%, 11 oceans: 54 steps, not 42). ` +
      '`clock.js` `stepsLeft` and `value.js` `TRACK_MAX` assume 8 / 14 / 9, so on that board the forecast reads the game as nearly over while a quarter of the steps remain, and the model prices a temperature or oxygen step past the usual maximum at nothing.');
  }
}

// --- 5. dead money --------------------------------------------------------------------------------------------------
{
  const flow = meta.cardFlow;
  const claude = new Set(games.filter((g) => g.claudeSeat).map((g) => `${g.name}|${g.claudeSeat}`));
  const agg = (fs_) => {
    const paid = sum(fs_.map((x) => x.keptAtStart + x.boughtInResearch)), drawn = sum(fs_.map((x) => x.drawn)), played = sum(fs_.map((x) => x.projectCardsPlayed)),
      sold = sum(fs_.map((x) => x.sold)), hand = sum(fs_.map((x) => x.inHandAtEnd || 0));
    return [fs_.length, f1(paid / fs_.length), f1(drawn / fs_.length), f1(played / fs_.length), f1(sold / fs_.length), f1(hand / fs_.length), pct(sold + hand, paid + drawn), f1((3 * (sold + hand) - sold) / fs_.length)];
  };
  const mine = flow.filter((x) => claude.has(`${x.game}|${x.color}`)), others = flow.filter((x) => !claude.has(`${x.game}|${x.color}`));
  P('## 5. Cards paid for and not played',
    'Which cards were bought and never played is not in the record for anyone, but the counts are: cards kept at the start and bought in research (3 M€ each), cards drawn by effects (free), project cards played, cards sold, cards in hand at the end. ' +
    'Per player per game. The last column is an upper bound on M€ wasted: 3 for every card sold or left in hand, less 1 back for each sold; it is an upper bound because drawn cards cost nothing and the log does not say which were which.',
    table(['Seats', 'n', 'Paid for', 'Drawn', 'Played', 'Sold', 'In hand at end', 'Sold or stranded, of all acquired', 'Upper bound, M€ a game'],
      [['All', ...agg(flow)], ...(mine.length ? [[`The Claude seat (${Object.entries(games.reduce((o, g) => { if (g.claudeModel) o[g.claudeModel] = (o[g.claudeModel] || 0) + 1; return o; }, {})).map(([k, n]) => `${n} ${k}`).join(', ')})`, ...agg(mine)], ['Everyone else', ...agg(others)]] : [])]),
    'Discards forced by effects are not separated from plays and sales; the six transcripts under `lab/games/` would name the Claude seat\'s unplayed purchases card by card and were not read for this report.');
}

// --- 6. assumptions the ledger contradicts ----------------------------------------------------------------------------
{
  const A = [];
  const add = (name, model, observed, n, unit, note = '') => A.push({name, model, observed, n, unit, note, rel: Math.abs(observed - model) / Math.max(1e-9, Math.abs(model))});
  const R2 = rate(act);
  add('`actionUseProb`: use of an action in a later generation', W.actionUseProb, R2.later / R2.slots, `${R2.slots} generation-slots`, 'uses per generation');
  add('an action is used in the generation its card is played', 1, R2.first / R2.n, `${R2.n} cards`, 'share');
  const trackAct = act.filter((r) => /"global"|"tr"|"oceans"/.test(JSON.stringify(cardOf(r.card)?.action || {})));
  const RT = rate(trackAct);
  add('use in a later generation, actions that raise a track or TR (`actionUseProb`; the model also caps these by a share of the track)', W.actionUseProb, RT.later / RT.slots, `${RT.slots} generation-slots`, 'uses per generation');
  const accA = act.filter((r) => has(r, 'accumulator'));
  const RA = rate(accA);
  add('use in a later generation, actions that add a VP resource to their own card (`actionUseProb`)', W.actionUseProb, RA.later / RA.slots, `${RA.slots} generation-slots`, 'uses per generation');
  const pg = sum(games.map((g) => g.players * g.generations));
  add('`cardsPlayedPerGen`: project cards a player plays a generation (prices every discount)', W.cardsPlayedPerGen, sum(games.map((g) => g.projectCardsPlayed)) / pg, `${pg} player-generations`, 'cards');
  const general = rows.filter((r) => r.discount && (cardOf(r.card).cardDiscount || []).some((d) => !d.tag));
  if (general.length) {
    add('project cards a generation after playing a discount on every card (`cardsPlayedPerGen`)', W.cardsPlayedPerGen,
      sum(general.map((r) => r.discount.laterProjectCards)) / sum(general.map((r) => r.gensAfter + W.currentGenShare)), `${general.length} plays of ${new Set(general.map((r) => r.card)).size} cards`, 'cards',
      'the generation of the play counts as half, as the model counts it');
  }
  add('`tradesPerGen`: trades a player makes a generation', W.tradesPerGen, sum(games.map((g) => g.trades)) / pg, `${pg} player-generations`, 'trades', 'fleets per player are not in the log; the weight is per fleet');
  add('`citiesPerGenPerPlayer`', W.citiesPerGenPerPlayer, sum(games.map((g) => g.citiesPlaced)) / pg, `${pg} player-generations`, 'cities');
  add('`coloniesPerGenPerPlayer`', W.coloniesPerGenPerPlayer, sum(games.map((g) => g.coloniesBuilt)) / pg, `${pg} player-generations`, 'colonies');
  add('`venusStepsPerGen`: Venus steps the table raises a generation', W.venusStepsPerGen, mean(games.map((g) => g.globalsPerGeneration[g.globalsPerGeneration.length - 1].venus / 2 / g.generations)), `${games.length} games`, 'steps');
  add('`lastGenPrior` for 4 and 5 players', W.lastGenPrior[4], mean(lengths), `${games.length} games`, 'generations', `median ${median(lengths)}`);
  const city = rows.filter((r) => r.tiles.cities === 1 && r.tiles.cityVpUnknown === 0 && r.play.tiles.some((t) => t.what === 'city tile' && /^\d+$/.test(t.space)));
  const cityEarly = city.filter((r) => r.gensAfter >= W.cityVpGens), cityLast = city.filter((r) => r.gensAfter === 0);
  if (cityEarly.length) add(`\`cityVpEarly\`: VP of a city placed with ${W.cityVpGens}+ phases left`, W.cityVpEarly, mean(cityEarly.map((r) => r.tiles.cityVp)), `${cityEarly.length} cities placed by cards`, 'VP');
  if (cityLast.length) add('`cityVpLate`: VP of a city placed in the last generation', W.cityVpLate, mean(cityLast.map((r) => r.tiles.cityVp)), `${cityLast.length} cities placed by cards`, 'VP');
  const one = (what) => rows.filter((r) => r.play.tiles.length === 1 && r.play.tiles[0].what === what && r.type !== 'corporation');
  // Tharsis Republic pays its owner 3 M€ on each of their cities with no card named in the log; those rows are left out.
  const tharsis = new Set(rows.filter((r) => r.card === 'Tharsis Republic').map((r) => r.game.id + r.player.color));
  const oc = one('ocean tile'), gr = one('greenery tile'), ci = one('city tile').filter((r) => !tharsis.has(r.game.id + r.player.color));
  if (oc.length) add('`oceanBonus`: M€ of placement bonus with an ocean', W.oceanBonus, mean(oc.map((r) => r.tiles.bonusValue)), `${oc.length} cards placing one ocean`, 'M€', 'placement bonus and ocean rebate as logged with the tile, at the model\'s prices for plants, metals and cards');
  if (gr.length) add('`greeneryBonus`', W.greeneryBonus, mean(gr.map((r) => r.tiles.bonusValue)), `${gr.length} cards placing one greenery`, 'M€', 'same measure');
  if (ci.length) add('`cityBonus`', W.cityBonus, mean(ci.map((r) => r.tiles.bonusValue)), `${ci.length} cards placing one city`, 'M€', 'same measure; Tharsis Republic\'s owners left out');
  const stepRows = rows.filter((r) => r.tr.stepsDeclared > 0);
  const declared = sum(stepRows.map((r) => r.tr.stepsDeclared)), applied = sum(stepRows.map((r) => sum(Object.values(r.tr.steps))));
  add('a declared track step takes effect when the card is played', 1, applied / declared, `${declared} declared steps on ${stepRows.length} cards`, 'share', 'the model discounts by its own chance the track is open; this is the realized share');
  const draw = rows.filter((r) => has(r, 'draw') && notRated(r));
  P('## 6. Weights and assumptions against the record',
    'Sorted by relative gap. "Model" is the weight in `value.js` `WEIGHTS`; "observed" is the same quantity counted in the ledger.',
    table(['Assumption', 'Model', 'Observed', 'Gap', 'Rests on', 'Note'], A.sort((a, b) => b.rel - a.rel).map((x) => [x.name, f2(x.model), f2(x.observed), `${signed(100 * (x.observed - x.model) / x.model).replace('.0', '')}%`, x.n, x.note])));
  const structural = [];
  for (const c of classStats) {
    if (c.n >= 10 && Math.abs(c.gap) > 2 * c.se && Math.abs(c.gap) >= 1) structural.push(`- **${c.label}** (${c.key} part): the model is ${c.gap > 0 ? 'low' : 'high'} by ${f1(Math.abs(c.gap))} M€ a card, ${f1(c.pt)} predicted against ${f1(c.re)} realized, over ${c.n} rows of ${c.cards} cards.`);
  }
  P('Structural gaps from section 1 (more than two standard errors):', structural.join('\n') || '- none');
  void draw;
}

// --- 7. what the ledger cannot say ------------------------------------------------------------------------------------
P('## 7. What the ledger cannot say',
  [
    '- **Prices.** Whether a VP is worth 12 M€ at the end, money 15% a generation, a plant 1.9 M€: both columns use the model\'s price, so `vpEnd`, `reinvestRate`, `card`, `steelUse`, `plantUse` and the like are untouched. Only wins, or a controlled comparison, can move them.',
    '- **Counterfactuals.** What the player would have done with the M€ or the turn otherwise; whether an unused action was affordable; whether a card was held for generations before it was played (the hand is not recorded).',
    '- **Cards not played.** The ledger has only cards that reached a tableau. A card the model ranks high that nobody played is absent, not refuted; cards that were played were chosen by people who thought them good in that position, so realized values flatter every card.',
    '- **Tags.** The `tags` part of a prediction (milestones, awards, requirements, triggers on other cards) has no realized column; triggered gains are credited to the card the log names, the one with the trigger.',
    '- **Hand-rated cards.** For the cards valued by a hand rating the realized figure is what the log shows (VP, block gains, named gains, logged action gains) and misses discounts on a single play, copied effects, trade bonuses and the like: a lower bound.',
    '- **Attribution inside a block.** A gain by the acting player that came from another of their own untagged triggers (a corporation paying on a city, for one) is counted for the card being played. Resources a card received from trades and colonies are counted for no card.',
    '- **Standard-resource use.** Whether the plants, heat or steel a card gave were ever converted. The model\'s `heatUse` and `plantUse` cannot be checked per card.',
    '- **Independence.** Rows from one game share its length and its table; fourteen games are fourteen draws of game length, not two thousand.',
  ].join('\n'));

fs.writeFileSync(path.join(dir, 'REPORT.md'), out.join('\n'));

// --- the picture: realized minus predicted, by class ------------------------------------------------------------------
{
  // Static VP and plain production are left out of the picture: with the true length on both sides they agree by
  // construction (the table has them), and a row of zeros would read as confirmation.
  const cs = classStats.filter((c) => c.n >= 5 && c.label !== 'Static VP' && !/production \(/.test(c.label));
  const Wd = 980, labelW = 330, right = 150, top = 112, rowH = 32, plotW = Wd - 28 - labelW - right;
  const lim = Math.max(8, Math.ceil(Math.max(...cs.map((c) => Math.abs(c.gap) + 2 * (c.se || 0))) / 4) * 4);
  const x = (v) => 28 + labelW + plotW / 2 + Math.max(-lim, Math.min(lim, v)) / lim * plotW / 2;
  const H = top + cs.length * rowH + 62;
  const ink = '#0b0b0b', grey = '#52514e', grid = '#e6e5e1', blue = '#2a78d6';
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${Wd}" height="${H}" viewBox="0 0 ${Wd} ${H}" font-family="-apple-system, 'Helvetica Neue', Arial, sans-serif">
<rect width="${Wd}" height="${H}" fill="#fcfcfb"/>
<text x="28" y="38" font-size="21" font-weight="600" fill="${ink}">Where the valuation model is high or low, by kind of effect</text>
<text x="28" y="62" font-size="13.5" fill="${grey}">Realized minus predicted, M€ per card at the moment of play, with the true game length on both sides. ${games.length} games.</text>
<text x="28" y="81" font-size="13.5" fill="${grey}">Dot: mean. Bar: ±2 standard errors, rows treated as independent (they are not: read the bars as too short).</text>`;
  for (let t = -lim; t <= lim; t += lim / 4) {
    svg += `<line x1="${x(t)}" y1="${top}" x2="${x(t)}" y2="${top + cs.length * rowH}" stroke="${t === 0 ? '#8a8985' : grid}" stroke-width="1"/>`;
    svg += `<text x="${x(t)}" y="${top + cs.length * rowH + 18}" font-size="11.5" fill="${grey}" text-anchor="middle">${t > 0 ? '+' : ''}${t}</text>`;
  }
  svg += `<text x="${x(-lim)}" y="${top + cs.length * rowH + 40}" font-size="12" fill="${grey}">← model too high</text>`;
  svg += `<text x="${x(lim)}" y="${top + cs.length * rowH + 40}" font-size="12" fill="${grey}" text-anchor="end">model too low →</text>`;
  cs.forEach((c, i) => {
    const y = top + i * rowH + rowH / 2;
    const lo = c.gap - 2 * (c.se || 0), hi = c.gap + 2 * (c.se || 0);
    svg += `<text x="${28 + labelW - 12}" y="${y + 4.5}" font-size="13" fill="${ink}" text-anchor="end">${c.label.replace(/ \(.*\)$/, '').replace('&', '&amp;')}</text>`;
    svg += `<line x1="${x(lo)}" y1="${y}" x2="${x(hi)}" y2="${y}" stroke="${blue}" stroke-width="2" stroke-linecap="round"/>`;
    svg += `<circle cx="${x(c.gap)}" cy="${y}" r="5" fill="${blue}" stroke="#fcfcfb" stroke-width="2"><title>${c.label}: ${signed(c.gap)} M€ a card (predicted ${f1(c.pt)}, realized ${f1(c.re)}), ${c.n} rows</title></circle>`;
    svg += `<text x="${Wd - right + 8}" y="${y + 4.5}" font-size="12.5" fill="${ink}">${signed(c.gap)}<tspan fill="${grey}">  ·  ${c.n} rows</tspan></text>`;
  });
  svg += '</svg>';
  fs.writeFileSync(path.join(dir, 'gap-by-class.svg'), svg);
}
console.log(`wrote ${path.join(dir, 'REPORT.md')} (${out.length} lines) and gap-by-class.svg`);
