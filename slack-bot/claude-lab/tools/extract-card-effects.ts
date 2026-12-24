// Extracts machine-readable card effects from the game engine.
//
// Run from a built engine checkout (one with node_modules; its tsconfig supplies the `@/` alias, and the engine
// found there is the one read, so the data matches that checkout's commit):
//   cd ~/tm-claude-spike/lab/server && npx tsx ../branch/slack-bot/claude-lab/tools/extract-card-effects.ts [out.json]
//
// Walks every card every module manifest registers (project cards, preludes, corporations) and writes one
// record per card name to the skill's references/card-effects.json. Shape: ../VALUE.md and card-effects.SCHEMA.md.
import '@/server/init';
import fs from 'fs';
import path from 'path';

import {ALL_MODULE_MANIFESTS} from '@/server/cards/AllManifests';
import {CardManifest} from '@/server/cards/ModuleManifest';
import {ICard} from '@/server/cards/ICard';
import {Card} from '@/server/cards/Card';
import {ActionCard} from '@/server/cards/ActionCard';
import {PreludeCard} from '@/server/cards/prelude/PreludeCard';
import {CorporationCard, ActiveCorporationCard} from '@/server/cards/corporation/CorporationCard';
import {Behavior} from '@/server/behavior/Behavior';
import {TileType} from '@/common/TileType';
import {CardName} from '@/common/cards/CardName';
import {CardRequirementDescriptor} from '@/common/cards/CardRequirementDescriptor';
import {asArray} from '@/common/utils/utils';
import {globalInitialize} from '@/server/globalInitialize';
import {milestoneManifest} from '@/server/milestones/Milestones';
import {awardManifest} from '@/server/awards/Awards';
import {milestoneNames} from '@/common/ma/MilestoneName';
import {awardNames} from '@/common/ma/AwardName';
import {Tag} from '@/common/cards/Tag';

// Relative to this script, however the module system loaded it.
const DEFAULT_OUT = path.resolve(path.dirname(process.argv[1]), '../../claude-skill/terraforming-mars/references/card-effects.json');
const ENGINE_CARDS = path.resolve(process.cwd(), 'src/server/cards');

// Prototypes that hold only the generic, data-driven implementation. Anything a card class (or an intermediate
// base class below these) defines on top is hand-written logic.
const GENERIC_PROTOTYPES: ReadonlyArray<object> = [
  Card.prototype, ActionCard.prototype, PreludeCard.prototype, CorporationCard.prototype,
  ActiveCorporationCard.prototype, Object.prototype,
];
// Instance fields every Card has.
const GENERIC_FIELDS = new Set(['properties', 'resourceCount', 'warnings', 'additionalProjectCosts']);
// Overrides that only restrict when the card can be played or its action used. The declarative effects are
// still complete; only the legality check is hand-written.
const CONSTRAINT_HOOKS = new Set(['bespokeCanPlay', 'canPlay', 'bespokeCanAct', 'canAct', 'canPlayPostRequirements']);
// Overrides that change nothing a valuation cares about (Reds tax prediction, loop guards, type getters).
const NEUTRAL_HOOKS = new Set(['computeTr', 'getCheckLoops', 'type', 'isDisabled', 'data', 'bonusResource',
  'serialize', 'deserialize']);

type Json = null | boolean | number | string | Array<Json> | {[k: string]: Json};

/** A plain-JSON copy: undefined and functions dropped. */
function plain(x: unknown): Json {
  if (x === undefined || x === null) return null;
  if (typeof x === 'number') return x;
  if (typeof x === 'string' || typeof x === 'boolean') return x;
  if (Array.isArray(x)) return x.map((v) => plain(v));
  if (typeof x === 'object') {
    const out: {[k: string]: Json} = {};
    for (const [k, v] of Object.entries(x as object)) {
      if (v === undefined || typeof v === 'function') continue;
      out[k] = plain(v);
    }
    return out;
  }
  return String(x);
}

function tileName(type: unknown): Json {
  return typeof type === 'number' ? (TileType[type] ?? type) : plain(type);
}

/** Converts one engine `Behavior` to the normalised effect record. Unknown keys are kept under `other`. */
function normalise(b: Behavior | undefined, card: ICard): Json {
  if (b === undefined) return null;
  const e: {[k: string]: Json} = {};
  const other: {[k: string]: Json} = {};
  for (const [k, v] of Object.entries(b)) {
    if (v === undefined) continue;
    switch (k) {
    case 'production':
    case 'stock':
    case 'tr':
    case 'global':
    case 'spend':
    case 'lose':
    case 'decreaseAnyProduction':
    case 'removeAnyPlants':
    case 'titaniumValue':
    case 'steelValue':
    case 'greeneryDiscount':
    case 'colonies':
    case 'turmoil':
    case 'underworld':
      e[k] = plain(v);
      break;
    case 'standardResource':
      e.standardResource = typeof v === 'number' ? {count: v, same: true} : {count: v.count, same: v.same ?? true};
      break;
    case 'ocean':
      e.oceans = v.count ?? 1;
      if (v.on !== undefined) e.oceanOn = plain(v.on);
      break;
    case 'city':
      e.cities = 1;
      if (v.on !== undefined) e.cityOn = plain(v.on);
      if (v.space !== undefined) e.citySpace = plain(v.space);
      break;
    case 'greenery':
      e.greeneries = 1; // raises oxygen one step too (and so TR) while oxygen is below the maximum
      if (v.on !== undefined) e.greeneryOn = plain(v.on);
      break;
    case 'tile':
      e.tile = {...(plain(v) as {[k: string]: Json}), type: tileName(v.type)};
      break;
    case 'drawCard':
      e.drawCards = typeof v === 'number' ? {count: v} : plain(v);
      break;
    case 'addResources':
      e.addResources = [...((e.addResources as Array<Json>) ?? []),
        {count: plain(v), to: 'self', type: card.resourceType ?? null}];
      break;
    case 'addResourcesToAnyCard':
      e.addResources = [...((e.addResources as Array<Json>) ?? []),
        ...asArray(v).map((a) => ({...(plain(a) as {[k: string]: Json}), to: 'any'}))];
      break;
    case 'removeResourcesFromAnyCard':
      e.removeResources = {type: v.type, count: plain(v.count ?? 1), source: v.source ?? 'all'};
      break;
    case 'or':
      e.or = v.behaviors.map((t) => ({title: t.title, ...(normalise(t, card) as {[k: string]: Json})}));
      if (v.autoSelect) e.orAutoSelect = true;
      break;
    case 'moon': {
      const m = plain(v) as {[k: string]: Json};
      if (v.tile?.type !== undefined) (m.tile as {[k: string]: Json}).type = tileName(v.tile.type);
      e.moon = m;
      break;
    }
    case 'log':
    case 'title':
    case 'text': // firstAction caption; kept as `initialActionText`
      break;
    default:
      other[k] = plain(v);
    }
  }
  if (Object.keys(other).length > 0) e.other = other;
  return e;
}

/** Names the class (or an intermediate base class) defines beyond the generic data-driven implementation. */
function hooksOf(card: ICard): Array<string> {
  const hooks = new Set<string>();
  let proto = Object.getPrototypeOf(card);
  while (proto !== null && !GENERIC_PROTOTYPES.includes(proto)) {
    for (const k of Object.getOwnPropertyNames(proto)) if (k !== 'constructor') hooks.add(k);
    proto = Object.getPrototypeOf(proto);
  }
  for (const k of Object.getOwnPropertyNames(card)) if (!GENERIC_FIELDS.has(k)) hooks.add(k);
  return [...hooks].sort();
}

// Descriptor keys that name what is required, in the engine's own precedence order.
const REQUIREMENT_KEYS = ['tag', 'oceans', 'oxygen', 'temperature', 'venus', 'tr', 'chairman', 'resourceTypes',
  'greeneries', 'cities', 'colonies', 'floaters', 'partyLeader', 'production', 'party', 'plantsRemoved',
  'habitatRate', 'miningRate', 'logisticRate', 'habitatTiles', 'miningTiles', 'roadTiles', 'undergroundTokens',
  'corruption'] as const;

/** One requirement as `{type, count, max, all}` plus `tag`, `production` or `party` where the type needs it. */
function requirement(r: CardRequirementDescriptor): Json {
  const type = REQUIREMENT_KEYS.find((k) => r[k] !== undefined);
  if (type === undefined) throw new Error('Unknown requirement: ' + JSON.stringify(r));
  const out: {[k: string]: Json} = {type, count: r.count ?? 1, max: r.max === true, all: r.all === true};
  if (r.tag !== undefined) out.tag = r.tag;
  if (r.production !== undefined) out.production = r.production;
  if (r.party !== undefined) out.party = r.party;
  if (r.nextTo !== undefined) out.nextTo = r.nextTo;
  if (r.text !== undefined) out.text = r.text;
  return out;
}

function strings(x: unknown, out: Array<string> = []): Array<string> {
  if (typeof x === 'string') out.push(x);
  else if (x !== null && typeof x === 'object') Object.values(x).forEach((v) => strings(v, out));
  return out;
}

/** The sentences printed on the card: its description plus action/effect captions from the renderer. */
function textOf(card: ICard): string {
  const seen = new Set<string>();
  for (const s of strings([card.metadata.description, card.metadata.renderData])) {
    if (/\s/.test(s) && /[a-z]{3}/.test(s)) seen.add(s.trim());
  }
  return [...seen].join(' | ');
}

const ENGINE_ROOT = path.resolve(ENGINE_CARDS, '../../..');
const sourceIndex = new Map<string, string>();
const classIndex = new Map<string, string>();
function indexSources(dir: string) {
  for (const ent of fs.readdirSync(dir, {withFileTypes: true})) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      indexSources(p);
    } else if (ent.name.endsWith('.ts')) {
      const m = fs.readFileSync(p, 'utf8').match(/\bname: CardName\.([A-Z0-9_]+)/);
      const name = m === null ? undefined : (CardName as Record<string, string>)[m[1]];
      if (name !== undefined && !sourceIndex.has(name)) sourceIndex.set(name, path.relative(ENGINE_ROOT, p));
      classIndex.set(ent.name.slice(0, -3), path.relative(ENGINE_ROOT, p));
    }
  }
}

// Card name -> engine files outside the card classes that mention it by `CardName.X`.
//
// Such a card has rules implemented away from its class (Protected Habitats in Player.ts, Venus Trade Hub in
// Colony.ts), which neither `behavior` nor the class's own methods show. Mentions by other cards, the solo
// automa, awards and milestones are about those things, not about this card, and are not counted.
const SKIP_DIRS = new Set(['tools', 'render', 'automa', 'awards', 'milestones']);
const engineRefs = new Map<string, Set<string>>();
function indexEngineRefs(dir: string, inCards: boolean) {
  for (const ent of fs.readdirSync(dir, {withFileTypes: true})) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      if (!SKIP_DIRS.has(ent.name)) indexEngineRefs(p, (inCards || ent.name === 'cards') && ent.name !== 'standardProjects');
      continue;
    }
    if (inCards || !ent.name.endsWith('.ts') || ['GameCards.ts', 'SelectInitialCards.ts'].includes(ent.name)) continue;
    const rel = path.relative(ENGINE_ROOT, p);
    for (const m of fs.readFileSync(p, 'utf8').matchAll(/CardName\.([A-Z0-9_]+)/g)) {
      const name = (CardName as Record<string, string>)[m[1]];
      if (name === undefined) continue;
      if (!engineRefs.has(name)) engineRefs.set(name, new Set());
      engineRefs.get(name)?.add(rel);
    }
  }
}

function describe(card: ICard, module: string, compatibility: Array<string>): {[k: string]: Json} {
  const c = card as ICard & {
    cardCost?: number, startingMegaCredits?: number, firstAction?: Behavior, action?: unknown,
    reserveUnits?: unknown, initialActionText?: string,
  };
  // `action` is a Behavior on data-driven cards and a method on hand-written ones.
  const actionBehavior = (card as unknown as {properties: {action?: Behavior}}).properties.action;
  const hooks = hooksOf(card);
  const effectHooks = hooks.filter((h) => !CONSTRAINT_HOOKS.has(h) && !NEUTRAL_HOOKS.has(h));
  const constraintHooks = hooks.filter((h) => CONSTRAINT_HOOKS.has(h));
  const vp = card.victoryPoints;
  const source = sourceIndex.get(card.name) ?? classIndex.get(card.constructor.name) ?? null;
  const refs = [...(engineRefs.get(card.name) ?? [])].filter((f) => f !== source).sort();
  const isEffectCustom = effectHooks.length > 0 || vp === 'special' || refs.length > 0;
  const rec: {[k: string]: Json} = {
    name: card.name,
    module,
    compatibility,
    type: card.type,
    cost: card.cost ?? null,
    tags: plain(card.tags),
    requirements: card.requirements.map(requirement),
    victoryPoints: vp === undefined ? null : plain(vp),
    resourceType: card.resourceType ?? null,
    onPlay: normalise(card.behavior, card),
    action: normalise(actionBehavior, card),
    hasAction: actionBehavior !== undefined || hooks.includes('action'),
    custom: isEffectCustom || constraintHooks.length > 0,
    customLevel: isEffectCustom ? 'effect' : constraintHooks.length > 0 ? 'constraint' : 'none',
    hooks,
    engineRefs: refs,
    text: textOf(card),
    source,
  };
  if (card.cardDiscount !== undefined) rec.cardDiscount = plain(asArray(card.cardDiscount));
  const gp = (card as unknown as {properties: {globalParameterRequirementBonus?: unknown}}).properties.globalParameterRequirementBonus;
  if (gp !== undefined) rec.globalParameterRequirementBonus = plain(gp);
  if (card.tr !== undefined) rec.trSource = plain(card.tr);
  if (card.tilesBuilt.length > 0) rec.tilesBuilt = card.tilesBuilt.map((t) => tileName(t));
  if (card.protectedResources) rec.protectedResources = true;
  const reserve = plain(c.reserveUnits) as {[k: string]: number} | null;
  if (reserve !== null && Object.values(reserve).some((n) => n !== 0)) {
    rec.reserveUnits = Object.fromEntries(Object.entries(reserve).filter(([, n]) => n !== 0));
  }
  if (card.type === 'corporation') {
    rec.startingMegaCredits = c.startingMegaCredits ?? 0;
    rec.cardCost = c.cardCost ?? 3;
    rec.firstAction = normalise(c.firstAction, card);
    if (c.initialActionText !== undefined) rec.initialActionText = c.initialActionText;
  }
  if (card.type === 'prelude' && c.startingMegaCredits) rec.startingMegaCredits = c.startingMegaCredits;
  rec.raw = {
    behavior: plain(card.behavior),
    action: plain(actionBehavior),
    firstAction: plain(c.firstAction),
    victoryPoints: vp === undefined ? null : plain(vp),
    metadataVictoryPoints: plain(card.metadata.victoryPoints),
  };
  return rec;
}

/** Class name -> source text, for the milestone and award classes. */
function classSources(dir: string, out = new Map<string, string>()): Map<string, string> {
  for (const ent of fs.readdirSync(dir, {withFileTypes: true})) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      classSources(p, out);
    } else if (ent.name.endsWith('.ts')) {
      const text = fs.readFileSync(p, 'utf8');
      for (const m of text.matchAll(/export class (\w+)[^{]*\{/g)) {
        const next = text.indexOf('\nexport class ', (m.index ?? 0) + 1);
        out.set(m[1], text.slice(m.index, next === -1 ? undefined : next));
      }
    }
  }
  return out;
}

/**
 * The tags a milestone or award counts, read from the text of its class up to any MarsBot-only method.
 *
 * A heuristic: it finds `Tag.X` mentions, which is how every tag-counting class is written, and returns
 * undefined when there are none.
 */
function tagsCounted(source: string | undefined): Array<string> | undefined {
  if (source === undefined) return undefined;
  const cut = source.search(/marsBot(CanClaim|Score)\(/);
  const names = new Set<string>();
  for (const m of (cut === -1 ? source : source.slice(0, cut)).matchAll(/\bTag\.([A-Z_]+)/g)) {
    const tag = (Tag as Record<string, string>)[m[1]];
    if (tag !== undefined) names.add(tag);
  }
  return names.size > 0 ? [...names] : undefined;
}

/** Writes what each milestone needs and what each award counts, next to the card file. */
function writeMilestonesAndAwards(file: string) {
  const sources = classSources(path.join(ENGINE_ROOT, 'src/server/milestones'));
  classSources(path.join(ENGINE_ROOT, 'src/server/awards'), sources);
  const milestones: {[name: string]: Json} = {};
  for (const name of milestoneNames) {
    const m = milestoneManifest.createOrThrow(name) as unknown as {description: string, threshold?: number, constructor: {name: string}};
    milestones[name] = {description: m.description, threshold: m.threshold ?? null, tags: tagsCounted(sources.get(m.constructor.name)) ?? null};
  }
  const awards: {[name: string]: Json} = {};
  for (const name of awardNames) {
    const a = awardManifest.createOrThrow(name);
    awards[name] = {description: a.description, tags: tagsCounted(sources.get(a.constructor.name)) ?? null};
  }
  fs.writeFileSync(file, JSON.stringify({milestones, awards}, null, 1) + '\n');
  const count = (xs: {[name: string]: Json}) => Object.values(xs).filter((x) => (x as {tags: Json}).tags !== null).length;
  console.log(`wrote ${file}: ${Object.keys(milestones).length} milestones (${count(milestones)} count tags), ` +
    `${Object.keys(awards).length} awards (${count(awards)} count tags)`);
}

function main() {
  globalInitialize();
  indexSources(ENGINE_CARDS);
  indexEngineRefs(path.join(ENGINE_ROOT, 'src/server'), false);
  // Cards whose resources pay for other cards (Dirigibles, Psychrophiles) are named in the shared payment table.
  indexEngineRefs(path.join(ENGINE_ROOT, 'src/common/inputs'), false);
  const out: {[name: string]: Json} = {};
  const errors: Array<string> = [];
  for (const manifest of ALL_MODULE_MANIFESTS) {
    const decks: Array<CardManifest<ICard>> = [manifest.projectCards, manifest.preludeCards, manifest.corporationCards];
    for (const deck of decks) {
      for (const [name, spec] of CardManifest.entries(deck)) {
        if (spec.instantiate === false) continue;
        try {
          const card = new spec.Factory();
          const compat = spec.compatibility === undefined ? [] : asArray(spec.compatibility);
          if (out[card.name] !== undefined) errors.push(`${card.name}: registered twice (kept ${(out[card.name] as {module: string}).module}, saw ${manifest.module})`);
          else out[card.name] = describe(card, manifest.module, compat);
        } catch (err) {
          errors.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }
  const file = process.argv[2] ?? DEFAULT_OUT;
  fs.writeFileSync(file, JSON.stringify(out, null, 1) + '\n');
  writeMilestonesAndAwards(path.join(path.dirname(file), 'ma-effects.json'));
  const all = Object.values(out) as Array<{module: string, type: string, customLevel: string}>;
  const count = (xs: typeof all) => {
    const n = {none: 0, constraint: 0, effect: 0};
    for (const c of xs) n[c.customLevel as keyof typeof n]++;
    return `${xs.length} cards: ${n.none} declarative, ${n.constraint} declarative + hand-written legality check, ${n.effect} custom effects`;
  };
  const friends = new Set(['base', 'corpera', 'promo', 'venus', 'colonies', 'prelude', 'prelude2']);
  console.log(`wrote ${file}`);
  console.log(`all modules      ${count(all)}`);
  console.log(`friends' modules ${count(all.filter((c) => friends.has(c.module)))}`);
  for (const t of ['automated', 'active', 'event', 'prelude', 'corporation']) {
    console.log(`  ${t.padEnd(12)} ${count(all.filter((c) => friends.has(c.module) && c.type === t))}`);
  }
  if (errors.length > 0) console.log(`errors (${errors.length}):\n  ${errors.join('\n  ')}`);
}

main();
