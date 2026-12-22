#!/usr/bin/env node
// Creates arena games on the local server.
//
//   node newgame.mjs seed <seed>        prints the id of the template game for <seed>, creating it once
//   node newgame.mjs clone <seed>       prints a new game (JSON) that starts exactly as that template did
//
// The server ignores the `seed` in a create-game request (createGame() always draws a fresh
// StrongRandom), so a seed here is a name for a stored template game: seeds/<seed>.json records its
// id, and every clone of it (the server's own "clone game" feature, which copies save 0: the deck
// order, the cards dealt, the milestones and awards, the generator's state) starts identically. The
// same seed therefore means the same deal in every experiment, for as long as the server keeps its
// database.
//
// Settings are the friends' usual ones (BUILD-CONTEXT.md). ARENA_BOARD picks the board
// (default Tharsis); the seat that moves first is seed mod 4, so it varies by seed and not by arm.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.ARENA_SERVER || 'http://127.0.0.1:8090';
if (/herokuapp/.test(BASE)) { console.error('refusing to create test games on the public server'); process.exit(1); }
const NAMES = ['Claude', 'Marta', 'Jonas', 'Ines'];
const COLORS = ['orange', 'red', 'blue', 'green'];
const [cmd, seed] = process.argv.slice(2);
if (!['seed', 'clone'].includes(cmd) || !/^[\w.-]+$/.test(seed || '')) { console.error('usage: newgame.mjs seed|clone <seed>'); process.exit(1); }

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

async function template() {
  const file = path.join(HERE, 'seeds', `${seed}.json`);
  if (fs.existsSync(file)) {
    const t = JSON.parse(fs.readFileSync(file, 'utf8'));
    // A template is only good while the server still has it.
    const r = await fetch(`${BASE}/api/spectator?id=${t.spectatorId}`);
    if (r.ok) return t;
    throw new Error(`seeds/${seed}.json names game ${t.id}, which ${BASE} no longer has (HTTP ${r.status}). Delete the file to deal this seed afresh; results will not be comparable with earlier runs of it.`);
  }
  const g = await create(undefined);
  const t = {seed, id: g.id, spectatorId: g.spectatorId, board: config().boards[0], first: NAMES[first], created: new Date().toISOString()};
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, JSON.stringify(t, null, 1) + '\n');
  return t;
}

try {
  const t = await template();
  if (cmd === 'seed') console.log(t.id);
  else console.log(JSON.stringify({seed, template: t.id, ...(await create(t.id))}));
} catch (e) { console.error(String(e.message || e)); process.exit(1); }
