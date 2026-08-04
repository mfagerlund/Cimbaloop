/**
 * `specs/security.md` §5.5 — the parent assumes the sandbox is compromised.
 *
 * These are the tests for the boundary itself, so they are written as attacks rather than as
 * happy paths: each one is a message a hostile sandbox could plausibly send.
 */
import { describe, expect, test } from 'vitest';
import { LIMITS, ProtocolError, RateLimiter, validateFromSandbox } from './protocol.ts';

const haps = (over: Record<string, unknown> = {}) => ({
  type: 'haps',
  id: 'q1',
  truncated: false,
  haps: [{ whole: [[0, 1], [1, 2]], part: [[0, 1], [1, 2]], value: { s: 'bd' } }],
  ...over,
});

describe('well-formed messages pass', () => {
  test('haps', () => {
    const m = validateFromSandbox(haps());
    expect(m.type).toBe('haps');
    if (m.type !== 'haps') return;
    expect(m.haps[0]!.value).toEqual({ s: 'bd' });
    expect(m.haps[0]!.whole).toEqual([[0, 1], [1, 2]]);
  });

  test('a continuous hap has whole: null, and undefined is normalised to it', () => {
    const withNull = validateFromSandbox(haps({ haps: [{ whole: null, part: [[0, 1], [1, 1]], value: { n: 0.5 } }] }));
    const withMissing = validateFromSandbox(haps({ haps: [{ part: [[0, 1], [1, 1]], value: { n: 0.5 } }] }));
    expect(withNull).toEqual(withMissing);
  });

  test('ready, error and stats', () => {
    expect(validateFromSandbox({ type: 'ready', nonce: 'abc', runtimeVersions: { core: '1.2.6' } }).type).toBe('ready');
    expect(validateFromSandbox({ type: 'error', id: 'e', code: 'E_TIMEOUT_EVAL', message: 'x' }).type).toBe('error');
    expect(validateFromSandbox({ type: 'stats', id: 's', hapCount: 4, elapsedMs: 1.5 }).type).toBe('stats');
  });
});

describe('hostile messages are rejected', () => {
  const rejects = (m: unknown, why: string) => {
    test(why, () => expect(() => validateFromSandbox(m)).toThrow(ProtocolError));
  };

  rejects(null, 'null');
  rejects('haps', 'a bare string');
  rejects([], 'an array');
  rejects({ type: 'evil' }, 'an unknown type');
  rejects({ type: '__proto__' }, 'a prototype-shaped type');
  rejects(haps({ id: 'x'.repeat(65) }), 'an oversized id');
  rejects(haps({ truncated: 'no' }), 'a non-boolean truncated flag');
  rejects(haps({ haps: 'lots' }), 'haps that are not an array');
  rejects(haps({ haps: [{ part: [[0, 1], [1, 2]], value: { s: 'bd' }, whole: [[0, 0], [1, 2]] }] }), 'a zero denominator');
  rejects(haps({ haps: [{ part: [[0.5, 1], [1, 2]], value: {} }] }), 'a non-integer numerator');
  rejects(haps({ haps: [{ part: [[0, -1], [1, 2]], value: {} }] }), 'a negative denominator');
  rejects(haps({ haps: [{ part: [[1e300, 1], [1, 2]], value: {} }] }), 'a numerator past the safe integer range');
  rejects(haps({ haps: [{ part: [[0, 1]], value: {} }] }), 'a malformed span');
  rejects(haps({ haps: [{ part: [[0, 1], [1, 2]], value: { gain: NaN } }] }), 'NaN in a value');
  rejects(haps({ haps: [{ part: [[0, 1], [1, 2]], value: { gain: Infinity } }] }), 'Infinity in a value');
  rejects(haps({ haps: [{ part: [[0, 1], [1, 2]], value: { s: { nested: 1 } } }] }), 'a nested value');
  rejects(haps({ haps: [{ part: [[0, 1], [1, 2]], value: { s: 'x'.repeat(257) } }] }), 'an overlong string value');
  rejects({ type: 'error', id: 'e', code: 'E_MADE_UP', message: '' }, 'an error code outside the enum');
  rejects({ type: 'stats', id: 's', hapCount: -1, elapsedMs: 0 }, 'a negative hap count');
  rejects({ type: 'ready', nonce: '', runtimeVersions: {} }, 'an empty nonce');

  test('an oversized hap array is rejected before its contents are touched', () => {
    // §5.5: cap array lengths *before* touching contents. The element getter records whether
    // the validator reached it — a validator that mapped first would hand an attacker 200k
    // getter invocations inside the parent's event loop.
    const huge: unknown[] = new Array(200_001);
    let touched = false;
    Object.defineProperty(huge, 0, {
      configurable: true,
      get() {
        touched = true;
        return {};
      },
    });
    expect(() => validateFromSandbox(haps({ haps: huge }))).toThrow(/too many/);
    expect(touched).toBe(false);
  });

  test('a long error message is truncated, not rejected', () => {
    const m = validateFromSandbox({ type: 'error', id: 'e', code: 'E_INTERNAL', message: 'x'.repeat(9999) });
    expect(m.type === 'error' && m.message.length).toBe(512);
  });
});

describe('nothing inbound is retained by reference', () => {
  test('the validated message is a fresh object', () => {
    const raw = haps();
    const m = validateFromSandbox(raw);
    expect(m).not.toBe(raw);
    if (m.type !== 'haps') return;
    expect(m.haps[0]).not.toBe((raw as any).haps[0]);
    expect(m.haps[0]!.value).not.toBe((raw as any).haps[0].value);
  });

  test('a getter on the inbound object cannot fire twice into our copy', () => {
    let reads = 0;
    const evil = {
      type: 'stats',
      id: 'x',
      elapsedMs: 0,
      get hapCount() {
        reads++;
        return reads === 1 ? 1 : 999_999; // a TOCTOU attempt
      },
    };
    const m = validateFromSandbox(evil);
    expect(m.type === 'stats' && m.hapCount).toBe(1);
    expect(reads).toBe(1);
  });
});

describe('the rate limiter (§5.5)', () => {
  test('admits up to the budget and then refuses', () => {
    const rl = new RateLimiter(3);
    expect([rl.admit(0), rl.admit(1), rl.admit(2), rl.admit(3)]).toEqual([true, true, true, false]);
  });

  test('the window slides', () => {
    const rl = new RateLimiter(2);
    rl.admit(0);
    rl.admit(500);
    expect(rl.admit(600)).toBe(false);
    expect(rl.admit(1001)).toBe(true); // the first stamp has aged out
  });
});

describe('the limits table (§7)', () => {
  test('interactive is stricter than analysis on every axis that matters', () => {
    const { analysis: a, interactive: i } = LIMITS;
    expect(i.evalMs).toBeLessThan(a.evalMs);
    expect(i.queryMs).toBeLessThan(a.queryMs);
    expect(i.totalMs).toBeLessThan(a.totalMs);
    expect(i.hapsPerCycle).toBeLessThan(a.hapsPerCycle);
    expect(i.sourceBytes).toBeLessThan(a.sourceBytes);
  });

  test('the per-pattern hap ceiling is consistent with the cycle ceiling and the period cap', () => {
    // 16 cycles is the provisional cap; the two ceilings should not contradict each other.
    for (const l of [LIMITS.analysis, LIMITS.interactive]) {
      expect(l.hapsPerPattern).toBeLessThanOrEqual(l.hapsPerCycle * 16);
    }
  });
});
