// The advised policy with the choice of what to play each generation handed to the skill's turn.js.
//
// The advised bot takes, move by move, whatever nets most at value.js's prices and passes when nothing nets more
// than zero. This one asks turn.js for the generation's plan (the set and order of plays worth most now plus what
// the cards kept back are worth next generation, within this generation's and the next one's cash) and makes the
// first play of that plan that is on the menu. The last generation is still endgame.js's, as in the parent.
//
// What turn.js does not price (a card action value.js has no rating for, a menu option nobody knows) is left to
// the parent's own valuation, and only once the plan has nothing more to play. Counted in `this.counts`:
// `turn: play`, `turn: plan empty`, `turn: step not on the menu`, `turn: fallback` (turn.js threw or is missing).
//
// `weights.turn` are overrides of turn.js's WEIGHTS. `tempo` defaults to the bot's own tempo bonus, so that both
// sides of a comparison want the game to end equally fast; `weights.turn.tempo = 0` gives the model's bare prices.
// `weights.turn.awardsByParent: true` leaves awards to the parent's rule (fund on any lead in the last three
// generations), which separates what the plan adds from what turn.js's stricter award verdicts cost against bots.
import {appendFileSync} from 'node:fs';
import {AdvisedPolicy, SCRIPTS, loadAdvisor} from './policy-advised.mjs';

export class TurnPolicy extends AdvisedPolicy {
  constructor(o = {}) {
    super({...o, name: o.name ?? 'turn'});
    this.T = this.weights.use?.turn === false ? {error: 'switched off'} : loadAdvisor('turn', undefined, o.scripts ?? SCRIPTS);
    this.turnWeights = {tempo: this.W.tempo, ...(this.weights.turn ?? {})};
    this.ms = 0; this.calls = 0;
  }

  chooseMove(moves, view) {
    const s = this.sit(view);
    if (s.lastGen || !this.T.mod) return super.chooseMove(moves, view);
    this.hint = {};
    let plan;
    const t0 = performance.now();
    try { plan = this.T.mod.turn(view, this.db, this.effects, {weights: this.turnWeights, last: false, ctx: s.ctx}); } catch (e) {
      this.count('turn: fallback');
      const key = `turn: threw: ${String(e.message).split('\n')[0].slice(0, 120)}`;
      this.reasons[key] = (this.reasons[key] ?? 0) + 1;
      return super.chooseMove(moves, view);
    }
    this.ms += performance.now() - t0; this.calls++;
    this.counts['turn: ms'] = Math.round(this.ms); this.counts['turn: calls'] = this.calls;
    // What the search adds over highest-net-first by the model's own prices, counted once a generation (at its first menu).
    if (this.gainGen !== view.game.generation) {
      this.gainGen = view.game.generation;
      this.gain = (this.gain ?? 0) + (plan.gain ?? 0); this.gens = (this.gens ?? 0) + 1;
      this.counts['turn: gain x10'] = Math.round(this.gain * 10); this.counts['turn: generations'] = this.gens;
      if (plan.cut) this.count('turn: search cut');
      // How the plan differs from highest-net-first at the start of the generation, and why it keeps back what
      // that would have played.
      const mine = new Set(plan.plays.map((p) => p.id)), theirs = new Set(plan.greedy?.ids ?? []);
      const kept = [...theirs].filter((id) => !mine.has(id)), extra = plan.plays.filter((p) => theirs.size && !theirs.has(p.id) && !/^(conv|act|trade):/.test(p.id) && p.pay.megacredits > 0);
      this.count(kept.length || extra.length ? 'turn: generation differs from greedy' : 'turn: generation same as greedy');
      for (const id of kept) {
        const why = plan.held.find((h) => h.id === id)?.why ?? '';
        this.count(`turn: kept back, ${/worth more next/.test(why) ? 'worth more next generation' : /do more next/.test(why) ? 'its cash does more next generation' : /no cash left/.test(why) ? 'cash went to other plays' : 'other'}`);
      }
      if (extra.length) this.count('turn: played instead', extra.length);
    }
    if (this.turnWeights.awardsByParent) {
      const award = moves.filter((m) => m.kind === 'award').map((m) => ({m, v: this.moveValue(m, view)})).sort((a, b) => b.v - a.v)[0];
      if (award && award.v > 0) { this.count('turn: award by the parent rule'); return award.m; }
      plan.plays = plan.plays.filter((p) => p.kind !== 'award');
    }
    const steps = plan.plays.map((p) => ({id: p.id, what: p.what, notes: [p.what]}));
    if (this.weights.turn?.diffLog) this.logDifference(plan, moves, view, s);
    if (steps.length) {
      const move = this.moveFromPlan(steps, moves, view);
      if (move) { this.count('turn: play'); return move; }
      this.count('turn: step not on the menu');
    } else this.count('turn: plan empty');
    // Nothing (more) in the plan: only what turn.js has no price for is left to the parent's judgement.
    const priced = new Set(['play', 'standardProject', 'buildColony', 'milestone', 'award', 'greenery', 'heat', 'trade', 'sell']);
    const rest = moves.filter((m) => !priced.has(m.kind) && !(m.kind === 'action' && this.ratedAction(m.name, s)));
    let best, bestValue = 0;
    for (const m of rest) { const v = this.moveValue(m, view); if (v > bestValue) { best = m; bestValue = v; } }
    return best ?? moves.find((m) => m.kind === 'pass') ?? moves[0];
  }

  /**
   * Appends one row to `weights.turn.diffLog` when the parent policy would have moved differently: what each
   * side does first, the plan, what it holds, and the parent's own value for its move. For finding out which
   * decisions differ; costs a second valuation of the menu, so it is off unless the file is named.
   */
  logDifference(plan, moves, view, s) {
    let greedy;
    try { const counts = {...this.counts}; greedy = super.chooseMove(moves, view); this.counts = counts; this.hint = {}; } catch { return; }
    const mine = plan.plays[0]?.id ?? 'pass';
    const key = (m) => (m.kind === 'play' ? `card:${m.name}` : m.kind === 'action' ? `act:${m.name}` : m.kind === 'milestone' ? `ms:${m.name}` : m.kind === 'award' ? `aw:${m.name}` :
      m.kind === 'greenery' ? 'conv:plants' : m.kind === 'heat' ? 'conv:heat' : m.kind === 'standardProject' ? `sp:${m.name}` : m.kind === 'trade' ? `trade:${m.name}` : m.kind);
    const theirs = key(greedy);
    const inPlan = plan.plays.some((p) => p.id === theirs || (theirs.startsWith('sp:') && p.id.startsWith('sp:')) || (theirs.startsWith('trade:') && p.id.startsWith('trade:')));
    if (mine === theirs) return;
    appendFileSync(this.weights.turn.diffLog, JSON.stringify({gen: view.game.generation, g: Math.round(s.ctx.gensLeft * 10) / 10, mc: view.thisPlayer.megacredits, mine, theirs,
      sameSet: inPlan, theirValue: Math.round(this.moveValue(greedy, view) * 10) / 10, plays: plan.plays.map((p) => [p.id, p.net]), later: plan.later,
      held: plan.held.map((h) => [h.id, h.netNow, h.netLater, h.why])}) + '\n');
  }

  /** True when value.js has a rating for the card's action, so turn.js has already decided about it. */
  ratedAction(name, s) {
    try { return !/unknown card|no action|not rated/.test(this.A.value.mod.valueAction(name, s.ctx).note ?? ''); } catch { return false; }
  }
}
