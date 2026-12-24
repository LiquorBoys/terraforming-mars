// Per-deal differences in Claude's VP for the two paired comparisons: one dot per deal, the mean and one
// standard error drawn over them, zero marked. One series, so one hue and no legend.
const fs = require('fs');
const read = (name) => { const rows = fs.readFileSync(`${process.env.HOME}/tm-claude-spike/lab/arena/runs/${name}/results.jsonl`, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const by = {}; for (const r of rows) (by[r.seed] ??= {})[r.arm] = r.claude_vp; return Object.entries(by).filter(([, v]) => v.A != null && v.B != null).map(([seed, v]) => ({seed, d: v.B - v.A})); };
const panels = [
  {title: 'Current skill minus the skill as played on 20 December', data: read('skill-1220-vs-sprint2')},
  {title: 'Lean skill (no Analyst or Planner) minus current skill', data: read('sprint2-vs-lean')},
];
const W = 900, left = 28, plotL = 60, plotR = W - 40, rowH = 120, top = 92, min = -20, max = 28;
const x = (v) => plotL + ((v - min) / (max - min)) * (plotR - plotL);
const H = top + panels.length * rowH + 44;
let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="-apple-system, 'Helvetica Neue', Arial, sans-serif">
<rect width="${W}" height="${H}" fill="#fcfcfb"/>
<text x="${left}" y="38" font-size="20" font-weight="600" fill="#0b0b0b">New skill: probably a few points better. Without subagents: no measurable change</text>
<text x="${left}" y="62" font-size="13" fill="#52514e">Difference in Claude's VP on identical deals, one dot per deal. Real Opus seats against three bots. Bar: mean ± one standard error.</text>`;
for (const t of [-20, -10, 0, 10, 20]) {
  svg += `<line x1="${x(t)}" y1="${top - 6}" x2="${x(t)}" y2="${top + panels.length * rowH - 14}" stroke="${t === 0 ? '#898781' : '#e6e5e1'}" stroke-width="1"/>`;
  svg += `<text x="${x(t)}" y="${top + panels.length * rowH + 6}" font-size="11.5" fill="#52514e" text-anchor="middle">${t > 0 ? '+' : ''}${t}</text>`;
}
svg += `<text x="${(plotL + plotR) / 2}" y="${top + panels.length * rowH + 26}" font-size="11.5" fill="#52514e" text-anchor="middle">VP difference per deal</text>`;
panels.forEach((p, i) => {
  const y0 = top + i * rowH, n = p.data.length, m = p.data.reduce((s, r) => s + r.d, 0) / n;
  const se = Math.sqrt(p.data.reduce((s, r) => s + (r.d - m) ** 2, 0) / (n - 1) / n);
  svg += `<text x="${left}" y="${y0 + 14}" font-size="13.5" font-weight="600" fill="#0b0b0b">${p.title}</text>`;
  svg += `<text x="${left}" y="${y0 + 32}" font-size="12.5" fill="#52514e">${n} deals: mean ${m >= 0 ? '+' : ''}${m.toFixed(1)} ± ${se.toFixed(1)} VP; ahead on ${p.data.filter((r) => r.d > 0).length} of ${n}</text>`;
  const yc = y0 + 68, seen = {};
  for (const r of [...p.data].sort((a, b) => a.d - b.d)) { const k = Math.round(r.d); const stack = (seen[k] = (seen[k] ?? -1) + 1);
    svg += `<circle cx="${x(r.d)}" cy="${yc - stack * 11}" r="5" fill="#2a78d6" stroke="#fcfcfb" stroke-width="2"><title>deal ${r.seed}: ${r.d > 0 ? '+' : ''}${r.d} VP</title></circle>`; }
  svg += `<line x1="${x(m - se)}" y1="${yc + 18}" x2="${x(m + se)}" y2="${yc + 18}" stroke="#0b0b0b" stroke-width="2"/><line x1="${x(m)}" y1="${yc + 12}" x2="${x(m)}" y2="${yc + 24}" stroke="#0b0b0b" stroke-width="2"/>`;
  console.log(p.title, n, m.toFixed(2), se.toFixed(2));
});
svg += `</svg>`;
fs.writeFileSync('paired-comparisons.svg', svg);
fs.writeFileSync('paired-comparisons.html', `<!doctype html><meta charset="utf-8"><body style="margin:0;background:#fcfcfb">${svg}</body>`);
