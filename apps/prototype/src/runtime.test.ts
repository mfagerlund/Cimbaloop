/**
 * The vocabulary is the language definition (D12), so a name that is *in* it and does not work is
 * a gap nothing else catches: `eval.ts` consults `ctx.rt.lookup` and calls whatever comes back.
 *
 * ❗This exists because `arrange` and `ribbon` were added to `FULL_VOCABULARY` for the song model
 * while every measurement of them went through `core.arrange` / `.ribbon()` directly, in
 * `spikes/a-headless/`. Those spikes prove Strudel's semantics and prove nothing about the two
 * lines in `runtime.ts` — a typo in either would have left the spikes green and every song
 * throwing `VocabularyError` on its first `evalDoc`. The three D12 escapes that were found by
 * review all had this shape: the whitelist and the thing that actually ran were checked apart.
 */
import { describe, expect, test } from 'vitest';
import * as b from '@cimbaloop/loopgraph/build';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { core, makeRuntime, FULL_VOCABULARY } from './runtime.ts';

const rt = () => makeRuntime(FULL_VOCABULARY);

/** Onsets of one cycle as `offset:s`, sorted — `queryArc` returns structural, not time, order. */
function cycle(p: any, c: number): string[] {
  return p
    .queryArc(c, c + 1)
    .filter((h: any) => h.hasOnset())
    .map((h: any) => `${h.whole.begin.sub(core.Fraction(c)).toFraction()}:${h.value.s}`)
    .sort();
}

const oneLayer = (chain: ReturnType<typeof b.chain>) => b.doc([b.layer(chain)]);

describe('the song operators resolve through the vocabulary', () => {
  test('arrange plays its sections in order', () => {
    const { pattern } = evalDoc(
      oneLayer(
        b.chain(
          b.call(
            'arrange',
            b.section(2, b.ctl('s', 'a')),
            b.section(1, b.ctl('s', 'z')),
          ),
        ),
      ),
      rt(),
    );
    expect([0, 1, 2, 3].map((c) => cycle(pattern, c))).toEqual([['0:a'], ['0:a'], ['0:z'], ['0:a']]);
  });

  test('ribbon loops a window, so the entry repeats with the section', () => {
    // `<a b c>` has period 3; cut to two cycles it has period 2, which is the whole point —
    // §4.1 wraps every entry so a section sounds the same each time it comes round.
    const cut = b.chain(b.call('s', b.m(b.alt(b.step('a'), b.step('b'), b.step('c')))), b.op('ribbon', b.lit(0), b.lit(2)));
    const { pattern } = evalDoc(oneLayer(cut), rt());
    expect([0, 1, 2, 3].map((c) => cycle(pattern, c))).toEqual([['0:a'], ['0:b'], ['0:a'], ['0:b']]);
  });

  test('a ribboned entry is the same on every pass — the shape the song model emits', () => {
    const cut = b.chain(
      b.call('s', b.m(b.alt(b.step('a'), b.step('b'), b.step('c')))),
      b.op('ribbon', b.lit(0), b.lit(2)),
    );
    const { pattern } = evalDoc(
      oneLayer(b.chain(b.call('arrange', b.section(2, cut), b.section(2, b.ctl('s', 'z'))))),
      rt(),
    );
    // Without the ribbon the first section drifts: a b / z z / c a / z z.
    expect([0, 1, 4, 5].map((c) => cycle(pattern, c))).toEqual([['0:a'], ['0:b'], ['0:a'], ['0:b']]);
  });

  /**
   * ❗`arrange` is a **source-position-only** name, and the note in `runtime.ts` says so. `applyOp`
   * calls `allowed(...args, pattern)` — `register()`'s curried form, receiver last — so in an op
   * position `arrange` receives a `Pattern` where it expects `[cycles, pattern]` and destructures
   * it. The claim worth pinning is that it *fails* rather than producing a plausible pattern: a
   * silent misread here would be an arrangement that plays something nobody wrote.
   */
  test('arrange in an operator position throws rather than corrupting', () => {
    const misused = b.chain(b.call('s', b.m(b.words('a'))), b.op('arrange', b.section(2, b.ctl('s', 'z'))));
    // ❗Not `.toThrow()` alone: the doc is well-formed IR, so `validate.ts` passes it and the
    // failure has to come from `arrange` itself. A bare `toThrow` would pass just as happily if
    // the document were being rejected at the boundary for some unrelated reason.
    expect(() => evalDoc(oneLayer(misused), rt())).toThrow(TypeError);
  });
});
