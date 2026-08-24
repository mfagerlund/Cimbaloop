/**
 * What re-asks the server whether there is a song here.
 *
 * 🛑 **"There is no song here" outlived its reason.** Running `GATES.md` §1 — the R4 gate where one
 * person with two accounts checks that a private song is refused to a stranger and handed to its
 * editor — step 13 signs out and correctly gets the refusal, and step 14 signs back in. The song
 * opens for the credential that is now presented, and the page went on saying the song does not
 * exist until something else re-rendered the address. The owner reported it as *"the message is
 * still there until I refresh; maybe that's to be expected"*. It is not.
 *
 * The mechanism is a dependency array. The read that answers the question was keyed on the address
 * and the mounted document, and a credential is neither — so the one gesture whose entire purpose
 * is to change the answer could not cause the question to be asked again.
 *
 * The generalisation, which is why this is a file rather than a line in the diff: **a 404 from an
 * authorising server is a statement about a pair, this address and this credential, and it has to
 * be re-earned whenever either half moves.** The refusal is deliberately indistinguishable from a
 * deleted song — that is `access.ts`'s design, a 403 would confirm the song exists — so a stale one
 * cannot be recognised as stale by the person reading it. It is the "silent middle" `GATES.md`
 * names as the failure worth watching for most, arriving in the page that reports the middle.
 *
 * ❗**Why a scan.** The editor has never been rendered by vitest — mounting it needs Strudel and an
 * `AudioContext` — and `smoke.mjs` cannot reach this at all, because reaching it takes a real Google
 * sign-in. What is checkable without a DOM is that the effect naming `missing` watches identity.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';

/**
 * Comment-stripped, so no assertion here is satisfied by the paragraph arguing for it.
 *
 * ❗Block comments first, and no attempt at JSX comments. `title.test.ts` opened with an expression
 * that meant to lift a JSX comment out of the markup, anchored on a `{` that was 26 588 characters
 * from the comment it was closing, and deleted this very effect — see the note on `strip` in that file.
 */
const EDITOR = readFileSync(fileURLToPath(new URL('./Editor.tsx', import.meta.url)), 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

/**
 * The dependency array of the effect that decides a song is not here — found from `setMissing(want)`
 * rather than from a line number, and bounded by the `}, [ … ]);` that closes the `useEffect`.
 *
 * Returns `''` when either end is missing, so a failure to find the effect fails the test rather
 * than passing an empty search.
 */
function acquireDeps(src: string): string {
  const at = src.indexOf('setMissing(want)');
  if (at < 0) return '';
  const close = src.indexOf('}, [', at);
  const end = src.indexOf(']);', close);
  return close < 0 || end < 0 ? '' : src.slice(close + 3, end + 1);
}

describe('a refusal is re-earned when the credential changes', () => {
  test('the scan finds the effect it is about', () => {
    expect(acquireDeps(EDITOR), 'no effect in Editor.tsx sets `missing`').not.toBe('');
  });

  /**
   * The assertion. `account.actor` is this app's honest name for "who is being presented to the
   * server" — `useAccount` computes it from a generation counter that ticks exactly when the
   * credential does, which is why it is already the dependency of `useAccess`, `useInvites` and
   * `useChronicle`. This effect is the fourth reader of the same fact and was the only one not
   * watching it.
   */
  test('the read that answers “is there a song here” watches who is asking', () => {
    expect(
      acquireDeps(EDITOR),
      'the acquire effect does not re-run when the credential changes, so a 404 earned while signed out survives signing in',
    ).toMatch(/account\.actor/);
  });

  /**
   * ❗Still keyed on the address. Identity is an *additional* input, not a replacement: the route is
   * what makes this a read of one song rather than another, and dropping it would leave a
   * navigation unanswered — the defect the effect's own docblock says it was written to fix.
   */
  test('the address is still what opens a song', () => {
    expect(acquireDeps(EDITOR)).toMatch(/\broute\b/);
    expect(acquireDeps(EDITOR)).toMatch(/\bplaying\b/);
  });

  /**
   * The control. Every assertion above is satisfied by a one-line change, so what has to be shown is
   * that the array as it shipped fails — otherwise this file restates the diff.
   */
  test('the control: the dependencies as they shipped fail this', () => {
    const before = `
      void library.read(want).then((out) => {
        if (out.song === null) { setMissing(want); return; }
      });
      }, [route, playing]);
    `;
    expect(acquireDeps(before), 'the control cannot find its own effect').not.toBe('');
    expect(acquireDeps(before)).toMatch(/\broute\b/);
    expect(acquireDeps(before)).not.toMatch(/account\.actor/);
  });
});

/**
 * The claim itself, as opposed to the read behind it.
 *
 * 🛑 **It said the song did not exist while the song was open and editable.** The second half of the
 * same gate step: signing in fixed the read, the socket re-authenticated, the grid took edits again
 * — and the sentence stayed. `missing` is set by the acquire effect and cleared by it, and the
 * effect returns early, *before* the clear, whenever the routed song is already in hand. So the
 * claim could be earned and never un-earned. Reported as *"logging in doesn't help — message still
 * shows, though it becomes editable, so that part is working"*, which is the worst possible reading
 * position: two surfaces disagreeing with no way to tell which one to believe.
 *
 * ❗**And a second defect underneath it.** With a session up, the sentence was drawn as a `page` —
 * `Modal`'s "a place, not an interruption" mode, which deliberately has no click-away, no
 * `aria-modal`, and a scrim a rung *below* the chrome. The transport and the sections went on taking
 * clicks through a message saying the song they belong to does not exist, and the editor behind was
 * autosaving song A while the address named the missing song B. Reported in the same sitting: *"the
 * sections and the upper play button bar appear editable — they should be locked down too."*
 */
describe('the page does not say a song is missing while holding it', () => {
  /** The ternary's condition, from `const absent =` to the `;` that ends it. */
  function absent(src: string): string {
    const at = src.indexOf('const absent =');
    if (at < 0) return '';
    const end = src.indexOf(';', at);
    return end < 0 ? '' : src.slice(at, end);
  }

  test('the scan finds the condition it is about', () => {
    expect(absent(EDITOR), 'no `absent` in Editor.tsx').not.toBe('');
  });

  /**
   * ❗**Derived, not stored.** The alternative was a second `setMissing(null)` at each early return
   * of the acquire effect, which is a list of places to remember — the exact shape this repo has a
   * standing rule against. Reading `playing` here cannot fall out of step with `playing`.
   */
  test('holding the routed song contradicts the claim', () => {
    expect(
      absent(EDITOR),
      'the claim does not consult the document, so a successful read leaves the refusal on screen',
    ).toMatch(/playing\?\.projectId !== route\.projectId/);
    expect(absent(EDITOR)).toMatch(/missing === route\.projectId/);
  });

  /**
   * ❗A dialog over a session, a page over nothing. `page` is not styling: it turns off click-away
   * and `aria-modal` and drops the scrim below the chrome, all three of which are wrong while a live
   * editor is behind it.
   */
  test('it is an interruption when there is something to interrupt', () => {
    const at = EDITOR.indexOf('There is no song here');
    expect(at, 'the refusal’s title is not in Editor.tsx').toBeGreaterThan(-1);
    const modal = EDITOR.slice(EDITOR.lastIndexOf('<Modal', at), EDITOR.indexOf('>', at));
    expect(modal, 'the refusal is drawn as a page even with a session behind it').toMatch(
      /page=\{playing === null\}/,
    );
  });

  test('the control: the condition and the prop as they shipped fail these', () => {
    const before = `
      const notHere =
        route.kind === 'song' && missing === route.projectId ? (
          <Modal title={'There is no song here'} page onClose={go}>
    `;
    expect(absent(before), 'the control already has an `absent`').toBe('');
    expect(before).not.toMatch(/page=\{playing === null\}/);
    expect(before).toMatch(/\bpage\b/);
  });
});
