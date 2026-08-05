/**
 * `specs/period.md` §8 — every row of the worked test vector table is a required unit test.
 *
 * Three rows now expect a different answer than the spec table printed, because Spike A measured
 * Strudel and the spec had guessed. Each is called out at its test. The differential validation
 * (§9 Test 1) lives in `spikes/a-headless/05-period-differential.test.ts`, where real haps are
 * available to check the answers against.
 */
import { describe, expect, test } from 'vitest';
import * as b from './build.ts';
import { period, type Period } from './period.ts';
import { toString } from './rational.ts';

const show = (p: Period): string => {
  switch (p.kind) {
    case 'exact':
      return `exact ${toString(p.cycles)} window ${p.window}`;
    case 'exceeds':
      return `exceeds ${toString(p.cycles)} window ${p.window}`;
    case 'unbounded':
      return `unbounded ${p.reason}`;
    case 'unknown':
      return `unknown ${p.reason}`;
  }
};

describe('period.md §8 — worked test vectors', () => {
  test('s("bd sn") = 1', () => {
    expect(show(period(b.ctl('s', 'bd sn')))).toBe('exact 1 window 1');
  });

  test('s("bd sn").slow(4) = 4', () => {
    expect(show(period(b.ctl('s', 'bd sn', b.op('slow', b.lit(4)))))).toBe('exact 4 window 4');
  });

  test('s("bd").fast(2/3) = 3/2, window 3 — the reason LCM must be rational', () => {
    expect(show(period(b.ctl('s', 'bd', b.op('fast', b.lit(2 / 3)))))).toBe('exact 3/2 window 3');
  });

  test('s("bd*4").fast(2) = 1/8, window 1 — the spec table row is arithmetically wrong', () => {
    // §8 prints 1/2, which would require `s("bd*4")` to have period 1. Mini `*4` IS `fast(4)`,
    // and the table's own rule gives `1/4`; halved again, `1/8`. And 1/8 is a true period —
    // four identical evenly spaced events are invariant under a 1/8 shift once doubled. The
    // *window* is 1 either way, so nothing downstream changes; the printed row does.
    const src = b.chain(b.call('s', b.m(b.mfast(b.step('bd'), b.num(4)))), b.op('fast', b.lit(2)));
    expect(show(period(src))).toBe('exact 1/8 window 1');
    expect(show(period(b.chain(b.call('s', b.m(b.mfast(b.step('bd'), b.num(4)))))))).toBe('exact 1/4 window 1');
  });

  test('stack(a.slow(3), b.slow(4)) = 12', () => {
    const p = b.chain(
      b.call(
        'stack',
        b.arg(b.ctl('s', 'bd', b.op('slow', b.lit(3)))),
        b.arg(b.ctl('s', 'sn', b.op('slow', b.lit(4)))),
      ),
    );
    expect(show(period(p))).toBe('exact 12 window 12');
  });

  test('s("<bd sn cp>") = 3', () => {
    expect(show(period(b.chain(b.call('s', b.m(b.alt(b.step('bd'), b.step('sn'), b.step('cp')))))))).toBe(
      'exact 3 window 3',
    );
  });

  test('s("bd <sn cp>") = 2 — the fastcat n cancels', () => {
    const tree = b.seq(b.step('bd'), b.alt(b.step('sn'), b.step('cp')));
    expect(show(period(b.chain(b.call('s', b.m(tree)))))).toBe('exact 2 window 2');
  });

  test('s("<bd <sn cp>>") = 4 — P-A: the other convention would give 2', () => {
    const tree = b.alt(b.step('bd'), b.alt(b.step('sn'), b.step('cp')));
    expect(show(period(b.chain(b.call('s', b.m(tree)))))).toBe('exact 4 window 4');
  });

  test('n("0 .. 7").every(3, rev) = 3', () => {
    const p = b.chain(b.call('n', b.m(b.range(0, 7))), b.op('every', b.lit(3), b.opref('rev')));
    expect(show(period(p))).toBe('exact 3 window 3');
  });

  test('s("bd sn").slow(5).every(3, x => x.fast(2)) = 15', () => {
    const p = b.ctl(
      's',
      'bd sn',
      b.op('slow', b.lit(5)),
      b.op('every', b.lit(3), b.lam('x', b.chain(b.ref('x'), b.op('fast', b.lit(2))))),
    );
    expect(show(period(p))).toBe('exact 15 window 15');
  });

  test('stack(s("<bd sn>").slow(3), n("0 1").euclid(3,8).slow(4)) = 12', () => {
    const p = b.chain(
      b.call(
        'stack',
        b.arg(b.chain(b.call('s', b.m(b.alt(b.step('bd'), b.step('sn')))), b.op('slow', b.lit(3)))),
        b.arg(b.ctl('n', '0 1', b.op('euclid', b.lit(3), b.lit(8)), b.op('slow', b.lit(4)))),
      ),
    );
    expect(show(period(p))).toBe('exact 12 window 12');
  });

  test('arrange([8,a],[8,b],[8,c],[8,d]) = 32, exceeds the cap', () => {
    const sec = (n: number, name: string) => b.section(n, b.ctl('s', name));
    const p = b.chain(b.call('arrange', sec(8, 'a'), sec(8, 'b'), sec(8, 'c'), sec(8, 'd')));
    expect(show(period(p))).toBe('exceeds 32 window 32');
    // …and is `exact` again once Phase 1 raises the cap for reporting.
    expect(period(p, { cap: 64n }).kind).toBe('exact');
  });

  test('stack(a.slow(5), b.slow(7)) = 35, exceeds — coprime slows', () => {
    const p = b.chain(
      b.call(
        'stack',
        b.arg(b.ctl('s', 'bd', b.op('slow', b.lit(5)))),
        b.arg(b.ctl('s', 'sn', b.op('slow', b.lit(7)))),
      ),
    );
    expect(show(period(p))).toBe('exceeds 35 window 35');
  });

  test('s("bd*8").degradeBy(0.5) is unbounded', () => {
    const p = b.chain(b.call('s', b.m(b.mfast(b.step('bd'), b.num(8)))), b.op('degradeBy', b.lit(0.5)));
    expect(show(period(p))).toBe('unbounded time-hashed-random');
  });

  test('note(sine.range(0,12).segment(4)) = 1', () => {
    const inner = b.chain(b.signal('sine'), b.op('range', b.lit(0), b.lit(12)), b.op('segment', b.lit(4)));
    expect(show(period(b.chain(b.call('note', b.arg(inner)))))).toBe('exact 1 window 1');
  });

  test('s("bd").add(Opaque) is unknown', () => {
    expect(show(period(b.ctl('s', 'bd', b.op('add', b.opaqueArg('myHelper()')))))).toBe('unknown opaque');
  });

  test('s("bd*4").gain(mouseX) is unknown — live signal', () => {
    const p = b.chain(
      b.call('s', b.m(b.mfast(b.step('bd'), b.num(4)))),
      b.op('gain', b.arg(b.chain(b.signal('mouseX')))),
    );
    expect(show(period(p))).toBe('unknown live-signal');
  });
});

describe('period.md §8 — the row Spike A changed', () => {
  const p = b.ctl('s', 'bd sn', b.op('fast', b.m(b.alt(b.num(1), b.num(2)))));

  test('s("bd sn").fast("<1 2>") = 2 by default now that P-D has landed', () => {
    // The spec printed `unknown by default`, with `2 under §6` in parentheses, because
    // `strictTimeArgs` was on pending P-D. Spike A ran P-D: the derivation holds.
    expect(show(period(p))).toBe('exact 2 window 2');
  });

  test('strictTimeArgs: true restores the spec\'s original refusal', () => {
    expect(show(period(p, { strictTimeArgs: true }))).toBe('unknown patterned-time-arg');
  });

  test('the relaxation is narrow: a non-enumerable time argument is still unknown', () => {
    const q = b.ctl('s', 'bd sn', b.op('fast', b.arg(b.chain(b.signal('sine')))));
    expect(show(period(q))).toBe('unknown patterned-time-arg');
  });
});

describe('rules Spike A corrected', () => {
  test('[P-F] arrange sections do not restart, so the child period multiplies', () => {
    // Measured: arrange([2, "<a b c>"], [1, "z"]) runs a b z c a z b — period 9, not 3.
    const p = b.chain(
      b.call(
        'arrange',
        b.section(2, b.chain(b.call('s', b.m(b.alt(b.step('a'), b.step('b'), b.step('c')))))),
        b.section(1, b.ctl('s', 'z')),
      ),
    );
    expect(show(period(p))).toBe('exact 9 window 9');
  });

  /**
   * ❗The fixture above has `gcd(3, 2) = 1`, and so did every other `arrange` case here — which is
   * why the rule shipped as `(Σnᵢ)·⊔ᵢ iT(pᵢ)`, describing itself as exact, while over-estimating
   * every non-coprime song. Entry `i` advances its child by `nᵢ` per pass, so the child returns to
   * phase 0 after `Pᵢ / gcd(Pᵢ, nᵢ)` passes. The three below are the discriminating cases; each is
   * measured against the real engine in `spikes/a-headless/04-period-semantics.test.ts`.
   */
  test('[P-F] the entry length divides out of the child period', () => {
    // arrange([5, {a b c d e}%4], [4, z]) — measured 9. The undivided rule said 45.
    // `{a b c d e}%4` — ONE branch of five steps against a four-step base, so period 5/4,
    // window 5. (`poly`'s children are branches, not steps: five one-step branches would be
    // `{a, b, c, d, e}%4`, whose window is 1 and which tests nothing here.)
    const poly = b.chain(
      b.call('s', b.m(b.poly([b.seq(b.step('a'), b.step('b'), b.step('c'), b.step('d'), b.step('e'))], 4))),
    );
    expect(show(period(poly))).toBe('exact 5/4 window 5');
    expect(show(period(b.chain(b.call('arrange', b.section(5, poly), b.section(4, b.ctl('s', 'z'))))))).toBe(
      'exact 9 window 9',
    );

    // arrange([2, <a b c d>], [1, z]) — measured 6. The undivided rule said 12.
    const four = b.chain(b.call('s', b.m(b.alt(b.step('a'), b.step('b'), b.step('c'), b.step('d')))));
    expect(show(period(b.chain(b.call('arrange', b.section(2, four), b.section(1, b.ctl('s', 'z'))))))).toBe(
      'exact 6 window 6',
    );

    // Two entries of the same child do NOT restart each other — measured 40, not 8.
    expect(show(period(b.chain(b.call('arrange', b.section(4, poly), b.section(4, poly))), { cap: 64n }))).toBe(
      'exact 40 window 40',
    );
  });

  test('ribbon replaces the operand period with the window, which is why the song model uses it', () => {
    const poly = b.chain(
      b.call('s', b.m(b.poly([b.seq(b.step('a'), b.step('b'), b.step('c'), b.step('d'), b.step('e'))], 4))),
    );
    expect(show(period(poly))).toBe('exact 5/4 window 5');

    // The operand's period is truncated away, not joined in: 5 does not appear in the answer.
    const cut = { ...poly, ops: [...poly.ops, b.op('ribbon', b.lit(0), b.lit(4))] };
    expect(show(period(cut))).toBe('exact 4 window 4');

    // …so a song of two 4-cycle entries is 8 cycles, not 40.
    expect(show(period(b.chain(b.call('arrange', b.section(4, cut), b.section(4, cut)))))).toBe('exact 8 window 8');

    // A fractional window still yields a whole-cycle answer.
    const half = { ...poly, ops: [...poly.ops, b.op('ribbon', b.lit(29), b.lit(0.5))] };
    expect(show(period(half))).toBe('exact 1 window 1');
  });

  test('[P-G] a rational ply/segment count contributes its denominator', () => {
    // The spec's `T(x) ⊔ T(arg)` gives 1. Measured: both repeat every 2 cycles.
    expect(show(period(b.ctl('s', 'bd sn', b.op('ply', b.lit(1.5)))))).toBe('exact 2 window 2');
    expect(show(period(b.chain(b.signal('sine'), b.op('segment', b.lit(2.5)))))).toBe('exact 2 window 2');
    expect(show(period(b.ctl('s', 'bd sn', b.op('ply', b.lit(2)))))).toBe('exact 1 window 1');
  });

  test('[P-B] fast(0) and negative factors are unknown, not silence', () => {
    expect(show(period(b.ctl('s', 'bd', b.op('fast', b.lit(0)))))).toBe('unknown unsupported-op');
    expect(show(period(b.ctl('s', 'bd', b.op('fast', b.lit(-1)))))).toBe('unknown unsupported-op');
  });
});

describe('the lattice (§3)', () => {
  test('a literal in an Arg position is Any, not 1', () => {
    // If `.gain(0.5)` folded in as 1, this period-1/2 chain would be reported as 1.
    const p = b.ctl('s', 'bd', b.op('fast', b.lit(2)), b.op('gain', b.lit(0.5)));
    expect(show(period(p))).toBe('exact 1/2 window 1');
  });

  test('a patterned value argument does contribute its period', () => {
    const p = b.ctl('s', 'bd', b.op('gain', b.m(b.alt(b.num(0.5), b.num(1)))));
    expect(show(period(p))).toBe('exact 2 window 2');
  });

  test('Unknown absorbs Aperiodic — deliberate imprecision', () => {
    const p = b.chain(
      b.call(
        'stack',
        b.arg(b.chain(b.call('s', b.m(b.mfast(b.step('bd'), b.num(8)))), b.op('degradeBy', b.lit(0.5)))),
        b.arg(b.chain(b.opaqueSource('mystery()'))),
      ),
    );
    expect(show(period(p))).toBe('unknown opaque');
  });

  test('an empty-ish document of only literals is exact 1', () => {
    expect(show(period(b.doc([b.layer(b.ctl('s', 'bd'))])))).toBe('exact 1 window 1');
  });

  test('period(Doc) is the LCM over layers', () => {
    const d = b.doc([
      b.layer(b.ctl('s', 'bd', b.op('slow', b.lit(3))), { id: 'a' }),
      b.layer(b.ctl('s', 'sn', b.op('slow', b.lit(4))), { id: 'b', orbit: 1 }),
    ]);
    expect(show(period(d))).toBe('exact 12 window 12');
  });

  test('a recursive bind is unknown, not a stack overflow', () => {
    const d = b.doc([b.layer(b.chain(b.ref('loop')))], [
      { kind: 'bind', name: 'loop', value: b.chain(b.ref('loop'), b.op('fast', b.lit(2))) },
    ]);
    expect(show(period(d))).toBe('unknown recursive-bind');
  });

  test('a preamble bind resolves', () => {
    const d = b.doc([b.layer(b.chain(b.ref('bass'), b.op('slow', b.lit(2))))], [
      { kind: 'bind', name: 'bass', value: b.chain(b.call('note', b.m(b.alt(b.num(0), b.num(3), b.num(5))))) },
    ]);
    expect(show(period(d))).toBe('exact 6 window 6');
  });

  test('the overflow guard fires instead of saturating', () => {
    // Coprime slows whose LCM passes the bound must report unknown('overflow'), never a lie.
    const p = b.chain(
      b.call(
        'stack',
        b.arg(b.ctl('s', 'a', b.op('slow', b.lit(1_000_003)))),
        b.arg(b.ctl('s', 'b', b.op('slow', b.lit(1_000_033)))),
      ),
    );
    expect(show(period(p))).toBe('unknown overflow');
  });
});
