/**
 * **Which track a section-scoped read reaches for — a source scan, because the compiler cannot.**
 *
 * D31 put a second place for a mix value to live: `Track.gain` and `Section.mix[trackId].gain`.
 * `trackHere(track, section)` merges them, and `docs/MIX.md` §2's whole argument for the feature
 * being small is that there is exactly **one** merge, applied at every path that reads a track
 * *in a section*. The failure mode when one path is missed is not a crash — it is the screen showing
 * a value you cannot hear, or the section sounding right while the song does not.
 *
 * 🛑 **And the type system cannot see it.** `partChain(track, …)` and
 * `partChain(trackHere(track, s), …)` have the same type, so a fourth reading path added next year
 * compiles clean and disagrees with the other three. Which of the two anything reaches is a `grep`,
 * and `CLAUDE.md` says so in as many words: *"a guard belongs on the path traffic takes, and which
 * of two commands anything reaches is a grep, not a judgement."*
 *
 * ❗**The brief miscounted, and this found it before it had a caller.** `MIX.md` §4 said `songText`
 * needed nothing because "an override is a difference inside one entry, which `partChain` already
 * writes" — but `songText` does not go through `partChain`; it builds its own
 * `rowText(rowOf(…))`. The shown source would have been the song without any override in it, beside
 * music that had them.
 *
 * ❗**It asserts what it looked at, not only what it failed to find.** Six of this repo's guards
 * have passed while covering nothing, and in every case that assertion is what said so.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

const SONG = fileURLToPath(new URL('../../../../packages/sequencer-model/src/song.ts', import.meta.url));

const BACKSLASH = String.fromCharCode(92);
const NEWLINE = String.fromCharCode(10);

/**
 * Comments and string literals removed, so a call named inside a docblock is not a call.
 *
 * ❗**Length-preserving** — every removed character becomes a space rather than vanishing. The scan
 * reports line numbers, and a stripper that shortens the text reports them against a file nobody
 * can open. It is also what makes the backwards search for the enclosing `function` land where the
 * reader would.
 *
 * 🛑 **A template literal's interpolation is code, and blanking it hid a real call site.**
 * `songText` builds its line as a template whose hole contains `rowText(rowOf(t, part), …)` — so a
 * stripper that treats a backtick like a quote erased the one call site the brief had already got
 * wrong. The guard would have passed by not looking, which is this repo's most expensive failure
 * shape, and it is why the first test below asserts *which* functions were found rather than only
 * that nothing was reported.
 */
function stripped(src: string): string {
  const out = src.split('');
  const blank = (from: number, to: number): void => {
    for (let k = from; k < to && k < out.length; k++) if (out[k] !== NEWLINE) out[k] = ' ';
  };
  /** Blank a template's literal text from `from`, stopping at its end or at an interpolation. */
  const text = (from: number): { next: number; open: boolean } => {
    let k = from;
    while (k < src.length) {
      if (src[k] === BACKSLASH) {
        blank(k, k + 2);
        k += 2;
        continue;
      }
      if (src[k] === '`') return { next: k + 1, open: false };
      if (src[k] === '$' && src[k + 1] === '{') return { next: k + 2, open: true };
      blank(k, k + 1);
      k++;
    }
    return { next: k, open: false };
  };

  let i = 0;
  let depth = 0;
  /** The brace depth each open template literal resumes at. */
  const tmpl: number[] = [];
  while (i < src.length) {
    const two = src.slice(i, i + 2);
    if (two === '/*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end === -1 ? src.length : end + 2;
      blank(i, stop);
      i = stop;
      continue;
    }
    if (two === '//') {
      const end = src.indexOf(NEWLINE, i);
      const stop = end === -1 ? src.length : end;
      blank(i, stop);
      i = stop;
      continue;
    }
    const c = src[i]!;
    if (c === '`') {
      tmpl.push(depth);
      const step = text(i + 1);
      if (step.open) depth++;
      else tmpl.pop();
      i = step.next;
      continue;
    }
    if (c === '"' || c === "'") {
      let k = i + 1;
      while (k < src.length) {
        if (src[k] === BACKSLASH) {
          k += 2;
          continue;
        }
        if (src[k] === c) break;
        k++;
      }
      blank(i + 1, k);
      i = k + 1;
      continue;
    }
    if (c === '{') {
      depth++;
      i++;
      continue;
    }
    if (c === '}') {
      depth--;
      // The close of an interpolation: the rest of the template is literal text again.
      if (tmpl.length > 0 && depth === tmpl[tmpl.length - 1]) {
        const step = text(i + 1);
        if (step.open) depth++;
        else tmpl.pop();
        i = step.next;
        continue;
      }
      i++;
      continue;
    }
    i++;
  }
  return out.join('');
}

/** The balanced first argument of a call whose `(` is at `open`. */
function firstArg(src: string, open: number): string {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i]!;
    if (c === '(' || c === '[' || c === '{') depth++;
    else if (c === ')' || c === ']' || c === '}') {
      depth--;
      if (depth === 0) return src.slice(open + 1, i).trim();
    } else if (c === ',' && depth === 1) return src.slice(open + 1, i).trim();
  }
  return '';
}

interface Call {
  fn: 'rowOf' | 'partChain';
  /** The top-level function the call sits in. */
  inside: string;
  line: number;
  arg: string;
}

/**
 * Every call of the two merges, with the function it is written in.
 *
 * The enclosing function is found by searching backwards for the nearest `function <name>` at the
 * start of a line — which works because this file is flat top-level functions, and is checked by
 * `RAW_BY_DESIGN` and `MUST_MERGE` naming functions that have to exist.
 */
function calls(src: string): Call[] {
  const clean = stripped(src);
  const out: Call[] = [];
  for (const m of clean.matchAll(/\b(rowOf|partChain)\s*\(/g)) {
    const at = m.index;
    // The declarations themselves are not calls.
    if (/(?:export\s+)?function\s+$/.test(clean.slice(Math.max(0, at - 20), at))) continue;
    const before = clean.slice(0, at);
    const decl = [...before.matchAll(/^(?:export )?function (\w+)/gm)].pop();
    out.push({
      fn: m[1] as Call['fn'],
      inside: decl?.[1] ?? '<top level>',
      line: before.split(NEWLINE).length,
      arg: firstArg(clean, at + m[0].length - 1),
    });
  }
  return out;
}

/**
 * The calls that pass a **declared** track on purpose, and why each one must.
 *
 * ❗Every entry is a claim with a cost if it is wrong, so each is spelled out rather than listed.
 * A stale entry is caught below by the assertion that each of these really does contain a raw call.
 */
const RAW_BY_DESIGN: Record<string, string> = {
  // It *is* the merge. Whatever the caller passed is the track this compiles.
  partChain: 'the merge itself — the caller already chose which track this is',
  // Not section-scoped: it sweeps every part in the song to decide which samples to warm, and
  // `sound`/`variant` are outside `SECTION_MIX_FIELDS`, so there is no section to ask.
  songVoices: 'sweeps the whole song, and a voice is not overridable',
  // 🛑 The one where using `trackHere` would be a *bug*. `editPart` splits the edited row back onto
  // the track, so building it from the effective track would write this section's override onto the
  // track itself the first time anybody moved an unrelated slider.
  editPart: 'the write path — an override must never be split back onto the track',
};

/** The section-scoped readers, named, so this test says what it covered. */
const MUST_MERGE = ['resolve', 'sectionDoc', 'entryChain', 'clippedIn', 'songText'];

const violations = (src: string): string[] =>
  calls(src)
    .filter((c) => !Object.hasOwn(RAW_BY_DESIGN, c.inside))
    .filter((c) => !c.arg.startsWith('trackHere('))
    .map((c) => `${c.fn} at line ${c.line}, in ${c.inside}, takes ${JSON.stringify(c.arg)}`);

describe('a section-scoped read goes through trackHere', () => {
  const src = readFileSync(SONG, 'utf8');

  test('the scan found the calls it is written about', () => {
    const found = calls(src);
    // ❗What it looked at. A regex that quietly matches nothing reports a clean file.
    expect(found.length, 'no calls found — the scan is looking at the wrong file').toBeGreaterThan(8);
    expect(found.some((c) => c.fn === 'partChain')).toBe(true);
    expect(found.some((c) => c.fn === 'rowOf')).toBe(true);
    // Every reader this feature depends on is really in the file, under the name used above.
    for (const fn of MUST_MERGE) {
      expect(found.some((c) => c.inside === fn), `${fn} has no rowOf/partChain call`).toBe(true);
    }
  });

  test('every one of them merges the section', () => {
    expect(violations(src)).toEqual([]);
  });

  test('each of the deliberate exceptions is a call that is really there', () => {
    // A stale allow-list entry is a hole with a comment on it — the negative control for the
    // exceptions rather than for the rule.
    const raw = calls(src).filter((c) => !c.arg.startsWith('trackHere('));
    for (const fn of Object.keys(RAW_BY_DESIGN)) {
      expect(raw.some((c) => c.inside === fn), `${fn} is allow-listed and has no raw call`).toBe(true);
    }
  });

  test('the negative control: a fourth reader added later is reported', () => {
    // ❗The whole point. This is the change a future session makes without thinking about it, and
    // it compiles, and it is wrong.
    const sabotaged = [
      src,
      'export function fourthReader(song: Song, s: Section, t: Track): Chain {',
      '  return partChain(t, blankPart(t.id, song.base), song.base, song.key, null);',
      '}',
    ].join(NEWLINE);
    const found = violations(sabotaged);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('fourthReader');
  });

  test('the negative control, second half: the same call is accepted once it merges', () => {
    // Without this, a scan that reported *every* call would pass the test above and be useless.
    const fixed = [
      src,
      'export function fourthReader(song: Song, s: Section, t: Track): Chain {',
      '  return partChain(trackHere(t, s), blankPart(t.id, song.base), song.base, song.key, null);',
      '}',
    ].join(NEWLINE);
    expect(violations(fixed)).toEqual([]);
  });

  test('a call named only in a comment is not a call', () => {
    const commented = [src, '// partChain(t, p, 1, k, null) — prose, not code'].join(NEWLINE);
    expect(violations(commented)).toEqual([]);
  });

  test('a call inside a template hole IS a call — the stripper bug, pinned', () => {
    // The `songText` shape, reduced. Before the stripper understood interpolation this found
    // nothing at all there, and the scan reported the file clean.
    const inTemplate = [
      src,
      'export function fifthReader(song: Song, t: Track, p: Part): string {',
      '  return `${rowText(rowOf(t, p), song.base, song.key)}.ribbon(0, 1)`;',
      '}',
    ].join(NEWLINE);
    const found = violations(inTemplate);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('fifthReader');
  });
});
