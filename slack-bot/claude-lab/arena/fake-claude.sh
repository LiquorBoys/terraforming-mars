#!/bin/bash
# Stand-in for the claude executable, for testing the arena's plumbing without spending any usage:
#   CLAUDE_BIN=$PWD/fake-claude.sh ./ab.sh test-name <skill> <skill> 1 2
# The supervisor starts it exactly as it starts claude (in the game directory, output to the run
# log). It ignores every argument, plays the seat in job.json like dummy.mjs (first legal choice,
# passes when it may) until the game ends or it is killed, and writes result events with a made-up
# cost so the cost columns have something to read. It measures nothing about a skill.
URL=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("job.json", "utf8")).playerUrl)') || exit 1
echo '{"type":"system","subtype":"init","model":"fake-claude"}'
echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.01,"duration_ms":1000}'
node "$(dirname "$0")/dummy.mjs" "${URL%%/player*}" "${URL##*id=}" > /dev/null 2>&1 &
CHILD=$!
trap 'kill $CHILD 2>/dev/null; exit 143' TERM INT
wait $CHILD
sleep "${FAKE_LINGER:-0}"   # stands for the end-of-game turn (postmortem) of a real seat
echo '{"type":"result","subtype":"success","is_error":false,"total_cost_usd":0.02,"duration_ms":2000}'
