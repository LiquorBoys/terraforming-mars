/**
 * Checks against the real game server, which changes whenever upstream deploys it.
 *
 * Skipped unless TM_LIVE=1, because a run creates a throwaway two-player game on the community
 * server:
 *
 *   TM_LIVE=1 npx vitest run tests/live.spec.ts
 *
 * The tests run in order and share that one game: the bot creates it, then the Claude seat's
 * driver (claude-skill/terraforming-mars/scripts/tm.js) reads it and makes a move in it.
 */

import {execFileSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {describe, expect, it} from 'vitest';
import {createGame, playerUrl, tmBaseUrl} from '../src/tm/createGame.js';
import {buildNewGameConfig} from '../src/tm/defaults.js';
import type {PlayerColor} from '../src/tm/types.js';

const TM_JS = path.resolve(__dirname, '../claude-skill/terraforming-mars/scripts/tm.js');

describe.skipIf(process.env.TM_LIVE !== '1')('the live game server', () => {
  const base = tmBaseUrl();
  const cache = fs.mkdtempSync(path.join(os.tmpdir(), 'tm-live-'));
  const seat = (name: string, color: PlayerColor) => ({name, color, beginner: false, handicap: 0, first: false});
  let seatId: string | undefined;

  /** Runs the driver for the seat under test. It reports a refused command as a line starting ERROR, not as an exit code. */
  const driver = (...args: Array<string>): string => {
    if (seatId === undefined) throw new Error('no game was created, so there is no seat to drive');
    return execFileSync('node', [TM_JS, seatId, ...args], {env: {...process.env, TM_CACHE_DIR: cache}, encoding: 'utf8', timeout: 90_000});
  };
  const view = async (): Promise<any> => (await fetch(`${base}/api/player?id=${seatId}`)).json();

  it('creates a game from the config the bot builds', async () => {
    const game = await createGame(buildNewGameConfig({players: [seat('live check a', 'red'), seat('live check b', 'blue')]}), {baseUrl: base});
    expect(game.players.map((p) => p.color).sort()).toEqual(['blue', 'red']);
    seatId = game.players[0]?.id;
    expect(seatId).toMatch(/^p[0-9a-f]+$/);
    console.log(`created ${game.name}: ${playerUrl(base, seatId ?? '')}`);
  }, 60_000);

  it('points the driver at the seat by its link, as a real seat is', () => {
    const out = execFileSync('node', [TM_JS, 'use', playerUrl(base, seatId ?? '')], {env: {...process.env, TM_CACHE_DIR: cache}, encoding: 'utf8', timeout: 30_000});
    expect(out).toContain(`seat set: ${base} ${seatId}`);
  }, 60_000);

  it('gives the driver its card database', () => {
    const out = driver('refreshdb');
    const cards = Number(/card db downloaded \((\d+) cards/.exec(out)?.[1]);
    expect(cards, out).toBeGreaterThan(500);
  }, 120_000);

  it('shows the driver the opening selection', () => {
    const out = driver('pending');
    expect(out).not.toMatch(/^ERROR/m);
    expect(out).toContain('<initialCards>');
    expect(out).toContain('Select corporation');
  }, 120_000);

  it('describes every milestone and award in the game', () => {
    const out = driver('ma');
    expect(out).toContain('AWARDS');
    expect(out).not.toContain('no description found');
  }, 120_000);

  it('accepts a move sent by the driver', async () => {
    const before = await view();
    const corp: string = before.dealtCorporationCards[0].name;
    const preludes: Array<string> = before.dealtPreludeCards.slice(0, 2).map((c: {name: string}) => c.name);
    const out = driver('initial', JSON.stringify({corp, preludes, projects: []}));
    expect(out).not.toMatch(/^ERROR/m);
    const after = await view();
    expect(after.pickedCorporationCard?.[0]?.name, out).toBe(corp);
  }, 120_000);
});
