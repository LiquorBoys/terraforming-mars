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

// ---------- Follow-up prompts: which command answers which prompt ----------

const ACTION_MENU = /Take your (first|next) action/;
/** The prompt type each follow-up command answers (the `type` of the InputResponse it sends). */
const FOLLOW_UP = {space: 'space', pick: 'card', amount: 'amount', player: 'player', resource: 'resource', colony: 'colony',
  party: 'party', delegate: 'delegate', pay: 'payment', or: 'or', option: 'option'};
const titleText = (t) => (t == null ? '' : typeof t === 'string' ? t : String(t.message || '').replace(/\$\{(\d+)\}/g, (_, i) => (t.data && t.data[i] && t.data[i].value) || ''));
const isActionMenu = (wf) => Boolean(wf && wf.type === 'or' && ACTION_MENU.test(titleText(wf.title)));

/** The command that answers one prompt (not an or), as the seat would type it; undefined when there is none. */
function commandFor(wf) {
  const one = (xs) => (xs && xs.length ? xs.slice(0, 6).join(', ') + (xs.length > 6 ? ', ...' : '') : '');
  switch (wf.type) {
  case 'space': return `space <id> (${one(wf.spaces)})`;
  case 'card': return wf.selectBlueCardAction ? 'action "<card>"' : `pick "<card>"${wf.max > 1 ? ' ...' : ''} (${wf.min}-${wf.max})`;
  case 'projectCard': return /standard project/i.test(titleText(wf.title)) ? 'sp "<project>"' : 'play "<card>" [payjson]';
  case 'player': return `player <color> (${one(wf.players)})`;
  case 'resource': return `resource <name> (${one(wf.include)})`;
  case 'amount': return `amount <n> (${wf.min}-${wf.max})`;
  case 'colony': return `colony "<name>"${wf.coloniesModel ? ` (${one(wf.coloniesModel.map((c) => c.name))})` : ''}`;
  case 'payment': return 'pay <mc|json>';
  case 'party': return `party "<name>" (${one(wf.parties)})`;
  case 'delegate': return `delegate <color|NEUTRAL> (${one(wf.players)})`;
  case 'option': return 'option';
  case 'initialCards': return 'initial \'{"corp":...}\'';
  default: return undefined;
  }
}

/**
 * How to answer a prompt, one alternative per option: `space <id> (...) | or 1 ("Don't place a greenery")`.
 *
 * An or that is not the action menu is answered by the follow-up command of an option whose type no other option
 * shares (the driver wraps it), and by `or <i>` otherwise. The final-greenery prompt is such an or, and `space 24`
 * was sent to it bare in the 2026-12-27 game ("Not a valid OrOptionsResponse").
 */
function answerHint(wf) {
  if (!wf) return undefined;
  if (wf.type !== 'or') return commandFor(wf) || `send '{"type":"${wf.type}",...}'`;
  if (isActionMenu(wf)) return 'a menu command: play, sp, action, trade, claim, fund, greenery, heat, sell, pass, endturn, menu';
  return wf.options.map((o, i) => {
    const unique = wf.options.filter((x) => x.type === o.type).length === 1;
    const name = titleText(o.title);
    if (o.type === 'option') return `or ${i} ("${name}")`;
    const c = commandFor(o);
    return unique && c && Object.values(FOLLOW_UP).includes(o.type) ? `${c} (takes [${i}] "${name}")` : `or ${i} '<${o.type} response json>'`;
  }).join(' | ');
}

/**
 * Where a follow-up command's answer goes: `{}` to the open prompt itself, `{index: i}` into option i of an or that
 * is not the action menu (the only option of that type), or `{error, answer}` when it answers neither (`answer`
 * names what does answer the open prompt).
 *
 * `or` and `option` are never wrapped: they would pick an option the seat did not name.
 */
function route(cmd, wf) {
  const want = FOLLOW_UP[cmd];
  if (!want) return {};
  if (!wf) return {error: `${cmd} answers a <${want}> prompt and no prompt is open`};
  if (wf.type === want) return {};
  if (wf.type === 'or' && !isActionMenu(wf) && cmd !== 'or' && cmd !== 'option') {
    const at = wf.options.map((o, i) => (o.type === want ? i : -1)).filter((i) => i >= 0);
    if (at.length === 1) return {index: at[0]};
  }
  return {error: `${cmd} answers a <${want}> prompt; the open prompt is <${wf.type}> "${titleText(wf.title)}"`, answer: answerHint(wf)};
}

/**
 * What a batch does with a follow-up step that does not answer the open prompt. `steps` are the batch's remaining
 * steps after this one, `sent` whether an earlier step of the batch submitted something. Returns one of
 * `{run: true}` (it answers the prompt), `{first: k}` (step k of `steps` answers the open prompt: run it first, then
 * this one), `{skip: text}` or `{stop: text}`.
 *
 * Which prompt a card asks first can depend on what the player holds: St. Joseph of Cupertino Mission's action asks
 * for the payment and then the city, but the server asks for the payment only when steel could pay. A tree written
 * `["action",...],["pay",...],["space",...]` used to skip the pay step and leave the city prompt to wake the seat;
 * written either way round, the steps now find their prompts. A follow-up step that finds the action menu open after
 * an earlier step was sent is a step whose prompt never came: it is not sent to the menu (`["or","0"]` meant for
 * Titan Shuttles' choice once reached the menu, where option 0 is the card-action list). `pay` there is skipped
 * as before; any other step stops the batch.
 */
function batchStep(cmd, wf, steps, sent) {
  if (!FOLLOW_UP[cmd]) return {run: true};
  const fits = (c) => (c === 'pay' ? Boolean(wf && wf.type === 'payment') || route('pay', wf).index !== undefined : !route(c, wf).error);
  if (fits(cmd) && !(sent && isActionMenu(wf))) return {run: true};
  if (wf && !isActionMenu(wf)) {
    const k = steps.findIndex((s) => Array.isArray(s) && FOLLOW_UP[s[0]] && fits(s[0]));
    if (k >= 0) return {first: k};
  }
  const open = wf ? `the open prompt is <${wf.type}> "${titleText(wf.title)}"` : 'no prompt is open';
  if (cmd === 'pay' && (!wf || isActionMenu(wf))) return {skip: notPayable(wf, titleText(wf && wf.title), true)};
  if (sent && (!wf || isActionMenu(wf))) {
    return {stop: `ERROR: ${cmd} answers a <${FOLLOW_UP[cmd]}> prompt and ${open}: the prompt this step was written for did not come (the step before it resolved without asking). Nothing was sent`};
  }
  return {stop: `ERROR: ${cmd} answers a <${FOLLOW_UP[cmd]}> prompt; ${open}, and no later step of this batch answers it. Nothing was sent. Answer it with: ${answerHint(wf)}`};
}

/**
 * The cards a discard prompt (the Pluto colony bonus: draw one, then discard one) should take, from the tree's
 * `discard` list (most willing first); undefined when the prompt is not a discard or the list does not cover it.
 */
function discardPick(wf, list) {
  if (!wf || wf.type !== 'card' || !/discard/i.test(titleText(wf.title))) return undefined;
  const offered = new Set(wf.cards.filter((c) => !c.isDisabled).map((c) => c.name));
  const pick = (list || []).filter((n) => offered.has(n)).slice(0, wf.max);
  return pick.length >= Math.max(1, wf.min) ? pick : undefined;
}

module.exports = {layout, REFUSAL, recordPurchase, draftTotals, draftLine, notPayable, stopDue,
  FOLLOW_UP, isActionMenu, commandFor, answerHint, route, batchStep, discardPick};
