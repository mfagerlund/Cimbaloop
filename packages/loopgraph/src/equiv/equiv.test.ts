import { describe, expect, test } from 'vitest';
import { rational, toString } from '../rational.ts';
import {
  DiagnosticSink,
  EXCLUDED,
  FANOUT,
  WHITELIST,
  canonHapValue,
  noteToMidi,
  renderKey,
  scoreObs,
  type NormHap,
  type Observation,
} from './index.ts';

const R = (n: number, d = 1) => rational(BigInt(n), BigInt(d));
const GRID = R(1, 16);

const hap = (begin: [number, number], dur: [number, number], value: Record<string, unknown>): NormHap => {
  const { values, unknown } = canonHapValue(value, new DiagnosticSink());
  return { begin: R(...begin), dur: R(...dur), values, unknown };
};

const obs = (haps: NormHap[], window = R(1)): Observation => ({
  window,
  capped: false,
  seed: 0,
  haps,
  signals: [],
  diagnostics: [],
});

// ───────────────────────────────────────────────────────────────────────────────────────────

describe('§5.4 — the whitelist must cover every key a whitelisted control can fan out to', () => {
  test('❗the invariant, checked rather than asserted', () => {
    // This is the rule that surfaced `hpenv` and `shapevol` as gaps in §4's table. `createParam`
    // spreads an array value across the registered names positionally, and mini-notation's `:` is
    // what produces the array — so `.lpf("800:.5")` writes `resonance` whether or not §4 listed
    // it. A missed key is not an error anywhere: it is silently dropped, and an `emit` that loses
    // it passes its own roundtrip test.
    const gaps: string[] = [];
    for (const [primary, names] of FANOUT) {
      if (!WHITELIST.has(primary)) continue;
      for (const n of names) if (!WHITELIST.has(n) && !EXCLUDED.has(n)) gaps.push(`${primary} -> ${n}`);
    }
    expect(gaps).toEqual([]);
  });

  test('the two keys that rule added are present and tiered with their primary', () => {
    expect(WHITELIST.get('hpenv')?.tier).toBe(WHITELIST.get('lpenv')?.tier);
    expect(WHITELIST.get('shapevol')?.tier).toBe(WHITELIST.get('shape')?.tier);
  });

  test('a fan-out primary that is NOT whitelisted imposes nothing', () => {
    // `tremolo` fans out four ways and is deliberately unclassified; §4's shadow key covers it.
    expect(WHITELIST.has('tremolo')).toBe(false);
    expect(FANOUT.get('tremolo')).toHaveLength(4);
  });
});

describe('§5.2 — non-finite and degenerate numbers', () => {
  const canon = (v: Record<string, unknown>) => {
    const sink = new DiagnosticSink();
    return { ...canonHapValue(v, sink), codes: sink.items.map((d) => d.code) };
  };

  test('NaN is equal to itself and to nothing else — a roundtrip preserving it IS faithful', () => {
    const a = canon({ gain: NaN });
    expect(a.values.get('gain')).toEqual({ t: 'nan' });
    expect(a.codes).toContain('nan');
  });

  test('±Infinity keeps its sign and never meets a quantum', () => {
    expect(canon({ gain: Infinity }).values.get('gain')).toEqual({ t: 'inf', sign: 1 });
    expect(canon({ gain: -Infinity }).values.get('gain')).toEqual({ t: 'inf', sign: -1 });
  });

  test('-0 folds to +0, so two spellings of silence are one key', () => {
    expect(canon({ gain: -0 }).values.get('gain')).toEqual({ t: 'num', q: 0n, key: 'gain' });
    expect(canon({ gain: 0 }).values.get('gain')).toEqual({ t: 'num', q: 0n, key: 'gain' });
  });

  test('an object under a whitelisted key is dropped and reported — a whitelist bug, not a pattern bug', () => {
    const a = canon({ gain: { nope: 1 } });
    expect(a.values.has('gain')).toBe(false);
    expect(a.codes).toContain('unscorableValue');
  });

  test('a bare hap value is the setStringParser failure, and it is surfaced', () => {
    // Without `setStringParser(mini)`, `s("bd sn")` is ONE hap holding the literal string
    // "bd sn". No error, plausible output — this is the diagnostic that makes it visible.
    expect(canon('bd sn' as unknown as Record<string, unknown>).codes).toContain('unscorableValue');
  });
});

describe('§5.1/§5.3 — declared types and quantisation', () => {
  const q = (v: Record<string, unknown>) => canonHapValue(v, new DiagnosticSink()).values;

  test('0.1 + 0.2 and 0.3 land on the same quantum', () => {
    expect(q({ gain: 0.1 + 0.2 }).get('gain')).toEqual(q({ gain: 0.3 }).get('gain'));
  });

  test('a numeric string under a num key is coerced; a num under a str key is rendered', () => {
    expect(q({ gain: '0.5' }).get('gain')).toEqual(q({ gain: 0.5 }).get('gain'));
    expect(q({ s: 3 }).get('s')).toEqual({ t: 'str', v: '3' });
  });

  test('a num key holding an unparseable string is KEPT, not coerced to NaN', () => {
    const sink = new DiagnosticSink();
    const v = canonHapValue({ gain: 'loud' }, sink).values.get('gain');
    expect(v).toEqual({ t: 'str', v: 'loud' });
    expect(sink.items.map((d) => d.code)).toContain('unscorableValue');
  });

  test('cutoff’s quantum is coarser than gain’s, and it is per key', () => {
    // 1e-3 vs 1e-6: two cutoffs 0.4 Hz apart are the same filter, two gains 0.4 apart are not.
    expect(q({ cutoff: 800 }).get('cutoff')).toEqual(q({ cutoff: 800.0004 }).get('cutoff'));
    expect(q({ gain: 0.8 }).get('gain')).not.toEqual(q({ gain: 0.8004 }).get('gain'));
  });

  test('§5.6 lists are ordered and recurse — chord inversion is musical information', () => {
    expect(q({ gain: [0.1, 0.2] })).not.toEqual(q({ gain: [0.2, 0.1] }));
    expect(q({ gain: [[0.1]] }).get('gain')).toEqual({ t: 'list', v: [{ t: 'list', v: [{ t: 'num', q: 100000n, key: 'gain' }] }] });
  });
});

describe('§6.2 — the pitch rule is hap-local', () => {
  const key = (h: NormHap, tier: 1 | 2 | 3 | 4) => scoreObs(obs([h]), obs([h]), GRID).tiers[tier - 1]!.f1;

  test('`n` is pitch iff the hap carries no note and no s', () => {
    // Reading the IR to decide this would make two patterns producing identical haps score
    // differently — D4 and P2 head-on.
    const pitchN = hap([0, 1], [1, 4], { n: 3 });
    const indexN = hap([0, 1], [1, 4], { s: 'bd', n: 3 });
    // Same value, different role: as pitch it is invisible to tier 3; as an index it is not.
    const vsNothing = scoreObs(obs([pitchN]), obs([hap([0, 1], [1, 4], {})]), GRID);
    const vsBd = scoreObs(obs([indexN]), obs([hap([0, 1], [1, 4], { s: 'bd' })]), GRID);
    expect(vsNothing.tiers[1].f1).toBe(0); // tier 2 separates them
    expect(vsBd.tiers[1].f1).toBe(1); // tier 2 cannot see an index...
    expect(vsBd.tiers[2].f1).toBe(0); // ...tier 3 can
    expect(key(pitchN, 1)).toBe(1);
  });

  test('three spellings of one pitch are one key', () => {
    const spellings = ['c', 'C3', 'c3'].map((n) => hap([0, 1], [1, 4], { note: n }));
    const asMidi = hap([0, 1], [1, 4], { note: 48 });
    for (const s of spellings) expect(scoreObs(obs([s]), obs([asMidi]), GRID).matchPct).toBe(100);
  });
});

describe('§7 — edge cases', () => {
  test('§7.1 both sides empty is 100% and reflexive, not 0%', () => {
    const r = scoreObs(obs([]), obs([]), GRID);
    expect(r.matchPct).toBe(100);
    expect(r.playerEmpty && r.targetEmpty).toBe(true);
  });

  test('§7.1 an empty TARGET is a level-authoring bug and says so', () => {
    const r = scoreObs(obs([hap([0, 1], [1, 4], { s: 'bd' })]), obs([]), GRID);
    expect(r.matchPct).toBe(0);
    expect(r.targetEmpty).toBe(true);
    expect(r.diagnostics.map((d) => d.code)).toContain('emptyTarget');
  });

  test('§7.4 the duration clamp — without it every short hap matches every other', () => {
    // 1/64 and 1/128 both quantise to 0 grid units at 1/16. The clamp makes them 1, which is not
    // "correct" so much as "not silently collapsing every ornament onto every other".
    const a = hap([0, 1], [1, 64], { s: 'bd' });
    const b = hap([0, 1], [1, 128], { s: 'bd' });
    expect(scoreObs(obs([a]), obs([b]), GRID).tiers[0].f1).toBe(1);
    expect(renderKey(a)).not.toBe(renderKey(b)); // exact() still separates them
  });

  test('§7.4 the wrap is what stops every early answer losing a hit at the loop seam', () => {
    const seam = hap([63, 64], [1, 4], { s: 'bd' }); // quantises to 16, wraps to 0
    const home = hap([0, 1], [1, 4], { s: 'bd' });
    expect(scoreObs(obs([seam]), obs([home]), GRID).tiers[0].f1).toBe(1);
  });

  test('§4 score() drops the unknown-key shadow that exact() compares', () => {
    // The game must not grade a player on a key it cannot explain.
    const withCtl = hap([0, 1], [1, 4], { s: 'bd', tremolo: 1 });
    const without = hap([0, 1], [1, 4], { s: 'bd' });
    expect(withCtl.unknown).toEqual(['tremolo']);
    expect(scoreObs(obs([withCtl]), obs([without]), GRID).matchPct).toBe(100);
    expect(renderKey(withCtl)).not.toBe(renderKey(without));
  });

  test('§6.3 multiplicity survives — two identical haps are not one', () => {
    const h = hap([0, 1], [1, 4], { s: 'bd' });
    const r = scoreObs(obs([h, h]), obs([h]), GRID);
    expect(r.tiers[0].matched).toBe(1);
    expect(r.tiers[0].f1).toBeCloseTo(2 / 3, 12);
  });
});

describe('§5.7 — key rendering', () => {
  test('numbers never print as floats, and the sign survives', () => {
    const h = hap([-1, 3], [1, 4], { gain: 0.5 });
    expect(renderKey(h)).toContain('b=-1/3');
    expect(renderKey(h)).toContain('gain=Q500000');
    expect(renderKey(h)).not.toContain('0.5');
  });

  test('±1/3 do not collide — the Fraction sign trap, at the key level', () => {
    expect(toString(R(-1, 3))).not.toBe(toString(R(1, 3)));
  });
});

describe('§6.2 — note grammar', () => {
  test('the flat/pitch-class ambiguity of `b` resolves the way Strudel resolves it', () => {
    expect(noteToMidi('b3')).toBe(59); // B natural
    expect(noteToMidi('bb3')).toBe(58); // B flat
    expect(noteToMidi('c')).toBe(48); // bare name defaults to octave 3
  });
});
