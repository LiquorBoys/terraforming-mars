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

const signed = (n) => `${n >= 0 ? '+' : ''}${Math.round(n)}`;

/** Picks made and picks never bought, over the game: `{picks, unbought}` from the record `recordPurchase` keeps. */
function draftTotals(rec) {
  const gens = Object.values((rec && rec.gens) || {});
  return {picks: gens.reduce((s, g) => s + g.picks, 0), unbought: gens.reduce((s, g) => s + g.unbought.length, 0)};
}

/**
 * The research purchase against what was drafted for it: the picks that were not bought.
 *
 * `rec` is this game's record so far (`{gens: {<generation>: {picks, unbought: [names]}}}`, or undefined),
 * `offered` the cards the purchase prompt listed, `bought` the ones kept, `netOf(name)` the model's net for a
 * card (may return undefined), `word` how the cards arrived ("drafted", or "dealt" in a game without a draft).
 * Returns `{rec, unbought, line}`: the record with this generation written (a generation counts once, however
 * often it is submitted), and the line to print, undefined when every pick was bought.
 *
 * Picks that are never bought used to vanish without a word; in one audited game they were 11 of 24.
 */
function recordPurchase(rec, generation, offered, bought, netOf = () => undefined, word = 'drafted') {
  const kept = new Set(bought.map((n) => n.toLowerCase()));
  const unbought = offered.filter((n) => !kept.has(n.toLowerCase()));
  const next = {gens: {...((rec && rec.gens) || {}), [generation]: {picks: offered.length, unbought}}};
  const t = draftTotals(next);
  const named = unbought.map((n, i) => { const net = netOf(n); return net === undefined ? n : `${n} (${i === 0 ? 'model net ' : ''}${signed(net)})`; });
  const line = unbought.length ?
    `${word.toUpperCase()} AND NOT BOUGHT this generation: ${named.join(', ')} | so far ${t.unbought} of ${t.picks} picks` : undefined;
  return {rec: next, unbought, line};
}

/** The line `brief` shows, or undefined before the first purchase: `drafted and not bought so far: 7 of 16 picks`. */
function draftLine(rec, word = 'drafted') {
  const t = draftTotals(rec);
  return t.picks ? `${word} and not bought so far: ${t.unbought} of ${t.picks} picks` : undefined;
}

/**
 * What `pay` says instead of sending a payment when the open prompt is not a payment prompt; undefined when it is.
 *
 * `play`, `sp` and `action` pay by themselves, so a `pay` step written after one of them in a batch usually has
 * nothing to answer. In the 2026-12-06 game such a step (`["if-pending","Pay|steel","pay",...]`, whose pattern
 * matched card text in the action menu) sent a payment to the menu: "Not a valid OrOptionsResponse", the batch
 * stopped and the autopilot woke the seat, with the card already played and paid for. In a batch the step is now
 * skipped and the batch goes on; as a command of its own it is an error that sends nothing.
 * `wf` is the pending input (or undefined), `title` its title as text.
 */
function notPayable(wf, title, inBatch) {
  if (wf && wf.type === 'payment') return undefined;
  const open = wf ? `the open prompt is <${wf.type}> "${title}"` : 'no prompt is open';
  return inBatch ? `skipped, nothing to pay: ${open} (play, sp and action pay by themselves)` :
    `ERROR: no payment prompt to answer: ${open}. Nothing was sent. play, sp and action take the payment as their last argument`;
}

/**
 * True when a stop request applies to an autopilot that started at `startedAt` (both in ms since the epoch).
 *
 * `autopilot-stop` writes the time of the request; a loop stops for a request made after it started, so a tree
 * launched after the request is not stopped by it and the file never has to be removed.
 */
function stopDue(request, startedAt) {
  return Boolean(request) && typeof request.at === 'number' && request.at >= startedAt;
}

module.exports = {layout, REFUSAL, recordPurchase, draftTotals, draftLine, notPayable, stopDue};
