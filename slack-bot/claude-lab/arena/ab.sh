#!/bin/bash
# Paired comparison of two versions of the skill. For each seed, two games that start identically
# (same deal, board, milestones, awards, deck order, seat) are played by a Claude seat against
# three opponents, one with skill A and one with skill B, at the same time.
#
# Usage: ab.sh <name> <skill dir A> <skill dir B> <seeds...>
# Writes $ARENA_HOME/runs/<name>/results.jsonl (one line per finished seat: seed, arm, claude_vp,
# claude_rank, players with their VP, generations, wall_minutes, cost_usd, ...) and prints the table
# at the end (again any time with: node ab-table.mjs <that file>).
# Each seat's own files are in runs/<name>/<seed>-A/ and <seed>-B/.
#
# The two skill directories are copied into runs/<name>/skill-A and skill-B the first time, and
# every seed plays those copies, so editing a skill during an experiment does not split it.
# Running the same command again skips the seats already in results.jsonl and plays the rest.
#
# Environment:
#   AB_MODEL         model for both seats (default opus)
#   AB_MAX_MINUTES   time limit per game (default 240); a game cut off is recorded but marked
#   AB_BOTS          the opponents' policy in ../bot/arena.mjs (default simple; any policy it has),
#                    or `dummies` for table-dummy.sh (first-legal-choice seats that never terraform,
#                    so a game ends only if Claude finishes the planet alone). If the policy's file
#                    does not exist, dummies are used and the first line printed says so.
#   TABLE_CMD        replaces both: a command that is given the seed as its last argument, creates
#                    the game, prints a line containing the open seat's player URL (and `game <id>`
#                    if its saves are to be purged), and plays the other three seats until the game
#                    ends or it is killed. Two runs of it with one seed must produce identical games
#                    (ab.sh checks the deal and refuses the seed if not).
#   ARENA_HOME, TM_BUDGET_USD, ARENA_GRACE_MINUTES, CLAUDE_BIN   as in claude-seat.sh
# Disk: the local server's data volume is small. ab.sh stops before a seed when it has less than
# 1 GB free, and deletes each game's saves once its result is recorded (templates are kept).
# Cost and time per seed: see ARENA.md.
set -u
[ $# -ge 4 ] || { sed -n '2,31p' "$0"; exit 2; }
NAME="$1"; SRC_A="$2"; SRC_B="$3"; shift 3
ARENA="$(cd "$(dirname "$0")" && pwd)"; BOT="$ARENA/../bot"
ARENA_HOME="${ARENA_HOME:-$HOME/tm-claude-spike/lab/arena}"; export ARENA_HOME
OUT="$ARENA_HOME/runs/$NAME"; RESULTS="$OUT/results.jsonl"
MODEL="${AB_MODEL:-opus}"; MAXMIN="${AB_MAX_MINUTES:-240}"; BOTS="${AB_BOTS:-simple}"
BASE="${ARENA_SERVER:-http://127.0.0.1:8090}"; export ARENA_SERVER="$BASE"
mkdir -p "$OUT" "$ARENA_HOME/seeds" || exit 1

for arm in A B; do
  src="$SRC_A"; [ "$arm" = B ] && src="$SRC_B"
  [ -f "$src/SKILL.md" ] || { echo "no SKILL.md in $src"; exit 2; }
  if [ ! -d "$OUT/skill-$arm" ]; then cp -R "$src" "$OUT/skill-$arm" && (cd "$src" && pwd) > "$OUT/skill-$arm.source"; fi
done
if diff -rq "$OUT/skill-A" "$OUT/skill-B" > /dev/null; then echo "note: skill A and skill B are identical; this run measures the noise between two games on one deal"; fi

if [ -n "${TABLE_CMD:-}" ]; then OPPONENTS="$TABLE_CMD"
elif [ "$BOTS" = dummies ]; then OPPONENTS="table-dummy.sh"
elif [ -f "$BOT/arena.mjs" ] && { [ -f "$BOT/policy-$BOTS.mjs" ] || [ "$BOTS" = dummy ] || [ "$BOTS" = random ]; }; then OPPONENTS="bot/arena.mjs $BOTS"
else OPPONENTS="table-dummy.sh"; echo "note: no bot policy '$BOTS' in $BOT; the opponents are dummies"; fi
echo "ab $NAME: model $MODEL, opponents: $OPPONENTS, limit $MAXMIN min per game, seeds: $*"

# table <seed> <dir>: runs the opponents for one game in the foreground
table() {
  case "$OPPONENTS" in
    "bot/arena.mjs "*)
      case "$1" in *[!0-9]*) echo "bot/arena.mjs needs numeric seeds, got $1"; return 1 ;; esac
      # Claude's place in the turn order goes round with the seed; the seeds file is the arena's own,
      # so nothing else rewrites it while a pair is being dealt.
      local pol= i=0
      while [ "$i" -lt 4 ]; do
        if [ "$i" -eq $(( $1 % 4 )) ]; then pol="$pol${pol:+,}open"; else pol="$pol${pol:+,}$BOTS"; fi
        i=$((i + 1))
      done
      exec node "$BOT/arena.mjs" --base "$BASE" --games 1 --players 4 --policies "$pol" --open-seat Claude --seed-base "$1" --seeds-file "$ARENA_HOME/seeds/bot-arena.json" --out "$2/bots.jsonl" ;;
    table-dummy.sh) exec bash "$ARENA/table-dummy.sh" "$1" ;;
    *) exec $TABLE_CMD "$1" ;;
  esac
}
recorded() { [ -f "$RESULTS" ] && grep -q "\"seed\":\"$1\",\"arm\":\"$2\"" "$RESULTS"; }
url_of() { grep -o -E 'https?://[^ ]+/player\?id=p[0-9a-f]+' "$1/table.log" 2>/dev/null | head -1; }
game_of() { grep -o -E 'game g[0-9a-f]+' "$1/table.log" 2>/dev/null | head -1 | cut -d' ' -f2; }
TABLES=; SEATS=
trap 'kill $SEATS $TABLES 2>/dev/null; sleep 3; exit 143' TERM INT

for seed in "$@"; do
  arms=
  for arm in A B; do recorded "$seed" "$arm" || arms="$arms $arm"; done
  [ -z "$arms" ] && { echo "seed $seed: both arms already recorded"; continue; }
  free=$(node "$ARENA/newgame.mjs" free 2>/dev/null)
  if [ -n "$free" ] && [ "$free" -lt 1024 ]; then
    echo "STOPPED before seed $seed: only $free MB free on the local server's data volume (need 1024). Run tools/server.sh wipe when no other games are being played, then this command again; seeds keep their deals."
    break
  fi
  node "$ARENA/newgame.mjs" vault > /dev/null   # put back templates a wipe removed
  TABLES=; SEATS=; ok=1; deal=
  # Tables start one after the other: the first one may have to create the seed's template game.
  for arm in $arms; do
    dir="$OUT/$seed-$arm"
    [ -e "$dir" ] && mv "$dir" "$dir.unfinished-$(date +%m%d-%H%M%S)"
    mkdir -p "$dir"
    ( table "$seed" "$dir" ) > "$dir/table.log" 2>&1 &
    echo $! > "$dir/table.pid"; TABLES="$TABLES $!"
    i=0; until [ -n "$(url_of "$dir")" ] || ! kill -0 "$(cat "$dir/table.pid")" 2>/dev/null || [ "$i" -ge 120 ]; do sleep 1; i=$((i + 1)); done
    url=$(url_of "$dir")
    [ -n "$url" ] || { echo "seed $seed arm $arm: the opponents printed no player url: $(tail -n 3 "$dir/table.log" | tr '\n' ' ')"; ok=0; break; }
    d=$(node "$ARENA/seat-result.mjs" deal "${url%%/player*}" "${url##*id=}")
    case "$d" in error:*) echo "seed $seed arm $arm: cannot read the deal: $d"; ok=0; break ;; esac
    echo "$d" > "$dir/deal.txt"
    [ -n "$deal" ] && [ "$deal" != "$d" ] && { echo "seed $seed: the two games were dealt differently, so they are not a pair; skipping the seed (see $OUT/$seed-*/deal.txt)"; ok=0; break; }
    deal="$d"
  done
  node "$ARENA/newgame.mjs" vault > /dev/null   # keep the template this seed may just have made
  # An arm played alone (the other is already recorded) must still be the same deal as its pair.
  if [ "$ok" -eq 1 ]; then
    for arm in A B; do
      f="$OUT/$seed-$arm/deal.txt"
      [ -f "$f" ] && [ "$(cat "$f")" != "$deal" ] && { echo "seed $seed: this deal differs from the one arm $arm was recorded on; skipping the seed"; ok=0; }
    done
  fi
  if [ "$ok" -eq 1 ]; then
    for arm in $arms; do
      dir="$OUT/$seed-$arm"
      bash "$ARENA/claude-seat.sh" "$NAME/$seed-$arm" "$(url_of "$dir")" "$OUT/skill-$arm" "$MODEL" "$MAXMIN" > "$dir/seat.out" 2>&1 &
      echo $! > "$dir/seat.pid"; SEATS="$SEATS $!"
    done
    echo "seed $seed: playing arm(s)$arms  ($(date '+%H:%M'))"
    for p in $SEATS; do wait "$p"; done
    for arm in $arms; do
      dir="$OUT/$seed-$arm"
      tail -n 1 "$dir/seat.out"
      [ -f "$dir/result.json" ] || { echo "seed $seed arm $arm: no result, not recorded"; continue; }
      node -e '
        const [file, seed, arm, source, opponents] = process.argv.slice(1);
        const r = JSON.parse(require("fs").readFileSync(file, "utf8"));
        console.log(JSON.stringify({seed, arm, claude_vp: r.claude.vp, claude_rank: r.claude.rank, claude_name: r.claude.name,
          players: r.players.map((p) => ({name: p.name, vp: p.vp})), generations: r.generation, phase: r.phase, wall_minutes: r.wall_minutes,
          cost_usd: r.cost_usd, cost_partial: r.cost_partial, model: r.model, opponents, stopped: r.stopped, runs: r.runs,
          skill_source: source, dir: r.label, finished: new Date().toISOString()}));
      ' "$dir/result.json" "$seed" "$arm" "$(cat "$OUT/skill-$arm.source")" "$OPPONENTS" >> "$RESULTS"
    done
  fi
  kill $TABLES 2>/dev/null; sleep 1
  for arm in $arms; do
    g=$(game_of "$OUT/$seed-$arm"); [ -n "$g" ] && node "$ARENA/newgame.mjs" purge "$g" > /dev/null
  done
  TABLES=; SEATS=
done

echo
[ -s "$RESULTS" ] && node "$ARENA/ab-table.mjs" "$RESULTS"
