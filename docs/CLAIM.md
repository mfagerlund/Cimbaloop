# A durable anonymous claim — B3

**The question, from `SCHOOL.md`:** in classroom mode there is no sign-in, so a pupil's whole
identity is `identity.ts`'s 128-bit `sessionStorage` secret. Close the tab and it is gone. What does
a pupil do on Monday?

This file is the design, and it was put up **before any code was written**, because the answer
touches **S0.5** — the rule that ownership belongs only to a credential that can come back — and that
was a deliberate closure rather than an oversight (`access.ts`, `SONG-MANAGEMENT.md` §9's **S0.5**
row — this said *§595*, which is that row's line number, not a section).

✅ **Answered yes and built, 2026-08-25.** §5 is the decision, §6 is what it turned out to be. §1–§4
are left exactly as they were written, before the answer was known — including §3.2b's cost estimate,
which §6.1 records as wrong.

---

## 1 · What happens today, measured

`SCHOOL.md`'s B3 row says *"today's answer is the teacher keeps 25 URLs in a spreadsheet"*. **That
is out of date in one direction and understates the problem in another.** Both corrections come from
reading the code rather than from theory.

### 1.1 The work already survives — on that machine

❗**The `Library.tsx` line numbers in this section are as of 2026-08-25 and have since drifted** —
the file has grown by about thirty lines, and D33's row-level `can` added more. The named symbols
(`Shelf`, the `device` default, the fallback) are what to search for; every claim about them still
holds. Checked 2026-08-28 while sweeping this repo's docs against the code.

**U6 shipped a device view.** `seen.ts` keeps, in `localStorage`, the ids of every song this browser
has made or opened — 500 of them, most recent first, ids and timestamps and deliberately **no
names**. `Library.tsx:224` has `Shelf = 'device' | 'server'`, and `device` is the default view
(`Library.tsx:320`).

So a pupil who returns to **the same machine** on Monday opens the app and their songs are the first
thing on the page. No spreadsheet. The `sessionStorage` secret is gone and it does not matter,
because the device view is keyed by the *browser*, not by the actor.

### 1.2 …and everybody else's work is on the shelf too

The other view is worse than B3 describes. In classroom mode every song is unowned and link-visible,
so `roleOf` returns **`custodian`** for everyone (`access.ts`), and `custodian.list` is `true`. The
`server` view of the shelf is therefore *every song on the relay*, to every pupil, with nothing on
any row saying whose it is. Thirty pupils across three classes share one undifferentiated list.

And `may` refuses `custodian.delete` once a project has been edited, so **nobody can tidy it up
either** — that is the deliberate trade recorded in `access.ts` ("undeletable is a better failure
than a stranger destroying work"), which is right for `cimbaloop.com` and awkward for a lab.

### 1.3 What actually breaks, then

Not "the work is lost". Three narrower things, and they are what a design has to answer:

| | Scenario | What happens today |
|---|---|---|
| **C1** | A pupil returns to **a different machine** — a lab where boxes are not assigned, or a second room | `seen` is empty there, the device view falls back to showing everything (`Library.tsx:238`), and their song is one row among the class's. Findable only by remembering its name |
| **C2** | The lab image **clears `localStorage` on logout** — standard on school builds | The device view is empty on the same machine. C1, every lesson |
| **C3** | A pupil wants their song to be **theirs** — deletable, private, not editable by whoever wanders past | Impossible by construction. S0.5 requires a named actor to own, classroom mode has no accounts, so *every* song is a commons |

C3 is not a convenience. `SONG-MANAGEMENT.md` §10.7.3 already found this from the other end and
called it decisive: *"irreversibility presupposes a durable principal, and there is none"* — an
irreversible control handed to a commons role is a griefing primitive.

### 1.4 The constraint nobody may quietly step over

`identity.ts` **must not** move to `localStorage` to fix this. `privacy.html` says in words, on a
published page, *"It is gone when you close the tab. Not when you clear your history, not after
thirty days — when the tab closes"*, and `privacy.test.ts` pins it with
`expect(IDENTITY).not.toContain('globalThis.localStorage')`. The one-line fix is a false statement
on a public page about children.

---

## 2 · What already exists to build on

Three pieces, and they are why this is smaller than it looks.

- **`deriveActor` is a pure function of the secret** (`actor.ts`). Same secret ⇒ same actor id, on
  any machine, after any restart, with no table and no mint endpoint. Durability of the *identity*
  is entirely a question of where the secret lives.
- **The handshake already discriminates two credential shapes.** `actorFrom(db, offered, now)`
  (`session.ts`) tells an anonymous secret from a sign-in session secret **by shape** —
  `SESSION_PREFIX = 'cs1.'`. A third shape is a third branch, not a new architecture.
- **`NAMED_ACTOR` is an allow-list, `/^u[0-9a-f]{16}$/`, deliberately** so a new tier has to opt in
  rather than being promoted by accident (`actor.ts`). The predicate is called `isNamedActor` and
  `http.ts` asks it at the claim site.
- **A code on a slip has a precedent.** S4's invitations are 32 hex, stored as a digest, with one
  refusal for every reason (`invites.ts`), and `/i/:code` is a landing route that already exists.

---

## 3 · The two designs

### 3.1 A class code

The teacher creates a class with a short code — `MUSIC-7B`. A pupil types it once; it is held on the
device; songs made under it carry a `class_id`; the shelf is scoped to the class.

**What it fixes:** §1.2. The shelf stops being the whole relay and becomes this class's work, which
is genuinely valuable and is half of what a teacher needs.

**What it does not fix:** any of C1–C3. A class code identifies the *class*, not the pupil — thirty
rows instead of ninety, still with nothing saying which is yours. To finish the job it needs a
second thing: a pupil name. And **a free-text name field is the one thing this project has spent two
phases avoiding** — B6/S9 exist so that a deployment can hold nothing about a child, and "type your
name" puts a child's name in a database on the first screen.

**What it costs:** a `class` table, a code door, a new scoping dimension through `list`, `shelf`,
`export` and the access matrix. That is a feature the size of **B4**, and `SONG-MANAGEMENT.md`
§10.6 warns explicitly against inventing half of the teacher inside another piece of work.

### 3.2 A resume slip — a carried credential

The pupil's credential stops living in the browser and starts living **on paper**. The teacher
prints a slip per pupil before the lesson; the pupil types it in once per machine; from then on that
browser is that pupil.

Two versions, and the difference between them is the whole decision.

**3.2a — thin.** The slip carries an ordinary anonymous secret (32 hex). Entering it writes that
value into `sessionStorage`, so `deriveActor` returns the same `a…` id as last week.
**Server change: none.** Privacy page: still true, because the tab's secret still dies with the tab —
durability moved to the human, not to the storage.

❗**And it does not solve the stated problem.** Getting your actor id back does not put your songs in
front of you, because the only "mine" the shelf has is `seen`, and `seen` is a fact about the device
(§1.1). On a new machine you are correctly identified and still looking at the class's list. It buys
attribution in the history panel and a stable presence colour, and that is all.

**3.2b — full.** The slip is minted by the relay, prefixed, stored as a digest with an expiry beside
the existing `session` table, and redeems to a **durable anonymous actor** with its own id prefix. `isNamedActor` at the claim site becomes `isDurableActor`, which is `u…` **or** the
new prefix. Then a pupil owns what they make: it lists under *yours* on any machine, they can delete
it, they can make it private, and the commons in §1.2 stops being the only mode.

**What it costs:** one table (the `session` table's shape, reused), one mint route the teacher hits,
one redeem branch in `actorFrom`, one predicate widened, a slip-entry screen, and the matrix tests
re-run against the third tier. No new *concept* — the concept is S3's, with a different way of
proving you are the same person.

---

## 4 · Recommendation

**Build 3.2b, the full resume slip. Do not build the class code now.**

Four reasons, in order of weight:

1. **It is the only one that answers C1–C3.** The class code answers none of them; the thin slip
   answers none of them either, which §3.2a states plainly rather than hiding. The measured reason
   is the same for both: *the shelf's only notion of "mine" is the device*, so nothing short of a
   durable owner puts a pupil's work in front of them on a machine they have not used.
2. **It reuses S0.5's actual reasoning rather than overturning it.** S0.5 says ownership belongs to
   *"a credential that can come back"* — that is the sentence in `access.ts`, and Google was the
   only credential that could come back at the time. A slip in a pupil's pocket comes back. The
   change is to the *predicate*, not to the rule.
3. **It keeps B6's posture exactly.** A slip is a random number. No name, no email, no consent form,
   nothing that identifies a child to the database — which is the whole reason
   `CIMBALOOP_ANONYMOUS_ONLY` exists.
4. **It leaves B4 whole.** A class code is a teacher feature and should be designed as one, with the
   rest of §10.6's list — hand out a room, see the class's work, take a copy for marking, end the
   session. Built here it would be half a teacher, which is what §10.6 says not to do.

The class code is not rejected on merit; it is a good feature in the wrong file.

---

## 5 · The decision this needed — **answered yes, 2026-08-25**

**May a credential that is durable but anonymous own a song?** — *yes, widen the predicate.*

- **Yes** ⇒ `isNamedActor` at the claim site becomes `isDurableActor`, and the classroom gets
  ownership without accounts. §1.2's commons becomes opt-in rather than universal, and
  §10.7.3's blocked licensing work gains the durable principal it says it lacks.
- **No** ⇒ ownership stays with sign-in, the slip is only 3.2a, and the pilot's answer to C1–C3
  remains "use the same machine". Then B3 should be **closed as won't-fix for the pilot** and the
  device view documented as the answer, rather than left open as work.

There is no third position that is honest, because the shelf has no identity-keyed view except
ownership.

### What answering *yes* costs, so it is chosen with eyes open

- **A slip is a bearer token on paper, in a room of teenagers.** Whoever holds it is that pupil, and
  can delete that pupil's songs. That is the same threat model as the password on a card that school
  computer accounts already use, and it should be said out loud rather than discovered.
- **`freeAnonymouslyOwned` must not eat the new tier.** It clears owners matching
  `ANONYMOUS_OWNER` on every boot (`db.ts:712`) — the migration that fixed S0.5's live defect. A new
  prefix that its regex happens to match would silently disown every pupil's work at the next
  restart. This is a test before it is a line of code.
- **`privacy.html` gains a row**, because a durable credential is a new stored thing and that page
  is checked against the schema by `privacy.test.ts`.

---

## 6 · What was built

| | Where | |
|---|---|---|
| The tier | `apps/server/src/actor.ts` | `RESUMED_ACTOR` (`r` + 16 hex), `isResumedActor`, `deriveResumed`, and **`isDurableActor`** — S0.5's rule written as itself. Still an allow-list of two |
| The dispatch | `session.ts` `actorFrom` | a third arm beside `cs1.` and the bare anonymous secret. **Disjoint by shape**, asserted in `signin.test.ts` in both directions |
| The claim | `http.ts` | `isDurableActor` at the ownership claim and on the invite answer's `durable` flag. ❗**`DELETE /api/me` deliberately still asks `isNamedActor`** — durable is not named, and a resumed actor has no account to delete |
| The codec | `apps/prototype/src/loop/resume.ts` | hex on the wire, **Crockford base32 on paper**: sixteen characters in four groups, folding `I`/`L`→`1` and `O`→`0`, refusing a wrong length |
| The door | `signin.ts` `credential()` | three tiers, in order of the strength of the claim. One reading, as it has been since S3 |
| The seam | `useAccount.ts` | `resumeCode`/`startResume`/`useResume`/`stopResume`, all moving on `generation` — so taking a code re-opens every connection as the person who owns the songs |
| The gesture | `Keep.tsx` + `loop.css` | the header control in classroom mode, and the same body under a divider in the sign-in panel |
| The page | `privacy.html` + `privacy.test.ts` | a section of its own, and six guards tying each promise to the code that makes it true |
| In a browser | `scripts/smoke.mjs` step 8 | takes a code through the real UI and offers it to the **real relay**, asserting the actor comes back as `r…` |

### 6.1 The estimate in §3.2b was wrong, and wrong in the cheap direction

It said *"one table (the `session` table's shape), one mint route the teacher hits, one redeem branch,
one predicate widened"*. **There is no table and no route.** `deriveActor`'s own argument — derivation
rather than registration, for three reasons that are all still true — applies unchanged one tier out:
the id is a pure function of the code, so a slip works against a relay that has never heard of it,
on any process, after any restart. What was actually built is the predicate, the dispatch arm, the
codec, and the panel.

The cost of not having a table is stated rather than discovered: **the relay cannot list slips,
expire them, or revoke a lost one.** All three are teacher concerns and all three are B4.

### 6.2 What the widening also unblocked

`SONG-MANAGEMENT.md` §10.7.3 killed the per-song licensing build with *"irreversibility presupposes a
durable principal, and there is none"* — every project on production has `ownerId: null`, so gating
on `grant` is unreachable and gating on `edit` hands a permanent CC0 to any link-holder. **There is
now a durable principal that does not require Google.** That does not un-kill the build (the
guest-contribution flag is still unbuilt, and §7 still forbids licensing a revision containing
anonymous guest contributions), but the *decisive* objection has moved.

And `access.test.ts`'s end-to-end ownership claim — owed to S3 since August, because nothing existed
that could mint a durable credential in a test — is paid: a resume code needs no account, no network
and no row, so the claim line is earned through the ordinary door instead of seeded through `db`.

---

## 7 · What this does not settle

- **Whether a pupil should be able to make a song private in a classroom.** Ownership grants
  `grant`, and `private` in a lab may be a discipline problem rather than a feature. Buildable
  either way — the matrix already separates `grant` from `delete`.
- **The teacher's view.** Still B4, still undesigned, and a class of pupils who each own their work
  is a *better* starting point for it than a commons.
- **How slips are produced.** A route the teacher hits, a printed sheet, a QR code — a UX question
  that follows the decision above rather than preceding it.
- **§1.2's shelf.** Ownership makes the commons avoidable; it does not by itself change what an
  anonymous visitor sees. That may want the class code after all, in B4.
- **Whether a code is the right thing to hand a nine-year-old.** Sixteen characters is a product key,
  and the argument for it is entropy (`actor.ts`). It has never been typed by a child. That is the
  pilot's to answer, and it is the kind of thing §4 of `SCHOOL.md` says the pilot is *for*.
- **Losing the slip.** There is no recovery and there cannot be one — the same fact as *nothing about
  it is stored on the server*, seen from the other side. A teacher keeping a copy of the class's
  codes is the answer, and that is B4 rather than a mechanism here.
