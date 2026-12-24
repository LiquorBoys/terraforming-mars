// The simple policy with each decision handed to the skill's advice modules where one covers it:
//
//   value.js    what a card or a blue card's action is worth, the price of a point and of a TR step
//   place.js    where a tile goes
//   endgame.js  whether this is the last generation, and the plan that converts everything into points
//
// A module that is missing, fails to load, throws, or has no answer for the case at hand costs nothing: that
// one decision falls back to the simple policy and the fallback is counted in `this.counts`
// (`advised:<module>` and `fallback:<module>` per call, reasons in `this.reasons`).
//
// Weights belong to the instance. `weights` = {...simple policy weights, advised: {...}, value: {...},
// place: {...}, endgame: {...}, use: {value: false}}. place.js takes its weights per call. value.js reads a
// module-level WEIGHTS object, so an instance with `weights.value` gets a private copy of that module (loaded
// outside the require cache) and two bots with different value weights never see each other's numbers.
// `endgame` is passed to solve() as its options (rivalWeight, maxNodes, sell). `use.<module>: false` switches a
// module off for that bot, which is how to measure what each one contributes.
import {existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {SimplePolicy} from './policy-simple.mjs';
import {selectable, title, withCards, withSpace} from './protocol.mjs';

const require = createRequire(import.meta.url);
const HERE = dirname(fileURLToPath(import.meta.url));
export const SCRIPTS = process.env.TM_SKILL_SCRIPTS ?? join(HERE, '../../claude-skill/terraforming-mars/scripts');
export const MODULES = ['value', 'place', 'endgame'];

export const ADVISED_WEIGHTS = {
  // value.js nets already hold everything it knows (cost to keep, delay to the requirement), so no margin on top.
  buyMargin: 0, playMargin: 0,
  // 'either': the last generation is called when the simple policy's capacity count or endgame.js's stage (the
  // table's history) or value.js's clock says so. 'simple' and 'modules' use one side only.
  clock: 'either',
  maxNodes: 20000, // search budget handed to endgame.solve for each move of the last generation
};

const instances = new Map();
const merge = (into, from) => {
  for (const [k, v] of Object.entries(from)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && into[k] && typeof into[k] === 'object') merge(into[k], v); else into[k] = v;
  }
};
/** Loads one advice module: {mod} or {error}. With `weights`, a private instance whose WEIGHTS carry them. */
export function loadAdvisor(name, weights, dir = SCRIPTS) {
  const file = join(dir, `${name}.js`), own = weights && Object.keys(weights).length > 0;
  const key = `${file}|${own ? JSON.stringify(weights) : ''}`;
  if (instances.has(key)) return instances.get(key);
  let out;
  if (!existsSync(file)) out = {error: 'missing'};
  else {
    try {
      const id = require.resolve(file);
      if (!own) out = {mod: require(id)};
      else {
        const shared = require.cache[id];
        delete require.cache[id];
        try { out = {mod: require(id)}; } finally { if (shared) require.cache[id] = shared; else delete require.cache[id]; }
        if (!out.mod.WEIGHTS) out = {error: 'has no WEIGHTS to set'}; else merge(out.mod.WEIGHTS, weights);
      }
    } catch (e) { out = {error: `load failed: ${String(e.message).split('\n')[0]}`}; }
  }
  instances.set(key, out);
  return out;
}

export class AdvisedPolicy extends SimplePolicy {
  constructor(o = {}) {
    super({...o, name: o.name ?? 'advised'});
    const w = this.weights, dir = o.scripts ?? SCRIPTS;
    this.AW = {...ADVISED_WEIGHTS, ...(w.advised ?? {})};
    this.W.buyMargin = w.buyMargin ?? this.AW.buyMargin;
    this.W.playMargin = w.playMargin ?? this.AW.playMargin;
    this.A = {};
    for (const m of MODULES) this.A[m] = w.use?.[m] === false ? {error: 'switched off'} : loadAdvisor(m, m === 'value' ? w.value : undefined, dir);
    this.reasons = {};
    this.hint = {};
    try { this.effects = this.A.endgame.mod?.loadEffects?.(); } catch { this.effects = undefined; }
  }

  /**
   * Asks `module` through `ask(mod)`; `undefined`, a throw or an absent module means "no advice", and
   * `fallback()` decides instead. Both outcomes are counted.
   */
  advise(module, ask, fallback) {
    const a = this.A[module];
    let why = a.error;
    if (a.mod) {
      try {
        const r = ask(a.mod);
        if (r !== undefined && !(typeof r === 'number' && Number.isNaN(r))) { this.count(`advised:${module}`); return r; }
        why = 'no answer';
      } catch (e) { why = `threw: ${String(e.message).split('\n')[0].slice(0, 120)}`; }
    }
    this.count(`fallback:${module}`);
    const key = `${module}: ${why}`;
    this.reasons[key] = (this.reasons[key] ?? 0) + 1;
    return fallback();
  }

  /** The simple clock, corrected by the modules' clocks and priced with value.js's unit values. */
  sit(view) {
    if (this._advFor === view) return this._adv;
    const s = {...super.sit(view)}, W = this.W, mode = this.AW.clock;
    const stage = mode === 'simple' ? undefined : this.advise('endgame', (m) => m.stage?.(view)?.stage, () => undefined);
    const ctx = this.advise('value', (m) => m.contextFromView(view), () => undefined);
    const modulesSayLast = stage === 'last' || (stage === undefined && ctx !== undefined && ctx.gensLeft < 0.5);
    s.lastGen = mode === 'simple' ? s.lastGen : mode === 'modules' ? modulesSayLast : s.lastGen || modulesSayLast;
    if (ctx) {
      s.ctx = s.lastGen ? {...ctx, gensLeft: 0} : {...ctx, gensLeft: Math.max(ctx.gensLeft, 1)};
      const V = this.A.value.mod.unitValues(s.ctx, s.ctx.gensLeft);
      s.V = V; s.prodRuns = s.ctx.gensLeft; s.gensLeft = s.ctx.gensLeft + 1;
      // In the last generation money left over is worth nothing, so points are priced as the simple policy
      // prices them there and value.js's figures are scaled to match.
      s.scale = s.lastGen ? W.vpLast / V.vp : 1;
      s.vp = V.vp * s.scale; s.tr = V.tr * s.scale + (s.lastGen ? 2 : W.tempo);
    } else if (s.lastGen) {
      s.prodRuns = 0; s.vp = W.vpLast; s.tr = s.vp + W.tempo;
    }
    this._advFor = view; this._adv = s;
    return s;
  }

  // ------------------------------------------------------------ value.js

  cardWorth(name, view) {
    const s = this.sit(view);
    if (!s.ctx) return super.cardWorth(name, view);
    return this.advise('value', (m) => {
      const v = m.valueCard(name, s.ctx, {buy: false, ignoreRequirements: true});
      return v.note === 'unknown card' ? undefined : v.value * s.scale;
    }, () => super.cardWorth(name, view));
  }

  cardNet(name, view) {
    const s = this.sit(view);
    if (!s.ctx) return super.cardNet(name, view);
    return this.advise('value', (m) => {
      const v = m.valueCard(name, s.ctx, {buy: false});
      return v.note === 'unknown card' ? undefined : v.net * s.scale;
    }, () => super.cardNet(name, view));
  }

  standardProjectWorth(name, view) {
    const s = this.sit(view), V = s.V, W = this.W;
    if (!V || s.lastGen) return super.standardProjectWorth(name, view);
    switch (name) {
      case 'Asteroid:SP': return s.temp > 0 ? V.tr + W.tempo : -Infinity;
      case 'Aquifer': return s.oceans > 0 ? V.ocean + W.tempo : -Infinity;
      case 'Greenery': return V.greenery + (s.oxy > 0 ? W.tempo : 0);
      case 'Air Scrapping': case 'Air Scrapping (Var)': return s.venus > 0 ? V.tr : -Infinity;
      case 'City': return V.city + V.megacreditsProd;
      case 'Build Colony': return V.colony;
      case 'Power Plant:SP': return V.energyProd;
      default: return super.standardProjectWorth(name, view);
    }
  }

  moveValue(move, view) {
    const s = this.sit(view);
    if (move.kind === 'action' && s.ctx) {
      return this.advise('value', (m) => {
        const v = m.valueAction(move.name, s.ctx);
        return /unknown card|no action|not rated/.test(v.note ?? '') ? undefined : v.net * s.scale;
      }, () => super.moveValue(move, view));
    }
    return super.moveValue(move, view);
  }

  /** Corporation and preludes by value.js; the opening hand by the usual purchase rule with the chosen corporation's money. */
  chooseInitial(parts, view) {
    const out = super.chooseInitial(parts, view), s = this.sit(view);
    if (!s.ctx) return out;
    const worth = (c) => this.advise('value', (m) => { const v = m.valueCard(c.name, s.ctx, {buy: false}); return v.note === 'unknown card' ? undefined : v.value; }, () => 0);
    const best = (o, n) => [...selectable(o)].sort((a, b) => worth(b) - worth(a)).slice(0, n).map((c) => c.name);
    out.corp = best(parts.corp, 1);
    if (parts.preludes) out.preludes = best(parts.preludes, parts.preludes.min);
    const def = this.db.get(out.corp[0]), cardCost = def?.cardCost ?? 3, money = def?.startingMegaCredits ?? 40;
    const afford = Math.max(0, Math.floor((money - this.W.openingKeep) / Math.max(1, cardCost)));
    out.projects = selectable(parts.projects).map((c) => ({name: c.name, net: this.cardNet(c.name, view) - cardCost}))
      .filter((c) => c.net >= this.W.buyMargin).sort((a, b) => b.net - a.net).slice(0, Math.min(afford, parts.projects.max)).map((c) => c.name);
    return out;
  }

  // ------------------------------------------------------------ place.js

  tileKind(wf) {
    if (wf.kind) return wf.kind;
    return this.advise('place', (m) => m.kindFromTitle?.(title(wf)), () => super.tileKind(wf));
  }

  spaceScores(wf, view, kind) {
    return this.advise('place', (m) => {
      const ranked = m.scoreSpaces(view, wf.spaces, kind, {weights: this.weights.place, gensLeft: this.sit(view).gensLeft});
      if (!Array.isArray(ranked) || ranked.length !== wf.spaces.length) return undefined;
      return new Map(ranked.map((r) => [r.id, r.score]));
    }, () => super.spaceScores(wf, view, kind));
  }

  chooseSpace(wf, view) {
    const want = this.hint.space;
    if (want !== undefined) { this.hint.space = undefined; if (wf.spaces.includes(want)) return want; }
    return super.chooseSpace(wf, view);
  }

  chooseColony(wf, view) {
    const want = this.hint.colony;
    if (want !== undefined) { this.hint.colony = undefined; if (wf.coloniesModel.some((c) => c.name === want)) return want; }
    return super.chooseColony(wf, view);
  }

  chooseOption(wf, view) {
    const want = this.hint.branch;
    if (want !== undefined) {
      this.hint.branch = undefined;
      const i = wf.options.findIndex((o) => title(o).toLowerCase().includes(want.toLowerCase()));
      if (i >= 0) return i;
    }
    return super.chooseOption(wf, view);
  }

  // ------------------------------------------------------------ endgame.js

  chooseMove(moves, view) {
    this.hint = {};
    const s = this.sit(view);
    if (s.lastGen) {
      const move = this.advise('endgame', (m) => {
        const r = m.solve(view, this.db, this.effects, {maxNodes: this.AW.maxNodes, ...(this.weights.endgame ?? {})});
        const steps = (r.plan ?? []).filter((x) => !String(x.id).startsWith('final'));
        // An empty plan is an answer too: nothing left converts into points. What remains (free actions, selling
        // the hand, passing) is the simple policy's business.
        return steps.length ? this.moveFromPlan(steps, moves, view) : null;
      }, () => undefined);
      if (move) return move;
      if (move === null) this.count('endgame: nothing left to convert');
    }
    return super.chooseMove(moves, view);
  }

  /** The menu move that carries out the first step of an endgame.js plan, or undefined when no step maps to one. */
  moveFromPlan(plan, moves, view) {
    const find = (kind, name) => moves.find((m) => m.kind === kind && m.name === name);
    for (const step of plan) {
      const at = String(step.id).indexOf(':');
      const prefix = at < 0 ? step.id : step.id.slice(0, at), rest = at < 0 ? '' : step.id.slice(at + 1);
      const name = rest.replace(/#\d+$/, '');
      const where = (re) => (step.notes ?? []).map((n) => re.exec(n)?.[1]).find(Boolean);
      const branch = /#\d+$/.test(rest) ? /^(?:action|play) .*?(?:: | \()(.+?)\)?$/.exec(step.what ?? '')?.[1] : undefined;
      let move;
      switch (prefix) {
        case 'ms': move = find('milestone', name); break;
        case 'aw': move = find('award', name); break;
        case 'conv':
          if (name === 'heat') move = find('heat', 'Convert heat');
          else {
            move = find('greenery', 'Convert plants');
            if (move) {
              const id = where(/greenery at (\d+)/);
              move = withSpace(move, id && move.spaces.includes(id) ? id : this.chooseSpace({spaces: move.spaces, kind: 'greenery', title: 'greenery'}, view));
            }
          }
          break;
        case 'act': move = find('action', name); if (move) this.hint.branch = branch; break;
        case 'card': move = find('play', name); if (move) this.hint.branch = branch; break;
        case 'sp': {
          const card = {asteroid: 'Asteroid:SP', aquifer: 'Aquifer', greenery: 'Greenery', city: 'City', venus: 'Air Scrapping', 'air scrapping': 'Air Scrapping'}[name.toLowerCase()] ?? name;
          move = moves.find((m) => m.kind === 'standardProject' && (m.name === card || m.name.toLowerCase().startsWith(name.toLowerCase())));
          if (move) this.hint.space = where(/(?:greenery|city|ocean) at (\d+)/);
          break;
        }
        case 'colony': move = find('buildColony', 'Build Colony'); if (move) this.hint.colony = name; break;
        case 'trade': {
          const cut = name.lastIndexOf(':'), colony = name.slice(0, cut), res = name.slice(cut + 1);
          const fee = res === 'megacredits' ? /M€/ : new RegExp(res, 'i');
          move = moves.find((m) => m.kind === 'trade' && m.name === colony && fee.test(m.fee));
          break;
        }
        case 'sell': {
          const sell = moves.find((m) => m.kind === 'sell');
          const cards = (step.cards ?? []).filter((c) => sell?.cards.includes(c));
          if (sell && cards.length) move = withCards(sell, cards);
          break;
        }
        default: break; // 'final' (greeneries after the last production) is not a move
      }
      if (move) return move;
      if (prefix !== 'final') this.count('endgame step not on the menu');
    }
    return undefined;
  }
}
