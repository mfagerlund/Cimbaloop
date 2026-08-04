/**
 * Spike A / 8 — **`equiv.md` §10's 36 test vectors, run against the real engine.**
 *
 * The spec calls this "Phase 1's suite, directly". It lives in the spikes rather than in the
 * package for the same reason `07-eval-differential.test.ts` does: `packages/loopgraph` does not
 * import Strudel, so the only place these can run is where Strudel is loaded.
 *
 * Agreement with a *specification* is agreement with something we wrote. These are the vectors
 * that make `equiv` a claim about the engine.
 */
import { describe, expect, test } from 'vitest';
import '@strudel/tonal';
import { core } from './harness.ts';
import {
  type Clock,
  type ExactResult,
  type ScoreResult,
  EXACT_LIMITS,
  SIGNAL_VALUE_KEY,
  exact,
  noteToMidi,
  observe,
  score,
} from '@cimbaloop/loopgraph/equiv';
import { type Rational, rational, toString } from '@cimbaloop/loopgraph/rational';

// ── the injected boundary ──────────────────────────────────────────────────────────────────

/**
 * The three lines `observe.ts` promises the caller needs. Note `Fraction(toString(q))` — the
 * **string** form. `Fraction(1, 96)` is `1`, because Strudel's wrapper silently ignores a second
 * argument (Spike A / 3), and that trap is why `Clock` hands over `Rational`s.
 */
const clock: Clock = {
  makeState: (b, e, controls) =>
    new core.State(new core.TimeSpan(core.Fraction(toString(b)), core.Fraction(toString(e))), controls),
};

const R = (n: number, d = 1) => rational(BigInt(n), BigInt(d));
const GRID = R(1, 16);
const W1 = R(1);

const ex = (p: unknown, q: unknown, window: Rational = W1): ExactResult =>
  exact(p as never, q as never, { window, clock, limits: EXACT_LIMITS });

const sc = (player: unknown, target: unknown, window: Rational = W1): ScoreResult =>
  score(player as never, target as never, GRID, { window, clock });

/** Rounded, because `matchPct` is a float mean and the spec quotes it to one place. */
const pct = (r: ScoreResult) => Math.round(r.matchPct * 10) / 10;

const broken = () =>
  new core.Pattern(() => {
    throw new Error('BOOM');
  });

// ── §10, V1–V25: the oracle ────────────────────────────────────────────────────────────────

describe('equiv.md §10 — exact()', () => {
  test('V1 reflexivity', () => {
    expect(ex(core.s('bd sn'), core.s('bd sn')).status).toBe('equal');
  });

  test('V2 spelling is irrelevant (D4)', () => {
    expect(ex(core.s('bd*4'), core.s('bd bd bd bd')).status).toBe('equal');
  });

  test('V3 .fast(2) equals the written-out form', () => {
    expect(ex(core.s('bd').fast(2), core.s('bd bd')).status).toBe('equal');
  });

  test('V4 order matters — 2 missing, 2 extra', () => {
    const r = ex(core.s('bd sn'), core.s('sn bd'));
    expect(r.status).toBe('differs');
    if (r.status !== 'differs') return;
    expect(r.discrete.missing).toHaveLength(2);
    expect(r.discrete.extra).toHaveLength(2);
  });

  test('V5 ❗the anti-tolerance vector: 1/128 of displacement must FAIL the oracle', () => {
    // The one that would silently pass if `exact` reused `score`'s grid. Time is exact.
    expect(ex(core.s('bd sn'), core.s('bd sn').early(1 / 128)).status).toBe('differs');
  });

  test('V6 the window is the MAX of the two periods, not each side’s own', () => {
    // Over window 2. With each side on its own period both are "bd sn every cycle" and equal.
    expect(ex(core.s('bd sn'), core.s('bd sn').slow(2), R(2)).status).toBe('differs');
  });

  test('V7 silence equals silence, both ok, 0 haps', () => {
    expect(ex(core.silence, core.silence).status).toBe('equal');
    const o = observe(core.silence as never, { window: W1, clock, sampleSignals: false });
    expect(o.status).toBe('ok');
    if (o.status === 'ok') expect(o.obs.haps).toHaveLength(0);
  });

  test('V8 sine equals sine — 0 discrete haps, the continuous relation carries it', () => {
    expect(ex(core.sine, core.sine).status).toBe('equal');
  });

  test('V9 ❗sine differs from saw — §3’s entire reason for existing', () => {
    const r = ex(core.sine, core.saw);
    expect(r.status).toBe('differs');
    if (r.status !== 'differs') return;
    expect(r.discrete.missing).toHaveLength(0); // invisible to the onset filter...
    expect(r.discrete.extra).toHaveLength(0);
    expect(r.continuous.keys.map((k) => k.key)).toEqual([SIGNAL_VALUE_KEY]); // ...caught here
  });

  test('V10 sine differs from silence — key present on one side only', () => {
    const r = ex(core.sine, core.silence);
    expect(r.status).toBe('differs');
    if (r.status === 'differs') expect(r.continuous.keys).toHaveLength(1);
  });

  test('V11 orbit is excluded (P9), so two orbits are equal', () => {
    expect(ex(core.s('bd').orbit(1), core.s('bd').orbit(2)).status).toBe('equal');
  });

  test('V12 an inaudible draw control is excluded', () => {
    expect(ex(core.s('bd').color('red'), core.s('bd')).status).toBe('equal');
  });

  test('V13 no default substitution — an explicit control is not an absent one', () => {
    expect(ex(core.s('bd').gain(0.8), core.s('bd')).status).toBe('differs');
  });

  test('V14 s("bd:3") is control expansion, and equals .n(3)', () => {
    expect(ex(core.s('bd:3'), core.s('bd').n(3)).status).toBe('equal');
  });

  test('V15 aliases resolve before the hap exists — lpf is cutoff', () => {
    expect(ex(core.s('bd').lpf(800), core.s('bd').cutoff(800)).status).toBe('equal');
  });

  test('V16 0.1 + 0.2 is absorbed by the 1e-6 quantum', () => {
    expect(ex(core.s('bd').gain(0.1 + 0.2), core.s('bd').gain(0.3)).status).toBe('equal');
  });

  test('V17 3.3e-5 is not — quantisation is not a licence to be approximately right', () => {
    expect(ex(core.s('bd').gain(1 / 3), core.s('bd').gain(0.3333)).status).toBe('differs');
  });

  test('V18 multiplicity is preserved — two bd is not one bd', () => {
    expect(ex(core.stack(core.s('bd'), core.s('bd')), core.s('bd')).status).toBe('differs');
  });

  test('V19 ❗empty is not threw — a broken pattern is an error, never equal to silence', () => {
    const r = ex(broken(), core.silence);
    expect(r.status).toBe('error');
    if (r.status === 'error') expect(r.side).toBe('left');
  });

  test('V20 ❗two throws are not equal to each other', () => {
    // "Both broken the same way" is not evidence of a faithful roundtrip.
    const r = ex(broken(), broken());
    expect(r.status).toBe('error');
    if (r.status === 'error') expect(r.side).toBe('both');
  });

  test('V21 ❗CORRECTED — the FIRST `?` has ordinal 0, so it IS degradeBy(0.5)', () => {
    // The spec expects `differs`. Measured, they are hap-identical: `?` seeds from its ordinal
    // position in the parsed string (P8), and the first one's offset is zero — which is exactly
    // what a bare `degradeBy(0.5)` uses. The vector as written tested nothing.
    expect(ex(core.s('bd*8?'), core.s('bd*8').degradeBy(0.5)).status).toBe('equal');
  });

  test('V21b ❗what V21 meant: the SECOND `?` in a string is seeded differently', () => {
    // One string with two `?` versus two strings with one `?` each. The bare `hh*8?` gets
    // ordinal 0 and degrades like `bd*8?`; the same text *inside* the stack gets ordinal 1 and
    // degrades differently. This is the P8 evidence, and it is an `emit` bug class with teeth:
    // **splitting a mini string, or reordering it, silently re-seeds every `?` after the split.**
    // It is also why O9 bars stochastic operators from removable layers.
    const together = core.s('[bd*8?, hh*8?]');
    const apart = core.stack(core.s('bd*8?'), core.s('hh*8?'));
    expect(ex(together, apart).status).toBe('differs');
  });

  test('V22 the unknown-key name shadow catches emit DELETING a control', () => {
    // The spec writes `.someUnknownCtl()`, which does not exist — an unregistered name is not on
    // `Pattern.prototype` at all. `tremolo` is the honest substitute: a **real** Strudel control
    // that our whitelist has not classified, which is precisely the case §4 describes.
    expect(ex(core.s('bd').tremolo(1), core.s('bd')).status).toBe('differs');
  });

  test('V23 ...and by design does NOT catch emit CHANGING its value — the named hole', () => {
    expect(ex(core.s('bd').tremolo(1), core.s('bd').tremolo(2)).status).toBe('equal');
  });

  test('V24 the onset filter drops the tail of the previous cycle', () => {
    const o = observe(core.s('bd').late(1 / 2) as never, { window: W1, clock, sampleSignals: false });
    expect(o.status).toBe('ok');
    if (o.status === 'ok') expect(o.obs.haps).toHaveLength(1);
  });

  test('V25 seed threading is visible for a non-stochastic pattern', () => {
    const at = (seed: number) => observe(core.s('bd*4') as never, { window: W1, seed, clock, sampleSignals: false });
    const a = at(0);
    const b = at(1);
    expect(a.status).toBe('ok');
    expect(b.status).toBe('ok');
    if (a.status !== 'ok' || b.status !== 'ok') return;
    expect(a.obs.haps.map((h) => toString(h.begin))).toEqual(b.obs.haps.map((h) => toString(h.begin)));
    expect(a.obs.seed).toBe(0);
    expect(b.obs.seed).toBe(1);
  });
});

// ── §10, V26–V36: the game ─────────────────────────────────────────────────────────────────

describe('equiv.md §10 — score()', () => {
  test('V26 the first state of every level: empty player, 0%, "start building"', () => {
    const r = sc(core.silence, core.s('bd*4'));
    expect(r.status).toBe('ok');
    expect(r.matchPct).toBe(0);
    expect(r.playerEmpty).toBe(true);
  });

  test('V27 identical is 100% and all four tiers are 1', () => {
    const r = sc(core.s('bd*4'), core.s('bd*4'));
    expect(r.matchPct).toBe(100);
    expect(r.tiers.map((t) => t.f1)).toEqual([1, 1, 1, 1]);
  });

  test('V28 right rhythm, wrong sound — tiers 1 and 2 hold, tier 3 fails', () => {
    const r = sc(core.s('sd*4'), core.s('bd*4'));
    expect(r.tiers[0].f1).toBe(1);
    expect(r.tiers[1].f1).toBe(1); // pitch is ⊥ on both sides, so tier 2 collapses onto tier 1
    expect(r.tiers[2].f1).toBe(0);
    expect(pct(r)).toBe(66.7);
  });

  test('V29 a quarter-step early still snaps home, and the seam hap wraps 16→0', () => {
    expect(sc(core.s('bd*4').early(1 / 64), core.s('bd*4')).matchPct).toBe(100);
  });

  test('V30 an exact half-step early ties toward +∞ — onto the target', () => {
    expect(sc(core.s('bd*4').early(1 / 32), core.s('bd*4')).matchPct).toBe(100);
  });

  test('V31 ❗the same tie half a step LATE rounds away. §7.4’s named asymmetry', () => {
    // Not a bug. Deterministic, identical on both sides, and any tie rule has a discontinuity.
    expect(sc(core.s('bd*4').late(1 / 32), core.s('bd*4')).tiers[0].f1).toBe(0);
  });

  test('V32 ❗tier 4 never gates a win — gain is wrong and the level is still 100%', () => {
    const r = sc(core.s('bd*4').gain(0.5), core.s('bd*4'));
    expect(r.matchPct).toBe(100);
    expect(r.tiers[3].f1).toBe(0);
  });

  test('V33 multiplicity in F1: matched 1, P 1/2, R 1 ⇒ 2/3', () => {
    const r = sc(core.stack(core.s('bd'), core.s('bd')), core.s('bd'));
    expect(r.tiers[0].matched).toBe(1);
    expect(r.tiers[0].precision).toBe(0.5);
    expect(r.tiers[0].recall).toBe(1);
    expect(r.tiers[0].f1).toBeCloseTo(2 / 3, 12);
  });

  test('V34 ❗"c" and "C3" are one pitch — the note-name normalisation §6.2 demands', () => {
    // Without it the two sides carry the strings "c" and "C3" and differ at tier 2, which would
    // score every level whose author spelled notes differently from its target at zero.
    const r = sc(core.note('c e g'), core.n('0 2 4').scale('C:major'));
    expect(r.matchPct).toBe(100);
    expect([noteToMidi('c'), noteToMidi('C3')]).toEqual([48, 48]);
  });

  test('V35 a broken PLAYER is playerError with no throw at the call site', () => {
    const r = sc(broken(), core.s('bd*4'));
    expect(r.status).toBe('playerError');
    expect(r.matchPct).toBe(0);
    expect(r.playerFailure?.status).toBe('threw');
  });

  test('V36 a broken TARGET is targetError — the level is broken, not the player', () => {
    const r = sc(core.s('bd*4'), broken());
    expect(r.status).toBe('targetError');
  });
});

// ── the differential the spec asks for by name ─────────────────────────────────────────────

describe('§6.2 — note-name → MIDI agrees with Strudel over the whole grammar', () => {
  test('every name × accidental × octave the regex admits', () => {
    const names = ['c', 'd', 'e', 'f', 'g', 'a', 'b', 'C', 'D', 'E', 'F', 'G', 'B'];
    const accidentals = ['', '#', 'b', 's', 'f', '##', 'bb', '#b', 'sf'];
    const octaves = ['', '0', '1', '3', '4', '9', '-1'];
    let checked = 0;
    for (const n of names) {
      for (const a of accidentals) {
        for (const o of octaves) {
          const spelling = `${n}${a}${o}`;
          expect(noteToMidi(spelling), spelling).toBe(core.noteToMidi(spelling));
          checked++;
        }
      }
    }
    expect(checked).toBe(names.length * accidentals.length * octaves.length);
  });

  test('a bare name defaults to octave 3, and c4 is 60 — the off-by-one that reads wrong', () => {
    expect([noteToMidi('c'), noteToMidi('c3'), noteToMidi('c4')]).toEqual([48, 48, 60]);
    expect([noteToMidi('cs3'), noteToMidi('c#3'), noteToMidi('db3')]).toEqual([49, 49, 49]);
  });

  test('non-notes return undefined rather than throwing, where Strudel throws', () => {
    expect(noteToMidi('kick')).toBeUndefined();
    expect(() => core.noteToMidi('kick')).toThrow();
  });
});

// ── §5.4's completeness rule, checked against the engine rather than the source ────────────

describe('§5.4 — the control fan-out is real, and the whitelist must cover it', () => {
  const valueOf = (p: unknown) => (p as { queryArc(a: number, b: number): { value: unknown }[] }).queryArc(0, 1)[0]!.value;

  test('mini-notation `:` fans a control across its registered names', () => {
    expect(valueOf(core.s('bd').lpf('800:0.5'))).toMatchObject({ cutoff: 800, resonance: 0.5 });
    expect(valueOf(core.s('bd').room('.5:8'))).toMatchObject({ room: 0.5, size: 8 });
    expect(valueOf(core.s('bd:3:0.8'))).toMatchObject({ s: 'bd', n: 3, gain: 0.8 });
  });

  test('❗a fanned-out key the whitelist missed would be silently lost', () => {
    // `hpenv` and `shapevol` are exactly this case, and are why they were added to §4's table.
    expect(ex(core.s('bd').hpf('800:0.5:2'), core.s('bd').hpf('800:0.5:9')).status).toBe('differs');
    expect(ex(core.s('bd').shape('0.3:0.7'), core.s('bd').shape('0.3:0.2')).status).toBe('differs');
  });

  test('a single-name control given an array keeps the array (§5.6), ordered', () => {
    expect(ex(core.s('bd').gain([0.5, 0.7]), core.s('bd').gain([0.5, 0.7])).status).toBe('equal');
    expect(ex(core.s('bd').gain([0.5, 0.7]), core.s('bd').gain([0.7, 0.5])).status).toBe('differs');
  });
});
