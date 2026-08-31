/**
 * Spike A / 7 — **D12's evidence**: is IR → Pattern faithful to evaluating the source?
 *
 * Each fixture is written twice — once as real Strudel source, once as IR — and the two are
 * required to produce **identical haps**. The source side goes through `evaluate()`, i.e. the
 * transpiler and `new Function`; the IR side never touches either. If they agree, then not
 * executing untrusted JavaScript costs us nothing observable, which is the whole of D12.
 *
 * This mirrors `05-period-differential.test.ts` on purpose. Agreement with a *specification* is
 * agreement with something we wrote; agreement with the real engine is a fact.
 */
import { describe, expect, test } from 'vitest';
import * as miniMod from '@strudel/mini';
import { core, mini } from './harness.ts';
import { evalDoc, emitMini, vocabulary, UnrepresentableError, VocabularyError, type Runtime } from '@cimbaloop/loopgraph/eval';
import { InvalidDocError } from '@cimbaloop/loopgraph/validate';
import type { Chain, Doc, MiniTree } from '@cimbaloop/loopgraph/ir';
import {
  alt, arg, call, chain, ctl, doc, elongate, euclid, lam, layer, lit, m, mfast, mstack,
  num, op, opref, ref, replicate, rest, seq, step, words,
} from '@cimbaloop/loopgraph/build';

// ── the whitelist ──────────────────────────────────────────────────────────────────────────

/**
 * The vocabulary, as a closed table. Note what is *absent*: `ref`, `mouseX`, `slider`, `fetch`,
 * `Function`, and every other name in the deny-list. They are not filtered out — there is
 * nowhere for them to be looked up from. A whitelist that resolved against `globalThis` would
 * be no whitelist at all, so the tests below assert that too.
 */
const VOCAB: Record<string, unknown> = {
  s: core.controls.s,
  note: core.controls.note,
  n: core.controls.n,
  gain: core.controls.gain,
  speed: core.controls.speed,
  orbit: core.controls.orbit,
  stack: core.stack,
  rev: core.rev,
  add: core.add,
  // Operators. These must be listed even though `Pattern.prototype` already carries them —
  // see the note in `applyOp`. Leaving them out is how the hole was found.
  fast: core.fast,
  slow: core.slow,
  off: core.off,
  jux: core.jux,
  every: core.every,
  iter: core.iter,
  // ❗Mini-notation constructs are operators too, and now clear the same whitelist: `<…>` is
  // `slowcat`, `[a, b]` is `stack`, `a(3,8)` is `euclid`. Before the gate they were reachable
  // from any vocabulary at all, including the empty one.
  slowcat: core.slowcat,
  euclid: core.euclid,
};

/** `vocabulary()` rather than `(name) => VOCAB[name]` — see PROTOTYPE_TRAPS in eval.ts. */
const RUNTIME: Runtime = {
  lookup: vocabulary(VOCAB),
  mini: (source) => mini(source),
  stack: (patterns) => core.stack(...(patterns as never[])),
  silence: core.silence,
};

// ── comparison ─────────────────────────────────────────────────────────────────────────────

interface HapLike {
  whole?: { begin: { valueOf(): unknown }; end: { valueOf(): unknown } };
  part: { begin: { valueOf(): unknown }; end: { valueOf(): unknown } };
  value: Record<string, unknown>;
}

/**
 * Hap fingerprint over `cycles`. Sorted, because `queryArc` returns structural rather than
 * chronological order; numbers rounded to 9dp, because two identical cycles can differ by an
 * ulp after enough rational arithmetic. Both facts measured in Spike A.
 */
function haps(pattern: unknown, cycles = 4): string {
  const p = pattern as { queryArc(a: number, b: number): HapLike[] };
  const num9 = (v: unknown) => (typeof v === 'number' ? v.toFixed(9) : String(v));
  const t = (x: { valueOf(): unknown }) => Number(x.valueOf()).toFixed(9);
  return p
    .queryArc(0, cycles)
    .map((h) => {
      const w = h.whole ? `${t(h.whole.begin)}-${t(h.whole.end)}` : '~';
      const v = Object.entries(h.value ?? {})
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, val]) => `${k}=${num9(val)}`)
        .join(',');
      return `${w}|${t(h.part.begin)}-${t(h.part.end)}|${v}`;
    })
    .sort()
    .join(';');
}

/** The source side: the transpiler and `new Function`, exactly as the product does today. */
async function viaEval(source: string): Promise<unknown> {
  const { evaluate } = await import('@strudel/transpiler');
  // The *whole* mini module: the transpiler rewrites every double-quoted string to
  // `m(value, offset)`, and `m` is a mini export. Scoping only `{ mini }` fails with
  // "m is not defined" — which is our harness, not the pattern.
  await core.evalScope(core, miniMod);
  return ((await evaluate(source)) as { pattern: unknown }).pattern;
}

/** `evalDoc` pins each layer's orbit (P9), so the source side must spell `.orbit(0)` too. */
const one = (c: Chain): Doc => doc([layer(c)]);

// ── fixtures ───────────────────────────────────────────────────────────────────────────────

const FIXTURES: { name: string; source: string; ir: Doc }[] = [
  {
    name: 'controls and a mini sequence',
    source: 's("bd sn").orbit(0)',
    ir: one(ctl('s', 'bd sn')),
  },
  {
    name: 'a tail operator',
    source: 's("bd sn").fast(2).orbit(0)',
    ir: one(ctl('s', 'bd sn', op('fast', lit(2)))),
  },
  {
    name: 'several controls in a chain',
    source: 's("bd*4").gain(0.8).speed(2).orbit(0)',
    ir: one(chain(call('s', m(mfast(words('bd'), num(4)))), op('gain', lit(0.8)), op('speed', lit(2)))),
  },
  {
    name: 'alternation — <a b c>',
    source: 's("<bd sn cp>").orbit(0)',
    ir: one(chain(call('s', m(alt(step('bd'), step('sn'), step('cp')))))),
  },
  {
    name: 'a rest, and a sample index',
    source: 's("bd:3 ~ sn").orbit(0)',
    ir: one(chain(call('s', m(seq(step('bd', 3), rest(), step('sn')))))),
  },
  {
    name: 'euclidean rhythm inside mini-notation',
    source: 's("bd(3,8)").orbit(0)',
    ir: one(chain(call('s', m(euclid(step('bd'), num(3), num(8)))))),
  },
  {
    name: 'a nested stack inside mini-notation',
    source: 's("[bd sn, hh*4]").orbit(0)',
    ir: one(chain(call('s', m(mstack(words('bd sn'), mfast(words('hh'), num(4))))))),
  },
  {
    name: 'replication and elongation',
    source: 's("bd!3 sn@2").orbit(0)',
    ir: one(chain(call('s', m(seq(replicate(step('bd'), 3), elongate(step('sn'), 2)))))),
  },
  {
    name: 'a chain as an argument — stack(a, b)',
    source: 'stack(s("bd*2"), s("hh*4")).orbit(0)',
    ir: one(
      chain(
        call(
          'stack',
          arg(chain(call('s', m(mfast(words('bd'), num(2)))))),
          arg(chain(call('s', m(mfast(words('hh'), num(4)))))),
        ),
      ),
    ),
  },
  {
    name: '❗a lambda argument — the case that looks like it forces eval',
    source: 'note("c3 e3").off(0.25, x => x.add(12)).orbit(0)',
    ir: one(ctl('note', 'c3 e3', op('off', lit(0.25), lam('x', chain(ref('x'), op('add', lit(12))))))),
  },
  {
    name: 'a bare operator reference — jux(rev)',
    source: 's("bd sn cp").jux(rev).orbit(0)',
    ir: one(ctl('s', 'bd sn cp', op('jux', opref('rev')))),
  },
  {
    name: 'every(n, f) — a lambda under a conditional',
    source: 's("bd*4").every(3, x => x.fast(2)).orbit(0)',
    ir: one(
      chain(call('s', m(mfast(words('bd'), num(4)))), op('every', lit(3), lam('x', chain(ref('x'), op('fast', lit(2)))))),
    ),
  },
  {
    name: 'a coprime time factor',
    source: 's("bd sn").slow(3).orbit(0)',
    ir: one(ctl('s', 'bd sn', op('slow', lit(3)))),
  },
  {
    name: 'iter, which indexes on the absolute cycle',
    source: 's("bd sn cp hh").iter(4).orbit(0)',
    ir: one(ctl('s', 'bd sn cp hh', op('iter', lit(4)))),
  },
];

// ── the gate ───────────────────────────────────────────────────────────────────────────────

describe('D12 — IR execution is hap-identical to evaluating the source', () => {
  for (const f of FIXTURES) {
    test(f.name, async () => {
      const fromSource = await viaEval(f.source);
      const fromIR = evalDoc(f.ir, RUNTIME).pattern;
      expect(haps(fromIR)).not.toBe(''); // an empty pattern would match trivially
      expect(haps(fromIR)).toBe(haps(fromSource));
    });
  }

  test('the comparison can fail — a wrong IR does not silently pass', async () => {
    const fromSource = await viaEval('s("bd sn").fast(2).orbit(0)');
    const wrong = one(ctl('s', 'bd sn', op('fast', lit(3))));
    expect(haps(evalDoc(wrong, RUNTIME).pattern)).not.toBe(haps(fromSource));
  });
});

describe('what the whitelist refuses', () => {
  test('a name outside the vocabulary throws — it is not resolved from globalThis', () => {
    // `ref()` is a real, public `@strudel/core` export and the generic live-state hazard: any
    // pattern builds a live-state signal with it in one line. It is absent from VOCAB, so there
    // is nowhere for it to come from.
    expect(() => evalDoc(one(chain(call('ref', lit(1)))), RUNTIME)).toThrow(VocabularyError);

    // Names that really do exist on globalThis: well-formed identifiers, so they reach the
    // vocabulary and are refused there.
    for (const name of ['fetch', 'Function', 'eval', 'globalThis', 'process']) {
      expect(() => evalDoc(one(chain(call(name))), RUNTIME), name).toThrow(VocabularyError);
    }

    // ❗Names inherited from Object.prototype are refused *twice*, and the outer one fires
    // first: `validate.ts` rejects them at the boundary, before `eval.ts` sees the document at
    // all. Both are load-bearing — `evalDoc` is not the only caller `eval.ts` has to survive.
    for (const name of ['constructor', 'toString', 'valueOf', '__proto__']) {
      expect(() => evalDoc(one(chain(call(name))), RUNTIME), name).toThrow(InvalidDocError);
    }
  });

  test('❗an operator absent from the vocabulary is refused, even though Pattern has it', () => {
    // `ply` is a perfectly ordinary Strudel operator and it IS on `Pattern.prototype`. It is not
    // in VOCAB, so it is not available — that is P3: the palette is a per-level constraint, and
    // it has to bind at execution, not only in the UI that offers the tiles.
    expect(typeof (core.silence as Record<string, unknown>)['ply']).toBe('function');
    expect(() => evalDoc(one(ctl('s', 'bd', op('ply', lit(2)))), RUNTIME)).toThrow(VocabularyError);

    // And narrowing the vocabulary narrows what can execute, with no second code path.
    const narrowed: Runtime = { ...RUNTIME, lookup: vocabulary({ s: core.controls.s, orbit: core.controls.orbit }) };
    expect(() => evalDoc(one(ctl('s', 'bd', op('fast', lit(2)))), narrowed)).toThrow(VocabularyError);
    expect(() => evalDoc(one(ctl('s', 'bd')), narrowed)).not.toThrow();
  });

  test('❗mini-notation clears the SAME whitelist — the punctuation is not a bypass', () => {
    // The hole this closes: `evalArg`/`evalSource` handed a MiniTree straight to krill, so the
    // whole mini grammar shipped with every level no matter what the vocabulary said. A
    // vocabulary with no `fast` still played `bd*4`; with no `stack` still played `[bd, hh]`;
    // with no `euclid` still played `bd(3,8)` — the dominant spelling of euclid in the corpus.
    // P3 binds at execution or it does not bind.
    const narrowed: Runtime = { ...RUNTIME, lookup: vocabulary({ s: core.controls.s, orbit: core.controls.orbit }) };

    const cases: [string, Doc][] = [
      ['bd*4  (fast)', one(chain(call('s', m(mfast(words('bd'), num(4))))))],
      ['<bd sn>  (slowcat)', one(chain(call('s', m(alt(step('bd'), step('sn'))))))],
      ['[bd, hh]  (stack)', one(chain(call('s', m(mstack(words('bd'), words('hh'))))))],
      ['bd(3,8)  (euclid)', one(chain(call('s', m(euclid(step('bd'), num(3), num(8))))))],
    ];
    for (const [label, d] of cases) {
      expect(() => evalDoc(d, narrowed), label).toThrow(VocabularyError);
      expect(() => evalDoc(d, RUNTIME), `${label} — allowed by the full vocabulary`).not.toThrow();
    }

    // A plain step sequence is the base of the notation, not an operator, so it stays available.
    expect(() => evalDoc(one(ctl('s', 'bd sn')), narrowed)).not.toThrow();

    // And the gate is recursive: the construct is refused however deeply it is buried.
    const buried = one(chain(call('s', m(seq(step('bd'), mstack(words('hh'), words('cp')))))));
    expect(() => evalDoc(buried, narrowed)).toThrow(VocabularyError);
  });

  test('❗the vocabulary decides which FUNCTION runs, not just which name is spelled', () => {
    // `applyOp` used to resolve the name in the vocabulary and then invoke `pattern[op.fn]`, so
    // the receiver's prototype chain chose the implementation. `slice` is a registered Strudel
    // operator AND a `String.prototype` method, and `evalSource` returns a bare literal
    // unwrapped — so this chain reached `String.prototype.slice` and produced the string "d".
    expect(typeof String.prototype.slice).toBe('function');
    const viaLiteral: Doc = one(chain({ kind: 'literal', value: 'bd' }, op('slice', lit(2))));

    // `slice` is not in VOCAB, so it is refused outright.
    expect(() => evalDoc(viaLiteral, RUNTIME)).toThrow(VocabularyError);

    // Even when a colliding name IS in the vocabulary, the vocabulary's function is the one
    // called — never the one the prototype chain happens to supply.
    let called: unknown[] | null = null;
    const withSlice: Runtime = {
      ...RUNTIME,
      // Returns a real pattern, because `evalLayer` appends `.orbit()` after this.
      lookup: vocabulary({ ...VOCAB, slice: (...a: unknown[]) => { called = a; return core.silence; } }),
    };
    evalDoc(viaLiteral, withSlice);
    expect(called, 'the vocabulary entry ran, not String.prototype.slice').not.toBeNull();
    // Curried standalone form: the operands first, the pattern last.
    expect(called!).toEqual([2, 'bd']);
  });

  test('❗Opaque is a rejection, not a fallback — D12 replacing P7', () => {
    expect(() => evalDoc(one(chain({ kind: 'opaque', js: 'window.fetch("/steal")' })), RUNTIME)).toThrow(
      UnrepresentableError,
    );
    expect(() => evalDoc(one(chain(call('s', { kind: 'opaque', js: 'eval("x")' }))), RUNTIME)).toThrow(
      UnrepresentableError,
    );
    expect(() =>
      evalDoc(doc([layer(ctl('s', 'bd'))], [{ kind: 'opaque', js: 'await import("./x")' }]), RUNTIME),
    ).toThrow(UnrepresentableError);
  });

  test('the error names the node, because the caller has to decide what to do about it', () => {
    try {
      evalDoc(one(chain({ kind: 'opaque', js: 'someJS()' })), RUNTIME);
      expect.unreachable();
    } catch (e) {
      expect((e as UnrepresentableError).nodeKind).toBe('Source');
      expect((e as UnrepresentableError).detail).toBe('someJS()');
    }
  });
});

describe('layers, orbits and mute', () => {
  test('a muted layer is silence, and the others keep their orbits', () => {
    const d = doc([
      layer(ctl('s', 'bd bd'), { id: 'a', orbit: 0 }),
      layer(ctl('s', 'cp'), { id: 'b', orbit: 1, muted: true }),
    ]);
    const out = haps(evalDoc(d, RUNTIME).pattern);
    expect(out).toContain('s=bd');
    expect(out).not.toContain('s=cp');
    expect(out).toContain('orbit=0.000000000');
  });

  test('one orbit per layer, always explicit (P9)', () => {
    const d = doc([layer(ctl('s', 'bd'), { orbit: 3 })]);
    expect(haps(evalDoc(d, RUNTIME).pattern)).toContain('orbit=3.000000000');
  });

  test('solo wins over the unsoloed layers', () => {
    const d = doc([
      layer(ctl('s', 'bd'), { id: 'a', orbit: 0 }),
      layer(ctl('s', 'cp'), { id: 'b', orbit: 1, soloed: true }),
    ]);
    const out = haps(evalDoc(d, RUNTIME).pattern);
    expect(out).toContain('s=cp');
    expect(out).not.toContain('s=bd');
  });

  /**
   * D13/O8 owed this one: `withOrbit` PINS P9 by *appending* `{fn:'orbit'}` to the layer's chain,
   * so the pin only holds if the last `.orbit(n)` in a chain is the one that wins. If an earlier
   * `.orbit(m)` took precedence, a layer would silently land on someone else's bus — which is O8,
   * measured audibly on 2026-08-03 (a `gain(0)` layer moved the audible kick into a different
   * reverb).
   *
   * ❗Scope, honestly: nothing today hands `evalLayer` a chain that already sets an orbit. There
   * is no importer and no orbit tile, and D13 bars one from the palette precisely so a player
   * cannot undo the isolation. So this does not cover a live path — it protects the *assumption*
   * the rewrite is built on, for the day an authored or imported chain does carry `.orbit(m)`.
   */
  test('❗a trailing .orbit(n) overrides an earlier one — what the P9 rewrite relies on (D13)', () => {
    const already = doc([layer(ctl('s', 'bd', op('orbit', lit(5))), { orbit: 1 })]);
    const out = haps(evalDoc(already, RUNTIME).pattern);
    expect(out).toContain('orbit=1.000000000');
    expect(out).not.toContain('orbit=5.000000000');

    // The negative control: without the leading `orbit(5)` the same chain still reads orbit=1, so
    // the assertion above is reading the APPENDED op winning, not an artefact of the fixture.
    const plain = doc([layer(ctl('s', 'bd'), { orbit: 1 })]);
    expect(haps(evalDoc(plain, RUNTIME).pattern)).toContain('orbit=1.000000000');

    // And the control on the control: an unpinned 5 really would show up if it survived, so the
    // `not.toContain` above is capable of failing.
    const only5 = doc([layer(ctl('s', 'bd'), { orbit: 5 })]);
    expect(haps(evalDoc(only5, RUNTIME).pattern)).toContain('orbit=5.000000000');
  });

  test('❗and last-write-wins is the ENGINE behaviour, not only our evaluator agreeing with itself', async () => {
    // The differential form, because the claim is about what `.orbit()` does when applied twice.
    // Agreement with our own evaluator would only prove we are consistent with ourselves.
    const fromSource = await viaEval('s("bd").orbit(5).orbit(1)');
    const fromIR = evalDoc(doc([layer(ctl('s', 'bd', op('orbit', lit(5))), { orbit: 1 })]), RUNTIME).pattern;
    expect(haps(fromIR)).not.toBe('');
    expect(haps(fromIR)).toBe(haps(fromSource));
    expect(haps(fromSource)).toContain('orbit=1.000000000');
  });

  test('tempo is carried beside the pattern, because haps cannot express it', () => {
    expect(evalDoc(doc([layer(ctl('s', 'bd'))], [{ kind: 'setcpm', value: 120 }]), RUNTIME).cps).toBe(2);
    expect(evalDoc(doc([layer(ctl('s', 'bd'))]), RUNTIME).cps).toBeUndefined();
  });
});

describe('mini-notation round-trips through the string, which P8 requires', () => {
  test.each<[string, MiniTree]>([
    ['bd sn', words('bd sn')],
    ['[bd sn]*4', mfast(words('bd sn'), num(4))],
    ['<bd sn>', alt(step('bd'), step('sn'))],
    ['bd:3', step('bd', 3)],
    ['~', rest()],
    ['[bd, hh]', mstack(step('bd'), step('hh'))],
    ['bd(3,8)', euclid(step('bd'), num(3), num(8))],
    ['bd!3', replicate(step('bd'), 3)],
    ['bd@2', elongate(step('bd'), 2)],
  ])('%s', (expected, tree) => {
    expect(emitMini(tree)).toBe(expected);
    expect(() => mini(emitMini(tree))).not.toThrow(); // and krill accepts what we emit
  });

  test('the ? seed is NOT emitted — krill recovers it from position (P8)', () => {
    const tree: MiniTree = seq({ kind: 'degrade', child: step('bd'), seed: 0 }, step('sn'));
    expect(emitMini(tree)).toBe('bd? sn');
    // Emitting the seed would be wrong: it is the ordinal position of the `?` in the parsed
    // string. That is also why reordering a mini string changes which events drop, and why P8
    // bars `?` from removable layers rather than tolerating it.
    expect(emitMini(tree)).not.toMatch(/\d/);
  });
});
