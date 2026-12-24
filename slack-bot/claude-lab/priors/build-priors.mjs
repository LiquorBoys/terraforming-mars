#!/usr/bin/env node
// Measured parameters about how this table's games go, each with its sample size, so that the seat's tools can
// replace guessed constants with numbers that update as games are recorded.
//
//   node build-priors.mjs [--league DIR] [--games DIR] [--out DIR]
//
// Reads the league records ({summary, log, final} per game, as claude-runner/league.mjs writes them), the Claude
// seat's own transcripts (Claude Code stream-json; the driver's output is in the tool results) and the skill's
// card data. Writes priors.json and PRIORS.md beside this file. No model calls, no network, no dependencies;
// reruns in a few seconds. Every number in the output is one of
//   measured   read straight from a record (a field of the end state, a log line, a prompt in a transcript)
//   derived    computed from measured things by a rule that the parameter's `how` states
//   rule       computed from the card data and the engine's rules alone (deck composition, draft sizes)
// and every parameter is {value, n, spread and/or interval, how, source}; `small: true` marks n under 10 and then
// `prior` is the rule-based number to shrink toward.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import {createRequire} from 'node:module';
import {fileURLToPath, pathToFileURL} from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.join(HERE, '..', '..', 'claude-skill', 'terraforming-mars');
export const V = require(path.join(SKILL, 'scripts', 'value.js'));
export const DB = require(path.join(SKILL, 'references', 'card-effects.json'));
const OVERRIDES = require(path.join(SKILL, 'references', 'card-overrides.json'));
const LAB = path.join(os.homedir(), 'tm-claude-spike', 'lab');

export const TAGS = ['jovian', 'science', 'venus', 'earth', 'space', 'building', 'power', 'plant', 'microbe', 'animal', 'city', 'event'];
const TRACKS = ['temperature', 'oxygen', 'oceans', 'venus'];
const PROJECT = new Set(['automated', 'active', 'event']);
const SMALL = 10;
const SHRINK_CARDS = 10;

// ---------------------------------------------------------------------------------------------------------------
// Rules read from the engine (src/), not measured.

// src/server/Draft.ts StandardDraft: every player is dealt 4 cards (cardsToDraw), keeps 1 a round (cardsToKeep) and
// passes the rest; when the hand a player would pass has 1 card the round ends and that card is pushed to the
// next player without a prompt. So a seat is shown packs of 4, 3 and 2 and receives a 4th card it did not choose:
// 10 cards seen, 4 drafted. Passing goes to the player after in even generations, before in odd ones
// (passDirection). Generation 1 has no draft here (initialDraftVariant is off): src/server/Game.ts deals 10.
export const DRAFT = {dealt: 4, packs: [4, 3, 2, 1], seenPerGeneration: 10, draftedPerGeneration: 4, initialDeal: 10};
// src/server/cards/promo/PromoCardManifest.ts cardsToRemove: with promo on, the base versions leave the deck.
const PROMO_REMOVES = new Set(['Deimos Down', 'Great Dam', 'Magnetic Field Generators']);
// src/common/constants.ts
const CARD_COST = 3, MILESTONE_COST = 8, AWARD_COSTS = [8, 14, 20];
const START = {temperature: -30, oxygen: 0, oceans: 0, venus: 0};
const STEP = {temperature: 2, oxygen: 1, oceans: 1, venus: 2};
/** Track maxima (src/common/constants.ts): the fork's large "amazonis planitia" board has longer tracks. */
export function trackMax(boardName) {
  return String(boardName).toLowerCase() === 'amazonis planitia' ?
    {temperature: 14, oxygen: 18, oceans: 11, venus: 33} : {temperature: 8, oxygen: 14, oceans: 9, venus: 30};
}
// Standard project list prices (the `cost` of each class under src/server/cards/**/*StandardProject.ts).
const STANDARD_PROJECT_COST = {'Power Plant:SP': 11, 'Asteroid:SP': 14, 'Air Scrapping': 15, 'Buffer Gas': 16, 'Build Colony': 17,
  'Aquifer': 18, 'Greenery': 23, 'City': 25, 'Sell Patents': 0};

// ---------------------------------------------------------------------------------------------------------------
// Small statistics

const r2 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const r3 = (x) => (x === null || x === undefined || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const T95 = [null, 12.71, 4.3, 3.18, 2.78, 2.57, 2.45, 2.36, 2.31, 2.26, 2.23, 2.2, 2.18, 2.16, 2.14, 2.13, 2.12, 2.11, 2.1, 2.09, 2.09,
  2.08, 2.07, 2.07, 2.06, 2.06, 2.06, 2.05, 2.05, 2.05, 2.04];
const t95 = (df) => (df < 1 ? null : df <= 30 ? T95[df] : 1.96);

export function quantile(sorted, q) {
  if (sorted.length === 0) return null;
  const at = (sorted.length - 1) * q, lo = Math.floor(at), hi = Math.ceil(at);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (at - lo);
}
/** n, mean, sample sd, standard error, quartiles and range of a list of numbers. */
export function dist(xs) {
  const a = xs.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  const n = a.length;
  if (n === 0) return {n: 0, mean: null, sd: null, se: null, median: null, q25: null, q75: null, min: null, max: null};
  const mean = sum(a) / n;
  const sd = n > 1 ? Math.sqrt(sum(a.map((x) => (x - mean) ** 2)) / (n - 1)) : null;
  return {n, mean, sd, se: sd === null ? null : sd / Math.sqrt(n), median: quantile(a, 0.5), q25: quantile(a, 0.25), q75: quantile(a, 0.75), min: a[0], max: a[n - 1]};
}
/** Wilson 95% interval for k successes in n. */
export function wilson(k, n, z = 1.96) {
  if (n === 0) return null;
  const p = k / n, d = 1 + z * z / n, c = p + z * z / (2 * n), w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n));
  return [r3((c - w) / d), r3((c + w) / d)];
}
const histogram = (xs) => { const h = {}; for (const x of xs) h[x] = (h[x] || 0) + 1; return h; };

/** A parameter that is the mean of a list: value, n, spread, 95% t interval for the mean. */
export function meanParam(xs, how, source, extra = {}) {
  const d = dist(xs);
  const t = t95(d.n - 1);
  return {
    value: r2(d.mean), n: d.n,
    spread: {sd: r2(d.sd), median: r2(d.median), q25: r2(d.q25), q75: r2(d.q75), min: d.min, max: d.max},
    interval: d.se === null || t === null ? null : [r2(d.mean - t * d.se), r2(d.mean + t * d.se)],
    how, source, ...(d.n < SMALL ? {small: true} : {}), ...extra,
  };
}
/** A parameter that is a share k/n, with its Wilson interval. */
export function shareParam(k, n, how, source, extra = {}) {
  return {value: n ? r3(k / n) : null, n, k, interval: wilson(k, n), how, source, ...(n < SMALL ? {small: true} : {}), ...extra};
}
/** (n x + k prior) / (n + k): the value a consumer should use while n is small. k is a choice, not a measurement. */
export function shrink(value, n, prior, k = 10) {
  if (value === null || value === undefined || n === 0) return prior;
  return (n * value + k * prior) / (n + k);
}

// ---------------------------------------------------------------------------------------------------------------
// Card data: the deck, tags, and which cards pay per tag

/** The project deck for a game with these expansions (GameCards.getProjectCards with no custom or banned cards). */
export function deckFor(expansions) {
  const on = new Set(['base', ...expansions]);
  return Object.values(DB).filter((c) => PROJECT.has(c.type) && on.has(c.module) && (c.compatibility || []).every((m) => on.has(m)) &&
    !(on.has('promo') && PROMO_REMOVES.has(c.name)));
}
/** Whether a card carries the tag as a draft pick sees it: its printed tags, and `event` for every event card. */
export const carries = (card, tag) => (tag === 'event' ? card.type === 'event' : card.tags.includes(tag));
/** Tags a card adds to its owner's count once played: an event adds one `event` and nothing else (the engine
 * does not count the tags of played events), any other card adds each printed tag. */
export function tagsAdded(card) {
  const out = {};
  if (!card) return out;
  if (card.type === 'event') { out.event = 1; return out; }
  for (const t of card.tags) out[t] = (out[t] || 0) + 1;
  return out;
}

function tagRefs(o, where, out) {
  if (!o || typeof o !== 'object') return;
  if (typeof o.tag === 'string') out.push({where, tag: o.tag, others: !!o.others});
  for (const [k, v] of Object.entries(o)) tagRefs(v, where ? `${where}.${k}` : k, out);
}
/** Tags named right before the word "tag" in a sentence: "an animal, plant, or microbe tag" -> those three. A tag
 * word elsewhere in the sentence ("add 1 animal to this card") is a resource or a target, not a tag played. */
export function tagsNamedAsTags(sentence) {
  const words = sentence.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const link = new Set(['or', 'and', 'a', 'an', 'any', 'the', 'tag', 'tags']);
  const out = new Set();
  words.forEach((w, i) => {
    if (w !== 'tag' && w !== 'tags') return;
    for (let j = i - 1; j >= 0 && (TAGS.includes(words[j]) || link.has(words[j])); j--) if (TAGS.includes(words[j])) out.add(words[j]);
  });
  return [...out];
}
const TRIGGER_HOOKS = /^(onCardPlayed|onNonCardTagAdded|onCardPlayedByAnyPlayer|onNonCardTagAddedByAnyPlayer)$/;
// A trigger that costs its owner (Pharmacy Union loses 4 M€ when any microbe tag is played) is not a payoff.
const NOT_A_PAYOFF = {'Pharmacy Union': ['microbe']};
/**
 * Cards and corporations that score or pay per tag, found mechanically from the card data:
 *   scaling   a countable {tag} in victory points, production, stock, TR, a resource count or a draw count
 *             (Ganymede Colony, Io Mining Industries, Terraforming Ganymede, Cartel, Medical Lab ...), from the
 *             extracted effects or the hand-written `effect` in card-overrides.json
 *   discount  cardDiscount with the tag (Earth Office, Space Station ...)
 *   trigger   a class with an on-card-played hook whose text has a "when/each time/after ... <tag>" sentence
 *             (Saturn Systems, Mars University, Decomposers ...); "space event" counts for `event` only, since
 *             an event's own tags never reach the count
 * A tag used only as a target ("add 2 floaters to a Jovian card", "draw 2 Venus cards") is not a payoff.
 * Returns {tag: {cardName: kind}}; a card can pay for several tags.
 */
export function payoffCards(modules = V.FRIENDS_MODULES) {
  const on = new Set(modules);
  const out = Object.fromEntries(TAGS.map((t) => [t, {}]));
  const put = (tag, name, kind) => {
    if (!out[tag] || (NOT_A_PAYOFF[name] || []).includes(tag)) return;
    const rank = {scaling: 3, trigger: 2, discount: 1};
    if (!out[tag][name] || rank[kind] > rank[out[tag][name]]) out[tag][name] = kind;
  };
  for (const c of Object.values(DB)) {
    if (!on.has(c.module) || !(c.compatibility || []).every((m) => on.has(m))) continue;
    const refs = [];
    const eff = OVERRIDES[c.name]?.effect || {};
    for (const src of [c, eff]) for (const k of ['victoryPoints', 'onPlay', 'action', 'firstAction']) tagRefs(src[k], k, refs);
    for (const r of refs) {
      const leaf = r.where.split('.').pop();
      const counted = r.where === 'victoryPoints' || /\.(production|stock)\.\w+$/.test(r.where) || leaf === 'tr' || leaf === 'count';
      if (counted && !r.others) put(r.tag, c.name, 'scaling'); // `others`: counts the opponents' tags (Toll Station)
    }
    for (const d of [...(c.cardDiscount || []), ...(eff.cardDiscount || [])]) if (d.tag) put(d.tag, c.name, 'discount');
    if ((c.hooks || []).some((h) => TRIGGER_HOOKS.test(h))) {
      for (const sentence of String(c.text || '').split(/[|.]/)) {
        if (!/\b(when|each time|after)\b/i.test(sentence)) continue;
        if (/\bplay(s|ed|ing)?\s+(an?\s+)?(space\s+)?event/i.test(sentence)) put('event', c.name, 'trigger');
        if (/\bbio tag/i.test(sentence)) for (const t of ['plant', 'microbe', 'animal']) put(t, c.name, 'trigger');
        for (const t of tagsNamedAsTags(sentence)) if (t !== 'event') put(t, c.name, 'trigger');
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// League records

export function readRecord(file) {
  const raw = fs.readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? zlib.gunzipSync(raw) : raw);
}
/** Every record of a league directory (`<dir>/games/*.json.gz`, or the records directly in `dir`), oldest first. */
export function readLeague(dir) {
  const games = fs.existsSync(path.join(dir, 'games')) ? path.join(dir, 'games') : dir;
  const files = fs.readdirSync(games).filter((f) => /^g.*\.json(\.gz)?$/.test(f)).sort();
  return files.map((f) => readRecord(path.join(games, f))).sort((a, b) => String(a.summary.createdAt).localeCompare(String(b.summary.createdAt)));
}
/** "-4:r:titanium: -19:r:mc:" -> {titanium: 4, megacredits: 19}; "0" -> {}. */
export function parsePayment(s) {
  const out = {};
  for (const m of String(s).matchAll(/(-?\d+):\w+:([\w ]+):/g)) {
    const unit = m[2] === 'mc' ? 'megacredits' : m[2];
    out[unit] = (out[unit] || 0) + Math.abs(Number(m[1]));
  }
  return out;
}
/** Every "X played C" line of a game in order: {gen, color, card, pay} (pay is null where the log prints none:
 * corporations, preludes and cards played for free by another card). */
export function playsOf(rec) {
  const out = [];
  rec.log.forEach((lines, gi) => {
    for (const m of lines) {
      if (m.message === '${0} played ${1} [ ${2} ]') out.push({gen: gi + 1, color: m.data[0].value, card: m.data[1].value, pay: parsePayment(m.data[2].value)});
      else if (m.message === '${0} played ${1}') out.push({gen: gi + 1, color: m.data[0].value, card: m.data[1].value, pay: null});
    }
  });
  return out;
}
/** A player's tag counts rebuilt from the cards they played, in play order: [{gen, card, tags (after the card)}]. */
export function tagTimeline(plays, color) {
  const tags = {};
  const out = [];
  for (const p of plays) {
    if (p.color !== color) continue;
    for (const [t, n] of Object.entries(tagsAdded(DB[p.card]))) tags[t] = (tags[t] || 0) + n;
    out.push({gen: p.gen, card: p.card, tags: {...tags}});
  }
  return out;
}
const playerCount = (rec) => rec.summary.players.length;
const winnerOf = (rec) => rec.summary.players.find((p) => p.rank === 1);
const SRC_FINAL = 'league record: final.players[]', SRC_SUMMARY = 'league record: summary', SRC_LOG = 'league record: log';
const groupsByCount = (recs) => ({4: recs.filter((r) => playerCount(r) === 4), 5: recs.filter((r) => playerCount(r) === 5), all: recs});

// --- 1. tags at game end -----------------------------------------------------------------------------------------

/** One row per player per game: final tag counts, the payoff cards held per tag and when the first came down. */
export function playerRows(recs, payoff) {
  const rows = [];
  for (const rec of recs) {
    const plays = playsOf(rec);
    for (const fp of rec.final.players) {
      const sp = rec.summary.players.find((p) => p.color === fp.color);
      const line = tagTimeline(plays, fp.color);
      const row = {game: rec.summary.id, players: playerCount(rec), color: fp.color, name: sp.name, claude: !!sp.claudeModel, rank: sp.rank,
        tags: Object.fromEntries(TAGS.map((t) => [t, fp.tags[t] || 0])), rebuilt: line.length ? line[line.length - 1].tags : {}, holds: {}};
      row.projectCards = sp.cards.filter((c) => DB[c] && PROJECT.has(DB[c].type)).length;
      row.events = sp.cards.filter((c) => DB[c] && DB[c].type === 'event').length;
      for (const t of TAGS) {
        const held = sp.cards.filter((c) => payoff[t][c]);
        if (held.length === 0) continue;
        const first = line.findIndex((e) => payoff[t][e.card]);
        const before = first > 0 ? (line[first - 1].tags[t] || 0) : 0;
        row.holds[t] = {cards: held, kinds: [...new Set(held.map((c) => payoff[t][c]))], firstGen: first >= 0 ? line[first].gen : null,
          before, after: (fp.tags[t] || 0) - before};
      }
      rows.push(row);
    }
  }
  return rows;
}

/** The rule-based prior for a tag count at game end: cards played, drawn as if at random from the deck. */
function tagPrior(tag, deck, meanProjectCards) {
  const perCard = tag === 'event' ? deck.filter((c) => c.type === 'event').length / deck.length :
    sum(deck.filter((c) => c.type !== 'event').map((c) => c.tags.filter((t) => t === tag).length)) / deck.length;
  const corps = Object.values(DB).filter((c) => V.FRIENDS_MODULES.includes(c.module) && c.type === 'corporation');
  const preludes = Object.values(DB).filter((c) => V.FRIENDS_MODULES.includes(c.module) && c.type === 'prelude');
  const perStart = tag === 'event' ? 0 : sum(corps.map((c) => c.tags.filter((t) => t === tag).length)) / corps.length +
    2 * sum(preludes.map((c) => c.tags.filter((t) => t === tag).length)) / preludes.length;
  return {value: r2(meanProjectCards * perCard + perStart),
    basis: `rule: ${r2(meanProjectCards)} project cards played per player (measured mean) x ${r3(perCard)} ${tag} tags per deck card` +
      (tag === 'event' ? '' : ` + ${r2(perStart)} from a random corporation and two random preludes`)};
}

function tagsAtEnd(recs, rows, payoff, deck) {
  const out = {};
  const how = 'the tag count the server reports for each player in the end state; one value per player per game';
  for (const tag of TAGS) {
    out[tag] = {};
    for (const [pc, group] of Object.entries(groupsByCount(recs))) {
      const ids = new Set(group.map((r) => r.summary.id));
      const rs = rows.filter((r) => ids.has(r.game));
      const prior = tagPrior(tag, deck, dist(rs.map((r) => r.projectCards)).mean);
      const withAny = rs.filter((r) => r.holds[tag]);
      const withScaling = rs.filter((r) => r.holds[tag]?.kinds.includes('scaling'));
      const without = rs.filter((r) => !r.holds[tag]);
      const counts = (xs) => xs.map((r) => r.tags[tag]);
      const mk = (xs, what) => {
        const p = meanParam(counts(xs), `${how}; ${what}`, SRC_FINAL, {hist: histogram(counts(xs)), prior});
        p.shrunk = r2(shrink(p.value, p.n, prior.value));
        return p;
      };
      out[tag][pc] = {
        all: mk(rs, 'all players'),
        payoff: mk(withAny, `players whose tableau at the end holds a card or corporation that scores or pays per ${tag} tag (any kind)`),
        scaling: mk(withScaling, `players holding a card whose VP, production, TR or resources count ${tag} tags`),
        none: mk(without, 'players holding no such card'),
        addedAfterPayoff: meanParam(withAny.map((r) => r.holds[tag].after),
          `${tag} tags at the end minus the count just before the player's first payoff card came into play (its own tag included)`, `${SRC_FINAL} and ${SRC_LOG} (play order)`),
        firstPayoffGeneration: meanParam(withAny.map((r) => r.holds[tag].firstGen).filter((g) => g !== null),
          'generation in which the first payoff card was played', SRC_LOG),
      };
    }
  }
  return out;
}

// --- 2. supply -----------------------------------------------------------------------------------------------------

function logChoose(n, k) { let s = 0; for (let i = 0; i < k; i++) s += Math.log(n - i) - Math.log(i + 1); return s; }
/** Chance that at least one of `draws` cards drawn without replacement from N is one of the K marked. */
export function pAtLeastOne(N, K, draws) {
  if (K === 0) return 0;
  if (N - K < draws) return 1;
  return 1 - Math.exp(logChoose(N - K, draws) - logChoose(N, draws));
}
export function supply(deck) {
  const N = deck.length;
  const out = {};
  for (const tag of TAGS) {
    const with_ = deck.filter((c) => carries(c, tag));
    const permanent = with_.filter((c) => c.type !== 'event' || tag === 'event');
    const share = with_.length / N;
    out[tag] = {
      value: r3(share), n: N, k: with_.length,
      how: `cards in the ${N}-card project deck that carry the tag, over the deck size; ${permanent.length} of them stay in play and add to the count` +
        (tag === 'event' ? '' : ` (the other ${with_.length - permanent.length} are events)`),
      source: 'rule: card-effects.json filtered as GameCards.getProjectCards does for these expansions',
      cards: with_.length, permanentCards: permanent.length,
      tagsOnPermanentCards: tag === 'event' ? permanent.length : sum(permanent.map((c) => c.tags.filter((t) => t === tag).length)),
      shownPerGenerationIfUndepleted: r2(DRAFT.seenPerGeneration * share),
      firstPackPerGeneration: r2(DRAFT.dealt * share),
      pAtLeastOneShown: r3(pAtLeastOne(N, with_.length, DRAFT.seenPerGeneration)),
      pAtLeastOneInFirstPack: r3(pAtLeastOne(N, with_.length, DRAFT.dealt)),
      dealtToTablePerGeneration: {4: r2(16 * share), 5: r2(20 * share)},
      inOpeningTen: r2(DRAFT.initialDeal * share),
    };
  }
  return out;
}

/** What the table plays against what the deck holds: the share of played project cards that carry each tag over
 * the tag's share of the deck. Above 1, this table plays the tag more than a random draw would. */
function representation(recs, deck) {
  const played = recs.flatMap((r) => r.summary.players.flatMap((p) => p.cards)).map((c) => DB[c]).filter((c) => c && PROJECT.has(c.type));
  const out = {};
  for (const tag of TAGS) {
    const k = played.filter((c) => carries(c, tag)).length;
    const share = deck.filter((c) => carries(c, tag)).length / deck.length;
    const p = shareParam(k, played.length, `project cards in all tableaus at game end that carry the tag, over all project cards played`, SRC_SUMMARY);
    out[tag] = {...p, deckShare: r3(share), ratio: r2(p.value / share), ratioInterval: p.interval ? p.interval.map((x) => r2(x / share)) : null};
  }
  return out;
}

// --- 5. timing -------------------------------------------------------------------------------------------------------

/** Requirement thresholds on the global tracks that the deck's cards carry: [{track, count, max, cards}]. */
export function requirementThresholds(deck) {
  const by = {};
  for (const c of deck) for (const q of c.requirements || []) {
    if (!TRACKS.includes(q.type)) continue;
    const key = `${q.type}|${q.count}|${q.max ? 'max' : 'min'}`;
    (by[key] = by[key] || {track: q.type, count: q.count, max: !!q.max, cards: 0}).cards++;
  }
  return Object.values(by).sort((a, b) => TRACKS.indexOf(a.track) - TRACKS.indexOf(b.track) || a.count - b.count || a.max - b.max);
}
/** First generation at whose end the track is at least `level` (strictly above it when `above`); null if never. */
export function generationReached(globalsPerGeneration, track, level, above = false) {
  const i = globalsPerGeneration.findIndex((g) => (above ? g[track] > level : g[track] >= level));
  return i < 0 ? null : i + 1;
}
function trackTiming(recs, deck) {
  const src = 'league record: final.game.globalsPerGeneration (each track at the end of every generation)';
  const mk = (gens, lens, how) => {
    const reached = gens.map((g, i) => [g, lens[i]]).filter(([g]) => g !== null);
    const p = meanParam(reached.map(([g]) => g), how, src, {hist: histogram(reached.map(([g]) => g)), neverReached: gens.length - reached.length});
    p.generationsBeforeEnd = meanParam(reached.map(([g, L]) => L - g), 'game length minus that generation (0: during the final generation)', src);
    return p;
  };
  const lens = recs.map((r) => r.summary.generations);
  const thresholds = requirementThresholds(deck).filter((t) => (t.max ? true : t.count > START[t.track])).map((t) => ({
    ...t,
    ...mk(recs.map((r) => generationReached(r.final.game.globalsPerGeneration, t.track, t.count, t.max)), lens,
      t.max ? `first generation at whose end ${t.track} is above ${t.count}: the ${t.cards} card(s) limited to at most ${t.count} are dead from then on at the latest` :
        `first generation at whose end ${t.track} is at least ${t.count}: the ${t.cards} card(s) that need it are playable by then at the latest`),
  }));
  const maximum = {};
  for (const track of TRACKS) {
    maximum[track] = mk(recs.map((r) => generationReached(r.final.game.globalsPerGeneration, track, trackMax(r.summary.board)[track])), lens,
      `first generation at whose end ${track} is at its maximum for the board`);
  }
  // Steps raised per generation on each track, all games pooled: one value per game-generation.
  const perGen = {};
  for (const track of TRACKS) {
    const xs = [];
    for (const r of recs) r.final.game.globalsPerGeneration.forEach((g, i, a) => xs.push((g[track] - (i ? a[i - 1][track] : START[track])) / STEP[track]));
    perGen[track] = meanParam(xs, `steps the whole table raised ${track} in one generation`, src);
  }
  const tempShare = recs.map((r) => {
    const g = generationReached(r.final.game.globalsPerGeneration, 'temperature', trackMax(r.summary.board).temperature);
    return g === null ? null : (r.summary.generations - g) / r.summary.generations;
  }).filter((x) => x !== null);
  return {thresholds, maximum, stepsPerGeneration: perGen,
    temperatureMaxedWithShareOfGameLeft: meanParam(tempShare, 'generations still to come after the one in which temperature reached its maximum, over the game length', src)};
}

/** Milestones claimed and awards funded, in order, with the generation: [{kind, name, color, gen, slot}]. */
export function claimsOf(rec) {
  const out = [];
  const slot = {milestone: 0, award: 0};
  rec.log.forEach((lines, gi) => {
    for (const m of lines) {
      const kind = m.message === '${0} claimed ${1} milestone' ? 'milestone' : m.message === '${0} funded ${1} award' ? 'award' : null;
      if (kind) out.push({kind, name: m.data[1].value, color: m.data[0].value, gen: gi + 1, slot: ++slot[kind]});
    }
  });
  return out;
}
/** How a funded award came out for its funder: place (1 = first or tied first), VP for the funder and for the
 * best rival (5 first, 2 second; a tie for first pays 5 to each and no second place), and the winning margin. */
export function awardOutcome(scores, funder) {
  const sorted = [...scores].sort((a, b) => b.score - a.score);
  const top = sorted[0].score;
  const firsts = sorted.filter((s) => s.score === top);
  const second = firsts.length > 1 ? null : sorted[1]?.score;
  const vpOf = (color) => {
    const s = scores.find((x) => x.color === color).score;
    if (s === top) return 5;
    return firsts.length === 1 && s === second && scores.length > 2 ? 2 : 0;
  };
  const mine = scores.find((s) => s.color === funder).score;
  return {place: 1 + sorted.filter((s) => s.score > mine).length, tiedFirst: mine === top && firsts.length > 1, margin: top - (sorted[1]?.score ?? 0),
    funderVp: vpOf(funder), bestRivalVp: Math.max(...scores.filter((s) => s.color !== funder).map((s) => vpOf(s.color)))};
}
function claimTiming(recs) {
  const all = recs.flatMap((r) => claimsOf(r).map((c) => ({...c, game: r.summary.id, length: r.summary.generations, rec: r})));
  const out = {milestones: {bySlot: {}, byName: {}}, awards: {bySlot: {}, byName: {}}};
  for (const [kind, key] of [['milestone', 'milestones'], ['award', 'awards']]) {
    const xs = all.filter((c) => c.kind === kind);
    for (const slot of [1, 2, 3]) {
      const s = xs.filter((c) => c.slot === slot);
      out[key].bySlot[slot] = meanParam(s.map((c) => c.gen), `generation in which the ${['first', 'second', 'third'][slot - 1]} ${kind} of a game was ${kind === 'award' ? 'funded' : 'claimed'}`,
        SRC_LOG, {hist: histogram(s.map((c) => c.gen)), gamesWithout: recs.length - s.length,
          generationsBeforeEnd: meanParam(s.map((c) => c.length - c.gen), 'game length minus that generation', SRC_LOG)});
    }
    for (const name of [...new Set(xs.map((c) => c.name))].sort()) {
      const s = xs.filter((c) => c.name === name);
      out[key].byName[name] = meanParam(s.map((c) => c.gen), `generation in which ${name} was ${kind === 'award' ? 'funded' : 'claimed'}`, SRC_LOG,
        {slots: s.map((c) => c.slot), gens: s.map((c) => c.gen)});
    }
    out[key].perGame = meanParam(recs.map((r) => xs.filter((c) => c.game === r.summary.id).length), `${key} taken per game (3 at most)`, SRC_LOG);
  }
  const funded = all.filter((c) => c.kind === 'award').map((c) => {
    const a = c.rec.summary.awards.find((x) => x.name === c.name);
    return a ? {...c, ...awardOutcome(a.scores, c.color), cost: AWARD_COSTS[c.slot - 1]} : null;
  }).filter(Boolean);
  const src = 'league record: summary.awards[].scores and the log line that funded each';
  out.awards.funderWon = shareParam(funded.filter((f) => f.place === 1).length, funded.length, 'funded awards whose funder finished first or tied first on it', src,
    {tiedFirst: funded.filter((f) => f.tiedFirst).length});
  out.awards.funderSecond = shareParam(funded.filter((f) => f.funderVp === 2).length, funded.length, 'funded awards whose funder took the 2 VP for second', src);
  out.awards.funderNothing = shareParam(funded.filter((f) => f.funderVp === 0).length, funded.length, 'funded awards that paid their funder nothing', src);
  out.awards.funderVp = meanParam(funded.map((f) => f.funderVp), 'VP the award paid its funder', src);
  out.awards.funderVpNetOfBestRival = meanParam(funded.map((f) => f.funderVp - f.bestRivalVp), 'VP the award paid its funder minus the VP it paid the best-placed other player', src);
  out.awards.winningMargin = meanParam(funded.map((f) => f.margin), 'first place score minus second place score, in the award\'s own units (0: tied first)', src,
    {hist: histogram(funded.map((f) => f.margin))});
  out.awards.funderWonBySlot = Object.fromEntries([1, 2, 3].map((s) => {
    const xs = funded.filter((f) => f.slot === s);
    return [s, shareParam(xs.filter((f) => f.place === 1).length, xs.length, `the same for the ${['first', 'second', 'third'][s - 1]} award funded (${AWARD_COSTS[s - 1]} M€)`, src)];
  }));
  out.awards.rows = funded.map((f) => ({game: f.game, name: f.name, gen: f.gen, slot: f.slot, funder: f.color, place: f.place, margin: f.margin, funderVp: f.funderVp, bestRivalVp: f.bestRivalVp}));
  return out;
}

// --- 6. par ----------------------------------------------------------------------------------------------------------

const median = (xs) => quantile([...xs].sort((a, b) => a - b), 0.5);
function par(recs) {
  const src = 'league record: summary.players[].vpByGeneration (VP as the server scored it at the end of each generation)';
  const out = {};
  for (const [pc, group] of Object.entries(groupsByCount(recs))) {
    const byGen = [], fromEnd = [];
    out[pc] = {byGeneration: byGen, byGenerationsBeforeEnd: fromEnd};
    if (group.length === 0) continue;
    const maxLen = Math.max(...group.map((r) => r.summary.generations));
    for (let g = 1; g <= maxLen; g++) {
      const rs = group.filter((r) => r.summary.generations >= g);
      const w = rs.map((r) => winnerOf(r).vpByGeneration[g - 1]);
      const m = rs.map((r) => median(r.summary.players.map((p) => p.vpByGeneration[g - 1])));
      byGen.push({generation: g,
        winner: meanParam(w, `the eventual winner's VP at the end of generation ${g}, games that lasted at least that long`, src),
        median: meanParam(m, `the table's median VP at the end of generation ${g}`, src),
        lead: meanParam(w.map((x, i) => x - m[i]), 'winner minus table median, per game', src)});
    }
    const minLen = Math.min(...group.map((r) => r.summary.generations));
    for (let e = 0; e < minLen; e++) {
      const at = (p, r) => p.vpByGeneration[r.summary.generations - 1 - e];
      const w = group.map((r) => at(winnerOf(r), r));
      const m = group.map((r) => median(r.summary.players.map((p) => at(p, r))));
      const leaderWins = group.filter((r) => at(winnerOf(r), r) === Math.max(...r.summary.players.map((p) => at(p, r)))).length;
      fromEnd.push({generationsBeforeEnd: e,
        winner: meanParam(w, `the eventual winner's VP at the end of the generation ${e} before the last`, src),
        median: meanParam(m, 'the table\'s median VP then', src),
        lead: meanParam(w.map((x, i) => x - m[i]), 'winner minus table median, per game', src),
        leaderWon: shareParam(leaderWins, group.length, 'games in which the eventual winner had the most VP (or tied for it) at that point', src)});
    }
  }
  // A split by player count with few games should lean on all games pooled.
  for (const pc of ['4', '5']) for (const key of ['byGeneration', 'byGenerationsBeforeEnd']) out[pc][key].forEach((row, i) => {
    const pooled = out.all[key][i];
    for (const k of ['winner', 'median', 'lead']) if (pooled && row[k].n < SMALL) { row[k].prior = {value: pooled[k].value, basis: `all ${pooled[k].n} games pooled, any number of players`}; row[k].shrunk = r2(shrink(row[k].value, row[k].n, pooled[k].value)); }
  });
  return out;
}

// --- 7. costs --------------------------------------------------------------------------------------------------------

function costs(recs) {
  const src = 'league record: log lines "X played C [ payment ]" and card-effects.json (tags, printed cost)';
  const paid = recs.flatMap((r) => playsOf(r).filter((p) => p.pay && DB[p.card] && PROJECT.has(DB[p.card].type)));
  const out = {};
  const mcEq = (p) => (p.pay.megacredits || 0) + 2 * (p.pay.steel || 0) + 3 * (p.pay.titanium || 0);
  const describe = (ps, tag) => {
    const tags = (p) => (tag === 'event' || tag === null ? 1 : DB[p.card].tags.filter((t) => t === tag).length);
    const total = sum(ps.map(mcEq)), metal = sum(ps.map((p) => 2 * (p.pay.steel || 0) + 3 * (p.pay.titanium || 0)));
    return {
      ...meanParam(ps.map((p) => mcEq(p) / tags(p)),
        `M€ paid per ${tag || 'card'}${tag && tag !== 'event' ? ' tag' : ''} acquired: megacredits plus steel at 2 and titanium at 3 (their base worth; a player with Advanced Alloys got more) for each card played` +
        (tag ? ` that carries the tag, divided by the number of ${tag} tags on it; a card with several tags is counted in full under each` : '') + '. The 3 M€ to buy the card is not in the log line and is not included',
        src),
      printedCost: r2(dist(ps.map((p) => DB[p.card].cost)).mean),
      megacredits: r2(dist(ps.map((p) => p.pay.megacredits || 0)).mean),
      steel: r2(dist(ps.map((p) => p.pay.steel || 0)).mean),
      titanium: r2(dist(ps.map((p) => p.pay.titanium || 0)).mean),
      metalShare: total ? r3(metal / total) : null,
      belowPrinted: r2(dist(ps.map((p) => DB[p.card].cost - mcEq(p))).mean),
    };
  };
  for (const tag of TAGS) out[tag] = describe(paid.filter((p) => (tag === 'event' ? DB[p.card].type === 'event' : DB[p.card].type !== 'event' && DB[p.card].tags.includes(tag))), tag);
  out.anyCard = describe(paid, null);
  return out;
}

// --- 8. the last generation ------------------------------------------------------------------------------------------

/** What each player spent in the final generation, from the log, and the VP they gained in it. */
export function lastGeneration(rec) {
  const L = rec.summary.generations;
  const lines = rec.log[L - 1] || [];
  const rows = {};
  for (const p of rec.summary.players) {
    rows[p.color] = {game: rec.summary.id, color: p.color, rank: p.rank,
      vpGained: L >= 2 ? p.vpByGeneration[L - 1] - p.vpByGeneration[L - 2] : null,
      cards: 0, standardProjects: 0, awardsAndMilestones: 0, research: 0, trades: 0, heatConversions: 0, plantConversions: 0, finalGreeneries: 0,
      // The end state is read after one more production phase (league.mjs), so what was left unspent is the stock minus that income.
      megacreditsLeft: p.megacredits - p.megacreditProduction - p.tr};
  }
  const awardsBefore = rec.log.slice(0, L - 1).flat().filter((m) => m.message === '${0} funded ${1} award').length;
  let awards = awardsBefore, final = false;
  for (const m of lines) {
    if (m.message === 'Final greenery placement') { final = true; continue; }
    const row = rows[m.data?.[0]?.value];
    if (!row) continue;
    const sp = rec.summary.players.find((p) => p.color === row.color);
    if (m.message === '${0} played ${1} [ ${2} ]') {
      const pay = parsePayment(m.data[2].value);
      row.cards += (pay.megacredits || 0) + (sp.steelValue || 2) * (pay.steel || 0) + (sp.titaniumValue || 3) * (pay.titanium || 0);
    } else if (m.message === '${0} used ${1} standard project') row.standardProjects += STANDARD_PROJECT_COST[m.data[1].value] ?? 0;
    else if (m.message === '${0} used ${1} standard action') {
      if (m.data[1].value === 'Convert Heat') row.heatConversions++;
      if (m.data[1].value === 'Convert Plants') row.plantConversions++;
    } else if (m.message === '${0} funded ${1} award') row.awardsAndMilestones += AWARD_COSTS[Math.min(2, awards++)];
    else if (m.message === '${0} claimed ${1} milestone') row.awardsAndMilestones += MILESTONE_COST;
    else if (m.message === '${0} ${1} ${2} card(s)' && m.data[1].value === 'bought') row.research += CARD_COST * Number(m.data[2].value);
    else if (m.message === '${0} spent ${1}:r:mc: to trade with ${2}') row.trades += Number(m.data[1].value);
    else if (m.message === '${0} spent ${1}:r:titanium: to trade with ${2}') row.trades += (sp.titaniumValue || 3) * Number(m.data[1].value);
    else if (final && m.message === '${0} ${1} ${2} at ${3}' && /greenery/.test(String(m.data[2].value))) row.finalGreeneries++;
  }
  return Object.values(rows).map((r) => ({...r, spent: r.cards + r.standardProjects + r.awardsAndMilestones + r.research + r.trades}));
}
function lastGenerationParams(recs) {
  const rows = recs.flatMap(lastGeneration).filter((r) => r.vpGained !== null);
  const src = 'league record: the final generation\'s log (payments, standard projects at list price, awards and milestones, 3 M€ per card bought, trade fees) and vpByGeneration';
  const buyers = rows.filter((r) => r.vpGained > 0);
  return {
    megacreditsPerVp: {
      ...meanParam(buyers.map((r) => r.spent / r.vpGained), 'M€ a player spent in the final generation (steel and titanium at that player\'s rates) over the VP they gained in it; players who gained none are left out. ' +
        'The VP include those from plants and heat converted, the final greenery placement and movements in award standings, which cost no M€, so this is below the price of a bought VP', src),
      pooled: r2(sum(rows.map((r) => r.spent)) / sum(rows.map((r) => r.vpGained))),
      pooledHow: 'all M€ spent in final generations over all VP gained in them',
    },
    vpGained: meanParam(rows.map((r) => r.vpGained), 'VP at the end of the game minus VP at the end of the generation before', src),
    winnerVpGained: meanParam(rows.filter((r) => r.rank === 1).map((r) => r.vpGained), 'the same for the winner', src),
    spent: meanParam(rows.map((r) => r.spent), 'M€ spent in the final generation', src),
    freeConversions: meanParam(rows.map((r) => r.heatConversions + r.plantConversions + r.finalGreeneries), 'heat conversions, plant conversions and final greenery placements per player in the final generation', src),
    megacreditsLeft: meanParam(rows.map((r) => r.megacreditsLeft), 'megacredits at the very end minus the last production income (M€ production plus TR): what the player did not spend', SRC_SUMMARY,
      {negative: rows.filter((r) => r.megacreditsLeft < 0).length}),
    rows,
  };
}

// --- 9. constants the model guesses ------------------------------------------------------------------------------------

function tableConstants(recs, rows) {
  const out = {};
  out.gameLength = Object.fromEntries(Object.entries(groupsByCount(recs)).map(([pc, g]) =>
    [pc, meanParam(g.map((r) => r.summary.generations), 'generations the game lasted', SRC_SUMMARY, {hist: histogram(g.map((r) => r.summary.generations))})]));
  for (const pc of ['4', '5']) if (out.gameLength[pc].n < SMALL) {
    out.gameLength[pc].prior = {value: out.gameLength.all.value, basis: `all ${out.gameLength.all.n} games pooled, any number of players`};
    out.gameLength[pc].shrunk = r2(shrink(out.gameLength[pc].value, out.gameLength[pc].n, out.gameLength.all.value));
  }
  const perGen = [], bought = [], kept = [];
  for (const rec of recs) {
    const plays = playsOf(rec).filter((p) => DB[p.card] && PROJECT.has(DB[p.card].type));
    for (const p of rec.summary.players) {
      for (let g = 1; g <= rec.summary.generations; g++) perGen.push({g, last: g === rec.summary.generations, n: plays.filter((x) => x.color === p.color && x.gen === g).length});
    }
    rec.log.forEach((lines, gi) => {
      const seen = new Set();
      for (const m of lines) {
        const c = m.data?.[0]?.value;
        if (m.message === '${0} kept ${1} project cards') kept.push(Number(m.data[1].value));
        // The research purchase is each player's first "bought" line of a generation; later ones come from card effects.
        if (gi > 0 && !seen.has(c) && (m.message === '${0} bought no cards' || (m.message === '${0} ${1} ${2} card(s)' && m.data[1].value === 'bought'))) {
          seen.add(c);
          bought.push(m.message === '${0} bought no cards' ? 0 : Number(m.data[2].value));
        }
      }
    });
  }
  out.projectCardsPlayedPerGeneration = meanParam(perGen.map((x) => x.n), 'project cards one player played in one generation', SRC_LOG,
    {byGeneration: Object.fromEntries([...new Set(perGen.map((x) => x.g))].map((g) => [g, r2(dist(perGen.filter((x) => x.g === g).map((x) => x.n)).mean)])),
      finalGeneration: r2(dist(perGen.filter((x) => x.last).map((x) => x.n)).mean)});
  out.projectCardsPlayedPerGame = meanParam(rows.map((r) => r.projectCards), 'project cards in a player\'s tableau at the end', SRC_SUMMARY);
  out.eventsPlayedPerGame = meanParam(rows.map((r) => r.events), 'event cards in a player\'s tableau at the end', SRC_SUMMARY);
  out.cardsBoughtPerResearch = meanParam(bought, 'cards a player bought of the 4 drafted, generations 2 on (the public log gives the count, never the names)', SRC_LOG, {hist: histogram(bought)});
  out.cardsKeptAtStart = meanParam(kept, 'cards a player kept of the 10 dealt at the start', SRC_LOG, {hist: histogram(kept)});
  out.winnerMegacreditProductionAtEnd = meanParam(recs.map((r) => winnerOf(r).megacreditProduction), 'the winner\'s M€ production in the end state', SRC_SUMMARY);
  out.winnerTrAtEnd = meanParam(recs.map((r) => winnerOf(r).tr), 'the winner\'s terraform rating in the end state', SRC_SUMMARY);
  out.vpParts = {};
  for (const part of ['terraformRating', 'milestones', 'awards', 'greenery', 'city', 'victoryPoints']) {
    out.vpParts[part] = {
      winner: meanParam(recs.map((r) => winnerOf(r).vpParts[part]), `the winner's VP from ${part}`, SRC_SUMMARY),
      others: meanParam(recs.flatMap((r) => r.summary.players.filter((p) => p.rank !== 1).map((p) => p.vpParts[part])), `every other player's VP from ${part}`, SRC_SUMMARY),
    };
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// The Claude seat's transcripts: draft packs, purchases

/** Tool results and Bash commands of a stream-json transcript, in order: [{kind: 'result'|'command', main, text}]. */
export function transcriptEvents(file) {
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let o;
    try { o = JSON.parse(line); } catch { continue; }
    const content = o.message?.content;
    if (!Array.isArray(content)) continue;
    const main = !o.parent_tool_use_id;
    for (const c of content) {
      if (o.type === 'assistant' && c.type === 'tool_use' && c.name === 'Bash') out.push({kind: 'command', main, text: String(c.input?.command || '')});
      if (o.type === 'user' && c.type === 'tool_result') {
        out.push({kind: 'result', main, text: typeof c.content === 'string' ? c.content : (c.content || []).map((x) => x.text || '').join('\n')});
      }
    }
  }
  return out;
}
const subset = (a, b) => a.every((x) => b.includes(x));
/**
 * The drafts a seat went through, from its transcript events. A draft is the packs it was shown in one generation
 * ("Select a card to keep and pass the rest to <colour>", then the cards) and the purchase prompt that closes it
 * ("Select card(s) to buy", which lists the 4 cards it drafted). The seat reads output through head and tail and
 * its subagents see the same prompts again, so a pack can appear cut short or repeated: observations that are
 * subsets of one another are one pack and the largest is kept. The card bought are the names of the first
 * `pick "A" "B"` command on the main thread after the purchase prompt whose names are all in it.
 * Returns {initial: [names] | null, drafts: [{packs: [{cards, to}], purchase, bought, genMarker}], shownNet: {card: net}}.
 */
export function parseDrafts(events) {
  const drafts = [];
  let cur = null, initial = null, awaiting = null, lastGen = null;
  const shownNet = {}; // card -> the net the driver printed for the seat when it showed the card in a pack, where it did
  const merge = (old, cards) => (!old || subset(old, cards) ? cards : old);
  for (const e of events) {
    if (e.kind === 'command') {
      if (!e.main || !awaiting || awaiting.bought) continue;
      for (const m of e.text.matchAll(/\bpick((?:[ \t]+"[^"\n]+")*)/g)) {
        const names = [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
        if (subset(names, awaiting.purchase) && (names.length > 0 || /^pick\s*(2>&1|\||;|$)/.test(e.text.slice(m.index)))) { awaiting.bought = names; break; }
      }
      continue;
    }
    const lines = e.text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const gen = lines[i].match(/^GEN (\d+) /);
      if (gen) lastGen = Number(gen[1]);
      const p = lines[i].match(/<card> "([^"]+)" pick \d+-\d+/);
      if (!p) continue;
      // Card lines are "  - Name $cost ...". Since 2026-12-23 the driver also prints a "MODEL ..." line under the
      // prompt and a "» us +6 (worth ...)" line under each card: the model's net in the seat's own context.
      const cards = [];
      for (let j = i + 1; j < lines.length; j++) {
        if (/^\s+- /.test(lines[j])) cards.push(lines[j].trim().slice(2).split(' $')[0].trim());
        else if (/^\s+» /.test(lines[j])) {
          const us = lines[j].match(/» us ([+-]?\d+)/);
          if (us && cards.length) shownNet[cards[cards.length - 1]] = Number(us[1]);
        } else if (!/^\s+(MODEL |\(no model lines)/.test(lines[j])) break;
      }
      if (cards.length === 0) continue;
      const pass = p[1].match(/^Select a card to keep and pass the rest to (\w+)$/);
      if (pass) {
        if (cur && cur.purchase && cur.packs.some((k) => subset(cards, k.cards))) continue; // a late repeat of a pack from the draft just closed
        const same = cur && !cur.purchase ? cur.packs.find((k) => subset(cards, k.cards) || subset(k.cards, cards)) : null;
        if (same) { same.cards = merge(same.cards, cards); continue; }
        // A new draft starts after a purchase prompt, or when a 4th distinct pack shows up (the purchase prompt was never seen).
        if (!cur || cur.purchase || cur.packs.length >= 3) {
          cur = {packs: [], purchase: null, bought: null, genMarker: lastGen};
          drafts.push(cur);
          awaiting = null;
        }
        cur.packs.push({cards, to: pass[1]});
      } else if (p[1] === 'Select card(s) to buy') {
        if (!cur) continue;
        cur.purchase = merge(cur.purchase, cards);
        awaiting = cur;
      } else if (p[1] === 'Select initial cards to buy') initial = merge(initial, cards);
    }
  }
  return {initial, drafts, shownNet};
}
/** A draft is complete when it shows packs of 4, 3 and 2, a purchase of 4, and exactly one card of each pack
 * among the 4. Adds `picks` (one per pack) and `last` (the 4th card, which arrived unchosen). */
export function completeDraft(d) {
  if (!d.purchase || d.purchase.length !== 4 || d.packs.length !== 3 || d.packs.some((k, i) => k.cards.length !== 4 - i)) return null;
  const picks = d.packs.map((k) => k.cards.filter((c) => d.purchase.includes(c)));
  if (picks.some((x) => x.length !== 1)) return null;
  const last = d.purchase.filter((c) => !picks.flat().includes(c));
  return last.length === 1 ? {...d, picks: picks.flat(), last: last[0]} : null;
}

const netCache = new Map();
/** The model's net worth (value minus cost to buy and play) of a card for a typical player in that generation. */
export function neutralNet(name, generation, players) {
  const key = `${name}|${generation}|${players}`;
  if (!netCache.has(key)) {
    let net = null;
    try { net = DB[name] ? V.valueCard(name, V.neutralContext({generation, players})).net : null; } catch { net = null; }
    netCache.set(key, Number.isFinite(net) ? net : null);
  }
  return netCache.get(key);
}
function mulberry32(a) {
  return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
}
const refCache = new Map();
/**
 * What a pack would look like at each pick position if the deck were dealt at random, for one generation:
 *   mean        the deck's mean net (what a pack holds if upstream players pick blind to the model)
 *   highCut     the 75th percentile of the deck's nets: a card at or above it is "high"
 *   greedy[k]   mean net, and share of high cards, of what is left of 4 random cards after the k best by the
 *               model are taken, k = 0..3 (what a pack holds if every upstream player takes the model's best)
 * Monte Carlo with a fixed seed, so reruns give the same numbers.
 */
export function packReference(deck, generation, players, samples = 20000) {
  const key = `${deck.length}|${generation}|${players}`;
  if (refCache.has(key)) return refCache.get(key);
  const nets = deck.map((c) => neutralNet(c.name, generation, players)).filter((x) => x !== null).sort((a, b) => a - b);
  const highCut = quantile(nets, 0.75);
  const rnd = mulberry32(20261224 + generation * 31 + players);
  const acc = [0, 1, 2, 3].map(() => ({net: 0, high: 0}));
  for (let s = 0; s < samples; s++) {
    const pick = new Set();
    while (pick.size < 4) pick.add(Math.floor(rnd() * nets.length));
    const four = [...pick].map((i) => nets[i]).sort((a, b) => b - a);
    for (let k = 0; k < 4; k++) {
      const rest = four.slice(k);
      acc[k].net += sum(rest) / rest.length;
      acc[k].high += rest.filter((x) => x >= highCut).length / rest.length;
    }
  }
  const ref = {mean: sum(nets) / nets.length, highCut, greedy: acc.map((a) => ({net: a.net / samples, high: a.high / samples}))};
  refCache.set(key, ref);
  return ref;
}

/** Reads every seat transcript under gamesDir and pairs it with its league record by game name. */
export function readSeats(gamesDir, recs) {
  const seats = [];
  if (!fs.existsSync(gamesDir)) return seats;
  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  for (const dir of fs.readdirSync(gamesDir).sort()) {
    const logs = path.join(gamesDir, dir, 'logs');
    if (!fs.existsSync(logs)) continue;
    const rec = recs.find((r) => slug(r.summary.name) === dir);
    const files = fs.readdirSync(logs).filter((f) => /^run-\d+\.jsonl$/.test(f)).sort();
    if (!rec || files.length === 0) continue;
    const seat = rec.summary.players.find((p) => p.claudeModel);
    if (!seat) continue;
    const parsed = parseDrafts(files.flatMap((f) => transcriptEvents(path.join(logs, f))));
    seats.push({slug: dir, rec, color: seat.color, ...parsed});
  }
  return seats;
}

/** Everything sections 3 and 4 need, per seat-generation: the complete drafts with their generation, the seat's
 * upstream players and what was bought and played. */
function seatDrafts(seats) {
  const out = [];
  const checks = {seats: seats.length, drafts: 0, complete: 0, incomplete: [], generationMarkerDisagrees: [], passDirectionDisagrees: [], boughtCountDisagrees: [], boughtUnknown: []};
  for (const s of seats) {
    const order = s.rec.final.players.map((p) => p.color);
    const me = order.indexOf(s.color), n = order.length;
    const plays = playsOf(s.rec);
    const mine = plays.filter((p) => p.color === s.color);
    const boughtLog = {};
    s.rec.log.forEach((lines, gi) => {
      for (const m of lines) {
        if (m.data?.[0]?.value !== s.color || boughtLog[gi + 1] !== undefined) continue;
        if (m.message === '${0} bought no cards') boughtLog[gi + 1] = 0;
        if (m.message === '${0} ${1} ${2} card(s)' && m.data[1].value === 'bought') boughtLog[gi + 1] = Number(m.data[2].value);
      }
    });
    s.drafts.forEach((d, i) => {
      const gen = i + 2; // generation 1 has no draft, and every later generation has exactly one
      checks.drafts++;
      const c = completeDraft(d);
      if (!c) { checks.incomplete.push(`${s.slug} generation ${gen}: packs ${d.packs.map((k) => k.cards.length).join(',')} purchase ${d.purchase ? d.purchase.length : 'none'}`); return; }
      checks.complete++;
      // The last "GEN n" line printed before the first pack is the generation's own or, as often, the one before.
      if (d.genMarker !== null && d.genMarker !== gen && d.genMarker !== gen - 1) checks.generationMarkerDisagrees.push(`${s.slug} draft ${i + 1} (generation ${gen}): the driver last printed GEN ${d.genMarker}`);
      const after = gen % 2 === 0; // Draft.ts passDirection
      const to = order[(me + (after ? 1 : -1) + n) % n];
      if (d.packs.some((k) => k.to !== to)) checks.passDirectionDisagrees.push(`${s.slug} generation ${gen}: prompt says ${d.packs[0].to}, seating says ${to}`);
      // The pack at position k (1-based) passed through the k-1 players upstream, nearest last.
      const upstream = (k) => Array.from({length: k - 1}, (_, j) => order[(me + (after ? -1 : 1) * (j + 1) + n * 4) % n]);
      if (c.bought === null) checks.boughtUnknown.push(`${s.slug} generation ${gen}`);
      else if (boughtLog[gen] !== undefined && boughtLog[gen] !== c.bought.length) checks.boughtCountDisagrees.push(`${s.slug} generation ${gen}: command ${c.bought.length}, log ${boughtLog[gen]}`);
      const before = plays.filter((p) => p.gen < gen);
      out.push({slug: s.slug, game: s.rec.summary.id, players: n, gen, length: s.rec.summary.generations, shownNet: s.shownNet || {},
        packs: [...c.packs.map((k) => k.cards), [c.last]], picks: c.picks, last: c.last, drafted: c.purchase, bought: c.bought, boughtLog: boughtLog[gen] ?? null,
        played: c.purchase.filter((x) => mine.some((p) => p.card === x)),
        playedGen: Object.fromEntries(c.purchase.map((x) => [x, mine.find((p) => p.card === x)?.gen ?? null])),
        upstream: [1, 2, 3, 4].map(upstream), tableauBefore: Object.fromEntries(order.map((col) => [col, before.filter((p) => p.color === col).map((p) => p.card)]))});
    });
  }
  return {drafts: out, checks};
}

// --- 3. depletion ----------------------------------------------------------------------------------------------------

function depletion(drafts, deck, payoff) {
  const src = 'the Claude seat\'s transcripts: every draft pack it was shown, and the purchase prompt for the 4th card';
  const positions = [1, 2, 3, 4].map((k) => {
    const packs = drafts.map((d) => ({cards: d.packs[k - 1], ref: packReference(deck, d.gen, d.players), d}));
    const netOf = (p) => p.cards.map((c) => neutralNet(c, p.d.gen, p.d.players)).filter((x) => x !== null);
    const mean = (xs) => sum(xs) / xs.length;
    const obs = packs.map((p) => mean(netOf(p)));
    const deckMean = mean(packs.map((p) => p.ref.mean)), greedy = mean(packs.map((p) => p.ref.greedy[k - 1].net));
    const cards = packs.flatMap((p) => p.cards.map((c) => ({c, high: (neutralNet(c, p.d.gen, p.d.players) ?? -Infinity) >= p.ref.highCut})));
    const net = meanParam(obs, `mean model net (value.js valueCard, neutral context for the generation and player count) of the cards in the pack at pick ${k}, one value per pack`, src);
    const excess = meanParam(packs.map((p, i) => obs[i] - p.ref.mean), 'pack mean minus the deck mean for the same generation', src);
    return {
      position: k, cardsInPack: 5 - k, upstreamPicks: k - 1, packs: packs.length, cards: cards.length,
      net, excessOverDeck: excess,
      reference: {deckMean: r2(deckMean), ifUpstreamTakesModelBest: r2(greedy),
        how: 'rule: the deck mean is what a pack holds when upstream picks ignore the model; the other figure is what is left of 4 random cards after the ' + (k - 1) + ' best by the model are taken (Monte Carlo, fixed seed), both averaged over the generations of the observed packs'},
      // 0: as rich as the deck; 1: as poor as if every upstream player had taken the model's favourite.
      depletionIndex: k === 1 ? null : {value: r2((deckMean - net.value) / (deckMean - greedy)), n: packs.length,
        interval: net.interval ? [r2((deckMean - net.interval[1]) / (deckMean - greedy)), r2((deckMean - net.interval[0]) / (deckMean - greedy))] : null,
        how: '(deck mean - observed mean net) / (deck mean - mean net if upstream always took the model\'s best)', source: src},
      highShare: shareParam(cards.filter((x) => x.high).length, cards.length, 'cards whose model net is in the top quarter of the deck for that generation (0.25 in an undepleted pack)', src,
        {ifUpstreamTakesModelBest: r3(mean(packs.map((p) => p.ref.greedy[k - 1].high)))}),
      tagShare: Object.fromEntries(TAGS.map((t) => {
        const share = deck.filter((c) => carries(c, t)).length / deck.length;
        const kk = cards.filter((x) => DB[x.c] && carries(DB[x.c], t)).length;
        return [t, {...shareParam(kk, cards.length, `cards at pick ${k} that carry the tag`, src), deckShare: r3(share), ratio: r2(kk / cards.length / share)}];
      })),
    };
  });
  // Positions 2 to 4 pooled, per tag: the "after others have picked" share against the deck's.
  const later = drafts.flatMap((d) => [1, 2, 3].flatMap((i) => d.packs[i]));
  const laterTags = Object.fromEntries(TAGS.map((t) => {
    const share = deck.filter((c) => carries(c, t)).length / deck.length;
    const k = later.filter((c) => DB[c] && carries(DB[c], t)).length;
    const p = shareParam(k, later.length, 'cards in the packs at picks 2, 3 and 4 that carry the tag', src);
    return [t, {...p, deckShare: r3(share), expected: r2(later.length * share), ratio: r2(k / later.length / share), ratioInterval: p.interval ? p.interval.map((x) => r2(x / share)) : null,
      prior: {value: 1, basis: 'rule: no depletion, the deck share'},
      // (seen + K) / (expected + K): a ratio pulled toward 1 with the weight of K expected cards. K = 10 is a choice.
      shrunkRatio: r2((k + SHRINK_CARDS) / (later.length * share + SHRINK_CARDS))}];
  }));
  // Does a pack that passed through a player whose tableau already pays for a tag arrive with fewer cards of it?
  const cell = () => ({cards: 0, hits: 0, expected: 0});
  const exposure = {pooled: {exposed: cell(), unexposed: cell()}, byTag: Object.fromEntries(TAGS.map((t) => [t, {exposed: cell(), unexposed: cell()}]))};
  for (const d of drafts) for (const k of [2, 3, 4]) {
    for (const t of TAGS) {
      const share = deck.filter((c) => carries(c, t)).length / deck.length;
      const exposed = d.upstream[k - 1].some((col) => d.tableauBefore[col].some((c) => payoff[t][c]));
      for (const g of [exposure.pooled, exposure.byTag[t]]) {
        const c = g[exposed ? 'exposed' : 'unexposed'];
        c.cards += d.packs[k - 1].length;
        c.hits += d.packs[k - 1].filter((x) => DB[x] && carries(DB[x], t)).length;
        c.expected += d.packs[k - 1].length * share;
      }
    }
  }
  // exposed over unexposed, with an interval from Poisson counts: exp(log r +/- 1.96 sqrt(1/hits_a + 1/hits_b)).
  const e = exposure.pooled.exposed, u = exposure.pooled.unexposed;
  const rr = e.hits && u.hits ? (e.hits / e.expected) / (u.hits / u.expected) : null;
  const rrSe = rr === null ? null : Math.sqrt(1 / e.hits + 1 / u.hits);
  const finish = (g) => Object.fromEntries(Object.entries(g).map(([k, c]) => [k, {cards: c.cards, hits: c.hits, expected: r2(c.expected), ratio: c.expected ? r2(c.hits / c.expected) : null}]));
  return {
    positions, laterPicksTagShare: laterTags,
    upstreamPayoff: {
      pooled: finish(exposure.pooled),
      ratioOfRatios: {value: r2(rr), n: e.hits + u.hits, interval: rr === null ? null : [r2(rr * Math.exp(-1.96 * rrSe)), r2(rr * Math.exp(1.96 * rrSe))],
        how: 'tag rate in exposed packs over tag rate in unexposed packs, each relative to the deck share; the interval treats card-tag pairs as independent Poisson counts, which overstates the precision', source: src},
      byTag: Object.fromEntries(TAGS.map((t) => [t, finish(exposure.byTag[t])])),
      how: 'for every pack at picks 2 to 4 and every tag: exposed when a player the pack passed through held, before that generation, a card or corporation that pays per that tag; ' +
        'hits are the pack\'s cards carrying the tag, expected is cards x the tag\'s deck share. Pooled over the 12 tags (a card-tag pair is the unit, so one pack is counted 12 times)',
      source: `${src}; league log for each upstream player's tableau before the generation`,
    },
  };
}

// --- 4. the seat's funnel ----------------------------------------------------------------------------------------------

function funnel(seats, drafts) {
  const src = 'the Claude seat\'s transcripts (packs, purchase prompt, the pick command that bought) and the league log (cards it played)';
  const gens = [...new Set(drafts.map((d) => d.gen))].sort((a, b) => a - b);
  const row = (ds) => {
    const known = ds.filter((d) => d.bought !== null);
    return {seatGenerations: ds.length, shown: sum(ds.map((d) => d.packs.flat().length)), drafted: sum(ds.map((d) => d.drafted.length)),
      bought: sum(known.map((d) => d.bought.length)), boughtKnownFor: known.length,
      boughtAndPlayed: sum(known.map((d) => d.bought.filter((c) => d.played.includes(c)).length))};
  };
  const total = row(drafts);
  const known = drafts.filter((d) => d.bought !== null);
  const picks = drafts.flatMap((d) => d.picks.map((c, i) => {
    const nets = d.packs[i].map((x) => ({x, net: neutralNet(x, d.gen, d.players)})).filter((o) => o.net !== null).sort((a, b) => b.net - a.net);
    const mine = nets.find((o) => o.x === c);
    return mine ? {position: i + 1, regret: nets[0].net - mine.net, top: nets[0].x === c, rank: 1 + nets.findIndex((o) => o.x === c), net: mine.net,
      bought: d.bought ? d.bought.includes(c) : null, played: d.played.includes(c)} : null;
  })).filter(Boolean);
  const initial = seats.filter((s) => s.initial && s.initial.length === 10).map((s) => {
    const mine = playsOf(s.rec).filter((p) => p.color === s.color).map((p) => p.card);
    const keptLine = s.rec.log[0].find((m) => m.message === '${0} kept ${1} project cards' && m.data[0].value === s.color);
    return {slug: s.slug, shown: 10, kept: keptLine ? Number(keptLine.data[1].value) : null, played: s.initial.filter((c) => mine.includes(c)).length};
  });
  return {
    total, byGeneration: Object.fromEntries(gens.map((g) => [g, row(drafts.filter((d) => d.gen === g))])),
    bySeat: Object.fromEntries([...new Set(drafts.map((d) => d.slug))].map((s) => [s, row(drafts.filter((d) => d.slug === s))])),
    boughtOfDrafted: shareParam(total.bought, 4 * total.boughtKnownFor, 'cards bought over cards drafted, generations 2 on', src),
    playedOfBought: shareParam(total.boughtAndPlayed, total.bought, 'cards bought in research that the seat went on to play, over cards bought', src),
    playedOfShown: shareParam(total.boughtAndPlayed, sum(known.map((d) => d.packs.flat().length)), 'cards played over cards shown', src),
    megacreditsOnCardsNeverPlayed: meanParam(Object.values(Object.groupBy(known, (d) => d.slug)).map((ds) => CARD_COST * sum(ds.map((d) => d.bought.filter((c) => !d.played.includes(c)).length))),
      'M€ per game spent buying drafted cards that were never played (3 each)', src),
    generationsHeldBeforePlay: meanParam(known.flatMap((d) => d.bought.filter((c) => d.played.includes(c)).map((c) => d.playedGen[c] - d.gen)), 'generation played minus generation bought', src),
    initial: {seats: initial, keptOfShown: shareParam(sum(initial.map((x) => x.kept || 0)), 10 * initial.length, 'cards kept of the opening 10', src),
      playedOfShown: shareParam(sum(initial.map((x) => x.played)), 10 * initial.length, 'opening cards the seat went on to play, over the 10 shown', src)},
    pickRegret: {
      ...meanParam(picks.map((p) => p.regret), 'model net (neutral context: a typical player, not the seat\'s own tableau) of the best card in the pack minus that of the card the seat took; ' +
        '0 when it took the model\'s best. These games were played before the model existed, so the seat never saw these numbers', src),
      tookModelBest: shareParam(picks.filter((p) => p.top).length, picks.length, 'picks that were the pack\'s best card by the model', src),
      byPosition: Object.fromEntries([1, 2, 3].map((k) => {
        const xs = picks.filter((p) => p.position === k);
        return [k, {...meanParam(xs.map((p) => p.regret), `the same at pick ${k} (${5 - k} cards to choose from)`, src),
          tookModelBest: shareParam(xs.filter((p) => p.top).length, xs.length, 'picks that were the model\'s best', src), chance: r3(1 / (5 - k))}];
      })),
      asShown: meanParam(drafts.flatMap((d) => d.picks.map((c, i) => {
        const nets = d.packs[i].map((x) => d.shownNet[x]);
        return nets.every((x) => Number.isFinite(x)) ? Math.max(...nets) - d.shownNet[c] : null;
      })).filter((x) => x !== null), 'the same with the net the driver printed beside each card when the seat chose (its own context); only transcripts made since the driver prints it have this', src),
      netOfPicks: meanParam(picks.map((p) => p.net), 'model net of the cards the seat picked', src),
      netOfPicksBought: meanParam(picks.filter((p) => p.bought).map((p) => p.net), 'model net of picks it then bought', src),
      netOfPicksNotBought: meanParam(picks.filter((p) => p.bought === false).map((p) => p.net), 'model net of picks it then did not buy', src),
    },
    shownPerGenerationByTag: Object.fromEntries(TAGS.map((t) => [t, meanParam(drafts.map((d) => d.packs.flat().filter((c) => DB[c] && carries(DB[c], t)).length),
      'cards carrying the tag among the 10 the seat was shown in one generation', src)])),
  };
}

// --- TR and production per generation, through the ledger's reconstruction if it is there ---------------------------------

async function winnerTrack(recs) {
  // The record holds VP per generation but neither TR nor production per generation. claude-lab/ledger/lib.mjs
  // (another piece of this sprint) rebuilds both from the log; its play blocks carry the player's position just
  // before each card. Used here only if it loads and its end-of-game TR agrees with the record.
  let lib;
  try { lib = await import(pathToFileURL(path.join(HERE, '..', 'ledger', 'lib.mjs')).href); } catch (e) { return {available: false, why: `ledger/lib.mjs did not load: ${String(e.message || e).split('\n')[0]}`}; }
  if (typeof lib.parseGame !== 'function') return {available: false, why: 'ledger/lib.mjs has no parseGame'};
  const rows = [];
  let agree = 0, checked = 0;
  for (const rec of recs) {
    let g;
    try { g = lib.parseGame(rec); } catch (e) { return {available: false, why: `parseGame threw on ${rec.summary.id}: ${String(e.message || e).split('\n')[0]}`}; }
    for (const p of rec.summary.players) {
      checked++;
      if (g.players?.[p.color]?.tr === p.tr) agree++;
    }
    const w = winnerOf(rec);
    const blocks = (g.blocks || []).filter((b) => b.kind === 'play' && b.player === w.color && b.snap);
    for (let gen = 2; gen <= rec.summary.generations; gen++) {
      // The winner's position just before their first card of generation `gen`: TR and production as generation gen-1 left them
      // (anything gained in `gen` before that card is included, which is small but not nothing).
      const first = blocks.find((b) => b.gen === gen);
      if (first) rows.push({game: rec.summary.id, players: playerCount(rec), endOfGeneration: gen - 1, beforeEnd: rec.summary.generations - (gen - 1), tr: first.snap.tr, megacreditProduction: first.snap.prod?.megacredits ?? null});
    }
    rows.push({game: rec.summary.id, players: playerCount(rec), endOfGeneration: rec.summary.generations, beforeEnd: 0, tr: w.tr, megacreditProduction: w.megacreditProduction});
  }
  const src = 'derived: claude-lab/ledger/lib.mjs parseGame (a reconstruction from the log, not a recorded field); the final generation is the recorded end state';
  const by = (key) => Object.fromEntries([...new Set(rows.map((r) => r[key]))].sort((a, b) => a - b).map((k) => {
    const xs = rows.filter((r) => r[key] === k);
    return [k, {tr: meanParam(xs.map((r) => r.tr), 'the winner\'s TR just before their first card of the next generation', src),
      megacreditProduction: meanParam(xs.map((r) => r.megacreditProduction).filter((x) => x !== null), 'the winner\'s M€ production then', src)}];
  }));
  return {available: true, endTrAgrees: `${agree}/${checked}`, byGeneration: by('endOfGeneration'), byGenerationsBeforeEnd: by('beforeEnd')};
}

// ---------------------------------------------------------------------------------------------------------------
// Assembly

export async function buildPriors({league = path.join(LAB, 'league-copy'), games = path.join(LAB, 'games')} = {}) {
  const recs = readLeague(league);
  const expansions = recs[recs.length - 1].summary.expansions;
  const sameExpansions = recs.every((r) => [...r.summary.expansions].sort().join() === [...expansions].sort().join());
  const deck = deckFor(expansions);
  const payoff = payoffCards();
  const rows = playerRows(recs, payoff);
  const seats = readSeats(games, recs);
  const sd = seatDrafts(seats);
  const tagRebuild = {agree: 0, of: 0};
  for (const r of rows) for (const t of TAGS) { tagRebuild.of++; if ((r.rebuilt[t] || 0) === r.tags[t]) tagRebuild.agree++; }
  const deckChecks = recs.map((r) => {
    const tableau = sum(r.final.players.map((p) => p.tableau.filter((c) => DB[c.name] && PROJECT.has(DB[c.name].type)).length));
    return {game: r.summary.id, date: r.summary.createdAt.slice(0, 10), accountedFor: r.final.game.deckSize + r.final.game.discardPileSize + tableau + sum(r.final.players.map((p) => p.cardsInHandNbr))};
  });
  // What a seat should expect to be shown: the first pack at the deck rate, the other 6 cards at the shrunk depletion ratio.
  const perTag = supply(deck);
  const dep = depletion(sd.drafts, deck, payoff);
  for (const t of TAGS) {
    const share = perTag[t].cards / deck.length;
    perTag[t].shownPerGenerationExpected = {value: r2(DRAFT.dealt * share + (DRAFT.seenPerGeneration - DRAFT.dealt) * share * dep.laterPicksTagShare[t].shrunkRatio), n: dep.laterPicksTagShare[t].n,
      how: 'derived: 4 cards at the deck share plus 6 cards at the deck share times the shrunk depletion ratio of picks 2 to 4', source: 'card data; the Claude seat\'s packs for the ratio'};
  }
  return {
    meta: {
      asOf: recs.map((r) => r.summary.endedAt).sort().pop(),
      games: recs.length, playerGames: rows.length,
      gamesByPlayers: {4: recs.filter((r) => playerCount(r) === 4).length, 5: recs.filter((r) => playerCount(r) === 5).length},
      gameIds: recs.map((r) => r.summary.id),
      expansions, sameExpansionsInEveryGame: sameExpansions,
      deckSize: deck.length, draft: DRAFT,
      seatTranscripts: seats.map((s) => s.slug),
      shrinkage: 'shrunk = (n x value + 10 x prior) / (n + 10). The 10 is a choice made when this file was written, not a measurement; tune or replace it.',
      checks: {
        deckSize: {fromCardData: deck.length, accountedForAtGameEnd: deckChecks,
          note: '398 in the games before 2026-12-08, when Floyd Continuum and New Holland were still promo cards; they have since moved to a module that is off.'},
        tagCountsRebuiltFromPlays: `${tagRebuild.agree}/${tagRebuild.of} player-tag counts agree with the end state`,
        seatDrafts: sd.checks,
      },
    },
    payoffCards: payoff,
    tagsAtEnd: tagsAtEnd(recs, rows, payoff, deck),
    supply: {perTag, representation: representation(recs, deck)},
    depletion: dep,
    funnel: funnel(seats, sd.drafts),
    timing: {tracks: trackTiming(recs, deck), claims: claimTiming(recs)},
    par: {vp: par(recs), winnerTrAndProduction: await winnerTrack(recs)},
    costs: costs(recs),
    lastGeneration: lastGenerationParams(recs),
    table: tableConstants(recs, rows),
  };
}

/** JSON with one line per leaf record: objects holding only scalars and flat arrays are not spread over lines. */
export function stringifyCompact(value, indent = '') {
  const flat = (v) => v === null || typeof v !== 'object' || (Array.isArray(v) ? v.every((x) => x === null || typeof x !== 'object') : false);
  if (flat(value)) return JSON.stringify(value);
  const inner = indent + ' ';
  if (Array.isArray(value)) {
    if (value.every((x) => flat(x) || Object.values(x).every(flat))) return `[\n${value.map((x) => inner + JSON.stringify(x)).join(',\n')}\n${indent}]`;
    return `[\n${value.map((x) => inner + stringifyCompact(x, inner)).join(',\n')}\n${indent}]`;
  }
  const entries = Object.entries(value).filter(([, v]) => v !== undefined);
  if (entries.every(([, v]) => flat(v) || (!Array.isArray(v) && Object.values(v).every(flat))) && 'n' in value) return JSON.stringify(value);
  return `{\n${entries.map(([k, v]) => `${inner}${JSON.stringify(k)}: ${stringifyCompact(v, inner)}`).join(',\n')}\n${indent}}`;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : fallback; };
  const started = Date.now();
  const priors = await buildPriors({league: arg('league', path.join(LAB, 'league-copy')), games: arg('games', path.join(LAB, 'games'))});
  const out = arg('out', HERE);
  fs.writeFileSync(path.join(out, 'priors.json'), stringifyCompact(priors) + '\n');
  const {renderMarkdown} = await import('./render.mjs');
  fs.writeFileSync(path.join(out, 'PRIORS.md'), renderMarkdown(priors));
  const {tagsChart, depletionChart} = await import('./charts.mjs');
  fs.writeFileSync(path.join(out, 'tags-at-end.svg'), tagsChart(priors));
  fs.writeFileSync(path.join(out, 'depletion-by-tag.svg'), depletionChart(priors));
  console.log(`priors.json, PRIORS.md and two figures written to ${out}: ${priors.meta.games} games, ${priors.meta.playerGames} player-games, ` +
    `${priors.meta.checks.seatDrafts.complete}/${priors.meta.checks.seatDrafts.drafts} seat drafts complete, ${Date.now() - started} ms`);
}
