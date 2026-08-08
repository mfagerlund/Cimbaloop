/**
 * The differential that lets `euclid.ts` be pure.
 *
 * `euclid.ts` used to read its onsets off Strudel so that the grid could not disagree with the
 * music. That was sound but it dragged `@strudel/*` — **AGPL-3.0-or-later** — into the import
 * closure of `model.ts`, `song.ts` and therefore `decide`, which would have put AGPL code inside an
 * R4 server and triggered §13's network clause. This file buys the same guarantee a different way:
 * **every (k, n) the editor can reach is diffed against the engine on every run.**
 *
 * ❗Exhaustive, not sampled, and that is the whole argument. The lesson this replaces was learned
 * from a hand-written Bjorklund that agreed at `(3,8)` and `(5,8)` — the cases anybody checks by
 * eye, because they divide evenly — and disagreed at `(2,5)` and `(4,9)`. A sampled differential
 * would have missed it exactly as a human did. 2 144 pairs takes well under a second.
 */
import { describe, expect, test } from 'vitest';
import type { MiniTree } from '@cimbaloop/loopgraph/ir';
import { call, chain, doc, layer, m, num, step } from '@cimbaloop/loopgraph/build';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, core, makeRuntime } from '../runtime.ts';
import { euclidOnsets } from '@cimbaloop/sequencer-model/euclid';

interface QueryHap {
  whole?: { begin: { valueOf(): number } };
  part: { begin: { valueOf(): number } };
}

/**
 * The oracle: what Strudel actually plays for `s("x(k,n)")` in cycle 0.
 *
 * ❗`query`, never `queryArc` — the latter swallows exceptions and returns `[]`, which would read as
 * "this rhythm is silent" and make the differential pass by both sides being empty.
 */
function fromEngine(k: number, steps: number): boolean[] {
  const out = Array.from({ length: steps }, () => false);
  if (k <= 0) return out;
  const tree: MiniTree = { kind: 'euclid', child: step('x'), pulses: num(k), steps: num(steps) };
  const { pattern } = evalDoc(
    doc([layer(chain(call('s', m(tree))), { orbit: 1 })]),
    makeRuntime(FULL_VOCABULARY),
  );
  const state = new core.State(new core.TimeSpan(core.Fraction('0'), core.Fraction('1')), {});
  for (const hap of (pattern as { query: (s: unknown) => QueryHap[] }).query(state)) {
    // Only haps with an onset sound; a fragment carried from an earlier cycle is not a hit.
    if (hap.whole === undefined) continue;
    if (Number(hap.whole.begin.valueOf()) !== Number(hap.part.begin.valueOf())) continue;
    const i = Math.round(Number(hap.whole.begin.valueOf()) * steps);
    if (i >= 0 && i < steps) out[i] = true;
  }
  return out;
}

const show = (x: readonly boolean[]): string => x.map((v) => (v ? 'x' : '.')).join('');

/** The largest row the editor can make — `MAX_LENGTH`, and `×2` reaches it. */
const MAX_STEPS = 64;

describe('euclidOnsets agrees with the engine', () => {
  test('exhaustively, over every (k, n) a row can hold', () => {
    const wrong: string[] = [];
    let checked = 0;
    for (let n = 1; n <= MAX_STEPS; n++) {
      for (let k = 0; k <= n; k++) {
        checked += 1;
        const mine = show(euclidOnsets(k, n));
        const engine = show(fromEngine(k, n));
        if (mine !== engine) wrong.push(`(${k},${n}) ours=${mine} engine=${engine}`);
      }
    }
    expect(checked, 'the sweep did not cover what it claims to').toBe(2144);
    expect(wrong.slice(0, 10), 'the grid would light steps the music does not play').toEqual([]);
    // ❗**An explicit timeout, and the number is not the interesting part.** 2 144 `evalDoc`s plus
    // 2 144 queries runs in about a second alone and tips over vitest's 5 s default under a full
    // suite — so it passed every time it was run on its own and failed the first time it was run
    // with everything else. Caught by `npm run check`, which `npx vitest run` had not reproduced.
    // The fix is the timeout, never a smaller sweep: exhaustiveness is the entire claim, and a
    // differential trimmed to fit a clock is the spot-check this file exists to replace.
  }, 120_000);

  test('the four the old implementation was judged on', () => {
    // `(3,8)` and `(5,8)` divide evenly and agreed even when the old hand-written version was
    // wrong; `(2,5)` and `(4,9)` are the two it got wrong. All four are named here so the record of
    // what was actually measured survives next to the claim.
    for (const [k, n] of [
      [2, 5],
      [4, 9],
      [3, 8],
      [5, 8],
    ] as const) {
      expect(show(euclidOnsets(k, n)), `(${k},${n})`).toBe(show(fromEngine(k, n)));
    }
    expect(show(euclidOnsets(2, 5))).toBe('x.x..');
    expect(show(euclidOnsets(3, 8))).toBe('x..x..x.');
  });

  /**
   * ❗**A differential that cannot fail is the failure mode.** `Outcome.found` in the R0 soak
   * reported success for a drag that never arrived; the same shape here would be a comparison that
   * agrees because both sides are empty, or because the oracle silently returned nothing.
   */
  test('the differential is sensitive — a one-step rotation is caught nearly everywhere', () => {
    let caught = 0;
    let compared = 0;
    for (let n = 2; n <= 16; n++) {
      for (let k = 1; k < n; k++) {
        const x = euclidOnsets(k, n);
        const rotated = show([...x.slice(1), ...x.slice(0, 1)]);
        compared += 1;
        if (rotated !== show(fromEngine(k, n))) caught += 1;
      }
    }
    // Not all: `(k,n)` with k = n − 1 or similar can be rotation-symmetric. The point is that the
    // comparison discriminates at all, and by a wide margin.
    expect(compared).toBe(120);
    expect(caught, 'rotating every answer changed nothing, so this test proves nothing').toBeGreaterThan(100);
  });

  test('the edges the picker can reach', () => {
    expect(euclidOnsets(0, 8)).toEqual(Array.from({ length: 8 }, () => false));
    expect(euclidOnsets(8, 8)).toEqual(Array.from({ length: 8 }, () => true));
    // Out of range clamps to the row length rather than overflowing it.
    expect(euclidOnsets(99, 8)).toHaveLength(8);
    expect(euclidOnsets(3, 0)).toEqual([]);
    expect(euclidOnsets(3, -1)).toEqual([]);
    expect(euclidOnsets(3, 1.5)).toEqual([]);
  });
});

// ❗The other half of D20's guarantee — that nothing in the edit core links the engine at all —
// moved to `packages/sequencer-model/src/boundary.test.ts` when D21 made the core a package. It
// belongs with the thing it constrains: a boundary test left behind in the app protects nothing the
// day the package travels without it.
