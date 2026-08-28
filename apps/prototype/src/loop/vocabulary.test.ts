/**
 * One word for the thing, on the surface.
 *
 * A stack of steps in this editor has three names and they are not interchangeable:
 *
 * | word | where it is right |
 * |---|---|
 * | **track** | everything a player reads — tooltips, panel titles, option text, the manual |
 * | **row** | the code. `Row`, `rowChain`, `mapRow`, `.row__head`, `props.row` |
 * | **layer** | the IR. `Doc.layers`, one orbit each (P9) — a LoopGraph word, not a UI one |
 *
 * ❗**This exists because the vocabulary had already split, and split by accident.** The word was
 * "row" everywhere until the add buttons, the length panel and the track head were written — each of
 * which said "track" because that is the word for it — leaving roughly half the surface using each,
 * often within one panel. Nobody decided that; it is just what happens when the choice lives in
 * someone's head instead of in a test. A player meeting both concludes there are two kinds of thing.
 *
 * So the rule is asserted where it can be checked cheaply: **no user-visible string in the loop
 * editor contains the word "row"**. It reads the text three ways — quoted literals, template
 * literals, and JSX text between tags — with comments and `className` values removed first, because
 * those are code. It cannot see everything (a word assembled from two variables would slip through)
 * and it does not need to: what it catches is the thing that actually happened, which is prose
 * written in the wrong register by someone who was thinking about the model.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const HERE = new URL('./', import.meta.url);

/**
 * Everything in a `.tsx` file that a player can read.
 *
 * ❗Order matters and each step is load-bearing:
 *  - **comments first**, or a JSX comment about the row's length is reported as user-facing text.
 *    Same lesson as `css.test.ts` stripping them before scanning for rules.
 *  - **`className` next**, because `` `row ${muted ? 'row--muted' : ''}` `` is a template literal
 *    full of the word and is not prose.
 *  - **template holes before the literals, innermost first, to a fixed point.** `${…}` is an
 *    expression and nobody reads it — but the reason for the loop is nesting. A one-pass strip
 *    cannot cope with `` `Read over ${slow} cycle${shift === 0 ? '' : `, nudged ${…}`}` ``: the
 *    backtick inside the hole ends the outer literal early, so what came out was the *tail of the
 *    expression* — `${row.shift === 0 ? '' :` — reported as prose containing "row". Collapsing the
 *    innermost braces repeatedly leaves the outer literal with no inner backticks at all.
 */
/**
 * ❗**A JSX comment strip that can run past its own comment deletes code, silently.**
 *
 * `\{\s*\/\*[\s\S]*?\*\/\s*\}` looks right and is not: lazy or not, if the first comment-close is
 * *not* followed by `}` the engine keeps extending until it finds one that is. `SoundMenu.tsx` opens a
 * destructured parameter list with `{` and a doc comment on the next line, so the match began at
 * line 83 and ended at the first real JSX comment two hundred lines later — swallowing a third of
 * the file, including the tooltip a planted regression had been put in. The scan reported a clean
 * pass on text it had thrown away.
 *
 * `(?:(?!\*\/)[\s\S])*` forbids a comment-close inside the body, so the match is one whole JSX comment
 * or is nothing. Generalisation, and it is the same one `css.test.ts` records: **a preprocessing
 * step that can consume more than it means to turns a guard into a rubber stamp**, and the only way
 * that surfaces is planting a failure and finding it does not fail.
 */
const JSX_COMMENT = /\{\s*\/\*(?:(?!\*\/)[\s\S])*\*\/\s*\}/g;

function visibleText(src: string): string[] {
  let code = src
    .replace(JSX_COMMENT, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/^\s*\/\/.*$/gm, ' ')
    .replace(/className=(?:"[^"]*"|\{`[^`]*`\}|\{[^{}]*\})/g, ' ');
  for (let prev = ''; prev !== code; ) {
    prev = code;
    code = code.replace(/\$\{[^{}]*\}/g, ' ');
  }

  /**
   * ❗**Anchored on the attributes, never scanned free-hand — and the negative control is what said
   * so.** The first version pulled every `'…'`, `"…"` and `` `…` `` out of the whole file. Two of the
   * three planted regressions walked straight past it, because an unpaired apostrophe anywhere
   * earlier lets the single-quote branch swallow arbitrary source, including the `title="…"` that was
   * being looked for. A scan that silently consumes what it is meant to inspect reports a clean pass
   * for text it never read, which is the same failure as `css.test.ts` matching a comment.
   */
  const attrs = [...code.matchAll(/\b(?:title|aria-label|label|hint|placeholder|alt)=/g)].flatMap(
    (m) => {
      const i = m.index + m[0].length;
      const q = code[i];
      if (q === '"' || q === "'") {
        const end = code.indexOf(q, i + 1);
        return end === -1 ? [] : [code.slice(i + 1, end)];
      }
      if (q !== '{') return [];
      // Balanced braces — a `title` may be a whole conditional. The holes are already collapsed, so
      // the only braces left are JSX's own.
      let depth = 0;
      let j = i;
      for (; j < code.length; j++) {
        if (code[j] === '{') depth++;
        else if (code[j] === '}' && --depth === 0) break;
      }
      // Literals *within this one expression*, which is short enough that pairing cannot run away.
      const expr = code.slice(i + 1, j);
      return [...expr.matchAll(/'([^']*)'|"([^"]*)"|`([^`]*)`/g)].map((s) => s[1] ?? s[2] ?? s[3] ?? '');
    },
  );

  /**
   * JSX text: a run of prose bounded by a tag or an expression on either side.
   *
   * ❗Both ends accept `{`/`}` as well as `<`/`>`, and that is not cosmetic — `<option>row —
   * {row.speed}×</option>` ends at a `{`, so a pattern demanding `<` matched nothing and the second
   * planted regression passed. Interpolated prose is the *normal* case here, not the exception.
   *
   * ❗`;`, `=` and `|` are excluded from the run because **`>` is also a comparison**:
   * `const timed = row.slow > 1 || row.shift !== 0;` otherwise opens a text run that continues to
   * the next `<` anywhere in the file. Prose does not contain those characters and expressions
   * reliably do, which is the whole of the distinction.
   *
   * ❗Brackets are excluded and the opening `>` may not be the head of an arrow, because both
   * otherwise read whole lines of code as prose: `() => onRow(row.id, {` and
   * `} \n export function noteRuns(row: Row): NoteRun[] {` were both reported as user-visible text
   * by the version that only excluded the four characters above. Prose here does sometimes carry a
   * parenthesis, so this under-reads those runs — deliberately, since the attribute path above is
   * what carries the tooltips and a dropped fragment is a miss rather than a false alarm.
   */
  const jsx = [...code.matchAll(/(?<![=\-<!])[>}]([^<>{}=;|()[\]]+)[<{]/g)].map((m) => m[1]!);

  return [...attrs, ...jsx];
}

/** `row`, `rows`, `row's` — never `roll`, `rowText`, `arrow`. */
const ROW = /\brows?(?:['’]s)?\b/i;

describe('the surface says track, the code says row', () => {
  const files = readdirSync(fileURLToPath(HERE)).filter((f) => f.endsWith('.tsx'));

  /**
   * 🛑 **Nothing here asserted what the scan looked at, and `test.each([])` registers no tests at
   * all.** An empty listing — a moved directory, a renamed extension — would leave this describe
   * holding one passing test about `model.ts` and no evidence about the surface, which reads
   * identically to a clean run. And `visibleText` is the gnarliest regex in this tree; the three
   * regressions its docblocks narrate are all *extraction* failures, none of which survives as a
   * test. So: the listing is asserted, and the extractor is made to prove it can still find text it
   * is looking at.
   */
  test('the scan read the markup it claims to', () => {
    expect(files.length, 'the .tsx listing came back empty').toBeGreaterThan(20);
    for (const anchor of ['Grid.tsx', 'menus.tsx', 'Editor.tsx']) {
      expect(files, `${anchor} is not in the listing`).toContain(anchor);
    }
    // The extractor, on both shapes it has historically lost: an attribute and a JSX text run.
    expect(visibleText('<button title="delete this row">x</button>')).toContain('delete this row');
    expect(visibleText('<p>every row of the grid</p>')).toContain('every row of the grid');
    // …and it is not simply returning its input, which would make every file above trivially clean.
    expect(visibleText('const rows = loop.rows;')).toEqual([]);
  });

  test.each(files)('%s has no user-visible "row"', (file) => {
    const src = readFileSync(fileURLToPath(new URL(file, HERE)), 'utf8');
    const found = visibleText(src)
      .filter((s) => ROW.test(s))
      // A bare identifier that happened to be quoted — `'row'` as a `Menu.kind`, `'row cells'` in a
      // selector. Prose has a space *and* a letter that is not part of a class or kind name.
      .filter((s) => /\s/.test(s.trim()) || !/^[\w-]+$/.test(s.trim()))
      .map((s) => s.trim().replace(/\s+/g, ' ').slice(0, 90));

    expect(
      found,
      `${file} shows the player the word "row" — the code's word for a track, not the surface's`,
    ).toEqual([]);
  });

  /**
   * The other half of the claim, and the one that stops this from being a find-and-replace that
   * quietly renamed the model too. `Row` is the type; if it ever becomes `Track`, `layer` and
   * `orbit` stop lining up with `Doc.layers` and P9's one-orbit-per-layer reads as a rule about
   * something else.
   */
  test('the model kept its own word', () => {
    // D21 moved the model into `packages/sequencer-model`; the surface it is read against did not
    // move, which is why this file did not.
    const model = readFileSync(
      fileURLToPath(new URL('../../../../packages/sequencer-model/src/model.ts', HERE)),
      'utf8',
    );
    expect(model, 'the IR word').toContain('export interface Row');
    expect(model, 'rows are what a Loop holds').toMatch(/rows:\s*Row\[\]/);
  });
});
