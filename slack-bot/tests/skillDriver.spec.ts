import {createRequire} from 'node:module';
import {describe, expect, it} from 'vitest';

// The skill's scripts are plain CommonJS with no build step; load the module the way the driver does.
const D = createRequire(import.meta.url)('../claude-skill/terraforming-mars/scripts/driver.js') as {
  layout: (notices: Array<string>, pointers: Array<string>, result: string) => string;
};

describe('where the driver puts its notices (skill script driver.js)', () => {
  const NOTICE = ['=== GENERATION 7 has started: the gen-start routine is due (notice 1 of 3) ===', '  1. races and clock.'];
  const POINTER = ['generation 7 routine due: races, clock, schedule'];
  const last = (text: string, n: number) => text.split('\n').slice(-n);

  it('prints a result with no notice unchanged', () => {
    expect(D.layout([], [], 'OK\nroot <or> "Take your next action"')).toBe('OK\nroot <or> "Take your next action"');
  });

  it('ends an ordinary result with one pointer line, the notice block still first', () => {
    const text = D.layout(NOTICE, POINTER, 'OK\n(no input pending - waiting for others; use `wait`)');
    expect(text.split('\n')).toEqual([...NOTICE, '', 'OK', '(no input pending - waiting for others; use `wait`)',
      '[notice above: generation 7 routine due: races, clock, schedule]']);
  });

  it('names every notice in the one line', () => {
    const text = D.layout(['a', 'b'], ['generation 9 routine due: races, clock, schedule, endgame', '2 STOCK ALERTS: act on them first',
      'LAST GENERATION by table history: run endgame'], 'GO');
    expect(last(text, 2)).toEqual(['GO',
      '[notice above: generation 9 routine due: races, clock, schedule, endgame; 2 STOCK ALERTS: act on them first; LAST GENERATION by table history: run endgame]']);
  });

  it.each([
    'NOT PASSED: still on offer this generation: card actions: Ants. Do each one that is worth it, then pass',
    'NOT FUNDED: you do not lead Banker',
    'NOT SOLD: Research Colony can be played now for 2 VP',
    'ERROR: Not a valid OrOptionsResponse',
  ])('keeps a refusal as the last line, the pointer on the line before it: %s', (refusal) => {
    const text = D.layout(NOTICE, POINTER, refusal);
    expect(last(text, 2)).toEqual(['[notice above: generation 7 routine due: races, clock, schedule]', refusal]);
    expect(text.split('\n')).toHaveLength(NOTICE.length + 3);
  });

  it('keeps both lines of a server rejection together at the end', () => {
    const text = D.layout(NOTICE, POINTER, 'ERROR: Card not found (#x)\nsent: {"type":"card"}');
    expect(last(text, 3)).toEqual(['[notice above: generation 7 routine due: races, clock, schedule]', 'ERROR: Card not found (#x)', 'sent: {"type":"card"}']);
  });

  it('puts the pointer above the step that stopped a batch, after the steps that ran', () => {
    const text = D.layout(NOTICE, POINTER, 'play Mine: OK\nERROR at pass: ERROR: NOT PASSED: still on offer this generation: a trade\nBATCH STOPPED');
    expect(last(text, 4)).toEqual(['play Mine: OK', '[notice above: generation 7 routine due: races, clock, schedule]',
      'ERROR at pass: ERROR: NOT PASSED: still on offer this generation: a trade', 'BATCH STOPPED']);
    const guard = D.layout(NOTICE, POINTER, 'GUARD FAILED: mc >= 14\nBATCH STOPPED');
    expect(last(guard, 3)).toEqual(['[notice above: generation 7 routine due: races, clock, schedule]', 'GUARD FAILED: mc >= 14', 'BATCH STOPPED']);
  });

  it('does not take a card line that mentions an error for a refusal', () => {
    const text = D.layout(NOTICE, POINTER, 'OK\n  - Trial and ERROR $3\nNOT A REFUSAL');
    expect(last(text, 1)).toEqual(['[notice above: generation 7 routine due: races, clock, schedule]']);
  });
});
