'use strict';
// Mechanical playbook checks (no model needed): `stocks` = every stockpile with its VP sink, `races` = opponent corps
// (incl. forced first actions) + milestone/award races measured as distance to threshold.

// Full card text (description + action/effect rows from renderData), same as the brief shows.
const desc = (T, name) => T.cardText(T.cardDef(name), 2000) || '';

// Stock -> sink table for us. Flags stock with no sink and plants >= 8 (never hold a removable pile).
function stocks(T) {
  const v = T.v, g = v.game, p = v.thisPlayer;
  const hand = (v.cardsInHand || []).map((c) => ({name: c.name, cost: c.calculatedCost ?? T.cardDef(c.name)?.cost ?? 0,
    tags: T.cardDef(c.name)?.tags || [], type: T.cardDef(c.name)?.type}));
  const tableau = p.tableau.map((c) => c.name);
  const max = require('./clock.js').maxima(g); // the tracks are longer on Amazonis Planitia
  const open = {temp: g.temperature < max.temperature, o2: g.oxygenLevel < max.oxygen, oceans: g.oceans < max.oceans, venus: g.venusScaleLevel < max.venus};
  const fleetsFree = Math.max(0, (p.fleetSize || 0) - (p.tradesThisGeneration || 0));
  const usesOf = (res) => tableau.filter((n) => new RegExp(`spend \\d+ ${res}|${res} may be used`, 'i').test(desc(T, n)));
  const L = [`STOCKS gen ${g.generation} ${g.phase} (sink = what turns it into VP before the end)`];
  const row = (label, amt, prod, sinks, warn) =>
    L.push(`  ${label.padEnd(7)} ${String(amt).padStart(3)} (+${prod})  ${sinks.length ? sinks.join('; ') : 'NO SINK'}${warn ? '  !! ' + warn : ''}`);

  const mcSinks = [];
  const playable = hand.filter((c) => c.cost <= p.megacredits + p.steel * p.steelValue + p.titanium * p.titaniumValue);
  if (playable.length) mcSinks.push('cards: ' + playable.map((c) => `${c.name} ${c.cost}`).join(', '));
  if (open.o2) mcSinks.push('greenery SP 23 (+TR)'); else mcSinks.push('greenery SP 23 (no TR)');
  if (open.temp) mcSinks.push('asteroid SP 14'); if (open.oceans) mcSinks.push('aquifer SP 18'); if (open.venus) mcSinks.push('air scrapping 15');
  row('M€', p.megacredits, p.megacreditProduction, mcSinks);

  const steelCards = hand.filter((c) => c.tags.includes('building')).map((c) => c.name).concat(usesOf('steel'));
  row('steel', p.steel, p.steelProduction, steelCards, p.steel + p.steelProduction > 0 && !steelCards.length ? 'steel with no building card' : '');

  const tiCards = hand.filter((c) => c.tags.includes('space')).map((c) => c.name).concat(usesOf('titanium'));
  if (fleetsFree) tiCards.push(`trade fee (3 Ti, ${fleetsFree} fleet free)`);
  row('ti', p.titanium, p.titaniumProduction, tiCards, p.titanium + p.titaniumProduction > 0 && !tiCards.length ? 'titanium with no space card' : '');

  const plantSinks = open.o2 ? ['greenery at 8 (+TR)'] : ['greenery at 8 (no TR, still tile VP)'];
  row('plants', p.plants, p.plantProduction, plantSinks, p.plants >= 8 ? 'CONVERT NOW (8+ plants is a removal target)' : '');

  const enSinks = usesOf('energy');
  if (fleetsFree) enSinks.push(`trade (3 energy, ${fleetsFree} fleet free)`);
  row('energy', p.energy, p.energyProduction, enSinks.length ? enSinks : ['becomes heat at production']);

  const heatSinks = open.temp ? ['temperature at 8 (+TR)'] : usesOf('heat');
  row('heat', p.heat, p.heatProduction, heatSinks, !open.temp && !heatSinks.length && p.heat + p.heatProduction > 0 ? 'temperature maxed' : '');

  const dead = hand.filter((c) => c.cost > 0 && !playable.includes(c));
  if (dead.length) L.push(`  unaffordable now: ${dead.map((c) => `${c.name} ${c.cost}`).join(', ')} (sell 1 M€ each if they can't be played before the end)`);
  return L.join('\n');
}

// Opponent corps (effect + forced first action) and every open race in distance-to-threshold form.
function races(T) {
  const v = T.v, g = v.game, me = v.thisPlayer.color;
  const L = ['CORPS (read before any race):'];
  for (const o of v.players) {
    const corp = o.tableau.find((c) => T.cardDef(c.name)?.type === 'corporation');
    if (!corp) continue;
    const d = desc(T, corp.name);
    const first = /first action/i.test(d) ? '  [FORCED FIRST ACTION: ' + (d.match(/first action[^.|]*/i) || [''])[0] + ']' : '';
    L.push(`  ${o.color}${o.color === me ? ' (us)' : ''}: ${corp.name} — ${d.slice(0, 160)}${first}`);
  }
  const claimed = g.milestones.filter((m) => m.color).length;
  L.push(`MILESTONES (${claimed}/3 claimed)` + (claimed >= 3 ? ': all gone' : ':'));
  if (claimed < 3) for (const m of g.milestones.filter((x) => !x.color)) {
    const need = Number(((T.ma?.[m.name] || '').match(/\d+/) || [])[0]);
    const rows = m.scores.map((s) => ({c: s.color, s: s.score, d: Number.isFinite(need) ? Math.max(0, need - s.score) : '?', ok: s.claimable}))
      .sort((a, b) => (a.d === '?' ? 99 : a.d) - (b.d === '?' ? 99 : b.d));
    L.push(`  ${m.name} (need ${Number.isFinite(need) ? need : '?'}): ` + rows.map((r) => `${r.c}${r.c === me ? '*' : ''} ${r.s}${r.ok ? '!' : ` (-${r.d})`}`).join(', '));
    // What the numbers mean for this turn. Two milestones were lost by one step or one turn (Hoverlord, twice), and
    // one that could simply be bought (Gambler: 30 M€ with 32 in hand) was read as a race and never priced.
    const mine = rows.find((r) => r.c === me), rivalsReady = rows.filter((r) => r.c !== me && r.ok).map((r) => r.c);
    const rivalsNear = rows.filter((r) => r.c !== me && !r.ok && r.d !== '?' && r.d <= 1).map((r) => r.c);
    const mc = v.thisPlayer.megacredits, last = claimed === 2 ? ' It is the LAST slot.' : '';
    if (mine?.ok) L.push(`    >>> YOU CAN CLAIM ${m.name} NOW: 8 M€ for 5 VP (you have ${mc}).${rivalsReady.length ? ` ${rivalsReady.join(', ')} can too: claim it as your FIRST action this turn.` : ''}${last}`);
    else if (rivalsReady.length) L.push(`    !! ${rivalsReady.join(', ')} can claim ${m.name} on their next turn.${last}`);
    const fundN = /^Fund (\d+) awards/i.exec(T.ma?.[m.name] || '');
    if (fundN && mine && !mine.ok) {
      const fundedNow = g.awards.filter((a) => a.color).length, missing = Number(fundN[1]) - mine.s;
      const price = [8, 14, 20].slice(fundedNow, fundedNow + missing).reduce((x, y) => x + y, 0);
      if (missing > 0 && fundedNow + missing <= 3) L.push(`    BUYABLE: fund ${missing} award(s) for ${price} M€, then claim for 8 = ${price + 8} M€ for 5 VP plus whatever the awards pay (you have ${mc}).`);
    } else if (mine && !mine.ok && mine.d === 0) {
      L.push(`    the count meets the number in the rule but the server says it is not claimable: read the rule again (${T.ma?.[m.name] ?? 'no description'}).`);
    } else if (mine && !mine.ok && mine.d !== '?' && mine.d <= 2) {
      L.push(`    you are ${mine.d} short${rivalsNear.length ? `; ${rivalsNear.join(', ')} within 1` : ''}: count the card actions and playable hand cards that close it, and the turn order, before anything else this turn.${last}`);
    }
  }
  const funded = g.awards.filter((a) => a.color).length;
  L.push(`AWARDS (${funded}/3 funded, next costs ${[8, 14, 20][funded] ?? '-'} M€):`);
  for (const a of g.awards) {
    const s = [...(a.scores || [])].sort((x, y) => y.score - x.score);
    if (!s.length) { L.push(`  ${a.name}${a.color ? ' [FUNDED ' + a.color + ']' : ''}: no scores`); continue; }
    const mine = a.scores.find((x) => x.color === me)?.score ?? 0;
    const lead = s[0].score, rank = 1 + s.filter((x) => x.score > mine).length;
    const margin = rank === 1 ? mine - (s.find((x) => x.color !== me)?.score ?? 0) : mine - lead;
    L.push(`  ${a.name}${a.color ? ' [FUNDED ' + a.color + ']' : ''} (${T.ma?.[a.name] ?? 'no description'}): ` + s.map((x) => `${x.color}${x.color === me ? '*' : ''} ${x.score}`).join(', ') +
      ` | us rank ${rank}, margin ${margin >= 0 ? '+' : ''}${margin}`);
    // Awards were funded while behind and left unfunded while leading with one slot open (2026-12-13, 2026-12-20).
    const price = [8, 14, 20][funded], canPay = (o) => o.megacredits >= price;
    if (!a.color && funded < 3 && rank === 1 && margin > 0) {
      const others = v.players.filter((o) => o.color !== me && canPay(o)).map((o) => o.color);
      L.push(`    you lead by ${margin}: funding costs ${price} M€ for 5 VP if the lead holds.${funded === 2 ? ` LAST slot${others.length ? `, and ${others.join(', ')} can afford to take it for something else` : ''}.` : ''}`);
    } else if (a.color && rank > 2) {
      L.push(`    funded and you are ${rank}${rank === 3 ? 'rd' : 'th'}: second place is ${s[1].score}; reaching it is worth 2 VP.`);
    }
  }
  return L.join('\n');
}


// Per-rival threat view for planning: engines in play (actions, VP accumulators with their resources), top tags,
// VP-card share, and the cards WE passed them in the draft (likely in hand) that carry VP or feed their engines.
function rivals(T) {
  const fs = require('fs'), path = require('path');
  const v = T.v, me = v.thisPlayer.color, L = [];
  let passed = '';
  try { passed = fs.readFileSync(path.join(process.env.TM_CACHE_DIR || path.join(__dirname, '..', 'cache'), 'live', `${v.game.spectatorId}-${me}`, 'passed.md'), 'utf8'); } catch { /* none */ }
  const inPlay = new Set(v.players.flatMap((o) => (o.tableau || []).map((c) => c.name)));
  const tagsOf = (o) => (Array.isArray(o.tags) ? Object.fromEntries(o.tags.map((t) => [t.tag, t.count])) : {...(o.tags || {})});
  for (const o of v.players.filter((x) => x.color !== me)) {
    const b = o.victoryPointsBreakdown || {}, tg = tagsOf(o);
    const top = Object.entries(tg).filter(([, n]) => n > 0).sort((x, y) => y[1] - x[1]).slice(0, 5).map(([t, n]) => `${t}${n}`).join(' ');
    L.push(`${o.color} ${o.tableau?.[0]?.name || ''}: VP ${b.total} (TR ${b.terraformRating} cards ${b.victoryPoints} aw ${b.awards} ms ${b.milestones} tiles ${(b.greenery || 0) + (b.city || 0)}) | MC ${o.megacredits}(+${o.megacreditProduction}) pl ${o.plants}(+${o.plantProduction}) he ${o.heat}(+${o.heatProduction}) ti ${o.titanium} | hand ${o.cardsInHandNbr} | ${top}`);
    const eng = (o.tableau || []).map((c) => ({c, d: T.cardDef(c.name)})).filter(({c, d}) => d && (typeof d.victoryPoints === 'object' || d.hasAction || c.resources))
      .map(({c, d}) => `${c.name}${c.resources ? `[${c.resources}]` : ''}${typeof d.victoryPoints === 'object' ? ' VP/res' : ''}${d.hasAction ? ' act' : ''}`);
    if (eng.length) L.push(`  engines: ${eng.join(', ')}`);
    const got = [...passed.matchAll(new RegExp(`-> ${o.color}: ([^(\n]*)`, 'g'))].flatMap((m) => m[1].split(',').map((x) => x.trim()).filter(Boolean))
      .filter((n) => !inPlay.has(n));
    const hot = got.filter((n) => { const d = T.cardDef(n); return d && (d.victoryPoints || (d.tags || []).some((t) => (tg[t] || 0) >= 2)); });
    if (got.length) L.push(`  passed to them (may have been passed on), not in play (${got.length}): ${hot.length ? 'VP/tag-fit: ' + hot.join(', ') : 'none with VP/tag fit'}`);
  }
  return L.join('\n');
}

// What a milestone counts, when that is something printed on a card: {label, of(card)} where of() is how many a
// card adds once played, or undefined for a milestone that counts anything else (tiles, production, resources).
// The rules are the engine's (src/server/milestones): a tag milestone counts the listed tags and every wild tag,
// never an event's tags; Legend counts events; Tactician counts cards with requirements that are neither events
// nor preludes; Tycoon counts blue and green cards.
function milestoneCount(def) {
  if (!def || !def.threshold) return undefined;
  const d = def.description || '';
  if (def.tags) {
    if (/\d+ \w+ tags?,/i.test(d)) return undefined; // "2 Earth tags, 2 Venus tags, and 2 Jovian tags": a minimum, not a sum
    const tags = def.tags.filter((t) => t !== 'wild');
    return {label: `${def.threshold} ${tags.join('/')} tags`,
      of: (c) => (c.type === 'event' ? 0 : (c.tags || []).filter((t) => tags.includes(t) || t === 'wild').length)};
  }
  if (/event pile/i.test(d)) return {label: `${def.threshold} events`, of: (c) => (c.type === 'event' ? 1 : 0)};
  if (/cards with requirements/i.test(d)) {
    return {label: `${def.threshold} cards with requirements`, of: (c) => (c.type !== 'event' && c.type !== 'prelude' && (c.requirements || []).length ? 1 : 0)};
  }
  // Not T. Collector ("3 sets of automated, active and event project cards in play"): that one counts sets.
  if (/^Have \d+ (project cards in play|blue and green cards)/i.test(d)) return {label: `${def.threshold} blue or green cards`, of: (c) => (c.type === 'active' || c.type === 'automated' ? 1 : 0)};
  return undefined;
}

/**
 * The opening offer against this game's milestones that count tags or card types: how many of the needed tags
 * each offered corporation, prelude and project card would supply.
 *
 * `offer` is `{corporations, preludes, projects}`, each `{names, max}` (max = how many may be kept; every project
 * card may be bought). `cardOf(name)` returns `{tags, type, requirements}`; `defs` is ma-effects.json's
 * `milestones`. Returns one row per milestone the offer could carry at least half way:
 * `{name, label, threshold, total, projects, preludes, corporations}`, the last three `[{name, n}]`. `total` is
 * every project card, plus the best `max` preludes and corporations.
 *
 * In one audited game two power cards were discarded 29 seconds in, and V. Electrician, which they would have
 * completed, went to a rival: about 5 VP.
 */
function openingMilestones(view, offer, cardOf, defs) {
  const rows = [];
  for (const m of view.game.milestones || []) {
    const count = milestoneCount((defs || {})[m.name]);
    if (!count || m.color || m.playerName) continue;
    const supply = (group) => (group?.names || []).map((name) => ({name, n: count.of(cardOf(name) || {})})).filter((x) => x.n > 0);
    const best = (list, max) => [...list].sort((a, b) => b.n - a.n).slice(0, max ?? list.length).reduce((s, x) => s + x.n, 0);
    const projects = supply(offer.projects), preludes = supply(offer.preludes), corporations = supply(offer.corporations);
    const threshold = (defs || {})[m.name].threshold;
    const total = best(projects) + best(preludes, offer.preludes?.max) + best(corporations, offer.corporations?.max);
    if (total * 2 >= threshold) rows.push({name: m.name, label: count.label, threshold, total, projects, preludes, corporations});
  }
  return rows;
}

/** The rows of `openingMilestones` as lines: `V. Electrician (4 power tags): A 1, B 1; corporation Thorgate 1 -> 3 of 4 on offer`. */
function openingMilestoneLines(rows) {
  const list = (xs, sep = ', ') => xs.slice(0, 6).map((x) => `${x.name} ${x.n}`).join(sep) + (xs.length > 6 ? ` and ${xs.length - 6} more` : '');
  return rows.map((r) => {
    const parts = [];
    if (r.projects.length) parts.push(list(r.projects));
    if (r.preludes.length) parts.push(`prelude ${list(r.preludes)}`);
    if (r.corporations.length) parts.push(`corporation ${list(r.corporations, ' or ')}`);
    return `${r.name} (${r.label}): ${parts.join('; ')} -> ${r.total} of ${r.threshold} on offer`;
  });
}

module.exports = {stocks, races, rivals, openingMilestones, openingMilestoneLines, milestoneCount};
