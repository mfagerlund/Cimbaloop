/**
 * The log, read — `ROADMAP.md` R4.5 item 1.
 *
 * ❗**Reading only, and there is no button here that could ever apply one of these.** The stored
 * command has already passed `decide`; showing it is a rendering question, and a "revert this"
 * affordance would be a second door into the authority that skipped every check the first one makes.
 * That is D12 one layer out and the R3 lesson verbatim. Undo already exists and it is a *forward*
 * edit carrying an inverse (§9), which is a different mechanism answering a different question.
 *
 * ❗**Newest first, which is the opposite of what the API returns**, and the reversal is deliberate
 * rather than an accident of rendering. `GET /history` is oldest-first because a *log* reads
 * downwards and a sequence is an ascending number. This panel is opened to answer "what just
 * happened / who touched my track", and putting that answer at the bottom of a scroller costs a
 * gesture to reach the only line most openings are about.
 *
 * ❗**A modal, the same exception `Library.tsx` claims.** `Popover.tsx` argues that a panel dimming
 * the grid claims the music has paused (P1) — and that argument is about *controls*. Nothing here
 * edits anything; the loop plays behind it, which is the point.
 */
import { type CSSProperties, type JSX, useCallback, useEffect, useState } from 'react';
import { type HistoryEntry, type Names, type Told, describeCommand, logTime } from './chronicle.ts';
import { type HttpStoreOptions, serverHistory } from './httpStore.ts';
import { Modal } from './Info.tsx';
import { actorHue, assignedName } from './presence.ts';

/** How many entries to ask for. The server clamps at `MAX_HISTORY` (500) whatever this says. */
export const HISTORY_LIMIT = 200;

export interface Chronicle {
  entries: HistoryEntry[];
  ready: boolean;
  error: string | null;
  reload: () => void;
}

/**
 * Fetch the log, when there is a log to fetch.
 *
 * ❗**Only while the panel is open**, which is what `enabled` is for. A log that refreshed in the
 * background would be one more thing on the timer this app has spent four rounds keeping off the
 * scheduler's thread — and it would be polling a server for a panel nobody is looking at.
 *
 * ❗**Its failure stays in the panel**, never in the shared banner. `App`'s banner is one `useState`
 * shared by the library, the autosave, imports and the Strudel log, so nothing clears it on
 * recovery: a write-only reporter must not be handed a failure whose remedy is "press refresh".
 * That is the `collab.error` lesson, and this is the same shape one feature later.
 */
export function useChronicle(
  /**
   * ❗**Primitives, not an `HttpStoreOptions`.** They are effect dependencies, and an options object
   * built inline by the caller is a fresh identity every render — which here is not a wasted memo
   * but an unbounded fetch loop against the server. Two strings cannot do that.
   */
  url: string | null,
  token: string | undefined,
  /**
   * ❗**The credential, as a parameter.** This used to be `credential(url)` read inside the effect,
   * justified by the synchronous-read rule — correct until S3 made the credential something that
   * changes while the page is open. A value React cannot see move leaves this panel asking as
   * whoever the browser was when the effect last ran, which for a *private* project's owner is a
   * refusal of their own log. See `useAccount`.
   */
  actor: string | null,
  projectId: string | null,
  enabled: boolean,
): Chronicle {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled || url === null || projectId === null) return;
    // ❗Carries the actor, because the log is `read` — a private project's history is refused to
    // anybody who may not open the song, and an unidentified request is not its owner.
    const server: HttpStoreOptions = {
      url,
      ...(token === undefined ? {} : { token }),
      ...(actor === null ? {} : { actor }),
    };
    // ❗Guards the resumption, not the request: a panel closed or a song switched while the fetch was
    // in flight must not have the answer land in it. The `await` rule — anything read after one is
    // read from a live source, and here the live source is "is this effect still the current one".
    let live = true;
    setReady(false);
    void serverHistory(server, projectId, HISTORY_LIMIT).then((out) => {
      if (!live) return;
      setReady(true);
      if (out.ok) {
        setEntries(out.value);
        setError(null);
      } else {
        // Kept rather than cleared, because a failed refresh over a list that loaded is worth both
        // facts: the entries are stale, and here is why.
        setError(out.error);
      }
    });
    return () => {
      live = false;
    };
  }, [url, token, actor, projectId, enabled, nonce]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  return { entries, ready, error, reload };
}

export interface HistoryProps {
  entries: HistoryEntry[];
  /** False while the first read is outstanding. A separate fact from "there is nothing here". */
  ready: boolean;
  /** Why the read failed, or `null`. Shown in the panel rather than in the shared banner. */
  error: string | null;
  /** This session's own id, so its lines can read "you". `null` when there is no room. */
  actorId: string | null;
  /** Resolves the ids a command names against the document **as it is now** — see `chronicle.ts`. */
  names: Names;
  onRefresh: () => void;
  onClose: () => void;
}

export function History({ entries, ready, error, actorId, names, onRefresh, onClose }: HistoryProps): JSX.Element {
  // ❗Reversed here rather than by asking the server for a different order: the API's oldest-first is
  // the contract `history.test.ts` pins, and a display order is not a reason to move a contract.
  const rows = [...entries].reverse();
  return (
    <Modal title="What happened" onClose={onClose}>
      <div>
        <p className="lib__where">
          Every edit anyone has made to this song, as recorded by the server. It is a record, not a
          route back — undo is the way to take something out, and it is a new edit like any other.
        </p>
        {/* ❗Said before anyone reads a name off a line and concludes something about a person. The
            name is real in the sense that matters — the server derived it from a credential only its
            holder has, so nobody can write an edit under somebody else's — and how far it reaches
            depends on which credential that was. Both halves have to be said, because the first one
            on its own reads as "we know who did this".

            ❗**This paragraph used to open "Nobody is signed in yet", which was true when it was
            written and false the day S3 shipped** — the same defect as `config.ts`'s room-sharing
            claim and `Library.tsx`'s storage sentence, in the third surface to have it. It is now
            worded to be true under both tiers rather than to describe the one that existed. */}
        <p className="lib__where">
          A name is <em>assigned</em> from the id the server derived, never chosen. Signed in, that
          id is the same person on every machine and every visit; anonymous, it lasts as long as the
          tab — so a line then says which browser made an edit and not which person.
        </p>

        <div className="lib__tools">
          <button type="button" className="toggle" onClick={onRefresh} title="Ask the server for the log again.">
            refresh
          </button>
          <span className="spacer" />
          <span className="lib__saved">{ready ? `${entries.length} entries` : ''}</span>
        </div>

        {error !== null && <p className="hist__bad">{error}</p>}
        {!ready && error === null && <p className="lib__empty">looking…</p>}
        {ready && error === null && rows.length === 0 && (
          <p className="lib__empty">
            Nothing recorded yet. Edits land here as they reach the server — a song that has only ever
            been edited offline has no log.
          </p>
        )}

        <ol className="hist__list">
          {rows.map((entry) => (
            <li key={entry.sequence} className="hist__row">
              <span className="hist__when">{logTime(entry.committedAt)}</span>
              <span
                className={`hist__who ${entry.actorId === actorId ? 'hist__who--me' : ''}`}
                style={{ '--actor-hue': actorHue(entry.actorId) } as CSSProperties}
                title={
                  entry.actorId === actorId
                    ? `This browser, this session — ${assignedName(entry.actorId)}.`
                    : `${assignedName(entry.actorId)} — another session, and the same colour that flashes on the grid when they edit. Its id is ${entry.actorId}.`
                }
              >
                {/* ❗The name is *assigned*, not chosen, and is a pure function of the id
                    (`presence.ts`) — so it is the same words on everybody's screen with nothing
                    stored, nothing sent and nothing to moderate. */}
                {entry.actorId === actorId ? 'you' : assignedName(entry.actorId)}
              </span>
              <Line told={describeCommand(entry.command, names)} />
              <span className="hist__seq">#{entry.sequence}</span>
            </li>
          ))}
        </ol>
      </div>
    </Modal>
  );
}

/**
 * One line's words.
 *
 * ❗**Three arms, and the two quiet ones are the whole reason this is a component.** A row that
 * recorded no command and a row naming a command this build has never heard of are *absences*, and
 * describing them — "an edit", say — would read as information the log does not have. The first is
 * expected and permanent: every batch committed before `project_event.command` existed recorded only
 * what the document became, and nothing later recovers the intent.
 */
function Line({ told }: { told: Told }): JSX.Element {
  if (told.kind === 'said') return <span className="hist__what">{told.text}</span>;
  if (told.kind === 'unnamed') {
    return (
      <span className="hist__what hist__what--vague" title="This editor has no wording for that command — it is probably newer than this build.">
        an edit this version cannot name (<code>{told.verb}</code>)
      </span>
    );
  }
  return (
    <span className="hist__what hist__what--vague" title="This entry was written before the log recorded what was done. The change is in the song; the intent was never stored.">
      an edit, from before the log kept what they were
    </span>
  );
}
