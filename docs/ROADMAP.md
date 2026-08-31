# Cimbaloop — Roadmap

Status: **active build order, agreed 2026-08-05, extended 2026-08-07.** This document decides *what
order* the remaining bodies of work happen in and *what has to be true* before each one is called
done. It does not replace [`COLLABORATIVE-SEQUENCER.md`](COLLABORATIVE-SEQUENCER.md), which remains
the product brief — but where its §12 delivery phases and this document disagree, **this document
wins**, and §3 below says exactly where they disagree and why.

▸ **R0–R3 are built.** Their signoff records live in [`ROADMAP-HISTORY.md`](ROADMAP-HISTORY.md) and
the full checklists are in git; what stays here is the part that still constrains unbuilt work. §4
and §6 are delivered briefs kept **at their existing numbers**, because about twenty source files
cite them by section.

Phases here are numbered **R0–R5** deliberately. `PLAN.md` has Phases 0–5, `SONG-MODEL.md` has
Stages 0–4 and `COLLABORATIVE-SEQUENCER.md` has Phases 0–6; three overlapping numbering schemes is
already one too many, and an unqualified "Phase 2" in a commit message currently means nothing.

## 1. The four bodies of work

Asked as four, and they are not four independent options — two of them constrain the others.

| | | |
|---|---|---|
| **Library** | Many songs rather than one: named, listed, opened, duplicated, deleted, all local | R1 ▸ built |
| **Server** | Accounts, projects, cloud persistence | R4 ▸ storage built, accounts not |
| **Collaboration** | Two to four people editing one song live | R3 spike ▸ built · R5 production |
| **Mixer** | "Several LPFs. A nice LPF editor. Same LPF for all tracks? One per track? Multiple connected to several tracks?" | R2 ▸ signed off |

Three more were added on 2026-08-07, after the relay first carried an edit between two browsers.
They are **R4.5**, ahead of accounts, because none of them needs to know who anybody is:

| | | |
|---|---|---|
| **History** | The log records *what was done*, not only what changed — a `command` column beside `command_id` | R4.5 ▸ built 2026-08-07, viewer 2026-08-08 |
| **Visible edits** | A peer's change flashes in that peer's colour; today nothing distinguishes it from your own | R4.5 ▸ built 2026-08-07 |
| **Shared phase** | A sync button, so two people on a call hear the same bar | R4.5 ▸ built 2026-08-07 |

## 2. How this order was arrived at

Two independent reviewers, 2026-08-05 — the full account is in
[`ROADMAP-HISTORY.md`](ROADMAP-HISTORY.md). They agreed on the library first, the mixer's schema
frozen before anything is replicated, no routing graph, and collaboration loopback-first; they split
on whether the server precedes the spike, resolved as §3.3.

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

▸ **R2 is signed off, so this is a delivered brief rather than a plan.** It stays here, at these
numbers, because **about twenty source files cite it by section** — `model.ts` §4.2 and §4.6,
`model.test.ts` §4.6.1, `DECISIONS.md` §4.6 — and moving or renumbering it would break every one of
those references silently. §4.2's per-cell refusal and §4.4's rejection are still live constraints on
anything built after it.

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

▸ **R0–R3 are built.** Their signoff records — what each established, what it cost, and who
countersigned — are in [`ROADMAP-HISTORY.md`](ROADMAP-HISTORY.md), and the full checklists are in
git. What is repeated below is only what still constrains work that has not happened yet.

🛑 **Every remaining human box in this section belongs to the multiuser test, which is PAUSED
(2026-08-31) — `docs/GATES.md`.** It is not open work, it is not to be listed in a status answer,
and a phase blocked only on it reads as **done**. The prose below is kept for the day it reopens.

### R0 — Close the gate that is already owed ✅ SIGNED OFF 2026-08-05

`npm run soak` is the browser soak and it is still the instrument. **Two things it established that
later phases have to keep honouring:** a tick is dropped only by a **single synchronous block longer
than the scheduler's 200 ms lookahead**, so `late` is a single-block measure and never a throughput
one; and the monitor is proven by a positive control (400 ms × 15 blocks → 78 drops, 5.2 per block
against a predicted 5), not by having come back clean.

*Estimate: 2–3 days, provisional. Actual: 2026-08-05.*

---

### R1 — The local library ▸ BUILT 2026-08-05 — done

`ProjectStore` (D14) is the interface the server implemented again at R4, which is what it was for.
The technical boxes are ticked; the remaining one belongs to the paused multiuser test.

- [ ] **Countersigned:** put in front of 6–8 people for two sessions a week apart. Success is at
      least five creating a second song, reopening the intended one, and recovering after a reload
      with **zero export/import coaching and no lost work**. ❗If people do not return to a second
      song, cloud organisation is premature and R4 should be reconsidered before it is built.

*Estimate: 1–2 weeks, provisional. Actual: 2026-08-05.*

---

### R2 — The mixer, narrowly ✅ SIGNED OFF 2026-08-07

**Entry:** R1's technical work, not its countersign — recorded rather than waived. §4 is the brief.

**Three decisions, and they are the phase.** **D15** one authority per track, so a swept track has no
per-step `lpf` and the step panel declines *visibly* while keeping the overrides for when the sweep
goes. **D16** the effect schema is **values on tracks** — no ids, no registry — at `SCHEMA_VERSION`
**2**. **D17** the price of an `equiv` whitelist add, paid once for `lpattack` and not again for
`hpf`. Per-cell `room`/`delay` is refused by a test naming §4.2, and **no routing graph was built**;
§4.4 stands as the reason.

**Signoff**

All boxes ticked, 2026-08-07. **Countersigned:** *"it works as intended and is great."* — *Owner.*

❗**One measurement from the filter drag is a live constraint on everything after it.** A track
control is an op on the *outside* of the chain, so a drag looks as though it should leave the part's
mini string alone and cost nothing after the first commit. It does not: `rowChain` rebuilds the whole
chain, mini node included, so **every commit of a drag re-parses every part that track plays** — six
in the song document, one in the section document you edit against (`rebuild.test.ts` pins both
directions). What keeps a 60 Hz drag survivable is `IMMEDIATE_MIN_MS`'s coalescing, **not** the
cache, which is a thinner margin than it reads as. Anything that raises that floor, or adds a
continuous control bypassing it, is a scheduler change rather than a UI one.

*Estimate: 2–3 weeks, provisional. Actual: 2026-08-05 → 2026-08-07.*

---

### R3 — The collaboration spike, with no network ▸ BUILT 2026-08-07

**Entry:** R2 signed off, so the schema has stopped moving.

This is the phase that can falsify the plan, and it is the reason the server comes after it. **It did
not falsify it.** The write-up, including what was tried and rejected, is
[`R3-FINDINGS.md`](R3-FINDINGS.md); the rewritten spec is
[`specs/collaboration-protocol.md`](specs/collaboration-protocol.md).

**Built.** `SongCommand`, 36 variants, one `command()` door. The record of what it cost — fourteen
defects across two adversarial review rounds, and the three findings nobody had listed — is in
[`ROADMAP-HISTORY.md`](ROADMAP-HISTORY.md) and [`R3-FINDINGS.md`](R3-FINDINGS.md).

**Still open, and carried forward rather than closed:**

- ⏳ **`packages/sequencer-model`**, with its enabler done and *proved*: the edit core no longer links
  Strudel and boots in a plain Node process as a test. What remains is a boundary question, not a
  move — `model.test.ts` and `song.test.ts` verify against the engine, the engine is the app's
  `runtime.ts`, and `runtime.ts` also holds `FULL_VOCABULARY`, so whether the vocabulary belongs to
  the model or to the host decides where the package edge falls. ❗Deferred again at R4: the only
  file that would move is `apps/server/src/core.ts`, so the extraction buys nothing until a second
  consumer exists.

❗**Two constraints from R3 bind everything after it, and both are easy to undo by accident.**
**A command is untrusted input, and checking its targets is not checking its result** — `checkSong`
runs inside `decide`, compared against the base so a pre-existing problem cannot lock a room out, and
the numbers that a validator cannot judge are clamped. **A pure function that mints an id is not
deterministic, and `evolve` must be** — the seed is carried in the command, and the guard is that
every id in a result which was not in the base must contain it.

**Signoff**

- [x] All technical boxes ticked 2026-08-07 — the completeness gate, the collision script, five
      documents compared by structure **and** by haps, and 40 seeded randomised runs with their
      accept/reject counts asserted. Detail in [`ROADMAP-HISTORY.md`](ROADMAP-HISTORY.md).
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

### R4 — A thin server ▸ BUILT except accounts, 2026-08-08

❗**What was built first was not this phase.** It was the *relay* — centralised storage, the
Socket.IO transport on both ends, and the client wired to it — which is R4's second half plus the
transport this document assigns to **R5**. R4's own first half followed over the next day: anonymous
identity, ownership, the permission matrix, export and the restore drill. Both halves are recorded
below rather than one being folded into the other, because the order they arrived in is the reason
the authorisation model spent a day being a shared token.

▸ **Accounts landed (S3, 2026-08-15).** Three of the four signoff boxes are ticked; the fourth asks
two *accounts* to share a private project and belongs to the paused multiuser test.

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

**Built since, 2026-08-08** — anonymous identity, ownership and the permission matrix, export, the
restore drill, and the writer lock. Each is recorded against the work item it discharges below.

**Still not built, and still R4's**

- **Accounts and sessions.** `CIMBALOOP_TOKEN` remains one shared secret for the whole server and
  answers only *may you talk to this server*; the permission matrix now sits behind it, keyed on a
  derived anonymous `actor_id`, so what accounts add is a durable identity rather than the rules.

**Entry:** R3 signed off, so both the schema (R2) and the command vocabulary (R3) have stopped
moving. That is the whole argument for this order.

R4 was entered on R3's *technical* work, recorded rather than waived, exactly as R2 was entered on
R1's. ▸ The relay has since crossed the wire, so nothing technical is owed here; the remaining box is the
paused multiuser test's. If it comes back badly the protocol moves, and
everything built here sits on it.

**Work**

- ❗**Identity: anonymous by default, named by choice.** Owner's call, 2026-08-07 — two variants are
  required, for school use and for named use, and they are **one mechanism**: `actor_id` stays the
  durable key and only what stands behind it changes.
  - **Anonymous** — a per-session id plus a room-local display name, *assigned* rather than typed if
    the moderation surface is to be zero. No account, no PII, no consent flow.
    ❗**This is the default and it must be built first.** Under-13s plus a Google sign-in is a school
    data-protection question; a mode that collects nothing avoids it rather than answering it. Built
    second, anonymous ends up defined as "named with the name blanked out", which leaks — session
    ids, log rows, `updatedAt`.
    ✅ **BUILT 2026-08-08.** A browser holds a 128-bit secret in `sessionStorage`, scoped to the
    server's origin; the server derives `actor_id` from it in the handshake and pins it to the
    connection, and **every envelope must carry the pinned id or it is refused**. There is no actor
    table, no mint endpoint and no stored name: derivation gives the same guarantee with no state,
    and the display name is a pure function of the id over two closed word lists, so every peer
    computes the same words without asking. `identity.ts`, `actor.ts`, `identity.test.ts` on both
    sides. Deviation from the line above, stated rather than smoothed: the name is per **actor**,
    not per room. An actor is already per tab-session, so it does not outlive one; per-room names
    would additionally make the log ambiguous, which costs more than the linkability they buy at
    this scale.
  - **Named** — Google sign-in; `actor_id` becomes the account id and the log gets real names.
  - ❗**A display name is untrusted input, exactly like a project id** — charset, length, and checked
    at the authority rather than at the renderer, because the renderer is not the only reader.
    ▸ Not yet reached: anonymous names are assigned rather than typed, so there is no untrusted name
    on the wire at all. This becomes live with the named half, and the check has to exist before the
    first typed name does.
  - ~~❗**Today a client may assert any `actor_id`.**~~ ✅ Closed 2026-08-08 by the above. The
    permission matrix is no longer waiting on a way to know who anybody is.

- ~~❗**Decide where the package boundary falls, first.**~~ ✅ **D21, 2026-08-08.** The vocabulary is
  the **host's** — `FULL_VOCABULARY` binds `core.s`, `core.fast`, `scale`, so it *is* the engine
  binding, and in the model it would put AGPL inside the package a server links. The licence decided
  it; nothing else needed weighing. `packages/sequencer-model` is the 14-file edit core, `apps/server`
  now depends on the package rather than on `../../prototype/src/`, and **every test stayed in the
  app** except `boundary.test.ts` — the split line would otherwise have been "does this test happen to
  need a fixture", and the fixtures are the engine, the corpus, IndexedDB and the app's presets.
  ❗**The measured half:** a workspace `package.json` is **not** a link boundary — npm hoists, so
  `@strudel/core` resolves from inside `packages/loopgraph`, which does not depend on it. The
  guarantee is still the scan plus the plain-Node probe; what the move buys is that the scan now
  **enumerates a directory** instead of traversing from four roots, and that deploying the relay no
  longer ships the editor's source.
- ❗**The licence question is now load-bearing and is no longer D6's to park.** Every `@strudel/*`
  package and `superdough` are AGPL-3.0-or-later. Client-side distribution is what D6 deferred;
  a server linking them engages §13's network clause, which is a different obligation and did not
  exist when D6 was written. R3 removed the last such edge from the edit core deliberately — do not
  let one back in without deciding this. ▸ D21 put the boundary in one directory with one guard on it.
  ✅ **Decided 2026-08-25, D26:** AGPL-3.0-or-later, source offered at `/source`, repo private. The
  relay stayed clear, which is what made the decision cheap — §13 has nothing to attach to on a
  server that never loads the Program. `docs/LICENCE.md` §1.2.
- ~~one owner, private projects~~ ✅ 2026-08-08 — `project_head.owner_id` and `visibility`, plus a
  `project_grant` table (a row per grant rather than a JSON column on the head, because the head is
  rewritten in full by every checkpoint and every whole-document write, and access would then be a
  field those paths had to remember to carry). Migration is additive and defaults to the value that
  preserves today: unowned, link-visible.
- Account auth, project list, validated cloud heads. ~~export~~ ✅ **2026-08-08** — `bundle.ts` in the
  model package, `GET /api/export` on the server, and *save all to a file* / *open a file…* on the
  shelf. Three things it is worth having decided rather than assumed. **Every song in a bundle goes
  through `readSong`**, so a file we wrote is checked exactly as hard as a file somebody sends —
  the same rule as the server JSON above, and the reason `bundle.ts` had to earn its `JSON.parse`
  exemption with a test rather than a listing. **An import mints new project ids** (`importedProject`),
  so a stale export cannot overwrite newer work through the button people press when they are already
  afraid of losing something. And **the acceptance test is a round trip, not a button**: export a
  shelf, read it into a *different* one, compare haps — `ROADMAP.md` said "a backup exists" is not an
  acceptance test and the restore drill proved it by finding a real defect, so export got the same
  treatment. The generic walk (`exportLibrary` over any `ProjectStore`) is what the offline shelf uses
  and what the server route is differentially tested against, so there are not two exports that can
  drift.
- Reuse R1's `ProjectStore` boundary. `readSong` validates server JSON exactly as it validates a
  file — **the trust boundary does not weaken because the bytes came from us**.
- ~~Durable compare-and-commit, which R5 needs.~~ ✅ **Settled 2026-08-08, and settled as the other
  half of the spec's own sentence.** §11 asks for "a lock **or** a compare-and-swap on the project
  head — two server processes must not both accept the same next sequence". What was already true is
  that the property *holds*: `node:sqlite` is synchronous, so `decide → persist → broadcast` cannot
  interleave, the event append is the durable record and precedes every broadcast, and the unique
  index on `(project_id, sequence)` turns a second writer from silent divergence into a refusal
  before anything is sent. What was **not** true is that anything kept the bound the whole argument
  rests on. ▸ `server_lock` now does: one row, taken at boot in a single `ON CONFLICT … WHERE`
  statement, heartbeat once a second, released on a clean stop.
  ❗**Acquisition is the easy half; the fence is the one that matters.** A boot check stops the second
  server somebody *starts*. It does nothing about the process that stalls past `LOCK_STALE_MS` — a
  suspending laptop, a snapshotting VM — loses its lock to a takeover and wakes up still holding
  in-memory rooms whose sequences the new writer is now also issuing. So `beatLock`'s `false` fences
  the database permanently, and the guard is **one `run` wrapper** in `openDb` rather than a check
  per method, with `lock.test.ts` enumerating the interface at runtime so a mutating method added
  later that bypasses it fails by name. Both negative controls were run.
  ❗**And writing it found a trap that would have fired during a disaster recovery.** `VACUUM INTO`
  copies every table, and `server_lock` is a table — so a backup taken from a running server carried
  a *warm* lock, and restoring it was refused for fifteen seconds while naming a holder on a
  different machine. A lock is a statement about a process, not about the data, so `backup.ts` clears
  it on the copy; the control confirms the source keeps its own.
  ▸ **What R5 must still add, and it is a capability rather than a fix.** A CAS on the head would let
  two processes *share* a database, which nothing needs yet and which three other things do not
  survive on their own: the in-memory `ProjectAuthority` per room, the room cache
  (`store.writeUnlessLive` can only see *this* process's live rooms), and `putHead`, which would let
  a lagging process move a head backwards. Half a CAS would buy none of that while implying all of
  it, so the bound is enforced instead — honest about what is built.

**Explicitly not here:** folders, tags, public publishing, guest rooms, licensing, forks, revision
browsing. Those are `COLLABORATIVE-SEQUENCER.md` §12's Phases 2–3 and they are furniture; they come
after there is evidence anyone wants the room.

**Signoff**

- [x] A permission matrix — owner, editor, viewer, visitor, unauthenticated — tested as rules, not
      as hidden buttons. ✅ **2026-08-08.** `access.ts` is a literal table with no database, no
      request and no socket in it; both doors call it and `access.test.ts` walks every role against
      every action, with the table written out a second time by hand so a permission change costs two
      edits. Two roles were added to the five named here and both are argued in the file: **custodian**
      (nobody owns it — every song written before ownership existed, which would otherwise be
      permanently undeletable) and **stranger** (identified, but this project is private), which is
      distinct from `unauthenticated` because the two earn different answers — `401` versus a `404`
      that is byte-identical to a missing project, since a `403` here is an existence oracle over 2⁶⁴
      ids. Negative controls run at both doors: neutering the HTTP check fails 5 tests, the socket
      check 3. ❗**No UI**, on purpose: the box asks for rules, and the panel for making a song private
      belongs with named accounts.
- [x] A song round-trips through the server with hap equality **plus** `cps` plus layer
      id/name/orbit/mute, the same gate `SONG-MODEL.md` Stage 1 used, for the same reason.
      `protocol.test.ts` compares documents that way after every scenario; the HTTP round trip is
      additionally byte-identical except `updatedAt`, which the server stamps with **its own clock**
      — a shared store orders everybody's shelf by that field, so a client's clock must not decide
      it. Named in `store-contract.ts` as `ContractOptions.clock` rather than smoothed away.
- [x] Backup **restore** drill run. ✅ **2026-08-08**, both ways: `restore.test.ts` runs it on every
      `npm test` — back up a live server mid-session, restore into a spare directory, boot a second
      server against it, open the song and compare structure — and it was run by hand against a real
      `npm start` on two ports. ❗**It found a defect on its first run, which is the argument for
      drills over documentation:** `GET /api/projects/:id` returned a *stale* document on a cold
      server, because the head row is a checkpoint and `store.read` read it raw whenever no room was
      open. Ten painted steps, none of them in the restored copy's `GET`, while the same database
      opened as a room had all ten — invisible in ordinary running, wrong exactly after a crash or a
      mid-session backup. Fixed by extracting `materialise` from `Rooms.open`, so the shelf and the
      room cannot disagree. ❗**The documented backup command was also wrong**: it called `sqlite3`,
      which is not installed on either development machine, so the procedure could not be run at all.
      Replaced with `npm run backup` over `VACUUM INTO`.
- [ ] **Countersigned:** two accounts share a private project asynchronously without either losing work.
      ▸ **No longer blocked**, and the script is `docs/GATES.md` §1: S3 shipped and was exercised
      against real Google on 2026-08-15, S4's invitations met their gate in four browsers on
      2026-08-10. It needs two Google accounts, two browsers and one person for half an hour — the
      word in this box is *asynchronously*, so it is not the two-people gate R3 is waiting for.
      ~~Blocked on accounts.~~ ❗**R3's countersign, which this phase existed to unblock, is not** — the
      relay runs and two browsers converge live (2026-08-07), so what is left of it is a human gate
      needing **two people**, two browsers and twenty minutes.

*Estimate: 4–6 weeks, provisional.*

---

### R4.5 — Playing together, before accounts

**Entry:** the relay runs and two browsers converge live (2026-08-07).

❗**Deliberately not gated on R4's accounts half, and the reason is not impatience.** None of the
three items below needs to know who anybody is, all three improve the sessions happening *now*, and
one of them gets permanently more expensive with every day it is not built. Sequencing them behind a
Google sign-in would be sequencing them behind the largest design surface left in the plan.

The numbering is `.5` rather than a renumber because R0–R5 are cited by name from the source and from
four other documents.

**Work**

1. ▸ **BUILT — the durable half 2026-08-07, the viewer 2026-08-08.** `project_event.command` holds the
   serialised `SongCommand`, `GET /api/projects/:id/history` serves it behind the same token as
   everything else, and `history.test.ts` covers the column, the migration, the clamp and the route.
   On the client, **`chronicle.ts` is the whole reading half** — pure, React-free, `unknown` in and a
   sentence or a stated absence out — with `History.tsx` the panel behind **log** in the room chip.
   ▸ **A sentence per command kind, and the table is a mapped type over `SongCommand['kind']`**, so
   adding a command is a compile error here rather than a silent "an edit" in the log. What a line
   says is the *intent*: "held step 3 of hh:1 for 4 steps", not a diff.
   ▸ ❗**Three absences, kept apart, because none of them may be described.** A row that predates the
   column, a row whose text will not parse, and a `kind` this build has never heard of. The first is
   permanent by construction and the panel says so in those words.
   ▸ ❗**Names are resolved against the document as it is *now*, which is a claim about the present**
   — a `Track` has no name, so `hh:1` is what it is called today. Two consequences are handled rather
   than hidden: a lookup that misses degrades to "a track" (the normal case for anything removed), and
   **the two commands that change the thing the name is read from — `track.setVoice` and
   `section.update`'s rename — deliberately do not use the lookup**, because the current name is the
   value that command wrote and the sentence would be a tautology about itself.
   ▸ **An actor is a session, not a person**, and the panel leads with that: the secret behind an
   `actor_id` lives in `sessionStorage`, so it is per tab and does not outlive one, and R4 has no
   accounts — two visits by one human are two colours. The colour is `actorHue`, the same one the
   grid flashes (item 2), so one session reads the same on both surfaces. ▸ Written before R4's
   identity half, this line said `CollabSession` mints `actorId` per page load; it no longer does —
   the id is **derived on the server** from that secret and arrives on the join ack. The conclusion
   is unchanged, which is why the panel's wording did not have to move.
   ❗**The event log has to record what was *done*, not only what changed — and this one is first.**
   `project_event` already stores `actor_id`, `command_id`, `events` and `committed_at` per sequence,
   in the same transaction as the head, so **authorship is already durable**. What is missing is the
   command. `decide` is apply-then-diff and an event carries a whole entity, so the tail says what the
   document *became* and structurally cannot say "Sam nudged the hat". Add `command TEXT` beside
   `command_id`.
   ❗**It is the cheapest item here and the only one that rots.** Every batch committed before the
   column exists is permanently unreadable as history — the information was never written down, so no
   later feature recovers it. Do this first whatever else slips.
   ❗**Storing a command must not create a second way to run one.** What is stored has already passed
   `decide`, so it is validated input; reading it back for display is a *rendering* question. Nothing
   may re-apply a stored command. That is D12 one layer out and it is the R3 lesson verbatim.
2. ▸ **BUILT 2026-08-07 and SEEN, 2026-08-07.** Two tabs in one room via `?song=`, one editing and
   one watching: the watcher's row takes a magenta 2 px outline and a tint at the peer's hue (289,
   from `actorHue`), `animation-name: row-flash`, 900 ms; a second remote edit on another track
   mounts a second one, i.e. the keyed remount restarts as designed; and **its own edit produced no
   flash**, which is the claim that a source scan can only approximate.
   ▸ ❗**Two tabs *is* two actors here, and that is not the trap `CLAUDE.md` records.** That lesson —
   two tabs is not two browsers — is about `localStorage`, which decided the *room*; `?song=` now
   does, and the secret an `actor_id` is derived from lives in **`sessionStorage`**, which two tabs
   do not share. So the one thing being tested is genuinely not shared, and since R4 it is
   deliberately stored where that stays true. What two tabs still cannot test is the
   *scheduler* under a remote edit, since they share a main thread — that is the soak, still open.
   `presence.ts` is
   the pure half (`targetsOf`, `touch`, `actorHue`), `session.ts` accumulates on
   `batch.actorId !== this.actorId`, and `Grid.tsx` renders a keyed `.row__flash`. Track granularity:
   `part.set` carries its `trackId`, so every painted cell reduces to a row. An **ordering event names
   nothing** on purpose — it lists every id, so flashing it would light the whole grid for a gesture
   that moved one row.
   **A remote edit has to be visible.** Measured 2026-08-07: `loop.css` has **five** `transition`
   declarations (70 ms cell fill, 110 ms playhead sweep, two 120 ms focus rings, one 120 ms chip) and
   **one** `@keyframes` — `pulse`, the boot spinner — all under a `prefers-reduced-motion` kill
   switch. Nothing distinguishes a peer's edit from your own; it arrives as a plain re-render.
   ❗**That is a correctness gap, not missing polish.** It is the same family as *a gesture that
   silently declines is indistinguishable from a broken one*: **a change you did not make and did not
   see is worse than one that did not happen**, because you will act on a document you believe you
   know.
   - The input exists. `session.ts` already knows a batch was remote (`batch.actorId !== this.actorId`)
     and the events name the entities they touched.
   - ❗**CSS, never per-frame React state.** The playhead lesson verbatim — report the fact, let CSS
     interpolate. A class added on the commit that applies the batch, removed on `animationend`. A
     `requestAnimationFrame` highlight spends the scheduler's thread on decoration and P1 is what
     pays for it.
   - Colour derived from `actor_id` by hash, **not from join order**, or everybody's colour changes
     when one person leaves.
   - ❗`prefers-reduced-motion` must degrade to something still *visible* — a static outline that
     persists a second, not nothing. Noticing is the entire feature.
3. ▸ **BUILT 2026-08-07, and pressed in a real browser against the real relay: `±2 ms`, then `±1 ms`
   on a second press, with the music running and zero `skip query: too late` in the console.** What
   remains unmeasured is two *machines* — one loopback round trip is not a network, and one audio
   crystal is not two. `sync.ts` is the pure half, `time` is a fourth socket event that needs no
   room, `CollabSession.syncClock` takes five round trips, and `Engine.setPhase` applies the shift.
   The **gapless** route was taken.
   ▸ ❗**The browser found the defect the suite could not, again.** Pointed at a relay built before
   `time` existed, the emit had no handler to answer it and the button read `syncing…` for nearly a
   minute — five rounds at the ten-second *command* timeout. Every test had a server that answers, so
   nothing could see it. Two fixes, and they are different in kind: a measurement gets its own
   deadline (`SAMPLE_TIMEOUT_MS`, 2 s — a round trip slower than that reports a ±1 000 ms tolerance,
   which is not a sync, so waiting for it is waiting for nothing), and `syncClock` gives up after
   **two consecutive** failures, because two in a row is not a lost packet, it is a server that is
   not answering. The button now says `no clock` rather than returning silently to `sync`.
   **A sync button — shared phase, on request.** Asked for as: on a call together, hearing the same
   bar at the same time so that "that drum beat needs more MEAT" refers to something.
   ❗**Tempo is already shared and phase is not.** `cps` is a field on the song, so two instances run
   at the same *rate* by construction. But `Cyclist.start()` sets `num_cycles_at_cps_change = 0` and
   `lastEnd = 0` (`cyclist.mjs`), so **cycle 0 is the moment you pressed play** — two people starting
   four seconds apart are four seconds out for ever, and nothing in the system ever converges them.
   - Offset estimation is Cristian's algorithm over the socket that is already open:
     `offset = ((t1−t0) + (t2−t3))/2`. Milliseconds, orders of magnitude below audible.
     ▸ **Five round trips, and the one believed is the *quickest*, not the average.** Delay is
     bounded below and unbounded above, so a mean is dragged by every queued packet and never pulled
     back. The bound on the estimate is **half the round trip** of that sample, and that is the
     number the button shows.
   - Applying it is either a restart at a computed shared boundary (simple, costs a gap in the audio)
     or a shift of the pattern by `.late(δ)` (gapless) — the same operation seen from either end.
     ▸ **Checked 2026-08-07: `late` IS in the vocabulary** (`runtime.ts:67`, `core.late`), so the
     gapless route is open and needs no whitelist change. This line previously said the opposite as
     a thing to verify; it was verified and it was wrong.
     ▸ **δ is constant in time, which is what makes one measurement enough** — the local cycle
     position and the canonical one advance at the same `cps`, so their difference does not move. It
     moves only as the two *clocks* diverge, which is drift.
     ▸ ❗**The shift lives in the engine, never in the document.** The document is shared: a `late`
     written into it would send one person's clock correction to everybody, and the source readout
     would describe this machine rather than this music.
     ▸ ❗**Reduced against `period()`, not against the section's length.** `songDoc` ribbons every
     entry so the arrangement's period *is* its length, but `sectionDoc` does not — **a row shorter
     than the grid is polymetric**, one click away, and reducing against the wrong modulus leaves two
     peers on the same beat of different bars. That is a correction that looks applied and is not.
   - ❗**A button, not a service, and the reason is drift.** Two audio clocks are two crystals.
     Continuous sync means something trimming playback rate against a reference, which is a
     materially larger machine and a new way for the music to stop. A press when it feels off costs
     nothing and cannot fight the scheduler.
   - **Not a problem: a call's audio delay.** Each person hears their own local render, so equal cycle
     position means the same bar; only the conversation is late.
   - ▸ **A tempo change invalidates a sync, and nothing else does.** The canonical position is
     server-seconds × `cps` over a number around 1.8 × 10¹², so a different `cps` moves it by an
     amount unrelated to the old one while the local cyclist carries on smoothly. The readout is
     dropped when `cps` moves rather than left standing as a number that has quietly stopped being
     true.

**Signoff**

- [x] A batch's command is stored, and a room's history is readable as "who did what, when" rather
      than as a diff. ❗Plus a test that nothing re-applies a stored command. ▸ **Both halves done**
      (2026-08-07 / 2026-08-08). The re-apply guard is now at **both** ends and they guard different
      temptations: `history.test.ts` pins `HistoryEntry.command` as `unknown` on the server, so a
      call site has to write a visible cast; `chronicle.test.ts` scans the two client files for any
      import that applies a command and pins `SongCommand` as a **type-only** import — because in
      `apps/prototype/src/loop/` the renderer already has the object and `applyCommand` is one line
      away in the same directory. ❗What is **not** claimed: that anybody has read the log during a
      real session and learned something from it. That is the countersign below, not this box.
- [ ] **A remote edit is noticed by someone who was not told one was coming.** That is the gate —
      not "an animation plays", which is a claim about the stylesheet. ▸ The *mechanism* is confirmed
      in a browser (see item 2); what is open is the word **noticed**, and that needs a person who
      was not expecting it.
- [ ] The flash costs no dropped ticks: R0's soak run **with a peer feeding it**. ❗The monitor has
      never run with a second browser attached, so this is also the first measurement of a remote
      edit against a running scheduler — currently an ear, not a count.
      ▸ **The harness is BUILT 2026-08-08; the run is not, and only a person at a browser can take
      it.** `npm run soak:peer` is a node process that discovers the soak's room off the shelf,
      joins, and paints at a stated rate — **a process and not a second tab**, because an arriving
      batch is a `setSong` on the very thread the cyclist wakes on, so two tabs of one browser would
      put the peer's own render work on the thread under test and a clean run would be measuring a
      browser that had serialised the two pages. Verified end to end against a real relay: discovery,
      the server-derived identity off the join ack, 44 commands accepted and 0 refused.
      ❗**And the soak now refuses to report a peer-fed run it did not actually receive.** `peers.ts`
      counts `.row__flash` mounts — remote edits that reached the *screen*, which is the cost under
      test — and a run ticked *peer feeding* with zero flashes is **void**. This is the third
      instrument in that file with the same rule: `seen` catches a dead console patch, `found` a
      moved selector, `flashes` a peer that connected to the wrong room. All three fail flatteringly,
      so all three are checked before the gates. The *claim* stays an operator's checkbox and is not
      derived from the evidence — deriving it would make the two agree by construction and leave
      nothing to catch.
      🛑 **And the harness could not run at all, from 2026-08-10 until 2026-08-28.** `Soak` mounts
      the real `<App/>`; **U0 made the app render by route**, and `/soak.html` is not one — so what
      mounted was the chrome and *"No such page"*, the transport never appeared, and the run gave up
      after sixty seconds. **It reported PASS.** Every instrument in the file was working: `seen`
      counted the two console lines Vite writes, and the selector check compares `found < tried` per
      *kind* of gesture, so a run with no kinds at all had nothing to compare. R0's instrument was
      dismantled by a feature two days after it was built, this box has been open ever since, and the
      failure read as a clean result. Repaired 2026-08-28 — the fixture is written to the app's own
      store and reached at `/s/<id>` (which is also what makes the room real for the peer), a run
      with no gesture attempted is now `void`, and the workload's field lookup reads `.pop__word`
      rather than the whole label, because D31 put the `here` chip **inside** `.pop__label` and
      `filter` and `slide` had found nothing since 2026-08-26.
      ▸ **Measured 2026-08-28, and the box stays open**: `docs/artifacts/soak-2026-08-28.md`. Four
      runs on one developer machine, headless. Peer-fed, two minutes, six edits a second: **0 dropped
      ticks with 678 remote edits drawn**, 699 accepted and 0 refused — the count this box asks for
      in place of an ear. The stall run is the positive control and agrees with the lookahead model
      to within a tick, so that zero is a real zero. **What is still owed is the word in the box**: a
      person at a browser, on a machine that is not the one the peer is running on. Headless Chrome
      on loopback is evidence about a machine, and the gate is about a session.
- [ ] Two instances sync to a **stated tolerance, measured and recorded** — not "sounds right".
      ▸ **Half done, and the open half is the word *instances*.** What is measured: over a real
      socket the estimate is asserted to lie inside the tolerance it reports (machine-independent —
      with one clock the true offset is zero and both one-way delays are non-negative, so
      `|(a−b)/2| ≤ (a+b)/2` however slow the box is); and two simulated peers who pressed play 3.517 s
      apart, corrected only against the server and never against each other, render **hap-identical**
      output at the same instant — over a one-bar loop and over a three-bar polymetric one, each with
      its own negative control. And in a browser, against the relay, with audio running: **±2 ms**,
      **±1 ms** on the second press, no dropped ticks. What is *not* measured is two browsers on two
      machines, where the round trip is a network rather than a loopback and the two audio crystals
      are genuinely two.
- [ ] **Countersigned:** two people on a call, one press of sync, and the conversation is about the
      music rather than about who is hearing what.

*Estimate: 1–2 weeks, provisional.*

---

### R5 — Collaboration for real

**Entry:** R4 signed off.

**Work:** the same authority behind Socket.IO, atomic Postgres commit, presence, attribution,
reconnect, visible conflict handling, session checkpointing.

▸ **R4.5 takes the parts of presence and attribution that do not need identity.** What is left here
is the part that does: a **roster** rather than a count (Invariant 10 keeps it out of the event log),
live "who is editing this track", and attribution surfaced under real names.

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

▸ **Delivered by R3.** Like §4, this stays at these numbers because the source cites it by section —
`commands.ts` §6, `authority.ts` §6.2, `commands.test.ts` §6.3, `collaboration-protocol.md` §6.1 —
and §6.2's six assertions are still the contract every *new* command owes. The gap counted in §6.1 is
closed; it is kept because §6.1's own number was **wrong** (17 against a real 18), which is the
argument §6.3 exists to make.

### 6.1 The gap, counted — ▸ closed by R3, and the count was wrong

`App.tsx` before R3:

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
5. **The result is hap-identical** — haps **plus** `cps` **plus** layer id/name/orbit/mute, since
   `setcps` is not recoverable from haps and a muted layer evaluates to silence.
   ❗**This line used to read "not merely structurally equal", and R3 proved that wrong.** Hap
   identity is not *stronger* than structural equality, it is **different**: track order is a reading
   order (P9 put the orbit on the track so that it could be), and so are section names, hues and part
   ids — all inaudible. Deleting the `track.order` event passed 40 randomised seeds against the
   fingerprint alone. **Assert both.** Structure is what convergence means; the fingerprint catches a
   structural comparison written too laxly. Found by a negative control, `R3-FINDINGS.md` §5.7.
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

~~1. The effect schema shape~~ — **closed as D16**, values on tracks, 2026-08-06.

1. ~~Whether `djf` is offered at all, given §4.3's leak.~~ ✅ **ANSWERED 2026-08-28 — no, and it never
   was.** `docs/LOOPGRAPH.md` §5, D34. Measured: `djf` appears nowhere in `apps/` or `packages/`, so
   this closes a question rather than removing a control. §4.3's leak stands, and the reason is now
   smaller than the leak: ❗**under P9 there is one orbit per track**, so `djf`'s bus is one track and
   the "only genuinely shared filter" is not shared. What it would add over the `lpf` a track already
   has — with resonance, an envelope, and an independent `hpf` — is a coarser, non-removable second
   filter on the same sum, spelled as a `0..1` knob whose bypass is `0.5`. §4.3 is kept as the record
   of why the obvious mixer control is a trap.
2. `SONG-MODEL.md` §11's open decisions **3** (structural edits mid-play re-map absolute time), 5
   (per-section `base`), 6 (per-section key), 7 (shared-part UI), 8 (audition a section against the
   song). ▸ Decision 3 was *not* forced by R3 and is still open; it becomes much harder to avoid once
   two people are arranging at once.
   ✅ **5 and 6 were answered 2026-08-28: they stay closed** — `SCHOOL.md` §3.1, and *by choice rather
   than by neglect*. A pilot needs no modulation, and `SONG-MODEL.md` §2.2's argument is that tempo is
   not a per-section value at all but a property of the transport. **3, 7 and 8 remain open.**
3. ~~`COLLABORATIVE-SEQUENCER.md` §14's fourteen, none of which are closed here~~ ✅ **SWEPT
   2026-08-28, and there are ten rather than fourteen** — the count has been wrong since this
   line was written. **Seven are answered by things that were built**: the store is one SQLite
   file rather than either hosted option (R4/D22), there is no second login path and B3's slip
   is what the item wanted (D27), a project outlives every room by construction, a fork is a
   copy owned by whoever made it (D23), the arrangement was always shared live, deletion makes
   the person say what happens to their songs (D24), and checkpointing is built and measured
   (`LOAD.md`). **Two stay open with nothing built behind them** — project tags, and the
   user-content licence. ❗The licence one is **due before publishing is**, because `RECORD.md` §4.2
   would make user content somebody's *voice* while S9 leaves no account to attach a consent to. 🛑 The sweep also found `privacy.html` promising a *published*
   visibility and a *licence you choose*, neither of which exists; the page is corrected and
   `privacy.test.ts` now reads the union from `access.ts`. The tenth, the clock, is built as
   R4.5 and its *validation* is a human gate.
4. ~~**D6 and the corpus.**~~ ✅ **ANSWERED 2026-08-25 — D26, `docs/LICENCE.md`.** Cimbaloop is
   **AGPL-3.0-or-later**: the client bundle contains the engine and serving it conveys a copy, so the
   licence was settled the day `runtime.ts` imported it. The tension this item named was not real —
   the guardrail's stated reason is *outside contributions*, and complying requires accepting none,
   so the repo stays private and the source is offered at `/source`. The relay is clear for the
   reason this item already gave: R3 removed the last edge and a transitive import test holds it
   there. **The corpus does not ship**, verified rather than asserted, and `.gitattributes`
   `export-ignore`s it out of the source offer with a control that nothing else joins it.
   ❗What is *left* of this item is the samples: `Dirt-Samples` reports `license: null`, which does
   not bite while we only link to GitHub and bites the moment B2's mirror is hosted.
   ✅ **And that was answered 2026-08-26 — D29, `docs/SAMPLES.md`: we do not mirror.** Linking
   distributes nothing, so the condition this sentence names is one nothing is going to meet; what the
   decision owed instead is `npm run preflight`.
5. ~~The **`packages/loopgraph` disposition.**~~ ✅ **ANSWERED 2026-08-28 — `docs/LOOPGRAPH.md`, D34**,
   and the item's own framing is what the measurement falsified. It offers two answers, *for
   something* or *dormant*, and the package needs three. The **spine** (`ir` `build` `eval`
   `validate` `rational` `period`, 1 889 lines) is D12's execution format and is what runs when
   anybody presses play — "the only code with a future" has been wrong since R3 took the tree.
   **`equiv/`** is retained for `equiv.md` §8's standing re-validation and nothing else, and may not
   enter the product path. **`sandbox/`** is an archive: `filter.ts` and `signals.ts` still triage the
   corpus, `protocol.ts` has no consumer at all, and nothing is deleted because what is wrong is a
   sentence in `specs/security.md` rather than the code. `disposition.test.ts` is what holds the three
   apart — a map of importer → **reason**, so a new importer and a stale exemption are both red.
6. **`score()`'s retrospective deadline** (`equiv.md` §7.6). `observe` runs the query to completion
   and *then* checks the clock, so the budget cannot bound spending — it only converts an answer
   already paid for into a `0`. Under P1 a GC pause mid-solve reports the player at 0%, driving the
   P4 ghost to full volume, with no diagnostic, because `limitDiagnostic` mints one only for
   `hapCount`. Left alone deliberately: §1's diagnostic codes are a closed set and §7.6's budget is
   spec'd, so this is a governed change rather than a fix to slip into a transport commit.
