/**
 * Spike A / 5 — `specs/period.md` §9 Test 1, the main gate on `period.ts`.
 *
 * The unit tests in `packages/loopgraph/src/period.test.ts` check the algorithm against the
 * spec's table; they cannot catch the case where the spec and the algorithm agree and Strudel
 * disagrees with both. This does: every fixture is written twice, once as a real Strudel
 * expression and once as IR, and the computed period is checked against actual haps.
 *
 * **The repetition property.** For a computed period `q`, query `[t₀, t₀ + 3q)`, split it into
 * three windows of `q`, translate window `i` back by `i·q` in exact rationals, and require the
 * three to be identical. Run at `t₀ = 0` and `t₀ ≠ 0`, because a rule that re-bases on the cycle
 * boundary passes at 0 and fails everywhere else.
 *
 * This is a soundness check, not a minimality check. A period that is too long passes and is
 * harmless; a period that is a proper fraction of the true one fails here, which is the whole
 * point — that is the error that silently certifies a wrong pattern as equivalent.
 */
import { describe, expect, test } from 'vitest';
import * as b from '@cimbaloop/loopgraph/build';
import { period, type Period } from '@cimbaloop/loopgraph/period';
import { type Rational, toString as ratStr } from '@cimbaloop/loopgraph/rational';
import type { Chain } from '@cimbaloop/loopgraph/ir';
import { core, mini } from './harness.ts';

/** Onsets in `[from, from + len)`, rebased to 0 and rendered exactly. */
function windowFingerprint(pattern: any, from: any, len: any): string {
  const round = (_k: string, v: unknown) => (typeof v === 'number' ? Number(v.toFixed(9)) : v);
  const haps = pattern.query(new core.State(new core.TimeSpan(from, from.add(len))));
  return haps
    .filter((h: any) => h.hasOnset())
    .map((h: any) => `${h.whole.begin.sub(from).toFraction()}|${JSON.stringify(h.value, round)}`)
    .sort()
    .join(' ');
}

/** Strudel `Fraction` from our `Rational` — note Fraction(n, d) silently drops `d` (Spike A). */
const frac = (q: Rational) => core.Fraction(`${q.n}/${q.d}`);

function assertRepeats(pattern: any, cycles: Rational, starts: string[]) {
  const len = frac(cycles);
  for (const t0 of starts) {
    const base = core.Fraction(t0);
    const w = [0, 1, 2].map((i) => windowFingerprint(pattern, base.add(len.mul(i)), len));
    expect(w[1], `window 1 vs 0 at t0=${t0}, q=${ratStr(cycles)}`).toBe(w[0]);
    expect(w[2], `window 2 vs 0 at t0=${t0}, q=${ratStr(cycles)}`).toBe(w[0]);
  }
}

/** A fixture is the same pattern said twice: once to Strudel, once to us. */
interface Fixture {
  name: string;
  pattern: () => any;
  ir: Chain;
  expect: string;
}

const show = (p: Period): string =>
  p.kind === 'exact' || p.kind === 'exceeds' ? `${p.kind} ${ratStr(p.cycles)}` : `${p.kind} ${p.kind === 'unbounded' ? p.reason : p.reason}`;

const FIXTURES: Fixture[] = [
  {
    name: 's("bd sn")',
    pattern: () => core.s('bd sn'),
    ir: b.ctl('s', 'bd sn'),
    expect: 'exact 1',
  },
  {
    name: 's("bd sn").slow(4)',
    pattern: () => core.s('bd sn').slow(4),
    ir: b.ctl('s', 'bd sn', b.op('slow', b.lit(4))),
    expect: 'exact 4',
  },
  {
    name: 's("bd").fast(2/3)',
    pattern: () => core.s('bd').fast(2 / 3),
    ir: b.ctl('s', 'bd', b.op('fast', b.lit(2 / 3))),
    expect: 'exact 3/2',
  },
  {
    name: 's("<bd <sn cp>>")  [P-A]',
    pattern: () => core.s('<bd <sn cp>>'),
    ir: b.chain(b.call('s', b.m(b.alt(b.step('bd'), b.alt(b.step('sn'), b.step('cp')))))),
    expect: 'exact 4',
  },
  {
    name: 's("bd <sn cp>")',
    pattern: () => core.s('bd <sn cp>'),
    ir: b.chain(b.call('s', b.m(b.seq(b.step('bd'), b.alt(b.step('sn'), b.step('cp')))))),
    expect: 'exact 2',
  },
  {
    name: 's("bd sn cp").every(3, rev)  [P-C]',
    pattern: () => core.s('bd sn cp').every(3, (x: any) => x.rev()),
    ir: b.ctl('s', 'bd sn cp', b.op('every', b.lit(3), b.opref('rev'))),
    expect: 'exact 3',
  },
  {
    name: 's("a b c d").iter(4)  [P-C]',
    pattern: () => core.s('a b c d').iter(4),
    ir: b.ctl('s', 'a b c d', b.op('iter', b.lit(4))),
    expect: 'exact 4',
  },
  {
    name: 's("bd sn").slow(5).every(3, x => x.fast(2))',
    pattern: () => core.s('bd sn').slow(5).every(3, (x: any) => x.fast(2)),
    ir: b.ctl(
      's',
      'bd sn',
      b.op('slow', b.lit(5)),
      b.op('every', b.lit(3), b.lam('x', b.chain(b.ref('x'), b.op('fast', b.lit(2))))),
    ),
    expect: 'exact 15',
  },
  {
    name: 'stack(s("bd").slow(3), s("sn").slow(4))',
    pattern: () => core.stack(core.s('bd').slow(3), core.s('sn').slow(4)),
    ir: b.chain(
      b.call(
        'stack',
        b.arg(b.ctl('s', 'bd', b.op('slow', b.lit(3)))),
        b.arg(b.ctl('s', 'sn', b.op('slow', b.lit(4)))),
      ),
    ),
    expect: 'exact 12',
  },
  {
    name: 's("bd sn").fast("<1 2>")  [P-D]',
    pattern: () => core.s('bd sn').fast(mini('<1 2>')),
    ir: b.ctl('s', 'bd sn', b.op('fast', b.m(b.alt(b.num(1), b.num(2))))),
    expect: 'exact 2',
  },
  {
    name: 's("<a b c d>").fast("<1 2>")  [P-D, the hard one]',
    pattern: () => core.s('<a b c d>').fast(mini('<1 2>')),
    ir: b.chain(
      b.call('s', b.m(b.alt(b.step('a'), b.step('b'), b.step('c'), b.step('d')))),
      b.op('fast', b.m(b.alt(b.num(1), b.num(2)))),
    ),
    expect: 'exact 4',
  },
  {
    name: 's("bd sn").ply(1.5)  [P-G]',
    pattern: () => core.s('bd sn').ply(1.5),
    ir: b.ctl('s', 'bd sn', b.op('ply', b.lit(1.5))),
    expect: 'exact 2',
  },
  {
    name: 'sine.segment(2.5)  [P-G]',
    pattern: () => core.sine.segment(2.5),
    ir: b.chain(b.signal('sine'), b.op('segment', b.lit(2.5))),
    expect: 'exact 2',
  },
  {
    name: 'arrange([2, "<a b c>"], [1, "z"])  [P-F]',
    pattern: () => (core as any).arrange([2, core.s('<a b c>')], [1, core.s('z')]),
    ir: b.chain(
      b.call(
        'arrange',
        b.section(2, b.chain(b.call('s', b.m(b.alt(b.step('a'), b.step('b'), b.step('c')))))),
        b.section(1, b.ctl('s', 'z')),
      ),
    ),
    expect: 'exact 9',
  },
  {
    name: 's("bd*4").fast(2)',
    pattern: () => core.s('bd*4').fast(2),
    ir: b.chain(b.call('s', b.m(b.mfast(b.step('bd'), b.num(4)))), b.op('fast', b.lit(2))),
    expect: 'exact 1/8',
  },
  {
    name: 'note("0 1").euclid(3,8).slow(4)',
    pattern: () => core.note('0 1').euclid(3, 8).slow(4),
    ir: b.ctl('note', '0 1', b.op('euclid', b.lit(3), b.lit(8)), b.op('slow', b.lit(4))),
    expect: 'exact 4',
  },
  {
    name: 's("bd").off(0.25, x => x.fast(2))',
    pattern: () => core.s('bd').off(0.25, (x: any) => x.fast(2)),
    ir: b.ctl('s', 'bd', b.op('off', b.lit(0.25), b.lam('x', b.chain(b.ref('x'), b.op('fast', b.lit(2)))))),
    // lcm(1, 1/2) = lcm(1,1)/gcd(1,2) = 1 — the superimposed copy is faster, not longer.
    expect: 'exact 1',
  },
  {
    name: 's("bd sn").palindrome()',
    pattern: () => core.s('bd sn cp').palindrome(),
    ir: b.ctl('s', 'bd sn cp', b.op('palindrome')),
    expect: 'exact 2',
  },

  // ── ❗operands whose period is NOT 1 ───────────────────────────────────────────────────────
  //
  // Every fixture above this line feeds the operator a one-cycle pattern. For the whole
  // `every`/`chunk`/`iter` family that is precisely the case where the wrong rule and the right
  // one agree: `n ⊔ iT(x)` equals `n · iT(x)` whenever `gcd(n, iT(x)) = 1`, and it is 1. The
  // suite was green with the rule under-estimating by a factor of up to `n` — the one error
  // `period.md` §9 calls catastrophic and silent. These fixtures are the discriminating cases.
  {
    name: '❗s("<a b>").iter(2) — n · iT(x), not n ⊔ iT(x)',
    pattern: () => core.s('<a b>').iter(2),
    ir: b.chain(b.call('s', b.m(b.alt(b.step('a'), b.step('b')))), b.op('iter', b.lit(2))),
    expect: 'exact 4',
  },
  {
    name: '❗s("<a b c d>").iter(4)',
    pattern: () => core.s('<a b c d>').iter(4),
    ir: b.chain(
      b.call('s', b.m(b.alt(b.step('a'), b.step('b'), b.step('c'), b.step('d')))),
      b.op('iter', b.lit(4)),
    ),
    expect: 'exact 16',
  },
  {
    name: '❗s("<a b c d>").chunk(2, rev)',
    pattern: () => core.s('<a b c d>').chunk(2, (x: any) => x.rev()),
    ir: b.chain(
      b.call('s', b.m(b.alt(b.step('a'), b.step('b'), b.step('c'), b.step('d')))),
      b.op('chunk', b.lit(2), b.opref('rev')),
    ),
    expect: 'exact 8',
  },
  {
    name: '❗s("bd sn").brak() — a 2-cycle alternation, not a within-cycle op',
    pattern: () => core.s('bd sn').brak(),
    ir: b.ctl('s', 'bd sn', b.op('brak')),
    expect: 'exact 2',
  },
  {
    name: '❗s("bd sn").hurry(0.5) — hurry is fast, and 0.5 SLOWS it',
    pattern: () => core.s('bd sn').hurry(0.5),
    ir: b.ctl('s', 'bd sn', b.op('hurry', b.lit(0.5))),
    expect: 'exact 2',
  },
];

describe('period.ts agrees with the spec table', () => {
  for (const f of FIXTURES) {
    test(`${f.name} -> ${f.expect}`, () => {
      expect(show(period(f.ir))).toBe(f.expect);
    });
  }
});

describe('period.md §9 Test 1 — the repetition property, against real haps', () => {
  for (const f of FIXTURES) {
    test(f.name, () => {
      const p = period(f.ir);
      expect(p.kind, 'fixtures must all be computable').toBe('exact');
      if (p.kind !== 'exact') return;
      // t₀ ≠ 0 is the half that catches a rule which re-bases on the cycle boundary. The
      // offsets are deliberately not multiples of the period.
      assertRepeats(f.pattern(), p.cycles, ['0', '1/3', '7']);
    });
  }
});

describe('period.md §9 — the negative control', () => {
  test('a deliberately halved period FAILS the repetition property', () => {
    // Without this, a bug that made every rule return `q/2` would leave §9 Test 1 green,
    // because a too-short window is exactly what the test is supposed to catch.
    const p = core.s('<bd sn cp>'); // true period 3
    expect(() => assertRepeats(p, { n: 1n, d: 1n }, ['0'])).toThrow();
    expect(() => assertRepeats(p, { n: 3n, d: 1n }, ['0'])).not.toThrow();
  });

  test('an aperiodic pattern fails it at every candidate period', () => {
    const p = core.s('bd*8').degradeBy(0.5);
    for (const q of [1n, 2n, 4n, 8n, 16n]) {
      expect(() => assertRepeats(p, { n: q, d: 1n }, ['0'])).toThrow();
    }
  });

  test('❗period() is total — an unanalysable literal returns `unknown`, it does not throw', () => {
    // `period.md` §2 promises totality and the implementation did not have it: `1e999` is an
    // ordinary numeric literal that acorn hands over as `Infinity`, and it escaped as a
    // `RangeError` from `rational.ts`. A corpus sweep cannot tell a crash from a verdict.
    for (const bad of [Infinity, -Infinity, NaN]) {
      const p = period(b.ctl('s', 'bd', b.op('fast', b.lit(bad))));
      expect(p.kind, String(bad)).toBe('unknown');
    }
    // Several rules feed IR numbers straight to `BigInt`, which throws on anything fractional.
    // A `poly` whose step count is not an integer is the shortest example.
    expect(period(b.chain(b.call('s', b.m(b.poly([b.words('a b')], 2.5))))).kind).toBe('unknown');
  });

  test('❗the cycle-hashed selectors are aperiodic, and are reported as such', () => {
    // `shuffle`/`scramble`/`randcat` pick their branch from a hash of the cycle number. They
    // were missing from `APERIODIC_OPS`, so `s("a b c d").shuffle(4)` reported `exact 1` — the
    // period of the *unshuffled* pattern. Both halves are asserted: that Strudel really does
    // not repeat, and that we say so.
    const cases: { name: string; pattern: () => any; ir: Chain }[] = [
      { name: 'shuffle', pattern: () => core.s('a b c d').shuffle(4), ir: b.ctl('s', 'a b c d', b.op('shuffle', b.lit(4))) },
      { name: 'scramble', pattern: () => core.s('a b c d').scramble(4), ir: b.ctl('s', 'a b c d', b.op('scramble', b.lit(4))) },
    ];
    for (const c of cases) {
      expect(period(c.ir).kind, c.name).toBe('unbounded');
      for (const q of [1n, 2n, 4n, 8n]) {
        expect(() => assertRepeats(c.pattern(), { n: q, d: 1n }, ['0']), c.name).toThrow();
      }
    }
  });
});
