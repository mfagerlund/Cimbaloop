/**
 * `ROADMAP.md` §6.3's completeness gate.
 *
 * The requirement is deliberately not "write a test per command" — that is a list you can leave one
 * off, which is the failure this repo has already paid for four times over with the engine-in-a-ref
 * bug, and twice more in one week with a count written into prose (`wild-stats.mjs`'s docblock, and
 * §6.1's own gap table, which said 17 when the answer was 18). So this file holds two gates that
 * fail *by themselves* when a gesture escapes the command path:
 *
 * 1. **A source scan.** Every UI file, comment-stripped, must reach the model only through the
 *    command path. The set of forbidden names is enumerated from `model.ts` and `song.ts` at run
 *    time — every exported function that returns a `Loop` or a `Song` — so a *new* mutator is
 *    covered the day it is written rather than the day somebody remembers this file.
 * 2. **A table-driven suite** over the command union, in `commands-cover.test.ts`, where the
 *    exhaustive `switch` makes a missing variant a compile error rather than a silent gap.
 *
 * ❗Both scans run on a comment-stripped copy. The `:disabled` guard in `css.test.ts` passed its own
 * negative control by reading a *comment* that named the rule, and a doc comment here quoting
 * `paint(l, r, i, on, degs)` reads exactly like the call it forbids.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { stripped } from './strip.ts';

/**
 * Two roots, because D21 moved the model out and the surface stayed.
 *
 * ❗Kept as two named readers rather than one that guesses from the extension: this gate's whole
 * argument is that the forbidden set is *enumerated from the model*, so which file each side reads
 * has to be legible. When the paths went stale on the move, four tests here went red at once — which
 * is the right failure, and the reason they are not written as "scan whatever is in this directory".
 */
const UI_DIR = new URL('./', import.meta.url);
const MODEL_DIR = new URL('../../../../packages/sequencer-model/src/', import.meta.url);
const readUi = (name: string): string => readFileSync(fileURLToPath(new URL(name, UI_DIR)), 'utf8');
const readModel = (name: string): string => readFileSync(fileURLToPath(new URL(name, MODEL_DIR)), 'utf8');

/**
 * Comments out, and **string literals blanked**, because a rejection message may legitimately name
 * the verb it is rejecting.
 *
 * 🛑 **This had its own three regexes, and the third blanked code.** `` `(?:[^`\\]|\\.)*` `` takes
 * the *whole* template literal, interpolations included — so `` `${paint(row, 3)} steps` `` arrived
 * here as an empty template and a call site went unexamined. That is `docs/MIX.md` §4's defect
 * exactly, in a second file: the scan reports the file clean by not looking at a quarter of it.
 * `strip.ts` is the one corrected walk, and `mixhere.test.ts` holds its controls.
 */
const strip = stripped;

/**
 * Every exported function of a module, as `name → return type`.
 *
 * ❗**Two declaration forms, and the second was found by this gate failing on itself.** The first
 * version read `export function` only, so `starterSong` — `export const starterSong = (): Song =>`
 * — was invisible to it, and with it any future mutator someone happened to write as an arrow. A
 * gate that covers one spelling of a declaration is a gate you can step around without meaning to.
 *
 * ❗The parse is checked against its own input rather than trusted: the count of declarations must
 * equal the count classified, so a signature this regex cannot read fails loudly instead of quietly
 * dropping a mutator out of the forbidden set. That is the whole difference between a gate and a
 * decoration. Its companion is the return-annotation test below — an arrow with no annotation is
 * unreadable to any regex, so the annotation is made mandatory rather than assumed.
 */
function exportedFunctions(src: string): Map<string, string> {
  const body = strip(src);
  const out = new Map<string, string>();
  for (const m of body.matchAll(/export function (\w+)\s*\(([\s\S]*?)\)\s*:\s*([\w<>[\]| ]+?)\s*\{/g)) {
    out.set(m[1]!, m[3]!.trim());
  }
  for (const m of body.matchAll(/export const (\w+)\s*=\s*\(([\s\S]*?)\)\s*:\s*([\w<>[\]| ]+?)\s*=>/g)) {
    out.set(m[1]!, m[3]!.trim());
  }
  const declared = new Set([
    ...[...body.matchAll(/export function (\w+)/g)].map((m) => m[1]!),
    ...[...body.matchAll(/export const (\w+)\s*=\s*\(/g)].map((m) => m[1]!),
  ]);
  const missed = [...declared].filter((n) => !out.has(n));
  expect(missed, 'a signature in this module could not be parsed, so the gate is incomplete').toEqual(
    [],
  );
  return out;
}

/**
 * The names a UI file may not call.
 *
 * A function returning `Loop` or `Song` is by definition an edit — there is no read-only reason to
 * produce one. Enumerated rather than listed, for the reason in the file docblock.
 */
function mutators(): Set<string> {
  const out = new Set<string>();
  for (const file of ['model.ts', 'song.ts']) {
    for (const [name, ret] of exportedFunctions(readModel(file))) {
      if (ret === 'Loop' || ret === 'Song') out.add(name);
    }
  }
  return out;
}

/**
 * Names a UI file may call despite returning a `Song`, each with the reason it is not a musical
 * edit.
 *
 * ❗An allow-list is a hand-maintained list, which is what this file exists to argue against — but
 * it fails in the **safe** direction. Forgetting an entry makes the gate red, never green, so the
 * cost of it rotting is a failing test rather than an escaped gesture.
 */
const ALLOWED: Readonly<Record<string, string>> = {
  // The command path itself. `applyEdit` is what `command()` calls; `applyCommand` is what the
  // whole cell vocabulary will call once §6 lands.
  applyEdit: 'the command path',
  applyCommand: 'the command path',
  // Construction, not edit: these make a document rather than change one, and they run at the load
  // boundary (a preset, a file, an empty session) where there is nothing yet to send a command to.
  starterSong: 'constructs a new document',
  starterLoop: 'constructs a new document',
  songFromLoop: 'the v1 load boundary',
};

/**
 * 🛑 **The directory, not a list — because the list had lost `Editor.tsx`, the largest file in the
 * tree.** It read `['App.tsx', 'Grid.tsx', 'Roll.tsx', 'menus.tsx', 'Sections.tsx']`, which is what
 * the surface was **before U1 split the editor out of `App.tsx`**; from that day, 117 kB carrying
 * every transport control, the section strip's handlers and every panel call site sat outside both
 * scans below, and nothing about a green run said so. Same shape as `privacy.test.ts`'s server scan
 * naming `actor.ts` while S3 put sign-in in `google.ts`: **a list of inputs is a thing you can leave
 * one off**, so the directory is the input and the listing is what gets read.
 *
 * ❗Every `.tsx` here, since a component is a place a gesture can be written; the `.ts` modules are
 * hooks and adapters, and `useSong`/`useCollab` *are* the command path this gate is about.
 */
const UI = readdirSync(fileURLToPath(UI_DIR))
  .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
  .sort();

describe('§6.3 — the completeness gate', () => {
  test('the forbidden set is enumerated, not guessed', () => {
    const found = mutators();
    // An anchor, not the list: if the parse silently stopped finding things, these are the names
    // whose absence would be least noticeable, because nothing else in the suite mentions them.
    for (const name of ['paint', 'holdOver', 'chordRow', 'applySpread', 'removeTrack', 'moveTrack']) {
      expect(found, `${name} is a mutator and the scan cannot see it`).toContain(name);
    }
    expect(found.size).toBeGreaterThan(25);
  });

  test('the scan reads every UI file, and reads code rather than blanks', () => {
    /**
     * ❗**What it looked at, not only what it failed to find.** Two silent ways this scan has been
     * blind: a file left off `UI` when the editor was split, and a stripper that blanked template
     * interpolations. Both leave the assertion below green over text nobody examined, so the floor
     * is on the *examined bytes*, and the second half proves a call inside a template hole survives.
     */
    expect(UI.length, 'the .tsx listing came back nearly empty').toBeGreaterThan(10);
    for (const anchor of ['App.tsx', 'Editor.tsx', 'Grid.tsx', 'menus.tsx']) {
      expect(UI, `${anchor} is not in the listing this scan reads`).toContain(anchor);
    }
    let read = 0;
    for (const file of UI) read += strip(readUi(file)).replace(/\s+/g, '').length;
    expect(read, 'the UI scan is reading almost nothing').toBeGreaterThan(100_000);
    expect(strip('const s = `${paint(row, 3)} steps`;')).toContain('paint(');
    expect(strip("const why = 'call paint() yourself';"), 'a string was read as code').not.toContain(
      'paint(',
    );
  });

  test('no UI file reaches a model mutator outside the command path', () => {
    const forbidden = [...mutators()].filter((n) => ALLOWED[n] === undefined);
    const escapes: string[] = [];
    for (const file of UI) {
      const body = strip(readUi(file));
      for (const name of forbidden) {
        // A call, not a mention: `onPaint` and `repaint` must not match `paint`.
        const at = [...body.matchAll(new RegExp(String.raw`(?<![\w.$])${name}\s*\(`, 'g'))];
        if (at.length > 0) escapes.push(`${file}: ${name}() × ${at.length}`);
      }
    }
    expect(
      escapes,
      'a gesture reaches the model directly, so it has no serialisable representation',
    ).toEqual([]);
  });

  /**
   * ❗The one thing the scan above cannot do without a type checker. `export const f = (x) => …`
   * has no readable return type, so it would fall out of the forbidden set silently — the same hole
   * `starterSong` walked through on this file's first run, one declaration form over. Both modules
   * already annotate every exported arrow, so this pins the style rather than asking for a change.
   */
  test('every exported arrow says what it returns, or the scan cannot classify it', () => {
    for (const file of ['model.ts', 'song.ts']) {
      const body = strip(readModel(file));
      const bare = [...body.matchAll(/export const (\w+)\s*=\s*(?:\(([\s\S]*?)\)|\w+)\s*=>/g)]
        .filter((m) => !/\)\s*:\s*[\w<>[\]| ]+\s*=>/.test(m[0]))
        .map((m) => m[1]!);
      expect(bare, `${file} exports an arrow with no return type, so the gate cannot see it`).toEqual(
        [],
      );
    }
  });

  /**
   * ❗**A React state updater may run more than once, so it may not mint anything.**
   * `setSong((s) => applyCommand(s, c, seededIds(newSeed())))` reads as one gesture and is not: on
   * a replayed updater it mints a *second* seed, so the ids in the document stop matching the ids
   * in the command envelope — which is exactly the divergence the seed exists to prevent, and
   * which only a *creating* gesture would ever reveal. `useHistory.set` wraps the caller's updater
   * inside `setH`, so the caller's function is a React updater whatever it looks like locally.
   *
   * A scan rather than a test with a DOM, because reproducing it needs React to choose to replay —
   * which it is permitted to do and not obliged to do, so the reproduction would be flaky in the
   * direction that says "fixed".
   */
  test('no state updater mints a seed', () => {
    for (const file of UI) {
      const body = strip(readUi(file));
      for (const m of body.matchAll(/set[A-Z]\w*\(\s*\((\w*)\)\s*=>/g)) {
        // The updater's body, to its balanced close — good enough on this codebase's formatting,
        // and the assertion below fails loudly if the slice is wrong rather than passing quietly.
        const from = m.index + m[0].length;
        const chunk = body.slice(from, from + 400);
        expect(
          chunk.includes('newSeed('),
          `${file}: a state updater mints a seed, so a replay changes the ids`,
        ).toBe(false);
      }
    }
  });

  test('every allow-list entry names a real export and gives a reason', () => {
    const all = new Set([
      ...exportedFunctions(readModel('model.ts')).keys(),
      ...exportedFunctions(readModel('song.ts')).keys(),
    ]);
    for (const [name, why] of Object.entries(ALLOWED)) {
      // `applyCommand` is allowed ahead of existing, so that the conversion commit does not have to
      // edit this file. Everything else must be real, or the allow-list is hiding a rename.
      if (name !== 'applyCommand') {
        expect(all, `${name} is allowed but no longer exists`).toContain(name);
      }
      expect(why.length, `${name} is allowed with no reason`).toBeGreaterThan(8);
    }
  });
});
