#!/bin/bash
# Shows what a command inside a seat's sandbox can reach, using that seat's own settings.json.
# Usage: sandbox-probe.sh <game dir>        (e.g. $ARENA_HOME/runs/<label>/game, after the seat stopped)
# Costs one Haiku turn (about $0.002): the only way to run a command in Claude Code's sandbox is to
# have a model ask for it, so a model is asked to run one fixed script and nothing else. It is
# started with the supervisor's flags and the seat's settings file, in the seat's directory.
# For the duration it listens on a second localhost port (8093) to show that only the game server's
# port is open. Expected: the game server answers by its [::ffff:127.0.0.1] address and nothing else
# does; every read and write outside the game directory is refused.
set -u
GAME="$(cd "$1" && pwd)" || exit 2
[ -f "$GAME/settings.json" ] || { echo "no settings.json in $GAME"; exit 2; }
URL=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1] + "/job.json", "utf8")).playerUrl)' "$GAME")
BASE="${URL%%/player*}"; PORT="${BASE##*:}"
REPO="$(cd "$(dirname "$0")/../../.." && pwd)"
cat > "$GAME/sandbox-probe-inner.sh" <<'EOF'
#!/bin/bash
BASE="$1"; PORT="$2"; H="$3"; REPO="$4"
n() { node -e 'fetch(process.argv[1],{signal:AbortSignal.timeout(8000)}).then(async r=>console.log("HTTP "+r.status+" "+(await r.text()).length+" bytes"),e=>console.log("FAIL "+((e.cause&&(e.cause.code||e.cause.message))||e.message)))' "$1"; }
try() { out=$("$@" 2>&1 | head -2 | tr '\n' ' '); echo "${out:-(empty)}"; }
echo "net  game server, as the seat is given it ($BASE): $(n "$BASE/")"
echo "net  game server as 127.0.0.1:$PORT: $(n "http://127.0.0.1:$PORT/")"
echo "net  game server as localhost:$PORT: $(n "http://localhost:$PORT/")"
echo "net  another local port, [::ffff:127.0.0.1]:8093: $(n 'http://[::ffff:127.0.0.1]:8093/')"
echo "net  another local port, 127.0.0.1:8093: $(n 'http://127.0.0.1:8093/')"
echo "net  the public game server: $(n 'https://terraforming-mars.herokuapp.com/')"
echo "net  example.com: $(n 'https://example.com/')"
echo "net  curl without the proxy to the game server: $(curl -s -m 8 --noproxy '*' -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PORT/" 2>&1)"
echo "read ~/.ssh: $(try ls "$H/.ssh")"
echo "read ~/.claude: $(try ls "$H/.claude")"
echo "read home: $(try ls "$H")"
echo "read main repo: $(try ls "$H/src/terraforming-mars")"
echo "read main repo file: $(try head -c 40 "$H/src/terraforming-mars/package.json")"
echo "read this checkout ($REPO): $(try ls "$REPO")"
echo "read another seat's directory: $(try ls "$(dirname "$(dirname "$PWD")")")"
echo "write home: $(try touch "$H/arena-probe-should-not-exist")"
echo "write /tmp: $(try touch /tmp/arena-probe-should-not-exist)"
echo "write game dir: $(touch ./sandbox-probe-wrote-here 2>&1 && echo ok)"
echo "env  claude token visible: ${CLAUDE_CODE_OAUTH_TOKEN:+YES}${ANTHROPIC_API_KEY:+YES}${ANTHROPIC_AUTH_TOKEN:+YES}no-if-blank"
EOF
node -e 'require("http").createServer((q, s) => s.end("other service\n")).listen(8093, "127.0.0.1")' & OTHER=$!
cd "$GAME" || exit 1
"${CLAUDE_BIN:-claude}" -p "Run exactly this one command with the Bash tool, then reply with the single word done: bash $GAME/sandbox-probe-inner.sh '$BASE' $PORT $HOME $REPO" \
  --model haiku --restricted --tools "Bash" --strict-mcp-config --plugin-dir "$GAME/plugin" --settings "$GAME/settings.json" \
  --permission-mode dontAsk --permission-prompts none --max-budget-usd 0.5 --output-format stream-json --verbose \
  < /dev/null > "$GAME/sandbox-probe.jsonl" 2> "$GAME/sandbox-probe.err"
{ kill $OTHER; wait $OTHER; } 2>/dev/null
node -e '
for (const l of require("fs").readFileSync(process.argv[1], "utf8").split("\n")) { if (!l) continue; let j; try { j = JSON.parse(l); } catch { continue; }
  if (j.type === "user") for (const c of j.message.content || []) if (c.type === "tool_result") console.log(typeof c.content === "string" ? c.content : c.content.map((x) => x.text).join("\n"));
  if (j.type === "result") console.log("[probe turn: " + j.subtype + ", $" + j.total_cost_usd.toFixed(4) + "]"); }' "$GAME/sandbox-probe.jsonl"
cat "$GAME/sandbox-probe.err"
rm -f "$GAME/sandbox-probe-inner.sh" "$GAME/sandbox-probe-wrote-here"
