# Cimbaloop — Roadmap

Status: **active build order, agreed 2026-08-05.** This document decides *what order* the four
remaining bodies of work happen in and *what has to be true* before each one is called done. It
does not replace [`COLLABORATIVE-SEQUENCER.md`](COLLABORATIVE-SEQUENCER.md), which remains the
product brief — but where its §12 delivery phases and this document disagree, **this document
wins**, and §3 below says exactly where they disagree and why.

Phases here are numbered **R0–R5** deliberately. `PLAN.md` has Phases 0–5, `SONG-MODEL.md` has
Stages 0–4 and `COLLABORATIVE-SEQUENCER.md` has Phases 0–6; three overlapping numbering schemes is
already one too many, and an unqualified "Phase 2" in a commit message currently means nothing.

## 1. The four bodies of work

Asked as four, and they are not four independent options — two of them constrain the others.

| | | |
|---|---|---|
| **Library** | Many songs rather than one: named, listed, opened, duplicated, deleted, all local | R1 |
| **Server** | Accounts, projects, cloud persistence | R4 |
| **Collaboration** | Two to four people editing one song live | R3 spike, R5 production |
| **Mixer** | "Several LPFs. A nice LPF editor. Same LPF for all tracks? One per track? Multiple connected to several tracks?" | R2 |

## 2. How this order was arrived at

Two reviewers answered the same brief independently and without seeing each other: the Codex CLI
(a different vendor's model) and an Opus-class subagent with no memory of the authoring. Each was
told to verify claims against the code and to disagree with the existing documents where it had
grounds. Both did.

They agreed, independently, on: the library first; the mixer's **schema** frozen before anything is
stored on a server or replicated; no routing graph; collaboration last and loopback-first; and that
the seventeen closure-based gestures in `App.tsx` are the real blocker for collaboration.

They disagreed on one thing — whether the server precedes the collaboration spike. The resolution
taken here is in §3.3.

Everything in §4 below was verified by reading `node_modules` directly, not from documentation.

## 3. Where this departs from `COLLABORATIVE-SEQUENCER.md` §12

Three departures, all deliberate.

### 3.1 A local multi-document phase is inserted, which §12 does not have

§12 goes from Phase 1 (local trust, one song) straight to Phase 2 (accounts and cloud projects).
That means the first time "open a different song" exists, it exists *behind* authentication,
network latency, permissions and a provider adapter — so every failure is ambiguous, and the
singleton wiring in `App.tsx` gets replaced anyway. The library is where document identity,
switching, deletion and schema migration get settled, and none of those questions is easier with
a server attached.

### 3.2 The mixer's schema is inserted before durable network data

§12 does not mention the mixer at all. §4 below shows it is a **schema** question, not a UI
question, and a schema change made after data lives on a server and is replicated between peers
costs a migration across heads, snapshots, events and connected replicas. Made now, it costs a
`SCHEMA_VERSION` bump and one `shapeSong` case.

### 3.3 The collaboration spike is pulled ahead of publishing, history and forks

§12 runs Phase 2 (accounts, folders, tags, invitations) and Phase 3 (revisions, publishing,
licensing, forks) *before* the Phase 4 protocol spike. That is months of commodity product
furniture — all buildable, none of it validating the product thesis — ahead of the one piece of
work that can falsify the plan.

The spike as specified in `specs/collaboration-protocol.md` needs **no network at all**: an
in-memory authority, two optimistic replicas, a loopback transport. It can therefore run before
the server exists.

❗The reviewer who argued the other way was right about scope, and that survives here: the *spike*
needs no server, but *shipping* collaboration does. Hence R3 (spike, no network) and R5
(production, after R4).

## 4. The mixer, as this engine actually is

Measured against the installed packages — `superdough@1.3.0`, `@strudel/core@1.2.6` — by reading
them. This section is the reason R2 exists as its own phase and the reason it is small.

### 4.1 `lpf` is per voice. There is no shared LPF node anywhere

`lpf` is an alias for the event property `cutoff` (`@strudel/core/controls.mjs:1204`). For every
hap, `superdough` pulls a `BiquadFilterNode` from a pool (`superdough.mjs:347`) into *that voice's*
FX chain and sets it from the hap's `cutoff` (`:660`). Every sounding event owns its filter.

So **"the same LPF on three tracks" cannot be one filter filtering their sum.** It is three filters
per note, all set to the same number.

❗The loss from that is smaller than it first appears, and the correction is worth recording because
the intuitive answer is wrong: a biquad is **linear and time-invariant**, so filtering each track
and then summing is mathematically identical to summing and then filtering. For a *static* filter a
shared value genuinely is a shared node, audibly. The difference only becomes real for a per-note
filter envelope (each voice's filter restarts at its own onset, so the voices are no longer
time-invariant with respect to each other) or for the nonlinear ladder/drive filter types. Since
`Track.lpf` is a static number today, a named shared LPF is **honest, not a compromise**.

### 4.2 What is genuinely orbit-global

`class Orbit` (`superdoughoutput.mjs:19`) owns exactly one of each, shared by every event on that
orbit:

| | |
|---|---|
| `reverbNode` | `getReverb` (`:69`) — regenerates the shared impulse response when `roomsize`/`roomfade`/`roomlp`/`roomdim` change |
| `delayNode` | `getDelay` (`:53`) — `setValueAtTime` on the shared node for `delaytime`/`delayfeedback` |
| `djfNode` | `getDjf` (`:41`) — the one true bus filter, see §4.3 |
| output gain | `duck` (`:102`), targeted by `duckorbit` (`controls.mjs:971`) |

`room` and `delay` **amounts** are per-event sends into those shared nodes. Everything else a mixer
would want — gain, pan, cutoff, resonance, shape, crush, vowel, tremolo, phaser — is per event.

**P9 is a gift here.** One orbit per track means orbit-global *equals* track-global, so per-track
reverb and delay sends are safe and nearly free — `room` and `delay` are already in
`FULL_VOCABULARY` and emitted by nothing.

❗**Per-cell `room`/`delay` must be refused.** A control pattern on an orbit-global parameter
regenerates the impulse response per event; that is the measured trap already recorded in
`CLAUDE.md`. `CELL_CONTROLS` must not grow these two.

### 4.3 `djf` is a real bus filter, and it leaks

`getDjf` splices a worklet into the orbit's summing node, so it filters everything on that orbit.
`DJFProcessor` (`worklets.mjs:313`) takes `0..1` — `0.5` is bypass, below is lowpass, above is
highpass, resonance fixed at `0.1`, cutoff `(v*11)^4`. It is a DJ filter knob, not an editable
filter, and it is the only genuinely shared filter reachable without changing routing.

❗**The node is created lazily and never removed** (`if (this.djfNode == null)`), and it retains the
last value any event gave it. A track that sends `djf` intermittently leaves its bus filtered.
Same family as the reverb-regeneration trap; if `djf` is ever offered, it must be emitted on every
event of the track or not at all.

### 4.4 A real shared filter is possible, and is a trap

Any event can `.bus(n)` to send its post-FX signal into a numbered bus (`superdough.mjs:956`), and
the special sound `s("bus").n(3)` receives that bus and plays it through a **full event FX chain**,
including `cutoff` (`synth.mjs:372`). That is a genuine shared filter over several tracks' sum.

It is not a mixer insert, and the reason is in the receiver: it is a **scheduled voice with an ADSR
and a lifetime** — `holdend = begin + value.duration`, then `bus.disconnect(envGain)`. A persistent
insert would need a hidden, gapless receiver layer per bus, costing an orbit each under P9,
restarting its filter state at every retrigger, with each source track's dry path suppressed or the
track is heard twice. **That is engine work, not UI work, and it is out of scope.** Both reviewers
reached this independently.

### 4.5 ❗The question was misread, and the real one is much smaller

The brief that produced §4.1–§4.4 asked what "several LPFs connected to several tracks" could be, and
both reviewers answered it well. **It was the wrong question.** Corrected by the owner, 2026-08-05:

> the goal is several lpf values **on a track**

That is per-step filter automation on one track — a *lane*, not a routing graph. Nothing in §4.1–§4.4
is wrong, and §4.2's per-cell refusal and §4.4's rejection still stand; they are simply about a
feature nobody asked for. The consequences are all favourable:

- **The model already does it, completely.** `Cell.lpf` overrides `Track.lpf`; `rowChain` emits
  `control('lpf', cells.map(c => cellLpf(row, c) ?? LPF_OPEN), …)`, a mini pattern carrying the same
  `@` weights `slotsOf` gives the sound — so a tie cannot slide the values off their steps — with
  `LPF_OPEN` where a step has no filter, because a `~` in a control pattern lines up with nothing and
  **deletes the hit** rather than leaving it unfiltered. `rev` is forced after the controls for the
  same reason. Every trap in this family is already paid for and tested.
- **What is missing is the editor.** Today a per-step value is a `<select>` of six fixed cutoffs
  (`CUTOFFS`), one step at a time, behind a right-click on the cell. That is not "a nice lpf editor"
  by any reading.
- **So R2 is a UI phase over a working model**, not the 2–3 weeks of schema work §5 budgeted. The
  schema freeze still matters, but it is now a much narrower question — see §4.6.

### 4.6 ❗What the corpus says, and it falsifies the obvious design

The obvious reading of "several lpf values on a track" is a **drawn lane of per-step values**, and
that reading was about to be built. Measured over the vendored corpus first, per house rule. It is
the **least** used filter form there is.

**31 real tunes. 13 use a low-pass at all, 20 calls between them:**

| Form | Tunes | Docs (606) |
|---|---:|---:|
| a plain number — `.lpf(800)` | **10** | 43 |
| a **signal** — `sine.range(200,2000).slow(8)` | **10** | 14 |
| `<400 2000>` — one value per *cycle* | 0 | 5 |
| **per-step — `.lpf("200 1000 200 1000")`** | **0** | 5 |

Zero. Not rare — absent. And it is not a filter-specific quirk: **only 2 of 31 tunes use a per-step
control pattern of any kind** (`gain`, `pan`, `speed`, `lpf` — `amensister` and `loungeSponge`),
while **11 of 31 use a signal-driven control**. The editor's per-step control machinery, which is
built and works, is a facility real compositions barely touch.

**The sweep is one idiom with four parameters, and the corpus fixes every default:**

```
<shape>.range(lo, hi).slow(n)
```

- shape (n=24): `sine` 11, `saw` 6, `perlin` 4, `tri` 2, `cosine` 1
- `slow(n)`: median **7**; bimodal — `1` in 7 cases (a sweep per cycle) and 7/8/16 in 14 cases
  (a sweep across *bars*, an arrangement-scale movement)
- range: `lo` median **300** Hz (min 100), `hi` median **4000** Hz (max 5000)

So a defensible default is `sine.range(300, 4000).slow(8)`, and the control is a small panel — shape,
two ends, a rate — not a lane.

**The second most common thing after the raw number is a per-note filter envelope**: `lpenv` in
**7 of 31** tunes, `resonance` in 4, `lpq` in 2. Neither is exposed by the editor and neither is in
`FULL_VOCABULARY`, which has `lpf` and `cutoff` and nothing else.

❗**The honest caveat, and it cuts the other way.** This corpus is Strudel's own repository, so it
measures what is *easy to type*, not what is musically wanted. Writing `sine.range(…)` is one line;
typing sixteen filter values by hand is tedious in text and trivial in a grid — which is precisely
the gap a graphical editor exists to close. D9 is this project's standing warning about inferring
design from a found corpus, and it applies here. But 0-of-31 against 10-of-20 is too wide a gap to
build against, and the sweep costs less than the lane.

### 4.6.1 What R2 should build, in this order

✅ **Confirmed 2026-08-05.** The sweep goes first, over the original "several `lpf` values on a
track" framing — the time-varying reading, not the per-step one. The per-step lane is not cancelled,
it is last, and §4.6's caveat above stands as the argument for revisiting it if the sweep turns out
to be the wrong shape in the hand.

1. ✅ **`lpf` as a slow sweep** — **BUILT 2026-08-05.** Half of all filter use in real tunes, and it
   was absent from the editor. `Track.lpf` is a `Filter` — a number, a `Sweep`, or off — and a sweep
   is `{shape, from, to, slow}` emitting `sine.range(300, 4000).slow(8)`, defaults from the census
   above. `cosine`, `perlin` and `range` joined `FULL_VOCABULARY` (`sine`/`saw`/`tri`/`square`/`slow`
   were already in). All deterministic; none is live-state, so `signals.ts`'s behavioural gate is
   unaffected — but ❗**`perlin` is aperiodic**, so a track sweeping with it can never be a level's
   removable layer. Panel: shape, both ends, rate, and the sweep **drawn**, since it is the one
   control whose value is a shape. The precedence rule R2 asks for is **D15**: one authority per
   track, so a swept track has no per-step filter and the step panel declines visibly.
   ❗It was a **new argument kind** for `argText` — an unquoted expression, where every existing op
   takes a number or a string, exactly the trap `.scale("C3:minor")` sprang from the other side.
   Emission is now `chainText`/`sourceText`/`argText`, mutually recursive, and `rowText` is one call
   into it.
   ❗**Found while building, and recorded in D15:** a signal is sampled at the **beginning** of its
   span (`signal.mjs:19`), not the middle — the test asserting it was written the other way round and
   the engine corrected it. And the day `Track.lpf` stopped being a scalar, both derived comparisons
   in `song.ts` broke: `chainKey` stringified a `Sweep` to `[object Object]` (a memo returning the
   *wrong chain*, silent) and `sameTrack`'s `===` reported every equal sweep as a change (a re-parse
   per render, on the scheduler's thread). `filterKey` is the one reading both now use.
2. ✅ **`lpenv` + `resonance`** — 7 and 4 of 31. Per-note filter envelope; the acid/pluck sound.
   **BUILT 2026-08-06.** `Track.resonance` and `Track.lpenv`, emitted under their full names
   (`.resonance(12).lpenv(-4)`) rather than `lpq`/`lpe`, since a row's readout is a teaching surface.
   Both were already in `equiv`'s whitelist — not by luck: `lpf` registers as the array
   `['cutoff','resonance','lpenv']`, so the fan-out rule had pulled them in.
   ❗**Three findings from measuring before building, all of which would have been wrong by
   guessing.** (a) **Resonance's range is 8–20, not 0–1.** superdough's default `q` is 1 and the
   *ladder* worklet clamps its resonance to `0..1` (`worklets.mjs:302`) — but the default model is
   `12db`, a biquad whose `Q` is assigned unclamped, and the corpus's six uses are 8, 10, 10, 10, 12,
   20. A 0–1 slider would have exposed the bottom 5% of the control and read as broken. (b) **Six of
   the seven `lpenv` uses are negative** (`-4 -4 -4 -2 -2 -2 2`), i.e. start bright and fall, so the
   control is symmetric and names both directions instead of offering a magnitude. (c) **Both do
   nothing without a cutoff** — `superdough.mjs:659` wraps the whole filter block in
   `if (fx.cutoff !== undefined)` — so `rowChain` declines to emit them when `lpf` is off and the
   panel disables them with the reason, keeping the stored values (D15's discipline).
   ✅ **`lpattack` followed, through §8's front door** — owner's call 2026-08-06, **D17**. All 7
   corpus uses of `lpenv` also set it (0.1–0.2 s against superdough's 5 ms default), which is the
   difference between a filter that swells and one that snaps. It was absent from `equiv`'s control
   whitelist, so it cost the major bump `equiv.md` §8 requires — **`equivVersion` 1.0.0 → 2.0.0** —
   with the mandated re-run kept as a job (`apps/prototype/src/revalidate.test.ts`) rather than as a
   claim. Result: **no curated level's known-good answer moved** (100.00 → 100.00 on all five), while
   an attempt differing *only* in `lpattack` went **100.00 → 66.67** — i.e. at 1.0.0 a filter
   envelope that swells and one that snaps compared **equal**. `lpdecay`/`lpsustain`/`lprelease` stay
   out at 0 corpus uses, recorded as a test rather than left as a gap.
   ❗**Emitting the attack alone would CREATE an envelope.** `createFilter` sets `hasEnvelope` if any
   of its five inputs is defined and then defaults the depth to one octave, so `.lpattack(0.15)`
   beside `lpenv: 0` is a whole envelope from a control about timing. It is emitted only inside the
   `lpenv` branch and the panel disables it until there is an envelope — the same shape as `room`'s
   `0`-emits-nothing rule, and the generalisation is in D17.
3. ✅ **`hpf`** — **BUILT 2026-08-07**, and it was not on this list, which is the point of it.
   Owner's call after the wild sample (D18) put the high-pass in **24% of 737 saved sets** — more
   than the resonance shipped as item 2, and against **1 of 31** tunes in the census. `Track.hpf` is
   the same `Filter` union as `lpf`, so sweeps came free; 150 of the 681 measured call sites are
   already `sine.range(…)`.
   ❗**It is gated on itself, not on `cutoff`.** `superdough.mjs:696` is
   `if (fx.hcutoff !== undefined)`, a *sibling* of the `cutoff` block at :660 rather than a branch
   inside it — two independent biquads, either usable alone. So this is a second `Filter` rather than
   a mode on the first, nothing about it is disabled by `lpf`, and a track setting both hears only
   what lies between them. Had the nesting gone the other way the whole shape would be different,
   and the emitted source looks identical either way.
   ❗**No resonance and no envelope beside it, measured rather than deferred.** `hpf` registers as
   `['hcutoff','hresonance','hpenv']` and all three were already whitelisted, so offering them cost
   nothing procedurally — but across the 737 sets `hresonance`/`hpq` occur **zero** times and `hpenv`
   once. The low-pass earns three controls because it is used with three; this one is used as a
   number. Cutoff list is measured too and is *not* `CUTOFFS`: the distribution is broad, not peaked
   — median 2000, p10 300, p90 7000, with **106 of 532 above 6400 Hz** — because the low end thins a
   part and the high end keeps only air, and those are two common jobs rather than one range.
   ❗Free on the governance side, and only by luck of the fan-out rule: `hcutoff`, `hresonance` and
   `hpenv` are all already in `equiv`'s whitelist, so unlike `lpattack` (D17) this cost **no
   `equivVersion` bump and no re-run**. Both `song.test.ts` negative controls were run again — the
   probe table failed by name on the missing field before the probe was added, then `chainKey` and
   `sameTrack` each failed by name when broken deliberately.
4. **A per-step lane** — last, and possibly never. The model already supports it; if it is built it
   should be because a graphical editor makes it worth doing, not because the corpus asked.

❗Item 2 is where §4.1's correction stops applying. A **per-note filter envelope makes each voice's
filter time-varying relative to the others**, so filtering each track and summing is no longer
identical to summing and filtering. "A shared value is a shared node" holds for a static filter and
fails the moment `lpenv` exists — so if envelopes ship, §4.1 needs revising and a shared-filter
design becomes a real question again rather than a refused one.

### 4.7 Therefore

The three readings of the original question are three different-sized commitments:

| Reading | What it is | Schema change | Verdict |
|---|---|---|---|
| One LPF per track | A per-track value stamped on every note | None — `Track.lpf` already persists | **Build in R2** |
| The same LPF on several tracks | A named, linked value; still N filters, audibly identical for a static filter (§4.1) | Effect ids, typed params, ordered assignments | **Decide the shape in R2** |
| Several LPFs wired to several tracks, as real routing | §4.4's bus receiver, or shared orbits (which is O8) | Large | **No** |

## 5. Phases

Each phase has an **entry**, the **work**, and a **signoff** — a checkable list, ending with a line
that a human has to countersign. A phase is not done because its tests are green; several of these
gates are explicitly things no test can substitute for, which is the lesson Phase 0 already taught.

Costs are **provisional estimates**, marked as such per house style. Nothing here has been measured.

---

### R0 — Close the gate that is already owed ✅ SIGNED OFF 2026-08-05

**Entry:** none. This is outstanding work, not new work.

`COLLABORATIVE-SEQUENCER.md` §12 Phase 1 and `SONG-MODEL.md` §8 Stage 3 both have exit criteria
that have never been run. Everything after this builds on an instrument whose central performance
claim is unverified.

**Work**

- The **browser soak**: a scripted workload at a stated cps on a stated device, console captured,
  over a song with at least six sections. Zero `skip query: too late`.
  ❗`skip query: too late` is a bare `console.log` in `cyclist.mjs` and is **not** on the
  `strudel.log` event channel, so `onStrudelLog` cannot see it. The soak has to read the console.
- ❗An **uncached control run** that is *expected to fail* — with the `partChain` memo and the
  `Chain → Pattern` cache disabled. A soak that passes both ways has measured a gentle workload,
  not a working cache. This is the same discipline as `rebuild.test.ts`'s control run.
- Include a **filter-knob drag** in the workload. A mixer knob invalidates the `partChain` memo
  (`sameTrack` includes `lpf` and `gain`), re-parsing every section that track plays in, per 60 ms
  coalesce tick, on the scheduler's thread. That is the bug `coalesce()` exists for, and R2 is the
  most natural way to walk back into it. Measuring it here means R2 has a baseline.
  ❗**There is no filter knob to drag.** The track's `lpf` is a `<select>` today
  (`menus.tsx:705`) — which is half of what R2 is for. The soak drags **`gain`** instead, and the
  substitution is exact rather than approximate: `sameTrack` lists `lpf` and `gain` side by side, so
  either invalidates the same memo the same way. When R2 makes the filter continuous, the workload
  changes one selector and the baseline still applies.

**Built.** `npm run soak`, then press *run*. `apps/prototype/src/soak/` — `fixture.ts` builds the
six-section song and seeds it through `serialiseSong` so the app's own `readSong` admits it,
`workload.ts` splits the schedule (pure, tested) from the DOM driving (impure, and reports whether
it found anything), `monitor.ts` patches the console because `skip query: too late` is not on the
`strudel.log` channel, and `Soak.tsx` mounts the **real editor** and drives its real markup.
`soak.test.ts` asserts everything the run's honesty depends on. The cache toggle is the control run;
`App` takes a `runtime` prop for that and no other reason.
- The **playtest**: a person builds a two-minute arrangement from four sections without opening the
  source panel.

❗**Both runs are in and the gate as written cannot be met — see `DECISIONS.md`, "the browser soak,
both runs".** Cached 250 parses, uncached 2098, **zero dropped ticks either way**. The cache is
confirmed on the parse count (8.4×, the deterministic measure); the drop count could not confirm it,
because a tick is dropped only by a **single synchronous block longer than the scheduler's 200 ms
lookahead** — a hardcoded `0.1 + 0.1` in `Cyclist`'s `createClock` call — and hundreds of separate
commits, however many parses they total, never block that long. `late` is a single-block measure,
not a throughput one.

That makes the uncached run a control for the **cache**, not for the **instrument**: `late: 0` from
a healthy editor and `late: 0` from a monitor that never matches the string read identically. The
signoff below therefore asks for a **positive control** instead — block the thread past the lookahead
and the scheduler must report.

✅ **It has been run and it proves both.** A 400 ms block once per cycle produced **78 dropped ticks
from 15 blocks, 5.2 per block against a predicted 5**. The monitor sees the failure it exists to
see, so the two clean sheets are real results, and the lookahead model is confirmed to within a
tick rather than merely in direction.

**Signoff**

- [x] Soak run recorded: device, cps, section count, duration, console captured, zero `skip query: too late`.
- [x] Control run recorded, with the numbers. ❗It did **not** fail, and the replacement for
      "expected to fail" is the parse count: 250 against 2098. The original wording assumed the drop
      count was sensitive to load, which the scheduler's source says it is not.
- [x] ❗**Positive control run and passed** — 400 ms × 15 blocks, 78 dropped ticks, 5.2 per block
      against a predicted 5. The instrument is proven and so is the model behind the prediction.
- [x] Playtest run; **it works out**. The one observation — a section cutting a part longer than
      itself, silently — is recorded under Measured and is built: `clippedIn`/`barsNeeded` and the
      `✂` on the section chip, amber and not red, because clipping is legal.
- [x] ❗The Phase 0 playtest observations from 2026-08-04 are **declared LOST** (2026-08-05).
      Nobody remembered them and nothing has surfaced; the 2026-08-05 session above is Phase 3's
      brief in their place. Recorded under Measured with the rule that follows from it — **a
      playtest's write-up is part of the playtest**, since a signoff box pointing at a memory can
      only ever be closed by declaring a loss.
- [x] **Countersigned:** the instrument holds under a real arrangement. — *Mattias, 2026-08-05.*

*Estimate: 2–3 days, provisional.*

---

### R1 — The local library ▸ BUILT 2026-08-05, awaiting countersign

**Entry:** R0 signed off.

**Work**

- `Song` gains `projectId`, `createdAt`, `updatedAt`. Cheap now; a migration later.
- An **async `ProjectStore`** interface, per `COLLABORATIVE-SEQUENCER.md` §8.1, with an IndexedDB
  adapter. The local library is the first implementation of the interface the server will later
  implement again — not throwaway UI.
- One-time migration of the existing `cimbaloop.song.v1` localStorage song into the store.
- List, open, rename, duplicate, delete. Quota and async-failure handling.
- ❗**Opening a song uses `reset`, not `set`.** Undo crossing between two different pieces of music
  lands every later redo in whichever one the pointer happened to be in — the rule `App.tsx`
  already follows for file import.
- ❗**The restore-in-initialiser rule survives.** `useState(loadSong)` assumes a synchronous read;
  IndexedDB is async. Either gate the boot or keep a `last-open` mirror in `localStorage`. Reading
  the autosave in an effect renders the starter beat first and puts the load in the undo stack.

**Built 2026-08-05.** `song.ts` carries the three identity fields at `SCHEMA_VERSION = 2`;
`library.ts` is the interface plus a map adapter, `idb.ts` the IndexedDB one, `useLibrary.ts` the
React side and `Library.tsx` the panel behind **songs N** in the transport. The contract suite runs
unchanged against both adapters.

❗**One finding worth carrying forward: `serialiseSong` now sorts keys at every level.** R1's own
acceptance test compares bytes across a save and a reload, and `JSON.stringify` emits keys in
*insertion* order — so a freshly built song and the same song read back differed by nothing but
where `createdAt` happened to be declared. A byte comparison that also reports an object's
construction history cannot prove a song survived, which is the one job it has here.

**Signoff**

- [x] `readSong`/`checkSong` is the only path into the app for a stored song. No `JSON.parse(…) as Song` anywhere.
      Guarded by a **source scan** (`library.test.ts`, "there is one door") rather than a runtime
      test, because the claim is about doors that have not been built yet.
- [x] A song created, closed, reopened and duplicated survives a browser restart with byte-identical `serialiseSong` output.
      ❗**Headlessly**, against the real adapter under `fake-indexeddb`, including a second
      `idbStore` over the same database — which is what proves nothing is being held in a JS map
      beside it. The fake is in-memory, so *a browser actually restarting* is the one part of this
      line a test cannot make; it is checked by hand at the countersign below.
- [x] The one-time migration is tested from a real v1 payload, and is idempotent.
      It is `stamps()` inside `readSong`, not a separate pass — every path into the app already
      comes through there, so there is no second door and no "have we migrated" flag to rot.
- [x] Quota exhaustion produces a message, not a blank editor. Nothing in the store throws; a
      failure is a value with a `fault` of `quota`/`unavailable`/`failed`, reported once per
      distinct message, and the mirror is written *first* so a full disk costs the list rather than
      the song on screen.
- [ ] **Countersigned:** put in front of 6–8 people for two sessions a week apart. Success is at
      least five creating a second song, reopening the intended one, and recovering after a reload
      with **zero export/import coaching and no lost work**. ❗If people do not return to a second
      song, cloud organisation is premature and R4 should be reconsidered before it is built.

*Estimate: 1–2 weeks, provisional.*

---

### R2 — The mixer, narrowly ✅ SIGNED OFF 2026-08-07

**Entry:** R1 signed off. §4 is the brief.

❗**Entered on R1's technical work, not on its countersign** — which is a human gate (6–8 people,
two sessions a week apart) and remains open. Recorded rather than waived: if the countersign comes
back badly, R2's work sits on a library whose shape may move.

**Work**

- ✅ A **per-track LPF editor** worth using — cutoff **and a sweep**, drawn, with the value legible.
  Built 2026-08-05; see §4.6.1 item 1 and D15. No schema change was needed for the fixed cutoff or
  the per-cell overrides; the sweep adds a structure to `Track.lpf`, which `readSong` shapes and
  `filterKey` compares. **Resonance and the envelope followed as item 2 on 2026-08-06**, with
  `lpattack` measured and held back for the `equiv`-whitelist reason recorded there.
- ✅ Per-track `room` and `delay` sends (§4.2). Free, safe under P9, and already in the vocabulary.
  Built 2026-08-06 as two sliders in the track panel, emitted as scalars. ❗**`0` emits nothing
  rather than `.room(0)`** — `superdough.mjs:937` gates the whole reverb block on `room > 0` with no
  default, so a dry track must stay *unconnected* to the bus rather than connected and sending
  nothing. `delay` takes superdough's own `delaysync` of 3/16 cycle and feedback of 0.5, which are
  tempo-relative and are also the block's gates, so the amount is the whole control.
  ❗Adding two fields to `Track` meant editing **five** enumerations of its fields, of which the
  compiler can only see three: `chainKey` joins fields into a string and `sameTrack` `&&`s
  comparisons, and both compile fine with one left out — the two failure modes D15 recorded. The
  guard is `song.test.ts`'s "every field of the mix is accounted for", enumerated from `TrackMix` at
  runtime so a *future* field with no probe fails by name, and both its negative controls were run.
- ✅ ❗**Freeze the effect schema**, whether or not the UI exposes it: are effects *values on
  tracks*, or *named objects with ids, typed parameters and ordered assignments*? This is the whole
  reason R2 precedes R4. **Decided 2026-08-06 as D16: values on tracks**, no registry and no ids —
  and `SCHEMA_VERSION` stays at **2**, because nothing about the decision changes a byte and a bump
  would spend the signal a real migration wants. The escape hatch is measured rather than assumed:
  item 1 widened `Track.lpf` from a scalar to a structure for one shaper function and no bump, so a
  later `{ref}` arm is the same size of change.
- ✅ Define precedence against the **existing per-cell `lpf` override** (`CELL_CONTROLS`, `cellLpf`,
  emitted with the `LPF_OPEN` fallback). A named shared filter and a per-cell override are two
  authorities over one value and the rule has to be written down. **Written down as D15**, for the
  sweep: one authority per track, the step panel declines visibly, and the stored overrides survive
  the sweep so turning it off gives them back. A *shared* filter is still undecided — that is the
  schema-freeze item below.
- ✅ Refuse per-cell `room`/`delay` explicitly, with a test. `model.test.ts`, "§4.2 — neither is a
  per-cell control, and `CELL_CONTROLS` is where that is enforced": the list is the mechanism (the
  step panel enumerates it, `clearCellControl` clears from it, `isCustom` marks a corner from it), so
  the list is what is asserted, plus a cell carrying a smuggled `room` key reaching nothing.

**Signoff**

- [x] The effect schema decision is recorded in `DECISIONS.md` with its rejected alternatives.
      **D16**, 2026-08-06 — values on tracks; the two rejected shapes are the id registry and the
      stubbed-empty `effects: {}`.
- [x] A filter drag under the R0 soak workload produces no `skip query: too late`, measured against
      R0's baseline. **Run 2026-08-06, Firefox 152, 12 cores: 64 s, 7 cycles, `late 0`, 267 commits,
      169 parses, every gesture 100% found — `slide 480/480`, `filter 8/8`.** The control runs were
      *not* repeated and did not need to be: nothing in this change touches the monitor or the
      cache, and both were signed off under R0 on 2026-08-05.
      ❗**The first run of this could not be read, and that is the finding.** It came back PASS with
      `slide 900/900` and 297 parses against R0's 250 — equally consistent with a drag the caches
      absorb and a drag that never arrives, because `found` is a claim about the *element*, not
      about the framework agreeing an event happened. `Run.commits` counts `evalDoc` (via the one
      `stack` no cache can skip) and settles it: **38.1 commits per cycle against ~19 for a cycle
      with no drag in it.** A gate that cannot distinguish success from a dead instrument is the
      failure mode this whole soak is built against, and it had one more instance in it.
      ▸ **The workload is now the one this line describes** (2026-08-06): the cycle
      opens a track's panel, switches its filter to `sweep`, and drags `resonance` for a second at
      60 Hz — strictly heavier than the `gain` drag it replaces, since a swept track also redraws
      `SweepDraw`'s path per commit. Only the run itself is outstanding, and it needs a browser.
      ❗**Building it found that the drag had never reached the app.** R0's step did
      `slider.value = x` and dispatched an `input` event; react-dom installs its own `value` setter
      on every tracked input, so the assignment updates the value tracker as a side effect,
      `updateValueIfChanged` then answers "nothing changed", and `onChange` is never called. Sixty
      events a cycle, `found: true` every time, and the app heard none of them — the flattering
      failure `Outcome.found` exists to catch, through the one door it cannot see. `setValue` calls
      the *prototype's* setter, which the node's own property shadows. **So R0's soak measured a
      workload with no drag in it**, and its `late: 0` covers painting, panels, section switches and
      mutes only. That does not reopen R0's signoff — the positive control proved the monitor, and
      the parse-count control proved the cache, neither of which depends on the drag — but the drag
      is unmeasured until this line is ticked, and it is the gesture R0 said was the point.
- [x] Per-cell `room`/`delay` is refused by a test that names §4.2 as the reason. `model.test.ts`,
      2026-08-06.
- [x] No routing graph was built. §4.4 stands as the recorded reason. Confirmed 2026-08-06: every
      effect R2 shipped is a scalar or a shaper on a `Track`, D16 froze that shape, and nothing in
      the code has an effect id, a receiver or an assignment order.
      ❗**One measurement from the drag that bears on §4.1 and is worth carrying into R3.** A track
      control is an op on the outside of the chain, so it *looked* as though a drag would leave the
      part's mini string alone and cost nothing after the first commit. It does not: `rowChain`
      rebuilds the whole chain, mini node included, so **every commit of a drag re-parses every part
      that track plays** — six in the song document, one in the section document you edit against
      (`rebuild.test.ts`, both directions pinned). What keeps a 60 Hz drag survivable is
      `IMMEDIATE_MIN_MS`'s coalescing, not the cache, which is a thinner margin than it reads as.
      Anything that raises that floor, or adds a continuous control that bypasses it, is a scheduler
      change rather than a UI one.
- [x] **Countersigned:** the filter editor is used, by ear, to make something sound better.
      **Owner, 2026-08-07: "it works as intended and is great."** Note what this gate is and is not
      — it is one person's ear on the surface §4 argued for, which is the whole question R2 asked
      (§4.7's first row) and is not answerable by a test. It says nothing about the sweep being the
      right shape *versus* the per-step lane; §4.6.1 item 4 stays last-or-never on its own terms.

*Estimate: 2–3 weeks, provisional. Actual: 2026-08-05 → 2026-08-07.*

---

### R3 — The collaboration spike, with no network ▸ BUILT 2026-08-07

**Entry:** R2 signed off, so the schema has stopped moving.

This is the phase that can falsify the plan, and it is the reason the server comes after it. **It did
not falsify it.** The write-up, including what was tried and rejected, is
[`R3-FINDINGS.md`](R3-FINDINGS.md); the rewritten spec is
[`specs/collaboration-protocol.md`](specs/collaboration-protocol.md).

**Work**

- ✅ **The protocol spec is rewritten**, not wired up. It addressed `rowId`/`Row`/`Loop` with five
  commands and predated the part/section/occurrence model entirely.
- ✅ **Every gesture is a serialisable command** — §6 below, and the bulk of the work. `SongCommand`
  has 36 variants: 17 structural, 18 cell and part gestures, and `undo`. `App.tsx`'s 18
  closure routes and 3 bypassing `setSong` calls are gone; there is one `command()` door.
  ❗§6.1's table said **17** closure routes and the answer was **18** — the tie gesture arrived after
  the table was written. Third stale count in a week, and the whole argument for §6.3 being a test.
- ✅ **In-memory authority, two optimistic replicas, deterministic collision script.** 21 scenarios,
  **no timers** — delivery is a method call, so every ordering is exact rather than usually-one-way.
- ⏳ **`packages/sequencer-model` is deferred to R4**, with its enabler done and *proved*. See the
  licence finding below: the edit core no longer links Strudel and now boots in a plain Node process
  as a test. What remains is a boundary question, not a move — `model.test.ts` and `song.test.ts`
  verify against the engine, the engine is the app's `runtime.ts`, and `runtime.ts` also holds
  `FULL_VOCABULARY`, so whether the vocabulary belongs to the model or to the host decides where the
  package edge falls.

❗**And a fourth, found by adversarial review *after* 1 400 tests were green: `decide` checked that a
command's targets existed and never that its result was legal.** Eight defects, every one a *valid*
command sequence producing an *invalid* document — a forged `undo` writing arbitrary state, a part
assigned to the wrong track, `sound`/`pitched` through `track.update` because the type is erased
before the wire, unclamped `row.length` and `song.setBase`, `gain: NaN`, a sweep shape that is not a
signal, and `recover` re-applying commands the snapshot already held. The last mints **duplicate
ids**, so `track.add` gave two tracks sharing an orbit — O8, the hazard P9 exists to prevent.
`checkSong` now runs inside `decide`; the rest are clamps. **The property tests could not have found
any of them**, because none was asking whether the model should have been asked, which is the
argument for review as a separate act rather than more tests.
❗**A second review, of the fixes, found six more** — a filter applied to a command with no call
sites while the door in use went unguarded, a validator that locked a room out for good, and a
tightening that made a saved song unopenable through the autosave. **Two rounds, fourteen defects:
writing a guard is about as error-prone as writing the thing it guards**, and one of the fixes' own
compile-time checks was inert until its negative control was run. `R3-FINDINGS.md` §§5.10–5.13.

**The three findings that were not on anyone's list**

- ❗**A pure function that mints an id is not deterministic, and `evolve` must be.** Nine sites in
  `song.ts` mint — painting into a section where a track has no part *creates* one. Two replicas
  applying the same gesture produced two documents while every structural comparison called them
  equal. Fixed with a **seed carried in the command** (`Ids`/`seededIds`) rather than an
  authority-minted id returned in the event, because an authority-minted id changes the identity of
  the thing you just painted into when the acknowledgement lands, taking any selection, open panel
  or undo entry pointing at it.
- ❗**Every `@strudel/*` package and `superdough` are AGPL-3.0-or-later**, and a server linking them
  engages §13's network clause — a different obligation from the client-side distribution D6 parked,
  and one that did not exist when D6 was written. `euclidOnsets` was the single edge pulling the
  engine into `decide`'s import closure.
- ❗**2 144 of 2 144.** `euclid.ts` delegated to the engine because a hand-written Bjorklund had
  disagreed at `(2,5)` and `(4,9)`. Re-measured over every reachable `(k, n)`, an independent
  implementation agrees **exactly**, those two included, with no rotation slack. The old one was
  buggy, not a different defensible reading. `euclid.ts` is now pure, `euclid.test.ts` diffs all
  2 144 against the engine every run with a sensitivity control, and the edit core links nothing but
  `@cimbaloop/loopgraph`.

**Signoff**

- [x] Every gesture has a command, an event, and an end-to-end test. §6's completeness gate passes.
      **36 commands × 5 properties in `commands-cover.test.ts`**, whose table is a
      `Record<SongCommand['kind'], …>` — a variant with no row does not compile, and neither does one
      with no `applyCommand` case. Plus `commands.test.ts`'s comment-stripped source scan, whose
      forbidden set is *enumerated* from `model.ts` and `song.ts` at run time (every export returning
      `Loop` or `Song`) rather than listed. ❗Its first run found a hole in itself: it read
      `export function` only, so `starterSong` — an arrow — was invisible, and with it any future
      mutator written that way. Both declaration forms now, plus a test that every exported arrow
      carries a return annotation, since one without is unreadable to any regex.
      §6.3's mandated negative controls were run and restored — see `R3-FINDINGS.md` §5.6.
- [x] The deterministic collision script converges, with rejection and reconnect exercised.
      **`collab.test.ts`, all ten of §11's scenarios plus undo.** Negative controls: removing the
      replica's rebase reddens 11 of 21; removing the authority's idempotence check reddens exactly
      the lost-acknowledgement scenario.
- [x] Two replicas driven by a scripted collision produce **hap-identical** documents, not merely
      structurally equal ones. **Five documents compared, not two** — the authority's, both replicas'
      `confirmed` and both replicas' `visible` — by haps **plus `cps` plus each layer's id, name,
      orbit and mute**, since tempo is not recoverable from a hap query and a muted layer evaluates
      to silence. The comparison has its own negative control, because a fingerprint that cannot fail
      is the `Outcome.found` failure one layer over.
      ❗**This line's "not merely" is wrong and the gate no longer follows it.** Hap-identity is not
      *stronger* than structural equality, it is **different**: track order is a reading order (P9
      put the orbit on the track so that it could be), so are section names, hues and part ids, and
      all of them are inaudible. Deleting the `track.order` event passed 40 randomised seeds. The
      gate asserts **both** — structure is what convergence means, the fingerprint catches a
      structural comparison written too laxly. Found by a negative control, `R3-FINDINGS.md` §5.7.
- [x] **Beyond what was asked:** 40 seeded runs × 24 randomly interleaved commands, drawn against
      each replica's own *visible* document, all converge — ~960 accepted and >40 refused, counted,
      because a randomised test that generates nothing passes.
- [x] The rewritten protocol spec matches what was built. Its §12 lists the 21 scenarios and its §13
      marks the two acceptance criteria that remain R4's (a real socket, and credentials).
- [x] ❗**The wire is crossed, and this box is no longer blocked** (2026-08-07). Two genuinely
      separate browsers, one relay, one song: *"edits come over immediately … playing the music on one
      instance and editing on the other and my changes make it through without any delay."* — *Mattias.*
      That configuration is the one worth having stumbled into: it puts a **remote edit against a
      running scheduler**, which is the arrangement P1 is most exposed to, since an arriving event is
      a `setSong` and therefore an `evalDoc` on the thread the cyclist wakes on. It held. ❗Not
      measured: the console was not watched for `skip query: too late`, so "no perceptible delay" is
      an ear, not a count — the soak's monitor has never been run with a peer feeding it.
- [ ] **Countersigned:** two people, two browsers, one hacked relay, twenty minutes. Did it feel
      faster than working alone? ❗Still open, and the gap is **two people**, not two browsers: one
      person driving both sides answers "does it arrive" and cannot answer "is this better than
      working alone", which is the question this phase exists to falsify. A "no" is a plan-level
      finding and stops R4/R5 until it is understood.

*Estimate: 2–3 weeks, provisional, plus 1–2 weeks for §6 alone.*

---

### R4 — A thin server ▸ PARTLY BUILT 2026-08-07, and the split matters

❗**What was built is not this phase.** It is the *relay* — centralised storage, the Socket.IO
transport on both ends, and the client wired to it — which is R4's second half plus the transport
this document assigns to **R5**. What was **not** built is R4's first half: accounts, owners, and the
permission matrix its signoff asks for. Both halves are recorded below rather than one being quietly
folded into the other, because the signoff is a checklist and three of its four boxes are still open.

The order was inverted deliberately and on a stated reason: **R3's countersign is blocked on a
transport and on nothing else**, so building the relay unblocks a gate that has been waiting since
2026-08-07, while accounts unblock nothing until somebody wants a project kept *from* someone. The
cost of the inversion is that the authorisation model is a shared token plus an unguessable project
id — an unlisted link — and that is the whole of it. See `apps/server/README.md`.

Storage was also brought forward for a reason outside this document's logic: the songs lived only in
the browser, which is not a place to keep the only copy of somebody's work.

**Built**

- `apps/server/` — one process, one SQLite file (`node:sqlite`, **synchronous**, which is what keeps
  `decide → persist → broadcast` uninterruptible and is why the accepted bound is one process), R3's
  `ProjectAuthority` per room, the HTTP library API, and the socket relay.
- `transport.ts`, `session.ts`, `useCollab.ts`, `useSong.ts`, `Room.tsx`, `config.ts`, `httpStore.ts`
  on the client. `useSong` is the seam: offline the document is `useHistory`, online it is
  `replica.visible`, and nothing downstream knows which.
- `store-contract.ts` — R1's `ProjectStore` contract now runs against **four** implementations:
  memory, IndexedDB, SQLite and HTTP.
- Verified in two real browsers 2026-08-07: join, peer count, an edit crossing in each direction,
  a project the server had never seen adopted and rejoined, undo enabled per actor.

**Not built, and still R4's**

- Accounts, owners, sessions, and the permission matrix. `CIMBALOOP_TOKEN` is one shared secret for
  the whole server and answers only *may you talk to this server*.
- Export, and the restore drill.

**Entry:** R3 signed off, so both the schema (R2) and the command vocabulary (R3) have stopped
moving. That is the whole argument for this order.

❗**R3's countersign cannot be given before this phase exists** — it needs two browsers and a relay,
and the transport is deliberately unimplemented. So R4 is entered on R3's *technical* work, recorded
here rather than waived, exactly as R2 was entered on R1's. If the countersign comes back badly the
protocol moves, and everything built here sits on it.

**Work**

- ❗**Decide where the package boundary falls, first.** R3 deferred `packages/sequencer-model` with
  its enabler proved (the edit core links no AGPL code and boots in plain Node) and one question
  open: `model.test.ts` and `song.test.ts` verify against the engine, the engine is the app's
  `runtime.ts`, and `runtime.ts` also holds `FULL_VOCABULARY`. Whether the vocabulary is part of the
  model or part of the host is the decision; the file move follows from it.
- ❗**The licence question is now load-bearing and is no longer D6's to park.** Every `@strudel/*`
  package and `superdough` are AGPL-3.0-or-later. Client-side distribution is what D6 deferred;
  a server linking them engages §13's network clause, which is a different obligation and did not
  exist when D6 was written. R3 removed the last such edge from the edit core deliberately — do not
  let one back in without deciding this.
- Account auth, project list, one owner, private projects, validated cloud heads, export.
- Reuse R1's `ProjectStore` boundary. `readSong` validates server JSON exactly as it validates a
  file — **the trust boundary does not weaken because the bytes came from us**.
- Durable compare-and-commit, which R5 needs.

**Explicitly not here:** folders, tags, public publishing, guest rooms, licensing, forks, revision
browsing. Those are `COLLABORATIVE-SEQUENCER.md` §12's Phases 2–3 and they are furniture; they come
after there is evidence anyone wants the room.

**Signoff**

- [ ] A permission matrix — owner, editor, viewer, visitor, unauthenticated — tested as rules, not
      as hidden buttons. **Not started.** There is a token and a capability-shaped project id, which
      is not a matrix and does not pretend to be.
- [x] A song round-trips through the server with hap equality **plus** `cps` plus layer
      id/name/orbit/mute, the same gate `SONG-MODEL.md` Stage 1 used, for the same reason.
      `protocol.test.ts` compares documents that way after every scenario; the HTTP round trip is
      additionally byte-identical except `updatedAt`, which the server stamps with **its own clock**
      — a shared store orders everybody's shelf by that field, so a client's clock must not decide
      it. Named in `store-contract.ts` as `ContractOptions.clock` rather than smoothed away.
- [ ] Backup **restore** drill run. "A backup exists" is not an acceptance test. `apps/server/README.md`
      documents the backup command and says out loud that documenting it is not the drill.
- [ ] **Countersigned:** two accounts share a private project asynchronously without either losing work.
      Blocked on accounts. ❗**R3's countersign, which this phase existed to unblock, is not** — the
      relay runs and two browsers converge, so it is now a human gate needing one person, two
      browsers and a session.

*Estimate: 4–6 weeks, provisional.*

---

### R5 — Collaboration for real

**Entry:** R4 signed off.

**Work:** the same authority behind Socket.IO, atomic Postgres commit, presence, attribution,
reconnect, visible conflict handling, session checkpointing.

**Signoff**

- [ ] The §11 three-browser experiment: three users, one project, five minutes each on a different
      track, then a deliberate collision, then a disconnect and reconnect. Converges, playback
      stays usable, no edit disappears without visible resolution.
- [ ] Latency, convergence, correction frequency, write volume and playback alignment measured and
      recorded.
- [ ] **Countersigned:** three people finish a session without coordinating through an external
      call about who is allowed to touch what — and leave with a loop none of them would have made
      alone.

*Estimate: 6–10 weeks, provisional.*

## 6. Commands: every action, end to end

This is a hard requirement on R3 and the reason R3 has its own weeks.

### 6.1 The gap, counted

`App.tsx` today:

| Route | Count | Serialisable? |
|---|---:|---|
| `edit(trackId, f)` where `f` is a `Loop → Loop` closure | 17 | **No** |
| `command(e: SongEdit)` → `applyEdit` | 3 | Yes |
| `setSong((s) => …)` calling a helper directly | 6 | The command exists; the call site skips it |

So the entire cell and part vocabulary — paint, tie, transpose, chord, spread, per-step controls,
length, repeat, clear — has **no serialisable representation at all**. `SongEdit` covers structural
edits only.

❗This was a *deliberate* departure, recorded in `SONG-MODEL.md` §8 Stage 1: the gestures are
already pure `Row → Row` functions with their own rules, and a serialisable verb per gesture would
have been a second spelling of each. That reasoning was correct for a single-user editor and does
not survive contact with a network. R3 is where it is paid for, and the estimate reflects that.

The six direct `setSong` calls are a smaller problem than they look — `track.setVoice`,
`track.remove` and `track.move` **already exist** in the `SongEdit` union; the call sites simply do
not use them. Three one-line fixes, not missing vocabulary.

### 6.2 What "end to end" means for a command

Every command gets one test that runs the whole path. Not a unit test of `decide`, and not a UI
test — the whole path, because every seam in it has already produced a bug in this repo:

```
gesture → Command → decide(state, cmd) → Event[] → evolve(state, events) → Song → evalDoc → haps
```

The assertions, in order:

1. **The gesture produces the command.** No handler reaches a model function directly. Enforced by
   §6.3, not by inspection.
2. **`decide` accepts or rejects with a reason.** A rejection is a value, never a throw.
3. **`evolve` is deterministic** — same events, same state, byte-identical result.
4. **Two replicas converge.** Apply the command optimistically on replica A, deliver the accepted
   events to both, and require A and B to be identical. This is the assertion that catches a
   resolver-shaped command: a tie is a *request* the model truncates, a note drag *deletes* what it
   crosses, and any cell edit *drops the row's Euclidean spelling*. A command that records only what
   was asked for diverges from one that records what happened.
5. **The result is hap-identical**, not merely structurally equal. `SONG-MODEL.md` Stage 1 learned
   that hap equality alone is not enough either — so this is haps **plus** `cps` **plus** layer
   id/name/orbit/mute, since `setcps` is not recoverable from haps and a muted layer evaluates to
   silence.
6. **Undo.** The command's inverse, applied after intervening remote events, produces a defensible
   state. §4.3 of the product brief is explicit that a command is not its own inverse and must
   carry the prior state of what it touched.

### 6.3 The completeness gate

A list of commands each with a test is a list you can leave one off — the exact failure this repo
has already paid for four times over with the engine-in-a-ref bug. So the requirement is not "write
a test per command", it is **a gate that fails when a command has no test**:

- A **source scan** over `App.tsx`, `Grid.tsx`, `Roll.tsx` and `menus.tsx` that fails on any
  handler reaching a model mutator outside the command path. Same shape as
  `engine-swap.test.ts`'s "the engine is held in state" scan and `css.test.ts`'s scans — and, per
  the `:disabled` lesson, **it runs on a comment-stripped copy**, because the first version of that
  scan passed by reading a comment.
- A **table-driven suite** over the command union, so adding a variant without adding a row fails
  to compile — an exhaustive `switch` returning the test case, not a hand-maintained array.
- ❗A **negative control** for both: deliberately add a command with no test and a handler that
  bypasses the path, and confirm each gate goes red. A gate whose negative control was never run is
  a gate that has not been tested.

## 7. Open decisions this roadmap does not close

1. **The effect schema shape** — values on tracks, or named objects with assignments (§4.5). R2
   decides it; it is listed here because it is the single decision with the widest blast radius.
2. Whether `djf` is offered at all, given §4.3's leak.
3. `SONG-MODEL.md` §11's open decisions **3** (structural edits mid-play re-map absolute time), 5
   (per-section `base`), 6 (per-section key), 7 (shared-part UI), 8 (audition a section against the
   song). Decision 3 became *reachable* when the song model shipped and is the one most likely to
   be forced by R3.
4. `COLLABORATIVE-SEQUENCER.md` §14's fourteen, none of which are closed here — this document
   orders work, it does not choose a provider or a licence.
5. **D6 and the corpus.** The public-publishing direction in the product brief and the
   closed-source PoC guardrail in `CLAUDE.md` are in tension, and the vendored `corpus/` must not
   ship. Owed before anything is public, i.e. before R4's exit.
6. The **`packages/loopgraph` disposition.** It is the only code `CLAUDE.md` calls "the only code
   with a future", written for a game the product brief supersedes. `equiv/` grades player input
   against a target; nothing in R0–R5 needs that. Decide what it is for, or decide it is dormant.
