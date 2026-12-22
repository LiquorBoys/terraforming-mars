'use strict';
// Lists the driver calls of a recorded run with their outputs: [{i, cmd, out}] in order.
// Usage: node transcript.js <run.jsonl> [grep-regex]   prints index, command and the first line of output.
const fs = require('fs');
function calls(file) {
  const uses = new Map(), out = [];
  let i = 0;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    const c = j.message && j.message.content;
    if (!Array.isArray(c)) continue;
    for (const b of c) {
      if (b.type === 'tool_use') uses.set(b.id, {i: i++, cmd: (b.input && (b.input.command || JSON.stringify(b.input))) || '', sub: !!j.parent_tool_use_id});
      else if (b.type === 'tool_result' && uses.has(b.tool_use_id)) {
        const u = uses.get(b.tool_use_id);
        const text = typeof b.content === 'string' ? b.content : (b.content || []).map((x) => x.text || '').join('\n');
        out.push({...u, out: text});
      }
    }
  }
  return out.sort((a, b) => a.i - b.i);
}
module.exports = {calls};
if (require.main === module) {
  const re = process.argv[3] ? new RegExp(process.argv[3]) : null;
  for (const c of calls(process.argv[2])) {
    if (re && !re.test(c.cmd) && !re.test(c.out)) continue;
    console.log(`#${c.i}${c.sub ? ' (sub)' : ''} ${c.cmd.replace(/\s+/g, ' ').slice(0, 160)}\n    -> ${c.out.split('\n')[0].slice(0, 200)}`);
  }
}
