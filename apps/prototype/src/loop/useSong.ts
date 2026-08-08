/**
 * The document, from wherever it is coming from — **one source, chosen once**.
 *
 * ❗**Not two.** The tempting shape is to keep `useHistory` as the document always and push the
 * replica's song into it whenever a batch lands, which reads as a small change and is the bug this
 * codebase has paid for repeatedly: two things holding the same fact, kept in step by a list of
 * places that has to stay complete. It also has no right answer for the undo stack — a remote edit
 * pushed through `set` becomes an entry that ctrl+Z would take back on somebody else's behalf, and
 * pushed through `reset` it clears yours.
 *
 * So: **offline, the document is `useHistory`; online, it is `replica.visible`.** Everything
 * downstream of this hook reads `song` and calls `command`, and does not know which.
 *
 * ## Undo is a different mechanism on each side, and that is `specs/collaboration-protocol.md` §9
 *
 * Offline it is a bounded ring of previous documents (`history.ts`), which §6 explicitly sanctions
 * and which is correct for one editor. Online it is a **forward edit carrying an inverse**, decided
 * against current state like anything else, with `expect` as its precondition — because a snapshot
 * undo in a shared room takes back every edit made since, including other people's.
 *
 * ❗**Redo is offline-only**, and that is a consequence rather than an omission: an undo that is
 * itself a forward edit has nothing to redo *to*. Redoing it means making the original edit again,
 * which is what making the edit again is for. The button is disabled rather than absent, because a
 * control that vanishes when somebody else joins is a worse surprise than one that greys out.
 *
 * ## The growth guard needs the result before it commits
 *
 * `songFits` builds the document and asks the real validator, so `App` has to *apply* a command to
 * ask whether it may. Offline that is free. Online the applied document must be the one that ships,
 * which is why `attempt` mints one seed and uses it for both — see `CollabSession.send`.
 */
import { useCallback, useMemo } from 'react';
import { type SongCommand, applyCommand } from '@cimbaloop/sequencer-model/commands';
import { useHistory } from './history.ts';
import { type Song, type Ids, newSeed, seededIds } from '@cimbaloop/sequencer-model/song';
import type { Collab } from './useCollab.ts';

export type Attempt =
  | { ok: true; song: Song }
  /** The model returned its input — the gesture was not reachable. */
  | { ok: false; why: 'declined' }
  /** `check` objected. Its complaint is the caller's to phrase. */
  | { ok: false; why: 'refused'; problem: string }
  /** The room is not accepting edits: reconnecting, or never connected. */
  | { ok: false; why: 'offline' };

export interface Editing {
  song: Song;
  /** Every gesture in the editor. Silently does nothing when the room is not accepting edits. */
  command: (c: SongCommand) => void;
  /**
   * Apply, inspect the result, and commit only if `check` returns `null`.
   *
   * ❗**Three ways to fail, and they are not interchangeable.** A `Song | null` return collapsed them
   * and immediately cost a message: adding a track when every orbit is taken is a *decline* — the
   * model returns its input, which is how every verb in this repo says no — and the caller has a
   * specific sentence for it ("no free orbit"). Merging that with "the song would be too big to
   * play" left the one gesture that has a real explanation silently doing nothing, which is the
   * failure this codebase has already shipped twice under `:disabled`.
   */
  attempt: (c: SongCommand, check: (next: Song) => string | null) => Attempt;
  /**
   * A **different piece of music**: an import, a preset, a song opened from the shelf.
   *
   * ❗Offline this is `reset`, never `set` — the rule import has always followed, because an undo
   * stack spanning two documents lands every redo in whichever one the pointer happened to be in.
   * Online it is not an edit at all: there is no command for "become this other song", and there
   * should not be, so the caller changes which room it is in. `switching` is that call.
   */
  replace: (song: Song) => void;
  undo: () => void;
  redo: () => void;
  mark: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** True when edits are being accepted. False while reconnecting, and always true offline. */
  canEdit: boolean;
  /** `null` when no server is configured. */
  collab: Collab | null;
}

export interface SongOptions {
  /** What the session started as — the mirror, or the starter beat. */
  initial: Song | (() => Song);
  collab: Collab;
  /**
   * Called when `replace` runs while online. `App` owns which project is open, so switching songs is
   * its decision to make and this hook's to report.
   */
  onSwitch: (song: Song) => void;
}

export function useSong({ initial, collab, onSwitch }: SongOptions): Editing {
  const history = useHistory<Song>(initial);
  const online = collab.enabled;
  // ❗While a join is in flight there is no remote document yet, and the local one is what the
  // session booted with — so the editor draws the right music from the first frame instead of a
  // spinner over a song it already has. `canEdit` is what stops anybody changing it in the meantime.
  const song = online ? collab.song ?? history.value : history.value;

  const command = useCallback(
    (c: SongCommand): void => {
      if (online) {
        collab.send(c);
        return;
      }
      // ❗**The seed is minted OUTSIDE the updater and the `Ids` INSIDE it**, and both halves matter.
      // A React state updater must be pure and may be invoked more than once; `newSeed()` inside it
      // would mint a different seed each time, so the ids in the document would not be the ids in
      // the command — precisely the divergence the seed exists to prevent, and silent, because only
      // a *creating* gesture would show it. And `seededIds` carries a counter, so the instance has
      // to be fresh per invocation or a replay continues counting from where the last one stopped.
      const seed = newSeed();
      history.set((s) => applyCommand(s, c, seededIds(seed)));
    },
    [online, collab, history],
  );

  const attempt = useCallback(
    (c: SongCommand, check: (next: Song) => string | null): Attempt => {
      // ❗One seed for the candidate **and** for the wire. The point of building the document first
      // is to ask a question about the one that will ship; minting a second seed for the send would
      // make the answer be about a document that differs in every id the command created.
      const seed = newSeed();
      const ids: Ids = seededIds(seed);
      const next = applyCommand(song, c, ids);
      if (next === song) return { ok: false, why: 'declined' };
      const problem = check(next);
      if (problem !== null) return { ok: false, why: 'refused', problem };
      if (online) {
        return collab.send(c, seed) ? { ok: true, song: next } : { ok: false, why: 'offline' };
      }
      history.set(next);
      return { ok: true, song: next };
    },
    [song, online, collab, history],
  );

  const replace = useCallback(
    (next: Song): void => {
      // ❗**The local document is reset in both cases, and online that is not redundant.** `song`
      // falls back to `history.value` while a join is in flight, so a switch that only changed rooms
      // would leave the *previous* song on screen for the length of a round trip — with the section
      // strip, the shelf's open marker and the title all already showing the new one.
      history.reset(next);
      if (online) onSwitch(next);
    },
    [online, onSwitch, history],
  );

  return useMemo(
    () => ({
      song,
      command,
      attempt,
      replace,
      undo: online ? () => void collab.undo() : history.undo,
      redo: online ? () => {} : history.redo,
      mark: online ? () => {} : history.mark,
      canUndo: online ? collab.canUndo : history.canUndo,
      canRedo: online ? false : history.canRedo,
      canEdit: online ? collab.canEdit : true,
      collab: collab.enabled ? collab : null,
    }),
    [song, command, attempt, replace, online, collab, history],
  );
}
