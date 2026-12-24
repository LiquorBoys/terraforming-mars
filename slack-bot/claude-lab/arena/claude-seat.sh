#!/bin/bash
# Runs one Claude seat through the supervisor (run-seat.sh, the production one with one line
# changed) and the OS sandbox, to the end of its game or a time limit, then prints one score line.
#
# Usage: claude-seat.sh <label> <player url> <skill dir> [model] [max minutes]
#   label         names the run: everything goes to $ARENA_HOME/runs/<label>/ (game/ is the seat's game
#                 directory, as ~/tm-claude/games/<id>/ is in production; result.json is the outcome)
#   player url    e.g. http://127.0.0.1:8090/player?id=p...
#   skill dir     a terraforming-mars skill directory (the one holding SKILL.md); copied at first start
#   model         default opus
#   max minutes   default 240. To change the limit of a seat that is running, write the new number
#                 of minutes to runs/<label>/max_minutes.
# Environment:
#   ARENA_HOME    where runs/ and seeds/ live (default ~/tm-claude-spike/lab/arena, outside the checkout)
#   TM_BUDGET_USD the cap passed to --max-budget-usd (default 25)
#   ARENA_GRACE_MINUTES  how long the seat may go on after the server reports the end of the game
#                 (default 10). Claude Code reports the cost only when the model's turn ends, and a
#                 whole game can be one turn, so the seat is left to finish it (in practice it writes
#                 its postmortem, as in production) and is stopped the moment the turn ends. 0 stops
#                 it at once: the score is final by then, but the cost will be missing.
#   CLAUDE_BIN    the claude executable, as in production; fake-claude.sh stands in for it in tests
# Running it again with the same label resumes that seat's session.
#
# A loopback URL is rewritten to http://[::ffff:127.0.0.1]:<port>. Inside the sandbox every
# connection must go through Claude Code's proxy, and the sandbox sets NO_PROXY for 127.0.0.1 and
# localhost, so clients try those directly and are refused (EPERM). The IPv4-mapped form is not in
# NO_PROXY, goes through the proxy, and the proxy allows exactly that host and port (ARENA.md).
set -u
[ $# -ge 3 ] || { sed -n '2,22p' "$0"; exit 2; }
LABEL="$1"; URL="$2"; SKILL="$3"; MODEL="${4:-opus}"; MAXMIN="${5:-240}"
ARENA="$(cd "$(dirname "$0")" && pwd)"
ARENA_HOME="${ARENA_HOME:-$HOME/tm-claude-spike/lab/arena}"; export ARENA_HOME
PROD="$ARENA/../../claude-runner/run-seat.sh"
SKILL="$(cd "$SKILL" 2>/dev/null && pwd)"; [ -f "$SKILL/SKILL.md" ] || { echo "no SKILL.md in the skill directory $3"; exit 2; }
case "$URL" in *"/player?id=p"*) ;; *) echo "not a player url: $URL"; exit 2 ;; esac
ROOT="$ARENA_HOME/runs/$LABEL"; GAME="$ROOT/game"
mkdir -p "$GAME" || exit 1

# The copy must stay the production supervisor plus the one allowlist line.
if [ -f "$PROD" ] && ! sed 's|\${BASE#https://}|${BASE#*://}|' "$PROD" | cmp -s - "$ARENA/run-seat.sh"; then
  echo "warning: $ARENA/run-seat.sh no longer matches claude-runner/run-seat.sh apart from the allowlist line; copy it again" >&2
fi

PLAYER="${URL##*id=}"; BASE="${URL%%/player*}"
case "$URL" in
  http://127.0.0.1:*|http://localhost:*)
    SEAT_URL="http://[::ffff:127.0.0.1]:${URL#http://*:}"
    # The local server's disk is a small capped volume, and a full one loses the game.
    free=$(node "$ARENA/newgame.mjs" free 2>/dev/null)
    [ -n "$free" ] && [ "$free" -lt 1024 ] && { echo "$LABEL: not started: only $free MB free on the local server's data volume (need 1024); purge finished games or run tools/server.sh wipe"; exit 3; } ;;
  *) SEAT_URL="$URL" ;;
esac
[ -f "$GAME/job.json" ] || printf '{"playerUrl": "%s", "gameName": "arena %s", "hostUserId": "U_ARENA", "model": "%s"}\n' "$SEAT_URL" "$LABEL" "$MODEL" > "$GAME/job.json"
rm -f "$GAME/done"
echo "$MAXMIN" > "$ROOT/max_minutes"

# Everything the supervisor would share between games (skill checkout, league, lessons) is private
# to this run, and it has nobody to notify.
env -u TM_STATUS_URL -u TM_SKILL_REPO -u TM_LEAGUE_DIR \
  TM_RUNNER_HOME="$ROOT" TM_SKILL_DIR="$SKILL" TM_BUDGET_USD="${TM_BUDGET_USD:-25}" \
  bash "$ARENA/run-seat.sh" "$GAME" > "$ROOT/supervisor.out" 2>&1 &
SUP=$!
stop() {
  kill -TERM "$SUP" 2>/dev/null
  local i=0; while kill -0 "$SUP" 2>/dev/null && [ "$i" -lt 20 ]; do sleep 1; i=$((i + 1)); done
  # Anything the run left behind (a watcher in the background, say) names the game directory.
  pkill -TERM -f "$GAME/" 2>/dev/null; sleep 2; pkill -KILL -f "$GAME/" 2>/dev/null
}
trap 'stop; exit 143' TERM INT

turns() { cat "$GAME"/logs/*.jsonl 2>/dev/null | grep '"type":"result"' | grep -c '"total_cost_usd"'; }   # finished turns
T0=$(date +%s); WHY=; ENDED=; GRACE="${ARENA_GRACE_MINUTES:-10}"
while kill -0 "$SUP" 2>/dev/null; do
  if [ -n "$ENDED" ] || [ "$(node "$ARENA/seat-result.mjs" phase "$BASE" "$PLAYER")" = end ]; then
    [ -z "$ENDED" ] && { ENDED=$(date +%s); TURNS=$(turns); }
    [ "$(turns)" -gt "$TURNS" ] && { WHY="game ended"; break; }
    [ "$(date +%s)" -ge $(( ENDED + GRACE * 60 )) ] && { WHY="game ended (last turn cut off after $GRACE min)"; break; }
  fi
  m=$(cat "$ROOT/max_minutes" 2>/dev/null); case "$m" in ''|*[!0-9]*) ;; *) MAXMIN="$m" ;; esac
  [ "$(date +%s)" -ge $(( T0 + MAXMIN * 60 )) ] && { WHY="time limit of $MAXMIN minutes"; break; }
  if [ -n "$ENDED" ]; then sleep 3; else sleep 10; fi
done
if [ -n "$WHY" ]; then stop; else wait "$SUP"; WHY="supervisor exited with status $?"; fi
MINUTES=$(( ($(date +%s) - T0 + 30) / 60 ))
LEFT=$(pgrep -f "$GAME/" | wc -l | tr -d ' ')

node "$ARENA/seat-result.mjs" result "$BASE" "$PLAYER" "$GAME" > "$ROOT/result.tmp" || { echo "$LABEL: no result (the server could not be read); stopped: $WHY"; exit 1; }
node -e '
  const [file, label, skill, model, minutes, why, left] = process.argv.slice(1);
  const r = {label, skill, model, ...JSON.parse(require("fs").readFileSync(file, "utf8")), wall_minutes: Number(minutes), stopped: why, leftover_processes: Number(left)};
  require("fs").writeFileSync(file.replace(/tmp$/, "json"), JSON.stringify(r) + "\n");
  const cost = r.cost_usd === null ? "cost unknown" : "$" + r.cost_usd.toFixed(2) + (r.cost_partial ? "+ (last turn cut off)" : "");
  console.log(`${label}: ${r.claude.name} ${r.claude.vp} VP, rank ${r.claude.rank}/${r.players.length} | ${r.players.map((p) => p.name + " " + p.vp).join(", ")} | gen ${r.generation} ${r.phase} | ${minutes} min | ${cost} | stopped: ${why}${r.leftover_processes ? " | " + left + " processes left behind" : ""}`);
' "$ROOT/result.tmp" "$LABEL" "$SKILL" "$MODEL" "$MINUTES" "$WHY" "$LEFT" && rm -f "$ROOT/result.tmp"
