# Backlog — small things found by using it

Not a plan and not a phase. `ROADMAP.md` carries the build order and `GATES.md` the human signoffs;
this is where a defect too small to be either goes when it is spotted mid-something-else, so that
noticing it does not mean either derailing the run or losing it.

**Two rules.** An entry says what was *observed*, in the words of whoever saw it — the symptom is the
part that cannot be rederived, exactly as in `docs/lessons/`. And an entry leaves when it is fixed or
when it is decided against, with the decision written down; a list nothing ever leaves is a list
nobody reads.

Anything with a mechanism worth remembering graduates to `docs/lessons/` instead. Anything that turns
out to need a human to judge it graduates to `GATES.md`.

---

## Open

*(It was empty on 2026-09-01, and the two below were filed the same day by an external review of the
relay's storage and perimeter. Both are real, both were verified against the code, and neither was
fixed in the round that found them — each needs a decision that is not a reviewer's to make. The
three fixes from that same round are in `Closed`.)*

### A whole-document `PUT` leaves a song any link-holder may delete

**Observed** — a project created or replaced through the library's `write` door keeps
`project_head.sequence` at `0` and has no event rows, so `access.ts`'s `edited` is false. Every
link-holder is then a `custodian`, and `may(…, 'delete', …)` allows it. `/api/shelf` lists the
project, so nothing has to be guessed. `httpStore.write` is a shipped client path, so the song can
hold real work.

`access.ts:370` already writes this down as a Known gap, and its stated mitigation does not hold:
it says a *replacement* is covered "which `store.put` now advances the head sequence for", but `put`
advances only as far as the last event **after** the existing head, so a project that has never had
an event stays at `0` however many times it is rewritten.

🛑 **Not fixed with the finding, because every available fix is a decision.** Overloading `sequence`
is actively unsafe — set a head to `1` with no event `1` and the next `Rooms.open` numbers its first
event `1`, which `materialise` (strictly *after* the head) then never replays, so the edit is
silently lost. A real fix is either a new `edited` marker column, which is an `ALTER` on a live table
and this repo's highest-hazard change, or a ruling that a whole-document write counts as an edit —
which narrows `7239d8e`'s "a song nobody could delete" a second time, and that trade was the owner's
to make the first time.

### The socket command path has no throughput bound

**Observed** — `maxHttpBufferSize` caps one message; nothing caps how many. Nothing limits commands
per second, outstanding commands, sockets per actor, or joins. Every command synchronously decides,
inserts two JSON blobs and broadcasts, on a relay that is single-threaded **by design** (D-level: the
synchronicity is what keeps `decide → persist → broadcast` uninterruptible), so a fast sender
monopolises every room on the box and grows the event table until the sweep.

🛑 **Not fixed with the finding, because the central question is one this repo has already paid
for.** What does the relay do when it refuses a command? `CLAUDE.md` records client wire validation
as attempted and **reverted** on 2026-08-31 — *a refused message is a hole, and a hole in a sequence
is a request loop*, measured at 67–71 joins/second at the relay, for ever. A drop-on-budget
reproduces exactly that shape from the other end. What already bounds the realistic case:
`CIMBALOOP_TOKEN` at the perimeter, `mint.ts`'s per-hour creation cap, `maxHttpBufferSize`, and D28 —
a classroom gets its own relay, so the population is a known class rather than the internet.

---

## Closed

An entry leaves `Open` when it is fixed or decided against, and the decision is written where the
thing lives rather than here — this section is only the pointer, so that "it is not in the list any
more" and "somebody dealt with it" are the same fact.

- **A shelf read loaded every song document in the database** — ✅ fixed 2026-09-01, `c1d2952`.
  `selectHeads` selected `document`, which `store.list` then discarded; `store.ts` had claimed the
  listing was "off the columns, not by parsing 60 documents", true of the mapping and false of the
  `SELECT`. `HeadSummary` and a summary query. See `db.ts`.
- **`KEEP_EVENTS` bounded a live room, not the log** — ✅ fixed 2026-09-01, `8c7a485`. Both trims
  need a room, so a process that stopped without reaching `Rooms.left` or `close` left a tail nothing
  would ever revisit. `Db.trimAllEvents`, called once at boot. See `db.ts` and `retention.test.ts`.
- **An expired session row was deleted only by the next sign-in** — ✅ fixed 2026-09-01, `c9cd49d`.
  Which S9 (`CIMBALOOP_ANONYMOUS_ONLY=1`) makes never. Added to the 60-second sweep beside the socket
  half of the same expiry. See `io.ts`.

- **`period.md` §5 demanded a completeness test that did not exist, and named a file that never
  did** — ✅ **judged and built 2026-09-01, and it found a defect on its first run.** The judgement
  the entry refused to guess at: **a "row" is an entry in the host's vocabulary** (D21/D34), so the
  test belongs beside `runtime.ts` and not in the package that cannot import it.
  `apps/prototype/src/vocabulary-period.test.ts` is the sweep, and `FULL_VOCABULARY_NAMES` — 
  `Object.keys` of the same object literal, derived rather than written beside it — is what made it
  possible at all; `vocabulary()` returns a closed-over `Map` on purpose, so nothing could enumerate
  the whitelist before.
  ❗**Two things were found by writing it, and neither was the missing test.** First,
  `setKnownControls` **had no caller anywhere**, so `isKnownControl` had answered `true` for every
  name for the life of the project — the lockstep the spec requires was declared and could not have
  been kept. Second, and the one that matters: 🛑 **`polymeter("bd sn", "<a b> hh hh")` reported a
  period of 2 where the identical `{bd sn, <a b> hh hh}` reports 3.** `tMini`'s `poly` arm does §5's
  per-branch scaling and the *call* spelling had no rule at all, so it fell through to the
  value-control default and scaled nothing. An **under**-estimate, which `period.md` §1 says makes
  the analysis worthless rather than coarse — the third time this package has failed that. The
  lesson is `loopgraph-equiv.md`'s last entry.
- **`transport.ts`'s `onUnreachable` docblock described an escape U4 removed** — ✅ **fixed
  2026-09-01.** Corrected at both sites, not one: `unreachable.test.ts`'s header carried the same
  sentence and its third test was *named* after the vanished button. The docblocks now say what
  `failed` actually buys — the honest sentence `no server` instead of a permanent `joining…` — and
  say that `download` in the bpm panel is what keeps a copy. ❗Both were written as corrections
  rather than edits, because the removed button was the whole argument for reaching that state.
- **Two console warnings that are not ours** — ✅ **closed as filed 2026-09-01, not fixed.** They
  were never defects and the entry said so on the day it was written; it was a note to stop the next
  reader chasing them, which is a job for the place they appear rather than for a list of things to
  do. The COOP one is Google's own `gsi/client` and would be silenced by a
  `Cross-Origin-Opener-Policy: same-origin-allow-popups` header in the site block — a deployment
  decision, so it is now written in **`DEPLOY.md` §4.2**, where somebody editing that config will
  meet it. ❗The entry said *"the production nginx config"* and the production front is **Caddy**,
  which is §4.2's whole subject; a pointer to the wrong server is how a note meant to stop a search
  starts one. The `Page entered Back-Forward Cache` one is Vite's HMR socket, development only.
- **Six bounds and races on the relay that an external review found** — ✅ **all fixed 2026-09-01.**
  Six entries, one round of review, and four of them were one mistake: *a limit on the request is not
  a limit on the table*. In order:
  - **The writer fence was process-local.** `fenced` was set only by `app.ts`'s once-a-second beat,
    while the lock goes stale after `LOCK_STALE_MS` — so a stalled process could wake and write
    before its own overdue beat noticed. `stillMine` reads `server_lock.holder` before every write
    and fences on discovery. The entry said this needed **measuring** rather than guessing, so it was:
    **4.95 µs** for the read against **45.44 µs** for the append it guards, which is what ruled out
    the suggested conditional *write* on `decide → persist → broadcast`. `LOAD.md` §7 has the method
    and the residue — the window closes to one statement pair, not to zero. `bench.mts` now takes the
    lock, so its numbers include the cost; it did not before.
  - **`project_event` grew for ever.** `KEEP_EVENTS = 2048`, dropped from `Rooms.left` and the sweep.
    Two floors, both in the statement: at or below the head's checkpoint, **and** outside the newest
    2 048 — four times the larger of `RELEARN` (512) and `MAX_HISTORY` (500), with a test that reads
    both constants. `LOAD.md` §6's entry is struck.
  - **A session that expired did not close its socket.** `dropLapsed` on the sweep. The stolen-device
    case had `dropActor`; the calendar had nothing. The bound it accepts is one sweep interval, which
    is the trade handshake-pinning exists for.
  - **No per-actor session ceiling.** Ten, enforced inside `openSession`'s transaction, evicting the
    oldest — so being wrong about the number costs somebody the tab they abandoned in March.
  - **Grants and invitations bounded per request.** 256 names per song, counted as the set a patch
    would *leave behind* so a revoke is never refused; 200 invitation rows, reclaiming the oldest
    **dead** ones rather than refusing the mint, because nothing anywhere clears spent invitations.
  - **A `PUT` could resurrect a song deleted while it was in flight.** The entry judged this not worth
    a schema column, and it was right about the column: `project_grave` is a **new table** created by
    `CREATE TABLE IF NOT EXISTS`, not an `ALTER` on a live one. A song id and a clock reading, written
    in the same transaction as the delete, read back as a *window* rather than a history — re-creating
    a long-dead id stays ordinary — and swept after an hour. ❗The privacy guard caught it: the page's
    sentence is *"that is the whole database"*, so `privacy.html` gained a row **before**
    `privacy.test.ts`'s allow-list did.

  The lessons are `server-collab.md`'s last four and `guards-and-tests.md`'s last one.
- **Creating a project and claiming it are two commits** — ✅ **fixed 2026-09-01.** The claim moved
  inside `store.ts`'s `put`, which was already running in `db.transact`, so the head write and
  `db.claim` commit together or neither does; `http.ts` hands the owner down as an argument instead
  of calling `db.claim` after the fact. It bought a second thing that was not the point: `existing
  === null`, read inside the transaction, is a stricter answer to *"did this call create the row"*
  than the handler's `db.access` from before the body was parsed. `store.test.ts` holds the pair —
  a claim made to throw leaves **no head row at all**, and the control that the ordinary path leaves
  the project created *and* owned.
- **A replayed duplicate command is broadcast with the new request's command attached** — ✅
  **fixed 2026-09-01.** The discriminator the entry called expensive was already next to the call
  site: `Room.sequence` reads the `persisted` integer, and a result at or below what the room had
  answered through is a replay. `io.ts` then omits `command` rather than pasting on an intent that
  was never applied — the field is optional on the wire and `describeCommand` renders an absent one
  as silence, which is what `session.ts` already does for a command it cannot word. Nothing on the
  hot path changed shape. `protocol.test.ts` sends one command id twice with *different* intents
  over a raw socket, which is a message the shipping client cannot produce.
- **A checkpoint failure reopens the whole-document `PUT` under connected clients** — ✅
  **fixed 2026-09-01.** `Rooms.occupied()` reads the `members` count that already existed and is
  **added to** the `peek` arm of `writeUnlessLive` rather than replacing it — the two guard
  opposite failures, and the idle-room half (everybody left, the authority is still cached, so an
  accepted write is discarded by the next join) is why the obvious swap would have been a trade
  rather than a fix. `discard` no longer clears `members`, because occupancy is a fact about sockets
  and a failed write disconnects nobody; `store.remove` calls the new `forget` instead, since a
  deleted id stops naming anything to be in. `checkpoint.test.ts` holds the pair — the refusal
  after an injected `putHead` failure, and the control that the same write is accepted once that
  member leaves. The lesson is `server-collab.md`'s last entry.
- **`board.html` and `soak.html` ship to production** — ✅ **fixed 2026-08-28.** Dropped from
  `rollupOptions.input`; the build now emits three html files. `DEPLOY.md` §9.2 carries what was
  done and why the dev server is deliberately unaffected, and `pages.test.ts` is the guard that a
  page cannot be silently unshipped from now on.
- **`google.accounts.id.initialize()` is called every time the panel opens** — ✅ **decided against
  2026-08-28.** The warning is accurate and harmless: `SignIn.tsx`'s effect is keyed on the
  popover's anchor because the node Google renders into is created and destroyed with the popover,
  and *"only the last initialized instance will be used"* names exactly the instance whose button is
  on screen. The remedy — initialise once, read the callback's `signIn`/`setBusy`/`setAt`/`setWhy`
  from a ref — trades a console line nobody outside this repo reads for a stale-closure hazard in
  the one flow whose failure mode is **"signed in, and the app does not know"**. Left alone
  deliberately; if the warning is met again, this is the answer rather than a fresh investigation.
- **An invitation cannot be made to last indefinitely** — ✅ **answered and built 2026-08-28: a
  year, and not *never*.** A class or a band gets one standing join link, and the property that
  makes a leaked code survivable — that it ends — is kept: the code travels in a URL, so it lives in
  whatever chat it was pasted into for as long as that chat does. ❗**Not the one-line change this
  entry predicted.** The relay's `MAX_TTL_MS` was 90 days and the panel stopped at a month, so the
  pair was *already* mismatched and nothing checked it — a picker offering a lifetime the server
  refuses is a control that looks like a choice and answers 400. `MAX_TTL_MS` is now 365 days,
  `LASTS` offers a year, and `access.test.ts` reads both files and asserts every option is one the
  relay accepts, with the control that a longer one is recognised as longer. The **default** is
  untouched at seven days: the ceiling moved, not what anybody gets by pressing mint.
- **The favicon is a logo on a black square** — ✅ **fixed 2026-08-28, candidate C.** Four candidates
  were rendered at real 16 and 32 px in a mock light tab strip and a dark one
  (`docs/artifacts/favicon-options.html`, made by `scripts/favicon-options.py`) and **C was chosen**:
  the square goes *and* the mark fills the frame. ❗**The render found a second question the entry
  had not asked** — a radial max-luminance profile puts the mark's outer edge at **r ≈ 0.79** of the
  half-width, so a fifth of a 16 px tab icon was empty black whatever colour it was. 🛑 **The
  asymmetry the entry warned about is written at both sites**: `apple-touch-icon.png` keeps its
  opaque ground **and its original framing** (iOS renders transparency as black *and* masks the tile
  to a squircle, which would clip a full-bleed mark), and the header gets candidate **B** —
  transparency, same framing — because it sits on `--ground` already, so nothing visible changes and
  C's crop would have made the header mark a fifth larger. ❗**The generator nearly ate its own
  source**: `--install` overwrites `cimbaloop-header-icon.png`, which was the script's input, so a
  second run would have cropped an already-cropped mark. The master now lives in `assets/` and the
  script asserts its corner is opaque before deriving anything.
