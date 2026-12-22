#!/bin/bash
# Plays two dummy seats to generation 2's action phase on the local server, then shows what the pass guard says.
BASE=http://127.0.0.1:8090; S=/Users/alexoedelman/src/terraforming-mars/slack-bot/claude-skill/terraforming-mars/scripts/tm.js
D=$(mktemp -d); cd "$D"
sed -n '/^node --input-type=module/,/^JS$/p' /Users/alexoedelman/tm-claude-spike/lab/tests/draft-wait.sh | sed '1d;$d' | sed 's/draftVariant: true/draftVariant: false/' > create.mjs
node create.mjs > game.json || exit 1
A=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("game.json","utf8")).players[0].id)'); B=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("game.json","utf8")).players[1].id)')
STOP_AT_GEN=${1:-3} node /Users/alexoedelman/tm-claude-spike/lab/tests/dummy-stop.mjs $BASE $A > da.log 2>&1 & STOP_AT_GEN=${1:-3} node /Users/alexoedelman/tm-claude-spike/lab/tests/dummy-stop.mjs $BASE $B > db.log 2>&1 & wait
export TM_CACHE_DIR="$D/cache"; node $S use "$BASE/player?id=$A" > /dev/null
for i in 1 2 3 4 5 6; do for P in $A $B; do case "$(node $S $P pending | head -1)" in *"Take your"*|*"no pending"*) ;; *) node /Users/alexoedelman/tm-claude-spike/lab/tests/dummy-once.mjs $BASE $P;; esac; done; done
for P in $A $B; do
  echo "seat $P: $(node $S $P brief --compact --nohand --noopp | sed -n 3p | cut -c1-120)"
  echo "  prompt: $(node $S $P pending | head -1 | cut -c1-80)"
  echo "  menu: $(node $S $P pending | grep -E '^ +\[[0-9]+\] ' | sed 's/ — respond.*//' | cut -c1-64 | tr '\n' '|')"
  node $S $P pending | sed -n 2,11p | cut -c1-190
  node $S $P clock | tail -3 | cut -c1-230
  case "$(node $S $P pending | head -1)" in *"Take your"*) echo "  --- city standard project:"; node $S $P sp "City" | head -14 | cut -c1-210;; esac
  echo "  batch pass --force -> $(node $S $P batch '[["pass","--force"]]' | tail -2 | cut -c1-300)"
  echo "  pass -> $(node $S $P pass | head -2 | cut -c1-330)"
done
