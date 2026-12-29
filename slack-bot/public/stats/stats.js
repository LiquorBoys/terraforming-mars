// Draws the league page. All numbers come from compute.js; this file only lays them out.
// Names and game titles are other people's text, so they only ever reach the page through
// textContent, never as HTML.
import {cardPoints, cardReturns, computeLeague, disagreements, START_RATING, withoutPlayers} from './compute.js';

const DATA_URL = 'https://raw.githubusercontent.com/LiquorBoys/tm-league/main/games.json';
// ?data=some-file.json loads a file that sits next to this page instead (for previews).
const override = new URLSearchParams(location.search).get('data');
const source = override && /^[\w.-]+\.json$/.test(override) ? `./${override}` : DATA_URL;

// Players left off the page for now. Claude on Sonnet played two games in November 2026 and is not being run
// again for a while; the games it sat in stay in the record. Empty this list to bring it back.
const HIDDEN_PLAYERS = ['claude-sonnet'];

const SVG = 'http://www.w3.org/2000/svg';
function el(tag, attrs = {}, ...children) {
  const svg = ['svg', 'path', 'line', 'circle', 'text', 'rect', 'g'].includes(tag);
  const node = svg ? document.createElementNS(SVG, tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'text') node.textContent = v;
    else if (k === 'style') node.style.cssText = v;
    else node.setAttribute(k, v);
  }
  for (const c of children.flat()) if (c) node.append(c);
  return node;
}
const fmt = (n, digits = 0) => n.toLocaleString(undefined, {minimumFractionDigits: digits, maximumFractionDigits: digits});
const signed = (n, digits = 0) => (n > 0 ? '+' : n < 0 ? '−' : '±') + fmt(Math.abs(n), digits);
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, {month: 'short', day: 'numeric', year: 'numeric'}) : '');
// A player wears the colour they usually play in the game; one whose colour the page has no step for is grey.
const PLAYER_COLORS = ['blue', 'red', 'orange', 'yellow', 'green', 'black', 'purple', 'pink'];
const seriesColor = (p) => (PLAYER_COLORS.includes(p.color) ? `var(--player-${p.color})` : 'var(--context)');

// ---- one tooltip for the whole page: values lead, labels follow ----
const tip = document.getElementById('tip');
function showTip(evt, title, rows) {
  tip.replaceChildren();
  if (title) tip.append(el('div', {class: 'k', text: title}));
  for (const r of rows) {
    tip.append(el('div', {},
      r.color ? el('span', {class: 'ln', style: `border-color:${r.color}`}) : null,
      el('span', {class: 'v', text: r.value}), ' ', el('span', {class: 'k', text: r.label})));
  }
  tip.style.display = 'block';
  const box = tip.getBoundingClientRect();
  const at = evt.clientX !== undefined ? {x: evt.clientX, y: evt.clientY} : (() => { const b = evt.target.getBoundingClientRect(); return {x: b.left + b.width / 2, y: b.top}; })();
  tip.style.left = Math.max(8, Math.min(window.innerWidth - box.width - 8, at.x + 14)) + 'px';
  tip.style.top = Math.max(8, Math.min(window.innerHeight - box.height - 8, at.y + 14)) + 'px';
}
const hideTip = () => { tip.style.display = 'none'; };
/** Same details on hover and on keyboard focus. */
function withTip(node, title, rows) {
  node.setAttribute('tabindex', '0');
  node.addEventListener('pointermove', (e) => showTip(e, title, rows));
  node.addEventListener('pointerleave', hideTip);
  node.addEventListener('focus', (e) => showTip(e, title, rows));
  node.addEventListener('blur', hideTip);
  return node;
}

function tile(label, value, note) {
  return el('div', {class: 'tile'}, el('div', {class: 'label', text: label}), el('div', {class: 'value', text: value}), note ? el('div', {class: 'note', text: note}) : null);
}

function sparkline(p) {
  const pts = [{rating: START_RATING}, ...p.history];
  const w = 120, h = 26, pad = 5;
  const lo = Math.min(...pts.map((d) => d.rating)), hi = Math.max(...pts.map((d) => d.rating));
  const x = (i) => pad + (i * (w - 2 * pad)) / Math.max(1, pts.length - 1);
  const y = (v) => (hi === lo ? h / 2 : h - pad - ((v - lo) * (h - 2 * pad)) / (hi - lo));
  const d = pts.map((q, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(q.rating).toFixed(1)}`).join('');
  const last = pts.length - 1;
  return el('svg', {width: w, height: h, role: 'img', 'aria-label': `Rating over ${p.games} games, now ${Math.round(p.rating)}`},
    el('path', {d, fill: 'none', stroke: 'var(--text-muted)', 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round'}),
    el('circle', {cx: x(last), cy: y(pts[last].rating), r: 4, fill: seriesColor(p), stroke: 'var(--surface-1)', 'stroke-width': 2}));
}

function ratingsCard(league) {
  const rows = league.players.map((p, i) => el('tr', {},
    el('td', {class: 'num muted', text: i + 1}),
    el('td', {}, el('span', {class: 'key', style: `background:${seriesColor(p)}`}), el('span', {text: p.name})),
    el('td', {class: 'num', text: fmt(Math.round(p.rating))}),
    el('td', {class: 'num muted', text: signed(Math.round(p.lastDelta))}),
    el('td', {class: 'num', text: p.games}),
    el('td', {class: 'num', text: p.wins}),
    el('td', {}, sparkline(p))));
  return el('section', {class: 'card'},
    el('h2', {text: 'Ratings'}),
    el('div', {class: 'scroll'}, el('table', {},
      el('thead', {}, el('tr', {}, ...[['#', 'num'], ['Player'], ['Rating', 'num'], ['Last game', 'num'], ['Games', 'num'], ['Wins', 'num'], ['History']].map(([t, c]) => el('th', {class: c, text: t})))),
      el('tbody', {}, rows))));
}

// ---- Ratings over time: every player's line, in the colour they play ----
function ratingsChart(league) {
  const players = league.players;
  const card = el('section', {class: 'card'}, el('h2', {text: 'Ratings over time'}));
  if (players.length === 0) { card.append(el('p', {class: 'muted', text: 'Nobody has finished a recorded game yet.'})); return card; }

  const total = league.games.length;
  // Drawn at the width it is shown at, so the text stays its real size on a phone.
  const W = Math.max(300, Math.min(1000, document.getElementById('app').clientWidth - 42)), H = 300;
  // Names at the line ends need room; on a phone the legend carries them instead.
  const labelled = W >= 640;
  const m = {l: 44, r: labelled ? 168 : 16, t: 12, b: 30};
  const all = players.flatMap((p) => p.history.map((h) => h.rating)).concat(START_RATING);
  const step = 50;
  const lo = Math.floor((Math.min(...all) - 10) / step) * step, hi = Math.ceil((Math.max(...all) + 10) / step) * step;
  const x = (g) => m.l + (g * (W - m.l - m.r)) / Math.max(1, total);
  const y = (v) => m.t + ((hi - v) * (H - m.t - m.b)) / (hi - lo);
  const path = (p) => [{game: 0, rating: START_RATING}, ...p.history].map((h, i) => `${i ? 'L' : 'M'}${x(h.game).toFixed(1)},${y(h.rating).toFixed(1)}`).join('');

  const svg = el('svg', {width: W, height: H, viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Rating of ${players.map((p) => p.name).join(', ')} after each game`});
  for (let v = lo; v <= hi; v += step) {
    svg.append(el('line', {x1: m.l, x2: W - m.r, y1: y(v), y2: y(v), stroke: v === START_RATING ? 'var(--axis)' : 'var(--grid)', 'stroke-width': 1}));
    svg.append(el('text', {x: m.l - 8, y: y(v) + 4, 'text-anchor': 'end', text: fmt(v)}));
  }
  const ticks = [...new Set([1, Math.round(total / 2), total].filter((g) => g >= 1))];
  for (const g of ticks) svg.append(el('text', {x: x(g), y: H - 10, 'text-anchor': 'middle', text: `game ${g}`}));
  for (const p of players) svg.append(el('path', {d: path(p), fill: 'none', stroke: seriesColor(p), 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round'}));
  // A dot where each line ends, and on a wide screen the name beside it: labels keep their order and are pushed
  // apart to a line's height, with a leader back to a dot that is not level with its label.
  const ends = players.map((p) => ({p, x: x(p.history.at(-1).game), y: y(p.rating), ly: y(p.rating)})).sort((a, b) => a.y - b.y);
  const gap = 15;
  for (let i = 1; i < ends.length; i++) ends[i].ly = Math.max(ends[i].ly, ends[i - 1].ly + gap);
  const over = ends.length ? ends.at(-1).ly - (H - m.b) : 0;
  if (over > 0) { ends.at(-1).ly -= over; for (let i = ends.length - 2; i >= 0; i--) ends[i].ly = Math.min(ends[i].ly, ends[i + 1].ly - gap); }
  for (const e of ends) {
    if (labelled) {
      const lx = W - m.r + 14;
      if (Math.abs(e.ly - e.y) > 1 || e.x < W - m.r - 1) svg.append(el('line', {x1: e.x + 6, y1: e.y, x2: lx - 4, y2: e.ly, stroke: 'var(--axis)', 'stroke-width': 1}));
      svg.append(el('text', {class: 'direct', x: lx, y: e.ly + 4, text: `${e.p.name} ${fmt(Math.round(e.p.rating))}`}));
    }
    svg.append(el('circle', {cx: e.x, cy: e.y, r: 4, fill: seriesColor(e.p), stroke: 'var(--surface-1)', 'stroke-width': 2}));
  }
  // Crosshair: aim at a game, read everyone who had played by then, highest first.
  const hair = el('line', {y1: m.t, y2: H - m.b, stroke: 'var(--text-muted)', 'stroke-width': 1, visibility: 'hidden'});
  const ratingAt = (p, g) => { let r = null; for (const h of p.history) if (h.game <= g) r = h.rating; return r; };
  const hit = el('rect', {x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent'});
  hit.addEventListener('pointermove', (e) => {
    const box = svg.getBoundingClientRect();
    const g = Math.max(1, Math.min(total, Math.round(((e.clientX - box.left) * (W / box.width) - m.l) / ((W - m.l - m.r) / Math.max(1, total)))));
    hair.setAttribute('x1', x(g)); hair.setAttribute('x2', x(g)); hair.setAttribute('visibility', 'visible');
    const game = league.games[g - 1];
    const then = players.map((p) => ({p, r: ratingAt(p, g)})).filter((q) => q.r !== null).sort((a, b) => b.r - a.r);
    showTip(e, `Game ${g} · ${game.name} · ${day(game.createdAt)}`, then.map((q) => ({value: fmt(Math.round(q.r)), label: q.p.name, color: seriesColor(q.p)})));
  });
  hit.addEventListener('pointerleave', () => { hair.setAttribute('visibility', 'hidden'); hideTip(); });
  svg.append(hair, hit);

  const legend = el('div', {class: 'legend'},
    ...players.map((p) => el('span', {}, el('span', {class: 'line', style: `border-color:${seriesColor(p)}`}), el('span', {text: `${p.name} · ${p.games} game${p.games === 1 ? '' : 's'}`}))));
  // The same numbers as a table: each player's rating after the games they sat in.
  const after = (g, p) => g.players.find((q) => q.key === p.key);
  const tableRows = league.games.map((g) => el('tr', {}, el('td', {class: 'num', text: g.index}), el('td', {class: 'nowrap', text: day(g.createdAt)}), el('td', {text: g.name}),
    ...players.map((p) => { const q = after(g, p); return el('td', {class: 'num', text: q ? fmt(Math.round(q.ratingBefore + q.ratingDelta)) : ''}); })));
  card.append(legend, el('div', {class: 'scroll'}, svg), el('details', {}, el('summary', {text: 'Table view'}),
    el('div', {class: 'scroll'}, el('table', {}, el('thead', {}, el('tr', {}, ...[['Game', 'num'], ['Date'], ['Name'], ...players.map((p) => [p.name, 'num'])].map(([t, c]) => el('th', {class: c, text: t})))), el('tbody', {}, tableRows)))));
  return card;
}

function corporationsCard(league) {
  const scale = Math.max(0.05, ...league.corporations.map((c) => Math.abs(c.score)));
  const rows = league.corporations.map((c) => {
    const bar = el('div', {class: 'div'}, el('span', {class: c.score >= 0 ? 'pos' : 'neg', style: `width:${(Math.abs(c.score) / scale) * 50}%${c.thin ? ';opacity:0.45' : ''}`}));
    withTip(bar, c.name, [
      {value: signed(c.score, 2), label: 'against expectation, adjusted for sample size'},
      {value: signed(c.surpriseSum / c.plays, 2), label: 'raw average'},
      {value: `${c.plays}`, label: c.plays === 1 ? 'play' : 'plays'},
    ]);
    return el('tr', {class: c.thin ? 'thin' : undefined},
      el('td', {text: c.name}), el('td', {class: 'num', text: c.plays}), el('td', {class: 'num', text: c.wins}),
      el('td', {class: 'num', text: fmt(c.avgRank, 1)}), el('td', {}, bar), el('td', {class: 'num', text: signed(c.score, 2)}));
  });
  return el('section', {class: 'card'},
    el('h2', {text: 'Corporations'}),
    el('div', {class: 'scroll'}, el('table', {},
      el('thead', {}, el('tr', {}, ...[['Corporation'], ['Plays', 'num'], ['Wins', 'num'], ['Avg finish', 'num'], ['Against expectation'], ['', 'num']].map(([t, c]) => el('th', {class: c, text: t})))),
      el('tbody', {}, rows))));
}

// What each part of a card's worth stands for (the valuation model's own part names).
const PART_LABEL = {
  'prod': 'production', 'VP': 'points', 'TR': 'terraform rating', 'res': 'resources', 'M€': 'M€', 'cards': 'cards drawn', 'tiles': 'tiles placed',
  'tags': 'tags (milestones, awards, requirements, triggers)', 'action': 'its action, used every generation', 'discount': 'discounts on later cards',
  'rated': 'hand rating (effects the model cannot compute)', 'inflow': 'resources other cards and colonies send it', 'attack': 'taken from rivals',
  'colony': 'colonies', 'metal': 'steel or titanium made worth more', 'pay': 'paid partly in steel or titanium', 'spend': 'what it spends',
  'cost deferred': 'wait for its requirement', 'M&A': 'milestones and awards',
};
const POINTS_BASIS = {
  printed: 'a fixed score printed on the card',
  count: 'counted on the tags, cities, colonies or tiles a player with nothing special in play is expected to end with',
  resources: 'the resources the card starts with, those its own action adds at the rate this league uses such actions, and what other cards and colonies usually send it',
  rated: 'the model holds a hand rating in M€ for this card, not a count of points',
  special: 'not modelled',
};
const CARD_VIEWS = {worth: 'Worth', points: 'Points', games: 'In our games'};

/**
 * What the model pays for things that are not cards: the M€ a point is worth through the game, leading, then
 * every other unit price it uses, in small tables by kind, and the assumptions behind them.
 */
function unitsPanel(model) {
  const u = model?.units;
  if (!u) return null;
  const stages = Object.keys(u.stages), short = {early: 'early', middle: 'mid', late: 'late', end: 'last gen'};
  const point = u.rows.find((r) => r.key === 'vp');
  const groups = [...new Set(u.rows.map((r) => r.group))];
  const table = (group) => {
    const rows = u.rows.filter((r) => r.group === group), sp = rows.some((r) => r.sp);
    return el('div', {}, el('h3', {text: group}), el('table', {},
      el('thead', {}, el('tr', {}, el('th', {text: ''}), ...stages.map((s) => el('th', {class: 'num', text: short[s] ?? s, title: u.stages[s]})),
        sp ? el('th', {class: 'num', text: 'to buy', title: 'The standard project that buys the same thing, and its price in M€'}) : null)),
      el('tbody', {}, ...rows.map((r) => el('tr', {}, el('td', {text: r.label}), ...stages.map((s) => el('td', {class: 'num', text: fmt(r[s], 1)})),
        sp ? el('td', {class: 'num muted', text: r.sp ? `${r.sp.price}` : '', title: r.sp ? `${r.sp.name} standard project` : undefined}) : null)))));
  };
  return el('section', {class: 'card'},
    el('h2', {text: 'What the model pays, in M€'}),
    el('p', {class: 'sub', text: `The exchange rates every card's worth is built from. ${stages.map((s) => `${short[s] ?? s}: ${u.stages[s]}`).join('; ')}.`}),
    point ? el('div', {class: 'tiles rates', style: 'margin-top:0'}, ...stages.map((s) => tile(`M€ for a point, ${u.stages[s]}`, fmt(point[s], 1)))) : null,
    el('div', {class: 'units'}, ...groups.map(table)),
    el('details', {}, el('summary', {text: 'What these rest on'}), ...u.assumptions.map((t) => el('p', {text: t}))));
}

/**
 * The cards tab: what a valuation model thinks each card is worth and will score, beside what this league's own
 * games say. Three views of one table (worth, points, what happened in our games); a row opens to everything
 * held about that card. The model's file is optional (card-values.json next to this page); without it only the
 * league columns show.
 */
function cardsView(league, model) {
  const played = new Map(league.cards.map((c) => [c.name, c]));
  const names = new Set([...played.keys(), ...(model?.cards ?? []).map((c) => c.name)]);
  const modelOf = new Map((model?.cards ?? []).map((c) => [c.name, c]));
  const rows = [...names].map((name) => ({name, m: modelOf.get(name), l: played.get(name)}));
  const stages = model ? Object.keys(model.contexts ?? {}) : [];
  const short = {early: 'early', middle: 'mid', late: 'late'};
  const has = (x) => x !== null && x !== undefined;
  // Rounded before the sign is chosen, so a gap of -0.3 reads "±0" and not "−0".
  const plusMinus = (x, digits = 0) => signed(Number(x.toFixed(digits)), digits);
  const num = (get, digits = 0, sign = false) => ({num: true, get: (r) => get(r) ?? -9999, text: (r) => (has(get(r)) ? (sign ? plusMinus(get(r), digits) : fmt(get(r), digits)) : '')});
  const name = {key: 'name', label: 'Card', get: (r) => r.name};
  const plays = {key: 'plays', label: 'Plays', title: 'Times the card was in a tableau at the end of a recorded game', ...num((r) => r.l?.plays)};
  const columns = {
    worth: [name,
      ...(model ? [{key: 'cost', label: 'Cost', ...num((r) => r.m?.cost)}] : []),
      ...stages.map((s) => ({key: s, label: `Net, ${short[s] ?? s}`, title: `Worth minus the cost to buy and play it, ${model.contexts[s]}`, ...num((r) => r.m?.[s]?.net, 0, true)})),
      ...(model ? [{key: 'conf', label: 'Confidence', get: (r) => r.m?.confidence ?? '', text: (r) => r.m?.confidence ?? ''}] : []),
      plays],
    points: [name,
      {key: 'form', label: 'Scores', get: (r) => r.m?.vpForm ?? '', text: (r) => r.m?.vpForm ?? ''},
      ...stages.map((s) => ({key: 'vp' + s, label: `Model, ${short[s] ?? s}`, title: `Points the model expects the card to hold at the end, played ${model.contexts[s]}`, ...num((r) => r.m?.[s]?.vp, 1)})),
      {key: 'lvp', label: 'Ours, per play', title: 'Points the card held at the end of our games, on average', ...num((r) => r.m?.league?.vp, 1)},
      {key: 'lmax', label: 'Best', ...num((r) => r.m?.league?.vpMax)},
      {key: 'lmodel', label: 'Model, same timing', title: 'Points the model expects for a player with nothing special in play, at the generations we played it', ...num((r) => r.m?.league?.modelVp, 1)},
      {key: 'lgen', label: 'Played in gen', title: 'Average generation in which we played it', ...num((r) => r.m?.league?.gen, 1)},
      {key: 'ln', label: 'Plays', title: 'Plays in the games the points were read from', ...num((r) => r.m?.league?.plays)}],
    games: [name, plays,
      {key: 'wins', label: 'Wins', ...num((r) => r.l?.wins)},
      {key: 'score', label: 'Against expectation', title: 'How much better than their rating predicted the people who had the card in play finished', ...num((r) => r.l?.score, 2, true)},
      {key: 'paid', label: 'Paid', title: 'M€ paid to play it, steel at 2 and titanium at 3, on average', ...num((r) => r.m?.league?.paid)},
      {key: 'pred', label: 'Predicted', title: 'M€ the model said it was worth at the moment each was played', ...num((r) => r.m?.league?.pred)},
      {key: 'real', label: 'Returned', title: 'M€ it turned out to be worth by the end of the game, at the same prices', ...num((r) => r.m?.league?.real)},
      {key: 'gap', label: 'Gap', title: 'Returned minus predicted', ...num((r) => (has(r.m?.league?.real) && has(r.m?.league?.pred) ? r.m.league.real - r.m.league.pred : null), 0, true)},
      {key: 'used', label: 'Action used', title: 'Share of the later generations in which its action was used', num: true, get: (r) => r.m?.league?.used ?? -1, text: (r) => (has(r.m?.league?.used) ? `${Math.round(r.m.league.used * 100)}%` : '')}],
  };
  const firstSort = {worth: 'plays', points: 'lvp', games: 'plays'};
  const fromHash = () => (location.hash === '#cards-points' ? 'points' : location.hash === '#cards-games' ? 'games' : 'worth');
  let view = model ? fromHash() : 'games', sortKey = firstSort[view], dir = -1, query = '';
  const open = new Set();
  const thead = el('thead'), tbody = el('tbody'), count = el('span', {class: 'muted'}), lists = el('div'), about = el('p', {class: 'sub'});

  /** Everything held about one card, as the cell that opens under its row. */
  const detail = (r, span) => {
    const m = r.m, lg = m?.league, blocks = [];
    if (m) {
      const facts = [m.type, `cost ${m.cost}`, ...(m.tags?.length ? [m.tags.join(', ')] : []), ...(m.vpForm ? [`scores ${m.vpForm}`] : [])].join(' · ');
      blocks.push(el('div', {}, el('h3', {text: 'The card'}), el('p', {class: 'muted', text: facts}),
        ...String(m.text || '').split(' | ').filter(Boolean).map((t) => el('p', {text: t})),
        ...(m.note ? [el('p', {class: 'muted', text: `Model's note: ${m.note}`})] : [])));
      const keys = [...new Set(stages.flatMap((s) => Object.keys(m[s]?.parts ?? {})))]
        .sort((a, b) => Math.max(...stages.map((s) => Math.abs(m[s].parts[b] ?? 0))) - Math.max(...stages.map((s) => Math.abs(m[s].parts[a] ?? 0))));
      const line = (label, get, cls) => el('tr', {class: cls}, el('td', {text: label}), ...stages.map((s) => el('td', {class: 'num', text: get(s)})));
      const pts = stages.some((s) => has(m[s].vp));
      blocks.push(el('div', {}, el('h3', {text: 'What the model counts, in M€'}),
        el('p', {class: 'muted', text: stages.map((s) => `${short[s] ?? s}: ${model.contexts[s]}`).join('; ') + '.'}),
        el('table', {},
          el('thead', {}, el('tr', {}, el('th', {text: ''}), ...stages.map((s) => el('th', {class: 'num', text: short[s] ?? s, title: model.contexts[s]})))),
          el('tbody', {},
            ...keys.map((k) => line(PART_LABEL[k] ?? k, (s) => (has(m[s].parts[k]) ? plusMinus(m[s].parts[k], 1) : ''))),
            line('worth', (s) => fmt(m[s].value, 1), 'sum'),
            line('cost to buy and play', (s) => fmt(m[s].value - m[s].net, 1)),
            line('net', (s) => plusMinus(m[s].net, 1), 'sum'),
            ...(pts ? [line('points it expects', (s) => (has(m[s].vp) ? fmt(m[s].vp, 1) : ''))] : []))),
        ...(m.vpBasis && POINTS_BASIS[m.vpBasis] && m.vpForm ? [el('p', {class: 'muted', text: `Points: ${POINTS_BASIS[m.vpBasis]}.`})] : [])));
    }
    const ours = [];
    if (r.l) ours.push(`In a tableau at the end of ${r.l.plays} recorded ${r.l.plays === 1 ? 'game' : 'games'}, held by ${r.l.people} ${r.l.people === 1 ? 'person' : 'people'}; ${r.l.wins} ${r.l.wins === 1 ? 'win' : 'wins'}, average finish ${fmt(r.l.avgRank, 1)}, ${signed(r.l.score, 2)} against expectation.`);
    if (lg) {
      ours.push(`Played in generation ${fmt(lg.gen, 1)} on average${has(lg.paid) ? `, for ${fmt(lg.paid)} M€` : ''}.`);
      if (m.vpForm) ours.push(`Held ${fmt(lg.vp, 1)} points at the end on average, ${lg.vpMax} at best${has(lg.modelVp) && m.vpBasis !== 'printed' ? `; the model expects ${fmt(lg.modelVp, 1)} at those timings for a player with nothing special in play` : ''}.`);
      if (has(lg.real) && has(lg.pred)) ours.push(`Returned ${fmt(lg.real)} M€ against ${fmt(lg.pred)} predicted when it was played${lg.lowerBound ? ' (a lower bound: the game log cannot show everything this card did)' : ''}.`);
      if (has(lg.used)) ours.push(`Its action was used in ${Math.round(lg.used * 100)}% of the later generations.`);
    }
    blocks.push(el('div', {}, el('h3', {text: 'In our games'}), ...(ours.length ? ours.map((t) => el('p', {text: t})) : [el('p', {class: 'muted', text: 'Not played in a recorded game yet.'})])));
    return el('tr', {class: 'detail'}, el('td', {colspan: span}, el('div', {class: 'detail-grid'}, ...blocks)));
  };

  const draw = () => {
    const cols = columns[view], col = cols.find((c) => c.key === sortKey) ?? cols[0];
    const q = query.trim().toLowerCase();
    const shown = rows.filter((r) => !q || r.name.toLowerCase().includes(q))
      .sort((a, b) => { const x = col.get(a), y = col.get(b); return (typeof x === 'string' ? x.localeCompare(y) : x - y) * dir || a.name.localeCompare(b.name); });
    count.textContent = `${shown.length} of ${rows.length} cards`;
    thead.replaceChildren(el('tr', {}, ...cols.map((c) => {
      const th = el('th', {class: c.num ? 'num' : undefined, text: c.label + (c.key === col.key ? (dir < 0 ? ' ↓' : ' ↑') : ''), title: c.title, tabindex: 0, style: 'cursor:pointer'});
      const pick = () => { if (sortKey === c.key) dir = -dir; else { sortKey = c.key; dir = c.key === 'name' || c.key === 'form' ? 1 : -1; } draw(); };
      th.addEventListener('click', pick); th.addEventListener('keydown', (e) => { if (e.key === 'Enter') pick(); });
      return th;
    })));
    tbody.replaceChildren(...shown.flatMap((r) => {
      const toggle = el('button', {type: 'button', class: 'link', 'aria-expanded': String(open.has(r.name)), text: r.name});
      toggle.addEventListener('click', () => { if (open.has(r.name)) open.delete(r.name); else open.add(r.name); draw(); });
      const tr = el('tr', {class: r.l?.thin || !r.l ? 'thin' : undefined}, el('td', {}, toggle), ...cols.slice(1).map((c) => el('td', {class: c.num ? 'num' : undefined, text: c.text(r)})));
      return open.has(r.name) ? [tr, detail(r, cols.length)] : [tr];
    }));
  };

  const item = (r, figure, detailRows) => ({name: r.name, value: Math.abs(r.value), figure, detail: detailRows});
  const drawLists = () => {
    if (!model) { lists.replaceChildren(); return; }
    if (view === 'points') {
      const p = cardPoints(model.cards);
      const row = (r, value) => item({name: r.name, value}, has(r.modelVp) ? `${fmt(r.vp, 1)} · ${fmt(r.modelVp, 1)}` : fmt(r.vp, 1),
        [{value: fmt(r.vp, 1), label: `points a play in our games (best ${r.best})`}, ...(has(r.modelVp) ? [{value: fmt(r.modelVp, 1), label: 'the model, at the same timings'}] : []), {value: `${r.plays}`, label: `plays, in generation ${fmt(r.gen, 1)} on average`}]);
      const sub = `Of the ${p.compared} cards with a score that varies, played at least three times. Figures: our points a play, then the model's at the same timings.`;
      lists.replaceChildren(el('div', {class: 'lists'},
        rankedList('Most points a play', 'Points the card itself held at the end of our games, on average, for cards played at least three times.', p.most.map((r) => row(r, r.vp))),
        rankedList('Scored more than the model expects', sub, p.over.map((r) => row(r, r.gap))),
        rankedList('Scored less than the model expects', sub, p.under.map((r) => row(r, r.gap)))));
    } else if (view === 'games') {
      const g = cardReturns(model.cards);
      const row = (r) => item({name: r.name, value: r.gap}, `${fmt(r.real)} · ${fmt(r.pred)}`,
        [{value: `${fmt(r.real)} M€`, label: r.lowerBound ? 'returned, at least' : 'returned'}, {value: `${fmt(r.pred)} M€`, label: 'predicted when played'}, {value: `${r.plays}`, label: 'plays'}]);
      const sub = `Of the ${g.compared} cards played at least three times. Figures: M€ returned, then M€ predicted at the moment of play.`;
      lists.replaceChildren(el('div', {class: 'lists'},
        rankedList('Returned more than the model predicted', sub, g.more.map(row)),
        rankedList('Returned less than the model predicted', sub + ' Hand-rated cards are left out here: the log cannot show everything they did.', g.less.map(row))));
    } else {
      // Where the model and the table part company: each is a lesson for one of them.
      const d = disagreements(league.cards, model.cards);
      const row = (r) => ({name: r.name, value: Math.abs(r.gap), figure: `${signed(Math.round(r.net))} M€ · ${signed(r.score, 2)}`,
        detail: [{value: `${signed(Math.round(r.net))} M€`, label: 'model, mid-game net'}, {value: signed(r.score, 2), label: 'league, against expectation'}, {value: `${r.plays}`, label: 'plays'}]});
      const sub = `Of the ${d.compared} cards played at least five times. Figures: the model's mid-game net, then the league's against-expectation score.`;
      lists.replaceChildren(el('div', {class: 'lists'},
        rankedList('The model rates these higher than the table plays them', sub, d.modelHigher.map(row)),
        rankedList('The table does better with these than the model expects', sub, d.leagueHigher.map(row))));
    }
  };
  const ledger = model?.league ? `${model.league.games} games through ${day(model.league.lastGame)}` : 'no games yet';
  const texts = {
    worth: () => `Net is what a card is worth in M€ minus what it costs to buy and play, for a player with nothing special in play, at three points in a game. It is a model's estimate (${model.generated ? 'generated ' + day(model.generated) : 'undated'}), not a ranking anyone agreed on. Select a card for the parts the figure is made of.`,
    points: () => `Points the card itself holds at the end: what the model expects at three points in a game, and what the card held in our games (${ledger}). Points from tiles a card places and from terraform rating are not the card's own and are not counted. The model's figure is for a player with nothing else in play, so a table that feeds its animal and floater cards will beat it.`,
    games: () => (model ?
      `What happened when we played each card (${ledger}): what was paid, what the model as it stands today says the card was worth at that moment, and what it returned by the end at the same prices. The model has been adjusted on these same games, so close agreement is partly by construction; the gaps are what it still gets wrong. "Against expectation" is how much better than their rating predicted the people who had the card in play finished; with this few games it mostly says who likes which card.` :
      'The model\'s valuations are not published yet. Plays, wins and "against expectation" are from this league\'s games: how much better than their rating predicted the people who had the card in play finished. With this few games it mostly says who likes which card.'),
  };
  const seg = el('div', {class: 'seg', role: 'group', 'aria-label': 'What to show for each card'});
  const pick = (v) => {
    view = v; sortKey = firstSort[v]; dir = -1;
    for (const b of seg.children) b.setAttribute('aria-pressed', String(b.dataset.view === v));
    about.textContent = texts[v]();
    drawLists(); draw();
  };
  for (const [key, label] of Object.entries(CARD_VIEWS)) {
    if (!model && key !== 'games') continue;
    const b = el('button', {type: 'button', text: label, 'data-view': key});
    b.addEventListener('click', () => { history.replaceState(null, '', key === 'worth' ? '#cards' : `#cards-${key}`); pick(key); });
    seg.append(b);
  }
  const search = el('input', {type: 'search', placeholder: 'Find a card', 'aria-label': 'Find a card', style: 'font:inherit;padding:6px 10px;border:1px solid var(--axis);border-radius:8px;background:var(--surface-1);color:inherit;min-width:220px'});
  search.addEventListener('input', () => { query = search.value; draw(); });
  pick(view);
  const table = el('section', {class: 'card'},
    el('h2', {text: 'Cards'}), about,
    el('div', {style: 'display:flex;gap:12px;align-items:center;margin-bottom:10px;flex-wrap:wrap'}, search, count),
    el('div', {class: 'scroll cards-scroll'}, el('table', {class: 'cards'}, thead, tbody)));
  // The switch sits above everything it changes: the ranked lists and the table.
  return el('div', {}, unitsPanel(model), el('div', {style: 'margin-top:16px'}, seg), lists, table);
}

/** A ranked list: a name, a bar and a figure per row, bars on one baseline, one hue. */
function rankedList(title, sub, items) {
  const card = el('section', {class: 'card'}, el('h2', {text: title}), el('p', {class: 'sub', text: sub}));
  if (items.length === 0) { card.append(el('p', {class: 'muted', text: 'Nothing recorded yet.'})); return card; }
  const max = Math.max(...items.map((i) => i.value)) || 1;
  const rows = el('div', {class: 'rows'});
  for (const i of items.slice(0, 10)) {
    const row = el('div', {class: 'row'},
      el('span', {class: 'name', title: i.name}, i.color ? el('span', {class: 'key', style: `background:${i.color}`}) : null, el('span', {text: i.name})),
      el('div', {class: 'bar'}, el('span', {style: `width:${Math.max(0, (i.value / max) * 100)}%`})),
      el('span', {class: 'num', text: i.figure}));
    withTip(row.children[1], i.name, i.detail);
    rows.append(row);
  }
  card.append(rows);
  return card;
}

function sillyCards(league) {
  const ps = league.players;
  const warehouse = ps.filter((p) => p.games > 0).sort((a, b) => b.unspentAvg - a.unspentAvg).map((p) => ({
    name: p.name, color: seriesColor(p), value: p.unspentAvg, figure: `${fmt(p.unspentAvg)} M€`,
    detail: [{value: `${fmt(p.unspentAvg)} M€`, label: `per game over ${p.games}`}, ...(p.unspentMaxGame ? [{value: `${fmt(p.unspentMax)} M€`, label: `worst: ${p.unspentMaxGame}`}] : [])],
  }));
  const givers = ps.filter((p) => p.awardsFunded > 0).sort((a, b) => b.awardsGifted - a.awardsGifted || a.awardsFunded - b.awardsFunded).map((p) => ({
    name: p.name, color: seriesColor(p), value: p.awardsGifted, figure: `${p.awardsGifted} of ${p.awardsFunded}`,
    detail: [{value: `${p.awardsGifted}`, label: 'awards paid for and not won'}, {value: `${p.awardsFunded}`, label: 'awards funded in all'}],
  }));
  const clock = ps.filter((p) => p.secondsPerAction !== null).sort((a, b) => b.secondsPerAction - a.secondsPerAction).map((p) => ({
    name: p.name, color: seriesColor(p), value: p.secondsPerAction, figure: `${fmt(p.secondsPerAction)} s`,
    detail: [{value: `${fmt(p.secondsPerAction)} s`, label: 'per action'}, {value: `${fmt(p.clockMs / 60000)} min`, label: `on the clock over ${p.games} game${p.games === 1 ? '' : 's'}`}],
  }));
  return el('div', {class: 'lists'},
    rankedList('Left in the warehouse', 'Steel and titanium still unspent when the last generation ended, at what it was worth to them, per game.', warehouse),
    rankedList('Philanthropist', 'Awards they paid to fund and then did not win.', givers),
    rankedList('On the clock', 'Seconds of their own clock per action taken.', clock));
}

function achievementsCard(league) {
  const rows = league.achievements.map((a) => {
    const who = a.holders.length === 0 ?
      [el('span', {class: 'muted', text: 'Nobody yet'})] :
      a.holders.flatMap((h, i) => [i ? ', ' : '', withTip(el('span', {text: h.count > 1 ? `${h.name} ×${h.count}` : h.name}), a.name,
        [{value: `${h.count}`, label: h.count === 1 ? 'time' : 'times'}, {value: day(h.lastDate), label: `most recently, in ${h.lastGame}`}])]);
    return el('tr', {class: a.holders.length === 0 ? 'thin' : undefined}, el('td', {class: 'nowrap', text: a.name}), el('td', {text: a.text}), el('td', {class: 'who'}, ...who));
  });
  return el('section', {class: 'card'},
    el('h2', {text: 'Achievements'}),
    el('div', {class: 'scroll'}, el('table', {},
      el('thead', {}, el('tr', {}, ...['Achievement', 'How', 'Earned by'].map((t) => el('th', {text: t})))),
      el('tbody', {}, rows))));
}

function gamesCard(league) {
  // The dot is the colour a player usually has, as everywhere on the page; someone not listed keeps that game's.
  const usual = new Map(league.players.map((p) => [p.key, p]));
  const rows = [...league.games].reverse().map((g) => el('tr', {},
    el('td', {class: 'num muted', text: g.index}),
    el('td', {class: 'nowrap', text: day(g.createdAt)}),
    el('td', {text: g.name}),
    el('td', {class: 'num', text: g.generations}),
    el('td', {class: 'players'}, ...g.players.flatMap((p, i) => [i ? ' · ' : '', el('span', {},
      el('span', {class: 'key', style: `background:${seriesColor(usual.get(p.key) ?? p)}`}), el('span', {text: `${p.rank}. ${p.displayName} ${p.vp}`}), ' ', el('span', {class: 'muted', text: `${(p.corps ?? []).join(' + ')} ${signed(Math.round(p.ratingDelta))}`}))]))));
  return el('section', {class: 'card'},
    el('h2', {text: 'Games'}),
    el('div', {class: 'scroll'}, el('table', {},
      el('thead', {}, el('tr', {}, ...[['#', 'num'], ['Date'], ['Game'], ['Gens', 'num'], ['Result']].map(([t, c]) => el('th', {class: c, text: t})))),
      el('tbody', {}, rows))));
}

async function main() {
  const lede = document.getElementById('lede'), app = document.getElementById('app');
  let games;
  try {
    const res = await fetch(source, {cache: 'no-cache'});
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    games = await res.json();
  } catch (err) {
    lede.textContent = `Could not load the game records from ${source}: ${err.message}`;
    return;
  }
  if (!Array.isArray(games) || games.length === 0) {
    lede.textContent = 'No finished games have been recorded yet. Games created with /tm-newgame appear here when they end.';
    return;
  }
  const league = withoutPlayers(computeLeague(games), HIDDEN_PLAYERS);
  const last = league.games.at(-1);
  lede.textContent = `${league.games.length} game${league.games.length === 1 ? '' : 's'} recorded, most recently ${last.name} on ${day(last.endedAt ?? last.createdAt)}.`;
  const gens = league.games.reduce((s, g) => s + g.generations, 0) / league.games.length;
  const leader = league.players[0];
  // The model's card valuations are a separate, optional file: the page works without it.
  let model = null;
  try { const r = await fetch('./card-values.json', {cache: 'no-cache'}); if (r.ok) model = await r.json(); } catch { /* not published */ }
  const leagueView = el('div', {},
    el('div', {class: 'tiles'},
      tile('Games', fmt(league.games.length)),
      tile('Players', fmt(league.players.length)),
      tile('Top rating', fmt(Math.round(leader.rating)), leader.name),
      tile('Generations per game', fmt(gens, 1))),
    ratingsCard(league), ratingsChart(league), corporationsCard(league), sillyCards(league), achievementsCard(league), gamesCard(league));
  const cardView = cardsView(league, model);
  const tabs = [['league', 'League', leagueView], ['cards', 'Cards', cardView]];
  const bar = el('div', {role: 'tablist', class: 'tabs'});
  const show = (id) => {
    for (const [key, , view] of tabs) view.hidden = key !== id;
    for (const b of bar.children) b.setAttribute('aria-selected', String(b.dataset.tab === id));
  };
  for (const [key, label] of tabs) {
    const b = el('button', {role: 'tab', type: 'button', text: label, 'data-tab': key});
    b.addEventListener('click', () => { history.replaceState(null, '', key === 'league' ? location.pathname + location.search : '#' + key); show(key); });
    bar.append(b);
  }
  app.replaceChildren(bar, leagueView, cardView);
  show(location.hash.startsWith('#cards') ? 'cards' : 'league');
}
main();
