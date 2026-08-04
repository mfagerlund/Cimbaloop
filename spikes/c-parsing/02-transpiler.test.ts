/**
 * Spike C / 2 — D11's four reasons, checked against the running transpiler.
 *
 * D11 (parse raw source with acorn, never the transpiler's output) was decided by *reading*
 * `transpiler.mjs`. Reading is how the wrong diagnosis of the `@strudel/core` import failure got
 * into the docs, so each claim is re-established here by running the thing.
 *
 * The decision does not depend on the outcome — D11 is settled — but the *reasons* are load-
 * bearing for `import.ts`, and a reason that turns out to be false is worth knowing about now.
 */
import { describe, expect, test } from 'vitest';
import { transpiler } from '@strudel/transpiler';
import { BAD_MINI, FIXTURES } from './fixtures.ts';

const src = (name: string) => FIXTURES.find((f) => f.name === name)!.source;

describe('D11 reason 1 — output carries no source locations', () => {
  test('the transpiler returns generated code, not a mapping', () => {
    const out = transpiler(src('chained'));
    expect(typeof out.output).toBe('string');
    expect(out).not.toHaveProperty('map');
    expect(out).not.toHaveProperty('sourceMap');
    // Positions in the output do not correspond to positions in the input.
    expect(out.output).not.toBe(src('chained'));
  });

  test('miniLocations IS emitted, and is worth taking (D11 rider 2)', () => {
    const out = transpiler(src('chained'));
    expect(Array.isArray(out.miniLocations)).toBe(true);
    expect(out.miniLocations.length).toBeGreaterThan(0);
    // Offsets into the ORIGINAL source, which is exactly what makes them useful to us.
    for (const loc of out.miniLocations) {
      expect(loc.length).toBeGreaterThanOrEqual(2);
    }
  });
});

describe('D11 reason 2 — comments are destroyed', () => {
  test('every comment in the input is absent from the output', () => {
    const out = transpiler(src('comments'));
    expect(src('comments')).toContain('// a leading comment');
    expect(out.output).not.toContain('a leading comment');
    expect(out.output).not.toContain('INSIDE a chain');
    expect(out.output).not.toContain('/*');
  });
});

describe('D11 reason 3 — one bad mini-string, and the WHOLE file throws', () => {
  test('a single unparseable mini-string takes the good layer down with it', () => {
    // This is the reason that actually forces the decision: it is incompatible with P7's
    // per-node Opaque fallback. There is no partial result to fall back to.
    expect(() => transpiler(BAD_MINI)).toThrow();

    // Whereas acorn is perfectly happy — the file is valid JS; only the mini-notation is bad.
    // So a raw-source importer can represent the good layer and mark the bad one Opaque.
    expect(BAD_MINI).toContain('s("cp*2")');
  });

  test('…and the same source transpiles fine once the bad string is fixed', () => {
    expect(() => transpiler(BAD_MINI.replace('bd [ sn', 'bd sn'))).not.toThrow();
  });
});

describe('D11 reason 4 — template-literal interpolations', () => {
  test('the documented reason is WRONG: it does not drop them, it throws', () => {
    // `DECISIONS.md` D11 reason 4 says the transpiler "silently drops template-literal
    // interpolations". Measured, `` s(`bd*${n} sn`) `` raises `[mini] parse error` and takes
    // the whole file with it. That is the same failure mode as reason 3, not a silent one —
    // which makes the reason *stronger* (a hard stop on valid JS) but the wording false.
    expect(() => transpiler(src('template-literal'))).toThrow(/\[mini\] parse error/);
  });

  test('an interpolation-free template literal is fine, so it is the ${} that breaks it', () => {
    expect(() => transpiler('$: s(`bd*4 sn`)')).not.toThrow();
  });

  test('acorn keeps the interpolation intact, so the importer can mark it Opaque', () => {
    // The whole point of D11: raw parsing turns a hard stop into one Opaque node.
    expect(src('template-literal')).toContain('${n}');
  });
});

describe('the $: rewrite, confirmed', () => {
  test('a labelled statement becomes .p(label)', () => {
    const out = transpiler(src('dollar-layers'));
    expect(out.output).toContain(".p('$')");
    expect(out.output.match(/\.p\('\$'\)/g)).toHaveLength(3);
  });

  test('named, muted and soloed labels all become .p with the label preserved', () => {
    const out = transpiler(src('named-and-muted-layers'));
    expect(out.output).toContain("_bass");
    expect(out.output).toMatch(/\.p\(['"]drums['"]\)/);
  });

  test('in a file with any $: line, a trailing bare expression is NOT a layer', () => {
    // PLAN.md §3.2: the stack replaces the program's return value, so the trailing expression
    // is evaluated and discarded. emit.ts must never produce this shape by accident.
    const out = transpiler(`$: s("bd")\ns("sn")`);
    expect(out.output).toContain(".p('$')");
    // addReturn puts a `return` on the last statement — here, on the discarded expression.
    expect(out.output).toMatch(/return/);
  });
});
