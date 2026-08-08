# `@cimbaloop/server`

The relay. One process, one SQLite file, and R3's authority behind a socket — so a song stops living
in one browser and two browsers can edit one song.

```
npm start -w @cimbaloop/server          # 127.0.0.1:8787 by default in dev
npm run dev -w @cimbaloop/server        # the same, with --watch
npx vitest run apps/server              # its tests
```

Then open the editor pointed at it:

```
npm run prototype
# http://localhost:5173/?server=http://127.0.0.1:8787
```

`?server=` is remembered in `localStorage`, so subsequent loads need only the bare URL. The **work
offline** button in the room chip forgets it again — which is the only way back if the server is
configured and unreachable, because the editor accepts no edits at all in that state.

## Configuration

All environment variables, all optional.

| Variable | Default | What |
|---|---|---|
| `PORT` | `8787` | |
| `HOST` | `0.0.0.0` | Bind address. Use `127.0.0.1` behind a reverse proxy. |
| `CIMBALOOP_DB` | `cimbaloop.sqlite` | The database file. Created on first boot. |
| `CIMBALOOP_TOKEN` | *unset* | The shared secret. **Unset means no authorisation at all**, and the boot banner says so. |
| `CIMBALOOP_ORIGINS` | `*` | Comma-separated allowed origins for CORS and the socket handshake. |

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

❗**What is missing is accounts, and only accounts.** An actor is a tab-session, so while the
`owner_id` row and every grant persist perfectly well, **nobody can be that actor again** once the
tab closes — the matrix is real and enforced, and the identity it keys on is not durable. There is
no way to say *this project is mine tomorrow as well*, and an owner who closes their tab leaves a
private project nobody can grant on. That is
the named half of R4's identity item and the one open box on its signoff. Until it lands, a private
project is private from other people **in this session's sense**, which is the right amount for a
handful of people who already share a secret and is not an access-control system for anything wider.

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

`GET /api/projects/:id/access` needs `read` and answers `{role, visibility, owned}` — plus `grants`
only for an owner, because a grant list is a roster of actor ids. `PUT` the same URL needs `grant` and
takes `{visibility?, grants?}`, where a grant is `'editor'`, `'viewer'` or `null` to revoke, at most
`MAX_GRANTS` (64) in one request.

❗**There is no UI for any of this yet, and that is deliberate rather than unfinished.** R4's signoff
asks for the matrix "tested as rules, not as hidden buttons", so the rules are the deliverable and the
tests are at the routes. The panel that lets somebody make a song private belongs with named accounts,
which is what makes "share it with *that* person" a thing anybody can say.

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
