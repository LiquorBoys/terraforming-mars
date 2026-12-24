#!/usr/bin/env node
// Writes references/playbook.md, the file the seat reads at its start gate, from references/playbook.json, which
// is the source of truth. Also holds what playbook-update.mjs shares with it: the ledger arithmetic and the checks.
//
//   node tools/render-playbook.mjs            write playbook.md
//   node tools/render-playbook.mjs --check    exit 1 if playbook.json is invalid or playbook.md is not what it renders
//   options: --playbook <playbook.json>  --out <playbook.md>
//
// The playbook is a list of principles. Each says when it applies, what to do, why (in arithmetic), which driver
// command or guard already checks it, and carries the evidence from audited games; its ledger is computed from that
// evidence and from nothing else. The seat never edits either file: it writes report.md after a game, an auditor
// checks that against the game log, and playbook-update.mjs applies the audit.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REFS = path.join(HERE, '..', 'claude-skill', 'terraforming-mars', 'references');
export const JSON_PATH = path.join(REFS, 'playbook.json');
export const MD_PATH = path.join(REFS, 'playbook.md');

/** The moments of a game the seat reads the playbook by, in order: [key, heading]. */
export const MOMENTS = [
  ['opening', 'Opening'],
  ['draft', 'Draft'],
  ['purchase', 'Purchase'],
  ['action', 'Action phase'],
  ['awards', 'Awards and milestones'],
  ['endgame', 'Last two generations'],
];
export const STATUSES = ['active', 'trial', 'retired'];
/** The seat reads the whole file at the start of every game, so its length is a cost paid every game. */
export const MAX_LINES = 70;
/** A player, game or spectator id as the game server writes them. Nothing that is published may carry one. */
export const ID_PATTERN = /\b[pgs][0-9a-f]{10,40}\b/;

const round1 = (n) => Math.round(n * 10) / 10 + 0; // + 0 turns -0 into 0
export const gameKey = (e) => `${e.date} ${e.game}`;

/**
 * The ledger of one principle, from its evidence.
 *
 * Each evidence entry is one moment in one audited game at which the principle applied. Its `vp` is the auditor's
 * estimate of what following the principle was worth there, in VP: positive when following it gained (or not
 * following it lost) that much, negative when following it cost. `null` means the auditor gave no estimate.
 *
 * applied        entries
 * followed       entries where the seat did what the principle says
 * vpFollowed     sum of vp over the followed entries: what following it earned
 * vpNotFollowed  minus the sum of vp over the others: what not following it cost (negative when it cost)
 * value          vpFollowed - vpNotFollowed = the sum of vp over all entries: the evidence that it is worth following
 * games          distinct audited games among the entries
 * unpriced       entries with no estimate
 * relative       of the VP counted above, the part that is VP a rival gained rather than VP the seat lost
 *                (entries with vpBasis "relative"). Whether a rival's gain counts as our loss depends on whether we
 *                are racing that rival, so the ledger says how much of its total rests on it.
 */
export function ledgerOf(evidence = []) {
  const sum = (xs) => xs.reduce((s, e) => s + (e.vp ?? 0), 0);
  const yes = evidence.filter((e) => e.followed), no = evidence.filter((e) => !e.followed);
  return {
    applied: evidence.length,
    followed: yes.length,
    vpFollowed: round1(sum(yes)),
    vpNotFollowed: round1(-sum(no)),
    value: round1(sum(evidence)),
    games: new Set(evidence.map(gameKey)).size,
    unpriced: evidence.filter((e) => e.vp == null).length,
    relative: round1(evidence.filter((e) => e.vpBasis === 'relative').reduce((s, e) => s + Math.abs(e.vp ?? 0), 0)),
  };
}

const signed = (n) => (n > 0 ? '+' : n < 0 ? '-' : '') + String(Math.abs(n));

/** The ledger as the seat reads it, e.g. `[applied 5, followed 2: +9 VP when followed, -14 when not; 1 not estimated]`. */
export function ledgerText(l) {
  if (!l.applied) return '[no audited case yet]';
  const head = `applied ${l.applied}, followed ${l.followed}`;
  if (l.unpriced === l.applied) return `[${head}: VP not estimated]`;
  const parts = [];
  if (l.followed > 0) parts.push(`${signed(l.vpFollowed)} VP when followed`);
  if (l.applied > l.followed) parts.push(`${signed(l.vpNotFollowed)}${parts.length ? '' : ' VP'} when not`);
  const notes = [];
  if (l.relative) notes.push(`${l.relative} of it VP rivals gained, not VP we lost`);
  if (l.unpriced) notes.push(`${l.unpriced} not estimated`);
  return `[${head}: ${[parts.join(', '), ...notes].join('; ')}]`;
}

/**
 * Replaces `{name}` in a principle's text with the value of the number of that name.
 * A principle names each number it depends on once, in `numbers`, with where it comes from; the prose only refers
 * to it, so the number can later be read from a parameters file without touching the prose.
 */
export function fill(text, numbers = []) {
  return String(text).replace(/\{([A-Za-z][A-Za-z0-9]*)\}/g, (whole, name) => {
    const n = numbers.find((x) => x.name === name);
    if (!n) throw new Error(`the text refers to {${name}} but the principle's numbers do not define it`);
    return String(n.value);
  });
}

/** Returns every problem with a playbook, as sentences; an empty list means it is sound. */
export function problems(pb) {
  const out = [];
  const moments = MOMENTS.map(([k]) => k);
  if (!Array.isArray(pb?.principles)) return ['playbook.json has no "principles" list'];
  const seen = new Set();
  for (const p of pb.principles) {
    const at = `principle "${p.id}"`;
    if (!/^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(p.id ?? '')) out.push(`${at}: the id must be lower-case words joined by dashes`);
    if (seen.has(p.id)) out.push(`${at}: the id is used twice`);
    seen.add(p.id);
    if (!moments.includes(p.moment)) out.push(`${at}: moment "${p.moment}" is not one of ${moments.join(', ')}`);
    if (!STATUSES.includes(p.status)) out.push(`${at}: status "${p.status}" is not one of ${STATUSES.join(', ')}`);
    for (const k of ['when', 'do', 'why']) {
      if (typeof p[k] !== 'string' || !p[k].trim()) { out.push(`${at}: "${k}" is missing`); continue; }
      try { fill(p[k], p.numbers); } catch (e) { out.push(`${at}, "${k}": ${e.message}`); }
    }
    if (p.enforcedBy != null) { try { fill(p.enforcedBy, p.numbers); } catch (e) { out.push(`${at}, "enforcedBy": ${e.message}`); } }
    for (const n of p.numbers ?? []) {
      if (!n.name || n.value === undefined || !n.source) out.push(`${at}: every number needs a name, a value and a source (${JSON.stringify(n)})`);
    }
    if (p.driverText != null && !(Array.isArray(p.driverText) && p.driverText.every((x) => typeof x === 'string' && x))) out.push(`${at}: "driverText" must be a list of strings the driver prints`);
    if (p.status === 'retired' && !p.retiredReason) out.push(`${at}: a retired principle needs "retiredReason"`);
    for (const e of p.evidence ?? []) {
      const where = `${at}, evidence ${e.game ?? '?'} ${e.ref ?? ''}`.trim();
      if (!e.game || !/^\d{4}-\d{2}-\d{2}$/.test(e.date ?? '')) out.push(`${where}: needs the game's name and its date as YYYY-MM-DD`);
      if (typeof e.what !== 'string' || !e.what.trim()) out.push(`${where}: "what" is missing`);
      if (typeof e.followed !== 'boolean') out.push(`${where}: "followed" must be true or false`);
      if (e.vp != null && !Number.isFinite(e.vp)) out.push(`${where}: "vp" must be a number or null`);
      if (e.vpBasis != null && e.vpBasis !== 'relative') out.push(`${where}: "vpBasis" can only be "relative" (VP a rival gained) or absent (our own VP)`);
      if (ID_PATTERN.test(`${e.game} ${e.what}`)) out.push(`${where}: the text carries what looks like a player or game id; name the game by its name and date`);
    }
    const want = JSON.stringify(ledgerOf(p.evidence));
    if (JSON.stringify(p.ledger) !== want) out.push(`${at}: the stored ledger ${JSON.stringify(p.ledger)} is not what its evidence gives, ${want}`);
  }
  for (const r of pb.retired ?? []) {
    if (!r.id || !r.text || !r.reason) out.push(`retired entry ${JSON.stringify(r.id ?? r)}: needs an id, the old text and the reason it was retired`);
    if (seen.has(r.id)) out.push(`retired entry "${r.id}": the id is also a principle's`);
    seen.add(r.id);
  }
  const active = pb.principles.filter((p) => p.status === 'active').length, max = pb.thresholds?.maxActive;
  if (Number.isFinite(max) && active > max) out.push(`${active} active principles, over the limit of ${max} (thresholds.maxActive): retire or merge some`);
  return out;
}

const sentence = (s) => { const t = String(s).trim(); return /[.!?]$/.test(t) ? t : t + '.'; };
const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1);

/** One principle as one line of playbook.md. */
export function line(p, opts = {}) {
  const f = (s) => fill(s, p.numbers);
  const when = f(p.when).trim().replace(/[.:,;]$/, '');
  const head = `- **${p.id}**${opts.moment ? ` (${opts.moment})` : ''}: when ${lower(when)}, ${lower(sentence(f(p.do)))}`;
  const driver = p.enforcedBy ? ` Driver: ${sentence(f(p.enforcedBy))}` : ' Driver: nothing checks this.';
  return `${head} Why: ${sentence(f(p.why))}${driver} ${ledgerText(p.ledger ?? ledgerOf(p.evidence))}`;
}

/** playbook.md, as text. */
export function render(pb) {
  const by = (status) => pb.principles.filter((p) => p.status === status);
  const active = by('active'), trial = by('trial');
  const games = pb.games ?? [], last = games[games.length - 1];
  const L = [
    '# Playbook',
    '',
    '<!-- Generated from playbook.json by slack-bot/tools/render-playbook.mjs. Do not edit: not by hand, and not by the seat. -->',
    '',
    'Read this at the start gate. One line per principle: when it applies, what to do, why, and the driver command or',
    'guard that already checks it (run that command at that moment: that is how the principle is followed). The brackets',
    'are its ledger over the audited games: how often the situation came up, how often the seat did it, and the',
    "auditors' estimate of the VP that following it gained and that not following it lost. After the game you write",
    '`report.md`; you do not edit this file. An auditor checks the report against the game log and updates the ledger.',
    games.length ? `Ledger: ${games.length} audited games, the latest ${last.name} (${last.date}).` : 'Ledger: no audited games yet.',
  ];
  for (const [key, title] of MOMENTS) {
    const here = active.filter((p) => p.moment === key);
    if (!here.length) continue;
    L.push('', `## ${title}`, ...here.map((p) => line(p)));
  }
  if (trial.length) {
    const title = Object.fromEntries(MOMENTS);
    L.push('', '## On trial (one game so far, or not yet priced: follow them, they are being tested)');
    const order = MOMENTS.map(([k]) => k);
    for (const p of [...trial].sort((a, b) => order.indexOf(a.moment) - order.indexOf(b.moment))) L.push(line(p, {moment: lower(title[p.moment])}));
  }
  // Retired principles are not mentioned: the seat has no use for them, and a pointer would invite it to open the JSON.
  return L.join('\n') + '\n';
}

export const load = (file = JSON_PATH) => JSON.parse(fs.readFileSync(file, 'utf8'));
export const save = (pb, file = JSON_PATH) => fs.writeFileSync(file, JSON.stringify(pb, null, 2) + '\n');

/** Checks a playbook and its rendered file; returns the problems. */
export function check(jsonFile = JSON_PATH, mdFile = MD_PATH) {
  const pb = load(jsonFile), out = problems(pb);
  if (out.length) return out; // rendering an unsound playbook would only repeat them
  const want = render(pb);
  let have = null;
  try { have = fs.readFileSync(mdFile, 'utf8'); } catch { /* reported below */ }
  if (have === null) out.push(`${mdFile} does not exist: run node tools/render-playbook.mjs`);
  else if (have !== want) {
    const a = have.split('\n'), b = want.split('\n');
    const i = b.findIndex((l, k) => l !== a[k]);
    out.push(`${path.basename(mdFile)} is stale: line ${(i < 0 ? b.length : i) + 1} differs from what ${path.basename(jsonFile)} renders. Run node tools/render-playbook.mjs`);
  }
  const lines = want.split('\n').length - 1;
  if (lines > MAX_LINES) out.push(`playbook.md would be ${lines} lines, over the limit of ${MAX_LINES}: the seat reads all of it every game, so retire or merge principles`);
  return out;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2), opt = (k, d) => (a.includes(k) ? a[a.indexOf(k) + 1] : d);
  const jsonFile = opt('--playbook', JSON_PATH), mdFile = opt('--out', path.join(path.dirname(jsonFile), 'playbook.md'));
  if (a.includes('--check')) {
    const out = check(jsonFile, mdFile);
    if (out.length) { console.error(out.map((x) => 'playbook: ' + x).join('\n')); process.exit(1); }
    console.log(`playbook: ${path.basename(jsonFile)} is sound and ${path.basename(mdFile)} is current`);
  } else {
    const pb = load(jsonFile), out = problems(pb);
    if (out.length) { console.error(out.map((x) => 'playbook: ' + x).join('\n')); process.exit(1); }
    const text = render(pb);
    fs.writeFileSync(mdFile, text);
    const by = (s) => pb.principles.filter((p) => p.status === s).length;
    const lines = text.split('\n').length - 1;
    console.log(`wrote ${mdFile}: ${lines} lines, ${by('active')} active, ${by('trial')} on trial, ${by('retired') + (pb.retired ?? []).length} retired`);
    if (lines > MAX_LINES) { console.error(`playbook: ${lines} lines is over the limit of ${MAX_LINES}; --check will fail until principles are retired or merged`); process.exit(1); }
  }
}
