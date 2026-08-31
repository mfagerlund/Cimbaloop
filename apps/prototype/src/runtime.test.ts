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
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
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

/**
 * Which files link the audio engine, enumerated rather than asserted in prose.
 *
 * ❗**The prose was already false when this scan was written.** `CLAUDE.md`'s path table calls
 * `runtime.ts` the "only Strudel importer" and `docs/STATE.md` §2 "the only file importing Strudel";
 * a scan of `apps/` and
 * `packages/` on 2026-08-31 found **four** files importing `@strudel/*`: `runtime.ts`, `audio.ts`,
 * `loop/midi.ts` and `loop/midi.test.ts`. Nothing was wrong with the imports — `midi.ts` uses
 * Strudel's own `noteToMidi` on purpose, so that nothing between the hap and the file reinterprets a
 * note — the sentence was wrong, and it had been wrong with a green suite because no test read it.
 * That is the generalisation: **a claim about which files import something is a `readdir` and a
 * regex, and until somebody writes them it is decoration.**
 *
 * ## Why a licence boundary and not tidiness
 *
 * `@strudel/*` and `superdough` are AGPL-3.0-or-later (D26), so "which files link the engine" decides
 * what the app owes and what `apps/server` must never become. `packages/sequencer-model` proves the
 * *package* side with `boundary.test.ts`, which lists a directory and forbids the engine outright.
 * This is the app side of the same question, and it cannot forbid — the app is *supposed* to link the
 * engine — so it does the other enforceable thing: it pins the set. A new importer is red, and the
 * fix is either to move the import or to add a line here, deliberately.
 *
 * ❗**The patterns are lifted from `boundary.test.ts` on purpose**, comment for comment, because they
 * are the ones that have already been through the four escapes recorded there: `from` is optional (a
 * side-effect `import '…'` links just as hard), double quotes count, the statement pattern is
 * line-anchored so `v['from']` cannot make it run away across three lines, and the call pattern
 * tolerates a bundler comment or a backtick between the paren and the specifier. A second, weaker
 * copy of this regex would be the more expensive mistake.
 *
 * ## What this deliberately does not cover
 *
 * `spikes/` and `tools/ingest/` are outside the walk: they import the engine freely and always did —
 * 9 files under `spikes/` and `tools/ingest/period-histogram.mjs`, measured the same day — because
 * they are measurement rigs that nothing ships. `scripts/` was measured too and imports the engine
 * nowhere. Widening the walk to them would mean maintaining an allowance for files whose whole job is
 * to execute Strudel.
 *
 * ❗`audio.test.ts` is **not** in the set and that is correct: it calls `vi.mock('@strudel/webaudio', …)`
 * with a factory, which replaces the module rather than loading it. A mock is not a link, and the
 * scan agreeing with that is worth stating because the file is the one that reads most like a
 * counter-example.
 */
describe('the app side of the licence boundary: who links the engine', () => {
  const ROOT = new URL('../../../', import.meta.url);

  /** Directories with no source of ours in them. `dist` in particular is the engine, bundled. */
  const SKIP = new Set(['node_modules', 'dist', 'coverage', '.vite']);

  /** Every TypeScript module under a root, POSIX-relative to the repo root. Tests included: a test
   * that imports the engine imports it. */
  function sources(root: string): string[] {
    const out: string[] = [];
    const walk = (rel: string): void => {
      for (const entry of readdirSync(fileURLToPath(new URL(rel, ROOT)), { withFileTypes: true })) {
        if (entry.isDirectory()) {
          if (!SKIP.has(entry.name)) walk(`${rel}${entry.name}/`);
        } else if (/\.(?:m|c)?tsx?$/.test(entry.name)) {
          out.push(`${rel}${entry.name}`);
        }
      }
    };
    walk(`${root}/`);
    return out.sort();
  }

  const FILES = [...sources('apps'), ...sources('packages')];

  const read = (rel: string): string =>
    readFileSync(fileURLToPath(new URL(rel, ROOT)), 'utf8')
      // Comments first, or the paragraph above reports itself. Same rule `boundary.test.ts` records.
      .replace(/\/\*[\s\S]*?\*\//g, ' ')
      .replace(/^\s*\/\/.*$/gm, ' ');

  const STATEMENT = /^[ \t]*(?:import|export)\b(?:[^;'"]*?\bfrom)?[ \t\n]*['"]([^'"\n]+)['"]/gm;
  const CALL = /\bimport[ \t]*\(\s*(?:\/\*[\s\S]*?\*\/\s*)?['"`]([^'"`\n]+)['"`]/g;

  const importsOf = (src: string): string[] => [
    ...[...src.matchAll(STATEMENT)].map((m) => m[1]!),
    ...[...src.matchAll(CALL)].map((m) => m[1]!),
  ];

  /** What the scan objects to, as a function, so the negative control runs the real predicate. */
  const engineImports = (src: string): string[] =>
    // ❗The suffix guard binds to `superdough` alone, and the first draft put it outside the
    // alternation — where `@strudel/core` needed a *second* slash to count, so the predicate returned
    // nothing for every spelling and both tests failed as one. It failed loudly only because the
    // negative control was there; the set test alone would have read as "no file imports the engine".
    [...new Set(importsOf(src).filter((from) => /^(?:@strudel\/|superdough(?:\/|$))/.test(from)))].sort();

  /**
   * The measured set, 2026-08-31, with the specifier each file takes — not just the file name, so
   * that `audio.ts` quietly growing a `@strudel/transpiler` import is red too. D12 is the reason that
   * one matters: the transpiler executes source text, and this app does not.
   */
  const ALLOWED: ReadonlyArray<readonly [string, readonly string[]]> = [
    // The vocabulary. `eval.ts` calls whatever `lookup` returns, so this file *is* the language.
    ['apps/prototype/src/runtime.ts', ['@strudel/core', '@strudel/mini', '@strudel/tonal']],
    // The output stage, and dynamic on purpose: `session.ts` must not pull the engine into the wire.
    ['apps/prototype/src/audio.ts', ['@strudel/webaudio']],
    // `noteToMidi`, so that the exporter reads a note exactly as the engine that sounded it does.
    ['apps/prototype/src/loop/midi.ts', ['@strudel/core']],
    // And its test, for the same reason stated the other way round: a table here would drift.
    ['apps/prototype/src/loop/midi.test.ts', ['@strudel/core']],
  ];

  test('the walk found the tree, not an empty directory', () => {
    // ❗A scan over nothing passes. Measured 2026-08-31: 221 files, 1 064 specifiers. The floors are
    // set below those so ordinary growth does not trip them, and far above what a broken walk or a
    // regex that stopped matching would return.
    expect(FILES.length).toBeGreaterThan(150);
    expect(FILES.flatMap((f) => importsOf(read(f))).length).toBeGreaterThan(700);

    // ❗And it reached *both* trees and their subdirectories. A walk that silently stopped at the
    // first level would still clear the counts above on `apps/` alone, and would then report the
    // server as engine-free without having opened it.
    for (const required of [
      'apps/prototype/src/loop/session.ts',
      'apps/server/src/access.ts',
      'packages/sequencer-model/src/song.ts',
      'packages/loopgraph/src/eval.ts',
    ]) {
      expect(FILES, `${required} was not scanned`).toContain(required);
    }
  });

  test('exactly these files import Strudel or superdough', () => {
    const found = FILES.map((file) => [file, engineImports(read(file))] as const).filter(([, e]) => e.length > 0);

    const fmt = (rows: ReadonlyArray<readonly [string, readonly string[]]>): string[] =>
      rows.map(([file, specs]) => `${file} → ${[...specs].sort().join(', ')}`).sort();

    // ❗One assertion, both directions. A new importer is a line the expectation does not have; a
    // *removed* one is a line it has and the tree does not, which matters just as much — that is the
    // day `CLAUDE.md`'s sentence could become true again, and it should be noticed rather than
    // rediscovered.
    expect(fmt(found), 'the set of files linking the AGPL engine has changed — see D20/D26').toEqual(fmt(ALLOWED));
  });

  test('the negative control: the scan can see an importer it is not expecting', () => {
    // ❗**Assembled, never written out — this file is inside the set it scans.** `runtime.test.ts` is
    // under `apps/prototype/src`, so a literal `import('@strudel/core')` below would not be a control,
    // it would be a violation, and the test above would fail by planting one. Stripping comments does
    // not help: a string literal survives that. So the specifier and the keyword are both concatenated,
    // which is the same trick `boundary.test.ts` and `css.test.ts` record arriving from either side.
    const F = `fr${'om'}`;
    const I = `imp${'ort'}`;
    const engine = `@${'strudel'}/core`;
    const dough = `super${'dough'}`;

    // ❗One spelling per way of linking, asserted one at a time so a failure names the spelling that
    // regressed rather than a diff of eleven. Every one of these links the engine as hard as the
    // named form, and in `boundary.test.ts` four of them were once invisible.
    const spellings: ReadonlyArray<readonly [string, string]> = [
      ['named', `import { x } ${F} '${engine}';`],
      ['side-effect', `import '${engine}';`],
      ['side-effect, double-quoted', `import "${engine}";`],
      ['namespace', `import * as e ${F} '${engine}';`],
      ['type-only', `import type { X } ${F} '${engine}';`],
      ['re-export', `export { x } ${F} '${engine}';`],
      ['re-export all', `export * ${F} '${engine}';`],
      ['multi-line', `import {\n  x,\n  y,\n} ${F} '${engine}';`],
      ['dynamic', `const e = await ${I}('${engine}');`],
      ['dynamic, double-quoted', `const e = await ${I}("${engine}");`],
      ['dynamic, template literal', `const e = await ${I}(\`${engine}\`);`],
      ['dynamic, with a bundler comment', `const e = await ${I}(/${'*'} webpackIgnore ${'*'}/ '${engine}');`],
    ];
    for (const [how, src] of spellings) {
      expect(engineImports(src), `a ${how} import of the engine is invisible to the scan`).toEqual([engine]);
    }

    // superdough is reachable without ever naming `@strudel` — `@strudel/webaudio` is a re-export of
    // it — so the pattern has to carry it by name, and a subpath of either counts.
    expect(engineImports(`import { s } ${F} '${dough}';`)).toEqual([dough]);
    expect(engineImports(`import { x } ${F} '${dough}/sampler.mjs';`)).toEqual([`${dough}/sampler.mjs`]);
    expect(engineImports(`import { x } ${F} '${engine}/controls.mjs';`)).toEqual([`${engine}/controls.mjs`]);

    // …and it passes what it should pass, or "sees an importer" is satisfied by seeing everything.
    for (const innocent of ['@cimbaloop/loopgraph/eval', './runtime.ts', 'node:fs', 'vitest', 'react']) {
      expect(engineImports(`import { x } ${F} '${innocent}';`), `${innocent} was read as the engine`).toEqual([]);
    }
    // A name that merely starts with the same letters is a different package, not a subpath.
    expect(engineImports(`import { x } ${F} '${dough}-mock';`)).toEqual([]);
    // The widened door did not reopen the old one: a quoted key is still not an import.
    expect(engineImports(`const v = { a: 1 };\nconst k = v['${F}'];\nexport const n = 'plain';`)).toEqual([]);

    // ❗And the predicate is run against a real file, not only against strings. `midi.ts` is in the
    // allowed set because it genuinely imports `@strudel/core`; if `read` ever returned nothing, every
    // assertion above would still pass on its synthetic input while the scan saw an empty tree.
    expect(engineImports(read('apps/prototype/src/loop/midi.ts'))).toEqual(['@strudel/core']);
    expect(engineImports(read('apps/server/src/core.ts'))).toEqual([]);
  });
});
