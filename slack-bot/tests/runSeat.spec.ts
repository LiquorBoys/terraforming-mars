import {execFileSync, spawn, spawnSync} from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type {AddressInfo} from 'node:net';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {afterAll, beforeAll, describe, expect, it} from 'vitest';

// The supervisor, run for real from its first start to `done`, with three things replaced: Claude Code by a script
// that writes what a seat writes at the end of a game, the game server by a local one that says the game is over,
// and the league repository by a scratch clone with a scratch remote. Nothing outside the scratch directory is
// read or written, and nothing is sent to Slack (TM_STATUS_URL is unset).
const HERE = path.dirname(fileURLToPath(import.meta.url));
const SUPERVISOR = path.join(HERE, '..', 'claude-runner', 'run-seat.sh');
const SKILL = path.join(HERE, '..', 'claude-skill', 'terraforming-mars');
const PLAYER = 'p0123456789ab', GAME_ID = 'gfedcba9876543';
const has = (cmd: string) => spawnSync('sh', ['-c', `command -v ${cmd}`]).status === 0;
const usable = process.platform !== 'win32' && ['bash', 'git', 'node', 'uuidgen'].every(has);

// Set RUNSEAT_SCRATCH to keep everything in a directory of your choosing for a look afterwards.
const keep = process.env.RUNSEAT_SCRATCH;
let scratch: string, server: http.Server, origin: string;
const git = (dir: string, ...args: Array<string>) =>
  execFileSync('git', ['-C', dir, '-c', 'user.name=test', '-c', 'user.email=test@example.com', ...args], {encoding: 'utf8'}).trim();

beforeAll(async () => {
  if (!usable) return;
  scratch = keep ? path.resolve(keep) : fs.mkdtempSync(path.join(os.tmpdir(), 'run-seat-'));
  fs.rmSync(scratch, {recursive: true, force: true});
  fs.mkdirSync(scratch, {recursive: true});
  server = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(req.url?.startsWith('/api/player') ?
      {game: {phase: 'end', gameAge: 9, undoCount: 0}, thisPlayer: {color: 'orange'}, players: []} : {result: 'WAIT'}));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server?.close();
  if (scratch && !keep) fs.rmSync(scratch, {recursive: true, force: true});
});

/** Sets up a runner home with a league clone and one accepted game, runs the supervisor to its end, returns the paths. */
async function play(name: string, fakeClaude: string) {
  const root = path.join(scratch, name), home = path.join(root, 'home'), league = path.join(home, 'league'), remote = path.join(root, 'league-remote.git');
  const gameDir = path.join(home, 'games', PLAYER);
  fs.mkdirSync(gameDir, {recursive: true});
  execFileSync('git', ['init', '-q', '--bare', remote]);
  execFileSync('git', ['clone', '-q', remote, league], {stdio: 'ignore'});
  fs.mkdirSync(path.join(league, 'lessons'));
  fs.writeFileSync(path.join(league, 'lessons', 'lessons.md'), 'the old lessons, kept as history\n');
  fs.writeFileSync(path.join(league, 'games.json'), '[]\n');
  git(league, 'add', '-A');
  git(league, 'commit', '-q', '-m', 'league data');
  git(league, 'push', '-q', '-u', 'origin', 'HEAD');
  fs.writeFileSync(path.join(gameDir, 'job.json'), JSON.stringify({
    playerUrl: `${origin}/player?id=${PLAYER}`, gameName: 'Erratic Vacuum Charge', hostUserId: 'U0HOST', gameId: GAME_ID,
    acceptedAt: '2026-12-21T01:49:45.029Z', model: 'opus'}));
  const claude = path.join(root, 'fake-claude.sh');
  fs.writeFileSync(claude, `#!/bin/bash\nprintf '%s\\n' "$@" > claude-args.txt\n${fakeClaude}\ntouch postmortem.done\n`, {mode: 0o755});
  const env: NodeJS.ProcessEnv = {...process.env, TM_RUNNER_HOME: home, TM_LEAGUE_DIR: league, TM_SKILL_DIR: SKILL, CLAUDE_BIN: claude,
    TM_CLAUDE_TOKEN_FILE: path.join(root, 'no-token'), TZ: 'America/Los_Angeles'};
  delete env.TM_STATUS_URL; delete env.TM_SKILL_REPO; delete env.CLAUDE_CODE_OAUTH_TOKEN;
  const code = await new Promise<number | null>((done) => spawn('bash', [SUPERVISOR, gameDir], {env, stdio: 'ignore'}).on('exit', done));
  const log = fs.readFileSync(path.join(gameDir, 'supervisor.log'), 'utf8');
  return {code, gameDir, league, remote, log};
}

describe.skipIf(!usable)('run-seat.sh, from first start to done', () => {
  it('gives the seat the playbook, points it at report.md, and publishes the report under the game\'s date and name with ids removed', async () => {
    const report = [
      '# Report: Erratic Vacuum Charge, 2026-12-20', '', '## Decisions',
      `1. Gen 3, draft-receiver, not followed. (my seat was ${PLAYER}; the game was ${GAME_ID})`,
    ].join('\\n');
    const {code, gameDir, league, remote, log} = await play('with-report', `printf '${report}\\n' > report.md`);
    expect(code, log).toBe(0);
    expect(fs.existsSync(path.join(gameDir, 'done'))).toBe(true);

    // The game directory: the playbook, and no copies of the lessons files.
    expect(fs.readFileSync(path.join(gameDir, 'playbook.md'), 'utf8')).toBe(fs.readFileSync(path.join(SKILL, 'references', 'playbook.md'), 'utf8'));
    expect(fs.existsSync(path.join(gameDir, 'lessons'))).toBe(false);
    expect(fs.existsSync(path.join(gameDir, 'lessons-seed'))).toBe(false);

    // What the seat was told.
    const args = fs.readFileSync(path.join(gameDir, 'claude-args.txt'), 'utf8');
    expect(args).toContain(`${gameDir}/playbook.md`);
    expect(args).toContain(`${gameDir}/report.md`);
    expect(args).toContain('the skill\'s "After the game" section');
    expect(args).not.toMatch(/lessons/i);
    expect(args).toContain('never put `sleep` in a command'); // the backticks in the note survived the shell

    // The report, published: named by the local date the seat joined (01:49 UTC on the 21st is the 20th in
    // Los Angeles) and the game's name, with the two ids gone and the rest as written.
    const published = path.join(league, 'reports', '2026-12-20-erratic-vacuum-charge.md');
    expect(fs.readdirSync(path.join(league, 'reports'))).toEqual(['2026-12-20-erratic-vacuum-charge.md']);
    const text = fs.readFileSync(published, 'utf8');
    expect(text).toBe('# Report: Erratic Vacuum Charge, 2026-12-20\n\n## Decisions\n' +
      '1. Gen 3, draft-receiver, not followed. (my seat was [id removed]; the game was [id removed])\n');

    // Committed and pushed, with a message that names the game and no id; the old lessons were not touched.
    expect(git(league, 'log', '-1', '--format=%s')).toBe('report: Erratic Vacuum Charge (2026-12-20)');
    expect(execFileSync('git', ['--git-dir', remote, 'log', '-1', '--format=%s'], {encoding: 'utf8'}).trim()).toBe('report: Erratic Vacuum Charge (2026-12-20)');
    expect(execFileSync('git', ['--git-dir', remote, 'show', '--stat', '--format=', 'HEAD'], {encoding: 'utf8'})).toMatch(/^ reports\/2026-12-20-erratic-vacuum-charge\.md \| 4 \+{4}\n 1 file changed/);
    expect(git(league, 'status', '--porcelain')).toBe('');
    expect(fs.readFileSync(path.join(league, 'lessons', 'lessons.md'), 'utf8')).toBe('the old lessons, kept as history\n');
    expect(log).toMatch(/report pushed: report: Erratic Vacuum Charge \(2026-12-20\)/);
    expect(log).not.toContain(PLAYER);
    expect(fs.existsSync(path.join(path.dirname(league), 'league.lock'))).toBe(false); // the lock was given back
  }, 60_000);

  it('finishes the game and says so when the seat wrote no report', async () => {
    const {code, league, remote, log} = await play('no-report', ':');
    expect(code, log).toBe(0);
    expect(log).toMatch(/the seat wrote no report\.md; nothing to publish/);
    expect(fs.existsSync(path.join(league, 'reports'))).toBe(false);
    expect(execFileSync('git', ['--git-dir', remote, 'log', '--format=%s'], {encoding: 'utf8'}).trim()).toBe('league data');
  }, 60_000);
});
