/**
 * **Which parts of this package anything is allowed to import — `docs/LOOPGRAPH.md` §3, D34.**
 *
 * Three different things live in `packages/loopgraph` and only one of them is the product's. The
 * spine (`ir` `build` `eval` `validate` `rational` `period`) is D12's execution format and every
 * song this app plays is built by it. `equiv/` is the game's grader, kept for one standing
 * obligation — `equiv.md` §8's re-validation run — and for nothing else. `sandbox/` is the archive
 * of a boundary D12 removed the need for; two of its three files still do corpus triage, and
 * `protocol.ts` has no consumer at all.
 *
 * ❗**This file is the difference between that being a decision and being a paragraph.** Nothing in
 * the type system separates the three: they are one package, one `exports` map, one `import` away
 * from each other, and the single thing standing between the grader and the deployed bundle today
 * is that `runtime.ts` happened to write `import type`. Measured: the built chunks contain no
 * `equiv/` and no `sandbox/` (`LOOPGRAPH.md` §1.1), and a value import from one product file is all
 * it would take for that to stop being true, with nothing red anywhere.
 *
 * ❗**The rule is classification, not a list.** Every importer of the two restricted directories must
 * be *named here with a reason*, so both ways of being wrong are red: a new importer nobody decided
 * on, and an exemption left behind by a file that no longer imports it. A test that only listed the
 * importers it knew about would go green on one it had never heard of — `pages.test.ts` says the
 * same thing about html files, and for the same reason.
 *
 * ❗**Two of the six tests are controls**, because a walk that reads nothing agrees with every rule
 * you can state, and a type-only detector that always answers `true` proves the crossing is a type
 * without ever looking. So: the walk asserts what it read, and the detector is shown answering
 * `false` on a value import in the same run.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
/** The repo root: `packages/loopgraph/src` → up three. */
const ROOT = resolve(here, '../../..');

/** Everywhere source lives. `corpus/` is vendored text and `scripts/` is `.mjs`. */
const TREES = ['apps', 'packages', 'spikes', 'tools'];
const SKIP = new Set(['node_modules', 'dist', '.git', 'coverage']);

/** Repo-relative, forward slashes — the form the tables below are written in. */
function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith('.ts') || name.endsWith('.tsx')) {
      out.push(full.slice(ROOT.length + 1).replaceAll('\\', '/'));
    }
  }
  return out;
}

const FILES = TREES.flatMap((t) => walk(join(ROOT, t))).sort();

interface Use {
  file: string;
  /** 1-indexed, so a failure message is clickable. */
  line: number;
  spec: string;
  /** The statement began `import type`, so the bundler erases it. */
  typeOnly: boolean;
}

/**
 * Every `@cimbaloop/loopgraph…` specifier in the tree, with whether its statement is type-only.
 *
 * ❗**Line-based, and deliberately not one regex over the whole file.** A lazy span between
 * `import` and `from '…'` is bounded by the *closing* anchor, so an earlier unrelated `import`
 * would match through several statements and answer about the wrong one — `guards-and-tests.md`
 * has that failure at length. Instead: find the specifier, then walk **backwards** to the nearest
 * line that starts a statement, bounded, and read that line.
 */
function usesIn(file: string): Use[] {
  const lines = readFileSync(join(ROOT, file), 'utf8').split('\n');
  const found: Use[] = [];
  lines.forEach((text, i) => {
    const spec = /'(@cimbaloop\/loopgraph[^']*)'/.exec(text)?.[1];
    if (spec == null) return;
    let j = i;
    while (j >= 0 && i - j < 20 && !/^\s*(import|export)\b/.test(lines[j] ?? '')) j--;
    const head = j >= 0 && i - j < 20 ? (lines[j] ?? '') : '';
    found.push({ file, line: i + 1, spec, typeOnly: /^\s*import\s+type\b/.test(head) });
  });
  return found;
}

/** The package's own files are not consumers of itself; `index.ts` is checked separately. */
const USES = FILES.filter((f) => !f.startsWith('packages/loopgraph/')).flatMap(usesIn);

/** `equiv/` and `sandbox/` — the two directories that are not the product's. */
const RESTRICTED = /^@cimbaloop\/loopgraph\/(equiv|sandbox)\b/;

/**
 * Who may import them, and why. **A reason, not a tick** — the next reader's question is always
 * whether this is an oversight, and only a sentence answers it.
 */
const ALLOWED: Readonly<Record<string, string>> = {
  // The abandoned board's scorer. `LOOPGRAPH.md` §2.2: the levels exist so that §8's re-validation
  // has something to run over, and the grader exists so that the levels can be scored.
  'apps/prototype/src/game.ts': "the game's scorer",
  // `equiv.md` §8's obligation, as a job that runs rather than a promise that it was done.
  'apps/prototype/src/revalidate.test.ts': "§8's re-validation run itself",
  // `equiv.md` §10's vectors, checked against the real engine rather than against our own reading.
  'spikes/a-headless/08-equiv-vectors.test.ts': "§10's vectors against the real engine",
  // 🛑 The ONE crossing on the deployed path, and it is a type — see `TYPE_ONLY` below.
  'apps/prototype/src/runtime.ts': "the `Clock` type, and a type is erased before a bundler sees it",
  // Corpus triage: which vendored patterns reach for the network, the DOM, live input. P7 and D10.
  // `filter.ts`'s own header spends nine lines saying it is not the security boundary.
  'spikes/c-parsing/04-corpus-filter.test.ts': 'static triage over the vendored corpus',
};

/**
 * 🛑 **Files on the deployed path that may name a restricted directory only as a type.**
 *
 * `runtime.ts` is the seam where Strudel is imported, so it is in the bundle, and it is also what
 * `game.ts` builds its clock from — which is why it names `equiv` at all. A *value* import here
 * would put the grader in the bundle with nothing else changing and nothing else red.
 */
const TYPE_ONLY = new Set(['apps/prototype/src/runtime.ts']);

describe('the walk read what it claims to have read', () => {
  it('❗found the tree, not an empty directory', () => {
    // 236 files on 2026-08-28. The bound is loose on purpose: it fails on a broken root, not on
    // somebody adding a file.
    expect(FILES.length).toBeGreaterThan(150);
    expect(USES.length).toBeGreaterThan(60);
  });

  it('❗found a known spine import in a known file', () => {
    const midi = USES.filter((u) => u.file === 'apps/prototype/src/loop/midi.ts');
    expect(midi.map((u) => u.spec)).toContain('@cimbaloop/loopgraph/eval');
  });

  it('❗the type-only detector answers false as well as true', () => {
    const asType = USES.filter((u) => RESTRICTED.test(u.spec) && u.typeOnly).map((u) => u.file);
    const asValue = USES.filter((u) => RESTRICTED.test(u.spec) && !u.typeOnly).map((u) => u.file);
    expect(asType).toContain('apps/prototype/src/runtime.ts');
    expect(asValue).toContain('apps/prototype/src/game.ts');
  });
});

describe('the disposition', () => {
  it('nothing imports `equiv/` or `sandbox/` without a reason written down', () => {
    const undecided = USES.filter((u) => RESTRICTED.test(u.spec) && !(u.file in ALLOWED));
    expect(undecided.map((u) => `${u.file}:${u.line} ${u.spec}`)).toEqual([]);
  });

  it('every reason still names a file that still imports one of them', () => {
    const importers = new Set(USES.filter((u) => RESTRICTED.test(u.spec)).map((u) => u.file));
    const stale = Object.keys(ALLOWED).filter((f) => !importers.has(f));
    expect(stale).toEqual([]);
  });

  it('🛑 the crossing on the deployed path is a type, or the grader is in the bundle', () => {
    const asValue = USES.filter(
      (u) => TYPE_ONLY.has(u.file) && RESTRICTED.test(u.spec) && !u.typeOnly,
    );
    expect(asValue.map((u) => `${u.file}:${u.line} ${u.spec}`)).toEqual([]);
  });

  /**
   * ❗**Read comment-stripped, and this test failed red first for exactly that reason** — the
   * barrel's docblock explains *why* it no longer exports `sandbox/`, so a scan of the raw text
   * finds the rationale and reports the rule broken. `pages.test.ts` hit the same trap on
   * `vite.config.ts` and says so at length; that it recurs the first time anybody writes a
   * second one of these is the point.
   *
   * The `./eval.ts` assertion is the stripper's control: block comments first, then line
   * comments, and if that ate the exports the first expectation is red before the second is
   * reached.
   */
  it('the barrel does not advertise the archive', () => {
    const raw = readFileSync(join(here, 'index.ts'), 'utf8');
    const barrel = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    expect(barrel).toContain('./eval.ts');
    expect(barrel).not.toContain('sandbox/');
  });
});
