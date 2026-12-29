#!/usr/bin/env node
// Re-prices every draft pack and research purchase the seat saw in one game with two versions of value.js, lists
// the decisions whose top card (draft) or buy set (research) changes, and what the cards involved realised for
// whoever played them (ledger.jsonl).
//   node flips.mjs <game dir> <seat color> <old skill dir> <new skill dir> [ledger.jsonl]
// The game dir holds logs/run-001.jsonl (the seat's transcript) and snapshots/gen-XX-first.json.gz (a spectator
// view at each generation's start). The hand is not in a spectator view, so nothing that reads the hand is
// exercised here, and the context is the start of the generation, not the moment of the pick.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const [gameDir, color, oldDir, newDir, ledgerArg] = process.argv.slice(2);
const require = createRequire(import.meta.url);
// Two copies of value.js loaded side by side: clear the require cache between them.
const load = (dir) => {
  for (const k of Object.keys(require.cache)) if (k.startsWith(dir)) delete require.cache[k];
  return require(path.join(dir, 'scripts', 'value.js'));
};
const OLD = load(oldDir), NEW = load(newDir);

// --- the packs and purchases, from the transcript (as the audits' scratch/drafts.js reads them) ------------------
const ev = [];
for (const l of fs.readFileSync(path.join(gameDir, 'logs', 'run-001.jsonl'), 'utf8').split('\n')) {
  if (!l.trim()) continue;
  let o; try { o = JSON.parse(l); } catch { continue; }
  const cs = o.message?.content;
  if (!Array.isArray(cs)) continue;
  for (const c of cs) {
    if (c.type === 'tool_use') ev.push({kind: 'cmd', t: c.input?.command || ''});
    if (c.type === 'tool_result') ev.push({kind: 'res', t: Array.isArray(c.content) ? c.content.map((x) => x.text || '').join('') : String(c.content)});
  }
}
const decisions = [];
let gen = 1;
for (let k = 0; k < ev.length; k++) {
  const e = ev[k];
  if (e.kind !== 'res') continue;
  for (const re of [/generation (\d+) routine due/, /GEN (\d+) phase/, /BUY ADVICE gen (\d+)/]) { const m = e.t.match(re); if (m) gen = +m[1]; }
  for (const p of e.t.split(/(?=root <card> "Select)/)) {
    const head = /^root <card> "Select (a card to keep|card\(s\) to buy)/.exec(p);
    if (!head) continue;
    const cards = [...p.matchAll(/^\s+- (.+?) \$\d+/gm)].map((m) => m[1]);
    if (cards.length === 0) continue;
    let picked = null;
    for (let j = k + 1; j < ev.length; j++) {
      if (ev[j].kind !== 'cmd') continue;
      const m = ev[j].t.match(/ pick((?: "[^"]*")*)/);
      if (m) picked = [...m[1].matchAll(/"([^"]*)"/g)].map((x) => x[1]);
      break;
    }
    const key = `${gen}|${head[1]}|${cards.join(',')}`;
    if (decisions.some((d) => d.key === key)) continue; // the same prompt printed twice
    decisions.push({key, gen, kind: head[1] === 'a card to keep' ? 'draft' : 'buy', cards, picked});
  }
}

// --- context at the start of each generation ---------------------------------------------------------------------
const snapCache = {};
const ctxFor = (V, g) => {
  const f = path.join(gameDir, 'snapshots', `gen-${String(g).padStart(2, '0')}-first.json.gz`);
  if (!fs.existsSync(f)) return null;
  const spec = snapCache[f] = snapCache[f] || JSON.parse(zlib.gunzipSync(fs.readFileSync(f))).spec;
  const me = spec.players.find((p) => p.color === color);
  return V.contextFromView({...spec, thisPlayer: me, cardsInHand: []});
};

// --- what the cards realised, for whoever played them ----------------------------------------------------------
const ledgerFile = ledgerArg || path.join(HERE, 'ledger.jsonl');
const PAY = {megacredits: 1, steel: 2, titanium: 3, graphene: 4, floater: 3, microbe: 2, plants: 3};
const realised = {};
const gameName = JSON.parse(fs.readFileSync(path.join(gameDir, 'job.json'), 'utf8')).gameName ?? null;
for (const l of fs.readFileSync(ledgerFile, 'utf8').trim().split('\n')) {
  const r = JSON.parse(l);
  if (gameName && r.game.name.toLowerCase().replace(/ /g, '-') !== gameName && r.game.name !== gameName) continue;
  if (!r.real) continue;
  const paid = Object.entries(r.paid || {}).reduce((s, [u, n]) => s + n * (PAY[u] ?? 1), 0);
  realised[r.card] = {player: r.player.color, gen: r.genPlayed, vp: r.vp, net: +(r.real.total - paid - 3).toFixed(1)};
}

const out = [];
let flips = 0, compared = 0;
for (const d of decisions) {
  const co = ctxFor(OLD, d.gen), cn = ctxFor(NEW, d.gen);
  if (!co || !cn) continue;
  const price = (V, c, name) => +V.valueCard(name, c, {buy: true}).net.toFixed(1);
  const rows = d.cards.map((n) => ({n, old: price(OLD, co, n), new: price(NEW, cn, n), real: realised[n] || null}));
  compared++;
  if (d.kind === 'draft') {
    const top = (k) => [...rows].sort((a, b) => b[k] - a[k])[0].n;
    if (top('old') !== top('new')) {
      flips++;
      out.push({gen: d.gen, kind: 'draft', picked: d.picked, oldTop: top('old'), newTop: top('new'), cards: rows});
    }
  } else {
    const set = (k) => rows.filter((r) => r[k] > 0).map((r) => r.n).sort().join(', ');
    if (set('old') !== set('new')) {
      flips++;
      out.push({gen: d.gen, kind: 'buy', picked: d.picked, oldBuy: set('old'), newBuy: set('new'), cards: rows});
    }
  }
}
console.log(JSON.stringify({game: gameName, color, decisions: decisions.length, compared, flips, list: out}, null, 1));
