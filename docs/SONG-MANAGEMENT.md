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
16 hex characters they have no way to see and no reason to send — and the grant you write against it
**stops meaning anything when they close the tab**. `access.test.ts` walks all thirty-six cells and
every one of them is correct. Nothing on the far side can reach them.

❗**§5.2's "facilitated guest room" is what R4 already built**, minus the host account. A link project
*is* a guest room: a project-scoped anonymous identity, a system-assigned label (`presence.ts`), no
free-form text channel, no profile. So the guest-room half of §5.2 is buildable today; the
member-project half needs a durable person.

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

### A2. Disinvite is two separate acts, and offering only one is the bug

- **Revoke the invitation** — sets `revoked_at`. Nobody *new* can redeem. Everybody already in stays
  in.
- **Revoke the grant** — `PUT /access` with `{grants: {actorId: null}}`, which already works. That
  person, now.

Offering only the first is the failure mode people actually hit ("I revoked the link and they are
still editing"), and offering only the second leaves a live code minting new editors behind you. The
UI shows two lists — **people** and **invitations** — because they are two different things, and
collapsing them into one "shared with" list is what makes the first mistake inevitable.

❗**A revoked grant must take effect on somebody currently in the room.** `http.ts` re-reads
permissions per request and `access.ts` notes that pinning at join would mean *"a permission that
only applies to people who have not connected yet"* — but the **socket** is the door that matters
here, and it must be checked too: an `edit` command from an actor whose grant just went is refused,
and the client is told why rather than silently failing to converge. This is a real gap to close,
not a restatement.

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
deleted. Do not re-add it. What it *does* mean for this work is that **every song on the running
deployment is unowned**, so publish and private are inert for all of them until §3.A5.

### A5. Ownership: claimed at creation, and every existing song has none

`db.claim` fires only when `access === null`, i.e. at creation, and only for an identified writer.
That was argued to prevent a link-holder locking out other link-holders, and it stands.

The consequence is that **the shipped deployment's songs are all `ownerId: null` and always will
be**, so the entire access surface above is unreachable for them. Three options and none is free:

1. **Leave them.** Honest, and it means the feature demos only on songs made after it ships.
2. **A one-time claim for an unowned project by an identified actor.** Reintroduces exactly the
   lock-out `access.ts` refused — *"a way for anyone holding a link to lock out everyone else who
   holds the same link"* — because on an unowned project everybody is a custodian and the first
   clicker wins.
3. **Copy it (§5) — the copy is owned by the copier, the original stays the commons.**

**Decision: 3, and say so where it bites.** The access panel on an unowned song reads *"Nobody owns
this song, so everybody can edit and delete it. Make a copy to own one."* That is a true description
of `custodian` rather than a workaround, it needs no new rule, and it is a one-click path. Option 2
stays refused and this document is where a future reader finds out why.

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

### B2. The shelf groups by a role the server already computes

No new data. `GET /api/projects` already filters by `may(roleOf(...), 'list')`; it returns the role
alongside each row and the shelf groups:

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

Copying today is client-side: `duplicateProject` mints a `projectId` and `PUT`s the whole document.
Two defects fall out, and the second is the interesting one:

- **It cannot copy a song that is live in a room.** A whole-document `PUT` against a live project is
  refused 409 by `writeUnlessLive` — so "let me take a copy of this before we wreck it" fails
  exactly when it is asked for.
- **It needs `write` where it should need `read`.** Forking a published song is the whole point of
  publishing; requiring the fork to go out through a write door means an `audience` member — who by
  design may not write — cannot fork, and the permission you would loosen to allow it is the one
  keeping the original safe.

**Decision.** `POST /api/projects/:id/copy` → requires `read` on the source, reads through
`store.read` (never `db.heads()` — the head is a checkpoint and can be a second behind; the restore
drill found exactly that defect in the shelf), mints a new id, claims ownership for the copier,
copies **no** grants, invitations, tags or history, and answers the new summary.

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

❗**Verified by haps, not by eye.** A tier-1 import is correct iff `evalDoc(songDoc(imported))`
queries hap-identical to the original source over its period — which is `equiv`'s `exact`, already
built and already the oracle for exactly this class of question. An importer tested by reading its
output is untested. And ❗the imported song goes through **`readSong`/`checkSong`**, the same door a
stored file comes through — a `.strudel` file from a stranger is untrusted input, and D12 is not
suspended because the bytes look like music.

---

## 8. Schema

```sql
CREATE TABLE IF NOT EXISTS project_invite (
  code       TEXT PRIMARY KEY,          -- SHA-256 of the code shown to the inviter, never the code
  project_id TEXT NOT NULL,
  role       TEXT NOT NULL,             -- 'editor' | 'viewer'
  created_by TEXT,                      -- actor id, nullable for the same reason owner_id is
  created_at TEXT NOT NULL,
  expires_at TEXT,                      -- NULL = no expiry
  max_uses   INTEGER NOT NULL,
  uses       INTEGER NOT NULL DEFAULT 0,
  revoked_at TEXT,
  label      TEXT                       -- 'group B' — what the inviter calls it in the list
);

CREATE TABLE IF NOT EXISTS project_tag (
  project_id TEXT NOT NULL,
  tag        TEXT NOT NULL,             -- normalised, the matching key
  display    TEXT NOT NULL,             -- as typed
  PRIMARY KEY (project_id, tag)
);
```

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
| **S0** | **The about page**, and fixing `Library.tsx`'s false storage sentence | No schema, no server. Ships first because it is the one item that is pure correction. |
| **S1** | **The access panel over what exists** — read `GET /access`, show role and owner, toggle `link`/`private`, list and revoke grants | Nothing new server-side. Proves the matrix is reachable before anything is added to it. |
| **S2** | **`public` + `audience` + the `list`/`discover` split** + the gallery | `access.test.ts` walks the widened matrix; a published song must **not** appear on a stranger's shelf. |
| **S3** | **Google sign-in** (§1.1) — ID-token verification, the named `actor_id`, sign in / sign out, and the account chip. **Anonymous stays the default.** | Signing in on two machines yields the **same** `actor_id`; signing out returns you to an anonymous one. A song owned while signed in is still yours from the other machine. |
| **S4** | **Invitations** — table, mint, redeem, revoke, the two lists (people, invitations) | Redeeming verified in **two real browsers**, since `identity.ts`'s own lesson is that two tabs share too much to prove anything. Both tiers exercised: a named redeemer keeps access after a restart, an anonymous one is **told** they will not (§10.1). |
| **S5** | **Tags, search, grouping by role** | — |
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
2. **OAuth consent screen** — External, with the app name, support email and a privacy-policy URL.
   ❗The privacy statement is §6's about page: the audience is schools, and *"what is stored and who
   can reach it"* is the same text Google asks for. Writing it once, in S0, is why the about page is
   first in the build order rather than last.
3. An **OAuth 2.0 Client ID** of type *Web application*, with authorised JavaScript origins
   `http://localhost:5173` (development) and the deployment origin.
4. Hand me the **client id**. It is public and belongs in the page — there is **no client secret in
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

### 10.1a ❗Does a signed-in actor have a *name* the server stores?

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

### 10.2 What happens to grants when a project is deleted

Rows referencing a gone project are harmless, and `project_grant` presumably already has this
question. Cascade or leave? Leaving means a deleted-and-recreated id (impossible in practice, 64
bits) would inherit a roster.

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
