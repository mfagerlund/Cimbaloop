/**
 * The two mailable links — `UI-PLAN.md` §7, U5.
 *
 * `/new` is *here, make a song*. `/s/:id/copy` is *here, have this song*. Both are addresses you put
 * in an email to somebody who has never used this app, so both have to work with **no login, no
 * setup and no explanation**, and both have to survive being pasted into a group chat and opened
 * thirty times.
 *
 * ❗**No new server endpoint, and that is a finding rather than a constraint.** `starterSong()` mints
 * the id client-side and `PUT /api/projects/:id` creates on first write for any actor past the
 * perimeter; `duplicateProject` already mints the copy. A `POST /api/projects` and a server-side copy
 * route would have been two new doors into the most carefully tested surface in the repo, to do what
 * the existing ones do.
 *
 * ## The two ways this shape goes wrong, and what stops each
 *
 * 🛑 **Minting twice.** An arrival that mints in an effect mints again on anything that re-runs it —
 * a re-render, a Fast Refresh, a `useEffect` fired twice — and the address is `/new` until the write
 * lands, so a reload inside that window is a second song too. `minted` is a ref checked *before* the
 * `await`, and the navigation is a **`replace`**: after it there is no `/new` in the back stack to
 * return to. A link mailed to a class of thirty must produce thirty songs, not ninety.
 *
 * 🛑 **Forking when you meant to join.** `/s/:id/copy` is `/s/:id` plus six characters and §4.5 says
 * plainly that people will send the wrong one. So the copy never happens on arrival: a card, the
 * song's name, one button, and a link to the original beside it. The cost of a wrong click is then a
 * click, rather than a duplicate somebody has to notice, identify and delete.
 */
import { type JSX, useEffect, useRef, useState } from 'react';
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import type { ProjectId } from '@cimbaloop/sequencer-model/song';
import { duplicateProject } from '@cimbaloop/sequencer-model/library';
import { Modal } from './Info.tsx';
import { Link } from './Link.tsx';
import { HOME } from './Chrome.tsx';
import { goTo } from './route.ts';
import type { Library as LibraryStore } from './useLibrary.ts';
import { freeName } from './Collection.tsx';

export interface ArriveProps {
  library: LibraryStore;
  /**
   * Writes the song and navigates to it — **the shell's**, so both links create a song exactly the
   * way `+ New song` does. A second write path here would be a second place for the
   * write-before-navigate ordering to be got wrong, and that ordering is what stops `/s/<new>` from
   * arriving at a page that reads the store, finds nothing, and reports the song as missing.
   *
   * 🛑 **Both callers pass `'replace'`, and it is the whole of the reload guard.** These two
   * addresses are *verbs*; left in the back stack, one press of Back re-enters them. For `/new` that
   * is a second song, handed to somebody who pressed the button that means "go back". Measured in a
   * browser: open `/new`, reload, press Back — two songs.
   */
  onStart: (song: Song, how?: 'push' | 'replace') => void;
}

/**
 * `/new`.
 *
 * ❗**It renders while it works, rather than after.** The write is a round trip and the person
 * arriving has just clicked a link in an email; a blank page for that second is indistinguishable
 * from a broken link, which is the one impression this whole feature cannot afford.
 */
export function NewSong({ library, onStart }: ArriveProps): JSX.Element {
  const minted = useRef(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    // 🛑 Checked and set **before** anything asynchronous, so a second run cannot get past it while
    // the first is in flight. See the file docblock.
    if (minted.current) return;
    minted.current = true;
    onStart({ ...starterSong(), name: freeName(library.rows) }, 'replace');
    // ❗`library.rows` is deliberately **not** a dependency. It changes when the listing lands, which
    // is exactly while this is minting, and re-running would be the second song. The name is a
    // courtesy — `new song 2` rather than a fortieth `first beat` — and a courtesy is not worth a
    // dependency that can fire again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * ❗**A failure here needs its own sentence, because there is no page underneath.** `onStart`
   * reports through the shell's banner, which sits above whatever is rendered — and what is rendered
   * here would go on saying "making you a song…" for ever. The card below is what a stranger sees
   * when the relay is down, and it offers the one thing that still works.
   */
  useEffect(() => {
    if (library.error !== null) setFailed(library.error);
  }, [library.error]);

  if (failed !== null) {
    return (
      <Modal title="Could not make you a song" page onClose={() => goTo(HOME, 'replace')}>
        <p>
          The server did not answer, so there is nothing to open yet. <code>{failed}</code>
        </p>
        <p>
          <Link to={HOME}>Go to your songs</Link> — or reload this page to try again.
        </p>
      </Modal>
    );
  }
  return (
    <section className="page">
      <p className="page__wait">Making you a song…</p>
    </section>
  );
}

export interface CopyProps extends ArriveProps {
  projectId: ProjectId;
  /**
   * Tell the shell this song is a copy, so the editor can offer the original for one visit.
   *
   * ❗**The one thing a copy needs to say and cannot say later.** Once you are in the new song there
   * is nothing on screen connecting it to where it came from — same grid, same name plus nothing —
   * and the mistake this flow makes is silent by construction.
   */
  onCopied: (from: ProjectId, name: string) => void;
}

/**
 * `/s/:id/copy` — the landing card.
 *
 * ❗**It reads the source to draw the card**, so the name on the button is the song's own. A card
 * saying "Put a copy in my songs" with no name is a card that could be about anything, and the
 * person pressing it has been sent a URL by somebody else.
 */
export function CopySong({ projectId, library, onStart, onCopied }: CopyProps): JSX.Element {
  const [source, setSource] = useState<Song | null>(null);
  const [state, setState] = useState<'reading' | 'ready' | 'missing' | 'copying'>('reading');
  const asked = useRef<string | null>(null);

  useEffect(() => {
    if (asked.current === projectId) return;
    asked.current = projectId;
    let live = true;
    void library.read(projectId).then((out) => {
      if (!live) return;
      // ❗A store that could not be read is already bannered by `useLibrary.report`; what this decides
      // is only whether there is a song to offer. Both failures land on the same card, because from
      // here they are the same fact: there is nothing to copy.
      if (!out.ok || out.song === null) {
        setState('missing');
        return;
      }
      setSource(out.song);
      setState('ready');
    });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId]);

  if (state === 'missing') {
    return (
      <Modal title="That song is not here" page onClose={() => goTo(HOME, 'replace')}>
        <p>
          There is no song at <code>/s/{projectId}</code> to copy. It may have been deleted, or the
          link may have come from a different server.
        </p>
        <p>
          <Link to={HOME}>Go to your songs</Link>
        </p>
      </Modal>
    );
  }

  if (state === 'reading' || source === null) {
    return (
      <section className="page">
        <p className="page__wait">Looking for that song…</p>
      </section>
    );
  }

  return (
    <section className="page arrive">
      <h2 className="page__title">
        Somebody sent you <strong>“{source.name}”</strong>
      </h2>
      <p className="arrive__body">
        Press the button and you get <strong>your own copy</strong> to change however you like. The
        original stays exactly as it is, and whoever sent it will not see what you do with yours.
      </p>
      <div className="arrive__acts">
        <button
          type="button"
          className="add__b add__b--drum"
          disabled={state === 'copying'}
          onClick={() => {
            setState('copying');
            const at = new Date().toISOString();
            // ❗`duplicateProject` is the same verb the collection's ⋯ uses. A second implementation
            // here would be a second set of rules about which ids are re-minted — `library.ts` states
            // that the ids *inside* the song are deliberately left alone and only the key changes.
            const copy = duplicateProject(source, at, `${source.name} (copy)`);
            onCopied(projectId, source.name);
            onStart(copy, 'replace');
          }}
        >
          {state === 'copying' ? 'making your copy…' : 'Put a copy in my songs'}
        </button>
        {/* ❗**The way to join instead, right beside it.** §4.5: the two links differ by six
            characters and nothing enforces which one you were sent. Somebody who wanted to work
            *with* the sender should not have to edit a URL to do it. */}
        <Link to={{ kind: 'song', projectId, panel: null }} className="arrive__instead">
          or open the original and work on it together
        </Link>
      </div>
      <p className="arrive__note">
        Anyone with a link to the original can change it. A copy is how you keep your own version.
      </p>
    </section>
  );
}
