/**
 * The `Doc` boundary — `validate.ts`.
 *
 * Under D12 the graph replaced source text as the untrusted input, so these are the tests that
 * used to be about parsing. Each one is a shape that a hash-delivered document can have and a
 * TypeScript type cannot prevent.
 */
import { describe, expect, test } from 'vitest';
import {
  alt, call, chain, ctl, doc, layer, lit, m, mfast, mstack, num, op, replicate, seq, step, words,
} from './build.ts';
import type { Doc, MiniTree } from './ir.ts';
import { DOC_LIMITS, InvalidDocError, validateDoc } from './validate.ts';

const one = (c: ReturnType<typeof chain>): Doc => doc([layer(c)]);

describe('❗`~` is a rest node, never a step name', () => {
  test('the fixture helper builds a rest', () => {
    expect(words('bd ~ sn')).toEqual(seq(step('bd'), { kind: 'rest' }, step('sn')));
    expect(words('~')).toEqual({ kind: 'rest' });
  });

  test('a rest validates and a step named "~" does not', () => {
    // The distinction is invisible downstream of `emitMini` — a step name is written verbatim, so
    // `step("~")` emits `~` and krill reads it back as a rest. It builds, it scores, it
    // round-trips. `validate.ts` is the only thing that ever objects, and it objects at the
    // runtime boundary: the prototype's reference layers were built this way and every test passed
    // until one of them was actually played. Narrowing the charset is what makes step names safe to
    // emit unquoted, so the fix belongs in the builder, not here.
    expect(() => validateDoc(one(ctl('s', 'bd ~ sn')))).not.toThrow();
    expect(() => validateDoc(one(chain(call('s', m(seq(step('bd'), step('~')))))))).toThrow(
      InvalidDocError,
    );
  });
});

describe('a well-formed Doc passes', () => {
  test('the shapes the differential fixtures use', () => {
    const docs: Doc[] = [
      one(ctl('s', 'bd sn')),
      one(chain(call('s', m(mfast(words('bd'), num(4)))), op('fast', lit(2)))),
      one(chain(call('s', m(alt(step('bd'), step('sn', 3)))))),
      one(chain(call('s', m(mstack(words('bd sn'), words('hh')))))),
      doc([layer(ctl('s', 'bd'), { id: 'a', orbit: 0 }), layer(ctl('s', 'cp'), { id: 'b', orbit: 1, muted: true })]),
      doc([layer(ctl('s', 'bd'))], [{ kind: 'setcps', value: 0.5 }, { kind: 'comment', text: 'hi' }]),
    ];
    for (const d of docs) expect(() => validateDoc(d)).not.toThrow();
  });
});

describe('❗resource limits — the rows §7 measured over source text and never had for the graph', () => {
  test('a step name cannot smuggle mini-notation past the vocabulary gate', () => {
    // The whole point. `emitMini` writes `step.name` verbatim into mini source, so without this
    // a "single palette step" is a hap bomb that consults no vocabulary and needs no JavaScript.
    for (const name of ['bd*999999999', 'bd sn', 'bd(3,8)', '[bd,hh]', 'bd?', 'bd@9', '<a b>', 'bd:3', 'a.b']) {
      expect(() => validateDoc(one(chain(call('s', m(step(name)))))), name).toThrow(InvalidDocError);
    }
    // …while ordinary sample and note spellings still pass.
    for (const name of ['bd', 'hh27', 'c3', "cs3", 'c#3', 'east_hat', 'C^maj7', '-3']) {
      expect(() => validateDoc(one(chain(call('s', m(step(name)))))), name).not.toThrow();
    }
  });

  test('depth is bounded', () => {
    let tree: MiniTree = step('bd');
    for (let i = 0; i < DOC_LIMITS.maxDepth + 4; i++) tree = seq(tree);
    expect(() => validateDoc(one(chain(call('s', m(tree)))))).toThrow(/deeper than/);
  });

  test('node count is bounded', () => {
    const many = seq(...Array.from({ length: DOC_LIMITS.maxNodes + 1 }, () => step('bd')));
    expect(() => validateDoc(one(chain(call('s', m(many)))))).toThrow(/nodes/);
  });

  test('an expansion factor is bounded and must be a positive integer', () => {
    expect(() => validateDoc(one(chain(call('s', m(replicate(step('bd'), 1e9))))))).toThrow(/replicate count/);
    expect(() => validateDoc(one(chain(call('s', m(replicate(step('bd'), 0))))))).toThrow(/replicate count/);
    expect(() => validateDoc(one(chain(call('s', m(replicate(step('bd'), 1.5))))))).toThrow(/replicate count/);
    expect(() => validateDoc(one(chain(call('s', m(replicate(step('bd'), 3))))))).not.toThrow();
  });

  test('layer count is bounded', () => {
    const layers = Array.from({ length: DOC_LIMITS.maxLayers + 1 }, (_, i) => layer(ctl('s', 'bd'), { id: `l${i}` }));
    expect(() => validateDoc(doc(layers))).toThrow(/layers/);
  });
});

describe('❗shapes TypeScript cannot prevent, because a hash never met a compiler', () => {
  const bad = (d: unknown) => expect(() => validateDoc(d)).toThrow(InvalidDocError);

  test('not a Doc at all', () => {
    for (const d of [null, undefined, 42, 'doc', [], {}, { preamble: [] }, { layers: [] }]) bad(d);
  });

  test('an unknown node kind is refused rather than ignored', () => {
    bad(one(chain({ kind: 'summon', js: 'x' } as never)));
    bad(one(chain(call('s', { kind: 'summon' } as never))));
    bad(one(chain(call('s', m({ kind: 'summon' } as never)))));
    bad({ preamble: [{ kind: 'summon' }], layers: [] });
  });

  test('a literal must really be a number or a string, and finite', () => {
    for (const v of [Infinity, -Infinity, NaN]) bad(one(ctl('s', 'bd', op('fast', lit(v)))));
    for (const v of [null, undefined, true, {}, [], () => 1]) bad(one(ctl('s', 'bd', op('fast', lit(v as never)))));
  });

  test('identifiers are identifiers', () => {
    bad(one(chain(call('s; fetch("/x")' as never))));
    bad(one(ctl('s', 'bd', op('__proto__'))));
    bad(one(ctl('s', 'bd', op(''))));
    bad(doc([{ ...layer(ctl('s', 'bd')), id: 'a b' }]));
  });

  test('layer flags and orbit are checked', () => {
    bad(doc([{ ...layer(ctl('s', 'bd')), muted: 'yes' as never }]));
    bad(doc([{ ...layer(ctl('s', 'bd')), orbit: -1 }]));
    bad(doc([{ ...layer(ctl('s', 'bd')), orbit: 1.5 }]));
    bad(doc([{ ...layer(ctl('s', 'bd')), chain: null as never }]));
  });

  test('a tempo statement must be positive and finite', () => {
    bad(doc([layer(ctl('s', 'bd'))], [{ kind: 'setcps', value: 0 }]));
    bad(doc([layer(ctl('s', 'bd'))], [{ kind: 'setcpm', value: NaN }]));
    expect(() => validateDoc(doc([layer(ctl('s', 'bd'))], [{ kind: 'setcpm', value: 120 }]))).not.toThrow();
  });

  test('the error names the path, because the caller has to act on it', () => {
    try {
      validateDoc(doc([layer(ctl('s', 'bd'), { id: 'drums' }), layer(chain(call('s', m(step('bd*4')))), { id: 'hats' })]));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(InvalidDocError);
      expect((e as InvalidDocError).path).toContain('doc/layers[1]');
      expect((e as InvalidDocError).detail).toContain('step name');
    }
  });
});
