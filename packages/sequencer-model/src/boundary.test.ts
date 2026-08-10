/**
 * The one thing this package promises: it does not link the audio engine.
 *
 * Every `@strudel/*` package and `superdough` are **AGPL-3.0-or-later**, and §13 is a network
 * clause — so a server that linked them would convey them to every browser that connected. D20 cut
 * the last edge (`model.ts → euclid.ts → runtime.ts`) and proved the result boots in a plain Node
 * process; D21 made the result a package so that `apps/server` could depend on it without reaching
 * into an app's `src/`. This file is what keeps that true.
 *
 * ## Why this lives here and every other test of this code lives in the app
 *
 * D21 put the model's tests in `apps/prototype`, and deliberately *all* of them: they verify against
 * the engine, the corpus, the browser's IndexedDB and the app's own presets, so any split line would
 * have been "does this test happen to need a fixture". This file is the stated exception, and the
 * reason is not tidiness — **a boundary test left behind in the app protects nothing the day the
 * package travels without it.** It needs no fixture, and it is about this directory rather than
 * about the music.
 *
 * ## Enumerate, do not traverse
 *
 * ❗The predecessor walked a closure from four roots, because the members were mixed into a
 * directory that also held React components and browser adapters. That was the right shape then and
 * it is strictly weaker than what is possible now: a traversal can only promise it reached the files
 * something imports, and `euclid.ts` had hidden two hops down exactly that way. The boundary is a
 * directory now, so this **lists** it. A file nobody imports yet is still checked.
 *
 * ❗**The `package.json` is not what makes this true, and the draft that said so was wrong.**
 * `packages/loopgraph` declares exactly `acorn` and `fraction.js`, and from inside it
 * `require.resolve('@strudel/core')` still succeeds out of the hoisted root `node_modules` — npm
 * hoists, Node's resolution walks up, and a dependency list it never consults constrains nothing.
 * The empty `dependencies` below is a statement of intent that this scan enforces, not the other way
 * round.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const HERE = new URL('./', import.meta.url);
const read = (file: string): string =>
  readFileSync(fileURLToPath(new URL(file, HERE)), 'utf8')
    // Comments first, or the paragraph above reports itself. Same rule `css.test.ts` records.
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ');

/** Every module in the package — tests included, since a test that links the engine links it. */
const MODULES = readdirSync(fileURLToPath(HERE)).filter((f) => /\.m?ts$/.test(f));

/**
 * The specifier of every `import`/`export … from '…'` in a file.
 *
 * ❗**Anchored on the statement and forbidden to cross a line, and both halves were bugs.** A bare
 * `/\bfrom\s*'([^']+)'/` looks right and is not: `storage.ts` contains `v['from']`, whose closing
 * quote makes `from'` — so the scan matched there and then ran `[^']+` across three lines to the
 * next apostrophe, reporting a fragment of arithmetic as an import. That is the third time in this
 * repo a preprocessing step has consumed more than it meant to (`css.test.ts`, `vocabulary.test.ts`)
 * and it fails the same way every time: **it does not error, it silently inspects the wrong text.**
 *
 * ❗**`from` is not what makes something an import, and requiring it left three doors open.** The
 * predecessor matched only `… from '…'` in single quotes, so `import '@strudel/core';` —
 * side-effect, no binding, no `from` — linked the engine and scanned clean, as did
 * `await import('…')` and any double-quoted specifier. The negative control did not catch it
 * because the control planted only the one form the scan could see: it proved the scan matches what
 * it matches. Every form below is now planted.
 *
 * `from` is therefore optional, `"` is allowed, and a second pattern picks up call-syntax
 * `import(…)` which is not statement-anchored. The quote classes stay closed (`[^;'"]`) so the
 * `v['from']` over-consumption above cannot come back through the widened door.
 */
const STATEMENT = /^[ \t]*(?:import|export)\b(?:[^;'"]*?\bfrom)?[ \t\n]*['"]([^'"\n]+)['"]/gm;
/**
 * ❗**Widened twice, and the second time by a reviewer rather than by me.** The first version of this
 * pattern required the quote to follow `import(` immediately, so two ordinary spellings walked past
 * it: `import(/* webpackIgnore: true *␟/ '@strudel/core')`, which is how a bundler directive is
 * written, and `` import(`@strudel/core`) ``, a no-substitution template literal. Both are valid
 * dynamic imports and both link the engine. A comment or backtick between the paren and the
 * specifier is not an exotic case — it is what tooling emits.
 */
const CALL = /\bimport[ \t]*\(\s*(?:\/\*[\s\S]*?\*\/\s*)?['"`]([^'"`\n]+)['"`]/g;

const importsOf = (src: string): string[] => [
  ...[...src.matchAll(STATEMENT)].map((m) => m[1]!),
  ...[...src.matchAll(CALL)].map((m) => m[1]!),
];

/**
 * The one dependency the model is allowed: the IR it compiles a song into.
 *
 * ❗Its own licence position is not taken on trust — `@cimbaloop/loopgraph` is ours and imports only
 * `acorn` and `fraction.js`, and the plain-Node probe at the foot of this file is what proves that
 * *transitively*. A one-level scan cannot: if loopgraph grew a Strudel import tomorrow, only
 * something that actually loads the graph would notice, and the probe loads all of it.
 */
const ALLOWED = /^@cimbaloop\/loopgraph(\/|$)/;

describe('the edit core does not link the engine', () => {
  test('the package is not empty and holds what it claims to', () => {
    // ❗A scan over an empty directory passes. `Outcome.found` in the R0 soak reported success for a
    // drag that never arrived, and this is the same shape one layer down.
    expect(MODULES.length).toBeGreaterThan(10);
    for (const required of ['commands.ts', 'authority.ts', 'song.ts', 'model.ts', 'euclid.ts']) {
      expect(MODULES, `${required} is not in the package`).toContain(required);
    }
  });

  /** What the scan objects to, as a function, so the negative control runs the real predicate. */
  const offending = (src: string): string[] =>
    importsOf(src).filter((from) => {
      if (from.startsWith('..')) return true; // a relative path that leaves the directory
      if (from.startsWith('.')) return false; // a sibling
      if (/^node:/.test(from) || from === 'vitest') return false;
      return !ALLOWED.test(from);
    });

  test('no module imports Strudel, superdough, or anything outside the package', () => {
    const bad = MODULES.flatMap((file) => offending(read(file)).map((from) => `${file} → ${from}`));
    expect(bad, 'the edit core links code from outside the package, so a server linking it would too').toEqual([]);

    // ❗**And it read something.** An empty pass is what a scan looks like when `read` returns
    // nothing or the regex stopped matching — the `Outcome.found` failure, which reported success
    // for a drag that never arrived. `model.ts` compiles a row into the IR, so it must be seen
    // importing exactly the one dependency this package is allowed.
    expect(importsOf(read('model.ts')).filter((f) => ALLOWED.test(f)).length).toBeGreaterThan(0);
    expect(MODULES.flatMap((f) => importsOf(read(f))).length).toBeGreaterThan(30);
  });

  test('the negative control: the scan can see a violation', () => {
    // ❗**Assembled, never written out — the first version of this test failed on itself.** A
    // planted import spelled literally is an import *in a scanned file*, and this file is in
    // `MODULES` because a test that links the engine links it too. Stripping comments is not enough:
    // a string literal survives that, which is the same trap `css.test.ts` records arriving from the
    // other side. So even the word `from` is concatenated in — anything less and the control is
    // inside the scan it is controlling.
    const F = `fr${'om'}`;
    const I = `imp${'ort'}`;
    const line = (spec: string): string => `import { x } ${F} '${spec}';`;
    const engine = `@${'strudel'}/core`;
    const escape = `..${'/'}../apps/runtime.ts`;
    expect(offending([line(engine), line(escape)].join('\n'))).toEqual([engine, escape]);
    // …and it passes what it should pass, or "sees a violation" is satisfied by seeing everything.
    expect(offending([line('@cimbaloop/loopgraph/build'), line('./song.ts'), line('node:crypto')].join('\n'))).toEqual(
      [],
    );

    // ❗**One spelling per way of linking, because the scan used to see exactly one of them.** Each
    // of these links the engine as hard as the named form; three were invisible. Asserted one at a
    // time so a failure names the spelling that regressed rather than a diff of five.
    const spellings: ReadonlyArray<readonly [string, string]> = [
      ['side-effect', `import '${engine}';`],
      ['side-effect, double-quoted', `import "${engine}";`],
      ['named, double-quoted', `import { x } ${F} "${engine}";`],
      ['namespace', `import * as e ${F} '${engine}';`],
      ['re-export', `export { x } ${F} '${engine}';`],
      ['re-export all', `export * ${F} '${engine}';`],
      // ❗`I` is assembled for the same reason `F` is, and it is not the same reason. The statement
      // pattern is line-anchored, so a planted `import … from` sitting inside a template literal is
      // out of its reach; the call pattern cannot be anchored — `import(…)` is an expression — so a
      // literal `import('@strudel/core')` here IS a match in a scanned file. Written out, this
      // control fails the suite by planting a violation rather than by detecting one.
      ['dynamic', `const e = await ${I}('${engine}');`],
      ['dynamic, double-quoted', `const e = await ${I}("${engine}");`],
      // The two a reviewer found still walking past the widened pattern — both are what tooling
      // writes, not exotica.
      ['dynamic, with a bundler comment', `const e = await ${I}(/${'*'} webpackIgnore ${'*'}/ '${engine}');`],
      // ❗Dynamic only. A *static* import's specifier must be a string literal — `import x from
      // \`mod\`` is a SyntaxError, verified with `node --input-type=module` — so demanding the
      // statement pattern catch a backtick would be demanding it catch code that cannot exist.
      ['dynamic, template literal', `const e = await ${I}(\`${engine}\`);`],
      ['type-only', `import type { X } ${F} '${engine}';`],
      ['multi-line', `import {\n  x,\n  y,\n} ${F} '${engine}';`],
    ];
    for (const [how, src] of spellings) {
      expect(offending(src), `a ${how} import of the engine is invisible to the scan`).toEqual([engine]);
    }

    // The widened door did not reopen the old one: a quoted key is still not an import.
    expect(offending(`const v = { a: 1 };\nconst k = v['${F}'];\nexport const n = 'plain';`)).toEqual([]);
  });

  test('the package declares only the IR — the statement the scan above is what enforces', () => {
    const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', HERE)), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    expect(Object.keys(manifest.dependencies ?? {})).toEqual(['@cimbaloop/loopgraph']);
  });

  /**
   * ❗**The scans above are an argument; this is the proof.** It spawns a real `node` — no vitest,
   * no alias, no bundler — and executes a `row.spread`, the one command that used to reach the
   * engine. A stray `@strudel/*` anywhere in the closure fails there immediately with the
   * `@kabelsalat/web` `SalatRepl` error `CLAUDE.md` documents, and *cannot* fail inside vitest,
   * because the alias in `vitest.config.ts` exists precisely to make it work.
   *
   * It is worth the second or so it costs: this is the single fact `apps/server` rests on, and the
   * only way to hold it is to keep running it.
   */
  test('and it actually runs there — a real node process, no alias', () => {
    const probe = fileURLToPath(new URL('./node-probe.mts', HERE));
    const out = execFileSync(process.execPath, ['--experimental-strip-types', probe], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    expect(out).toContain('euclid 3/8 → x..x..x.');
    expect(out).toContain('OK — the edit core runs in plain Node');
  }, 30_000);
});
