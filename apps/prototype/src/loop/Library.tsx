/**
 * The library — the list of songs this browser is holding.
 *
 * ❗**A modal, and the exception `Info.tsx` states is exactly this one.** `Popover.tsx` argues that a
 * panel dimming the grid claims the music has paused (P1), and that argument is about *controls*.
 * This edits nothing about the sound: it opens, names, copies and deletes whole documents, the loop
 * keeps playing behind it, and the one action that changes what you hear — opening another song —
 * replaces the document outright, which is a thing you should have to be looking at.
 *
 * ❗**Delete asks, and it is the only thing in this app that does.** Everything else is undoable, and
 * that is the standing reason there are no confirmations anywhere: a dialog for a reversible act is
 * an interruption pretending to be a safeguard. A delete here is *not* in the undo stack — the store
 * is not the document — so it is the one gesture with nothing behind it, and it gets the one
 * confirmation. It is inline (the row turns into "delete <name>? · yes · no") rather than a
 * `window.confirm`, because a native dialog blocks the main thread, and the thread it blocks is the
 * one the scheduler wakes on: confirming a delete would drop ticks and stop the music.
 */
import { type JSX, useState } from 'react';
import { Modal } from './Info.tsx';
import { type SongSummary } from './library.ts';
import { type ProjectId } from './song.ts';

export interface LibraryProps {
  rows: SongSummary[];
  ready: boolean;
  /** The project on screen. It is listed like the rest, and marked rather than hidden. */
  openId: ProjectId;
  /** True while the open song has unsaved changes — see `App`'s autosave. */
  saved: string;
  onOpen: (projectId: ProjectId) => void;
  onNew: () => void;
  onDuplicate: () => void;
  onRename: (projectId: ProjectId, name: string) => void;
  onRemove: (projectId: ProjectId) => void;
  onClose: () => void;
}

/** What one row is doing. Never two at once — a list with two open editors is a list you misread. */
type RowMode = { kind: 'delete' | 'rename'; projectId: ProjectId } | null;

export function Library({
  rows,
  ready,
  openId,
  saved,
  onOpen,
  onNew,
  onDuplicate,
  onRename,
  onRemove,
  onClose,
}: LibraryProps): JSX.Element {
  const [mode, setMode] = useState<RowMode>(null);
  const [draft, setDraft] = useState('');

  return (
    <Modal title="Your songs" onClose={onClose}>
      <div className="lib">
        <p className="lib__where">
          Saved in <strong>this browser</strong>, on this machine — not to an account, and not
          anywhere you could reach from another computer. Export a song to a file to move it or to
          keep a copy that outlives the browser’s storage.
        </p>

        <div className="lib__tools">
          <button type="button" className="add__b add__b--drum" onClick={onNew}>
            + new song
          </button>
          <button
            type="button"
            className="toggle"
            onClick={onDuplicate}
            title="Copy the song you have open, under a new name, and switch to the copy. The original is left exactly as it is — this is how you try an arrangement without risking the one that works."
          >
            duplicate this one
          </button>
          <span className="spacer" />
          <span className="lib__saved">{saved}</span>
        </div>

        {!ready && <p className="lib__empty">looking…</p>}
        {ready && rows.length === 0 && (
          <p className="lib__empty">Nothing saved yet. The song you are working on lands here a second after you touch it.</p>
        )}

        <ul className="lib__list">
          {rows.map((row) => {
            const here = row.projectId === openId;
            const busy = mode?.projectId === row.projectId ? mode.kind : null;
            const rename = () => {
              const name = draft.trim();
              setMode(null);
              if (name !== '' && name !== row.name) onRename(row.projectId, name);
            };
            return (
              <li key={row.projectId} className={`lib__row ${here ? 'lib__row--here' : ''}`}>
                {busy === 'delete' && (
                  <>
                    <span className="lib__name">Delete “{row.name}”? It is not undoable.</span>
                    <button
                      type="button"
                      className="lib__b lib__b--bad"
                      onClick={() => {
                        setMode(null);
                        onRemove(row.projectId);
                      }}
                    >
                      delete
                    </button>
                    <button type="button" className="lib__b" onClick={() => setMode(null)}>
                      keep
                    </button>
                  </>
                )}

                {busy === 'rename' && (
                  <>
                    {/* ❗Enter commits and Escape abandons, because this input is inside a modal that
                        swallows keys — a rename field with no keyboard route is one you can only
                        leave by mousing to a button, in the one place a keyboard is already in use. */}
                    <input
                      className="lib__input"
                      value={draft}
                      autoFocus
                      maxLength={60}
                      aria-label={`rename ${row.name}`}
                      onChange={(e) => setDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') rename();
                        if (e.key === 'Escape') setMode(null);
                      }}
                    />
                    <button type="button" className="lib__b" onClick={rename}>
                      rename
                    </button>
                    <button type="button" className="lib__b" onClick={() => setMode(null)}>
                      cancel
                    </button>
                  </>
                )}

                {busy === null && (
                  <>
                    {/* ❗The whole row opens it, not a button at the end. A list of songs is a list
                        of things to open — putting that behind one small target and leaving the rest
                        of the row dead is the affordance lesson from the 6px resize grip. */}
                    <button
                      type="button"
                      className="lib__open"
                      onClick={() => onOpen(row.projectId)}
                      disabled={here}
                      title={here ? 'this is the song you have open' : `open “${row.name}”`}
                    >
                      <span className="lib__name">{row.name}</span>
                      <span className="lib__when">{when(row.updatedAt)}</span>
                      <span className="lib__size">{size(row.bytes)}</span>
                    </button>
                    {here && <span className="lib__here">open</span>}
                    <button
                      type="button"
                      className="lib__b"
                      onClick={() => {
                        setDraft(row.name);
                        setMode({ kind: 'rename', projectId: row.projectId });
                      }}
                      aria-label={`rename ${row.name}`}
                      title="Rename this song."
                    >
                      ✎
                    </button>
                    <button
                      type="button"
                      className="lib__b"
                      onClick={() => setMode({ kind: 'delete', projectId: row.projectId })}
                      aria-label={`delete ${row.name}`}
                      title={
                        here
                          ? 'Delete this song. It is the one you have open — the editor keeps what is on screen, so it would come back the next time it autosaves.'
                          : 'Delete this song. Not undoable.'
                      }
                    >
                      ✕
                    </button>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Modal>
  );
}

/**
 * ❗**Relative, and it stops at "yesterday".** "3 days ago" reads as precision the library does not
 * have — the timestamp is when a save last landed, not when the work was done — and a date is what
 * you actually navigate by once a song is older than that.
 */
export function when(iso: string, nowMs = Date.now()): string {
  const then = Date.parse(iso);
  if (Number.isNaN(then)) return '—';
  const mins = Math.floor((nowMs - then) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  if (hours < 48) return 'yesterday';
  return iso.slice(0, 10);
}

/** kB, one decimal under 100. A song is a few kB and the number is only ever about the quota. */
export function size(bytes: number): string {
  const kb = bytes / 1024;
  if (kb < 100) return `${kb.toFixed(1)} kB`;
  return `${Math.round(kb)} kB`;
}
