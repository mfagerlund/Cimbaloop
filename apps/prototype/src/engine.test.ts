/**
 * `coalesce` is the only part of `engine.ts` that can be tested without audio, and it is the part
 * that was wrong.
 *
 * The bug it fixes has a specific shape: a slider drag fired a full pattern rebuild per input
 * event, on the thread Strudel's scheduler wakes on, so the scheduler missed its deadline and
 * dropped the tick — `skip query: too late`, heard as the music stopping. What matters here is the
 * **trailing** edge: throttling on the leading edge alone is easy, and it silently loses the last
 * value of a drag, leaving the loop sounding like something the grid is not showing.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { coalesce } from './engine.ts';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A clock the test drives, so this measures the policy and not the machine it runs on. */
function clock() {
  let t = 1000;
  return {
    now: () => t,
    advance(ms: number) {
      t += ms;
      vi.advanceTimersByTime(ms);
    },
  };
}

describe('coalesce', () => {
  test('the first value runs at once — an edit must not feel delayed', () => {
    const seen: number[] = [];
    const c = clock();
    coalesce<number>(60, (v) => seen.push(v), c.now).push(1);
    expect(seen).toEqual([1]);
  });

  test('❗a burst collapses to one run, and it carries the LAST value', () => {
    const seen: number[] = [];
    const c = clock();
    const co = coalesce<number>(60, (v) => seen.push(v), c.now);

    co.push(1);
    expect(seen).toEqual([1]);
    // A drag: sixty events in the window the coalescer is closed for.
    for (let i = 2; i <= 60; i++) {
      c.advance(1);
      co.push(i);
    }
    expect(seen).toEqual([1]);

    c.advance(1);
    expect(seen).toEqual([1, 60]);
  });

  test('a value pushed after the window runs immediately, not on a timer', () => {
    const seen: number[] = [];
    const c = clock();
    const co = coalesce<number>(60, (v) => seen.push(v), c.now);
    co.push(1);
    c.advance(100);
    co.push(2);
    expect(seen).toEqual([1, 2]);
  });

  test('a run is never dropped: after the trailing run, the next push starts a fresh window', () => {
    const seen: number[] = [];
    const c = clock();
    const co = coalesce<number>(60, (v) => seen.push(v), c.now);
    co.push(1);
    c.advance(10);
    co.push(2);
    c.advance(60);
    expect(seen).toEqual([1, 2]);
    co.push(3);
    c.advance(60);
    expect(seen).toEqual([1, 2, 3]);
  });

  test('flush runs what is held, and cancel throws it away', () => {
    const seen: number[] = [];
    const c = clock();
    const co = coalesce<number>(60, (v) => seen.push(v), c.now);
    co.push(1);
    co.push(2);
    co.flush();
    expect(seen).toEqual([1, 2]);

    co.push(3);
    co.push(4);
    co.cancel();
    c.advance(500);
    expect(seen).toEqual([1, 2]);
  });

  test('flush with nothing held does nothing', () => {
    const seen: number[] = [];
    const c = clock();
    const co = coalesce<number>(60, (v) => seen.push(v), c.now);
    co.flush();
    co.push(1);
    co.flush();
    co.flush();
    expect(seen).toEqual([1]);
  });
});
