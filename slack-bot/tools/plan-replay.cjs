#!/usr/bin/env node
'use strict';
// How wrong is the plan pricer's rollout when the plan is exactly what the seat went on to do?
//
// For a recorded game: take the seat's position from a `brief` it printed at the start of a generation (the
// transcript), take every play it made from then on from the league record's log (cards, standard projects,
// card actions, conversions, trades, claims, fundings, purchases, sales), roll that out with
// scripts/plan.js to the generation the game really ended in, and set the predicted final VP by source beside
// the real one. What is left is what the rollout does not see: rivals, cards drawn, the real pace of the tracks.
//
// Usage: node plan-replay.cjs <games dir> <league dir> [--gen 3] [--json] [slug ...]
//        node plan-replay.cjs <games dir> <league dir> --step      one generation ahead, from each brief to the next
//        node plan-replay.cjs --score <league record .json(.gz)> <forecasts.jsonl>    the plan records of a seat's forecast log against the end state
//   <games dir>/<slug>/logs/*.jsonl                       the seat's transcripts
//   <games dir>/<slug>/league-<slug>.summary.json         names the league record (id)
//   <league dir>/games/<id>.json.gz                       {summary, log, final}
// Reads only; prints a table. Nothing here is used by the driver.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const SKILL = path.join(__dirname, '..', 'claude-skill', 'terraforming-mars');
const P = require(path.join(SKILL, 'scripts', 'plan.js'));

/** The driver calls of a recorded run with their outputs, in order (claude-lab/tools/endgame/transcript.js). */
function calls(file) {
  const uses = new Map(), out = [];
  let i = 0;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const c = j.message && j.message.content;
    if (!Array.isArray(c)) continue;
    for (const b of c) {
      if (b.type === 'tool_use') uses.set(b.id, {i: i++});
      else if (b.type === 'tool_result' && uses.has(b.tool_use_id)) {
        out.push({...uses.get(b.tool_use_id), out: typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join('\n')});
      }
    }
  }
  return out.sort((a, b) => a.i - b.i);
}

const COLONY_TRADE = {Luna: [1, 2, 4, 7, 10, 13, 17], Ceres: [1, 2, 3, 4, 6, 8, 10], Io: [2, 3, 4, 6, 8, 10, 13], Ganymede: [0, 1, 2, 3, 4, 5, 6],
  Triton: [0, 1, 1, 2, 3, 4, 5], Miranda: [0, 1, 1, 2, 2, 3, 3], Titan: [0, 1, 1, 2, 3, 3, 4], Enceladus: [0, 1, 2, 3, 4, 4, 5]};

/** The view the driver had when it printed this `brief`, as far as the text carries it. */
function parseBrief(text, gameOptions) {
  const L = text.split('\n'), find = (re) => L.find((l) => re.test(l)) || '';
  const head = /^GEN (\d+) phase (\w+) \| temp (-?\d+)C o2 (\d+)% oceans (\d+)(?:\/\d+)?(?: venus (\d+)%)?/.exec(find(/^GEN \d+ phase/));
  const me = /^ME (.+?) \((\w+)\) TR (\d+)(?: VP (\d+) \(TR \d+ ms (\d+) aw (\d+) green (\d+) city (\d+) cards (-?\d+)\))?/.exec(find(/^ME /));
  const i0 = L.findIndex((l) => /^ME /.test(l));
  const res = /MC (-?\d+)\(\+(-?\d+)\) St (\d+)\(\+(-?\d+)\) Ti (\d+)\(\+(-?\d+)\) Pl (\d+)\(\+(-?\d+)\) En (\d+)\(\+(-?\d+)\) He (\d+)\(\+(-?\d+)\) \| steel worth (\d+) ti worth (\d+) \| cities (\d+)(?: colonies (\d+) fleet (\d+) trades (\d+))?/.exec(L[i0 + 1]);
  if (!head || !me || !res) throw new Error('not a full brief');
  const n = (x) => Number(x || 0);
  const tags = Object.fromEntries([...((/tags: ([^|]*)/.exec(L[i0 + 2]) || [, ''])[1]).matchAll(/([a-z]+)(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  const used = ((/blue actions used: (.*)$/.exec(L[i0 + 2]) || [, '-'])[1]).split(', ').filter((x) => x && x !== '-');
  const tableau = ((/^\s+tableau: (.*)$/.exec(L[i0 + 3]) || [, ''])[1]).split(', ').filter(Boolean).map((s) => { const m = /^(.*?)(?:\[(\d+)\])?$/.exec(s); return {name: m[1], resources: n(m[2])}; });
  const hand = [];
  const h0 = L.findIndex((l) => /^HAND \(/.test(l));
  for (let i = h0 + 1; h0 >= 0 && i < L.length; i++) {
    const m = /^ {2}- (.+?) \$(\d+)/.exec(L[i]);
    if (m) hand.push({name: m[1], calculatedCost: Number(m[2])});
    else if (!/^ {4,}/.test(L[i])) break;
  }
  const scores = (s) => [...s.matchAll(/(\w+):(-?\d+)/g)].map((m) => ({color: m[1], score: Number(m[2])}));
  const ma = (re) => ((re.exec(text) || [, ''])[1]).split('; ').filter(Boolean).map((s) => {
    const by = /^(.*?) (?:CLAIMED|FUNDED) by (\w+)/.exec(s), name = by ? by[1] : s.replace(/\s*!?\s*\{.*$/, '').trim();
    return {name: name.replace(/^!\s*/, ''), color: by ? by[2] : undefined, scores: scores(s)};
  });
  const colonies = [];
  const c0 = L.findIndex((l) => /^COLONIES/.test(l));
  for (let i = c0 + 1; c0 >= 0 && i < L.length && /^ {2}\S/.test(L[i]); i++) {
    const m = /^ {2}(\w+) (.+?) trade (.*)$/.exec(L[i]);
    if (!m) continue;
    const owners = m[2] === '-' ? [] : m[2].split(/[ ,]+/).filter((x) => /^[a-z]+$/.test(x));
    const val = Number((/(\d+)\s*$/.exec(m[3]) || [0, 0])[1]), tr = COLONY_TRADE[m[1]];
    colonies.push({name: m[1], colonies: owners, isActive: true, trackPosition: tr ? Math.max(0, tr.indexOf(val)) : 1});
  }
  const tagsOf = (line) => Object.fromEntries([...((/tags: ([^|]*)/.exec(line || '') || [, ''])[1]).matchAll(/([a-z]+)(\d+)/g)].map((m) => [m[1], Number(m[2])]));
  const others = L.map((l, i) => [l, i]).filter(([l]) => /^OPP /.test(l)).map(([l, i]) => { const m = /^OPP (.+?) \((\w+)\)/.exec(l);
    return {name: m[1], color: m[2], citiesCount: Number((/cities (\d+)/.exec(L[i + 1] || '') || [0, 0])[1]), tags: tagsOf(L[i + 2])}; });
  const p = {name: me[1], color: me[2], terraformRating: n(me[3]), megacredits: n(res[1]), megacreditProduction: n(res[2]), steel: n(res[3]), steelProduction: n(res[4]),
    titanium: n(res[5]), titaniumProduction: n(res[6]), plants: n(res[7]), plantProduction: n(res[8]), energy: n(res[9]), energyProduction: n(res[10]), heat: n(res[11]), heatProduction: n(res[12]),
    steelValue: n(res[13]), titaniumValue: n(res[14]), citiesCount: n(res[15]), coloniesCount: n(res[16]), fleetSize: res[17] === undefined ? 0 : n(res[17]), tradesThisGeneration: n(res[18]),
    tags, tableau, actionsThisGeneration: used, cardCost: 3,
    victoryPointsBreakdown: me[4] === undefined ? undefined : {terraformRating: n(me[3]), milestones: n(me[5]), awards: n(me[6]), greenery: n(me[7]), city: n(me[8]), victoryPoints: n(me[9]), total: n(me[4])}};
  return {thisPlayer: p, players: [p, ...others], cardsInHand: hand,
    game: {generation: n(head[1]), phase: head[2], temperature: n(head[3]), oxygenLevel: n(head[4]), oceans: n(head[5]), venusScaleLevel: head[6] === undefined ? undefined : n(head[6]),
      gameOptions, milestones: ma(/^MILESTONES[^:]*: (.*)$/m), awards: ma(/^AWARDS[^:]*: (.*)$/m), colonies, spaces: [], passedPlayers: []}};
}

const SP_NAME = {'Power Plant:SP': 'power plant', 'Asteroid:SP': 'asteroid', 'Aquifer': 'aquifer', 'Greenery': 'greenery', 'City': 'city', 'Air Scrapping': 'air scrapping', 'Build Colony': 'colony'};
/** What `color` did from generation `gen0` on, as a plan: {gens: {gen: [items]}}; cards are taken as held (purchases are their own items). */
function planFromLog(rec, color, gen0, tableau) {
  const gens = {}, skipped = [];
  const inPlay = new Set(tableau);
  rec.log.forEach((entries, gi) => {
    const gen = gi + 1;
    if (gen < gen0) return;
    const items = (gens[gen] = []);
    entries.forEach((e, k) => {
      const d = e.data || [], who = d[0] && d[0].value, val = (i) => (d[i] ? d[i].value : undefined);
      if (who !== color) return;
      const msg = e.message;
      if (/^\$\{0\} played \$\{1\}/.test(msg)) {
        if (inPlay.has(val(1))) return;
        inPlay.add(val(1));
        // A colony the card builds is logged within the lines that follow it, before the player's next play.
        const next = entries.slice(k + 1).findIndex((x) => x.data && x.data[0] && x.data[0].value === color && /played|used|passed|ended turn|to trade/.test(x.message));
        const b = entries.slice(k + 1, next < 0 ? k + 8 : k + 1 + next).find((x) => x.message === '${0} built a colony on ${1}' && x.data[0].value === color);
        items.push({kind: 'card', name: val(1), held: true, colony: b ? b.data[1].value : undefined});
      }
      else if (/^\$\{0\} used \$\{1\} action/.test(msg)) items.push({kind: 'action', name: val(1)});
      else if (msg === '${0} used ${1} standard project') {
        const name = SP_NAME[val(1)];
        if (name === 'colony') {
          const b = entries.slice(k + 1, k + 6).find((x) => x.message === '${0} built a colony on ${1}' && x.data[0].value === color);
          items.push({kind: 'sp', name, colony: b ? b.data[1].value : undefined});
        } else if (name) items.push({kind: 'sp', name}); else if (val(1) !== 'Sell Patents') skipped.push(`gen ${gen}: standard project ${val(1)}`);
      } else if (msg === '${0} used ${1} standard action') {
        if (/plants/i.test(val(1))) items.push({kind: 'convert', name: 'plants'}); else if (/heat/i.test(val(1))) items.push({kind: 'convert', name: 'heat'}); else skipped.push(`gen ${gen}: ${val(1)}`);
      } else if (/^\$\{0\} spent .* to trade with \$\{[12]\}$/.test(msg)) {
        const fee = /:r:energy:/.test(msg) ? 'energy' : /:r:titanium:/.test(msg) ? 'titanium' : 'megacredits';
        items.push({kind: 'trade', name: val(d.length - 1), fee});
      } else if (msg === '${0} claimed ${1} milestone') items.push({kind: 'claim', name: val(1)});
      else if (msg === '${0} funded ${1} award') items.push({kind: 'fund', name: val(1)});
      else if (msg === '${0} ${1} ${2} card(s)' && val(1) === 'bought') items.push({kind: 'buy', n: Number(val(2))});
      else if (msg === '${0} sold ${1} patents') items.push({kind: 'sell', n: Number(val(1))});
    });
  });
  return {plan: {name: 'as played', gens}, skipped};
}

function replay(gamesDir, leagueDir, slug, gen) {
  const dir = path.join(gamesDir, slug);
  const summary = JSON.parse(fs.readFileSync(path.join(dir, `league-${slug}.summary.json`), 'utf8'));
  const rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(leagueDir, 'games', `${summary.id}.json.gz`))));
  let brief;
  for (const f of fs.readdirSync(path.join(dir, 'logs')).filter((x) => x.endsWith('.jsonl')).sort()) {
    for (const c of calls(path.join(dir, 'logs', f))) {
      const m = /^GEN (\d+) phase (drafting|research)/m.exec(c.out);
      if (!brief && m && Number(m[1]) >= gen && /^ME /m.test(c.out) && /^HAND \(/m.test(c.out)) brief = c.out.slice(c.out.search(/^GEN \d+ phase/m));
    }
  }
  if (!brief) throw new Error(`no brief with a hand at the start of generation ${gen} or later`);
  const view = parseBrief(brief, rec.final.game.gameOptions);
  const color = view.thisPlayer.color, last = rec.final.game.generation;
  const {plan, skipped} = planFromLog(rec, color, view.game.generation, view.thisPlayer.tableau.map((c) => c.name));
  const run = (opts) => P.rollout(view, plan, {fill: false, sensitivity: false, ...opts});
  const r = run({lastGen: last}), atForecast = run({}), forecast = atForecast.lastGen;
  const b = rec.final.players.find((p) => p.color === color).victoryPointsBreakdown;
  const actual = {terraformRating: b.terraformRating, milestones: b.milestones, awards: b.awards, greenery: b.greenery, city: b.city, victoryPoints: b.victoryPoints};
  const planned = Object.values(plan.gens).flat();
  return {slug, name: summary.name, color, fromGen: view.game.generation, lastGen: last, forecastLastGen: forecast, vpAtStart: r.vpNow,
    predicted: r.bySource, predictedTotal: r.vp, atForecastTotal: atForecast.vp, actual, actualTotal: b.total,
    error: Object.fromEntries(Object.keys(actual).map((k) => [k, r.bySource[k] - actual[k]])), errorTotal: r.vp - b.total,
    plays: planned.length, made: r.plays.length, unplayed: r.unplayed.map((f) => `gen ${f.gen} ${f.label}: ${f.why}`), skipped, notes: r.notes,
    cash: r.gens.map((g) => `${g.gen}:${g.cashBefore}>${g.cashAfter}`).join(' '), left: r.left};
}

/**
 * Sets the plan records of a forecasts.jsonl (plan.js `forecastRecord`) beside how the game ended: for each, the
 * error in final VP and by source, in the last generation, and in the generation of each card play.
 */
function scoreForecasts(rec, text) {
  const fin = rec.final, ids = new Set([fin.game.spectatorId, fin.game.id, rec.summary && rec.summary.id, rec.summary && rec.summary.name, fin.game.name].filter(Boolean));
  const rows = [];
  for (const line of String(text).split('\n')) {
    let f; try { f = JSON.parse(line); } catch { continue; }
    if (!f || f.kind !== 'plan' || !(ids.has(f.game) || ids.has(f.name))) continue;
    const p = fin.players.find((x) => x.color === f.color);
    if (!p) continue;
    const b = p.victoryPointsBreakdown, played = {};
    rec.log.forEach((entries, gi) => entries.forEach((e) => { if (/^\$\{0\} played \$\{1\}/.test(e.message) && e.data[0].value === f.color) played[e.data[1].value] = gi + 1; }));
    const cards = Object.entries(f.playGen || {}).filter(([k]) => !k.includes(':'));
    const timing = cards.map(([k, g]) => (played[k] === undefined ? null : g - played[k]));
    rows.push({plan: f.plan, generation: f.generation, phase: f.phase, lastGen: f.lastGen, lastGenError: f.lastGen - fin.game.generation, vp: f.vp, vpActual: b.total, vpError: f.vp - b.total,
      bySourceError: Object.fromEntries(Object.keys(f.vpBySource).map((k) => [k, f.vpBySource[k] - b[k]])),
      cardsPlanned: cards.length, cardsNeverPlayed: timing.filter((x) => x === null).length,
      meanGenerationsEarly: timing.filter((x) => x !== null).length ? timing.filter((x) => x !== null).reduce((t, x) => t - x, 0) / timing.filter((x) => x !== null).length : null});
  }
  return rows;
}

/**
 * One generation ahead: from each start-of-generation brief, the plays the seat made in that generation, and the
 * rollout's stocks, productions and TR at the start of the next against the next brief. No error can cascade.
 */
function stepErrors(gamesDir, leagueDir, slug) {
  const dir = path.join(gamesDir, slug);
  const summary = JSON.parse(fs.readFileSync(path.join(dir, `league-${slug}.summary.json`), 'utf8'));
  const rec = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(leagueDir, 'games', `${summary.id}.json.gz`))));
  const briefs = {}, rows = [];
  for (const f of fs.readdirSync(path.join(dir, 'logs')).filter((x) => x.endsWith('.jsonl')).sort()) {
    for (const c of calls(path.join(dir, 'logs', f))) {
      const m = /^GEN (\d+) phase drafting/m.exec(c.out);
      if (m && !briefs[m[1]] && /^ME /m.test(c.out) && /^HAND \(/m.test(c.out)) { try { briefs[m[1]] = parseBrief(c.out.slice(c.out.search(/^GEN \d+ phase/m)), rec.final.game.gameOptions); } catch { /* a cut brief */ } }
    }
  }
  const RES = ['megacredits', 'steel', 'titanium', 'plants', 'energy', 'heat'], PK = {megacredits: 'megacreditProduction', steel: 'steelProduction', titanium: 'titaniumProduction', plants: 'plantProduction', energy: 'energyProduction', heat: 'heatProduction'};
  for (const g of Object.keys(briefs).map(Number)) {
    const a = briefs[g], b = briefs[g + 1];
    if (!b) continue;
    const {plan} = planFromLog(rec, a.thisPlayer.color, g, a.thisPlayer.tableau.map((c) => c.name));
    const r = P.rollout(a, {gens: {[g]: plan.gens[g]}}, {fill: false, sensitivity: false, lastGen: g + 1}), next = r.gens[1], p = b.thisPlayer, d = {};
    for (const k of RES) { d[k] = next.stockBefore[k] - p[k]; d[`${k} production`] = next.prodBefore[k] - p[PK[k]]; }
    d.TR = next.trBefore - p.terraformRating;
    d['plays not made'] = r.gens[0].failed.length;
    rows.push({slug, gen: g, d});
  }
  return rows;
}

if (require.main === module && process.argv.includes('--step')) {
  const [gamesDir, leagueDir] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const rows = fs.readdirSync(gamesDir).filter((s) => fs.existsSync(path.join(gamesDir, s, 'logs'))).flatMap((s) => stepErrors(gamesDir, leagueDir, s));
  console.log(`one generation ahead, ${rows.length} pairs of start-of-generation briefs (predicted minus actual at the start of the next generation)`);
  for (const k of Object.keys(rows[0].d)) console.log(`  ${k.padEnd(24)} mean ${(rows.reduce((t, r) => t + r.d[k], 0) / rows.length).toFixed(2).padStart(6)}   mean |error| ${(rows.reduce((t, r) => t + Math.abs(r.d[k]), 0) / rows.length).toFixed(2)}`);
} else if (require.main === module && process.argv.includes('--score')) {
  const [recFile, logFile] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!recFile || !logFile) { console.error('usage: plan-replay.cjs --score <league record .json(.gz)> <forecasts.jsonl>'); process.exit(2); }
  const raw = fs.readFileSync(recFile), rows = scoreForecasts(JSON.parse(recFile.endsWith('.gz') ? zlib.gunzipSync(raw) : raw), fs.readFileSync(logFile, 'utf8'));
  console.log('plan            priced at   last gen (error)   VP predicted/actual (error)   by source (error)                              card plays: planned, never played, mean generations later than planned');
  for (const r of rows) {
    console.log(`${String(r.plan).padEnd(15)} gen ${String(r.generation).padEnd(2)} ${r.phase.padEnd(8)} ${r.lastGen} (${r.lastGenError >= 0 ? '+' : ''}${r.lastGenError})   ${r.vp}/${r.vpActual} (${r.vpError >= 0 ? '+' : ''}${r.vpError})   ` +
      `${Object.entries(r.bySourceError).map(([k, x]) => `${k.replace('terraformRating', 'TR').replace('victoryPoints', 'cards')} ${x >= 0 ? '+' : ''}${x}`).join(' ')}   ${r.cardsPlanned}, ${r.cardsNeverPlayed}, ${r.meanGenerationsEarly === null ? '-' : r.meanGenerationsEarly.toFixed(1)}`);
  }
  if (!rows.length) console.log('(no plan records for this game in the file)');
} else if (require.main === module) {
  const args = process.argv.slice(2), gi = args.indexOf('--gen'), gen = gi >= 0 ? Number(args[gi + 1]) : 3;
  const rest = args.filter((a, i) => !a.startsWith('--') && !(gi >= 0 && i === gi + 1));
  const [gamesDir, leagueDir, ...slugs] = rest;
  if (!gamesDir || !leagueDir) { console.error('usage: plan-replay.cjs <games dir> <league dir> [--gen 3] [--json] [slug ...]'); process.exit(2); }
  const list = slugs.length ? slugs : fs.readdirSync(gamesDir).filter((s) => fs.existsSync(path.join(gamesDir, s, 'logs')));
  const out = [];
  for (const slug of list) { try { out.push(replay(gamesDir, leagueDir, slug, gen)); } catch (e) { console.error(`${slug}: ${e.message}`); } }
  if (args.includes('--json')) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }
  const K = ['terraformRating', 'milestones', 'awards', 'greenery', 'city', 'victoryPoints'], H = ['TR', 'ms', 'aw', 'green', 'city', 'cards'];
  const pad = (s, n) => String(s).padStart(n);
  console.log(`${'game'.padEnd(26)} from>last  plays made | ${H.map((h) => pad(h, 11)).join('')} | ${pad('total', 13)}   (each cell: predicted/actual error)`);
  for (const r of out) {
    console.log(`${r.name.slice(0, 25).padEnd(26)} ${pad(r.fromGen, 3)}>${String(r.lastGen).padEnd(5)} ${pad(r.plays, 5)} ${pad(r.made, 4)} | ${K.map((k) => pad(`${r.predicted[k]}/${r.actual[k]} ${r.error[k] >= 0 ? '+' : ''}${r.error[k]}`, 11)).join('')} | ${pad(`${r.predictedTotal}/${r.actualTotal} ${r.errorTotal >= 0 ? '+' : ''}${r.errorTotal}`, 13)}`);
  }
  const abs = (f) => (out.reduce((t, r) => t + Math.abs(f(r)), 0) / out.length).toFixed(1), mean = (f) => (out.reduce((t, r) => t + f(r), 0) / out.length).toFixed(1);
  console.log(`${'mean error (mean |error|)'.padEnd(52)} | ${K.map((k) => pad(`${mean((r) => r.error[k])} (${abs((r) => r.error[k])})`, 11)).join('')} | ${pad(`${mean((r) => r.errorTotal)} (${abs((r) => r.errorTotal)})`, 13)}`);
  for (const r of out) {
    console.log(`\n${r.name}: forecast last gen at gen ${r.fromGen} was ${r.forecastLastGen} (real ${r.lastGen}), rolled out to it: ${r.atForecastTotal} VP (${r.atForecastTotal - r.actualTotal >= 0 ? '+' : ''}${r.atForecastTotal - r.actualTotal}); cash by gen ${r.cash}; left ${r.left.megacredits} M€`);
    if (r.unplayed.length) console.log(`  could not be made (${r.unplayed.length}):\n    ${r.unplayed.slice(0, 12).join('\n    ')}`);
    if (r.skipped.length) console.log(`  not read from the log: ${r.skipped.join('; ')}`);
  }
}
module.exports = {parseBrief, planFromLog, replay, scoreForecasts, stepErrors};
