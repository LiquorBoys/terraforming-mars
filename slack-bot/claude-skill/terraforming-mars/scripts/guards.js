'use strict';
// Guards and figures the driver adds around a command, from the audits of 2026-12-27 (Residual Optics Current,
// Erratic Fusion Link). Pure functions of the view and plain data, so a test can call them; tm.js does the reading
// and writing of files. A module of its own so that it merges cleanly with the other modules' changes that night.
//
//   fundUndone(view, verdicts, rec)    the pass guard's award line: FUND printed and the fee in hand
//   fundRecord(rec, generation, verdicts)  which awards were FUND this generation (tm.js keeps it per seat)

const {menu} = require('./endgame.js');

// ---------- the pass guard: an award the driver says to fund ----------

/**
 * What a pass would leave undone among the awards, as lines for NOT PASSED; empty when nothing.
 *
 * `verdicts` are `endgame.js` `awardVp(view)` (the list the `awards` command prints, so the guard and the advice can
 * never disagree), `rec` what `fundRecord` kept this game. An award is named when the action menu offers to fund
 * it, the fee is covered by the M€ in hand, and either the verdict is FUND now, or it was FUND earlier this
 * generation and we still lead it alone (WAIT). The second case is the recorded one: in Residual Optics Current,
 * generation 4, `awards` printed "FUND Miner: lead of 8 over black holds" and TURNPLAN listed it twice; the seat then
 * paid a trade fee and a card with 4 of the titanium Miner counts, the lead fell to 2 (WAIT), and it passed with
 * exactly the 8 M€. Blue led Miner two generations later. A lead lost to a rival's play is the same line: the
 * advice changed under the seat during its own generation, and the refusal says so with both readings.
 */
function fundUndone(view, verdicts, rec) {
  const m = menu(view), mc = (view.thisPlayer && view.thisPlayer.megacredits) || 0;
  if (!m.has || !m.awards) return [];
  const gen = view.game && view.game.generation, earlier = (rec && rec.gen === gen && rec.fund) || {};
  const out = [];
  for (const a of verdicts || []) {
    if (!m.awards.has(a.name) || a.price > mc) continue;
    if (a.verdict === 'fund') out.push(`an award the driver says to fund: ${a.name} (FUND: ${a.why}; ${a.price} M€, you hold ${mc}; run awards)`);
    else if (a.verdict === 'wait' && earlier[a.name]) {
      out.push(`an award the driver said to fund earlier this generation: ${a.name} (then FUND: ${earlier[a.name]}; now WAIT: ${a.why}; ${a.price} M€, you hold ${mc}; you still lead it)`);
    }
  }
  return out;
}

/** The record `fundUndone` reads: `{gen, fund: {award: why}}`, this generation's FUND verdicts added to what was kept. */
function fundRecord(rec, generation, verdicts) {
  const fund = rec && rec.gen === generation ? {...rec.fund} : {};
  for (const a of verdicts || []) if (a.verdict === 'fund' && fund[a.name] === undefined) fund[a.name] = a.why;
  return {gen: generation, fund};
}

module.exports = {fundUndone, fundRecord};
