'use strict';
// Pure pieces of the driver's own output. tm.js is the command line itself and cannot be loaded by a test, so
// what it prints around a command's result is worked out here: functions of plain data that return text or rows.

// A line the seat must end on: the server's rejection, a guard's refusal, a batch that stopped on either.
const REFUSAL = /^(ERROR|NOT PASSED|NOT FUNDED|NOT SOLD|GUARD FAILED)/;

/**
 * A command's whole output: the notices, then the result, with one pointer line naming the notices.
 *
 * The seat reads most output through `tail`, and in twelve recorded games the lean seat never saw the
 * generation-start notice, which is printed above the result so that a refusal stays the last line. The notices
 * stay where they are; the pointer is the last line, or, when the result is a refusal or an error, the line
 * before the refusal. `notices` are the lines of the block, `pointers` one short phrase per notice.
 */
function layout(notices, pointers, result) {
  const block = notices.length ? notices.join('\n') + '\n\n' : '';
  if (!pointers.length) return block + result;
  const pointer = `[notice above: ${pointers.join('; ')}]`;
  const lines = String(result).split('\n');
  const at = lines.findIndex((l) => REFUSAL.test(l));
  if (at < 0) return `${block}${result}\n${pointer}`;
  return block + [...lines.slice(0, at), pointer, ...lines.slice(at)].join('\n');
}

module.exports = {layout, REFUSAL};
