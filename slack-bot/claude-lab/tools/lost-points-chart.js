// Where the audited points went: two bar panels on one shared VP scale (one series, so one hue and no legend).
const fs = require('fs');
const panels = [
  {title: 'By cause', rows: [['Valuation: wrong worth or arithmetic', 48.5, 26], ['No lookahead', 26.5, 12], ['Driver did not show it', 22.0, 7], ['Shown, not used', 20.5, 14], ['Tool failure', 3.3, 7]]},
  {title: 'By kind of decision', rows: [['Draft pick', 31.5, 14], ['Milestone or award', 24.0, 8], ['Card purchase', 19.0, 9], ['End-game conversion', 15.0, 6], ['Unused action or resource', 10.2, 7], ['Play order', 9.2, 6], ['Colony or trade', 9.0, 5], ['Everything else', 2.9, 11]]},
];
const W = 980, labelW = 250, barMax = 150, rowH = 30, max = 50, top = 96, gapX = 40;
const panelW = (W - 2 * 28 - gapX) / 2, plotW = panelW - labelW - 60;
const x = (v) => (v / max) * plotW;
const H = top + 34 + 8 * rowH + 56;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="-apple-system, 'Helvetica Neue', Arial, sans-serif">
<rect width="${W}" height="${H}" fill="#fcfcfb"/>
<text x="28" y="40" font-size="21" font-weight="600" fill="#0b0b0b">Most of the points Claude lost were mispriced, not mishandled</text>
<text x="28" y="64" font-size="13.5" fill="#52514e">Estimated VP lost in six games on Opus, 66 audited errors. Auditors' estimates; they overlap within a game, so compare bars, do not add them.</text>`;
panels.forEach((p, i) => {
  const x0 = 28 + i * (panelW + gapX), px = x0 + labelW;
  svg += `<text x="${x0}" y="${top + 8}" font-size="14" font-weight="600" fill="#0b0b0b">${p.title}</text>`;
  for (const t of [0, 10, 20, 30, 40, 50]) {
    svg += `<line x1="${px + x(t)}" y1="${top + 22}" x2="${px + x(t)}" y2="${top + 28 + 8 * rowH}" stroke="#e6e5e1" stroke-width="1"/>`;
    svg += `<text x="${px + x(t)}" y="${top + 46 + 8 * rowH}" font-size="11.5" fill="#52514e" text-anchor="middle">${t}</text>`;
  }
  svg += `<text x="${px + plotW / 2}" y="${top + 66 + 8 * rowH}" font-size="11.5" fill="#52514e" text-anchor="middle">VP lost (summed)</text>`;
  p.rows.forEach(([name, vp, n], r) => {
    const y = top + 30 + r * rowH, h = 16, w = Math.max(2, x(vp));
    svg += `<text x="${px - 10}" y="${y + 12.5}" font-size="13" fill="#0b0b0b" text-anchor="end">${name}</text>`;
    svg += `<path d="M${px},${y} h${w - 4} a4,4 0 0 1 4,4 v${h - 8} a4,4 0 0 1 -4,4 h${-(w - 4)} z" fill="#2a78d6"><title>${name}: ${vp} VP over ${n} errors</title></path>`;
    svg += `<text x="${px + w + 7}" y="${y + 12.5}" font-size="12.5" fill="#0b0b0b">${vp.toFixed(1)}<tspan fill="#52514e">  ·  ${n} errors</tspan></text>`;
  });
});
svg += `</svg>`;
fs.writeFileSync('lost-points.svg', svg);
fs.writeFileSync('lost-points.html', `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fcfcfb">${svg}</body>`);
console.log('wrote', W, H);
