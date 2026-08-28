/**
 * **Source with its comments and string literals blanked** — the one stripper every source scan in
 * this tree reads its input through.
 *
 * 🛑 **It is one function because three of them were three different answers to the same question,
 * and two were wrong.** A scan asks *does this file call `X`*, and a docblock naming `X` is not a
 * call; so every guard blanks comments and strings first, and every guard used to do it with its own
 * two or three regexes. Measured 2026-08-28: `commands.test.ts` blanked whole template literals —
 * `` `${paint(row, 3)} steps` `` became `` `` `` — which is the exact defect `docs/MIX.md` §4
 * records, where blanking a template hole hid the one call site the brief had already got wrong; and
 * `library.test.ts` stripped `//` unanchored, truncating four real lines whose *string content* was
 * `'// '`. Both failures are silent and both are flattering: the file reports clean because the scan
 * did not look at it.
 *
 * ❗**Length-preserving** — a removed character becomes a space rather than vanishing. Scans report
 * line numbers and search backwards for an enclosing `function`, and a stripper that shortens the
 * text reports positions against a file nobody can open.
 *
 * ❗**A template literal's interpolation is code and stays.** That is the whole reason this is a
 * character walk rather than a regex: `` `${rowText(rowOf(t, part))}` `` has a call in it, and a
 * backtick is not a quote.
 *
 * ❗**Test support that lives in `src/`**, like `@cimbaloop/sequencer-model`'s `store-contract`:
 * nothing in the product imports it, and a shared correctness claim belongs somewhere the guards
 * that depend on it can all reach. `mixhere.test.ts` holds its controls — including the pinned
 * template-hole regression, which is what proves this is still the corrected version.
 */
export const BACKSLASH = String.fromCharCode(92);
export const NEWLINE = String.fromCharCode(10);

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
export function stripped(src: string): string {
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
