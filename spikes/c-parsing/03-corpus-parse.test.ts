/**
 * Spike C / 3 — the coverage gate: **100% of the corpus parses as plain JS**.
 *
 * This is the half of Spike C that could not run until the corpus was vendored. D11 rests on
 * it: if raw Strudel source is not universally parseable by acorn under Strudel's own options,
 * then reading raw source instead of transpiler output is not a free choice.
 *
 * Two failure modes are distinguished, because they mean opposite things:
 *   - a *parse* failure falsifies D11's premise;
 *   - a pattern that parses but yields nothing the IR can hang off is a P7 `Opaque` case,
 *     which is expected and merely counted.
 */
import { parse, type Comment } from 'acorn';
import { describe, expect, test } from 'vitest';
import { loadManifest, readSource, uniquePatterns } from './corpus.ts';

/** Exactly the options `@strudel/transpiler@1.2.6` uses (transpiler.mjs:25). */
const ACORN_OPTIONS = {
  ecmaVersion: 2022 as const,
  allowAwaitOutsideFunction: true,
  locations: true,
};

const manifest = loadManifest();

/** The JS corpus: everything except Mondo Notation, which is a different language. */
const patterns = uniquePatterns(manifest).filter((p) => p.lang !== 'mondo');

/**
 * Three snippets in `learn/code.mdx` are **deliberately invalid** — the page is teaching JS
 * syntax by showing what breaks ("What happens if we try to 'break' this pattern?"). Pinned by
 * id so the gate stays exact in both directions: a new failure fails the test, and so does one
 * of these starting to parse.
 */
const EXPECTED_PARSE_FAILURES = [
  'docs/learn-code-002', // note(c a f e).s(piano)
  'docs/learn-code-003', // note("c a f e")s("piano")
  'docs/learn-code-004', // note["c a f e"].s{"piano"}
];

describe('corpus is present and shaped as expected', () => {
  test('manifest pins the commit it was extracted from', () => {
    expect(manifest.origin.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(manifest.counts.total).toBeGreaterThan(100);
  });

  test('every entry carries provenance — source, author slot, origin url', () => {
    for (const p of manifest.patterns) {
      expect(p.origin.url).toContain(manifest.origin.commit);
      expect(p.origin.path).toMatch(/\.(mjs|mdx)$/);
      expect(p).toHaveProperty('author');
      expect(p).toHaveProperty('license');
    }
  });

  test('the tune count still matches the 2026-08-02 census', () => {
    expect(manifest.counts.tunes).toBe(31);
  });
});

describe('the gate', () => {
  test('100% of the deduplicated JS corpus parses, bar three deliberate counter-examples', () => {
    const failures: { id: string; url: string; error: string }[] = [];

    for (const p of patterns) {
      try {
        const comments: Comment[] = [];
        const ast = parse(readSource(p), { ...ACORN_OPTIONS, onComment: comments });
        expect(ast.type).toBe('Program');
      } catch (e) {
        failures.push({ id: p.id, url: p.origin.url, error: (e as Error).message });
      }
    }

    // Printed rather than asserted-away: a failure here is a D11 problem, and the list is
    // the evidence.
    if (failures.some((f) => !EXPECTED_PARSE_FAILURES.includes(f.id))) {
      console.error(JSON.stringify(failures, null, 2));
    }
    expect(failures.map((f) => f.id).sort()).toEqual([...EXPECTED_PARSE_FAILURES].sort());
  });

  test('Mondo Notation is excluded because it is not JavaScript', () => {
    const mondo = uniquePatterns(manifest).filter((p) => p.lang === 'mondo');
    expect(mondo.length).toBeGreaterThan(0);
    // Every one of them is a `<MiniRepl mondo …>` on the one page that teaches it.
    expect(new Set(mondo.map((p) => p.origin.path))).toEqual(
      new Set(['website/src/pages/learn/mondo-notation.mdx']),
    );
    // And the discriminator is load-bearing: they really do not parse as JS.
    const parses = mondo.filter((p) => {
      try {
        parse(readSource(p), ACORN_OPTIONS);
        return true;
      } catch {
        return false;
      }
    });
    expect(parses).toEqual([]);
  });

  test('the gate is not vacuous — the same parser rejects broken source', () => {
    expect(() => parse('s("bd sn"', ACORN_OPTIONS)).toThrow();
    expect(patterns.length).toBeGreaterThan(400);
  });
});

describe('what the parse yields, counted', () => {
  test('census of top-level statement shapes', () => {
    const shapes = new Map<string, number>();
    let empty = 0;

    for (const p of patterns) {
      if (EXPECTED_PARSE_FAILURES.includes(p.id)) continue;
      const ast = parse(readSource(p), ACORN_OPTIONS) as unknown as { body: { type: string }[] };
      if (ast.body.length === 0) empty++;
      for (const stmt of ast.body) shapes.set(stmt.type, (shapes.get(stmt.type) ?? 0) + 1);
    }

    // Only comments, no statements: parses fine, carries no pattern. Real, and rare.
    console.log('empty programs:', empty);
    console.log('top-level statements:', JSON.stringify(Object.fromEntries([...shapes].sort((a, b) => b[1] - a[1]))));

    // The two shapes §3.2's layer rule is written over must both be present in quantity.
    expect(shapes.get('ExpressionStatement') ?? 0).toBeGreaterThan(100);
    expect(shapes.get('LabeledStatement') ?? 0).toBeGreaterThan(50);
  });
});
