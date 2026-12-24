// Two static SVG figures for PRIORS.md, drawn from the priors object. Same conventions as the lab's other charts
// (tools/paired-comparisons-chart.js): light surface, text in ink tones, marks in the series colour, a <title> on
// every mark for hover. Blue and orange are slots 1 and 2 of the reference palette (validated as a pair).
const TAGS = ['jovian', 'science', 'venus', 'earth', 'space', 'building', 'power', 'plant', 'microbe', 'animal', 'city', 'event'];
const INK = '#0b0b0b', INK2 = '#52514e', GRID = '#e6e5e1', AXIS = '#898781', SURFACE = '#fcfcfb', BLUE = '#2a78d6', ORANGE = '#eb6834';
const FONT = `font-family="-apple-system, 'Helvetica Neue', Arial, sans-serif"`;
const f = (x, d = 1) => Number(x).toFixed(d).replace(/\.0+$/, '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

function frame(W, H, title, subtitles) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" ${FONT}>
<rect width="${W}" height="${H}" fill="${SURFACE}"/>
<text x="28" y="36" font-size="18" font-weight="600" fill="${INK}">${esc(title)}</text>
${subtitles.map((t, i) => `<text x="28" y="${58 + 17 * i}" font-size="12.5" fill="${INK2}">${esc(t)}</text>`).join('\n')}`;
}
/** A dot at the value with its interval as a line through it. */
function dot(x, y, p, color, label) {
  if (!p || p.value === null || p.n === 0) return '';
  const line = p.interval ? `<line x1="${x(p.interval[0])}" y1="${y}" x2="${x(p.interval[1])}" y2="${y}" stroke="${color}" stroke-width="2" stroke-linecap="round"/>` : '';
  return `${line}<circle cx="${x(p.value)}" cy="${y}" r="5" fill="${color}" stroke="${SURFACE}" stroke-width="2"><title>${esc(label)}</title></circle>`;
}

/** Tags at game end: players holding a payoff for the tag against players holding none, with the deck-random prior. */
export function tagsChart(p) {
  const W = 900, top = 132, rowH = 34, plotL = 110, plotR = W - 170, max = 10;
  const H = top + TAGS.length * rowH + 50;
  const x = (v) => plotL + (Math.max(0, Math.min(max, v)) / max) * (plotR - plotL);
  const j = p.tagsAtEnd.jovian.all;
  let svg = frame(W, H, `A player holding a payoff for a tag ends with more of it: Jovian ${f(j.payoff.value)} against ${f(j.none.value)}`,
    [`Tags at game end, ${p.meta.playerGames} player-games in ${p.meta.games} games. Dot: mean; line: 95% interval.`,
      'Tick: what a random draw of the cards a player plays would give. Holding a payoff is not the same as trying for the tag.']);
  // Legend: two series, so both a legend and direct labels on the first row.
  svg += `<circle cx="${plotL + 6}" cy="104" r="5" fill="${BLUE}"/><text x="${plotL + 18}" y="108" font-size="12" fill="${INK2}">holds a card or corporation that pays per that tag</text>`;
  svg += `<circle cx="${plotL + 316}" cy="104" r="5" fill="${ORANGE}"/><text x="${plotL + 328}" y="108" font-size="12" fill="${INK2}">holds none</text>`;
  svg += `<line x1="${plotL + 416}" y1="98" x2="${plotL + 416}" y2="110" stroke="${INK}" stroke-width="2"/><text x="${plotL + 424}" y="108" font-size="12" fill="${INK2}">deck-random prior</text>`;
  svg += `<text x="${plotR + 14}" y="108" font-size="11.5" fill="${INK2}">players: holds / none</text>`;
  for (let t = 0; t <= max; t += 2) {
    svg += `<line x1="${x(t)}" y1="${top - 8}" x2="${x(t)}" y2="${top + TAGS.length * rowH - 8}" stroke="${t === 0 ? AXIS : GRID}" stroke-width="1"/>`;
    svg += `<text x="${x(t)}" y="${top + TAGS.length * rowH + 10}" font-size="11.5" fill="${INK2}" text-anchor="middle">${t}</text>`;
  }
  svg += `<text x="${(plotL + plotR) / 2}" y="${top + TAGS.length * rowH + 30}" font-size="11.5" fill="${INK2}" text-anchor="middle">tags of that kind at game end (events: cards played)</text>`;
  TAGS.forEach((tag, i) => {
    const o = p.tagsAtEnd[tag].all, y = top + i * rowH + 8;
    svg += `<text x="${plotL - 14}" y="${y + 4}" font-size="13" fill="${INK}" text-anchor="end">${tag}</text>`;
    svg += `<line x1="${x(o.all.prior.value)}" y1="${y - 9}" x2="${x(o.all.prior.value)}" y2="${y + 9}" stroke="${INK}" stroke-width="2"><title>${tag}: deck-random prior ${o.all.prior.value}</title></line>`;
    svg += dot(x, y + 5, o.none, ORANGE, `${tag}, holds none: ${o.none.value} [${(o.none.interval || []).join(', ')}], ${o.none.n} players`);
    svg += dot(x, y - 5, o.payoff, BLUE, `${tag}, holds a payoff: ${o.payoff.value} [${(o.payoff.interval || []).join(', ')}], ${o.payoff.n} players`);
    svg += `<text x="${plotR + 14}" y="${y + 4}" font-size="11.5" fill="${INK2}">${o.payoff.n} / ${o.none.n}</text>`;
    if (i === 0 && o.payoff.n && o.none.n) {
      svg += `<text x="${x(o.payoff.interval[1]) + 8}" y="${y - 1}" font-size="11.5" fill="${INK2}">holds a payoff ${f(o.payoff.value)}</text>`;
    }
  });
  return `${svg}</svg>\n`;
}

/** Cards carrying each tag in the packs that reached the seat after others had picked, against the deck share. */
export function depletionChart(p) {
  const rows = TAGS.map((t) => ({tag: t, ...p.depletion.laterPicksTagShare[t]})).filter((r) => r.n > 0 && r.ratioInterval).sort((a, b) => a.ratio - b.ratio);
  const W = 900, top = 116, rowH = 30, plotL = 110, plotR = W - 190, max = 1.8;
  const H = top + Math.max(1, rows.length) * rowH + 50;
  const x = (v) => plotL + (Math.max(0, Math.min(max, v)) / max) * (plotR - plotL);
  const n = p.depletion.positions[0].packs;
  const low = rows.filter((r) => r.ratioInterval[1] < 1).map((r) => r.tag); // the whole interval under the deck rate
  let svg = frame(W, H, low.length ? `Upstream players take ${low.join(', ').replace(/, ([^,]*)$/, ' and $1')} cards before the seat sees the pack` : 'What upstream players take before the seat sees the pack, by tag',
    [`Share of cards with the tag in packs at picks 2 to 4, over the tag's share of the deck. Line: 95% interval.`,
      `${n} drafts of the Claude seat in ${p.meta.seatTranscripts.length} games; nobody else's packs are recorded.`]);
  for (const t of [0, 0.5, 1, 1.5]) {
    svg += `<line x1="${x(t)}" y1="${top - 8}" x2="${x(t)}" y2="${top + rows.length * rowH - 8}" stroke="${t === 1 ? AXIS : GRID}" stroke-width="1"/>`;
    svg += `<text x="${x(t)}" y="${top + rows.length * rowH + 10}" font-size="11.5" fill="${INK2}" text-anchor="middle">${t === 1 ? '1 (as in the deck)' : t}</text>`;
  }
  svg += `<text x="${(plotL + plotR) / 2}" y="${top + rows.length * rowH + 30}" font-size="11.5" fill="${INK2}" text-anchor="middle">under 1: upstream players take the tag; over 1: they leave it</text>`;
  svg += `<text x="${plotR + 14}" y="${top - 14}" font-size="11.5" fill="${INK2}">cards seen / expected</text>`;
  rows.forEach((r, i) => {
    const y = top + i * rowH + 8;
    svg += `<text x="${plotL - 14}" y="${y + 4}" font-size="13" fill="${INK}" text-anchor="end">${r.tag}</text>`;
    svg += dot(x, y, {value: r.ratio, n: r.n, interval: r.ratioInterval}, BLUE, `${r.tag}: ${r.k} cards seen in ${r.n}, ${r.expected} expected; ratio ${r.ratio} [${r.ratioInterval.join(', ')}]`);
    svg += `<text x="${plotR + 14}" y="${y + 4}" font-size="11.5" fill="${INK2}">${r.k} / ${f(r.expected)}  (${f(r.ratio, 2)})</text>`;
  });
  return `${svg}</svg>\n`;
}
