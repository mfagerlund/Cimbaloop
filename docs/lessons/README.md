# Lessons

255 observed failures, counted 2026-08-31. The first 95 were moved verbatim out of `CLAUDE.md` on
2026-08-08 — where they had grown to 123 KB and were being re-sent on every turn of every session,
mostly to answer questions about something else. Everything since was written here.

**They were moved, not pruned.** Nothing was summarised, softened or dropped; the wording is the
value, because nearly every one of these is *silent* — green suite, plausible readout, wrong music —
and the recorded symptom is what makes it recognisable the second time.

| File | Governs | Entries |
|---|---|---|
| `strudel-engine.md` | `runtime.ts`, `audio.ts`, anything emitting a chain | 20 |
| `loopgraph-equiv.md` | `packages/loopgraph/`, `spikes/`, `tools/ingest/`, `docs/specs/` | 18 |
| `editor-ui.md` | `apps/prototype/src/loop/*.tsx`, `loop.css`, the hooks, `src/soak/` | 83 |
| `song-model.md` | `packages/sequencer-model/src/` | 33 |
| `server-collab.md` | `apps/server/`, `session.ts` and its neighbours | 53 |
| `guards-and-tests.md` | any source scan, benchmark, or periodicity fixture | 48 |

Counts are entry bullets, `grep -c '^- \*\*' docs/lessons/<file>.md`, taken 2026-08-31. They go up;
re-measure rather than quoting this table.

The sixth file is the one to read even when it is not your area: it is the collection of ways a
**green test in this repo has meant nothing**. Its oldest rule is *run the negative control*, and
the control is named in seven of its 48 entries — including the 2026-08-28 audit that asked "could
this pass while covering nothing?" of all forty filesystem-reading guards at once and found nine
that could.

`CLAUDE.md` keeps the handful that must fire without anyone opening a file — D12, the untrusted
command, the AGPL boundary, the scheduler's thread — plus a path table naming which file governs
which directory.

## Adding one

Append to the matching file, in the house style: the **observed symptom** first ("reported as *my
changes make it through without any delay*"), then the mechanism, then the generalisation. A lesson
with no symptom is a preference, and this directory is not for preferences.
