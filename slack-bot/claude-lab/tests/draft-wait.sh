#!/bin/bash
# Checks that the driver's waits do not return while this seat's only prompt is the optional
# "change your selection" one during a draft. Uses the local server.
BASE=http://127.0.0.1:8090; S=/Users/alexoedelman/src/terraforming-mars/slack-bot/claude-skill/terraforming-mars/scripts/tm.js
D=$(mktemp -d); cd "$D"
node --input-type=module - > game.json <<'JS'
const p = (name, color) => ({name, color, beginner: false, handicap: 0, first: false});
const config = {players: [p('A', 'red'), p('B', 'blue')],
  expansions: {corpera: true, promo: true, venus: true, colonies: true, prelude: true, prelude2: true, turmoil: false, community: false, ares: false, moon: false, pathfinders: false, ceo: false, starwars: false, underworld: false, deltaProject: false},
  boards: ['Tharsis'], seed: 0.4242, randomFirstPlayer: false, undoOption: true, showTimers: true, fastModeOption: false, showVP: 'all',
  aresExtremeVariant: false, politicalAgendasExtension: 'Standard', solarPhaseOption: false, removeNegativeGlobalEventsOption: false, modularMA: false,
  draftVariant: true, initialDraft: false, preludeDraftVariant: false, ceosDraftVariant: false, startingCorporations: 2, shuffleMapOption: false,
  randomMA: 'No randomization', includeFanMA: false, soloTR: false, customCorporationsList: [], bannedCards: [], includedCards: [], customColoniesList: [], customPreludes: [],
  requiresMoonTrackCompletion: false, requiresVenusTrackCompletion: false, moonStandardProjectVariant: false, moonStandardProjectVariant1: false, altVenusBoard: false,
  twoCorpsVariant: false, customCeos: [], startingCeos: 3, startingPreludes: 4};
const res = await fetch('http://127.0.0.1:8090/api/creategame', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(config)});
if (!res.ok) { console.error(res.status, await res.text()); process.exit(1); }
console.log(await res.text());
JS
A=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("game.json","utf8")).players[0].id)'); B=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("game.json","utf8")).players[1].id)')
STOP_AT_GEN=2 node /Users/alexoedelman/tm-claude-spike/lab/tests/dummy-stop.mjs $BASE $A > da.log 2>&1 & STOP_AT_GEN=2 node /Users/alexoedelman/tm-claude-spike/lab/tests/dummy-stop.mjs $BASE $B > db.log 2>&1 & wait
echo "dummies: $(tail -1 da.log) | $(tail -1 db.log)"
export TM_CACHE_DIR="$D/cache"
node $S use "$BASE/player?id=$A" > /dev/null
echo "A prompt before picking: $(node $S $A pending | head -1)"
first=$(node $S $A pending | sed -n 's/^ *- \([^$]*\) \$.*/\1/p' | head -1)
echo "A picks: $first -> $(node $S $A pick "$first" | head -1)"
echo "A prompt after picking: $(node $S $A pending | head -1)"
t0=$(date +%s); echo "A waitturn 6 (B has not picked): $(node $S $A waitturn 6 500 | tail -1) after $(( $(date +%s) - t0 ))s"
t0=$(date +%s); echo "A wait 6 (B has not picked): $(node $S $A wait 6 500 | tail -1 | cut -c1-60) after $(( $(date +%s) - t0 ))s"
( /bin/sleep 3; fb=$(TM_CACHE_DIR="$D/cacheb" node $S "$BASE/player?id=$B" pending | sed -n 's/^ *- \([^$]*\) \$.*/\1/p' | head -1); TM_CACHE_DIR="$D/cacheb" node $S $B pick "$fb" > /dev/null ) &
t0=$(date +%s); echo "A waitturn 20 (B picks after 3s): $(node $S $A waitturn 20 500 | tail -1) after $(( $(date +%s) - t0 ))s"
wait
