# B4 — the teacher

**What this is.** `SCHOOL.md`'s B4, the last blocker on its list that is a build rather than a
booking: *"A class needs: hand out a room, see the class's songs in one place, take a copy for
marking, end the session."* It has been **OPEN, undesigned** since 2026-08-24, and
`SONG-MANAGEMENT.md` §10.6 is why it stayed that way — it warns, in as many words, against
*"inventing half of it inside the invitation work"*.

🛑 **`SCHOOL.md`'s most important sentence still governs this one: no child has ever used this.**
Everything below is measured from the code or argued from it, and the two are labelled apart. Where
this file says a class *would* want something, that is a design argument, not evidence.

**Written 2026-08-26** — the same order `CLAIM.md`, `SAMPLES.md`, `PERIMETER.md` and `MIX.md` took:
brief, then the decision, then the build. ✅ **Decided and BUILT the same day (D32).** §5 is the
decision as taken; §8 is what was built and §9 what was left open.

---

## 1 · What a teacher can already do, measured

B4's row names four needs. Three of them are built, and two of those were built for other reasons and
have never been described as classroom features.

| Need | Today | Where |
|---|---|---|
| **Hand out a room** | ✅ **built** | A song's URL is the room. `visibility: 'link'` is the default and `visitor.edit` is `true`, so anybody the teacher sends the link to can open it and play. S4's invitations (`/i/:code`) exist on top of that for *members* |
| **See the class's songs in one place** | ✅ **built, and D28 is what makes it true** | `GET /api/shelf` lists every project on the relay the caller may `list`, with the caller's role on each row. `visitor.list` is `true`, so on a relay of its own — which is what D28 says a classroom gets — **the shelf is the class list**, with no code that knows the word "class" |
| **Take a copy for marking** | ✅ **built** | `GET /api/export` is *"everything you can see, as one file"* (`http.ts:1088`) — the whole shelf as one bundle, filtered by the same matrix, `MAX_BUNDLE` capped and reporting what it truncated. Per song there is also `.cimbaloop.json`, `.mid` (D25) and `.wav` (D30) |
| **End the session** | ❌ **nothing** | Grepped: no `freeze`, no `close` in the sense of stopping edits, no read-only anywhere in `room.ts`, `access.ts` or `http.ts`. `Rooms.close` checkpoints at shutdown; it is not a policy |

❗**That reframes B4.** It is not four features. It is **one missing control, one missing principal,
and one thing that is quietly wrong about a shelf everybody shares** — and the third is the one worth
finding out before a class sits down rather than during.

---

## 2 · Finding one: a class shelf is a commons, and any pupil may overwrite any other pupil's song

Measured off the matrix (`access.ts`) and its enumeration (`access.test.ts:47`):

```
visitor:   read ✓   edit ✓   write ✓   delete ✗   grant ✗   list ✓
custodian: read ✓   edit ✓   write ✓   delete ✓*  grant ✗   list ✓     (* narrowed to an unedited project)
```

`write` is not a synonym for `edit`. It is `PUT /api/projects/:id` (`http.ts:1211`) — *"a whole
document over it, a different door from `edit`, and a bigger hammer"* — `access.ts`'s own words for the action, not the route's. So on
a shared relay, in both of the two cases a classroom actually produces:

- **A pupil with no resume code.** `ownerId` is `null`, visibility is `link`, so `roleOf` returns
  `custodian` **for everybody**. Every classmate may edit it, may replace it wholesale, and may
  delete it right up until somebody edits it.
- **A pupil holding a resume code (B3).** They own it, so everybody else is a `visitor`. Every
  classmate may still edit it and still replace it wholesale. Only the deletion is stopped.

❗**None of this is a defect, and that matters for how it gets fixed.** It is `visitor.edit`'s
argument working exactly as written: *"holding a link means editing; that is the model in production
and the one R3's countersign is waiting on."* The property that turns it into a classroom problem is
not the matrix at all — it is that **`/api/shelf` hands every pupil every link**, which is
`PERIMETER.md` §3's finding (*one relay is one shelf*) arriving from the other side. On the public
site you can only overwrite a song somebody sent you. In a classroom you are sent all of them.

🛑 **And the lever that exists is exactly the wrong one.** `private` is the control for "the id is
not enough" — but `grant` is owner-only, so a pupil must first hold a resume code to reach it, and a
private project answers `stranger` to everybody else. **Including the teacher.** So the only tool a
pupil has for keeping their classmates out of their song is the one that also hides it from the
person marking it.

That is what makes the next finding structural rather than a convenience.

---

## 3 · Finding two: there is no principal that can be the teacher

Three facts, each measured, that close off the obvious routes:

- **A classroom has no accounts, by design.** S9's `CIMBALOOP_ANONYMOUS_ONLY=1` collapses the client
  id in `httpApi` so a stray `CIMBALOOP_GOOGLE_CLIENT_ID` cannot re-open sign-in. `isNamedActor` is
  therefore `false` for every actor on that relay, for ever.
- **B3's resume code is the only durable credential left**, and it is deliberately equal to every
  other one: `deriveResumed` is a pure function with no table behind it, so the relay cannot tell a
  teacher's `r…` from a pupil's `r…`. That is D27 working, not a gap in it.
- **Every role is per project.** `roleOf(actorId, access)` takes one project's access row. `owner` is
  set at creation and never claimed afterwards; `editor` and `viewer` exist only where an owner made
  a grant. A teacher must act on songs they did not create and were never granted, so **no existing
  role reaches, and no sequence of existing gestures produces one.**

❗**Which means teacher-ness is a property of the RELAY, not of any project** — and that is not a new
kind of thing in this codebase. It is the third time the same shape has been right: S9 declares a
deployment has no accounts, D28 says a classroom gets its own relay, `PERIMETER.md` says that
relay gets its own token. A teacher is one more line in the same environment file.

---

## 4 · The options

### A · The relay declares its teacher — `CIMBALOOP_TEACHER`

One or more actor ids in the environment. `roleOf` grows a third argument — *is this actor a teacher
on this relay* — and the matrix grows a seventh row. The credential is **B3's resume code, unchanged**:
the teacher writes their own slip like everybody else, reads the derived `r…` off the app, and the
operator puts it in the environment file. No new credential format, no mint route, no table, no
second door.

- **For.** It is the deployment shape the last three decisions already committed to, so it adds no
  concept. It survives a restart, it cannot be minted by a pupil, and it is inspectable — the boot
  banner can say whether a teacher is declared, in the same three-state style S9 established
  (*declared* · *absent and undeclared* · *configured*).
- **Against.** The teacher's id has to be got into a file, which means the operator and the teacher
  are either the same person or exchange a string once. For a pilot that is one email. For twenty
  schools it is a provisioning story this file is not writing.
- **Cost.** `roleOf`'s signature changes, which is the *point* — the compiler then enumerates every
  call site, exactly as `may(role, action, access)`'s required third parameter did. One matrix row,
  one env var, one banner line, `access.test.ts` grows a row it walks automatically.

### B · The teacher owns everything

No code at all. The teacher holds a resume code, creates all thirty songs, and grants each pupil
`editor` on theirs.

- **For.** Zero build. Every mechanism is shipped and countersigned.
- **Against.** Three things, and the third is fatal for a lesson. Pupils cannot create their own
  songs, which is most of what a first lesson *is*. Thirty grants must be made by hand. And a grant
  is made **to an actor id**, so each pupil must read a sixteen-hex-digit id off a screen and dictate
  it to the teacher before they can be given their own song. That is not a classroom activity.

### C · A teacher-shaped code — a `t` prefix beside `r`

Rejected, and the reason is worth writing down because it is the same reason `actor.ts` gives twice
already. A credential the relay never issued cannot confer power the relay has to decide: anybody who
learns the prefix mints themselves a teacher on any relay, and `deriveResumed`'s whole safety is that
the id it derives is **worth exactly what the code is worth**, which is one pupil's songs. This
collapses into A the moment you ask which teacher ids are honoured — and A is that question answered
directly.

### D · Do nothing, and run the pilot on a shared shelf

The honest null option, and it is what happens if this is deferred. §2 is what it costs: any pupil
can replace any other pupil's song, and the only defence available to them also hides their work from
the teacher.

---

## 5 · The decision — **taken 2026-08-26, D32**

Three things, and only the first blocked the others. All three were settled as recommended.

1. ✅ **Option A — the relay declares its teacher.** For the reason §3 ends on: it is the shape three
   prior decisions already chose, and it introduces no credential, no table and no route.
2. ✅ **Every cell.** `read` and `list` were not arguable. The two that were:
   - **`delete`** — a teacher clearing last term's litter is the *reason* the control is wanted, and
     `custodian.delete` is already narrowed to unedited projects for a related fear. **True**, and
     the narrowing deliberately does not reach the teacher.
   - **`grant`** — this is what lets a teacher hand a pupil back control of a private song, and
     without it a pupil who makes their work private has locked the teacher out permanently, which is
     §2's trap with no way back. **True**.
   - `edit` and `write` follow from `grant` being true (anyone who may grant may grant themselves).
     **True**, stated rather than discovered.
3. ✅ **The relay-level freeze, now.** `CIMBALOOP_FROZEN=1`: an environment variable and a restart.
   The alternative — a teacher-pressed per-project lock — costs a stored flag, a column, an eviction
   path and a control that has to render correctly for the pupil whose song went read-only
   mid-gesture. ❗**The freeze binds the teacher too**, which is the part worth stating: a freeze
   whose holder can still write is a preference rather than a state.

---

## 6 · B3's other half — the slips, and the table D27 declined to build

`SCHOOL.md`'s B3 row ends: *"What it does not give is a teacher: no listing slips, no expiring one,
no revoking a lost one — all three are B4."* Measured against D27, that list needs splitting, because
one of the three is cheap and two of them are a reversal.

- **Listing does not need the relay, and this is the find.** `newResumeSecret()` and `toCode()` are
  pure functions on the **client** (`resume.ts:76`, `resume.ts:92`) — eighty bits from
  `getRandomValues`, rendered as sixteen Crockford base32 characters in four groups. So a class
  roster is thirty codes generated in a browser tab and printed. **The list is the sheet of paper**,
  which is the only place a slip was ever going to live. The relay learns nothing and needs no table.
- **Expiry and revocation are the table D27 declined.** *"No table and no mint route — the id is a
  pure function of the code, so a slip works against a relay that has never heard of it."* Expiring a
  code means the relay knows the code exists; revoking one means the same. Both are a reversal of
  D27, not an addition to it, and neither should be slipped in under a heading called "the teacher".
- **Recovery is impossible and should be said out loud.** The code *is* the credential. A lost slip
  is a lost pupil, and the honest mitigation is a second copy of the sheet in the teacher's drawer —
  which the printable roster gives for free.

❗**What a lost slip actually costs, bounded rather than waved at.** Somebody who finds it can be
that pupil on that relay — which by D28 is a relay holding one class's songs, behind a token
(`PERIMETER.md`), containing no personal data by design (S9, and there is no messaging anywhere in
the product). It is a school exercise book left on a bus. That is a real cost and a small one, and it
is the reason a roster is acceptable where an unrevocable credential generally is not.

---

## 7 · Deliberately not here

- **Guest mode.** §10.6's participation flag, project-scoped expiring credentials, a guest action set
  that withholds rename, and the durable *"this project contains guest contributions"* flag. That is
  a separate design and this file does not contain it either — it deliberately builds the *teacher*
  without inventing half of the guest, which is the failure §10.6 predicts.
- **Marking, grades, rubrics, comments.** There is no messaging in this product and that absence is a
  design decision (`CLAUDE.md`), not an omission waiting to be filled.
- **A gallery.** S2b's sharing axis and *"listen to what everyone made"* stay where they are.
- **Per-pupil quotas, a class roster the relay knows about, or any list of who is in the class.** All
  three want the table D27 declined, for the same reason.

---

## 8 · What was built, 2026-08-26

**Server — the rule, and both doors.**

- `access.ts` grows a **`teacher`** row (every cell) and a **`Relay`** parameter carrying
  `{ teachers, frozen }`. ❗**`roleOf` and `may` both take it, and both take it *required*** — that is
  the whole safety of the change, and it worked: the compiler enumerated **fourteen** call sites
  across `http.ts` and `io.ts`, plus every test that had been making a permission decision. An
  optional parameter would have left all fourteen compiling and answering the old question.
- The freeze is checked **before the matrix**, so no role can argue with it. `FROZEN_REFUSES` is
  `edit`/`write`/`delete`/`grant`; `read` and `list` are untouched, which is what keeps an ended
  lesson markable.
- `app.ts` builds **one** `Relay` and hands the same object to both doors — two constructions from
  one environment is the "one fact derived twice" shape `IoOptions.nowMs` already records.
- `teacherList` in `actor.ts` parses `CIMBALOOP_TEACHER`. ❗**A pure function rather than four lines
  in `main.ts`**, because `main.ts` starts a server on import and nothing can test what it decides —
  and what it decides is which strings become a permission. Rejected entries come back rather than
  being dropped, and the boot banner names them.
- `/api/me` reports `frozen` and `teacher`, beside S9's `anonymous` and for the same reason.

**Client — so the app says what the server is doing.**

- `AccessRole` gains `teacher`, which made `whatYouAre`'s exhaustive switch **fail to compile** — the
  behaviour its docblock had been promising since R4.
- `Chrome.tsx` draws a **read-only banner** in the shell when `account.frozen`. Not on a page: the
  freeze is true of the shelf and the editor at once, and a notice per surface is one that will be
  missing from the surface added next. Not dismissible either — an error is news, a state is a
  condition.
- **`/roster`** (`Roster.tsx`) — §6's printable sheet. Its own route rather than a popover, because
  printing a popover prints the app; `loop.css`'s `@media print` block is scoped by `:has(.roster)`
  so it cannot silently break printing anything else.

**What proves it.**

- `teacher.test.ts` — **22 tests, both halves.** The rules as pure functions, then both real doors: a
  teacher reaching a private song and handing it back, a teacher deleting an edited song, a frozen
  relay refusing `PUT` and refusing a socket `command` while `join`, `/api/shelf` and `/api/export`
  still answer. ❗**Every assertion has its control**, and the two mechanisms were each falsified on
  purpose before being believed — breaking the teacher lookup reddens 5, breaking the freeze
  reddens 3.
- `frozen.dom.test.ts` — 4 tests, `Page` mounted for real. The wire → `Account` mapping and the
  banner, each with the control that says the banner is **not** drawn on an ordinary relay.
- `smoke.mjs` **step 12** — `/roster` in real Chrome, reading the *codes* rather than counting
  `<li>`s, asserting they are distinct, and asserting that resizing mints a **new** sheet rather than
  keeping the first N. **46/46 green** against a live relay.

---

## 9 · What B4 does not include, and what it cost

- ❗**"End the session" is a restart.** `CIMBALOOP_FROZEN=1` is set by whoever runs the relay, so a
  teacher cannot end a lesson from inside the app. That is §5.3's decision and not an oversight, but
  it is the sharpest edge on this build: a pilot where the operator is not in the room will feel it.
- ~~❗**Nothing narrows `visitor.write`.**~~ ✅ **Closed 2026-08-28 — §10 below.** §2's finding was
  true of this build and is not any more: the relay may now declare what a link buys, and a
  classroom says *listen*.
- **Expiry and revocation of a slip are still absent**, and §6 is the argument that they should be:
  both need the table D27 declined.
- **No teacher UI beyond what already existed.** The shelf, the access panel and `/api/export` are
  the teacher's tools; nothing was built to gather them into a console, because each one already
  answers on its own and a console would be a fourth place the permission model is described.

---

## 9.1 · ❗The freeze is the only lever, and that becomes load-bearing

Added 2026-08-28 from `RECORD.md` §4.1. §9's honest part — *the teacher cannot end the lesson from
inside the app* — reads today as an inconvenience about restarts. It is also the whole of this
deployment's moderation story, and nothing has needed one yet because a song is notes.

**A teacher has exactly two moves: freeze the entire relay, or nothing.** There is no account to
suspend (S9 means `isNamedActor` is false for everybody), no way to revoke a resume slip (D27's "no
table", and §9 says expiry and revocation should stay unbuilt because both need it), and no report
button — one would itself be a messaging surface, which is the thing `About.tsx` promises does not
exist. D33 narrowed *editing*; listening is the point of a shelf and was deliberately left open.

🛑 **So no feature here may be designed assuming a moderation layer exists**, and a pilot
organisation must be told that before they assume one does. The first feature to make this bite is
recording — `RECORD.md` §4.1 — and it is the reason that brief treats keeping voice off the shelf as
a precondition rather than a preference.

## 10 · The commons, closed — 2026-08-28

§2 was written as a finding B4 deliberately did not fix, and §9 recorded it as this build's sharpest
remaining edge. It was asked as a question on 2026-08-28 (`SCHOOL.md` §3.1) and answered **listen
only, edit by invitation**.

### 10.1 What was built

**`Relay.linkEdits`** — a third field beside `teachers` and `frozen`, set from **`CIMBALOOP_LINK`**
(`edit`, the default and every relay in existence; `listen`, a classroom). And a seventh role,
**`listener`**: `viewer`'s permissions exactly, reached by holding a link rather than by being given
anything.

```
roleOf:  teacher → owner → an explicit grant → unowned-and-link is the commons
         → private is a stranger → and only then: linkEdits ? visitor : listener
```

🛑 **The ordering is the design, not a tidy place to put the check.** Everything above the last line
is a fact about *this person and this song*; a relay-wide policy must not be able to answer any of
them. In particular it is read **after** the unowned commons, so:

- a song **somebody owns** narrows to open-and-listen, and
- a song **nobody owns does not, and must not.** An anonymous maker's identity dies with the tab
  (`identity.ts`, and the defect at `7239d8e`), so an unowned song has nobody to belong to; narrowing
  it would not protect the maker, it would lock the maker out. **A song is somebody's only once a
  credential that can come back has claimed it — D27 — so on a class relay this is what makes B3's
  resume slip worth taking.** A pupil who takes no slip keeps today's arrangement, which is the
  honest limit of this and is stated rather than hidden.

### 10.2 The finding this produced, which was not the feature

🛑 **`SessionState.canEdit` never consulted the role, and had not since viewers existed.** It was
`status === 'live' && replica !== null` — the socket is up and there is a document. So a `viewer`
(and, on a frozen relay, *everybody*) was handed the full editor: every gesture applied optimistically
here, refused there one command at a time, an error banner, and a pending queue that never drained.
Renders, looks right, does nothing — and `menus.tsx` had documented the **opposite** behaviour
(*"`canEdit` … is false … while a role is only `viewer`"*) the whole time, which is how it stayed
invisible.

Shipping listen-only on top of that would have turned a rare rough edge into the ordinary classroom
experience. So the join ack and the `role` push now carry **`mayEdit`**, computed by the server from
the same matrix as the refusal — never mapped from the role in the client, which would be the second
copy of the table `Access.tsx` is scanned to prevent. The freeze inherits the fix for free.

### 10.3 Where a listener is filed, and why it is not a viewer

*Shared with you* says **"Somebody gave you a role on these"**. A `listener` was given nothing, and on
a class relay that heading would carry that sentence over every song in the room — so the shelf files
them under *Everyone's*, whose hint now has a second wording for a `listen` relay because the group
then holds two genuinely different kinds of row. **That is the whole reason the role exists**: the
matrix cannot tell a listener from a viewer and nothing downstream should have to guess.

### 10.4 What proves it

- `commons.test.ts` — **13 tests, both halves.** The rules as pure functions (the owner untouched, the
  unowned commons untouched, a grant still a grant, private still private, the teacher still the
  teacher, and `listener` equal to `viewer` in every cell), then both real doors: a classmate who may
  `GET` and may not `PUT`, a join whose ack says `mayEdit: false`, a command refused with nothing
  written. **Every case has its control on an ordinary relay**, and the mechanism was falsified on
  purpose: making `roleOf` ignore `linkEdits` reddens 3.
- `access.test.ts` (client) — a role push closing the editor, with the control that a role which
  still edits leaves it open. Neutering `canEdit` reddens 1. Since 2026-08-28 it also holds the
  *seam*: no gesture reaches the wire after the relay says no, including `undo`, which has no control
  on it — with the control that the same command is accepted while the role still edits.
- ✅ **And in a browser, 2026-08-28** — `docs/artifacts/listen-relay-2026-08-28.md`, the first render
  of a `listen` relay. A second relay with `CIMBALOOP_LINK=listen`, a song owned by a resume slip, and
  an anonymous visitor holding the link: the shell is held, both roots are `inert`, real key presses
  paint nothing, and the shelf row refuses delete and rename before the press. 6/6.
- ❗**`ROLES` in that file was missing `teacher`**, and its own comment calls it the cross-check — so
  the one thing it existed to catch is what it had missed. Adding `listener` is what surfaced it.

### 10.5 What this does not do

- **It is not on by default and must not be.** `CIMBALOOP_LINK` is unset everywhere; `cimbaloop.com`
  edits on a link, which is R4's model and the sentence R3's countersign is waiting on.
- **It does not scope the shelf.** `PERIMETER.md` §3 stands: one relay is one shelf, and a class still
  needs its own relay (D28). This decides what the links on that shelf *mean*, not who sees them.
- **A pupil with no resume slip is still in a commons** — see 10.1. The remedy is a slip, which is
  `/roster` and B3, and now has a reason a pupil can feel.

### 10.6 The same sentence, two surfaces further — 2026-08-28

§10.2's finding was that `canEdit` never consulted the role. It was fixed where it was reported, and
an audit that then walked `access.ts` action by action — *what does the client gate on this, and
where does that answer come from* — found the same sentence true twice more.

- **`GET /api/shelf` sent no `can`.** `Library.tsx` therefore drew `rename` and `delete` on every row
  of every group for every role, and it was right not to invent an answer: `groupShelf`'s *Everyone's*
  heading is the record of the last time a shelf stated a permission in prose, and it was wrong twice
  over. On a class relay that is a `delete` offered on every classmate's song; on `cimbaloop.com` it
  is worse, because nearly every row is a `custodian` row and `custodian.delete` is narrowed to songs
  **nobody has edited** — so the commonest press on the site spent the app's only confirmation and
  then answered `403`. ❗**A role could never have been enough**: that narrowing reads `access.edited`,
  a fact about the project. `canMap` is now the one builder and both doors call it.
- **`CollabSession.send` still held the old predicate** — `replica !== null && status === 'live' &&
  actorId !== null`, which is §10.2's sentence verbatim. So a demotion reached the markup and not the
  wire, and the wire is what the keyboard uses: ctrl+Z reaches `undo()` with no control in between.

What proves it: `apps/server/src/shelf.test.ts` (five tests, all five red without the field, each one
the row against the **door** rather than against a second copy of the matrix), the `can` roundtrip in
`httpStore.test.ts`, the markup scan and its doctored control in the client's `shelf.test.ts`, two
tests plus a control in `access.test.ts` for the seam, and `smoke.mjs` **step 13** — one row's
`delete` read before and after an edit, because the flip is the measurement and a blanket refusal
would satisfy either half alone.
