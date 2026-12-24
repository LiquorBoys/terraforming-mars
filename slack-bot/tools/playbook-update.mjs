#!/usr/bin/env node
// Applies the audit of one game to the playbook's ledger.
//
//   node tools/playbook-update.mjs <audit.json> [--playbook <playbook.json>] [--dry-run]
//
// The audit (claude-lab/AUDIT-BRIEF.md says how one is made) is
//   {game: {name, date: "YYYY-MM-DD"}, decisions: [{id, gen, what, principle, applies, followed, vp, ...}]}
// where each decision, an error or a good one, names the playbook principle it is a case of:
//   principle  the id of a principle in playbook.json, or null when none applies (a driver fault, say)
//   new        instead of `principle`, a proposal: {id, moment, when, do, why, enforcedBy?, driverText?, numbers?, origin?}
//   applies    true when the situation in the principle's `when` really arose at this decision
//   followed   whether the seat did what the principle says
//   vp         the auditor's estimate, in VP, of what following the principle was worth at this decision: positive
//              when following it gained or not following it lost that much, negative when following it cost; null
//              when no estimate can be made
//   vpBasis    "relative" when that VP is what a rival gained rather than what the seat lost; absent otherwise
//
// What it does: appends one evidence entry per decision that applies, recomputes every ledger, moves principles
// that are on trial by the thresholds in playbook.json, and rewrites playbook.md. A principle that is active is never
// moved by this tool (that is a person's decision); it is listed for review when its evidence turns against it.
//
// Applying the same game again replaces what that game contributed, so a corrected audit can be re-applied and an
// unchanged one changes nothing. A game is identified by its date and name, never by a server id.
//
// The thresholds, and why (they live in playbook.json so that they are data):
//   promoteGames 2, promoteVp 3   on trial -> active once the principle applied in at least 2 audited games and
//       its value (the sum of vp over its evidence) is at least +3 VP. Two games, because a rule drawn from one game
//       is what the old lessons were: in two of six audited games the seat's own postmortem drew a rule its game
//       did not support. 3 VP, because the auditors' estimates are in steps of 0.5 to 1 VP and overlap within a
//       game, so anything under about 3 is inside their noise; 3 VP is also one greenery beside a city.
//   retireVp -3                   on trial -> retired once it applied in at least 2 games and its value is -3 VP or
//       worse: by the same measure, the evidence says following it costs.
//   expireGames 6                 on trial -> retired when 6 audited games have been applied since it went on trial
//       and it has not been promoted. Six games is three Sundays, and the size of the audit the playbook was
//       seeded from; a principle that cannot show +3 VP in two of six games is not paying for its line. This is what
//       stops the file from only growing.
//   maxActive 25                  render-playbook --check fails above it.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {ID_PATTERN, JSON_PATH, MOMENTS, gameKey, ledgerOf, ledgerText, load, problems, render, save} from './render-playbook.mjs';

export const DEFAULT_THRESHOLDS = {promoteGames: 2, promoteVp: 3, retireVp: -3, expireGames: 6, maxActive: 25};

const isId = (s) => typeof s === 'string' && /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/.test(s);

/** Returns what is wrong with an audit, as sentences, against the principles that exist. */
export function auditProblems(audit, pb) {
  const out = [];
  const g = audit?.game;
  if (!g || typeof g.name !== 'string' || !g.name.trim()) out.push('game.name is missing: the game is named by its name');
  if (!g || !/^\d{4}-\d{2}-\d{2}$/.test(g.date ?? '')) out.push('game.date is missing or is not YYYY-MM-DD');
  if (g && ID_PATTERN.test(`${g.name}`)) out.push('game.name looks like a server id; use the name the game was given');
  if (!Array.isArray(audit?.decisions)) return [...out, '"decisions" is missing: a list of the errors and good decisions'];
  const ids = new Set(pb.principles.map((p) => p.id)), retired = new Set((pb.retired ?? []).map((r) => r.id));
  const moments = MOMENTS.map(([k]) => k), proposed = new Set();
  audit.decisions.forEach((d, i) => {
    const at = `decision ${d.id ?? '#' + (i + 1)}`;
    if (typeof d.what !== 'string' || !d.what.trim()) out.push(`${at}: "what" is missing`);
    else if (ID_PATTERN.test(d.what)) out.push(`${at}: "what" carries what looks like a player or game id`);
    if (d.gen === undefined) out.push(`${at}: "gen" is missing (a generation, or a range such as "5-8")`);
    if (d.new != null && d.principle != null) out.push(`${at}: give "principle" or "new", not both`);
    if (d.new == null && d.principle == null) return; // untagged: reported, not counted
    const id = d.new ? d.new.id : d.principle;
    if (d.new) {
      if (!isId(id)) out.push(`${at}: new.id must be lower-case words joined by dashes`);
      else if (retired.has(id)) out.push(`${at}: "${id}" was retired (see playbook.json "retired"); propose it under a new id with what changed`);
      else if (!ids.has(id)) {
        if (!moments.includes(d.new.moment)) out.push(`${at}: new.moment must be one of ${moments.join(', ')}`);
        for (const k of ['when', 'do', 'why']) if (typeof d.new[k] !== 'string' || !d.new[k].trim()) out.push(`${at}: a new principle needs "${k}"`);
        proposed.add(id);
      }
    } else if (!ids.has(id) && !proposed.has(id)) {
      out.push(`${at}: there is no principle "${id}" in the playbook; use an existing id, null, or propose it with "new"`);
    }
    if (typeof d.applies !== 'boolean') out.push(`${at}: "applies" must be true or false`);
    if (d.applies !== false) {
      if (typeof d.followed !== 'boolean') out.push(`${at}: "followed" must be true or false`);
      if (d.vp !== null && !Number.isFinite(d.vp)) out.push(`${at}: "vp" must be a number, or null when no estimate can be made`);
      if (d.vpBasis != null && d.vpBasis !== 'relative') out.push(`${at}: "vpBasis" can only be "relative" (VP a rival gained rather than VP the seat lost) or absent`);
    }
  });
  return out;
}

/** Moves one principle that is on trial, if a threshold says so. Returns the move or null. */
export function judge(p, gamesApplied, t) {
  if (p.status !== 'trial') return null;
  const l = p.ledger;
  if (l.games >= t.promoteGames && l.value >= t.promoteVp) {
    return {to: 'active', why: `applied in ${l.games} games with a value of ${l.value} VP (needs ${t.promoteGames} games and ${t.promoteVp})`};
  }
  if (l.games >= t.promoteGames && l.value <= t.retireVp) {
    return {to: 'retired', why: `applied in ${l.games} games and following it cost: value ${l.value} VP (retired at ${t.retireVp} or worse)`};
  }
  const since = gamesApplied - (p.trialFromGame ?? 0);
  if (since >= t.expireGames) {
    return {to: 'retired', why: `still on trial after ${since} audited games (limit ${t.expireGames}): applied ${l.applied} times in ${l.games} games, value ${l.value} VP`};
  }
  return null;
}

/**
 * Applies one audit to a playbook and returns {playbook, report}; the playbook passed in is not changed.
 * Throws, with every problem listed, when the audit is not usable; nothing is half-applied.
 */
export function applyAudit(playbook, audit) {
  const pb = JSON.parse(JSON.stringify(playbook));
  pb.games ??= [];
  pb.retired ??= [];
  const t = {...DEFAULT_THRESHOLDS, ...(pb.thresholds ?? {})};
  const bad = auditProblems(audit, pb);
  if (bad.length) throw new Error(`the audit cannot be applied:\n  ${bad.join('\n  ')}`);

  const name = audit.game.name.trim(), date = audit.game.date, key = `${date} ${name}`;
  const before = Object.fromEntries(pb.principles.map((p) => [p.id, {ledger: ledgerOf(p.evidence), status: p.status}]));
  const replaced = pb.games.some((g) => g.key === key);
  const trialClock = {}; // a proposal withdrawn and made again by the same game keeps the trial clock it had
  if (replaced) {
    // Take out everything this game contributed before putting the new reading in, including a principle it
    // proposed that no other game has since supported.
    for (const p of pb.principles) p.evidence = (p.evidence ?? []).filter((e) => gameKey(e) !== key);
    for (const p of pb.principles) if (p.proposedBy === key && p.status === 'trial' && p.evidence.length === 0) trialClock[p.id] = p.trialFromGame;
    pb.principles = pb.principles.filter((p) => !(p.id in trialClock));
    pb.games = pb.games.filter((g) => g.key !== key);
  }

  const report = {key, replaced, added: [], touched: [], moved: [], review: [], untagged: [], notApplicable: []};
  const entry = {key, name, date, decisions: audit.decisions.length, counted: 0, untagged: 0};
  if (audit.result) entry.result = audit.result;
  pb.games.push(entry);
  pb.games.sort((a, b) => a.key.localeCompare(b.key));

  for (const d of audit.decisions) {
    const label = d.id ?? `gen ${d.gen}`;
    if (d.new == null && d.principle == null) { entry.untagged += 1; report.untagged.push({id: label, what: d.what, vp: d.vp ?? d.vpCost ?? null}); continue; }
    let p = pb.principles.find((x) => x.id === (d.new ? d.new.id : d.principle));
    if (!p) {
      const n = d.new;
      p = {id: n.id, moment: n.moment, status: 'trial', basis: 'evidence', when: n.when, do: n.do, why: n.why};
      if (n.numbers) p.numbers = n.numbers;
      if (n.enforcedBy) p.enforcedBy = n.enforcedBy;
      if (n.origin) p.origin = n.origin;
      if (n.driverText) p.driverText = n.driverText;
      Object.assign(p, {proposedBy: key, trialFromGame: trialClock[n.id] ?? pb.games.length, evidence: []});
      pb.principles.push(p);
      report.added.push(p.id);
    }
    if (d.applies === false) { report.notApplicable.push({id: label, principle: p.id}); continue; }
    const e = {game: name, date, gen: d.gen};
    if (d.id) e.ref = d.id;
    Object.assign(e, {what: d.what.trim(), followed: d.followed, vp: d.vp});
    if (d.vpBasis) e.vpBasis = d.vpBasis;
    p.evidence.push(e);
    entry.counted += 1;
  }

  for (const p of pb.principles) {
    // By game, oldest first; within a game in the audit's order. Sorting is what makes a re-applied audit land
    // where it was.
    p.evidence = (p.evidence ?? []).map((e, i) => [e, i]).sort((a, b) => gameKey(a[0]).localeCompare(gameKey(b[0])) || a[1] - b[1]).map(([e]) => e);
    p.ledger = ledgerOf(p.evidence);
    const move = judge(p, pb.games.length, t);
    if (move) {
      const from = p.status;
      p.status = move.to;
      p.statusNote = `${move.to === 'active' ? 'promoted' : 'retired'} when ${name} (${date}) was applied: ${move.why}`;
      if (move.to === 'retired') p.retiredReason = move.why;
      report.moved.push({id: p.id, from, to: move.to, why: move.why});
    } else if (p.status === 'active' && p.ledger.applied - p.ledger.unpriced >= 4 && p.ledger.value <= 0) {
      report.review.push({id: p.id, why: `active, but its ${p.ledger.applied} cases sum to ${p.ledger.value} VP: following it has not paid`});
    }
    const was = before[p.id];
    if (!was || JSON.stringify(was.ledger) !== JSON.stringify(p.ledger)) {
      report.touched.push({id: p.id, before: was ? ledgerText(was.ledger) : '(new)', after: ledgerText(p.ledger), status: p.status});
    }
  }
  const active = pb.principles.filter((p) => p.status === 'active').length;
  if (active > t.maxActive) report.review.push({id: '(all)', why: `${active} active principles, over the limit of ${t.maxActive}: retire or merge before render-playbook --check will pass`});
  const still = problems(pb).filter((x) => !/active principles, over the limit/.test(x));
  if (still.length) throw new Error(`applying the audit would leave the playbook unsound:\n  ${still.join('\n  ')}`);
  return {playbook: pb, report};
}

/** The report as text for a person or an auditor to read. */
export function reportText(r) {
  const L = [`${r.key}: ${r.replaced ? 'already applied; its earlier evidence was replaced' : 'applied'}`];
  for (const id of r.added) L.push(`  new principle on trial: ${id}`);
  for (const x of r.touched) L.push(`  ${x.id} (${x.status}): ${x.before} -> ${x.after}`);
  if (!r.touched.length) L.push('  no ledger changed');
  for (const m of r.moved) L.push(`  MOVED ${m.id}: ${m.from} -> ${m.to}: ${m.why}`);
  for (const x of r.review) L.push(`  REVIEW ${x.id}: ${x.why}`);
  for (const x of r.notApplicable) L.push(`  not counted (applies: false): ${x.id} for ${x.principle}`);
  if (r.untagged.length) {
    L.push(`  ${r.untagged.length} decision(s) with no principle (not in any ledger):`);
    for (const u of r.untagged) L.push(`    ${u.id}${u.vp != null ? ` (${u.vp} VP)` : ''}: ${u.what.slice(0, 110)}${u.what.length > 110 ? '…' : ''}`);
  }
  return L.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const a = process.argv.slice(2), opt = (k, d) => (a.includes(k) ? a[a.indexOf(k) + 1] : d);
  const jsonFile = opt('--playbook', JSON_PATH), mdFile = path.join(path.dirname(jsonFile), 'playbook.md');
  const auditFile = a.find((x, i) => !x.startsWith('--') && a[i - 1] !== '--playbook');
  if (!auditFile) { console.error('usage: node tools/playbook-update.mjs <audit.json> [--playbook <playbook.json>] [--dry-run]'); process.exit(2); }
  try {
    const {playbook, report} = applyAudit(load(jsonFile), JSON.parse(fs.readFileSync(auditFile, 'utf8')));
    console.log(reportText(report));
    if (a.includes('--dry-run')) console.log('dry run: nothing written');
    else {
      save(playbook, jsonFile);
      fs.writeFileSync(mdFile, render(playbook));
      console.log(`wrote ${jsonFile} and ${mdFile}`);
    }
  } catch (e) {
    console.error(`playbook-update: ${e.message}`);
    process.exit(1);
  }
}
