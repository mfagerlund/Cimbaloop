/**
 * # Every vocabulary name has a period rule, and which rule is a written-down claim
 *
 * ## Why this file exists
 *
 * `docs/specs/period.md` §5 ends *"A test must assert that every `vocab.ts` row has a rule"*, and
 * its `unsupported-op` table row says the same thing from the other side. **The obligation was
 * undischargeable as written**: there is no `vocab.ts` and there never was (D34) — the vocabulary
 * belongs to the *host* (D21) and is `runtime.ts`'s `FULL_VOCABULARY`, which `vocabulary()`
 * deliberately returns as a closed-over `Map` with no way to enumerate it. So `period.ts` grew
 * `setKnownControls`, an injected setter, **and nothing ever called it**: `isKnownControl` answered
 * `true` for every name for the life of the project, which means the lockstep the spec requires was
 * declared and could not have been kept.
 *
 * `FULL_VOCABULARY_NAMES` (derived from the same object literal, not written beside it) is what
 * makes the sweep possible, and this file is the sweep.
 *
 * ## What it found, first run, 2026-09-01
 *
 * 🛑 **`polymeter("bd sn", "<a b> hh hh")` reported a period of 2 where `{bd sn, <a b> hh hh}`
 * reports 3.** `tMini`'s `poly` arm does §5's per-branch scaling; the *call* spelling of the same
 * pattern had no case at all and fell through to the value-control default, which joins the
 * branches' own periods and scales nothing. An **under**-estimate, and §1 of the spec is that the
 * analysis errs upward or it is worthless — the third time this package has failed that. It is
 * fixed in `period.ts` and pinned below.
 *
 * ## The shape of the claim
 *
 * `setKnownControls([])` removes the permissive default: a name reaching `applyOp`'s `default` arm
 * is then reported `unsupported-op`, so the sweep can *separate* the names `period.ts` handles
 * structurally from the names it merely tolerates. Three groups, and every vocabulary name is in
 * exactly one of them — so a name added to `runtime.ts` fails this file until somebody says which.
 * That is the whole point: the failure is *"nobody has classified `legato`"*, not a silent
 * downgrade to "value control, contributes nothing".
 */
import { afterAll, describe, expect, test } from 'vitest';
import { period, setKnownControls } from '@cimbaloop/loopgraph';
import type { Chain, MiniTree, Period } from '@cimbaloop/loopgraph';
import { FULL_VOCABULARY_NAMES } from './runtime.ts';

/**
 * Names with a rule keyed on the name itself in **operator** position — a `case` in `applyOp`, or
 * membership of one of its sets. These are the ones that can change a pattern's period, so a
 * missing rule here is a wrong number rather than a missing one.
 */
const STRUCTURAL_OPS = [
  'fast', 'slow', 'rev', 'early', 'late', 'iter', 'ply', 'segment', 'ribbon',
  'euclid', 'euclidRot', 'off', 'every', 'jux', 'degrade', 'degradeBy',
  'scale', 'range', 'orbit',
] as const;

/**
 * Constructors and signals. They have a rule, and it lives in `tCall` (**source** position) because
 * that is the only position they occupy — `s("bd").stack(…)` is not a thing anybody writes and not
 * a thing `rowChain` emits. Asserted in source position below, not in operator position.
 */
const SOURCE_ONLY = [
  'silence', 'stack', 'cat', 'slowcat', 'fastcat', 'arrange', 'polymeter',
  'sine', 'saw', 'tri', 'square', 'cosine', 'perlin',
] as const;

/**
 * §5's *"value-valued pattern args"* row: they contribute their argument's period and no time
 * structure of their own. Listing one here is a **claim about the engine**, not a default — `ply`
 * and `segment` look like this and are not (P-G), which is why they are above.
 */
const VALUE_CONTROLS = [
  's', 'sound', 'note', 'n',
  'gain', 'pan', 'lpf', 'cutoff', 'resonance', 'lpenv', 'lpattack', 'hpf',
  'room', 'delay', 'speed', 'crush', 'vowel', 'attack', 'release', 'clip',
] as const;

const CLASSIFIED = [...STRUCTURAL_OPS, ...SOURCE_ONLY, ...VALUE_CONTROLS] as readonly string[];

const mini = (tree: MiniTree): Chain => ({ source: { kind: 'mini', tree }, ops: [] });
const step = (name: string): MiniTree => ({ kind: 'step', name });
const seq = (...names: string[]): MiniTree => ({ kind: 'seq', children: names.map(step) });

/** `bd` with `name` applied as an operator, carrying one literal argument. */
const asOp = (name: string): Chain => ({
  source: { kind: 'mini', tree: step('bd') },
  ops: [{ fn: name, args: [{ kind: 'literal', value: 1 }] }],
});

/** `name(bd)` — the same name in source position. */
const asSource = (name: string): Chain => ({
  source: { kind: 'call', fn: name, args: [{ kind: 'chain', chain: mini(step('bd')) }] },
  ops: [],
});

const unsupported = (p: Period): boolean => p.kind === 'unknown' && p.reason === 'unsupported-op';

// ❗Module-global, and there is no way back to `null` through the setter. Vitest isolates module
// state per file, so this cannot reach another test file; the restore is for the tests *below* it.
afterAll(() => setKnownControls(FULL_VOCABULARY_NAMES));

describe('every name in the host vocabulary is classified', () => {
  test('the three groups partition the vocabulary exactly', () => {
    // The direction that catches a new name: it is in `runtime.ts` and in none of the lists above.
    expect([...FULL_VOCABULARY_NAMES].filter((n) => !CLASSIFIED.includes(n))).toEqual([]);
    // And the direction that catches a stale one: a name classified here that no longer exists.
    expect(CLASSIFIED.filter((n) => !FULL_VOCABULARY_NAMES.includes(n))).toEqual([]);
    // Disjoint, so "which rule applies" has one answer.
    expect(new Set(CLASSIFIED).size).toBe(CLASSIFIED.length);
  });
});

describe('the classification is what `period.ts` actually does', () => {
  test('every structural op is recognised by name, with the permissive default removed', () => {
    setKnownControls([]);
    const missing = STRUCTURAL_OPS.filter((n) => unsupported(period(asOp(n))));
    expect(missing, 'these are claimed structural and reach the value-control default').toEqual([]);
  });

  test('every value control genuinely has no structural rule — the claim is not an accident', () => {
    setKnownControls([]);
    // The negative half of the test above. If one of these ever grows a `case` in `applyOp` it
    // stops being a value control, and this is where that is noticed rather than in a wrong number.
    const structural = VALUE_CONTROLS.filter((n) => !unsupported(period(asOp(n))));
    expect(structural, 'these are claimed value-only and are handled structurally').toEqual([]);
  });

  test('every source-only name has a rule in source position', () => {
    setKnownControls([]);
    const missing = SOURCE_ONLY.filter((n) => unsupported(period(asSource(n))));
    expect(missing).toEqual([]);
  });

  test('NEGATIVE CONTROL — a name outside the vocabulary is refused, so the probe can fail', () => {
    setKnownControls([]);
    // `legato` is a real Strudel control and deliberately not in this host's vocabulary.
    expect(unsupported(period(asOp('legato')))).toBe(true);
    // And with the vocabulary injected it is still refused, which is the lockstep §5 asks for.
    setKnownControls(FULL_VOCABULARY_NAMES);
    expect(unsupported(period(asOp('legato')))).toBe(true);
    // The control on the control: an admitted name is admitted under the same injection.
    expect(unsupported(period(asOp('gain')))).toBe(false);
  });
});

describe('polymeter — the defect this sweep found', () => {
  // {bd sn, <a b> hh hh}: branch 2 has three steps played at two per cycle, so `<a b>` only
  // returns to phase 0 after three cycles. Measured against the mini spelling, which was right.
  const branches: MiniTree[] = [
    seq('bd', 'sn'),
    {
      kind: 'seq',
      children: [{ kind: 'alt', children: [step('a'), step('b')] }, step('hh'), step('hh')],
    },
  ];

  test('the call spelling agrees with the mini spelling', () => {
    setKnownControls(FULL_VOCABULARY_NAMES);
    const asMini = period(mini({ kind: 'poly', children: branches }));
    const asCall = period({
      source: { kind: 'call', fn: 'polymeter', args: branches.map((tree) => ({ kind: 'mini' as const, tree })) },
      ops: [],
    });
    expect(asMini.kind).toBe('exact');
    expect(asCall).toEqual(asMini);
    // The number, written down, because "they agree" is also true if both are wrong.
    expect(asMini.kind === 'exact' && asMini.window).toBe(3n);
  });

  test('an argument whose steps cannot be counted is refused upward, not guessed', () => {
    setKnownControls(FULL_VOCABULARY_NAMES);
    // `polymeter(s("bd sn").fast(2), …)` — `countSteps` reads a written sequence and there is
    // none, so the honest answer is `unknown` rather than a number derived from the wrong thing.
    const p = period({
      source: {
        kind: 'call',
        fn: 'polymeter',
        args: [{ kind: 'chain', chain: { source: { kind: 'mini', tree: seq('bd', 'sn') }, ops: [{ fn: 'fast', args: [{ kind: 'literal', value: 2 }] }] } }],
      },
      ops: [],
    });
    expect(p.kind).toBe('unknown');
    expect(p.kind === 'unknown' && p.reason).toBe('non-enumerable-arg');
  });
});
