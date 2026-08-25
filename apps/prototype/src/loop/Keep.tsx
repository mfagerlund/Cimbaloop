/**
 * *Keep my work* — B3's surface, `docs/CLAIM.md`.
 *
 * ## What this control is for
 *
 * In classroom mode there is no sign-in (S9), so `identity.ts`'s secret is the whole identity and it
 * dies with the tab by design. A pupil at a different machine on Monday is a different person, owns
 * nothing, and finds Friday's song as one row in a list of the whole class's work.
 *
 * This is the gesture that fixes that: **the credential moves onto paper.** A code is minted here,
 * shown once to be written down, and typed back in on whatever machine the pupil sits at next.
 * `resume.ts` is the codec and the storage; `actor.ts` is the tier the relay derives from it.
 *
 * ## Three decisions in the copy, and all three are load-bearing
 *
 * 🛑 **It says that a song's owner is set when the song is made.** Ownership is claimed at creation
 * and never afterwards (`access.ts`, and `SONG-MANAGEMENT.md` §596 records the same sentence being
 * needed in the access panel) — so entering a code does *not* make the songs already on screen
 * yours. Leaving that unsaid would produce the worst outcome this feature can have: somebody types
 * their code in at the end of the lesson, believes their work is now safe, and it is not.
 *
 * 🛑 **Nothing mints a code by itself.** S0.5's live defect was ownership claimed by a credential
 * that vanished *without anybody doing anything*; what makes this tier different is that it exists
 * only because a person asked for it and wrote it down. An auto-minted code would rebuild that
 * defect with better ergonomics — see `actor.ts`.
 *
 * ❗**It never says "log in", and it asks for nothing about the person.** No name, no email, no
 * nickname. That is the whole reason a classroom deployment can hold nothing about a child (B6/S9),
 * and a field asking who you are is how that gets given away one screen at a time.
 *
 * ## Why the panel contents are their own export
 *
 * `KeepPanel` is the body; `Keep` is a button that opens a `Popover` around it. Signed out with
 * Google available, the body belongs *inside* the sign-in panel under a divider — one panel, two
 * ways to be somebody tomorrow. A nested popover would be a second layer over the first, which the
 * stacking-order entry in `docs/lessons/editor-ui.md` is about.
 */
import { useState } from 'react';
import { type Anchor, Popover } from './Popover.tsx';
import { toCode } from './resume.ts';
import type { Account } from './useAccount.ts';

/**
 * The body of the panel — usable on its own inside somebody else's popover.
 *
 * ❗**`onDone` rather than closing anything itself.** The body does not know whether it is in its own
 * popover or in the sign-in panel, and a component that closes a panel it did not open is how the
 * account panel ended up opening itself as the reward for signing in (`SignIn.tsx`).
 */
export function KeepPanel({
  account,
  onDone,
}: {
  account: Account;
  onDone?: () => void;
}): React.JSX.Element {
  const { resumeCode, startResume, useResume, stopResume } = account;
  const [typed, setTyped] = useState('');
  const [why, setWhy] = useState<string | null>(null);

  if (resumeCode !== null) {
    const shown = toCode(resumeCode);
    return (
      <div className="keep">
        {/* ❗**The code is the whole panel when there is one.** A person opening this while holding a
            code has exactly one question — *what was my code* — and it is on a slip they have lost or
            are about to write out again. */}
        <p className="keep__lede">This is your code. Write it down.</p>
        <p className="keep__code">{shown}</p>
        <p className="keep__note">
          Type it in on any machine to come back to your songs. Anyone who has it is you here, so it
          goes in a pocket rather than on the board.
        </p>
        <p className="keep__note">Songs you make from now on are yours.</p>
        <button
          type="button"
          className="keep__drop"
          onClick={() => {
            stopResume();
            setWhy(null);
            onDone?.();
          }}
        >
          forget it on this machine
        </button>
      </div>
    );
  }

  return (
    <div className="keep">
      <p className="keep__lede">
        This machine forgets who you are when the tab closes. A code is how you come back.
      </p>
      {/* 🛑 The sentence this panel exists to say honestly. See the docblock. */}
      <p className="keep__warn">
        A song belongs to whoever was here when it was made — so take a code <em>before</em> you
        start, not after.
      </p>
      <button
        type="button"
        className="keep__get"
        onClick={() => {
          setWhy(startResume() === null ? 'this browser cannot make a code' : null);
        }}
      >
        Give me a code
      </button>
      <p className="keep__or">Already have one?</p>
      <form
        className="keep__form"
        onSubmit={(e) => {
          e.preventDefault();
          if (useResume(typed)) {
            setTyped('');
            setWhy(null);
            onDone?.();
          } else {
            // ❗Names the shape, because the failure is nearly always a miscount rather than a wrong
            // code — `resume.ts` already forgives case, spacing, hyphens and the I/L/O confusions, so
            // what is left is genuinely the wrong number of characters.
            setWhy('that is not a code — it is sixteen letters and numbers');
          }
        }}
      >
        <input
          className="keep__in"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          placeholder="KMBP-8T4N-J0VB-3RCS"
          aria-label="Your code"
          autoComplete="off"
          spellCheck={false}
        />
        <button type="submit" className="keep__use">
          Use it
        </button>
      </form>
      {why !== null && <span className="keep__why">{why}</span>}
    </div>
  );
}

/**
 * The header control: a button, and the panel behind it.
 *
 * ❗**Anchored under the button rather than at the pointer**, which is the rule the whole editor had
 * to learn once: a click activated from the keyboard carries `clientX = clientY = 0`, so every panel
 * in this app opened in the corner of the window for anybody pressing Enter.
 */
export function Keep({ account }: { account: Account }): React.JSX.Element {
  const [at, setAt] = useState<Anchor | null>(null);
  const held = account.resumeCode !== null;
  return (
    <span className="keep__host">
      <button
        type="button"
        className={`keep__open ${held ? 'keep__open--held' : ''}`}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setAt({ x: r.right, y: r.bottom + 6 });
        }}
        title={
          held
            ? 'You are using a code. Open this to see it again, or to stop using it here.'
            : 'Take a code so you can come back to your songs on any machine.'
        }
      >
        {held ? 'your code' : 'keep my work'}
      </button>
      {at !== null && (
        <Popover anchor={at} title="Keep my work" onClose={() => setAt(null)}>
          <KeepPanel account={account} onDone={() => setAt(null)} />
        </Popover>
      )}
    </span>
  );
}
