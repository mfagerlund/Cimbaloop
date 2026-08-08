# R4 — the relay: findings

What was built when R3's protocol was given a network and a disk, what it cost, where it left the
spec, and what it did not settle.

❗**Read `R3-FINDINGS.md` first.** Everything here sits on `decide`, `evolve`, `invert` and the
optimistic replica, and none of that changed. What changed is that a *second process* now runs
`decide`, and that a command can now arrive from somebody who is not the person holding the keyboard.

## 1. What was built

`apps/server/` is a new npm workspace: one process, one SQLite file, R3's `ProjectAuthority` per open
room, an HTTP library API and a Socket.IO relay. On the client, `transport.ts` and `session.ts` hold
everything with a rule in it, `useCollab.ts` and `useSong.ts` are the React seam, `Room.tsx` is the
readout, `config.ts` decides whether there is a server at all, and `httpStore.ts` is a fourth
`ProjectStore`.

**`useSong` is the seam, and it is one document rather than two.** Offline the document is
`useHistory`; online it is `replica.visible`. The tempting shape — keep `useHistory` always and push
the replica's song into it whenever a batch lands — is two things holding one fact, kept in step by a
list of places that has to stay complete, which is the failure this codebase has paid for four times
over the engine refs alone. It also has no right answer for undo: a remote edit pushed through `set`
becomes an entry ctrl+Z would take back **on somebody else's behalf**.

## 2. What was measured

### 2.1 ✅ Two browsers, one song, both directions

Verified 2026-08-07 in two real Chrome tabs against a local relay, not in a harness: the room chip
went to `2 here`; an edit in tab B appeared in tab A; an edit in tab A appeared in tab B; a project
the server had never seen was adopted and rejoined without the player doing anything; undo was
enabled in the tab that had edited and disabled in the one that had not, which is §9's per-actor undo
visible on screen.

### 2.2 ✅ The store contract now runs against four implementations

R1 built `ProjectStore` as an async interface with a map adapter and an IndexedDB one, on the stated
bet that a server would implement the same five methods. It does. `store-contract.ts` lifts the suite
out of `library.test.ts` and runs it over memory, IndexedDB, SQLite and HTTP.

❗**With exactly one named divergence.** A shared store stamps `updatedAt` with **its own clock**,
because that field orders everybody's shelf and a client's clock must not decide it. The choice was
between weakening the assertion to `>=` for all four adapters — which would stop catching a local
adapter that ignored `at` entirely — and naming the difference. It is `ContractOptions.clock`.

### 2.3 ✅ A restart continues the sequence, and a rejoin lands on the tail

Killing the process mid-session and starting it again continues at sequence 4 after 3, and a client
that reconnects is caught up from `project_event` rather than being handed the whole song. The tail
is bounded (`RETAIN = 512`, `TAIL_LIMIT = 200`); past it the server sends a snapshot instead, and
which of the two it sends is asserted both ways.

### 2.4 ✅ Six classes of malformed input are refused without taking the room down

`wire.ts` validates the envelope's shape; `decide` validates the *result*. Different questions, and
R3's review already established that checking a command's targets is not checking its result.

## 3. Where this left the spec

### 3.1 ❗§11's `connect()` shape was wrong, exactly as §11 predicted

The spec says outright that an interface written before its second implementation exists is a guess.
It guessed a `connect()` returning a joined session. The real shape is `onOpen` **plus** `join()`,
because **joining recurs**: every reconnection joins again, carrying the *current*
`confirmedSequence`, so recovery is the ordinary path with a larger gap rather than a separate
mechanism. A `connect()` that joins once has to grow a second, different code path for the case that
happens most.

### 3.2 §10's `ProjectSnapshot` table was not created

The head *is* the snapshot. `project_head` holds the materialised current document; the event tail
exists to catch a reconnecting client up, not to replay from origin. A table nobody reads is a schema
everybody has to migrate.

### 3.3 The ack says *received*, never *accepted*

Two different pieces of news travel two different ways: the socket ack confirms the server has the
command, and the `event` broadcast or the `rejected` message says what became of it. Collapsing them
would make "your edit is in" indistinguishable from "your edit arrived", which are the two states a
client most needs to tell apart.

## 4. What was tried and rejected

- **An authority-minted id returned in the acknowledgement**, instead of R3's seed carried in the
  command. Rejected on identity rather than tidiness: an authority-minted id changes what you just
  painted the moment the ack lands, taking any selection, open panel or undo entry pointing at it.
- **Queueing commands made while disconnected.** §7.3 says disabled rather than accumulated, and the
  reason survives contact: rebasing an hour of guesses onto other people's work is not something this
  can honestly do, and the alternative to admitting that is doing it badly and silently.
- **Async persistence.** `node:sqlite`'s `DatabaseSync` keeps `decide → persist → broadcast` one
  uninterruptible block, which is what preserves the serialisation R3 got free from being
  single-threaded. The price is a hard one-process bound, and `UNIQUE(project_id, sequence)` makes a
  second process a crash rather than silent divergence.
- **Clearing the error banner when `collab.error` goes null.** It is one banner shared with the
  library, the autosave, imports and the Strudel log, so a wholesale clear erases somebody else's
  message. The fix belonged at the push — see §5.

## 5. ❗The one defect the suite could not see

The first time the React layer ever ran, it came up with a red **no such project** over a completely
healthy first boot.

A browser holding a song the server has never seen joins, is told `missing`, writes the project and
rejoins — two round trips, no user involvement. `session.ts` says in as many words that `'missing'` is
*"a question with an obvious answer"*, and `App` implemented that answer. It **also** pushed
`collab.error` into the shared banner in a one-line effect, and `setError` only ever sets.

Every assertion anyone would write about that path passes: the recovery works, the document is right,
the socket is live, the chip reads `just you`. It took opening the page. Three things generalise:

- **A write-only reporter needs a condition, not a clear.** Anything pushing a transient upstream
  failure into a persistent surface must decide *at the push* whether the failure is terminal,
  because by the time it is not, the message is somebody else's to erase.
- **The chip and the banner disagreed and the banner was the liar** — two surfaces derived from the
  same state at different moments, which is the `tieCells` lesson one layer out.
- **A green suite and a browser are not interchangeable**, and the exchange rate on this run was one
  defect per first launch.

Guarded by a source scan on a comment-stripped copy, negative control run.

## 6. What R4 did not settle

*Written 2026-08-07. Four of the six closed over the following day and are annotated in place rather
than deleted — what a phase left open is part of its record, and so is how long each one lasted.*

1. **Accounts, owners and the permission matrix.** `ROADMAP.md` R4's first signoff box is untouched.
   The model today is a shared token at the perimeter plus a 64-bit project id behaving like an
   unlisted link. That is the right amount for a few people who already share a secret and is not an
   authorisation system.
   ▸ **Half closed 2026-08-08.** `access.ts` is the matrix, ownership is three new columns, and
   identity is derived rather than asserted. **Accounts are not**, and that is now the whole of what
   is missing: an actor is a tab-session, so an `owner_id` persists while the ability to *be* that
   owner does not.
2. **The restore drill.** The backup command is documented; running it, restoring into a spare
   directory and opening a song is not the same act and has not been done.
   ▸ ✅ **Closed 2026-08-08, and it earned its keep on the first run** — `GET /api/projects/:id`
   served a stale document on a cold server, because the head is a checkpoint and `store.read` read
   it raw. The documented command was *also* wrong: it called `sqlite3`, which is installed on
   neither development machine, so the written procedure could not be executed at all. Two defects,
   both found by doing the thing once. `restore.test.ts` now runs it on every `npm test`.
3. **`packages/sequencer-model`.** Still deferred, still with its enabler proved. `apps/server/src/core.ts`
   is the single file naming `../../prototype/`; the import direction is backwards and only that file
   changes when it is fixed.
   ▸ ✅ **Closed 2026-08-08 as D21, and the prediction held exactly** — only `core.ts` changed. The
   measured surprise was elsewhere: a workspace `package.json` is **not** a link boundary, since npm
   hoists and `@strudel/core` resolves from inside `packages/loopgraph`, which does not depend on it.
   The guarantee is the scan plus the plain-Node probe; what the move bought is that the scan now
   enumerates a directory instead of traversing from four roots.
4. **Offline as a real mode.** The local IndexedDB store is not a write-through cache — with a server
   configured, it is bypassed rather than kept in step. The user's own framing is the right one: local
   storage becomes interesting for a PWA and for taking load off the server, and neither is now.
   ▸ Still open, still deliberately.
5. **More than one process.** Accepted and documented rather than solved.
   ▸ ✅ **Closed 2026-08-08 — as an enforced bound, not as a capability.** `server_lock` makes "one
   process, one database" a rule rather than a docblock, because a bound that is only stated is not a
   bound: the failure it permitted was a `RoomFailed` per room reporting a duplicate sequence, which
   names the collision rather than the two servers. Sharing a database is still not possible and is
   R5's, and §4's note on why half a CAS is worse than none is the reasoning.
6. **What happens when two people edit the *same cell* within one round trip.** The protocol resolves
   it — last writer wins, and both clients converge — but nobody has watched a human react to their
   note moving under them. That is R3's countersign and it is now merely waiting for a session.
   ▸ Still open. It needs two people and twenty minutes, and no amount of code shortens it.
