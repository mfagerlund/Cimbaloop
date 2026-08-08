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
import { WhereWorkLives } from './About.tsx';
import { Modal } from './Info.tsx';
import { type SongSummary } from '@cimbaloop/sequencer-model/library';
import { type StorageState, storageLine } from './quota.ts';
import { type ProjectId } from '@cimbaloop/sequencer-model/song';

export interface LibraryProps {
  rows: SongSummary[];
  ready: boolean;
  /**
   * The server this shelf belongs to, or `null` for a browser-only session.
   *
   * ❗**Required, not optional with a local-looking default.** The one sentence this panel owes the
   * player is *where their work actually is*, and a default would let a caller that forgot to pass
   * it render the confident offline promise over a server-backed shelf — which is the exact defect
   * being fixed. Making it a required prop means the compiler asks the question.
   */
  server: string | null;
  /** The project on screen. It is listed like the rest, and marked rather than hidden. */
  openId: ProjectId;
  /** True while the open song has unsaved changes — see `App`'s autosave. */
  saved: string;
  onOpen: (projectId: ProjectId) => void;
  onNew: (name: string) => void;
  onDuplicate: (name: string) => void;
  onRename: (projectId: ProjectId, name: string) => void;
  onRemove: (projectId: ProjectId) => void;
  onClose: () => void;
  /** What the browser will keep, and how much room there is — `quota.ts`. */
  storage: StorageState;
  /** Ask it to keep this origin's data. Offered only when it has said it might not. */
  onPersist: () => void;
  /** Every song on the shelf, into one file the player keeps. */
  onExportAll: () => void;
  /** A file back onto the shelf — one song or a whole bundle; `readBundle` decides which. */
  onRestore: (file: File) => void;
  /**
   * What the last export or restore did, or `null`. A sentence, built by `App`.
   *
   * ❗**Shown here rather than in the shared error banner**, and the distinction is the one
   * `session.ts` had to learn: the banner is write-only and nothing clears it, so a *successful*
   * "restored 12 songs" would sit there for the rest of the session. This is the panel the action was
   * taken in, it closes, and the message goes with it.
   */
  transfer: string | null;
}

/** What one row is doing. Never two at once — a list with two open editors is a list you misread. */
type RowMode = { kind: 'delete' | 'rename'; projectId: ProjectId } | null;

/**
 * Naming a song that does not exist yet.
 *
 * ❗**A step inside this panel, not a modal on top of it** — and the reason is mechanical rather
 * than aesthetic. `Modal` listens for keys **capture-phase on `window`** and stops propagation, so
 * that Escape closes it without also closing the popover underneath and a digit typed while reading
 * cannot paint the grid. Two of those on the same node fire in *registration* order, and
 * `stopPropagation` does not stop a sibling listener on the same target — so Escape in a nested
 * naming modal would reach the library's handler first and dismiss **both**, losing the half-typed
 * name and the list behind it. Stacking modals would need `stopImmediatePropagation` plus a rule
 * about who owns the window, for a naming field.
 *
 * It is also the idiom this panel already uses: a delete turns its row into a question, a rename
 * turns it into a field. This is the same move, one level up.
 */
type Naming = { kind: 'new' | 'copy' } | null;

export function Library({
  rows,
  ready,
  server,
  openId,
  saved,
  onOpen,
  onNew,
  onDuplicate,
  onRename,
  onRemove,
  onClose,
  storage,
  onPersist,
  onExportAll,
  onRestore,
  transfer,
}: LibraryProps): JSX.Element {
  const [mode, setMode] = useState<RowMode>(null);
  const [draft, setDraft] = useState('');
  const [naming, setNaming] = useState<Naming>(null);
  const [fresh, setFresh] = useState('');
  /**
   * ❗**Taken/blank is computed, and the button is disabled from the same expression the commit
   * guards on** — the `stackCell` rule: a panel that re-derives its own enabling condition is a
   * panel whose button and behaviour can disagree. A duplicate name is refused rather than allowed
   * with a warning, because two rows reading "verse" in a list whose whole job is *which one is
   * which* is the state this modal exists to prevent.
   */
  const taken = new Set(rows.map((r) => r.name.trim().toLowerCase()));
  const wanted = fresh.trim();
  const clash = wanted !== '' && taken.has(wanted.toLowerCase());
  const canName = wanted !== '' && !clash;

  const begin = (kind: 'new' | 'copy'): void => {
    setMode(null);
    // ❗The copy arrives with a proposal, the new song with an empty field. A default like
    // "untitled" is a name people accept without reading, and a library of untitleds is the thing
    // that makes a list useless — but "<name> copy" is a real answer to a question with one.
    setFresh(kind === 'copy' ? nextFree(`${nameOf(rows, openId)} copy`, taken) : '');
    setNaming({ kind });
  };

  const commit = (): void => {
    if (!canName || naming === null) return;
    const name = wanted.slice(0, 60);
    const kind = naming.kind;
    setNaming(null);
    setFresh('');
    if (kind === 'new') onNew(name);
    else onDuplicate(name);
  };

  return (
    <Modal title="Your songs" onClose={onClose}>
      {/* Grouping only — every child sets its own spacing, so there is no `.lib` rule and therefore
          no `.lib` class. A name the stylesheet has never heard of reads as styled and is not. */}
      <div>
        {/* ❗**Not written here, and that is deliberate.** This sentence used to be a literal
            claiming the songs were in this browser alone — true when written, **false since R4**
            whenever a server is configured, in the panel where somebody is deciding whether it is
            safe to delete something. It is now `WhereWorkLives`, which the about page also renders,
            so the two surfaces cannot drift into two different promises. See `About.tsx`. */}
        <WhereWorkLives server={server} />

        {/* ❗**The rescue path, and it is a pair.** An export nobody can read back is a file rather
            than a safeguard, so the button that writes one sits next to the button that reads one —
            the same argument the restore drill makes about backups, at the size a person can see.
            The file it writes opens here, and one song out of it opens by itself. */}
        <div className="lib__tools">
          <button
            type="button"
            className="toggle"
            onClick={onExportAll}
            disabled={rows.length === 0}
            title={
              rows.length === 0
                ? 'There is nothing saved yet to write out.'
                : `Write all ${rows.length} songs into one file. Keep it somewhere the browser cannot clear — it is the only copy that survives a wiped profile, and it opens again with the button beside this one.`
            }
          >
            save all to a file
          </button>
          <label
            className="toggle"
            title="Read a file back onto this shelf. A file with one song in it opens that song; a file with several puts them all here as new entries, and leaves what you have open alone."
          >
            open a file…
            <input
              type="file"
              accept="application/json,.json"
              className="hidden__file"
              onChange={(e) => {
                const file = e.target.files?.[0];
                // ❗Cleared, so choosing the *same* file twice fires twice. A file input keeps its
                // value, and `change` does not fire when it does not change — so a failed restore
                // that the player fixes and retries would silently do nothing.
                e.target.value = '';
                if (file !== undefined) onRestore(file);
              }}
            />
          </label>
          <span className="spacer" />
        </div>
        {transfer !== null && <p className="lib__why">{transfer}</p>}

        {/* ❗**The one line that is allowed to change what the sentence above promises**, and the
            button beside it is the only permission this app ever asks for. See `quota.ts`: the grant
            is about *eviction*, not about size, nothing is gated on it, and it is asked here rather
            than at boot because Firefox prompts and a dialog on load is a No. `storage.persisted`
            is a tri-state — a browser that will not answer is not a browser that refused, and
            warning about eviction on the strength of a missing API is a false alarm. */}
        <p className="lib__where">
          {storageLine(storage)}
          {storage.persisted === false && (
            <button
              type="button"
              className="lib__b"
              onClick={onPersist}
              title="Mark this site's storage as persistent, so the browser keeps your songs instead of clearing them when disk runs short. It does not give the site more room, and refusing changes nothing about how the editor works."
            >
              ask it to keep them
            </button>
          )}
        </p>

        {naming === null ? (
          <div className="lib__tools">
            <button type="button" className="add__b add__b--drum" onClick={() => begin('new')}>
              + new song
            </button>
            <button
              type="button"
              className="toggle"
              onClick={() => begin('copy')}
              title="Copy the song you have open, under a name you choose, and switch to the copy. The original is left exactly as it is — this is how you try an arrangement without risking the one that works."
            >
              duplicate this one
            </button>
            <span className="spacer" />
            <span className="lib__saved">{saved}</span>
          </div>
        ) : (
          <div>
            <label className="lib__ask" htmlFor="lib-name">
              {naming.kind === 'new'
                ? 'What is this song called?'
                : `Call the copy of “${nameOf(rows, openId)}”:`}
            </label>
            <div className="lib__tools">
              <input
                id="lib-name"
                className="lib__input"
                value={fresh}
                autoFocus
                maxLength={60}
                placeholder={naming.kind === 'new' ? 'verse idea, take 2, saturday…' : ''}
                onChange={(e) => setFresh(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commit();
                  if (e.key === 'Escape') setNaming(null);
                }}
              />
              <button type="button" className="add__b add__b--drum" onClick={commit} disabled={!canName}>
                {naming.kind === 'new' ? 'create' : 'copy'}
              </button>
              <button type="button" className="lib__b" onClick={() => setNaming(null)}>
                cancel
              </button>
            </div>
            {/* ❗Says *why* it is refusing, next to the field, before the press. A disabled button
                with no reason beside it is the failure the `:disabled` guard exists for, one step
                further along: it is drawn as declining and still does not say what to change. */}
            <p className="lib__why">
              {clash
                ? `You already have a song called “${wanted}”. Two rows with one name is the thing this list cannot help you with.`
                : 'It needs a name — this is what you will look for in the list later. You can rename it any time.'}
            </p>
          </div>
        )}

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

/** The open song's name, from the list. `?` only before the first list resolves. */
export const nameOf = (rows: readonly SongSummary[], projectId: ProjectId): string =>
  rows.find((r) => r.projectId === projectId)?.name ?? 'this song';

/**
 * `verse copy`, `verse copy 2`, `verse copy 3` — the first one nobody has.
 *
 * ❗A *proposal*, not a repair: the field still has to be confirmed, and it is still refused if the
 * player edits it into a name that exists. Proposing something already taken would put the panel in
 * its own refusal state on arrival, which reads as broken rather than as careful.
 */
export function nextFree(wanted: string, taken: ReadonlySet<string>): string {
  if (!taken.has(wanted.toLowerCase())) return wanted;
  for (let n = 2; n < 1000; n++) {
    const tried = `${wanted} ${n}`;
    if (!taken.has(tried.toLowerCase())) return tried;
  }
  return wanted;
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
