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
    const steps = plan.plays.map((p) => ({id: p.id, what: p.what, notes: [p.what]}));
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

  /** True when value.js has a rating for the card's action, so turn.js has already decided about it. */
  ratedAction(name, s) {
    try { return !/unknown card|no action|not rated/.test(this.A.value.mod.valueAction(name, s.ctx).note ?? ''); } catch { return false; }
  }
}
