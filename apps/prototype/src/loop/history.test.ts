/**
 * Undo's rules, on a fake clock.
 *
 * Every one of these is a behaviour a person notices immediately and no type checker can see: a
 * drag that costs sixteen presses of ctrl+Z, an undo that skips two steps, a no-op edit that eats
 * one. `now` is a parameter for exactly this reason — coalescing is entirely about time, and a test
 * that could not control time would be asserting that the code compiles.
 */
import { describe, expect, test } from 'vitest';
import {
  COALESCE_MS,
  MAX_HISTORY,
  commit,
  initHistory,
  markHistory,
  redoStep,
  undoStep,
} from './history.ts';

/** Commit a list of values, `gap` ms apart. */
function run(values: string[], gap: number, start = 1000) {
  let h = initHistory('a');
  for (const [i, v] of values.entries()) h = commit(h, v, start + i * gap);
  return h;
}

describe('coalescing', () => {
  test('a run of fast edits is one undo step', () => {
    const h = run(['b', 'c', 'd', 'e'], 20);
    expect(h.value).toBe('e');
    expect(h.past).toEqual(['a']);
    expect(undoStep(h).value).toBe('a');
  });

  test('edits further apart than the window are their own steps', () => {
    const h = run(['b', 'c', 'd'], COALESCE_MS + 1);
    expect(h.past).toEqual(['a', 'b', 'c']);
  });

  test('the window is measured from the last commit, not from the first', () => {
    // Three edits 400ms apart is 800ms of drag and still one gesture — a slow drag is a drag.
    const h = run(['b', 'c', 'd'], COALESCE_MS - 100);
    expect(h.past).toEqual(['a']);
  });
});

describe('what does not become an undo step', () => {
  test('a value that is identical is not a step, and not even a touch', () => {
    const h = commit(initHistory('a'), 'b', 1000);
    expect(commit(h, 'b', 9999)).toBe(h);
  });

  /**
   * ❗The whole reason `editPart` and every `*Row` verb decline by identity. A gesture that does
   * nothing must not consume a step, or ctrl+Z starts doing nothing too — which reads as undo being
   * broken rather than as the edit having been a no-op.
   */
  test('a declining gesture leaves the stack exactly as it was', () => {
    let h = run(['b'], 0);
    h = commit(h, 'c', 2000);
    const before = h;
    for (let i = 0; i < 10; i++) h = commit(h, 'c', 3000 + i * 1000);
    expect(h).toBe(before);
    expect(undoStep(h).value).toBe('b');
  });
});

describe('undo and redo', () => {
  test('they walk back and forward over the same values', () => {
    let h = run(['b', 'c', 'd'], COALESCE_MS + 1);
    h = undoStep(h);
    expect(h.value).toBe('c');
    h = undoStep(h);
    expect(h.value).toBe('b');
    h = redoStep(h);
    expect(h.value).toBe('c');
    h = redoStep(h);
    expect(h.value).toBe('d');
    expect(h.future).toEqual([]);
  });

  test('an edit after an undo drops the redo branch', () => {
    let h = run(['b', 'c'], COALESCE_MS + 1);
    h = undoStep(h);
    expect(h.future).toHaveLength(1);
    h = commit(h, 'x', 5000);
    expect(h.future).toEqual([]);
    expect(undoStep(h).value).toBe('b');
  });

  /**
   * ❗Without the fresh boundary, the edit made straight after ctrl+Z merges into the entry the undo
   * just left, so the next ctrl+Z jumps two values and the stack reads as skipping one.
   */
  test('an edit immediately after an undo is its own step', () => {
    let h = run(['b', 'c'], COALESCE_MS + 1);
    h = undoStep(h); // back to 'b'
    h = commit(h, 'd', h.at + 1); // one millisecond later — inside the window
    expect(h.past).toEqual(['a', 'b']);
    expect(undoStep(h).value).toBe('b');
  });

  test('undo at the bottom and redo at the top are identity', () => {
    const h = initHistory('a');
    expect(undoStep(h)).toBe(h);
    expect(redoStep(h)).toBe(h);
  });
});

describe('mark', () => {
  test('it forces the next commit to start a fresh entry', () => {
    let h = run(['b'], 0);
    h = markHistory(h);
    h = commit(h, 'c', h.at + 1);
    expect(h.past).toEqual(['a', 'b']);
  });

  test('and it is identity when there is nothing to break', () => {
    const h = initHistory('a');
    expect(markHistory(h)).toBe(h);
  });
});

describe('the stack is bounded', () => {
  test('it keeps the most recent MAX_HISTORY steps and drops the oldest', () => {
    let h = initHistory('v0');
    for (let i = 1; i <= MAX_HISTORY + 20; i++) h = commit(h, `v${i}`, i * (COALESCE_MS + 1));
    expect(h.past).toHaveLength(MAX_HISTORY);
    // The oldest surviving "before" is the one MAX_HISTORY steps back, not `v0`.
    expect(h.past[0]).toBe(`v${MAX_HISTORY + 20 - MAX_HISTORY}`);
    expect(h.past.includes('v0')).toBe(false);
  });
});
