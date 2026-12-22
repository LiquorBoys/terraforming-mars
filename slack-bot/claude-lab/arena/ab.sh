#!/bin/bash
# Paired comparison of two versions of the skill. For each seed, two games that start identically
# (same deal, board, milestones, awards, deck order, seat) are played by a Claude seat against
# three opponents, one with skill A and one with skill B, at the same time.
#
# Usage: ab.sh <name> <skill dir A> <skill dir B> <seeds...>
# Writes runs/<name>/results.jsonl (one line per finished seat: seed, arm, claude_vp, claude_rank,
# players with their VP, generations, wall_minutes, cost_usd, ...) and prints the table at the end
# (again any time with: node ab-table.mjs runs/<name>/results.jsonl).
# Each seat's own files are in runs/<name>/<seed>-A/ and <seed>-B/.
#
# The two skill directories are copied into runs/<name>/skill-A and skill-B the first time, and
# every seed plays those copies, so editing a skill during an experiment does not split it.
# Running the same command again skips the seats already in results.jsonl and plays the rest.
#
# Environment:
#   AB_MODEL         model for both seats (default opus)
#   AB_MAX_MINUTES   time limit per game (default 240); a game cut off is recorded but marked
#   TABLE_CMD        the opponents: a command that is given the seed as its last argument, creates
#                    the game, prints a line containing the open seat's player URL, and plays the
#                    other three seats until the game ends or it is killed. Two runs of it with one
#                    seed must produce identical games (ab.sh checks the deal and refuses if not).
#                    Default: the bots of ../bot/arena.mjs with policy $AB_BOTS when that policy
#                    exists (AB_BOTS defaults to advised), otherwise table-dummy.sh.
#   TM_BUDGET_USD, ARENA_POSTMORTEM   passed on to claude-seat.sh
# Cost: a real game has cost $4 to $7 of usage per seat, so a seed is about $10 to $14.
set -u
[ $# -ge 4 ] || { sed -n '2,25p' "$0"; exit 2; }
NAME="$1"; SRC_A="$2"; SRC_B="$3"; shift 3
ARENA="$(cd "$(dirname "$0")" && pwd)"; LAB="$(dirname "$ARENA")"
OUT="$ARENA/runs/$NAME"; RESULTS="$OUT/results.jsonl"
MODEL="${AB_MODEL:-opus}"; MAXMIN="${AB_MAX_MINUTES:-240}"; BOTS="${AB_BOTS:-advised}"
BASE="${ARENA_SERVER:-http://127.0.0.1:8090}"
mkdir -p "$OUT" || exit 1

for arm in A B; do
  src="$SRC_A"; [ "$arm" = B ] && src="$SRC_B"
  [ -f "$src/SKILL.md" ] || { echo "no SKILL.md in $src"; exit 2; }
  if [ ! -d "$OUT/skill-$arm" ]; then cp -R "$src" "$OUT/skill-$arm" && (cd "$src" && pwd) > "$OUT/skill-$arm.source"; fi
done
if diff -rq "$OUT/skill-A" "$OUT/skill-B" > /dev/null; then echo "note: skill A and skill B are identical; this run measures the noise between two games on one deal"; fi

if [ -n "${TABLE_CMD:-}" ]; then OPPONENTS="$TABLE_CMD"
elif [ -f "$LAB/bot/policy-$BOTS.mjs" ] || [ "$BOTS" = dummy ] || [ "$BOTS" = random ]; then OPPONENTS="bot/arena.mjs $BOTS"
else OPPONENTS="table-dummy.sh"; fi
echo "ab $NAME: model $MODEL, opponents: $OPPONENTS, limit $MAXMIN min per game, seeds: $*"

# table <seed>: runs the opponents for one game in the foreground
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
      mkdir -p "$ARENA/seeds"
      exec node "$LAB/bot/arena.mjs" --base "$BASE" --games 1 --players 4 --policies "$pol" --open-seat Claude --seed-base "$1" --seeds-file "$ARENA/seeds/bot-arena.json" --out "$2/bots.jsonl" ;;
    table-dummy.sh) ARENA_SERVER="$BASE" exec bash "$ARENA/table-dummy.sh" "$1" ;;
    *) exec $TABLE_CMD "$1" ;;
  esac
}
recorded() { [ -f "$RESULTS" ] && grep -q "\"seed\":\"$1\",\"arm\":\"$2\"" "$RESULTS"; }
url_of() { grep -o -E 'https?://[^ ]+/player\?id=p[0-9a-f]+' "$1/table.log" 2>/dev/null | head -1; }
TABLES=; SEATS=
trap 'kill $SEATS $TABLES 2>/dev/null; sleep 3; exit 143' TERM INT

for seed in "$@"; do
  arms=
  for arm in A B; do recorded "$seed" "$arm" || arms="$arms $arm"; done
  [ -z "$arms" ] && { echo "seed $seed: both arms already recorded"; continue; }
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
  kill $TABLES 2>/dev/null
  TABLES=; SEATS=
done

echo
[ -s "$RESULTS" ] && node "$ARENA/ab-table.mjs" "$RESULTS"
