#!/bin/bash
# A table of stand-in opponents: creates a game for <seed> (a clone of that seed's template, see
# newgame.mjs), seats three first-legal-choice dummies, prints the open seat and stays until the
# game ends or it is stopped.
# Usage: table-dummy.sh <seed>
# Prints: OPEN SEAT  game <id>  seed <seed>  Claude: <player url>      (the form ab.sh looks for)
# OPPONENT_CMD is the command for one opponent seat, called as: $OPPONENT_CMD <base url> <player id>
set -u
SEED="$1"
ARENA="$(cd "$(dirname "$0")" && pwd)"
BASE="${ARENA_SERVER:-http://127.0.0.1:8090}"
OPPONENT_CMD="${OPPONENT_CMD:-node $ARENA/../../gate-test/dummy.mjs}"
GAME_JSON=$(ARENA_SERVER="$BASE" node "$ARENA/newgame.mjs" clone "$SEED") || exit 1
ids() { node -e 'const g = JSON.parse(process.argv[1]); console.log(g.players.filter((p) => (p.name === "Claude") === (process.argv[2] === "claude")).map((p) => p.id).join("\n"))' "$GAME_JSON" "$1"; }
PIDS=
trap 'kill $PIDS 2>/dev/null; exit 0' TERM INT
for id in $(ids bots); do
  $OPPONENT_CMD "$BASE" "$id" &
  PIDS="$PIDS $!"
done
echo "OPEN SEAT  game $(node -e 'console.log(JSON.parse(process.argv[1]).id)' "$GAME_JSON")  seed $SEED  Claude: $BASE/player?id=$(ids claude)"
wait
