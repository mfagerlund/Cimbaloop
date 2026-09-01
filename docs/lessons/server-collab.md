# The relay — collaboration, identity, persistence

Two people, one document, one process. `apps/server/`, `apps/prototype/src/loop/session.ts` and its neighbours.

Moved verbatim out of `CLAUDE.md` on 2026-08-08, where they were costing ~38k tokens a turn.
**Nothing here is a preference.** Every entry is a failure that was observed, and most of them
were silent — read the whole file before working in the area it covers.

- **🛑 TWO TABS IS NOT TWO BROWSERS — THEY SHARE `localStorage`, WHICH WAS THE THING UNDER TEST.**
  R4's relay was verified in "two browsers" that were two tabs of one Chrome profile: the peer count
  went to 2, an edit crossed each way, and it proved nothing. The room is the open song's
  `projectId`; a browser with no song of its own mints a starter beat with a fresh one; two tabs of
  one profile read the *same* mirror and therefore boot the *same* id. In two genuinely separate
  browsers each joined its own room, each correctly reported **just you**, and they showed different
  music — reported within minutes of the first real attempt, and the cheap test could not have failed.
  **When a test uses one instance to stand in for two, list what that instance is holding in common
  before believing the result** — here it was the entire input to the thing being tested.
  Two consequences worth keeping apart:
  - **The fix is that the address carries the song**, `?song=<projectId>`, kept current by
    `rememberSong` (`replaceState`, never `pushState` — switching songs is not navigation, and a back
    button that rejoined every room you had visited is a worse answer to "go back" than none). The
    shelf is the second route and already worked: with a server configured the library lists the
    *server's* songs, so opening one is joining its room.
  - ❗**`config.ts` had documented the false claim in prose** — *"open the same URL in Firefox and
    Chrome and they are in the same room"* — and `Room.tsx`'s tooltip told people to *"send them this
    page's address"*. Both were written before the feature existed and both read as descriptions of
    it. **A docblock is not evidence**, and a tooltip that promises a capability is a spec somebody
    will hold you to; the tooltip is now a `copy link` button, because an affordance is the only form
    of that promise that cannot be wrong.
  Guard: `config.test.ts`, which tests `requestedSong`/`rememberSong` and then scans `App.tsx` for the
  two lines that connect them — the room seeded from the address, and the refusal to adopt a room that
  is not this browser's own song (`save` writes under `mine.projectId`, so adopting into a room
  somebody sent you writes a *different* project and rejoins the same empty one: a retry loop that
  publishes your song as a side effect and never reports that the link points at nothing). Both
  negative controls run, and the first one's regex was tightened after its control showed it matching
  across lines.

- **🛑 A FAILURE THE APP ANSWERS BY ITSELF MUST NOT ALSO BE REPORTED, AND `setError` ONLY EVER SETS.**
  R4's first boot against a server: the browser holds a song the server has never seen, joins, is told
  `missing`, writes the project, rejoins, and is live — two round trips, no user involvement, and
  `session.ts` says so in as many words (*"`'missing'` is not an error to show; it is a question with
  an obvious answer"*). `App` implemented that answer *and* pushed `collab.error` into the shared
  banner in a one-line effect, so a completely healthy first boot came up with a red **no such
  project** over it. The banner is one `useState` shared by the library, autosave, imports and the
  Strudel log, so nothing clears it on recovery and nothing could: clearing it wholesale when
  `collab.error` goes null would wipe an unrelated message. The fix is at the source — do not report
  the one fault that has a recovery path, and keep reporting `unreadable`, which retrying cannot fix.
  Three things worth carrying:
  - **The suite could not see it.** The recovery works, the document is right, the socket is live, the
    chip reads `just you`. Every assertion anyone would write about this path passes. It took opening
    the page — the first time the React layer had ever run — and it was the *only* defect that first
    run found, which is roughly the exchange rate this codebase keeps getting between a green suite
    and a browser.
  - **A write-only reporter needs a condition, not a clear.** Anything that pushes a transient
    upstream failure into a persistent surface has to decide *at the push* whether the failure is
    terminal, because by the time it is not, the message is somebody else's to erase.
  - **The chip and the banner disagreed, and the banner was the liar.** Two surfaces derived from the
    same session state at different moments — the `tieCells` lesson again, one layer out: the chip
    reads the *current* status, the banner remembers a past one.
  Guard: `library.test.ts`, "a project that does not exist yet is not reported as an error", a source
  scan on a **comment-stripped** copy (the prose above the effect names every token it looks for), and
  its negative control was run.

- **🛑 A CROSS-ORIGIN FETCH CARRYING A CUSTOM HEADER IS REFUSED BEFORE IT IS SENT, AND NODE'S `fetch`
  CANNOT SEE IT.** Reported from a running browser as *"the server is not answering — this song is
  still saved in this browser (TypeError: NetworkError…)"*, against a relay answering every one of
  those requests with a 200. `httpStore` sends `x-cimbaloop-actor` on **every** request; a custom
  header makes the request **preflighted**, and `http.ts`'s allow list read `'authorization,
  content-type'` — correct when written, never updated when R4 added the header. So the browser
  refused each request *before sending it*, `fetch` rejected with a bare `TypeError`, and `httpStore`
  classified that as `OFFLINE`. Now built from `ACTOR_HEADER`, so the constant and the allowance
  cannot drift.
  ❗**The suite was structurally blind, and the reason is the transferable part: every server test
  drives the API with Node's `fetch`, which does not implement CORS at all.** It sends the header and
  gets a 200, so the allow list affects no existing assertion — the mechanism only exists in a
  browser. A same-origin deployment never preflights either, so the *only* configuration that
  exercises it is a page on one port talking to a relay on another, which is exactly the development
  setup and exactly what no automated test runs. Same family as `el.value = x` not driving a React
  input: **a client that is not the real client does not exercise the rules the real client obeys.**
  ❗**And it read as an environment problem because half the app stayed alive.** WebSockets are *not*
  subject to CORS, so the socket connected, the room chip was healthy and peers counted correctly
  while the shelf was dead — the chip-and-banner disagreement again, one layer down, with the
  transport and the API disagreeing about whether the server exists. Guard: `cors.test.ts` asks the
  preflight question the way a browser asks it, and its third test reads the header names out of
  `httpStore`'s own builder so the *next* header fails by name. Both negative controls run.
  ❗Unrelated but found in the same hour: **port 8787 is taken on `asus2024` by another project's
  service** (`morex.cli serve`, bound to `127.0.0.1`). A `0.0.0.0` bind loses to a specific
  `127.0.0.1` bind on Windows, so the relay started, logged its banner, and every request went to the
  other process, which closed the connection without speaking HTTP. Use `PORT=8788`.

- **🛑 CYCLE 0 IS THE MOMENT YOU PRESSED PLAY, so tempo is shared by construction and phase is shared
  by nothing.** `Cyclist.start()` zeroes `num_ticks_since_cps_change` and `num_cycles_at_cps_change`,
  and `stop()` zeroes `lastEnd`; `setPattern` touches none of them. `cps` is a field on the *song*, so
  two instances run at the same rate without anything being done about it — and four seconds apart
  for ever, with nothing in the system converging them. `songDoc`'s `origin` was already this fact
  seen from one machine. Three things fall out of it that are not obvious in advance:
  - **The correction is constant in time, which is why one measurement is enough and why it is a
    button.** `δ = localCycle − canonical` where both terms advance at `cps`, so their difference
    does not move; it moves only as the two *clocks* diverge, which is crystal drift. Continuous sync
    would mean trimming playback rate against a reference — a much larger machine, running for ever,
    on the thread the scheduler wakes on.
  - **A local correction must never enter a shared document.** The `late` lives in `engine.ts`, not
    in the `Doc`: written into the document it would send one person's clock error to everybody, and
    the source readout would describe that machine rather than the music.
  - **A tempo change invalidates a sync and nothing else does**, because the canonical position is
    server-seconds × `cps` over a number around 1.8 × 10¹². The readout is dropped rather than left
    standing, since a number that has quietly stopped being true is worse than no number.
  ❗**And a measurement needs its own deadline, which the browser found and the suite could not.**
  Pointed at a relay built before the `time` handler existed, the emit had nothing to answer it, so
  five rounds at the ten-second *command* timeout left the button reading `syncing…` for nearly a
  minute; every test had a server that answers. **A timeout that is right for a command is wrong for
  a measurement** — an edit that took eight seconds still wants to land, while a clock round trip
  slower than two seconds reports a ±1 000 ms tolerance, which is not a sync, so waiting for it is
  waiting for nothing. Second half of the fix: **two consecutive failures is not a lost packet, it is
  a server that is not answering**, so give up rather than wait out the arithmetic.

- **🛑 A RETENTION WINDOW'S UNIT MUST MATCH WHAT IT PROTECTS AGAINST, and two windows over the same
  set can honestly disagree about theirs.** `ProjectAuthority` retains an answer per command so a
  retry is replayed rather than re-decided (invariant 4), and a room held that set for its whole
  lifetime — ~36 000 batches an hour at the client's coalesced ceiling. Idle eviction bounds the rooms
  people *leave*; the room somebody keeps open all day had no bound at all. Two constants now cover
  the same set and are deliberately in different units: **`RELEARN` (512 rows)** is what a reopening
  room reads off the tail — it bounds a **read**, and a read is priced in rows — while
  **`REMEMBER_MS` (10 minutes)** is how long a live room keeps an answer, which bounds a **residency**
  against a client that has been away, and *that* is a duration. A count there would give ten minutes
  of cover to an idle project and **fifty seconds** to one somebody is dragging a filter through:
  least protection exactly when there is most traffic to be cut off by. Note this is a *different*
  argument from the checkpoint's time-vs-count below, which was about convergence — the shapes look
  identical and the reasons are not.
  Two things that fell out of building it. **`prune` takes a sequence, not a clock**: the authority
  stamps each answer with the sequence it stood at, and `Room.prune` keeps a ~11-entry ruler of
  `{at, sequence}` marks that turns "ten minutes ago" into a number — so the semantic core still reads
  no wall clock and `collab.test.ts` still runs §11 with no timers. **The marks live on the `Room`,
  not in a fourth map beside `live`**: state that dies with the room should be held by the room, and
  then there is no cleanup path to leave incomplete.
  ❗**And the hazard this was supposed to reintroduce is already closed, by a guard written for
  something else.** Spec §7.2 records that a replica recovering while still holding a command the
  snapshot has answered re-previews it with the *same* seeded ids — measured as two tracks sharing an
  orbit, O8 exactly. Trimming `applied` makes that reachable again. But `decide` now runs `checkSong`
  on its result (R3's adversarial-review fix), `checkSong` refuses a duplicate
  track/part/section/occurrence id, and the replica's own `project` decides through the same function
  — so the second application is `invalid_result` on both sides. What survives is only the commands
  that re-apply *cleanly* and mean something else the second time: `soloTrack` is `!t.soloed`, so a
  toggle flips back. Named in a test rather than left to be rediscovered. Generalisation: **before
  pricing a weakening, check whether the failure it exposes is still reachable** — the guard that
  closes it may have been added since the warning was written, and the warning does not update itself.
  ❗A related trap in its own tests: the server-side reopen case **could not discriminate** the choice
  it claimed to test, because a mark can never record a sequence below the one a room reopened at. Only
  the negative control said so. The assertion stayed, relabelled as what it does prove, and the real
  claim moved to the direct-call test where breaking it actually fails something.

- **A time bound converges and a count does not — which is why the head write is deferred by seconds,
  not by commands.** "Checkpoint every N commands" leaves a room that stops at N−1 stale for ever, and
  `heads()` is what the shelf lists, so its `name` and `updated_at` would be permanently wrong for
  every song anybody edited and walked away from. A room that is dirty at a tick is always written at
  that tick, and what the window buys is bounded by how many commands arrive inside it — which the
  client's drag coalescing already caps at ~10/s per editor, so the two multiply. Generalises past this
  case: **a threshold on an accumulating quantity needs a flush on the transitions**, or the last
  partial batch never lands. Note the *durability* question is separate and was never the constraint —
  the event tail is written per command, so the head being behind costs a replay and nothing else.

- **🛑 A NAME RESOLVED FROM THE PRESENT AND APPLIED TO THE PAST IS A LIE EXACTLY FOR THE COMMANDS THAT
  CHANGED THE NAME.** The history viewer turns an id into something readable by looking it up in the
  document on screen — a `Track` has no name, so `hh:1` is what it is *called today*. That is a
  defensible approximation for 34 of the 36 commands and self-refuting for the other two:
  `track.setVoice` renders as "set **sd:2** to sd", and `section.update`'s rename as "renamed
  **bridge** to bridge", because by the time anybody reads the line the lookup returns the value that
  very command wrote. Both arms take the value **off the command** instead, which is the one fact
  about the past they hold. Generalisation, and it is not about names: **anything that annotates a
  historical record with current state must exempt the entries that wrote the state it is reading**,
  or the record describes its own effect and reads as a bug. Adjacent and already recorded from the
  other direction — the chip and the banner disagreeing because they read the same session state at
  different moments; this is the same disagreement across *time* rather than across surfaces.
  ❗The lookup missing is fine and is the normal case: `track.remove`'s target is gone by definition,
  so it degrades to "a track". A miss is honest; a hit can be the lie.

- **A log's absences are plural, and collapsing them is how a reader learns to distrust it.** Three
  different things reach the viewer as "no description": a row committed before `project_event.command`
  existed (permanent — the intent was never written down and nothing recovers it), a row whose JSON
  will not parse, and a `kind` this build has no wording for (a newer peer, or a forged one). `Told`
  has three arms rather than a string plus a fallback sentence, because the tempting single answer —
  "an edit" — **reads as information** and the log does not have it. Same rule the `:disabled` work
  produced one layer along: a decline nobody drew is a bug report waiting, and an absence nobody named
  is a fact nobody can check. The unknown `kind` is additionally the one string on that surface an
  unknown peer chose, so it is filtered to `\w.-` and clamped to 32 characters before it is shown —
  React escapes it, which is not the same as it being a sensible thing to put in a log line.

- **🛑 A REDUNDANT GESTURE WAS AN ERROR ONLINE AND SILENT OFFLINE, and the surface it landed on
  cannot take a message back.** Reported from the running app as a red `no_effect: row.update changed
  nothing`. Grab any mixer slider, move it and come back inside one `DRAG_MS` window: supersession
  rewrites the *held* command to the value the room already holds, the authority applies it, nothing
  moves, and the rejection goes into the one shared banner — which nothing clears, because `setError`
  only ever sets (the same write-only-reporter shape as the `missing` join). Offline the identical
  wiggle is absorbed without a trace: every verb in `model.ts` declines by identity and a
  `history.set` whose updater returns its input is a no-op. **Two implementations of "did anything
  happen", agreeing only when something did** — and the local one was right.
  `CollabSession.transmit` now withdraws a command its own basis refuses as `no_effect`, so the
  round trip is not spent and the two sides agree about nothing.
  ❗**The basis is not `visible`, and that is the whole difficulty.** `visible` is the projection of
  the *entire* pending queue, so it already contains the command's own effect — asking whether the
  command changes it asks whether applying a value twice differs from applying it once, which for
  every scalar in the mixer is *no*. Judged that way every step of every drag looks pointless: the
  negative control fails **13 of 21** drag tests, i.e. the mixer stops reaching the room at all.
  `baseFor` is `confirmed` plus the commands queued **ahead** of it, which is what the authority will
  actually be holding, and it is also why a command queued *behind* an unacknowledged one is still
  correctly a change.
  ❗**This is not the local filtering `replica.ts` refuses to do**, and the distinction is worth
  keeping: that refusal is about *reachability* — a command dropped because a pending guess made it
  look impossible is one the authority never gets to accept — where this is about a request that
  resolves to nothing against the state the authority will decide it against. Nothing else is
  intercepted, and after it a `no_effect` that does arrive means what the spec says it means.
  Generalisation: **when one action has a local implementation and a remote one, check that they
  agree about the null case**, not only about success — and a transient failure pushed into a
  persistent surface has to be *worth* being permanent.

- **🛑 TWO CREDENTIAL FORMATS IN ONE SLOT MUST HAVE DISJOINT SHAPES, AND THE COLLISION IS NOT AN
  ERROR — IT IS BEING SOMEBODY ELSE.** S3's session secret travels where the anonymous secret already
  did: `x-cimbaloop-actor`, and the socket's `auth.actor`. Spelled the same way — 32 hex — a session
  secret is a perfectly valid input to `deriveActor`, which mints a perfectly good `a…` from it. So
  the holder would be **signed in and simultaneously anonymous**: owning nothing, looking at an empty
  shelf, with no failure anywhere to report. Hence the `cs1.` prefix, the version in it so a third
  format is a third disjoint shape rather than a migration, and a test on each side asserting the
  disjointness rather than reading it off the regexes — which are the thing that would be edited.
  The same shape one layer out is **where the credential is read**: four doors used to call
  `actorSecret(url)` directly, and leaving any one of them would have made that door a different,
  anonymous person — the socket owning songs while the shelf shows none. `credential()` is the single
  reading and `signin.test.ts` scans for the others on a comment-stripped copy, because the prose
  explaining the rule names the token the scan looks for. Generalisation: **when one slot carries two
  kinds of thing, "unrecognised" must be reachable** — if every input is valid to *some* reader, a
  mistake is a silent reassignment rather than a refusal.
  ❗And the credential became something that **changes while the page is open**, which retired the
  argument for reading it inside an effect. `useCollab` justified `actorSecret(url)` on that line by
  the synchronous-read rule; correct until signing in has to re-open the socket, at which point a
  value React cannot see change is the engine-in-a-ref bug with a credential in it. It is a prop now.
  ❗A third instance of the same family, found by the tests: the socket handshake read `Date.now()`
  while the API read an injected clock, so an expired session was refused by one door and admitted by
  the other. Harmless in production, where they are the same function — and exactly the "one fact
  derived twice" shape that has already put two surfaces in this repo into honest disagreement.

- **🛑 A CLIENT-ASSERTED IDENTITY IS A LOG OF SELF-REPORTED AUTHORSHIP, AND IT LOOKS EXACTLY LIKE A
  REAL ONE.** Until R4's identity half, `CollabSession` minted `newId('a')` per page load and the
  server wrote down whatever `actorId` arrived — so anybody past the shared token could sign an edit
  as anybody, and the history panel R4.5 shipped was evidence about nothing. The fix is that a browser
  holds a **128-bit secret** and never derives an id from it: the server derives `a` + 16 hex of
  `SHA-256("cimbaloop/actor/1:" + secret)` in the handshake, pins it to the connection, tells the
  client on the **join ack**, and refuses any envelope that disagrees. Four things worth carrying:
  - **Derivation beats registration, and the reasons are not aesthetic.** A `POST /api/identity` is a
    request that can fail with **no reconnect policy**, where the socket retries for ever — so a
    server briefly down at page load would leave a browser with no identity and no route to one but a
    reload. It is also a row per tab, which is a table of exactly what anonymous mode exists not to
    keep, and one more door that hands out a credential. Derivation is the same guarantee with no
    state: same secret, same actor, on any process, after any restart.
  - **Refused, never re-signed.** Stamping the pinned id over a mismatched claim is the forgiving
    option and breaks the sender silently: `session.ts` decides "was this batch mine" by comparing
    `batch.actorId` with its own, so an edit committed under a different actor drops out of its undo
    stack and flashes as somebody else's on its own screen. Also **the client no longer computes its
    own id at all** — the join ack is the single source, so what it signs with cannot disagree with
    what will be checked.
  - **Identity and authorisation are two middlewares.** The token answers *may you talk to this
    server*; the identity answers *who are you*, and it runs **whether or not a token is set** —
    otherwise development, the configuration everything is written and demonstrated in, keeps
    accepting whatever a client claims.
  - **An assigned name is the whole moderation surface, and it is a pure function of the id.** Two
    closed 64-word lists, so every peer computes the same words with nothing stored, nothing sent and
    no column to review or delete — which is what lets anonymous be the default in a school. Names
    collide (~0.4% for six people) and there is deliberately **no discriminator suffix**, because
    `zesty otter 2` reads as a bug; `actorHue` is seeded **separately** so a shared name is not also a
    shared colour. One hash sliced twice would have failed exactly when the tie-break is needed.
  ❗`sessionStorage`, not `localStorage`, and it makes the *test* honest as well as the privacy: two
  tabs of one browser share `localStorage`, so "two people are in the room" would have been provable
  with one person — the `config.ts` lesson, one layer down.

- **🛑 A PERMISSION MATRIX IS ONLY A MATRIX IF THE DEFAULT ROW IS ARGUED, AND THE DEFAULT IS THE ROW
  NOBODY DESIGNS.** R4's signoff asked for owner/editor/viewer/visitor/unauthenticated "tested as
  rules, not as hidden buttons" — the phrasing is a warning, since a UI that omits a delete button
  implements nothing and the route is still there. So `access.ts` is a literal table with no database,
  no request and no socket in it, both doors call it, and the test writes the table out **a second
  time by hand** (reading `MATRIX` would agree with any table at all). What the five named roles do
  not cover is every project that already exists, and getting that wrong is what breaks a running
  deployment:
  - **`custodian` — nobody owns it.** Every song written before ownership existed, and every song
    written by a caller presenting no identity, has `ownerId: null`. Filed under `visitor` they become
    permanently **undeletable**; fixed by giving `visitor` the delete instead, anybody you sent a link
    to can destroy a song you own. They are genuinely different cases. It withholds `grant` alone —
    which is *also* what prevents an unowned project going private, a one-way door with a song behind
    it since `roleOf` then returns `stranger` for everybody and there is no owner to undo it. The
    first draft had a second guard in the route for that; it was **unreachable**, and an unreachable
    guard makes a reader conclude the table does not cover the case. Deleted, and the reason moved
    into the matrix where it lives once.
  - **`stranger` is not a synonym for `unauthenticated`.** One presented no credential, the other
    presented a good one and has no business with this project — and they earn different answers.
    A stranger asking about a private project gets **`404` with the byte-identical body a missing
    project gets**, because a `403` is an existence oracle: ask about ids until one answers
    differently and the different ones are real. The test asserts the *bodies match*, not merely that
    both are 404 — a distinct message leaks exactly as well as a distinct status.
  - **A grant is read before visibility**, or every grant on a link project is a no-op that reads as
    if it worked. Configured, displayed and inert is the worst kind of permission bug.
  - **Ownership is claimed at creation and never afterwards**, or a later writer holding a link locks
    out everybody else holding the same link.
  - **Permissions are re-read per request, never pinned at join.** A permission that only applies to
    people who have not connected yet is not a permission, and a room somebody is sitting in is
    exactly where a revocation matters.
  ❗**`visitor.list = true`, and the elegant rule was rejected on measurement.** "An unlisted link is
  unlisted, so it should not appear on your shelf" is coherent and makes a song somebody sent you
  reachable only from the URL they sent — closing the tab loses it. Turning it off is one line and
  eight failing tests, which is the right amount of friction for a change that empties every shelf.

- **🛑 A CHECKPOINT READ RAW IS A STALE ANSWER, AND THE ONLY THING THAT HID IT WAS THE HAPPY PATH
  WRITING THE CHECKPOINT ON THE WAY OUT.** `project_head` is a materialised view about a second
  behind its tail, by design. `Rooms.open` replays the events after it; `store.read` — i.e.
  `GET /api/projects/:id`, i.e. the shelf — asked a live room when there was one and otherwise read
  the row **raw**. Ordinary running never showed it, because `left` checkpoints when the last person
  leaves and `close` checkpoints at shutdown, so a cold project's head is current. It is wrong
  exactly when the process stopped without reaching either: a crash, a `SIGKILL`, or a backup taken
  mid-session and restored later. Measured by the restore drill on its **first run** — ten painted
  steps, none of them in the restored copy's `GET`, while the same file opened as a *room* had all
  ten. Fixed by extracting `materialise` from `Rooms.open` so both callers share it: **deriving one
  fact twice is what lets two readers disagree**, and here the disagreement was between what the
  shelf shows and what the room plays, differing silently by whatever the last checkpoint missed.
  ❗**The drill is the lesson, not the bug.** `ROADMAP.md` had said out loud that "a backup exists"
  is not an acceptance test and that documenting the command is not the drill — and the documented
  command turned out to call `sqlite3`, which is **not installed on either development machine**, so
  the written procedure could not be executed at all. Two defects, both found by running the thing
  once. Now `restore.test.ts`, on every `npm test`, because an obligation discharged by remembering
  to is what a signoff box exists to prevent.
  Smaller, and it cost fifteen minutes: **a test whose failure prints two 2 000-character JSON
  strings tells you nothing** — vitest truncates the middle, which is where the difference was.
  Compare *values* with `toEqual`, not `JSON.stringify` with `toBe`.

- **🛑 CLEARING STATE THAT HAS A FALLBACK BEHIND IT SHOWS SOMETHING OLDER, SILENTLY.** S2.5's first
  draft handled `evicted` by setting `this.replica = null`. `useSong` resolves
  `collab.song ?? history.value`, so the editor fell through to the offline history — the **boot
  document** in a tab that never edited offline. Being removed from a song would have turned your
  music into the starter beat, unexplained and uncorrectable with the transport gone. The replica is
  left standing; only `status` moves. Control (re-add the `null`) fails by name. **`??` makes "no
  value" a route to another value** — move a status, don't empty a source. `'removed'` is its own
  status, not another `'failed'`: retrying is right for one and wrong for the other.

- **🛑 A BOUND THAT IS ONLY STATED IS NOT A BOUND, AND THE FAILURE IT PERMITS NAMES THE SYMPTOM
  RATHER THAN THE CAUSE.** "One process, one SQLite file" is what the whole durability argument rests
  on — `decide → persist → broadcast` is uninterruptible only because `node:sqlite` is synchronous
  and nothing else is deciding — and for months the only thing keeping it was a docblock saying so.
  A second server pointed at a live database is one deploy script or one mistyped `CIMBALOOP_DB`
  away, and what it produced was a `RoomFailed` per room reporting a **duplicate sequence**: loud,
  correct, and describing the collision rather than the two servers. `server_lock` now takes the
  bound at boot in a single `ON CONFLICT … WHERE` statement (one statement, for the same reason
  `claim` is one — a read-then-write has a window in which two booting processes both see it free,
  and a lock with a race in it is worse than none because it tells *both* they won).
  Three things worth keeping:
  - **Acquisition is the easy half.** A boot check stops the second server somebody *starts*; it does
    nothing about the process that stalls past the stale window — a suspending laptop, a snapshotting
    VM — loses the lock to a takeover and wakes up still holding in-memory rooms whose sequences the
    new writer is now also issuing. So the heartbeat's `false` is not a retryable failure: retrying
    would take the lock *back* and leave two writers. It fences, permanently, and the process exits.
    **A heartbeat whose answer is ignored is a timer.**
  - **The fence is one `run` wrapper, not a check per method**, because the methods are a list and a
    list is a thing you can leave one off. `lock.test.ts` enumerates the `Db` interface **at runtime**
    and requires each method to either throw or be *named a reader*, so one added later that reaches
    its statement directly fails by name — the `song.test.ts` "every field of the mix is accounted
    for" shape, one layer down. Negative control run: bypassing `run` in `setVisibility` fails with
    `['setVisibility']`.
  - ❗**A lock is a statement about a process, not about the data — so it must not travel in a
    backup.** `VACUUM INTO` copies every table and `server_lock` is a table, so a backup taken from a
    *running* server carried a warm lock held by a process still alive elsewhere. Restoring it was
    refused for fifteen seconds, naming a holder on another machine, at exactly the moment somebody
    is recovering from a disaster. Found while writing the lock, not after deploying it, and only
    because the control was run: the failure message showed the restored copy naming the still-live
    original. `backup.ts` clears it **on the copy**, which leaves the read-only-against-the-source
    guarantee intact, and a second test asserts the source keeps its own.

- **🛑 SOCKET.IO DOES NOT CATCH WHAT A LISTENER THROWS, SO AN UNGUARDED HANDLER IS THE PROCESS.** One
  `project_event` row that would not parse threw out of `join`: `uncaughtException`, relay gone, every
  *other* room on the box with it, and gone again on the next start — a permanent crash loop from one
  bad row. `materialise` had guarded its replay and said why; `toEnvelope` parses the rows *at or
  below* the checkpoint, which that guard never covers. The same class had already been met on the
  HTTP side, where `GET /api/projects/%` raised `URIError` into a `.then` with no rejection branch:
  the request hung *and* Node terminated. Both specific parses are fixed where they happen, and both
  doors now have a dispatch-level catch, because the next throw will be somewhere else.
- **🛑 A REQUEST THAT CAN STILL FAIL MUST NOT HAVE WRITTEN ANYTHING YET.** `PUT /access` wrote
  `visibility` the moment it parsed and validated `grants` afterwards, so
  `{"visibility":"private","grants":{"bad":"viewer"}}` returned 400 over an *already private* project
  — and because the failure returns early, `onAccessChanged` never ran and nobody was evicted. A
  policy in force that nothing enforced, reported to the caller as "nothing happened", whose only
  sensible response is to retry. All validation now precedes all writes, inside one `db.transact`.
- **`?? OPEN_ACCESS` collapsed two different facts.** `db.access` returns `null` both for "not created
  yet" — real, because `PUT` is how a project begins — and for "deleted". Reading the second as the
  first meant `DELETE` on an occupied song evicted nobody: every reader passed `may(read)` under the
  open default and stayed subscribed to a song that no longer existed.
- **A credential is not re-read after the handshake.** Identity is pinned to the connection for its
  whole life, so `endSessions` deleted rows and touched no socket: "sign out everywhere" — the
  stolen-device action — left the stolen tab editing as the named actor until the connection happened
  to drop. The fix has to *close the connection*, not mark it, because a socket that stays open never
  asks who it is again.

- **🛑 A WHOLE-DOCUMENT WRITE OVER A STALE CHECKPOINT IS UNDONE BY REPLAYING THE TAIL, AND NOTHING
  REPORTS A CONFLICT.** `putHead` without a `sequence` keeps the head's existing one — correct for a
  checkpoint, wrong for a replacement. The head is a checkpoint and `materialise` replays every event
  *after* it, so a whole-document `PUT` landed in front of an old tail: the write returned the new
  name and the next read returned the previous one. Measured: `current: "tail-name"`, `written:
  "whole-write-name"`, `reread: "tail-name"`. The state that produces it is the ordinary one after a
  crash — a head at 0 and an uncheckpointed event at 1 — not an exotic one. The head is now advanced
  to the tail it supersedes, inside `transact`, with the read of the tail inside the transaction too.
  Advanced rather than deleted: the events are the durable record, and "behind the checkpoint" is
  exactly what "already included" means.
- **Replay validated everything about a row except that it follows the one before it.** `materialise`
  checked the JSON, the evolved song and the final sequence's shape, and never the gap: a log with
  sequence 1 missing was promoted to a plausible authoritative state at 2, the missing edit silently
  gone, and the room carried on issuing 3, 4, 5. `appendEvent` accepts any sequence, so an older
  build, a partial restore or one `DELETE` is enough. Refusing as `unreadable` is a sentence somebody
  can act on; a document quietly missing an edit is not.
- **The writer lock fenced every statement except the ones that ran before it was taken.** `openDb`
  executed `PRAGMAS`, `SCHEMA`, `migrate` and the anonymous-owner repair on the way in, and
  `createCimbaloop` called `takeLock` *after* it returned — so a second process started against a
  database a running server owned would `ALTER TABLE` it and relink its projects, and only then be
  refused as `DatabaseBusy`. `SCHEMA` has to stay ahead of the lock (`takeLock` needs the
  `server_lock` table to be able to refuse anything) and everything that writes now runs behind it.
  ❗The interface's fence-coverage test is what forced the new `migrate()` method to declare itself:
  it runs `ALTER TABLE` through `db.exec`, which `run`'s fence cannot see, so the guard is by hand
  and the enumeration is what asked for it.
- **A failed `listen` left the lock warm.** The lock is taken before anything binds a port, and
  release lives only in `close` — so an `EADDRINUSE` (a supervisor restarting on top of itself)
  rejected out of `listen`, the entry point exited, and the row stayed. The next start, with a free
  port and the same file, was refused as `DatabaseBusy` until the staleness window expired: a delay
  whose cause is a port and whose message is about a database. The staleness window is the *crash*
  path; a failure this process watched happen is not a crash.
- **One secret, two doors, two comparisons.** `http.ts` compared the bearer token with a hand-rolled
  constant-time loop, written because "the token is the whole authorisation model"; `io.ts` compared
  the handshake token with `offered === token`. The socket is a full-privilege door — join a room,
  submit commands — so the side channel the project deliberately closes on one door stood open on the
  other, and the two lines were far enough apart that neither read as a decision. There is one
  `sameSecret` now, beside `sameActor`, called by both.
- **A cache miss whose trigger is attacker-chosen is not a cache miss, it is an amplifier.**
  `verifyGoogleToken` forced a JWKS refetch whenever a token's `kid` was not in the cached set, on the
  reasoning that this is the key-rotation case. It is also the made-up-`kid` case, and nothing can
  tell them apart before the signature is checked — which needs the key. So a three-segment token
  with `kid: whatever-N` was one outbound request to Google per inbound request, at whatever rate
  they arrive. The comment beside it named that exact hazard as the thing it must not do. Bounded by
  time rather than by count: one forced refetch a minute picks a real rotation up quickly and makes
  any volume of invented kids cost one fetch.
- **A frozen field has to be frozen in both places it is stored.** The head upsert deliberately omits
  `created_at` from its update list so a second write cannot move it — and stores
  `excluded.document` unchanged, which carries whatever `createdAt` the caller sent. The server then
  had two authoritative answers for when a project was made, chosen by which read path you used:
  `list()` off the column, `read()` out of the document.
- **A document must be the project it was asked for, and the third door is the one that forgets.**
  `materialise` compares `song.projectId` with the row key, `idb.ts` compares it with the store key,
  and `httpStore.read` did not — so a response carrying B under a request for A came back as a
  successful read of A, the route drew B at `/s/A`, and every autosave from then on filed B's
  document under A's id. A rule applied per site instead of per boundary is a rule with a hole in it.
- **A cache that falls back on "not found" resurrects deleted data, and nothing on screen can reveal
  it.** `cachedStore.read` must fall back to IndexedDB when the *server could not be asked* and never
  when the server *answered `null`* — the two are one `!out.ok` apart, and the wrong branch is the one
  that looks like helpfulness. A song deleted from another machine would go on opening here, joining
  its room and autosaving, with two browsers permanently disagreeing and no surface anywhere that
  compares them. The same shape governs the write door in the other direction: reads fall back and
  writes never do, because a queued write is an unreplicated draft in a store the same decision has
  just declared disposable. Both rules live in the decorator, where both stores are in scope; either
  one written into `httpStore` would be a second place for them to drift.
- **A per-credential cache needs the credential *in* it, not a clear on the way out.** The listing a
  server returns depends on who asked — a signed-in account sees its private songs — so an index kept
  across a sign-out paints the previous person's song names on a shared machine's first frame, and
  then replaces them silently when the real listing lands, so nobody is ever in a position to report
  it. Clearing on sign-out is an action somebody has to remember at each of the several places
  identity can change (sign in, sign out, a token change, a different build); the one that gets
  forgotten is the one that leaks. Store the owner and compare it on read.

- **A count taken from "the room" is only about the right song for as long as there is one room.**
  `AccessPanel` drew the app's one irreversible sentence — *"N people have this song open right now.
  Making it private removes everybody here…"* — from `collab.peers`, the size of **the room this
  browser had joined**. That was correct while the panel could only be opened for the song you were
  editing, and it became wrong the moment `UI-PLAN.md` §6.6 asked for share to be openable from a
  library row: the matrix would be B's, the title B's, and the number A's, under a button that cannot
  be unpressed. The fix is not a better prop — it is moving the question to the side that knows: `GET
  /api/projects/:id/access` answers `here`, about **the project the request names**, from
  `io.sockets.adapter.rooms`, the same source the `peers` event already uses. Generalisation: when a
  panel stops being about *where you are* and starts being about *what you named*, every field it
  derives from ambient session state is a defect waiting for the second caller — and the compiler
  cannot see any of them, because `peers: number` type-checks perfectly against the wrong song.
  The test with teeth is the **negative** one: two sockets in another project's room, and this
  project's answer must still be 1.
- **Not everything about a project is a permission.** `here` is deliberately ungated: it carries no
  names, anyone allowed to read the project can learn it by joining, and gating it on `can.grant` would
  have left a non-owner's panel drawing no warning where an owner's draws one — the wrong way round,
  since the person who needs the sentence is whoever is about to press the button, and `can.grant`
  already decides whether they can. A roster would be a different answer to a different question, and
  this system deliberately does not keep one: *"2 of them"* is knowable and *"which 2"* is not.

- **A capability that is re-presented on every request cannot be revoked for one person.** The first
  design anybody reaches for is "the link *is* the credential" — send the code with each call, check
  it, allow the request. It is smaller, it needs no grant write, and it is wrong in a way that only
  shows up socially: a code pasted into a class chat is a permanent editor seat for everybody who ever
  scrolls back, and *"disinvite one person"* has no implementation. Redeeming **once** into a
  per-actor grant is what makes an individual revocation a thing that exists. The cost is a second
  table and two lists in the UI instead of one, and that cost is also the feature: revoking the
  invitation and revoking the grant are two acts, and a panel that offers only the first produces
  *"I revoked the link and they are still editing"* — which is correct behaviour reported as a bug.
- **A digest protects a secret only if the secret cannot be enumerated, and that makes the entropy
  part of the security decision rather than a detail.** `project_invite.code` is a SHA-256, and it is
  worth exactly nothing if the code is six characters — a rainbow table covers it, and the hashing
  *reads* as protection to every later reader of the schema. So the width (128 bits, `randomBytes(16)`,
  the same as `identity.ts`) is written next to the hash with the argument attached. The generalisation:
  when you hash a value you control the generation of, the hash and the generator are one decision, and
  documenting only the hash is how the pair drifts.
- **Check-then-write is a `max_uses` that two redemptions both pass.** The natural spelling reads the
  invitation, decides it has a use left, writes the grant, increments. Two requests inside that window
  both read `uses = 0` and a single-use invitation admits two people. The fix is the same one `claim`
  and `takeLock` already use: put every condition in the `UPDATE ... WHERE` and read `changes` — there
  is then no window, because there is no read. It also means the *reason* a redemption failed is
  unavailable at that point, which turns out to be what the door wanted anyway: **one refusal for
  invalid, revoked, expired and exhausted**, since telling them apart tells a stranger which codes are
  real.
- **A rule that must be both atomic and drawable exists in two languages, and the fix is a
  differential test rather than a comment.** "Live" is an `UPDATE ... WHERE` in SQL because only the
  statement can be atomic, and a TypeScript function because only TypeScript can render a list. Two
  implementations of one semantics is the trap `rational.ts` records. They are compared directly over
  a fixture set that includes each condition alone and two combined — with a control asserting the
  fixtures land in more than two distinct states, or "they agree" would be a claim about a set that
  was all the same case.
- **🛑 A prepared statement is checked against the schema when it is prepared, so preparing before
  migrating cannot work — and this took production's API down.** `openDb` prepares ~40 statements on
  the way in, and `defer` (added so nothing writes before `takeLock`) had moved the `ALTER TABLE`s
  behind them. That was harmless for as long as no column was added. `account.picture` shipped
  2026-08-12; the relay hit `Error: no such column: picture` inside `openDb`, systemd restarted it
  five times in one second and gave up. Static pages kept serving, so the site looked up.
  **The part worth keeping is why 2 062 tests were blind to it: every test database is created from
  `SCHEMA`, and `SCHEMA` always already names the new column — that is what makes it the schema. So
  `prepare` succeeds, the migration finds nothing to add, and the migration path is never executed by
  anything.** A green suite was not weak evidence that migrations work; it was no evidence, because
  the code under test never ran. The only database that exercises a migration is one that predates
  it, which in this project means production and nothing else. `migrate.test.ts` now builds that
  database on purpose — take the current schema and **drop the migrated columns again** — and reads
  which columns to drop out of `db.ts`'s own `ALTER TABLE` statements, because a hand-written list
  would have said `owner_id, visibility, command` and gone green over the column that broke the relay.
  The ordering fix is a split: DDL before the prepares, and only the **row-mutating** repair stays
  behind the lock, which was always the half `defer` was really protecting.
- **A `finally` that cleans up can replace the failure it was supposed to reveal.** Running the above
  as a negative control, the test went red saying `EPERM ... cimbaloop-migrate-H7sGAf` — because
  `openDb` throws mid-construction and leaves its `DatabaseSync` handle open, so `rmSync` on Windows
  cannot delete the locked file, and *that* exception is the one the test reports. The real
  `no such column` never appeared. A red test whose message is about a temporary directory is a red
  test nobody can act on, so scratch removal swallows its own errors: a leaked temp file is not what
  any of these tests is about. Generalisation: cleanup in a `finally` must never be able to throw
  over the body's exception.
- **The wire carries the *events*, not the command — so a live reader can say that something changed
  and not what.** `EventEnvelope` is `{sequence, commandId, actorId, events}`: `decide` is
  apply-then-diff, so an event holds a whole entity and the intent behind it is structurally
  unrecoverable, which is precisely why `project_event` keeps a `command` column and why the history
  panel reads it back over HTTP. Building the room strip's ticker, I planned it as "the same sentence
  the log shows, from the batch already arriving" and **said so before checking the type** — the
  batch has no such field, and what a ticker could honestly have said from events alone is "somebody
  changed a track". The fix is one line in `io.ts`: broadcast `{...result, command}`. What makes it
  safe is that `describeCommand` was already written for untrusted input — every field read behind
  `Object.hasOwn` and a `typeof` — because the rows it was built for come off a disk this server
  wrote. The generalisation is the one this file keeps re-learning in new places: **a resolved fact
  and the request that produced it are two different pieces of information, and a surface that wants
  to explain *why* needs the second one put there deliberately.**
- **`count` is connections and a roster is people, and collapsing them would have made the
  irreversible sentence lie.** Adding the roster, the obvious tidy-up is to report `actors.length`
  everywhere and delete the count. But `here` is what the access panel prints under *"N people have
  this song open right now"* before you make a song private, and one person with two tabs is two
  connections holding two grants' worth of reach. So the server emits both, they are allowed to
  disagree, and `presence.test.ts` pins the disagreement with a same-secret two-socket case.
  Generalisation: when a new readout is *nearly* the same as an old one, find the sentence the old
  one is printed under before replacing it.
- **A supported mode and a broken configuration look identical, so the mode hides the breakage.**
  `CIMBALOOP_GOOGLE_CLIENT_ID` unset is S9's classroom switch — a *deliberate* configuration in which
  the relay boots cleanly, `/api/signin` answers `501`, and the app draws "no sign-in here". It is
  also what you get from `npm start` in a shell that happens not to have the variable, because
  `main.ts` reads `process.env` and there is no `.env` file. Restarting the relay during unrelated
  work therefore *silently* turned sign-in off on a developer machine where it had worked for days,
  and every layer downstream reported the situation correctly: the server said `sign-in off`, the
  client said "no sign-in here", every test stayed green. Hours went into looking for the bug —
  in Firefox, in CORS, and finally on the production box, which was never involved. Nothing was
  broken at any point. **Generalisation: when "off" is a legitimate mode, losing the configuration is
  indistinguishable from choosing it, and no amount of honesty further down the stack can recover the
  difference.** The fix is not a better message — every message was already true — it is to stop the
  configuration living somewhere a restart can drop it: `scripts/dev-relay.ps1` carries it, and
  `-NoSignIn` is how you ask for the mode on purpose. Same family as the `--watch` entry above: the
  state that decides how this server behaves is outside the repo, so nothing in the repo can tell you
  it changed.
- **Reporting a local symptom as if it were production is its own defect, and it is expensive.** Mid-
  investigation I quoted the local relay's `CIMBALOOP_GOOGLE_CLIENT_ID is unset` banner while
  discussing a deployed site, and separately read `401 this server needs a token` from an
  unauthenticated `curl` against production as evidence that production was broken — it is the
  correct answer to a request with no token, and `/api/health` said `protectedApi: true` right beside
  it. Both readings sent the owner looking for damage to a live system that had not been touched.
  **Generalisation: before reporting evidence, say which machine produced it — and a negative result
  from a probe you did not authenticate is a fact about the probe.**
- **🛑 A PUBLISHED PROMISE IS A SPECIFICATION, AND NOTHING WAS EXECUTING IT.** `privacy.html` shipped
  on 2026-08-12 saying that deleting your account removes your name, your address, the address of
  your picture and your identifier; that *"you will be asked what should happen to songs you own"*;
  and that somebody who *"cannot get to the control"* may ask by email. There was no control. There
  was no route — `/api/me` was the only account endpoint on the server — and no file under
  `apps/server/src/` contained a `DELETE FROM account`. The page is the one Google's consent screen
  links to, so the promise was made to exactly the people who had signed in, at the moment they were
  deciding whether to. 2 157 tests were green, `privacy.test.ts` was already checking a dozen of that
  page's sentences against the code, and none of them was this one — because every rule in that file
  was about something the code *does*, and this was about something a person is *owed*. **Generalisation:
  a claim with no mechanism reads exactly like a claim with one, and the reader relying on it is by
  construction the one person who cannot check. A published page needs the same guard shape as a
  duplicated fact — both directions, so the promise cannot outlive the mechanism and the mechanism
  cannot be removed while the promise stands.** Found by reading the page against `grep`, not by any
  test. Fixed as D24, and `privacy.test.ts` now fails in both directions with a negative control per
  matcher — the first spelling of one of them matched nothing at all, because the promise straddles
  a line break in hand-wrapped HTML, and a guard that can only fail is the mirror image of one that
  can only pass.
- **A deletion is two writes that cannot be one transaction, so the ORDER is the design.** Deleting
  an account deletes songs through `store.remove` — which discards a live room and broadcasts — and
  neither of those rolls back, so wrapping the account row and the songs in one `transact` is not
  available. Songs first and the account last is chosen for what a half-finished run leaves: an
  account whose songs are partly gone can be retried by the person who asked, and they can still see
  what is left. The other order leaves songs nobody can reach owned by nobody, and nobody to ask
  again. **Generalisation: when atomicity is unavailable, pick the order by what its failure state
  lets somebody do next — and say so where the loop is written, because the reason is invisible in
  the code.**

- **❗Losing the room is not the only thing an access change does to somebody, and it was the only
  one anybody was told about.** `reappraise` walks a project's room whenever access is written and
  emits `evicted` to everyone who has just lost `read` — the loud case, and it was built because
  without it "make this private" was a label. The quiet case is a **demotion that keeps the room**:
  an `editor` made a `viewer`, or an `editor` revoked on a *link* project (who becomes a `visitor`
  and may still edit). Nothing stops, no event fires, and the person finds out one refused command at
  a time, or not at all. That is the same silent middle `SONG-MANAGEMENT.md` §10.1 refuses, one notch
  further in — and the test suite already had a case pinning that this exact transition *does not
  evict*, which is correct and was the whole of what was checked. The generalisation: **when a
  privilege can move in more than one direction, the loud direction is the one that gets an event,
  and the quiet one is the bug.** Now `reappraise` also pushes `role` to everyone still in the room,
  unconditionally — the previous role is recorded nowhere, and keeping it per socket to send only on
  a change would be a cache of the matrix living beside the matrix.

- **❗A fact shown permanently needs a channel that is already live, and the obvious hook was
  deliberately not one.** Asked for the caller's role in the room strip; the value already exists in
  `useAccess`. But that hook is `enabled` only while the share panel is open, on purpose — *"a
  permission refreshed in the background is a poll against the server for a panel nobody is looking
  at"* — and it **clears its state on a failed read**, because a stale permission is worse than none
  when every control is drawn from it. So the cheap version of "put it in the header" is a value that
  is either a fetch per song open or quietly out of date, in the one place being out of date is the
  failure. The right channel was the socket: the join ack carries the role now, and since joining
  recurs on every reconnection it revalidates for free — which also repairs the one case a push
  cannot reach, a grant taken back while the browser was offline. The generalisation: **before
  reusing a value, read what its fetch is scoped to.** A hook scoped to a panel is not a source of
  truth for a surface that is always on screen, and the scope is usually load-bearing rather than
  incidental. ❗The client keeps `null` for *unknown* and never substitutes a role: a relay too old to
  say, or a push that will not parse, draws nothing — because `visitor` and `stranger` are both
  answers, and only the matrix may give one.

- **🛑 A CONFIGURATION THAT NOBODY CHOSE WAS THE ONE THAT READ AS DELIBERATE.** With
  `CIMBALOOP_GOOGLE_CLIENT_ID` unset the relay switched sign-in off, and every layer said so
  correctly: `/api/signin` answered 501, `/api/me` answered `signIn: null`, the header drew *"no
  sign-in here"*. All true, all useless — because that is also exactly what the classroom deployment
  looks like, and the classroom deployment is a *design*. So a relay restarted from a bare shell
  (which is the ordinary way to lose an env var, and cost an afternoon on 2026-08-14) presented the
  app's most finished-looking state, and the sentence on screen told the operator the thing was
  working as intended. **The entry one level up in this file — a supported mode and a lost
  configuration look identical — named the symptom; this is the fix, and it is not "log more".**
  A mode has to be *declared*: `CIMBALOOP_ANONYMOUS_ONLY=1` (S9), carried to the client as
  `Me.anonymous`, so the three states are `configured`, `declared anonymous`, and **`off, and nobody
  said so`** — which is now a warning at boot with the remedy in it and a different sentence in the
  header. The generalisation: **an absence cannot say who chose it, so a mode inferred from one is
  indistinguishable from the accident that produces the same absence.** Wherever a missing value has
  a legitimate meaning, the legitimate meaning needs its own affirmative spelling.
  ❗**And the switch collapses the client id rather than sitting beside it** (`httpApi`, one `const`),
  because the expected accident is a classroom copy inheriting a shared environment with *both* set.
  A switch that only changes a banner is a switch a second variable overrules; `classroom.test.ts`
  drives that contradiction through both doors, and leads with the negative control that proves the
  same credential really does sign in when the switch is off — every other assertion in the file is
  a refusal, and a broken keypair refuses just as convincingly.

- **🛑 THE EDITOR WAS OPEN FOR EVERY VIEWER SINCE VIEWERS EXISTED, BECAUSE `canEdit` NEVER ASKED.**
  `SessionState.canEdit` was `this.status === 'live' && this.replica !== null` — the socket is up and
  there is a document — and the role was not in the expression at all. So somebody granted `viewer`
  got the whole editor: every gesture applied optimistically, every command refused at `io.ts` one at
  a time (*"you may read this song but not change it"*), an error banner, and a pending queue that
  never drained because a refusal is not an answer the rebase can use. The server was right, the
  matrix was right, the chip said `viewer`, and the grid was live.
  ❗**It survived because a docblock described the behaviour nobody had written.** `menus.tsx` said
  `canEdit` *"is false from the moment the socket drops and while a role is only `viewer`"* — so a
  reader checking whether the case was handled found a sentence saying it was. The half that was
  true (the socket) is what made the half that was not (the role) unremarkable.
  ❗**And it was found by a feature, not by a test.** D33 makes *listen-only* the ordinary state of a
  class relay, which would have turned a rare rough edge into thirty pupils watching an editor do
  nothing. The generalisation: **a permission the client never asks about is one it will draw as
  granted**, and the symptom is not a refusal — it is a control that works locally and does not
  arrive. Where a decision is the server's, the client must receive the **answer**, not the inputs:
  the join ack and the `role` push now carry `mayEdit`, computed from the same matrix as the refusal,
  because a client mapping role → permission is the second copy of the table `Access.tsx` is scanned
  to prevent. The frozen relay inherited the fix without asking for it, which is the tell that the
  missing thing was structural rather than a case somebody forgot.

- **🛑 A CORRECTION HAS TO BE APPLIED TO THE THING PEOPLE HEAR, AND `engine.now()` IS NOT IT.**
  Reported from a browser 2026-08-28: two people press **sync**, both buttons read `±0 ms`, and they
  are in different sections of the same song. Everything in the chain was working. `sync.ts` measures
  the server clock by Cristian's algorithm, computes the canonical cycle position from server time
  and `cps` alone, and shifts by `δ = localCycle − canonical` — with `localCycle = engine.now()`,
  the cyclist's free-running counter. In **song** transport that counter is not where the music is:
  `songDoc` emits `late(originShift(song, origin))`, and `origin` is the cycle at which *this browser*
  pressed **song** — `useState` in `Editor.tsx`, re-seeded by `fromTheTop`, never in `Song`, never in
  a preset, never on the wire. So both peers converged on the absolute cycle and each then subtracted
  its own origin, leaving them `(originA − originB) mod songLength` apart, permanently. Measured with
  the repo's own functions: pressing **song** five cycles apart put a *cleanly synced* pair on
  arrangement cycles 7 and 2 — ten seconds, at cps 0.5.
  Four things worth keeping apart:
  - **The readout could not falsify it.** `syncedMs` is `roundTripMs / 2`, the bound on the *clock
    estimate*, and on localhost that really is `±0 ms`. `Room.tsx` says so in a comment — *"not a
    claim that the two are 7 ms apart"* — and it was still the number the report opened with. **A
    measurement that reads perfect in the failure case is worse than no measurement**, because it is
    the thing the user quotes back at you.
  - **The suite could not see it either, and the reason is a fixture.** `sync.test.ts`'s two-peer test
    — the one its own header calls the centre of the file, with a negative control — plays
    `sectionDoc`, which has **no `late` of its own**. There, aligning the scheduler and aligning the
    music are the same act, so every assertion passed either way. **The transport the test did not
    use was the transport the bug was in.** The fix ships with the song-transport twin.
  - **The fix is not to share `origin`.** It is a position in the *local* cyclist's counter, whose
    zero is the moment that browser started, so the number means nothing in another browser; and
    putting it in the document would turn one person's "from the top" into an edit that yanks
    everybody. `originShift` became a **required** field on `PhaseInput` instead — the compiler
    enumerated the call sites, all of them in tests — and the correction subtracts it before taking
    the difference. Same move as D32's required `Relay`.
  - **Staleness had the same hole.** `syncStale` watched `cps` and nothing else, under a comment
    asserting that everything else *"leaves δ correct, because δ is about the clock"*. Pressing
    **song** moves where bar 1 sits and is exactly the counterexample. It now takes a record of the
    two things a correction is true for, so a caller that forgets one does not compile.
  Guard: `sync.test.ts`'s `two peers converge on the same BAR of the arrangement`, which is three
  tests and two of them are controls — the buggy path must leave the peers apart, the two sections
  must sound unalike, and the two origins must reduce to different shifts. **The first draft of that
  fixture had a one-bar arrangement, so the two origins reduced to the same shift and the negative
  control went green with the defect still in place.** A period of two cycles cannot tell an even
  offset from no offset.

- **🛑 D33'S SENTENCE WAS TRUE OF TWO MORE SURFACES, AND ONE OF THEM WAS THE COMMONEST PRESS ON THE
  SITE.** Found 2026-08-28 by an audit that walked `access.ts`'s matrix action by action and asked,
  for each, *what does the client gate on it and where does that answer come from*. Two answers came
  back wrong.
  - **The shelf drew `rename` and `delete` on every row, in every group, for every role**, because
    `GET /api/shelf` sent `role`, `visibility` and `owned` — and no `can`. So `Library.tsx` had
    nothing to gate on, and it correctly refused to invent one (`groupShelf`'s *Everyone's* heading
    carries the record of the last time a shelf stated a permission in prose: wrong twice over). The
    press then spent the app's **only confirmation** — *"Delete “X”? It is not undoable."* — before
    answering `403` into a banner with the row still on screen. On `cimbaloop.com` that is not an
    edge case but the normal case: every song is unowned until somebody signs in before making one,
    so nearly every row is a `custodian` row, and `custodian.delete` is narrowed to songs **nobody
    has edited**. ❗**A role could never have been enough**, which is why the fix is the same one
    D33 made: `custodian.delete` is narrowed by `access.edited`, a fact about the *project* that no
    matrix in the client can know. `canMap` is now the one builder and both doors call it.
  - **`CollabSession.send` still had the predicate D33 was written about.** `snapshot()` was fixed —
    `canEdit: live && this.mayEdit` — and `send` kept `replica !== null && status === 'live' &&
    actorId !== null`, *socket up and document present*, verbatim. So refusing an editor was a
    property of every `disabled` attribute in the tree rather than of the one function every gesture
    goes through, and `held.test.ts` is the standing record of what that is worth: one CSS rule
    naming a class the markup does not have left twenty-two controls live on a screen that plainly
    looked refused. The keyboard has no attribute to be wrong about — ctrl+Z reaches `undo()`
    directly. One line at the seam, and `undo` puts its entry back when it is declined.
  The generalisation, and it is the same one twice: **fixing the surface a defect was reported on is
  not fixing the defect.** D33 was reported as *a viewer gets an editor*, was fixed where it was
  reported, and the same question — *who told the client it could?* — had two more answers nobody
  asked. Guards: `apps/server/src/shelf.test.ts` (five, and every one goes red without the field —
  the row against the *door*, never against a second copy of the matrix), the `can` roundtrip in
  `httpStore.test.ts`, `shelf.test.ts`'s markup scan with its doctored control, and `smoke.mjs`
  **step 13**, which reads one row's delete before and after an edit: the measure is the **flip**,
  because a disabled delete is also what a shelf that refuses everybody everything looks like.
  ❗The step had to put the resume slip down first, with the panel's own `stop` button: step 8 makes
  the browser a durable actor, ownership is claimed at creation, and an owner may delete an edited
  song — so without that the step measures the owner row and blames the feature.

- **A guard that refuses a message leaves a HOLE, and a hole in a sequence is a REQUEST LOOP.**
  Reported as *add the runtime schema the protocol spec has owed since R3* — four lines shaping the
  inbound batch, 41 tests, green suite, and a measured **67–71 joins per second against the relay,
  for ever**. The mechanism is that refusal is not the end of the story: `incoming` refused batch
  *n* loudly and correctly, left `confirmedSequence` where it was, and did **not** push *n* to
  `waiting` — so *n* became a gap nothing would ever fill. The next *readable* batch then gapped,
  called `rejoin`, and the relay answered with a contiguous catch-up tail **beginning at the
  unreadable batch**, so the join threw, `rejoin`'s `finally` ran `drain()`, `drain` re-absorbed the
  held batch, and `absorb` called `rejoin` again. Two correct-looking functions re-arming each other.
  ❗**No test could have hung**: the cycle is entirely microtasks, so vitest's timeout never fires
  and a runaway looks like a fast green run. The assertion has to be the *list of `afterSequence`
  values asked for* — one gap costs exactly one join — because "it terminated" is not observable.
  The generalisation: **when you add a check to a stream, the question is not what it refuses but
  what the refusal leaves behind.** A validator on a sequenced channel needs an answer to *and then
  what occupies that slot* before it is safe to refuse anything.

- **Bounding a retry is not bounding it if success resets the bound — and "success" is not the same
  as "progress".** The repair for the loop above added `MAX_RECOVERY_JOINS = 4`, reset by an accepted
  batch, by `onOpen`, and by `retry()`. All three resets are wrong in the same way. `replica.accept`
  returns `gap: false` for any batch whose sequence is **≤** `confirmedSequence`, so a *replay* — or
  a batch from a relay whose head went backwards after a restore — counts as an acceptance and
  restores the entire budget: measured **62 joins where the bound claims 4**, by interleaving one
  stale batch between failures. `onOpen` resets it too, and socket.io-client's `Manager.onreconnect`
  calls `backoff.reset()` on every successful connect, so a relay that accepts the socket and then
  drops it yields **5 joins per reconnection at ~2.7 reconnections/second** with no decay. The
  generalisation: **a budget must be reset by evidence of PROGRESS, never by evidence of activity.**
  A batch that changed nothing, and a connection that opened and died, are both activity.

- **A fail-closed client check that sets an error but not a STATUS leaves the tab looking usable, and
  that is worse than the gap it closed.** A `protocolVersion` mismatch refused every inbound batch,
  set `this.error`, and never touched `status` — so the room stayed `live`, `mayEdit` stayed true and
  the grid stayed interactive, while the document was frozen for ever. Because the batch never
  reached `accept`, **no gap was ever observed, so nothing rejoined and the tab could not self-heal**.
  The user keeps editing a song nobody else can see. Two further teeth found in the repair: the
  tail-fallback re-join's success path sets `status = 'live'; error = null` with no check of the
  staleness latch, so the *terminal* state comes back up green and silent; and `raw['protocolVersion']
  !== PROTOCOL_VERSION` is satisfied by `undefined`, so **one junk `{}` payload is diagnosed as a
  version bump** and permanently evicts a tab that a single malformed message should not have cost.
  The generalisation: **a refusal the UI does not render is a lie the UI tells**, and a latch is only
  as terminal as the last line that writes the field it latched.

- **Removing a validator to cure a forward-compatibility lockout can buy nothing and cost a white
  screen — check whether the gate would ever have FIRED for the case you removed it for.** Refusing
  a snapshot on a `checkSong` *throw* looks like the kind-allowlist hazard (an older validator meeting
  a newer document throws), so the walk was removed. Measured afterwards, both halves of the argument
  were false: a genuinely **additive** document passes the *old* `checkSong` with zero complaints, so
  the gate was never the thing locking anyone out; and `room.ts`'s `materialise` already runs
  `readSong` + `checkSong` on the head **and** on the replayed tail, so a same-version relay cannot
  serve an unrenderable snapshot at all. What the removal did buy: five structurally-broken documents
  now reach `resolve()`/`songDoc()`, which are `useMemo`s in `Editor`'s **render body**, and
  `main.tsx` wraps `<App/>` rather than the outlet — so the entire application is replaced by an error
  page, header and "go to your songs" escape included. **A contained refusal was traded for a white
  screen.** The generalisation: before deleting a check because it might refuse a valid future input,
  construct that input and confirm the check actually refuses it.

- **A guard that asks a question the state cannot answer will answer the other one, and a CACHE
  answering for a FACT is how it happens.** `writeUnlessLive` had to know *"is anybody sitting in
  this song"* before letting a whole document replace it, and it asked `Rooms.peek` — which answers
  *"is there an in-memory authority"*. Those come apart in both directions, and each direction loses
  a document. A transient `putHead` failure marks the room broken and `Rooms.flush` discards it,
  which is correct and argued for in place — but nobody disconnected, so `peek` then reported an
  empty room that four people were editing, and a `PUT` could land at the sequence their replicas
  held with nothing broadcast; replaying the tail over that head afterwards is the divergence two
  entries above. The other way round, a room everybody has *left* keeps its authority until the
  sweep, so a write accepted on occupancy alone is silently discarded by the next join, which finds
  the cached authority and never re-reads the head. The fix is one predicate — `occupied()`, reading
  the `members` count that already existed — **added to** the `peek` arm rather than replacing it,
  and `discard` no longer clearing `members`, because occupancy is a fact about sockets and a failed
  write does not disconnect anybody. Found by an external review, reproduced against a real server.
  The generalisation: when a guard's sentence and its implementation name different nouns, the two
  will diverge under exactly the failure the guard exists for — **write the question down, then
  check that the thing you called can answer it.**

- **A function that answers a duplicate with the RECORDED result must be asked WHETHER it did, or
  the caller decorates an old batch with the new request's data.** `Room.execute` honours invariant 4
  by returning the stored envelope for a command id it has already answered — old sequence, old
  actor, old events — and `io.ts` broadcast `{...result, command: checked.value.command}`, pasting
  the *retry's* intent onto it. The room bar's ticker could therefore be shown "Ada renamed the
  song" beside a batch Ada never sent, resolved from a command nothing ever applied. The document is
  untouched, which is why it survived review rounds: **the defect is in the sentence, and only a
  reader sees it.** The discriminator looked expensive — `snapshot()` copies every seen command id,
  so asking per command is an allocation proportional to history — but the number was already there:
  reading `persisted` **before** the call and comparing it with `result.sequence` is the same
  comparison `execute` makes internally, for one integer. Omitted rather than replaced with the
  recorded command, because `command` is optional on the wire and `describeCommand` already renders
  an absent one as *silence*. The generalisation: **when a function has two return modes and only
  one is a fresh answer, the caller needs to know which** — and before reaching for a signature
  change, check whether the state it is about to be told is already readable next to it.

- **The third "two writes that had to be one" in this repo, and the tell was the same each time: the
  SECOND write's failure leaves no evidence.** Creating a project and claiming it were
  `store.writeUnlessLive` then `db.claim` from the handler, so a crash or a disk error between them
  left an **unowned link project** — and ownership is deliberately never claimed after creation
  (`access.ts`), because a later writer taking it would let anybody holding the link lock everybody
  else out. So nothing repairs it: the creator can never make that song private and can never grant
  on it, and all anybody can see is a song that belongs to nobody. Moving the claim inside `put`'s
  existing `transact` was the fix, and it bought a second thing that was not the point — `existing
  === null`, read *inside* the transaction, is a stricter answer to "did this call create the row"
  than the handler's `db.access` from before the body was parsed. The generalisation: **the question
  is not "can these two writes fail independently" but "if the second one does, what says so"** —
  and where the answer is *nothing*, the invariant is only being stated.

- **A limit on the REQUEST is not a limit on the TABLE, and this relay had four of them.** Found in
  one external review on 2026-09-01, and they are one entry because they are one mistake: `MAX_GRANTS`
  bounded a patch while `project_grant` grew across patches; `MAX_LIVE_INVITES` counted *live* rows
  while mint-and-revoke grew `project_invite` for ever; `/api/signin` inserted a session per exchange
  with no per-actor ceiling, so one replayed Google token was thirty days of rows at a time; and
  `project_event` was never trimmed at all — ~36 000 JSON-bearing rows an hour at the client's own
  ceiling, with a comment in `db.ts` saying so since R0. Every one of them reads as a bound when you
  are looking at the handler, because there *is* a number there. The generalisation: **ask what the
  limit is denominated in.** A ceiling per request, per patch or per *live* row bounds a moment; the
  thing that costs money is the row count, and only a limit denominated in rows bounds that. The
  second half is where to put it — `openSession` enforces its own ceiling in the same transaction as
  the insert, because a limit checked by a caller is a limit the next caller does not have.

- **A heartbeat that REPORTS a fence is not a guard, and the window is the interval plus the
  staleness.** `db.ts`'s `run` refused every write once `fenced` was set — and `fenced` was set only
  by `app.ts`'s once-a-second beat noticing that `beatLock` had stopped succeeding. But the lock goes
  stale after `LOCK_STALE_MS`, so a process stalled past that (a long GC pause, a suspended VM, a
  closed laptop lid) could wake, serve a queued request and **write**, before its own overdue beat
  told it anything: two authorities on one database, and the loser's accepted events replayed away on
  the next restart. The fix is a `SELECT holder` before each write — measured at 4.95 µs against
  45.44 µs for the append it guards, which is what made it preferable to the obvious repair of a
  conditional *write* on `decide → persist → broadcast`. ❗**It closes the window to one statement
  pair, not to zero, and that is written down** rather than claimed away. The generalisation: **a
  guard whose state is refreshed on a timer is only as current as the timer**, and the honest
  question is not "is this flag checked" but "how old is the flag allowed to be when it is".

- **The security action reached the socket and the CLOCK did not.** Identity is pinned at the
  handshake — `db.sessionActor` is read once, in the middleware — and `server-collab.md` already
  records the *stolen-device* half: `endSessions` deleted rows and touched no socket, so the tab on
  the lost laptop kept editing until the connection happened to drop, and `dropActor` was written to
  close it. Natural expiry was never joined to it. A tab open across the thirty-day boundary went on
  writing as the named actor while `/api/me` said signed out and a fresh handshake would have been
  refused — the same divergence, arrived at by the calendar instead of by theft, and invisible
  because the *deliberate* path had a test and the *passive* one had nobody to write it. The
  generalisation: **when a rule is enforced at a moment, enumerate every way that moment can be
  reached** — an action somebody takes is the one that gets built, and the one that simply arrives is
  the one that does not.

- **Two reads that both answer "absent" cannot tell NEVER EXISTED from CREATED AND DELETED.** `PUT
  /api/projects/:id` re-reads `db.access` after the body arrives, precisely to catch a deletion in
  flight — and it works for a project that *existed* at the start, because the two reads differ. For
  one that did not exist, both answer `null` whatever happened in between, so a body uploading
  against an unused id could land on a song somebody had created and deliberately deleted while it
  was talking, and be treated as an ordinary creation: claimed, mint-limited, `200`. Reproduced
  against a real server. The fix is the only one available — *memory of the deletion*, an hour-wide
  `project_grave` written in the same transaction as the delete — and it went in as a **new table**
  rather than a generation column, because `migrate` adding a column to a live table is what took the
  API down on 2026-08-12 and `CREATE TABLE IF NOT EXISTS` is not that. The generalisation: **a
  before-and-after comparison detects change, not events**, and any state that returns to where it
  started is invisible to one.

- **A cleanup listener on an event nobody emits, kept invisible by `unref` and by two `catch`
  blocks.** `attachIo` ended with `io.on('close', () => { clearInterval(sweep); clearInterval(
  checkpoint); })`, which reads exactly like the intervals being tidied up — and `socket.io`'s
  `Server` has no `close` event, so it never ran. Nothing noticed for three reasons at once: both
  intervals are `unref`'d, so a *process* could still exit; the sweep's database work was
  `Rooms.flush` and `Rooms.trim`, which catch by design because they run on lifecycle paths; and a
  test process is the only place a server outlives its own shutdown by long enough to tick again.
  It surfaced the day a job was added to that interval that did **not** swallow its exceptions —
  `Error: statement has been finalized`, from a `DELETE` running against a `DatabaseSync` its server
  had closed. The fix is an explicit `stop()` called by `app.close()` **before** the database goes,
  because the ordering is the whole content of it. The generalisation: **a listener is a claim that
  something emits that event**, and it is a claim nothing type-checks — `on('close')` compiles
  against an emitter with no such event. Where the listener's job is cleanup, prove it ran: the
  symptom of one that never fires is *nothing*, until something downstream stops being forgiving.

- **`KEEP_EVENTS` read as the bound on the event log and was a bound on live rooms, so a crash
  removed it.** Two things trimmed the log and both needed a room: `Rooms.left`, when the last person
  leaves, and `Rooms.trimLogs` on the sweep, which walks `live`. A process that stopped without
  reaching either — `kill -9`, a power cut, a backup restored from mid-session — left a project whose
  checkpoint-covered tail nothing would ever revisit, because it is not live so the sweep cannot see
  it and nobody left it so `left` never ran. It stays that way until somebody reopens that song,
  which for an abandoned project is never. Invisible in every test and in ordinary running, because
  a clean shutdown reaches `close` and a clean disconnect reaches `left`: the bound had silently
  become *"if the server exits cleanly"*, which is the one condition under which nothing needed
  bounding. The fix is `Db.trimAllEvents` at boot, and **boot is the right period rather than the
  sweep** — the state can only be created by a process ending, and a process ending is followed by
  exactly one start. The generalisation: **a sweep that iterates the live set bounds the live set,
  not the store.** Whenever the collection being walked is "the things currently in memory", ask what
  happens to an entry that leaves it without being tidied — and remember that the *only* way to leave
  without being tidied is the way no test takes.

- **A shelf read loaded every song document in the database, under a comment saying it did not.**
  `store.list` maps five scalar fields off the denormalised head row and its comment said so — "off
  the **columns**, not by parsing 60 documents to read four fields from each" — which was true of the
  *mapping* and false of the `SELECT`. `selectHeads` used `HEAD_COLUMNS`, which ends in `document`,
  so every `/api/projects`, every `/api/shelf` and every export pre-list read and allocated every
  song as a JS string and then discarded them all: ~7 MB of garbage per request at sixty songs,
  synchronously, on the one event loop the relay has. Nothing was wrong with the code the comment
  described; the comment was about the wrong half. The generalisation: **"we do not parse it" is not
  "we do not read it", and a column list is the only place the difference is written down.** A
  `SELECT *` or a shared column constant will quietly attach a blob to every query that reuses it, and
  the cost appears nowhere in the mapping code anybody reviews.
