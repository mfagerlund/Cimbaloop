# What the relay costs

How much load a room places on a server, measured rather than reasoned. The question it exists to
answer — *how many simultaneous sessions will a VPS support?* — has an answer at the bottom, and the
method above it is most of the value, because the first three attempts at this measured the harness.

Reproduce the per-command numbers with:

```
npm run bench          # apps/server/bench.mts
```

## 1. What actually drives load

**Not clicks.** A person painting steps produces a command every second or two, and at that rate the
server is idle. The load is **drags**: every mixer control is `onChange` on a range input, so a
two-second sweep of a filter used to be ~180 commands, each one decided, serialised whole, written to
`project_head`, appended to `project_event` and broadcast.

Two changes have been made on the strength of that, and they multiply:

| | Where | What it does |
|---|---|---|
| Drag coalescing | `session.ts`, `dragKey` in `commands.ts` | While a command has not left the machine, a newer spelling of the same gesture rewrites it in place. A drag becomes ~10 commands a second instead of ~90. Locally every pointer event still renders — only transmission is throttled. |
| Deferred checkpoint | `Room.checkpoint`, `db.ts` | `execute` appends the batch and nothing else; the head row is materialised about once a second. |

So the working figure for **one actively dragging editor is ~10 commands per second**, and that is
the number every estimate below is built on. Idle and click-editing are rounding errors against it.

## 2. Method, and three ways it went wrong first

**Minimum, not mean.** Cost is bounded below and unbounded above — a laptop's clock scales, other
processes burst — so a mean measures the machine's mood. Same reasoning `sync.ts` uses when it takes
the quickest of five round trips.

**One process per measurement.** ❗`ProjectAuthority` retains every batch it accepts, so a phase that
has just run 2 000 commands leaves the *next* phase to be timed under its garbage. Measured: the same
medium song reported 0.54 ms, 1.02 ms and 2.01 ms per command across three versions of the benchmark
that differed only in the order the phases ran. Whichever went first was fastest.

**Counterfactual, never subtraction.** Two attempts to price the persist phase as `whole − parts`
produced a **negative** number, which is what finally made the pollution visible. `decide` and
`serial` in the table below are independent measurements of two dominant phases; they are *not* a
partition of a command and are not meant to sum to one. To learn what a phase costs, remove it and
re-run — which is exactly what the `eager`/`defer` pair is.

**The absolutes move; the ratios are what to quote.** Two runs of the identical benchmark on this
laptop, minutes apart:

```
song                          doc    eager      /s    decide   serial     defer  defer/s      x
starter    4 tracks, 1 section   5.7kB   0.147ms   6787    0.029    0.036     0.077    12914   1.9
medium     8 tracks, 4 sections 31.4kB   0.520ms   1922    0.144    0.203     0.216     4632   2.4
large     16 tracks, 8 sections 115.6kB  1.594ms    627    0.535    0.780     0.655     1527   2.4

           …and again, with the machine busier:
starter                          5.7kB   0.374ms   2675    0.074    0.063     0.159     6273   2.3
medium                          31.4kB   1.109ms    902    0.287    0.348     0.516     1936   2.1
large                          115.6kB   6.087ms    164    1.068    1.226     1.435      697   4.2
```

❗**The large row is I/O, not CPU, and it is the least trustworthy number here.** In an earlier pair
of runs it went 2.42 → 4.51 ms while both of its CPU phases got *faster* — a whole-document write of
115 kB per command is a measurement of the disk. That observation is what motivated §4.

## 3. Where the floor is

`decide` cannot be removed. At a medium song it is 0.14–0.29 ms, roughly a third of a deferred
command, and it is apply-then-diff over the whole document by design (`authority.ts`). Everything
else is negotiable; this is not, short of changing what an event is.

## 4. What deferring the head bought

On CPU, **~2×** — real, and on its own it would not have paid for the change. The reason it was worth
doing is **write bandwidth**:

| | Eager | Deferred (1 s window) |
|---|---|---|
| Head row, medium song | 31.4 kB × 10/s = **314 kB/s per editor** | 31.4 kB × 1/s = **31 kB/s per room** |
| Head row, large song | 115.6 kB × 10/s = **1.16 MB/s per editor** | 115.6 kB × 1/s = **116 kB/s per room** |
| Event tail | ~0.6 kB per command, flat | unchanged |

The ratio is just "commands per window", so it tracks the coalescer: ~10×. On a VPS with
network-attached storage, and for SSD wear, that is worth more than the 2×.

**Why a time bound and not "every N commands".** A count never converges — a room that stops one
command short of the threshold stays stale for ever, and `heads()` is what the shelf lists, so its
`name` and `updated_at` would be permanently wrong for every song anyone edited and walked away from.
A room that is dirty at a tick is always written at that tick. One second also matches a trade `db.ts`
already accepts under `synchronous = NORMAL`, which prices an OS-level crash at "the last second of
edits".

Nothing durable is traded: the event tail is still written per command before any broadcast
(invariant 3), so the head being behind costs a replay on reopening and nothing else.

## 5. Capacity

Single-threaded by construction — `db.ts` uses `node:sqlite`'s synchronous `DatabaseSync` precisely so
`decide → persist → broadcast` is uninterruptible, which is what makes per-project serialisation free.
**Extra vCPUs buy nothing.** Size a VPS for RAM.

Taking the conservative column (medium song, busy machine, 0.5 ms per deferred command) and a target
of 30% utilisation so latency stays flat, one core sustains **~600 commands per second**:

| Scenario | Commands/s each | Concurrent editors |
|---|---|---|
| Everyone dragging a slider at once | 10 | **~60** |
| Realistic mixed session — drags in bursts, mostly clicks and thinking | 1 | **~600** |
| Idle rooms, occasional edits | 0.1 | thousands (bounded by RAM, not CPU) |

The middle row is the one to plan against. On the optimistic column those numbers roughly double.

**Broadcast is extra and scales with room size.** Measured once with a throwaway rig, not by
`npm run bench`: ~386 bytes and ~40 µs per recipient. In a room of four that is ~120 µs on top of a
~500 µs command — noticeable, and it grows linearly with the number of people in one room rather than
with the number of rooms.

## 6. The bounds that are not CPU

These are the ones likely to bite first in production.

- ~~**A busy room's memory grows without limit while it is open.**~~ **Fixed.** `ProjectAuthority`
  kept every accepted batch in `log` and every answered command in `seen`, with the room's *lifetime*
  as the only bound — ~36 000 retained batches an hour at 10 commands/s. Idle eviction handled the
  rooms people leave; a room somebody keeps open all day had no answer at all. `prune` is the other
  half: `Rooms.prune` runs on the sweep's interval and drops answers older than `REMEMBER_MS`, so an
  occupied room now holds ten minutes of traffic rather than a session's worth.

  **A duration, not a count, and for a different reason than the checkpoint's.** There the argument
  was convergence. Here it is that the unit has to match what is being protected against: the set
  exists so a reconnecting client is told its command was already answered, and what varies is how
  long that client has been away — nothing to do with how many commands anybody else sent. A count
  would give ten minutes of cover to an idle project and fifty *seconds* to one somebody is dragging
  a filter through, which is least protection exactly when there is most traffic to be cut off by.
  ❗Contrast `RELEARN`, the sibling constant, which is still a count and correctly so: it bounds the
  *read* a reopening room does against the tail, and a read is priced in rows.
- ~~**The event tail is never trimmed.**~~ **Fixed 2026-09-01, `KEEP_EVENTS = 2048`.** ~0.6 kB per
  command, so ~4 MB per editor-hour at 1 command/s — fine for months, not for ever, and it was
  never for ever. `db.trimEvents` drops rows that are **both** at or below the head's checkpoint and
  outside the newest 2 048, from `Rooms.left` and from the sweep. The first floor is what makes it
  safe: the head *is* a checkpoint at its own sequence and `materialise` replays strictly what
  follows, so a row below it is information the head already holds. The window is four times the
  larger of the two things that read below a checkpoint — `RELEARN` (512) and `MAX_HISTORY` (500) —
  and `retention.test.ts` reads both constants rather than restating them.

  ❗**What this does not do is make a snapshot table earn its keep.** `db.ts`'s argument was that one
  is worth having *once old sequences must still be reachable after trimming*; they need not be. The
  trim never crosses the checkpoint, so every sequence a room or a restore can ask for is present.
- 🛑 **"Flat" is a property of the gesture that was measured, not of the tail.** Measured
  2026-08-28, `npm run bench`, the `tail` phase — the **events column alone**, where the 0.6 kB above
  is the whole row:

  ```
  song                          doc     paint       mix        x     accepted
  starter    4 tracks, 1 section   5.7kB       315B      257B      0.8    1000/2000
  medium     8 tracks, 4 sections  31.4kB       308B      257B      0.8    1000/2000
  large     16 tracks, 8 sections 115.6kB       309B      257B      0.8    1000/2000
  ```

  Both columns are **flat in the size of the song**, and that is the point: an event is priced by
  the **entity it carries** (D18), never by the change or by the document. A paint carries a `Part`;
  a mix carries the whole `Track`. So the mix column is exactly what any field added to `Track` is
  multiplied by, on **every** gesture — this tail is append-only.

  ❗**"and nothing trims it" was true when this was measured and is not now.** `KEEP_EVENTS`
  (2 048 rows per project, `room.ts`) landed 2026-09-01 and `Db.trimAllEvents` at boot followed the
  same day, so the tail is bounded in *rows*. **It does not soften this paragraph**, and the reason
  is the unit: the trim keeps a fixed number of the newest rows, so a field added to `Track` still
  multiplies by every gesture for as long as those rows live, and it multiplies the *write* — which
  is what this section prices — unchanged. What the bound removed is unbounded growth on disk, not
  the cost per gesture.

  ❗**A mix event is currently *smaller* than a paint event** (257 B against 309 B), which is why
  nobody has had reason to notice that one of them is priced by an entity that could grow and the
  other by one that cannot. `RECORD.md` §2.1.1 is the worked case: a 40 kB recording on a `Track`
  takes that 257 B to **~40 kB — about 160× on the payload, ~68× on the row**.
- 🛑 **Every number on this page assumes a document is text somebody typed**, and that premise is
  stated nowhere else. It is what makes the row cost flat, `MAX_BODY` a ceiling nothing approaches,
  and §5's capacity table meaningful. Nothing in the app can add a hundred kilobytes to a song, so
  the premise has never had to be defended — which is exactly why it would be removed without anyone
  noticing. ❗The two multipliers are **independent**: the tail grows per gesture and never shrinks,
  the head once a second while a room is dirty (eight recordings make that ~350 kB/s per room against
  the 31 kB/s in §4). Neither is visible in the other's number.
- **One process is the ceiling.** Two server processes on one database would both accept the same next
  sequence. The unique index on `(project_id, sequence)` turns that from silent divergence into a
  crash, which is the right failure but is still a failure.

## 7. What the writer fence costs

Measured 2026-09-01, directly rather than through `npm run bench` — whose run-to-run spread on
`defer` is ±35%, an order of magnitude wider than the thing being measured. `node:sqlite`,
WAL + `synchronous = NORMAL`, best of 5 × 200 000 for the read and best of 3 × 200 000 for the write,
on the same connection:

```
SELECT holder FROM server_lock WHERE id = 1     4.95 us
INSERT one event row (~300 B payload)          45.44 us
```

🛑 **This is the number that decided `stillMine`.** The fence used to be *process-local* — a flag set
by `app.ts`'s once-a-second heartbeat — so a process stalled past `LOCK_STALE_MS` could lose the lock
to a successor and still serve a queued write before its own overdue beat noticed. The obvious repair
was to make every mutation conditional on `server_lock.holder` **inside its own statement**, which
puts a second *write* on `decide → persist → broadcast`. At 45 µs a write against 4.95 µs a read, the
read is about a **ninth** of that, and 1–7% of a whole command depending on song size (§4's `defer`
column runs 69–434 µs). The single-process path stays one statement long.

❗**It closes the window to the width of one synchronous statement pair, not to zero**, and the
difference from fifteen seconds is the whole of the available improvement at this price. A takeover
landing between the read and the write it guards is the residue, and it is stated rather than
claimed away.

❗**`bench.mts` now takes the lock**, so every number on this page includes this cost. It did not
before, which meant the bench was pricing a path the deployed relay never runs.

## 8. Peer-to-peer, since it comes up

WebRTC data channels between browsers are possible, but they would offload the cheapest part. Fan-out
is ~5% of a command; `decide` plus persistence is authority work and cannot move without either
abandoning the single-authority design or electing a host peer. Signalling, STUN and a TURN relay for
symmetric NAT all keep a server in the picture regardless. The one shape that would pay is splitting by
durability — edits through the server because they need ordering and persistence, ephemeral
high-rate traffic (playhead, cursors, clock sync) peer to peer.

## 9. Not measured

- Anything on the actual VPS. Every number here is `asus2024`, a laptop, and the absolutes move by
  2× between runs on it.
- Sustained multi-room load. The benchmark drives one project at a time.
- Memory per room, empirically. §6's first bullet is arithmetic from a stated growth rate, not a
  measurement — including the figure for what a pruned room settles at.
- Socket fan-out via `npm run bench` — the figure in §5 came from a scratchpad rig that no longer
  exists, and should be re-measured before anyone plans against it.
