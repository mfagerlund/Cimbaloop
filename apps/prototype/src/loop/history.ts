/**
 * Undo, as a bounded ring of previous documents.
 *
 * ❗**Snapshots, not per-command pre-images**, and `SONG-MODEL.md` §6 permits exactly this
 * alternative for a reason specific to this editor: several edits are **resolvers rather than stored
 * facts**, so "the parts this command touched" is not a sufficient pre-image. A `hold` is a *request*
 * that `slotsOf` truncates; `holdOverRow` deletes whatever it drags over; every cell edit silently
 * drops the row's euclid *spelling*. Undoing any of those has to restore state the command never
 * mentioned. Each command could declare its own pre-image — the other option §6 lists — but it is
 * one more thing per command to get right, and a `Song` is a few kilobytes of plain objects that
 * **share structure with their predecessor**: every unedited part is the same object in both
 * snapshots, so a deep stack holds one document plus the deltas.
 *
 * ## ❗Consecutive edits coalesce, or a drag costs sixteen presses of ctrl+Z
 *
 * Painting across a row is one gesture and ~16 commits. Pushing each is technically correct and
 * useless: undo has to move in units a person recognises, and a person recognises the *drag*. So a
 * commit within `COALESCE_MS` of the last one replaces the top of the stack instead of pushing — the
 * entry keeps its original "before", which is what makes a whole drag one step back.
 *
 * ## Pure, with a hook around it
 *
 * The state transitions are plain functions of `(state, value, now)` and the React part is six
 * lines. Same discipline as `tiles.ts` and `model.ts`: the thing with rules worth testing has no
 * framework in it, and `now` is a parameter rather than a call to the clock — coalescing is entirely
 * about time, so a test that could not control time would be testing nothing.
 */
import { useCallback, useMemo, useState } from 'react';

/** How long a run of edits stays one undo step. Long enough for a drag, short enough for a pause. */
export const COALESCE_MS = 500;

/**
 * How many steps back. Deep enough that undo is a tool rather than a last resort, bounded because
 * this is a browser tab and an unbounded stack is a leak that only shows up in a long session.
 */
export const MAX_HISTORY = 80;

export interface HistoryState<T> {
  value: T;
  past: readonly T[];
  future: readonly T[];
  /** When the top entry was last written, for coalescing. */
  at: number;
  /** The next commit starts a new entry whatever the clock says. */
  fresh: boolean;
}

export const initHistory = <T>(value: T): HistoryState<T> => ({
  value,
  past: [],
  future: [],
  at: 0,
  fresh: true,
});

/**
 * Commit a new value.
 *
 * ❗**Identity all the way down.** Every verb in `model.ts` and `song.ts` declines by returning its
 * input, so a gesture that does nothing must not consume an undo step — otherwise ctrl+Z starts
 * doing nothing too, which reads as undo being broken rather than as the edit having been a no-op.
 */
export function commit<T>(h: HistoryState<T>, value: T, now: number): HistoryState<T> {
  if (value === h.value) return h;
  const merge = !h.fresh && now - h.at < COALESCE_MS && h.past.length > 0;
  return {
    value,
    past: merge ? h.past : [...h.past.slice(-(MAX_HISTORY - 1)), h.value],
    future: [],
    at: now,
    fresh: false,
  };
}

export function undoStep<T>(h: HistoryState<T>): HistoryState<T> {
  const top = h.past[h.past.length - 1];
  if (top === undefined) return h;
  return {
    value: top,
    past: h.past.slice(0, -1),
    future: [...h.future, h.value],
    at: h.at,
    // ❗A fresh boundary after every undo. Without it, an edit made straight after ctrl+Z merges
    // into the entry the undo just left — so the next ctrl+Z jumps two steps and the stack reads as
    // skipping one.
    fresh: true,
  };
}

export function redoStep<T>(h: HistoryState<T>): HistoryState<T> {
  const top = h.future[h.future.length - 1];
  if (top === undefined) return h;
  return {
    value: top,
    past: [...h.past, h.value],
    future: h.future.slice(0, -1),
    at: h.at,
    fresh: true,
  };
}

export const markHistory = <T>(h: HistoryState<T>): HistoryState<T> =>
  h.fresh ? h : { ...h, fresh: true };

export interface History<T> {
  value: T;
  set: (next: T | ((prev: T) => T)) => void;
  undo: () => void;
  redo: () => void;
  canUndo: boolean;
  canRedo: boolean;
  /** Start a new undo entry on the next `set`, whatever the clock says. */
  mark: () => void;
  /** Replace the value **and** the whole history — loading a file, not editing one. */
  reset: (value: T) => void;
}

/** `useState` plus undo. All of the rules are in the functions above; this is the wiring. */
export function useHistory<T>(initial: T | (() => T)): History<T> {
  const [h, setH] = useState<HistoryState<T>>(() =>
    initHistory(typeof initial === 'function' ? (initial as () => T)() : initial),
  );

  const set = useCallback((next: T | ((prev: T) => T)) => {
    setH((prev) =>
      commit(prev, typeof next === 'function' ? (next as (p: T) => T)(prev.value) : next, Date.now()),
    );
  }, []);

  return useMemo(
    () => ({
      value: h.value,
      set,
      undo: () => setH(undoStep),
      redo: () => setH(redoStep),
      canUndo: h.past.length > 0,
      canRedo: h.future.length > 0,
      mark: () => setH(markHistory),
      reset: (value: T) => setH(initHistory(value)),
    }),
    [h, set],
  );
}
