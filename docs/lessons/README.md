# Lessons

95 observed failures, moved verbatim out of `CLAUDE.md` on 2026-08-08 — where they had grown to
123 KB and were being re-sent on every turn of every session, mostly to answer questions about
something else.

**They were moved, not pruned.** Nothing was summarised, softened or dropped; the wording is the
value, because nearly every one of these is *silent* — green suite, plausible readout, wrong music —
and the recorded symptom is what makes it recognisable the second time.

| File | Governs | Entries |
|---|---|---|
| `strudel-engine.md` | `runtime.ts`, `audio.ts`, anything emitting a chain | 19 |
| `loopgraph-equiv.md` | `packages/loopgraph/`, `spikes/`, `tools/ingest/`, `docs/specs/` | 18 |
| `editor-ui.md` | `apps/prototype/src/loop/*.tsx`, `loop.css`, the hooks, `src/soak/` | 21 |
| `song-model.md` | `packages/sequencer-model/src/` | 17 |
| `server-collab.md` | `apps/server/`, `session.ts` and its neighbours | 14 |
| `guards-and-tests.md` | any source scan, benchmark, or periodicity fixture | 6 |

The sixth file is the one to read even when it is not your area: it is the collection of ways a
**green test in this repo has meant nothing**, and four of the five entries were found only by
running a negative control.

`CLAUDE.md` keeps the handful that must fire without anyone opening a file — D12, the untrusted
command, the AGPL boundary, the scheduler's thread — plus a path table naming which file governs
which directory.

## Adding one

Append to the matching file, in the house style: the **observed symptom** first ("reported as *my
changes make it through without any delay*"), then the mechanism, then the generalisation. A lesson
with no symptom is a preference, and this directory is not for preferences.
