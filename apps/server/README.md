# `@cimbaloop/server`

The relay. One process, one SQLite file, and R3's authority behind a socket — so a song stops living
in one browser and two browsers can edit one song.

## 🛑 Starting it locally — use the script, not `npm start`

```powershell
pwsh scripts/dev-relay.ps1        # relay on 8787, WITH sign-in
npm run prototype                 # the app on 5190 — pinned, never change it
```

**Why a script for a one-line command.** This server reads its whole configuration from
`process.env` and loads no `.env` file (`main.ts:17-41`). So `npm start` in a fresh terminal boots a
relay with `CIMBALOOP_GOOGLE_CLIENT_ID` unset — and **that is not an error**. It is S9's classroom
mode, a real supported configuration: the process starts happily, prints `sign-in off`, and the app
correctly draws *"no sign-in here"* because that is the truth about that server.

❗**So the failure is invisible unless you read the boot banner.** On 2026-08-14 the relay was
restarted from a bare shell during unrelated work and sign-in "disappeared" locally. Nothing was
broken, nothing had been deployed, and the code was working exactly as specified — the configuration
had been living in one terminal's environment and died with that terminal. Hours went into hunting a
bug that did not exist, in the browser, in CORS and on the production box.

The generalisation is the same one the `--watch` note below makes: **the state that decides how this
server behaves lives outside the repo, so nothing in the repo can tell you it changed.** The only
defence is a start command that carries the configuration with it, and a banner you actually read.

`scripts/dev-relay.ps1 -NoSignIn` reproduces classroom mode on purpose, which is how you tell the
two apart.

❗**The app's port is `5190` and it is pinned** (`vite.config.ts`, `strictPort: true`). Google checks
the *origin*, and an origin includes the port, so every other port is a line somebody has to add by
hand in the Cloud Console before sign-in stops failing `origin_mismatch`. Never start it elsewhere.

❗**`?server=` is no longer remembered** — `config.ts` §"Two sources" has the argument. The dev build
already points at `http://localhost:8787` through `.env.development`, so the bare URL is correct and
`?server=` is only for pointing a browser at a relay this build does not know about.

### The rest

```
npm start -w @cimbaloop/server          # no sign-in unless the env already carries it
npx vitest run apps/server              # its tests
```

❗**The relay has no hot reload, so it must be restarted after every server edit.** A change to
`io.ts` is served stale until the process goes away, and a client talking to a stale relay produces
symptoms that look exactly like client bugs. That cost an afternoon on 2026-08-14: a refusal code had
been added, the browser never saw it, and the message under investigation was being produced by code
that no longer existed on disk.

🛑 **And `npm run dev` (`--watch`) is NOT the fix — it makes the relay worse.** `db.ts` allows one
process per database and releases `server_lock` on a **15-second heartbeat**; `--watch` starts the
replacement immediately, so it asks for a lock the dying process still holds, prints
`cimbaloop.sqlite is already open by another cimbaloop server`, and then sits in
`Waiting for file changes before restarting` — **not running at all**, and from outside
indistinguishable from a relay that is simply down. Measured 2026-08-14, one hour after `--watch` was
recommended here as the cure for the stale-relay problem. The script is the answer to both: re-running
`scripts/dev-relay.ps1` kills the holder, waits out the heartbeat, and starts clean.

## Configuration

All environment variables, all optional.

| Variable | Default | What |
|---|---|---|
| `PORT` | `8787` | |
| `HOST` | `0.0.0.0` | Bind address. Use `127.0.0.1` behind a reverse proxy. |
| `CIMBALOOP_DB` | `cimbaloop.sqlite` | The database file. Created on first boot. |
| `CIMBALOOP_TOKEN` | *unset* | The shared secret. **Unset means no authorisation at all**, and the boot banner says so. |
| `CIMBALOOP_ORIGINS` | `*` | Comma-separated allowed origins for CORS and the socket handshake. |
| `CIMBALOOP_MINTS_PER_HOUR` | `120` | How many **new** projects one source may create per hour — `mint.ts`, `UI-PLAN.md` §10 Q6. Saving an existing song is never limited. `/new` is a link anybody can open with no login, so this is the precondition on mailing it. |
| `CIMBALOOP_TRUST_PROXY` | *unset* | `1` believes `x-forwarded-for` — the **last** entry, which is the address the proxy itself observed and the only one a client cannot write — so the limit above is per visitor. 🛑 Assumes **exactly one** proxy in front; behind two the limit goes global rather than wrong. ❗**Set this only behind a reverse proxy.** On a directly-reachable port a client picks its own bucket by setting one header, which is a rate limit that limits nobody. Left unset behind Caddy, every request shares the proxy's address and the limit is effectively global — still a flood stop, and harsher on a classroom arriving at once. |
| `CIMBALOOP_GOOGLE_CLIENT_ID` | *unset* | The OAuth client id sign-in accepts. **Unset means no sign-in at all** — `/api/signin` answers `501`, no button is drawn, and everybody is anonymous. Announced at boot like the token. |
| `CIMBALOOP_ANONYMOUS_ONLY` | *unset* | S9's classroom switch. `1` **declares** that this deployment has no accounts, and enforces it: the client id is collapsed to `null`, so a stray `CIMBALOOP_GOOGLE_CLIENT_ID` cannot re-open sign-in. ❗The gap it closes is the *third* state — sign-in off and **undeclared**, which is what a relay restarted from a bare shell looks like and is byte-identical to a deliberate classroom. |
| `CIMBALOOP_TEACHER` | *unset* | **B4 — `docs/TEACHER.md`.** Comma-separated actor ids this relay honours as **teachers**: read, edit, write, delete, grant and list on *every* project here, including one a pupil made private. ❗**Ids, not codes.** The teacher takes a B3 resume slip like anybody else and reads the derived `r…` off the app; the code itself never reaches the relay (D27: no table, no mint route). A malformed entry is **ignored and named at boot** rather than refusing the boot, and the accepted ids are printed so they can be compared against the slip. |
| `CIMBALOOP_FROZEN` | *unset* | **The lesson is over.** `1` makes this relay read-only: `edit`, `write`, `delete` and `grant` are refused at both doors, for every role **including the teacher**; `read` and `list` are untouched, so the class can still be opened, played and exported. A restart is the way in and the way out — deliberately, so it is a state an operator sets rather than a control somebody can lean on. |
| `CIMBALOOP_LINK` | `edit` | **What holding a song's link buys here** — `docs/SCHOOL.md` §3.1, and `TEACHER.md` §2's finding closed. `edit` is R4's model: a project id is 64 bits, so a link is an unlisted URL and anybody you send it to may change the song. `listen` narrows that to opening and playing, and a link-holder becomes a **`listener`** rather than a `visitor` — so on a class relay, where `/api/shelf` hands every pupil every link (`PERIMETER.md` §3), a pupil's song is theirs. 🛑 **It narrows a song somebody OWNS and cannot narrow one nobody owns**: an anonymous maker's identity dies with the tab, so an unowned song has nobody to belong to and stays a commons — which is what makes B3's resume slip worth taking. Editing together is then an **invitation** (S4), which the owner mints. An unrecognised value warns and runs as `edit`; the mode is printed at boot. |

❗**The client id is configured here and nowhere else.** It is public either way (it ships in the
bundle by design), so this is not about secrecy: the id a browser offers a token under and the id the
server checks `aud` against must be the **same value**, and two build-time variables in two places is
the standard way for them to stop being. The client asks `/api/me`, which answers with the one this
server will actually verify against.

The client reads its token from `VITE_CIMBALOOP_TOKEN` at build time. It is deliberately **not**
accepted from the URL: a token in a query string ends up in history, in referrers and in screen
shares, and the one thing it guards is everybody's songs.

## What the authorisation model actually is

Four mechanisms, and none of them is an account system:

- **A token at the perimeter.** One shared secret for the whole server, compared timing-safely, on
  both doors — the HTTP API and the socket handshake. It answers *may you talk to this server*.
- **A project id is a capability.** `newId('g')` is 64 bits from `getRandomValues`, so a project is
  reachable by anyone holding its id and by nobody else. The same posture as an unlisted link.
- **An actor id is derived, not asserted.** See below. It answers *who are you*, which is a different
  question from either of the first two and is checked whether or not a token is set.
- **A permission matrix over that actor.** `access.ts`, below — owner, custodian, editor, viewer,
  visitor, stranger, unauthenticated. It answers *may you do this to this project*.

- **A named tier, for people who ask for one.** S3, below. A Google credential is spent once for a
  session secret of ours, which derives a `u…` actor that comes back tomorrow.

❗**Accounts were the missing piece and they are now built** — this paragraph used to say so at
length, and what it said is worth keeping as the reason the tier exists. An anonymous actor is a
*tab-session*: the `owner_id` row and every grant persisted perfectly well, and **nobody could be
that actor again** once the tab closed. So the matrix was real, enforced, and keyed on an identity
that did not outlive an afternoon — there was no way to say *this project is mine tomorrow as well*,
and an owner who closed their tab left a private project nobody could grant on. `db.ts`'s
`freeAnonymouslyOwned` is the repair for the ones that had already happened.

❗**What is still missing is the human half of the signoff.** R4's fourth box asks two *accounts* to
share a private project, and that now needs two real Google accounts — a second tab, a second browser
and a second machine all fail to answer it, since a signed-in identity is deliberately shared across
tabs of one browser.

## Sign-in — S3

```
POST /api/signin    {credential: "<google id token>"}  →  {actorId, secret, expiresAt, name, email}
POST /api/signout   [?everywhere]                      →  {ok: true}
GET  /api/me                                           →  {actorId, signIn, account}
```

`google.ts` verifies the token — signature against Google's published keys, `aud`, `iss`, `exp`, and
`alg` against an allow-list rather than read from the token. Only then is the actor id derived from
`sub`, under a domain label of its own, and the raw subject discarded: **the database never holds
it.**

What comes back is a **session secret** of ours, and `session.ts` is the argument for why the Google
token is not simply presented on every request instead. Two reasons, one of them fatal: an ID token
lives about an hour, so it would be a hard sign-out mid-session on a socket that then reconnects into
a refusal loop; and verifying one needs the network, where the handshake is the one place an `await`
sits upstream of `decide → persist → broadcast`. The exchange is async because it is a route; every
identity read after it is a synchronous lookup.

Both credential formats travel in the same slot — `x-cimbaloop-actor`, or the socket's `auth.actor` —
and are told apart **by shape**: `[0-9a-f]{32}` is anonymous, `cs1.` + 32 hex is a session. 🛑 The
prefix is load-bearing. A session secret spelled like an anonymous one would be derived into a
perfectly valid `a…` id, and its holder would silently *be a different person* — signed in, owning
nothing, looking at an empty shelf, with nothing failing anywhere.

🛑 **The `session` row holds a hash of the secret, never the secret.** A table of bearer tokens
verbatim would make the database file — and every backup, and every `VACUUM INTO` copy — a set of
working credentials rather than a set of records. `signin.test.ts` measures that against the file's
bytes rather than against a `SELECT`.

## Identity — anonymous, and it is the default on purpose

A browser holds one thing: a **128-bit secret**, minted by `identity.ts` into `sessionStorage` and
scoped to the server's origin. It presents that in the socket handshake auth, `actor.ts` derives
`a` + 16 hex of `SHA-256("cimbaloop/actor/1:" + secret)`, and that id is pinned to the connection for
its whole life. **Every command envelope must carry the pinned id or it is refused** — the one claim
the whole mechanism exists to make, and `identity.test.ts` drives a bare socket to prove it, because
the shipping client structurally cannot forge one.

What that buys, and what it does not:

- The history panel became a record of who actually made an edit rather than of who *said* they did.
  Before it, anybody past the token could sign an edit as anybody.
- It is **not** an account. The secret lives in `sessionStorage`, so it survives a reload and dies
  with the tab: two visits by one person are two actors and nothing links them.
- ❗**No PII, no consent flow, and nothing stored.** There is no actor table, no mint endpoint and no
  display-name column. The name shown in the log and in the room chip is *assigned* — a pure function
  of the id over two closed 64-word lists (`presence.ts`), so every peer computes the same words
  without asking and there is nothing to moderate or delete. Under-13s plus a Google sign-in is a
  school data-protection question; this mode avoids it rather than answering it, which is why
  `ROADMAP.md` says build it first.

Derivation rather than registration was chosen against a `POST /api/identity` on three counts: a mint
is a request that can fail and, unlike the socket, has no reconnect policy; a row per tab is a table
of exactly what anonymous mode exists not to keep; and every endpoint that hands out a credential is
another place to get authorisation wrong.

❗**Identity is required even with `CIMBALOOP_TOKEN` unset**, and the two checks are separate
middlewares for that reason. Folding them together would leave development — the configuration
everything gets written and demonstrated in — accepting whatever `actorId` a client claimed.

The HTTP API takes the same secret in an **`x-cimbaloop-actor`** header. It is **optional** there: the
token is the perimeter and reading an unlisted link needs nothing more, so an unidentified caller is a
`visitor`. What identity buys on that door is *ownership* — only an identified writer can own what it
creates, and only an owner can make anything private.

## Who may do what

`access.ts` is the permission matrix, as a literal table with no database, no request and no socket in
it. Both doors call it, and `access.test.ts` walks every role against every action — the table is
written out a second time in the test by hand, so changing a permission means changing it twice.

| | read | edit | write | delete | grant | list |
|---|---|---|---|---|---|---|
| **owner** — created it | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ |
| **custodian** — nobody owns it | ✓ | ✓ | ✓ | ✓ | ✗ | ✓ |
| **editor** — granted | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ |
| **viewer** — granted | ✓ | ✗ | ✗ | ✗ | ✗ | ✓ |
| **visitor** — holds a link | ✓ | ✓ | ✓ | ✗ | ✗ | ✓ |
| **stranger** — it is private | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| **unauthenticated** — no token | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |

A project is `link` (the default, and what R4 already shipped — anyone holding the 64-bit id may open
and edit it) or `private` (owner and grantees only). Four things worth knowing before reading a row:

- ❗**`custodian` is the row that stops the matrix breaking a running deployment.** Every song written
  before ownership existed is unowned, as is every song written by a caller that presented no
  identity. Giving those the `visitor` row would make them permanently undeletable; giving `visitor`
  the delete instead would let anybody you sent a link to destroy a song you own. It withholds
  `grant` only — which is also what stops an unowned project being made private, since private with
  no owner is a one-way door with a song behind it.
- ❗**Ownership is claimed at creation and never afterwards.** A later writer taking it would let
  anybody holding a link lock out everybody else holding the same link.
- ❗**A refusal on a private project is `404`, with the same body a missing project gets**, at both
  doors. A `403` is an oracle: ask about ids until one answers differently and the different ones are
  real. This is the only refusal here that is deliberately a lie by omission.
- ❗**Permissions are re-read per request, never pinned at join.** A grant revoked while somebody is
  in the room takes effect on their next command. A permission that only applies to people who have
  not connected yet is not a permission.

`GET /api/projects/:id/access` needs `read` and answers `{role, visibility, owned, can}` — plus
`grants` only for a caller who may `grant`, because a grant list is a roster of actor ids. `PUT` the
same URL needs `grant` and takes `{visibility?, grants?}`, where a grant is `'editor'`, `'viewer'` or
`null` to revoke, at most `MAX_GRANTS` (64) in one request.

❗**`can` is the caller's whole row of the matrix, evaluated here.** It is not a permission *grant* —
every value in it is already discoverable by trying the action and reading the status. What it buys is
that the editor's refusal is drawn **before** the press rather than after, without a second copy of
`MATRIX` living in a browser and deciding what people are offered. `Access.tsx` enables every control
from it and `access.test.ts`'s client half scans for any control enabled by comparing a role instead.

It also answers `here` — how many sockets are in that project's room right now, from
`io.sockets.adapter.rooms`. ❗**Not gated on `grant`**: it is a count with no names in it, any caller
who may read can learn it by joining, and it is the number under the panel's one irreversible
sentence, so withholding it would leave the person about to press the button reading no warning.

### Invitations

Four routes, and the permission on the first three is `grant` — the same cell that gates `PUT
/access`, so there is no second authorisation rule to keep in step. An invitation *is* a grant with a
delay on it.

```
POST   /api/projects/:id/invites   {role?, maxUses?, expiresInHours?, label?}  → {code, invite}
GET    /api/projects/:id/invites                                              → {invites: [...]}
DELETE /api/projects/:id/invites/:inviteId                                    → {revoked: bool}
POST   /api/invites/:code          (actor header required)                    → {projectId, role, durable}
```

- 🛑 **The code is 128 bits from a CSPRNG and the table stores only its SHA-256.** A digest protects
  a code nobody can enumerate; a digest of a six-character invite is a rainbow table, so the width is
  pre-registered in `invites.ts` rather than left to whoever writes it. The mint response is the only
  place a code ever appears — re-sending an invitation means minting a new one.
- 🛑 **Redemption is refused without an identity.** `setGrant(projectId, null, …)` would be access
  granted to nobody and revocable by no name.
- 🛑 **Check-use-and-grant is one transaction**, with every condition inside the `UPDATE ... WHERE`.
  A conditional increment split from the grant write is a `max_uses` two simultaneous redemptions
  both pass.
- 🛑 **One refusal for invalid, revoked, expired, exhausted and deleted** — `404 {error: "that
  invitation cannot be used"}`. Telling them apart tells a stranger which codes are real. The
  *listing* does tell them apart, because its reader is the person who minted them.
- ❗`durable` says whether the grant outlives the tab: true for a named actor, false for an anonymous
  one, whose secret is per-tab by design. The client says which one arrived, at the moment it does —
  the one thing that must not be built is an anonymous grant that looks durable.

`GET /api/shelf` is `GET /api/projects` plus `{role, visibility, owned}` per row — the relay's own
richer listing, on its own route. It is **not** a widening of `SongSummary`: that is R1's five-method
contract kept by four stores, three of which have no actor to derive a role from. Same `list` cell as
the filtered route, so the two surfaces cannot disagree about which songs exist.

### 🛑 Losing a room while sitting in it

Re-reading permissions per command revokes **writing**. Reading was a separate hole and is now closed:
after any accepted change to visibility or grants, `HttpOptions.onAccessChanged` calls `io.ts`'s
`reappraise`, which re-decides every socket subscribed to that project, emits **`evicted`** to the ones
that may no longer `read`, and takes them out of the room. Without it a revoked viewer — or *everybody*,
the instant a song goes private — kept receiving every batch until they happened to disconnect, which
made the private toggle a label.

Told **and then** removed, in that order: a client dropped silently keeps a healthy socket and a
document that has quietly stopped being shared, and only rejoins on a reconnection it has no reason to
attempt. `session.ts` turns the event into its own `removed` status — deliberately not `failed`, since
"the server would not have us" recovers by retrying and this must not.

## Storage

One SQLite file, through `node:sqlite`'s **synchronous** `DatabaseSync`, and the synchronicity is
load-bearing rather than a convenience. R3's serialisation came free from a single-threaded authority;
the moment persistence is `await`ed, two sockets can both `decide` against the same state and both
believe they won. Keeping `decide → persist → broadcast` one uninterruptible block is what preserves
it.

**The accepted bound is one process, and it is enforced rather than requested.** A second one would
interleave, and `UNIQUE(project_id, sequence)` turns that from silent divergence into a crash — the
right failure, but still a failure, and one whose message names a duplicate sequence rather than the
cause. So a booting server takes a row in **`server_lock`** and a second one refuses to start:

```
✗ /var/lib/cimbaloop/cimbaloop.sqlite is already open by another cimbaloop server
  (box/4711/9f2c1a08, since 2026-08-08T09:14:02.881Z).
```

Exit code **3**. If that server has genuinely crashed, this one starts 15 seconds after its last
heartbeat; a clean `SIGTERM` releases the lock outright, so an ordinary restart waits for nothing.

The holder beats once a second and **acts on the answer**. If the row stops naming it — another
process decided it was dead and took over, which needs a 15-second stall — it stops writing
permanently and exits with code **4**. Carrying on would mean two authorities issuing the same
sequences, which is worse than either stopping. A supervisor that restarts on 4 is correct; one that
restarts on 3 will simply be refused again.

❗**A backup does not carry the lock.** `VACUUM INTO` copies every table, so `npm run backup` clears
`server_lock` on the copy — otherwise a restored database would refuse to boot for fifteen seconds
while naming a server on another machine, at the worst possible moment. Do not clear it on the
*source* by hand: if a server really is running, that is the lock doing its job.

The tables:

- **`project_head`** — the materialised document *as of its own `sequence`*, plus the denormalised
  columns the library list needs (`name`, `updated_at`, `bytes`), so listing songs never parses one.
  `owner_id` and `visibility` live here too — read from their own columns and never from the
  document, because a song is a file a client can `PUT` and access inside it would make granting
  yourself ownership an edit.
- **`project_event`** — the tail, and the durable record. `UNIQUE(project_id, command_id)` is what
  makes a duplicate command idempotent.
- **`project_grant`** — a row per grant, cascading on project delete. A row rather than a JSON column
  on the head, because the head is rewritten in full by every checkpoint and every whole-document
  write, and access would then be a field those paths had to remember to carry.
- **`server_lock`** — one row, the writer lock above. `CHECK (id = 1)` in the schema rather than in a
  comment, since a second row would be a second answer to a question with one answer.

**The head row is a checkpoint and is normally about a second behind.** `Room.execute` appends the
batch and nothing else; `Room.checkpoint` materialises the document on a one-second interval, when the
last person leaves a room, at idle eviction and at shutdown. `Rooms.open` replays the events after the
head to close the gap. What this buys is write bandwidth — the head is an in-place upsert of the whole
song, so eagerly it cost 115 kB of writes per painted step on a large song — and it costs a replay on
reopening and nothing else, since the tail is still written per command before anything is broadcast.

Two consequences worth knowing before reading a row directly: a listing may be one checkpoint stale in
`name`/`updated_at`/`bytes` for a song somebody has open right now, and `GET /api/projects/:id` avoids
that by asking a live room via `Rooms.peek` rather than the row.

### What a room holds in memory

A live room keeps the answers it has given, so a client that retries a command gets the recorded
result rather than a second decision. Two bounds on that, in different units on purpose:

- **`RELEARN` (512 rows)** — how many answers a *reopening* room reads back off the tail. It bounds a
  read, and a read is priced in rows.
- **`REMEMBER_MS` (10 minutes)** — how long a *live* room keeps one. It bounds a residency against a
  client that has been away, which is a duration; a count here would mean fifty seconds of cover for
  a project somebody is dragging a filter through and ten minutes for an idle one.

`Rooms.prune` runs on the sweep's interval, so eviction and pruning cover the two halves of the same
leak: empty rooms go, and the ones somebody is sitting in stop growing. An answer is dropped between
`REMEMBER_MS` and one sweep after it was given — a floor, never a deadline.

### Reading the log

`GET /api/projects/:id/history?limit=N` returns the tail as `{sequence, actorId, committedAt,
command}`, oldest first, clamped at `MAX_HISTORY` (500). It is read **straight off the rows and never
through a room** — reading the past must not materialise the present, and it means the route answers
for a project nobody has open, which is the normal case for reading one. `command` is `null` for
every batch committed before R4.5 added the column, and that is permanent: the intent was never
written down. The editor's **log** button in the room chip is the reader (`chronicle.ts`,
`History.tsx`).

❗**`GET` only, and there is deliberately no route that takes a command back.** What is stored has
already passed `decide`; handing it out is a rendering question, and a POST would be a second door
into the authority that skipped every check the first one makes. Everything but `GET` is a `405`, and
`HistoryEntry.command` is typed `unknown` at both ends so a call site has to write a visible cast
before it can do anything with one.

Note there is no `ProjectSnapshot` table, which spec §10 describes. The head is a snapshot at a known
sequence and the tail after it is short; a table nobody reads is a schema everybody has to migrate.

**What this costs per command, measured:** `docs/LOAD.md`, reproducible with `npm run bench`. Short
version — one core, ~600 commands a second at a sane utilisation, and the thing that generates load is
slider drags rather than clicks.

## Deploying it on a VPS

Nothing here needs a container. Node 22.20+ (for `node:sqlite` without a flag), a directory, and:

```bash
git clone <repo> /srv/cimbaloop && cd /srv/cimbaloop && npm ci
```

```ini
# /etc/systemd/system/cimbaloop.service
[Unit]
Description=Cimbaloop relay
After=network.target

[Service]
Type=simple
User=cimbaloop
WorkingDirectory=/srv/cimbaloop
Environment=HOST=127.0.0.1
Environment=PORT=8787
Environment=CIMBALOOP_DB=/var/lib/cimbaloop/cimbaloop.sqlite
Environment=CIMBALOOP_ORIGINS=https://your.host
EnvironmentFile=/etc/cimbaloop.env
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning apps/server/src/main.ts
Restart=on-failure

[Install]
WantedBy=multi-user.target
```

`/etc/cimbaloop.env` holds `CIMBALOOP_TOKEN=…` and nothing else, mode 600. Put nginx or Caddy in
front for TLS; **the socket needs the WebSocket upgrade proxied**, since the client is configured
`transports: ['websocket']` and will not fall back to polling.

`GET /api/health` is unauthenticated and answers `{"ok":true,"protectedApi":true}` — the second field
is how you check from outside that the token is actually set, without holding it.

### Backups, and the restore drill

The database is in WAL mode, so copying the `.sqlite` file alone can capture a torn state: at any
moment the committed state is spread across the main file and `-wal`, and `cp` catches one of them
mid-write. Take a backup with SQLite's own transactionally-consistent copy, which is safe against a
running writer:

```bash
npm run backup -w @cimbaloop/server -- /var/lib/cimbaloop/cimbaloop.sqlite /var/backups/cimbaloop-$(date +%F).sqlite
```

❗**This file used to recommend `sqlite3 … ".backup"`, and running the drill is what found that
wrong.** `sqlite3` is a separate package and is not installed on either machine this project is
developed on, so the documented procedure could not be executed — which is exactly what "a backup
exists is not an acceptance test" is about. `src/backup.ts` uses `VACUUM INTO` instead: SQLite's own
consistent copy, needing nothing that is not already a dependency, opened **read-only** so a backup
tool cannot corrupt the thing it protects, and refusing an existing destination because a backup that
silently replaced yesterday's is one bad cron expression away from being the only copy of a mistake.

**The drill** — restore into a spare directory, boot a server against it, open a song — runs as
`src/restore.test.ts` on every `npm test`, and was also run by hand against a real `npm start` on
2026-08-08. It found a real defect the first time:

❗**`GET /api/projects/:id` returned a stale document on a cold server.** The head row is a checkpoint
that is normally behind its tail; `store.read` asked a live room when there was one and otherwise read
the row *raw*, so a restored database answered with whatever the last checkpoint had missed — ten
painted steps, none of them present, while the same file opened as a *room* had all ten. Invisible in
ordinary running, because `left` checkpoints when the last person leaves and `close` checkpoints at
shutdown; wrong exactly when the process stopped without reaching either, which is a crash or a
mid-session backup. Fixed by extracting `materialise` from `Rooms.open` so the shelf and the room
cannot disagree about what a song is.

The drill also pins that the **log** survives a restore (the tail is the durable record, so a restore
that kept the song and lost the log would be one nobody could audit) and that **access** does
(`owner_id`, `visibility` and `project_grant` are the newest columns; a backup that captured the
document but not the permissions would restore a private song as everybody's).

## Licence

The server links the edit core (`@cimbaloop/sequencer-model`) and **must not** link `@strudel/*` or
`superdough`, all of which are AGPL-3.0-or-later. Client-side distribution is what D6 parked; a
server engages §13's network clause, which is a different obligation and one D6 never considered.
R3 removed the last such edge (`model.ts → euclid.ts → runtime.ts`) and **D21 turned the guarantee
from a traversal into an enumeration**: `boundary.test.ts` walks every file in the package and
rejects any import outside it but `@cimbaloop/loopgraph`, then spawns a real `node` to prove the
graph loads without an engine present. Adding an import here that reaches the engine — directly, or
four hops down through something that looks like model code — changes the licensing position of the
whole deployment.

❗**A `package.json` does not enforce this**, and the measurement is in D21: npm hoists, so
`require.resolve('@strudel/core')` from inside `packages/loopgraph` returns the root copy even
though nothing there declares it. The scan and the plain-Node probe are the guarantee; the manifest
is documentation.

`src/core.ts` is the one file naming `@cimbaloop/sequencer-model`, so the model's surface reaches
this app through one door. ▸ Before D21 this said `../../prototype/` and called the direction
backwards — that fix has happened, and what remains pointing at the app is a handful of **tests**
importing the client half (`identity.ts`, `session.ts`, `transport.ts`, `httpStore.ts`) to drive
both ends of the protocol against each other, which is the point of them.
