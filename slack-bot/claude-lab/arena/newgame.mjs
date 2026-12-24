#!/usr/bin/env node
// Creates arena games on the local server, and looks after their saves.
//
//   node newgame.mjs seed <seed>        prints the id of the template game for <seed>, creating it once
//   node newgame.mjs clone <seed>       prints a new game (JSON) that starts exactly as that template did
//   node newgame.mjs vault              keeps a copy of every template's first save, and puts back any the
//                                       server's disk has lost (after `server.sh wipe`)
//   node newgame.mjs purge <game id>    deletes that game's saves from the server's disk (never a template's)
//   node newgame.mjs free               prints the megabytes free on the server's data volume
//
// The server ignores the `seed` in a create-game request (createGame() always draws a fresh
// StrongRandom), so a seed here is a name for a stored template game: $ARENA_HOME/seeds/<seed>.json
// records its id, and every clone of it (the server's own "clone game" feature, which copies save 0:
// the deck order, the cards dealt, the milestones and awards, the generator's state) starts
// identically. A clone needs only the template's save 0 on the server's disk, so `vault` keeps a copy
// of that one file in seeds/saves/ and restores it: the same seed is then the same deal in every
// experiment, wipes included. It covers the templates in seeds/bot-arena.json (made by bot/arena.mjs
// for ab.sh) as well.
//
// The server writes the whole game after every move, and its disk is a small capped volume
// (SPRINT-2.md), hence `purge` and `free`.
//
// Settings are the friends' usual ones (BUILD-CONTEXT.md). ARENA_BOARD picks the board
// (default Tharsis); the seat that moves first is seed mod 4, so it varies by seed and not by arm.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const HOME = process.env.ARENA_HOME || path.join(os.homedir(), 'tm-claude-spike/lab/arena');
const SEEDS = path.join(HOME, 'seeds');
const DB = process.env.ARENA_DB_DIR || path.join(os.homedir(), 'tm-claude-spike/lab/server/db/files');
const BASE = process.env.ARENA_SERVER || 'http://127.0.0.1:8090';
if (/herokuapp/.test(BASE)) { console.error('refusing to create test games on the public server'); process.exit(1); }
const NAMES = ['Claude', 'Marta', 'Jonas', 'Ines'];
const COLORS = ['orange', 'red', 'blue', 'green'];
const [cmd, seed = ''] = process.argv.slice(2);
const usage = () => { console.error('usage: newgame.mjs seed|clone <seed> | vault | purge <game id> | free'); process.exit(1); };
if (!['seed', 'clone', 'vault', 'purge', 'free'].includes(cmd)) usage();
if (['seed', 'clone'].includes(cmd) && !/^[\w.-]+$/.test(seed)) usage();

const hash = [...seed].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 0);
const first = /^\d+$/.test(seed) ? Number(seed) % 4 : hash % 4;
const config = (clonedGamedId) => ({
  players: NAMES.map((name, i) => ({name, color: COLORS[i], beginner: false, handicap: 0, first: i === first})),
  expansions: {corpera: true, promo: true, venus: true, colonies: true, prelude: true, prelude2: true, turmoil: false,
    community: false, ares: false, moon: false, pathfinders: false, ceo: false, starwars: false, underworld: false, deltaProject: false},
  boards: [process.env.ARENA_BOARD || 'Tharsis'], seed: 0, randomFirstPlayer: false, clonedGamedId,
  undoOption: true, showTimers: true, fastModeOption: false, showVP: 'all',
  aresExtremeVariant: false, politicalAgendasExtension: 'Standard', solarPhaseOption: false,
  removeNegativeGlobalEventsOption: false, modularMA: false,
  draftVariant: true, initialDraft: false, preludeDraftVariant: false, ceosDraftVariant: false,
  startingCorporations: 3, shuffleMapOption: false, randomMA: 'Limited synergy', includeFanMA: true, soloTR: false,
  customCorporationsList: [], bannedCards: [], includedCards: [], customColoniesList: [], customPreludes: [],
  requiresMoonTrackCompletion: false, requiresVenusTrackCompletion: false,
  moonStandardProjectVariant: false, moonStandardProjectVariant1: false, altVenusBoard: false,
  twoCorpsVariant: false, customCeos: [], startingCeos: 3, startingPreludes: 4,
});

async function create(clonedGamedId) {
  const res = await fetch(`${BASE}/api/creategame`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(config(clonedGamedId))});
  const text = await res.text();
  if (!res.ok) throw new Error(`creategame HTTP ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

const save0 = (id) => path.join(DB, 'history', `${id}-00000.json`);
const kept = (id) => path.join(SEEDS, 'saves', `${id}-00000.json`);
/** Ids of every template game: one per seeds/<seed>.json, and the values of seeds/bot-arena.json. */
function templateIds() {
  const ids = [];
  let files = [];
  try { files = fs.readdirSync(SEEDS).filter((f) => f.endsWith('.json')); } catch { /* no seeds yet */ }
  for (const f of files) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(SEEDS, f), 'utf8')); } catch { continue; }
    if (typeof j.id === 'string') ids.push(j.id); else ids.push(...Object.values(j).filter((v) => typeof v === 'string'));
  }
  return ids.filter((id) => /^g[0-9a-f]+$/.test(id));
}
/** Copies each template's save 0 to seeds/saves/, or back to the server's disk when it is missing there. */
function vault() {
  let saved = 0; let restored = 0; const lost = [];
  if (!fs.existsSync(DB)) throw new Error(`the server's data directory ${DB} does not exist (set ARENA_DB_DIR)`);
  fs.mkdirSync(path.join(SEEDS, 'saves'), {recursive: true});
  fs.mkdirSync(path.join(DB, 'history'), {recursive: true});
  for (const id of templateIds()) {
    const onDisk = fs.existsSync(save0(id)); const inVault = fs.existsSync(kept(id));
    if (onDisk && !inVault) { fs.copyFileSync(save0(id), kept(id)); saved++; }
    else if (!onDisk && inVault) { fs.copyFileSync(kept(id), save0(id)); restored++; }
    else if (!onDisk && !inVault) lost.push(id);
  }
  return {saved, restored, lost};
}

async function template() {
  const file = path.join(SEEDS, `${seed}.json`);
  if (fs.existsSync(file)) {
    const t = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (fs.existsSync(save0(t.id)) || fs.existsSync(kept(t.id))) return t;
    console.error(`seed ${seed}: its template ${t.id} is gone from the server's disk and was never kept; dealing it afresh, so results are not comparable with earlier runs of this seed`);
  }
  const g = await create(undefined);
  const t = {seed, id: g.id, spectatorId: g.spectatorId, board: config().boards[0], first: NAMES[first], created: new Date().toISOString()};
  fs.mkdirSync(SEEDS, {recursive: true});
  fs.writeFileSync(file, JSON.stringify(t, null, 1) + '\n');
  return t;
}

try {
  if (cmd === 'free') {
    const s = fs.statfsSync(DB);
    console.log(Math.floor(s.bavail * s.bsize / 1048576));
  } else if (cmd === 'vault') {
    const v = vault();
    console.log(`templates: ${v.saved} newly kept, ${v.restored} restored to the server's disk${v.lost.length ? `, ${v.lost.length} lost (${v.lost.join(' ')})` : ''}`);
  } else if (cmd === 'purge') {
    if (!/^g[0-9a-f]+$/.test(seed)) usage();
    if (templateIds().includes(seed)) throw new Error(`${seed} is a seed's template; not deleting it`);
    let n = 0;
    for (const f of fs.readdirSync(path.join(DB, 'history'))) if (f.startsWith(seed + '-')) { fs.unlinkSync(path.join(DB, 'history', f)); n++; }
    if (fs.existsSync(path.join(DB, seed + '.json'))) { fs.unlinkSync(path.join(DB, seed + '.json')); n++; }
    console.log(`purged ${n} files of ${seed}`);
  } else {
    const t = await template();
    vault();
    if (cmd === 'seed') console.log(t.id);
    else console.log(JSON.stringify({seed, template: t.id, ...(await create(t.id))}));
  }
} catch (e) { console.error(String(e.message || e)); process.exit(1); }
