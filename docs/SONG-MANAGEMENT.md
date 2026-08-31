# Song management

**What a person can do with a song that is not editing it** — find it, name it, copy it, throw it
away, let somebody in, put somebody out, publish it, take it back. Plus the two things asked for
alongside: a page that says what this is, and a way to open a Strudel file.

This is `COLLABORATIVE-SEQUENCER.md` §5's product furniture coming due. `ROADMAP.md` §3.3 pushed it
behind the collaboration spike on the grounds that it was "months of commodity product furniture —
all buildable, none of it validating the product thesis". That was right, and the spike has since
run (R3 built, R4 shipped a relay). What follows is therefore **not a new direction**; it is §5
rebuilt against what R4 actually produced, which differs from what §5 assumed in one load-bearing
way.

---

## 1. The constraint that shapes everything: who an actor is

§5.1 says *"Creating, owning, saving, forking or publishing requires an account."* R4 built the
**anonymous** half deliberately and first (`identity.ts` argues why), and named identity is task #28.

What exists today: a browser holds a 128-bit secret in **`sessionStorage`**, keyed by server origin;
the server derives `actor_id` from it and pins it to the connection. So an actor is **per tab, per
origin, and dies when the tab closes**.

Two consequences, and the first is the reason this document exists rather than a UI ticket:

❗**The permission matrix is built, tested and unusable by a human.** `PUT /api/projects/:id/access`
takes `grants: {actorId: 'editor' | 'viewer'}`. To invite somebody you must learn their actor id —
`a` plus 16 hex characters, which they have no way to see and no reason to send — and the grant you
write against it **stops meaning anything when they close the tab**. `access.test.ts` walks all
**42** cells (7 roles × 6 actions) and every one of them is correct. Nothing on the far side can
reach them.

❗**A link project resembles §5.2's "facilitated guest room" and is NOT one**, and the difference is
the review finding that reshaped this document. §5.2's guest room is defined by its *restrictions*:
the credential is **project-scoped and expiring**, the room is **private**, a guest **cannot rename,
publish, change access or delete**, named members and anonymous guests are **not mixed in one
project**, and a room holding guest contributions **cannot be published or licensed**. A link
visitor today has none of that — the secret is scoped to the **origin**, not the project
(`identity.ts`), it never expires, and `visitor.edit` includes rename because `access.ts` folds
rename into `edit` deliberately.

So the honest statement is narrower: **R4 built anonymous project-scoped participation, which is the
raw material for a guest room and not the thing itself.** What follows therefore builds *member*
invitations, and §10.6 records facilitated guest rooms as a separate, unbuilt design.

### 1.1 Two tiers over one key — #28 comes into scope

**Decision (2026-08-08, user).** Set up a Google project and support sign-in. That answers the
question this document originally left open, and it answers it better than the alternative did — see
§10.1 for the mechanism that is now *not* being built.

The shape is what task #28 already names: **named identity over the same `actor_id` key**. An actor
is derived from one of two credentials, and everything downstream is untouched:

| Tier | Credential | `actor_id` | Lifetime |
|---|---|---|---|
| **anonymous** | a 128-bit secret in `sessionStorage` | `SHA-256("cimbaloop/actor/1:" + secret)` | the tab |
| **named** | a Google ID token | `SHA-256("cimbaloop/google/1:" + sub)` | for ever, on any machine |

Both are 16 hex characters, both are `isActorId`, both key a grant, both flow through `access.ts`
unchanged. **The matrix does not learn that accounts exist**, and neither does `room.ts`, `replica.ts`
or the history panel — which is the whole reason the key is a derived opaque id rather than a foreign
key into a users table.

Three properties this must keep, and they are constraints on the build rather than aspirations:

- ❗**Anonymous does not become second-class, and is still the default.** `identity.ts` argues that a
  mode which collects nothing *avoids* the school data-protection question rather than answering it,
  and that anonymous built second gets defined as "named with the name blanked out". It is built and
  it stays first: **you can open the app, make a song and collaborate on a link without ever seeing a
  sign-in prompt.** Signing in is what you do to *own* something across machines.
- ❗**A separate prefix in the hash, not a shared one.** `"cimbaloop/google/1:"` against
  `"cimbaloop/actor/1:"` so the two spaces cannot collide and neither can be computed from the other.
  Same discipline as `presence.ts` seeding `actorHue` separately from the name — one hash sliced
  twice fails exactly when the tie-break is needed.
- ❗**The ID token is verified server-side, every time, and no session is invented.** Verify
  signature, `iss`, `aud` (our client id) and `exp` against Google's JWKS, then derive. There is no
  session table, no cookie, no refresh flow of our own — the same "derivation beats registration"
  argument `identity.ts` makes for the anonymous tier, which bought no actor table and no second door
  handing out credentials. A token in, an actor out.

❗**A Google ID token lasts about an hour, and "no session" therefore owes three answers the first
draft did not give.** Both reviewers stopped here, correctly: an unstated expiry policy is a design
that will be decided by whatever the code happens to do at 61 minutes.

- **Where it travels.** A field of its own on both doors — `x-cimbaloop-google-id-token` on HTTP and
  `googleIdToken` in the socket handshake — beside the existing perimeter token and anonymous
  `actor`, never overloading either. The header **must** join `ALLOWED_HEADERS`, or it repeats the
  preflight defect verbatim.
- **What happens at expiry, and this is the one that must not be got wrong.** A named actor whose
  token lapses must **not** silently fall back to the anonymous actor: that forks their identity
  mid-session, so `session.ts`'s "was this batch mine" comparison stops matching, their own edits
  flash as somebody else's, their undo stack detaches, and their grants evaporate — four failures
  from one quiet degradation. The connection **refuses and says so**, and the client re-acquires
  before reconnecting.
- **Whether re-acquisition counts as a session.** If silent re-issue proves unreliable and the answer
  becomes a short-lived server-minted proof exchanged for the ID token, **that is a session**, and
  this document must say it chose one rather than keep claiming it did not.

**What the user must do, which I cannot.** Creating the Google Cloud project, the OAuth consent
screen and the Web client is an interactive console flow. What comes back and what I need is the
**client id** (public — it goes in the page), the authorised **JavaScript origins**
(`http://localhost:5173` for development, plus the deployment) and the consent screen's publishing
status. There is deliberately **no client secret** in this design: ID-token sign-in with Google
Identity Services is a public-client flow, and a secret in a browser app is a secret in a browser
app. §11 lists this as the one blocking prerequisite.

---

## 2. What exists, precisely

Worth stating, because roughly half of this work is a **client** for a server that already does the
job, and the other half is genuinely absent.

| | Server | Client |
|---|---|---|
| List, read, write, delete a project | ✅ `http.ts` | ✅ `httpStore.ts`, `Library.tsx` |
| Ownership at creation | ✅ `db.claim` | — never surfaced |
| `visibility: 'link' \| 'private'` | ✅ `db.setVisibility` | ❌ **no UI at all** |
| Grants (`editor`/`viewer`) | ✅ `db.setGrant`, `PUT /access` | ❌ no UI, and unreachable (§1) |
| The matrix | ✅ `access.ts`, 36 cells tested | ❌ nothing reads `GET /access` |
| Export everything / restore | ✅ `/api/export`, `bundle.ts` | ✅ |
| Copy a song | ❌ client-side read-then-`PUT` | ✅ `duplicateProject` |
| Tags, search, folders | ❌ | ❌ |
| Publish / a public tier | ❌ | ❌ |
| Invitations | ❌ | ❌ |
| Open a Strudel file | ❌ | ❌ — and see §7, it is not a small one |
| An about page | ❌ | ❌ |

`Library.tsx` still tells the player their songs are *"Saved in **this browser**, on this machine —
not to an account, and not anywhere you could reach from another computer."* With a server
configured that sentence has been **false since R4**. It is the same class of defect as `config.ts`
documenting a room-sharing claim that did not exist: prose written before a feature, read afterwards
as a description of it.

---

## 3. Part A — Access and sharing

### A1. An invitation is a redeemable capability, not a grant on a name

**Decision.** Inviting somebody mints a **code**. The code carries the project and the role it will
confer. Redeeming it — an act the *invitee's* browser performs, presenting its own actor secret —
is what writes the grant.

```
project_invite(code PK, project_id, role, created_by, created_at,
               expires_at, max_uses, uses, revoked_at)
```

`POST /api/invites/:code` with the actor header → validates (exists, not revoked, not expired, uses
remaining, project still there) → `db.setGrant(projectId, asker, role, now)` → increments `uses` →
answers `{projectId, role}`. The client then navigates to that project.

Why this and not the obvious alternatives:

- **Not grants keyed on an actor id typed in by hand.** §1: nobody can see their own id, and the
  grant dies with the tab. It is the mechanism that exists and it is unusable.
- **Not "the link is the credential", i.e. re-presenting the code on every request.** That makes the
  URL a bearer token with no per-person revocation: a code pasted into a class chat is a permanent
  editor seat for everyone who ever scrolls back, and "disinvite one person" becomes impossible
  without cutting everybody. Redeeming *once* into a per-actor grant is what makes an individual
  revocation meaningful. This is also §5.6's own design — *"a revocable, expiring room capability
  which exchanges for a project-scoped guest credential"*.
- **Not the raw `projectId` in a URL, which is what `link` visibility is today.** §5.6 says
  invitations must not *"rely on a guessable project id"* — and while 64 bits from `getRandomValues`
  is not guessable, the deeper problem is that the id is **not revocable**: it is the song's address
  for ever. A capability you cannot withdraw is not a sharing control, and `link` visibility stays
  only because it is what R4 shipped and what R3's countersign is waiting on.

**Codes are shown once and stored hashed.** `code` in the table is `SHA-256(code)`, the same
treatment `actor.ts` gives a secret, so a stolen database is not a stack of live invitations. The
listing shows label, role, uses and expiry — never the code. Re-sending an invitation is minting a
new one, which is also the correct behaviour: an invitation you cannot re-read is one you cannot
leak twice.

❗**The code must be 128 bits from a CSPRNG, and the entropy is pre-registered rather than left to
whoever writes it.** A digest only protects a code nobody can enumerate — `SHA-256` of a
six-character invite is a rainbow table, and the hashing would read as protection while providing
none. Same source and same width as `identity.ts`'s secret.

**Four things the route owes, which the first draft left to be discovered during S4:**

- **Mint, list and revoke are owner-only**, and `grant` is the permission — the same cell that gates
  `PUT /access`, so there is no second authorisation rule to keep in step.
- **Redemption without an identity is refused.** `asker` may be `null` past the perimeter, and
  `setGrant(projectId, null, …)` would write a grant nobody can ever hold — a row that grants access
  to no one and cannot be revoked by name.
- **Check-use-and-grant is one transaction**, through the writer fence. A conditional increment split
  from the grant write is a `max_uses` that two simultaneous redemptions both pass.
- **One refusal for all of invalid, revoked, expired and exhausted.** Distinguishing them tells a
  stranger which codes are real, which is the existence-oracle argument `access.ts` already makes
  about `403` versus `404`, one door along.

❗**The live code travels in the URL path**, which puts it in server logs and browser history — and
`http.ts` has a standing rule that a secret belongs in a header, never a query. The rule is bent
knowingly here: an invitation *is* a link somebody pastes into a chat, which is the whole delivery
mechanism, and a header-only invitation cannot be sent. What follows from bending it is that the code
is **single-use by default** and short-lived, so a leaked log line is a spent capability.

### A2. Disinvite is two separate acts, and offering only one is the bug

- **Revoke the invitation** — sets `revoked_at`. Nobody *new* can redeem. Everybody already in stays
  in.
- **Revoke the grant** — `PUT /access` with `{grants: {actorId: null}}`, which already works. That
  person, now.

Offering only the first is the failure mode people actually hit ("I revoked the link and they are
still editing"), and offering only the second leaves a live code minting new editors behind you. The
UI shows two lists — **people** and **invitations** — because they are two different things, and
collapsing them into one "shared with" list is what makes the first mistake inevitable.

❗**The revocation gap is the READ side, and the first draft of this section aimed at the wrong
half.** It claimed that refusing an `edit` from a revoked actor was "a real gap to close". It is
already closed and has a regression test: `io.ts` re-reads `db.access` **per command** — its own
comment is *"Re-read per request, never cached on the socket"* — refuses with a readable reason, and
`access.test.ts` proves a revoked grant takes effect on the next command.

What is genuinely open is the **subscription**. `join` puts the socket in a Socket.IO room and
`io.to(projectId).emit(...)` broadcasts every batch to it; **no path in `PUT /access` or
`setVisibility` removes or notifies a socket.** So a revoked viewer — or *everybody*, the moment a
project goes private — keeps receiving the music until they happen to disconnect. Checking outgoing
commands revokes writing, not reading, and reading is the thing "make this private" is about.

**So the work item is live membership invalidation**: after any visibility or grant change, compute
which connected actors have lost `read`, remove them from the room, correct presence, and send them
an explicit reason. The gate is that the removed client must be unable to edit **and must receive no
later batch**, which is what makes §A4's *"going private will remove 2 of them"* true rather than
aspirational.

### A3. Publish is a third visibility, and it needs a role the matrix does not have

**Decision.** `visibility: 'private' | 'link' | 'public'`.

The subtlety is that today a link-holder **may edit** (`visitor.edit = true`, argued in `access.ts`
as the model R4 shipped). Carrying that rule to `public` gives you a song any passer-by can rewrite:
a wiki, not a publication. §5.6 says the opposite in as many words — *"Public: readable and playable
by anyone; editable only by members."*

So a new role:

| Role | read | edit | write | delete | grant | list | discover |
|---|---|---|---|---|---|---|---|
| `audience` — a stranger at a public project | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ | ✅ |

❗**And `list` splits in two.** `visitor.list = true` was a measured decision — turning it off *"is
one line and eight failing tests, which is the right amount of friction for a change that empties
every shelf"*. But if `audience` inherits `list`, **every published song lands on everybody's
shelf**, which destroys the shelf to build the gallery. So:

- `list` — appears on *your* shelf, `GET /api/projects`. Unchanged for every existing role.
- `discover` — appears in the **public gallery**, a different route (`GET /api/public`). New, and
  `audience` is the only role that has it without also having `list`.

A published song still appears on its owner's shelf, because they own it.

❗**"Public" here means *deployment*-public, and calling it anything else would be a lie the gate
could not catch.** `http.ts` checks `CIMBALOOP_TOKEN` **before** any project or listing route, so a
caller without the shared secret never reaches `roleOf` and never meets the `audience` row at all. A
song made public is therefore visible to everyone *past the perimeter* — a class, a workshop, a
deployment — and to nobody on the open internet. §5.6's "readable and playable by anyone" is the
internet-public meaning and is **not** what S2 delivers.

That is the right scope for now (§10.5: D6 parks licensing, and internet-public publication is
exactly where licensing stops being parkable), but it has to be **named**, because the original S2
gate — "a published song must not appear on a stranger's shelf" — passes just as well on a feature
that is unreachable. Internet-public needs a perimeter exception designed on purpose: a route that
resolves the project first, reveals only public ones, and returns the byte-identical missing-project
answer for everything else.

### A4. Making a song private is the one access change that can lock people out

`private` means `roleOf` returns `stranger` for anyone without an explicit grant, and a stranger gets
**404 with the byte-identical body a missing project gets** (`access.ts` — a 403 is an existence
oracle). That is correct and it is also abrupt: people in the room lose it mid-session.

**Decision.** Going private is allowed, is not confirmed by a dialog, and **tells you who it
affects** before you press: *"3 people are in this room. Going private will remove 2 of them —
`zesty otter`, `brave heron` — who have no invitation."* Then the two revocations happen as one act
and the room says so. A confirmation dialog is the wrong tool (`Library.tsx` argues this for delete:
the app has exactly one confirmation and it is for the one unrecoverable act); naming the
consequence before the press is the right one.

❗**An unowned project can never go private**, and this needs no new check: `custodian` — the role
everybody holds over a project with `ownerId: null` — already has `grant: false`, so `refuse('grant')`
answers 403. `access.ts` records that a second guard for this was written, found unreachable and
deleted. Do not re-add it.

### A5. 🛑 Ownership is claimed by a credential that dies with the tab, and that is a live defect

**The first draft of this section said every song on the deployment is unowned. That is false, and
measuring it is what turned this from a plan into a bug report.** Both reviewers found it
independently; the database settles it.

The chain is three hops and every one of them is deliberate in isolation:

1. `App.tsx` builds the store with `actor: actorSecret(server.url)`, and `httpStore` sends the actor
   header on **every** request — correct, and argued: a shelf fetched without an identity would be
   missing everything you own privately.
2. `http.ts` claims ownership when a `PUT` creates a project and the asker is identified. An
   *anonymous* secret derives a perfectly good asker, so **an anonymous tab becomes an owner**.
3. `identity.ts` keeps that secret in `sessionStorage`, which **dies with the tab**.

So the owner of every server-created song is an actor that ceases to exist when its tab closes. And
because `ownerId !== null`, `roleOf` no longer returns `custodian` for anybody else — it returns
`visitor`, and `visitor.delete` and `visitor.grant` are both false.

**Measured, not inferred** — the development database, one song, created in a browser this morning:

```
project_id        name         owner_id           visibility
g327d83f42b08b547 first beat   aec92cf0ef3e586e5  link
```

That tab is closed. `aec92cf0ef3e586e5` can never present itself again. **The song is permanently
undeletable and ungrantable by every human alive** — precisely the "shelf filling up with songs
nobody can remove" failure the `custodian` row was written to prevent, arriving through the door
`custodian` does not cover.

❗**And S1 as originally ordered would have made it destructive.** The `link`/`private` toggle is the
one control an anonymous owner *can* still reach. Flip it, close the tab, and `roleOf` returns
`stranger` for everybody for ever — 404, byte-identical to a missing project, with the song behind
it. A one-way door with somebody's work on the far side, shipped as a feature.

**Decision: an anonymous actor does not become an owner.** `http.ts` claims only for a *named*
credential (§1.1), so until sign-in exists every server song is `ownerId: null` — which is what this
document originally *assumed*, and is a true description of a deployment with no accounts. Three
consequences worth stating:

- **`custodian` comes back**, so every existing song is deletable and manageable by anybody past the
  perimeter. That is the status quo R4 shipped and the row was written for.
- **Private and publish need sign-in**, and this is the honest version of §1.1's promise rather than
  a breach of it: anonymous keeps everything it can actually *keep*, and the two controls that
  require an owner who exists tomorrow are the two that require an account. Offering them to a
  credential that expires tonight is the second-class treatment, not withholding them.
- **A one-time migration clears the existing owners.** Every `owner_id` in the database today is an
  anonymous derivation — no other kind exists yet — so setting them all to `NULL` restores
  `custodian` to every orphan, including `first beat`. It is safe precisely because accounts do not
  exist: there is no real owner to demote.

**Still refused: first-identified-writer claiming.** `access.ts` rejected it because it is *"a way
for anyone holding a link to lock out everyone else who holds the same link"*, and a signed-in actor
claiming an unowned project is that same door with a durable credential behind it. To own a song you
did not create, **copy it** (§5): the copy is yours, the original stays the commons.

---

## 4. Part B — Organising what is on the server

### B1. Tags, not folders — and the reason is §1

§5.4 puts folders on the **user** (*"Each member can file the same shared project differently"*).
That is the right design and it needs a durable user, which is #28. §5.5 puts tags on the
**project**, editable by editors — which needs only a project.

**Decision.** Ship tags now, folders with accounts. `project_tag(project_id, tag, display)`,
normalised for matching (lower-cased, trimmed, internal whitespace collapsed) with the display
spelling preserved, exactly as §5.5 asks.

A tag is an edit to the project, so it takes the `edit` permission, and — importantly — it is **not**
a `SongCommand`. Tags are library metadata, not part of the document: putting them in `Song` would
send a filing decision through the collaborative authority, into everybody's undo stack, and into
the exported bundle where it would be re-imported as somebody else's filing.

### B2. The shelf groups by role — which costs one field the route does not currently send

✅ **Rendered in a browser 2026-08-25**, for the first time since it was built — `smoke.mjs` step 6,
against a live relay. The heading and the count are real (*Everyone's 58* over 58 rows for an
anonymous caller) and nothing threw. ❗**The step had to switch to *everything here* first**: the
groups only exist in the server view, because `groupShelf` returns `null` without the relay's
per-row detail and the device view has none, on purpose. A check that read the default view read a
flat list and called the feature missing — the harness blaming the app for its own starting
position, which is the same defect as step 5's disabled select one surface along.

❗**Corrected: `GET /api/projects` does *not* return the role.** It uses `roleOf` only to **filter**,
then sends bare `SongSummary` rows — `projectId`, `name`, `createdAt`, `updatedAt`, `bytes` — and
`httpStore.list` reconstructs exactly those five and drops anything else. So "no new data" was
wrong in both directions: the server does not send it and the client would discard it.

The fix is a **server-specific listing shape**, not a widening of `SongSummary`. `ProjectStore` is
R1's five-method contract kept by four implementations, three of which have no notion of an actor —
putting a role on the shared summary would oblige a map and IndexedDB to invent one. So the relay
answers its own richer row (role, visibility, tags) on its own route, exactly as `serverHistory` and
`serverAccess` are the relay's surfaces rather than contract methods. The gate must exercise all
three groups *and* prove the adapter did not shape the role away — the failure this correction is
about is a field that arrives and is silently dropped.

With that, the shelf groups:

- **Yours** — `owner`
- **Shared with you** — `editor`, `viewer` (and it says which)
- **Everyone's** — `custodian`, `visitor`

with the open song marked in place, as now.

### B3. Search and sort

Client-side over the listing: substring on name, any-one-tag filter (§5.5's stated initial scope),
sort by recent / name / size. `GET /api/projects` is already a full listing, so this is free until a
shelf is big enough to page — at which point it becomes a server concern, and that is a measurement,
not a guess. **A cap that truncates silently is refused**: the list says what it dropped, which is
the `MAX_BUNDLE`/`truncated` rule from `/api/export` applied one surface over.

---

## 5. Part C — Copy, and why it belongs on the server

❗**This section originally gave two reasons for a server-side copy and both were false.** They are
recorded because the correction is the useful part: *a defect you reason your way to is not a defect
you measured*, and both claimed failures dissolve on reading the call path.

- Claimed: *"it cannot copy a song that is live in a room — refused 409 by `writeUnlessLive`"*.
  **Wrong.** `duplicateProject` mints a **fresh** `projectId` and the `PUT` goes to *that*, which is
  never live. The 409 fires only on a write to the live project's own id, which this path never
  performs.
- Claimed: *"it needs `write` where it should need `read`"*. **Wrong.** The write lands on an id that
  does not exist, so `access` is `null` and the role is computed from `OPEN_ACCESS` — `custodian`,
  which may write. A reader with no rights over the source can already copy it.

**What survives is much smaller**, and S6 is demoted accordingly: the client path copies the song it
has **in memory**, so copying a row you have not opened is a read *then* a write — two document
transfers for one gesture — and ownership of the copy is a second round trip rather than part of the
same act. That is a convenience and an atomicity argument, not a correctness one.

**Decision: keep the route, drop the urgency.** `POST /api/projects/:id/copy` requires `read` on the
source, reads through `store.read` (never `db.heads()` — the head is a checkpoint and can be a second
behind; the restore drill found exactly that defect in the shelf), mints a new id, claims ownership
for the copier **if they are named**, copies **no** grants, invitations, tags or history, and answers
the new summary. It is worth having once §A5's copy-to-own path is the documented answer to
ownership, because that makes it a route people take rather than an optimisation.

- **No grants**, because a copy is a new document and inheriting a roster silently re-shares it.
- **No history**, because the log is a record of what happened to *that* project. §6.2's revision
  model has forks beginning *"from an immutable source revision, never from a moving project head"* —
  which this is not, and that difference is why this route is called `copy` and not `fork`. Naming it
  `fork` would claim ancestry the data does not carry.

The client keeps `duplicateProject` unchanged for the offline/IndexedDB store, so the two adapters
still keep one contract.

---

## 6. Part D — The about page

**Decision.** A `Modal`, like `Info.tsx`, reached from a persistent `about` control; not a route.
`main.tsx` mounts one app and `config.ts` already owns the query string; adding a router to hold one
page of prose is furniture for its own sake.

What it must contain, and the middle one is the reason it is not just a credits screen:

1. **What this is** — a sequencer you build loops in, together, in a browser.
2. ❗**What is stored, and where, and who can reach it.** The audience is schools. It must say: this
   browser keeps your work locally; with a server configured it is also on that server; **a link to a
   song is permission to open and edit it**; anonymous means no account, no name, nothing that
   outlives the tab; the assigned name is generated, not chosen. This is the sentence `Library.tsx`
   currently gets wrong, in the place where getting it wrong matters.
3. **Credit** — built on [Strudel](https://strudel.cc), AGPL-3.0-or-later, with a link. Sample packs
   credited to their sources.
4. **Version** — the build, so a bug report can name one.

❗**Not a marketing page, and this is a scope rule rather than taste.** The guardrail is *"do not show
the studio to the Strudel community during the PoC"* — outside contributions are the one irreversible
act. So: no invitation to share, no "tell your friends", no social links. Crediting Strudel is
correct and required; advertising to its community is the thing being avoided.

---

## 7. Part E — Opening a Strudel file, which is not a small feature

### The problem, stated honestly

**A `Song` is a fixed-step grid. Strudel is a programming language.** A `Song` has tracks with one
voice each, parts of *N* equal cells, cells that are hits or scale degrees, and a whitelisted mixer.
A `.strudel` file can contain arbitrary JavaScript, signals, lambdas, polymeter, `jux`, hydra
visuals and — per `CLAUDE.md` — Mondo, a second language entirely.

The tempting build is a best-effort importer. **It is the wrong build**, and D12/P7 already say so
for the level importer: *outside the representable subset is refused, not opaque-but-executable*. An
importer that "mostly works" hands back a song that plays **differently from the file it came from**,
silently, and the player has no way to see the difference — which is the exact failure the `.scale()`
multi-word bug took months to surface.

### What actually exists

Less than it looks. Spike C proved **acorn parses 100% of the corpus as JavaScript** — but that is
the *parser*, not an importer. `build.ts` is a set of IR **constructors**; there is no
`source → Doc` function anywhere, because that was Phase 1's job and Phase 1 was never built. And
even a working `source → Doc` is only half: `Doc → Song` is a second, narrower reduction with no
code and no design.

### Decision: three tiers, and ship the first

- **Tier 1 — a file this editor wrote.** `songText` emits `setcps(...)` plus one `$: arrange(...)`
  per track. A reader for exactly that shape is small, testable against every preset by round-trip,
  and is genuinely useful: it makes the source panel a **format**, so a song can live in a git repo
  or a gist. **This is the deliverable.**
- **Tier 2 — a grid-shaped subset of real Strudel.** Top-level `$:`/`stack` layers whose source is
  `s("…")` or `n("…").scale(…)` over a mini *sequence*, with a whitelist of tail ops that map onto
  `Track` fields. **Gated on a measurement, not on an opinion**: how many of the 31 vendored tunes
  are actually grid-shaped? The precedent is `sound-census.mjs`, and the house rule is that a
  threshold is pre-registered before it is measured (D9 exists because a count was set at 25 and came
  in at 8–12). **Pre-registered: if fewer than 8 of 31 tunes import to a hap-identical song, tier 2
  is not built** — below that it is a feature that works on files nobody has.
- **Tier 3 — everything else.** **Refused, naming the construct and the line.** *"Line 4 uses `jux`,
  which this editor cannot represent as a grid."* Never a partial import.

❗**Verified against the pattern, not by eye — and the oracle needs stating precisely, because the
obvious phrasing describes something D12 forbids.** `exact` does not take source and does not take a
`Doc`: it takes **two already-evaluated patterns**, a rational window and an injected clock, and it
compares discrete haps *and* sampled continuous signals. So "hap-identical to the original source"
is the wrong sentence twice over — it understates what `exact` compares, and evaluating an uploaded
file to get one side of the comparison would mean **executing untrusted JavaScript**.

The gate that is actually runnable, and it never evaluates anything a stranger sent:

> `preset → songText → import → Song`, then compare `songDoc(preset)` against `songDoc(imported)`
> through `exact`. Both sides are **our own** documents, evaluated through `evalDoc`, which is
> D12's whitelisted path. The uploaded file is only ever *parsed*.

Tier 2's measurement is the same shape one step out: reference patterns for the corpus come from the
**existing hardened development harness** on the pinned corpus, which is the one place raw
evaluation is already allowed, and never from the product.

❗**And the tier-2 threshold cannot gate the build, which is how it was first written.** "Fewer than
8 of 31 import hap-identically, so do not build it" is unmeasurable until the importer exists — the
measurement *is* the build. D9's precedent worked because a corpus count is a static question. So it
splits: a **static grid-shape census** over the corpus (an AST classifier, the `sound-census.mjs`
shape) is the pre-registered gate on *building*, and hap-identity is the gate on *shipping*. The
denominator is **27, not 31** — only 27 tunes are runnable, which the period histogram already
established.

❗The imported song goes through **`readSong`/`checkSong`**, the same door a stored file comes
through. A `.strudel` file from a stranger is untrusted input, and D12 is not suspended because the
bytes look like music.

---

## 8. Schema

```sql
CREATE TABLE IF NOT EXISTS project_invite (
  code       TEXT PRIMARY KEY,          -- SHA-256 of the code shown to the inviter, never the code
  project_id TEXT NOT NULL REFERENCES project_head(project_id) ON DELETE CASCADE,
  role       TEXT NOT NULL,             -- 'editor' | 'viewer'
  created_by TEXT NOT NULL,             -- only an owner may mint, and an owner is by definition named
  created_at TEXT NOT NULL,
  expires_at TEXT,                      -- NULL = no expiry
  max_uses   INTEGER NOT NULL,
  uses       INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  label      TEXT                       -- 'group B' — what the inviter calls it in the list
);

CREATE TABLE IF NOT EXISTS project_tag (
  project_id TEXT NOT NULL REFERENCES project_head(project_id) ON DELETE CASCADE,
  tag        TEXT NOT NULL,             -- normalised, the matching key
  display    TEXT NOT NULL,             -- as typed
  PRIMARY KEY (project_id, tag)
);
```

❗**`ON DELETE CASCADE` on both, and §10.2 was asking a question a `grep` answers.** `project_grant`
already declares `REFERENCES project_head(project_id) ON DELETE CASCADE` under `PRAGMA
foreign_keys = ON`, so grants die with their project. The draft left that "open" for the existing
table while omitting the foreign key from the two tables it was itself adding — the wrong way round
in both directions. For invitations it is not merely tidiness: **a surviving invite row is a live
capability**, so an id that came back would come back with its old invitations still redeemable.

❗**`created_by` is `NOT NULL`.** Only an owner may mint an invitation, and after §A5 an owner is by
definition a named actor — so the nullable column was modelling a state that cannot occur, which is
the kind of "just in case" that later reads as a case somebody must handle.

❗**Both are new tables and `visibility` gains a third *value*, not a column** — deliberately, because
`db.ts` states that `CREATE TABLE IF NOT EXISTS` **is not a migration**: it does nothing to a table
that already exists. Adding tables and widening a `TEXT` field's accepted values are the two changes
that need no migration path. Anything in this plan that would have needed an `ALTER` was designed out
for that reason, and a future addition that cannot be must bring a real migration with it.

❗**Every write here goes through the same `run` fence as every other `Db` method**, or `lock.test.ts`
fails by name — it enumerates the `Db` interface at runtime and requires each method to throw when
fenced or be declared a reader. That guard exists precisely so that methods added later cannot skip
it.

---

## 9. Build order

Each step ships on its own and leaves the app working. Gates are what must be true before the next
one starts.

| | Work | Gate |
|---|---|---|
| **S0** | **The about page**, and fixing `Library.tsx`'s false storage sentence | ▸ **BUILT 2026-08-08.** No schema, no server. Ships first because it is the one item that is pure correction. |
| **S0.5** | 🛑 **Stop anonymous actors becoming owners** (§A5), and the migration that frees the orphans already in the database | ▸ **BUILT.** `http.ts` asks `isNamedActor`; `db.ts`'s `freeAnonymouslyOwned` clears the orphans; `ownership.test.ts` pins the predicate. |
| **S1** | **The access panel over what exists** — read `GET /access`, show role and owner, list and revoke grants. The `link`/`private` toggle is **disabled without an owner**, which after S0.5 means without sign-in | ▸ **BUILT 2026-08-08.** `Access.tsx` (`useAccess` + `AccessPanel`), behind **access** in the room chip. Gate met: every control is enabled from the server's `can`, guarded by a source scan with a negative control (`access.test.ts`). ❗The `whyNot` wording had to say more than the gate asked — ownership is claimed **at creation and never later**, so *"sign in to change this"* would send somebody to a button that cannot help them. It names §A5's copy-to-own route instead. ✅ **Rendered in a browser 2026-08-25** — `smoke.mjs` step 6, ~~never opened in a browser~~: the panel opens, names the caller's role and states what a link means in words, with no exception and no `console.error`. ❗**Visitor path only** — the owner half needs a real Google credential, so it stays a human gate. |
| **S2** | **`public` + `audience` + the `list`/`discover` split** + the gallery, **deployment-public only** | `access.test.ts` walks all **56** cells of the widened matrix (8 roles × 7 actions), enumerated independently rather than read off `MATRIX`. A published song must **not** appear on a stranger's shelf, and the gate must say out loud that an unauthenticated browser reaches nothing, so "public" is not mistaken for internet-public. |
| **S2.5** | 🛑 **Live membership invalidation** (§A2) — a revoked reader stops receiving broadcasts | ▸ **BUILT 2026-08-08, ahead of S2**, because the gate said out loud that without it S1 ships a label. `io.ts`'s `reappraise` + `HttpOptions.onAccessChanged`; `eviction.test.ts` proves both halves, with the negative half barriered on the victim's **own** round trip rather than on a timer. Three controls run: no notify, no notice, remove-everybody. |
| **S3** | **Google sign-in** (§1.1) — ID-token verification, the named `actor_id`, sign in / sign out, and the account chip. **Anonymous stays the default.** | Signing in on two machines yields the **same** `actor_id`; signing out returns you to an anonymous one. A song owned while signed in is still yours from the other machine. |
| **S4** | **Invitations** — table, mint, redeem, revoke, the two lists (people, invitations) | ▸ **BUILT 2026-08-10** as `UI-PLAN.md`'s U7. `invites.ts` (codes, shaping, one refusal), `project_invite`, four routes, `/i/:code`, and the panel's second list. Gate met: **22/22 across four real browsers**, both tiers — a named redeemer still has the song after its browser is killed and replaced, an anonymous one is **told** *"you are in for this session"* in the first frame of the song. Five negative controls run. ❗The one thing the row asked for that is *not* here: nothing distinguishes a spent invitation from a withdrawn one to the person holding it, deliberately. |
| **S5** | **Tags, search, ~~grouping by role~~** | **Grouping by role is BUILT 2026-08-08** — `GET /api/shelf` is the relay's own richer row and `groupShelf` is the rule, so §B2's correction is discharged: the gate exercises all three groups end to end and both halves of "the field was dropped" were run as controls. Tags and search remain. |
| **S6** | **Server-side copy** | Copying a song that is live in a room works — the case the client path cannot do. |
| **S7** | **Strudel import tier 1**, verified by `exact` | Every preset round-trips hap-identically. Then measure for tier 2 against the pre-registered threshold. |

❗**S3 is placed before S4 and that ordering is load-bearing.** Invitations built first would have to
answer §10.1 with the `localStorage` promotion, and once that ships people depend on it — so the
mechanism §10.1 rejects would arrive anyway, as a migration rather than a decision. Accounts first
means an invitation has a durable thing to grant to on the day it is written.

❗**S1 and S2 do not need accounts and must not start needing them.** They are shippable against the
anonymous tier alone, which is what keeps §1.1's first property honest: if the access panel is
unusable without signing in, anonymous has become second-class regardless of what the docs say.

## 10a. Prerequisite: the Google project

Blocking S3 and nothing else. It is an interactive console flow, so it is the user's to do:

1. A **Google Cloud project** (an existing one is fine).
2. ❗**A hosted privacy-policy page, at a stable URL on a domain you control** — and this is the part
   the first draft got wrong. It claimed §6's about page would serve as the privacy policy. **It
   cannot**: Google requires a reachable web page at a submittable address, linked from the app's
   home page, and an in-product modal has no URL. The *text* is still shared — §6's "what is stored
   and who can reach it" is written once and the modal links to the hosted copy — but a page has to
   exist. **This is a deployment prerequisite, not a code one, and it blocks the console flow rather
   than S3's implementation.**
3. **OAuth consent screen** — External, with the app name, support email and that privacy-policy URL.
4. An **OAuth 2.0 Client ID** of type *Web application*, with authorised JavaScript origins
   `http://localhost:5173` (development) and the deployment origin.
5. Hand me the **client id**. It is public and belongs in the page — there is **no client secret in
   this design** (§1.1), and if the flow ever seems to need one, that is a sign it has drifted to a
   server-side code exchange, which is a different design and wants a decision.

❗**Verification is against Google's JWKS at runtime, not against a pasted key.** Google rotates
signing keys; a pinned key is an outage with a date on it.

---

## 10. Open decisions this document does not close

### 10.1 ▸ CLOSED — how an invitation outlives the tab that accepted it

**The problem.** A grant is keyed on an actor id that lives in `sessionStorage` and dies with the
tab. So an invitation redeemed on Monday is worthless on Tuesday, and the invitee's second visit is
as a `stranger` — 404, because the project is private. **An invitation that expires when you close
the tab is not an invitation.**

**What was proposed and is now rejected.** Redeeming would promote that origin's secret from
`sessionStorage` to `localStorage`, making the anonymous identity durable as a side effect of
following a link. It is rejected on the decision in §1.1: it weakens the strongest privacy claim the
project makes, through a path people follow without reading, and it is a **second durable-identity
mechanism that accounts then supersede** — the "two implementations of the same semantics" trap
`rational.ts` records, with the twist that this one would have shipped a tracking key to get there.

**Settled: sign in, or accept a session-scoped seat.** A grant to a *named* actor is durable because
the credential is. A grant to an anonymous actor is honest and session-scoped, which is exactly right
for §5.2's guest room — a class that shares a link for one lesson wants nothing to outlive it. So
the invitation flow **says which one you are getting**, at the moment of redeeming, and that sentence
is the feature: *"You are in for this session. Sign in to keep access after you close this tab."*

❗The one thing that must not be built is a silent middle: an anonymous grant that *looks* durable.
That is the failure mode this whole section exists to avoid.

### 10.1a ▸ CLOSED — a signed-in actor has a name, and deleting the account is a control

**Settled 2026-08-19 as D24**, and settled late: S3 shipped storing `email`, `name` and `picture`,
so the answer below was chosen by implementation before it was chosen by anybody. The paragraphs
that follow are kept as written, because the price they name is real and D24 is what pays it — the
deletion path, which `privacy.html` had been promising since 2026-08-12 with nothing behind it.

The original question, unedited:

Not decided, and it is the sharpest question S3 raises. Everything in §1.1 works with the `sub` and
nothing else — no table, no PII, no deletion policy. But an invitation is addressed to a person, and
the two surfaces that make collaboration legible (`presence.ts`'s assigned name, the history panel's
attribution) would still say `zesty otter` for somebody who has signed in with their real name. **A
roster you cannot read defeats the point of inviting by name.**

Storing `actor_profile(actor_id, display_name)` on sign-in is four lines and is the first PII in the
system. It brings a deletion path (§5.1: *"Account deletion needs an explicit policy"*), a
moderation surface that `presence.ts` deliberately does not have — *"an assigned name is the whole
moderation surface, and it is a pure function of the id"* — and a column somebody has to review.

The middle option worth weighing: store nothing, and let the **inviter label the seat** (`label` is
already in `project_invite` for the invitation; the same could name the grant). Then the roster reads
"group B — accepted", which is what a teacher actually wants, with no name from Google touching the
database. Decide before S3 ships, not after.

### 10.2 ▸ CLOSED — grants cascade, and so must the new tables

Answered by reading rather than reasoning: `project_grant` declares `ON DELETE CASCADE` and foreign
keys are on. §8 now matches it. The draft's "presumably already has this question" is the shape of
error worth remembering — **a guess where a `grep` settles it**, left standing next to two new tables
that were missing the very constraint the guess was about.

### 10.2a ▸ CLOSED — the allow-list is one exported constant, and the preflight is asked per method

**Discharged 2026-08-31, in two steps three weeks apart.** The header itself was fixed on 2026-08-09
by `8ebf144`, which added `POST` to a bare literal; `http.ts` has answered
`access-control-allow-methods: GET, POST, PUT, DELETE, OPTIONS` ever since. What was still owed on
2026-08-31 was the *guard* — a fix inside a literal is one edit away from silently coming undone —
and both halves of the ask below are now built:

- **One place.** `apps/server/src/http.ts` exports `ALLOWED_METHODS`, and `corsHeaders` builds the
  header as `ALLOWED_METHODS.join(', ')` — so the advertised value cannot drift from the constant.
- **Asked per method.** `apps/server/src/cors.test.ts` `describe('the preflight advertises exactly
  the methods this API routes')` reads every `req.method === '…'` comparison out of `http.ts`'s
  source — 18 sites on 2026-08-31 — and requires **set equality in both directions** against a live
  preflight: routed-but-unadvertised is a browser refusing before it sends, advertised-but-unrouted
  is the server promising a verb that answers `405`. A second test runs a real preflight **per routed
  method by name**, a third pins `PATCH` as neither routed nor advertised, and both scans carry a
  negative control, so a regex that has stopped matching fails rather than passing vacuously. Nine
  tests, green on 2026-08-31.

❗**One of the two routes named below was never built, so the allow-list was never at risk from it.**
There is no `POST /api/projects/:id/copy` in `http.ts`: `handle`'s project matcher is
`/^\/api\/projects\/([^/]+)(\/history|\/access|\/invites(?:\/[^/]+)?)?$/`, with no `/copy` arm.
That is §5 working as written — *"keep the route, drop the urgency"* — and the `/copy` that does
exist is a **client** address, `/s/:id/copy`, whose button calls `duplicateProject` in the browser
and writes the result as an ordinary new project over the same `PUT`. The mechanism is worth naming:
this paragraph treated a route the same document had deliberately deferred as a route about to ship,
because the two claims sit in different sections and only one of them was ever checked against
`http.ts`. The four `POST`s the server does answer are `/api/signin`, `/api/signout`,
`/api/projects/:id/invites` and `/api/invites/:code`.

The original question, with the header corrected to the value that ships:

`http.ts` answers `access-control-allow-methods: GET, POST, PUT, DELETE, OPTIONS` — the value as
first written here was ~~`GET, PUT, DELETE, OPTIONS`~~, and that was true until `8ebf144`. Both new
routes (`/api/invites/:code`, ~~`/api/projects/:id/copy`~~) are `POST`, every request in the
development configuration is preflighted because of the actor header, and
**Node's `fetch` does not implement CORS** — so the entire server suite would stay green while the
browser refused every call and `httpStore` reported *"the server is not answering"*. That is the
exact defect fixed this morning, re-arriving through the method axis instead of the header axis.

`cors.test.ts` already asks the preflight question per **header**; it must be extended to ask per
**method**, and the allow-list built from one place, so the next route added fails by name.

### 10.6 ❗Facilitated guest rooms are a separate design, and this document does not contain one

§1 originally claimed R4 had already built §5.2's guest room. It has not (§1). Building one means an
explicit participation mode on the project, **project-scoped** expiring credentials rather than
origin-scoped ones, a guest action set that withholds rename, and a durable "this project contains
guest contributions" flag that blocks publication and licensing. None of that is in the six steps
below, and inventing half of it inside the invitation work would produce exactly the mixed
durable-member/ephemeral-guest state §5.2 excludes. **Invitations here are member invitations.**

### 10.3 Whether the gallery needs pagination on day one

It needs it eventually and does not need it at six songs. Measure before building — but the listing
must report what it truncated from the first version, because a silently capped gallery reads as a
complete one.

### 10.4 Revisions and named checkpoints (§6.2) are not in this plan

Publishing here publishes a **moving head**, not an immutable revision, and §6.2 asks for the
opposite. That is a real gap and it is deferred deliberately: revisions are their own body of work
and none of the six steps above needs them. What must not happen is calling this `fork` and implying
the ancestry (§5).

### 10.5 Licensing on publication (§7) is out of scope, per D6

§7 specifies Creative Commons choice at publication and it is a genuine obligation for a public
gallery. D6 parks licensing for the PoC and the repo is private. Publishing to a gallery **on a
private deployment** is inside that parking; publishing to the internet is not, and this document is
where that boundary is recorded.

❗**Superseded in its premise by §10.7, which is left below rather than edited into this paragraph.**
The boundary above is drawn at "the deployment is private". It no longer is.

### 10.7 ❗Licence on a song — designed on paper, refused for building, and the reason is `custodian`

Asked for directly by the owner (2026-08-08): *"change licence — can't ever go back if they've once
set a permissive licence."* Three independent analyses were run and they agree on more than they
disagree on. This section records the agreement, the one open fork, and the decision that is **not
this document's to make**.

#### 10.7.1 The premise of §10.5 has lapsed, and nothing had recorded it

D6 parks licensing on the stated ground that *"AGPL obligations attach to distribution or network
interaction, so a private PoC incurs none"*. `cimbaloop.com` is live, and `DEPLOY.md` §9.1 measures
the perimeter token **inlined in clear in the shipped bundle** — so the gate filters crawlers and not
people, and the deployment is public in fact whatever the repo's visibility says. `ROADMAP.md`
already says the licence question *"is no longer D6's to park"*, but only for the server-links-AGPL
limb; nobody had carried that across to user songs.

🛑 **Un-parking D6 is the owner's decision and is deliberately not taken here.** `DECISIONS.md` is
append-only, so it is a new entry rather than an edit, and it has to state what is being opened
(**user songs only** — not the app, not the samples), what stays parked, and the gate that decides
whether the feature ships. Writing that entry off the back of three agent analyses would repeat
exactly the failure `DEPLOY.md` §7.1 records: something flagged as the owner's call, and then made.

#### 10.7.2 What all three agree on

- **Not a field on `Song`.** Three separate reasons, any one sufficient: it would travel through
  `SongCommand` into everyone's **undo stack**, so ctrl+Z would un-licence — a contradiction in an
  irreversible field; it lands inside `SCHEMA_VERSION`, so a tightened `checkSong` makes saved songs
  unopenable via `loadSong`, i.e. the autosave, i.e. the starter beat over somebody's work (the
  recorded `key`/mode defect, exactly); and `PUT /api/projects/:id` needs only `write`, which
  `editor`, `visitor` and `custodian` all hold — so a licence inside the document is settable by
  anyone with a link. `db.ts` already states the general rule: *if access lived inside it, granting
  yourself ownership would be an edit.*
- **Owner-only**, on the project row, beside `owner_id`/`visibility`.
- **A copy must carry provenance or the field is theatre.** §5's `copy` deliberately carries no
  grants, no history and no ancestry — which is precisely the carrier a CC BY attribution chain
  needs, so the copy button is currently a tool for stripping attribution. Note there are **two**
  copy implementations (client `duplicateProject`, the planned server route): the two-implementations
  trap, on a field whose entire value is that it cannot drift.
- **The guest-contribution flag (§10.6) is a precondition, not a companion.** §7 forbids licensing a
  revision containing anonymous guest contributions, and that flag is unbuilt — so the rule would
  ship with no enforcement anywhere.

#### 10.7.3 🛑 Irreversibility presupposes a durable principal, and there is none

The decisive finding, and it kills the build rather than the design. S0.5 freed every anonymously
owned project, so **every project on production has `ownerId: null`** and `roleOf` returns
`custodian`. There is no third option:

- gate the licence on `grant` and it is **unreachable by every human alive**, because `custodian`
  withholds `grant` by design;
- gate it on `edit` and **any anonymous link-holder can permanently CC0 a song they did not write**,
  with no owner to appeal to and, by construction, no way back.

An irreversible control handed to a commons role is a griefing primitive. So the ordering is forced:
**S3 first**, then the guest flag, then licensing — and `DEPLOY.md` §8's S8 row should read
`S3 + guest-contribution flag`, not `S3` alone.

#### 10.7.4 The open fork: is a licence a value or a log?

The two design analyses disagree, and the disagreement is real rather than cosmetic.

- **A monotone set.** A grant is append-only *by law*: everyone who received the song under CC BY
  keeps it. So the honest structure is "which licences has this ever been offered under" plus a
  pointer to what is offered now — `project_license_grant(project_id, license, at_sequence, …)`,
  where `withdrawn_at` stops an *offer* and ends no *grant*. Consequence that inverts the owner's
  fear: adding a second licence **widens** the union rather than narrowing it, so a readout saying
  "current licence: CC BY-NC" is lying in the opposite direction from the one people worry about.
- **A column plus a one-way lattice.** A single value on `project_head`, with a hand-written
  `PERMITS` table admitting only widening moves (`by-nc-sa → by-nc`, `→ by`, `→ cc0`) and never a
  return. Simpler, and it keeps `NULL` (*nothing stated*) distinct from `'none'` (*explicitly all
  rights reserved*) — the neutral-value-versus-no-value rule, on the surface where conflating them
  becomes a claim about somebody's rights.

Not resolved here. The set is more honest about what a grant *is*; the lattice is far less machinery
and is the only one of the two that has an obvious UI. Both need the antisymmetry property test —
never both `mayRelicense(a,b)` and `mayRelicense(b,a)` — since that assertion is what makes
"irreversible" true rather than merely declared.

#### 10.7.5 🛑 The disclaimer is the feature, not the copy around it

A stored `Song` is structure plus three human labels and one charset-restricted sound token: no
Strudel source, no mini-notation and no corpus text can be stored, because the schema has nowhere to
put them and no importer exists. **So a song is data and licensing one does not touch AGPL** —
verified by tracing `song.ts`/`storage.ts`, not assumed.

But a song's audible identity is `bd`, `hh:1`, `cr`, and `DECISIONS.md` records those banks as
`license: null`, sampling classic commercial drum machines. **CC0 on a song offers rights to a grid
of integers while the thing anyone actually hears is unlicensed.** `COLLABORATIVE-SEQUENCER.md`
already says a licence *"does not relicense third-party samples, instruments or the Cimbaloop
application"* — the point here is that this cannot be a footnote under the picker. It is the most
load-bearing sentence in the feature.

#### 10.7.6 What to do, in order

1. The `DECISIONS.md` entry repairing D6's premise — **owner's call, not taken here**.
2. Finish S3, then build the guest-contribution flag.
3. First licence increment is **display-only, on an owned song, still fully reversible.**
   Irreversibility is a separate and later decision, because a one-way door is the last thing to add
   and the first thing to regret.

❗One live commitment constrains all of the above: `privacy.html` **already publishes** that
*"published songs can carry your name and a licence you choose"*. That page is on the internet now,
so this design honours an existing promise rather than choosing whether to make one.
