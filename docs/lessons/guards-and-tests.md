# Guards, tests and measurements

How a test in this repo lies to you. Read before writing any source scan, benchmark, or fixture that asserts periodicity.

Moved verbatim out of `CLAUDE.md` on 2026-08-08, where they were costing ~38k tokens a turn.
**Nothing here is a preference.** Every entry is a failure that was observed, and most of them
were silent — read the whole file before working in the area it covers.

- **🛑 A SOURCE SCAN GOES GREEN WHEN THE FILES MOVE OUT FROM UNDER IT, AND GREEN IS ALSO WHAT IT SAYS
  WHEN IT WORKS.** Moving the edit core into its own package took seven source-scan tests with it.
  Six failed loudly — a path that no longer resolves throws — and the seventh, `library.test.ts`'s
  "only `readSong` parses a stored song", **passed**: it does `readdirSync` over its own directory and
  filters, and the files it was policing had left, so it scanned the survivors and found nothing
  wrong. Nothing about the output distinguishes that from a clean pass. Same family as `Outcome.found`
  reporting a drag that never arrived and as `css.test.ts` matching a comment, and the fix is the same
  shape in all three: **a scan must assert what it looked at**, not only what it failed to find — the
  door scan now names five files it must have read, and `boundary.test.ts` asserts a module count and
  a non-zero import count before believing its own empty result. Generalisation for any guard built on
  a directory listing: *the listing is an input, and an input that silently shrinks is a guard that
  silently retires.*
  ❗Two smaller ones from writing that guard, both caught by running its negative control. Its planted
  violation was spelled literally in a file the scan reads, so the control **failed the scan it was
  controlling** — comment-stripping does not save you, because a string literal is not a comment, so
  even the word `from` is concatenated together now. And a bare `/\bfrom\s*'([^']+)'/` matched
  `v['from']` in `storage.ts`, whose closing quote makes `from'`, then ran across three lines to the
  next apostrophe and reported arithmetic as an import — the third time a preprocessing step in this
  repo has consumed more than it meant to, and it has never once errored while doing it.

- **❗A DELEGATED IMPLEMENTATION CAN BE THE RIGHT INSTINCT ON A WRONG DIAGNOSIS — 2 144 of 2 144.**
  `euclid.ts` read its Euclidean onsets off the engine rather than computing them, on the recorded
  grounds that a hand-written Bjorklund had disagreed at `(2,5)` and `(4,9)` — generalised into the
  `rational.ts` lesson, *a second implementation of someone else's semantics is a silent disagreement
  waiting for the case nobody tried*. Re-measured over **every `(k, n)` a row can reach — 2 144
  pairs — an independently written Bjorklund agrees exactly**, those two included, with no
  rotation-only matches either. The old one was simply **buggy**. What survives is narrower and more
  useful: *an independent implementation is dangerous exactly to the extent that it is spot-checked*,
  and the cases anyone checks by eye — `(3,8)`, `(5,8)` — divide evenly and agree even when the
  implementation is broken. **Exhaustive beats delegated when the space is small enough to exhaust**,
  and it converts a version bump from a silent wrong answer into a failing test. Also: a recorded
  lesson is a claim, and re-measuring one costs less than living with the constraint it imposes.

- **❗A TS PARAMETER PROPERTY MAKES A FILE UNLOADABLE BY NODE, AND THE WHOLE IMPORT GRAPH WITH IT.**
  `constructor(readonly path: string)` is TypeScript-only *syntax*, not an erasable type, so
  `node --experimental-strip-types` refuses the file outright — and every module that imports it.
  Three instances (`events.ts`, `packages/loopgraph/src/{eval,validate}.ts`), one line each to fix,
  found only by actually running the edit core in a plain Node process. The generalisation is about
  the probe, not the syntax: **a portability claim that is only ever tested inside the bundler that
  papers over the problem is not tested at all.** `vitest.config.ts`'s alias exists precisely to make
  Strudel importable in Node, so an ordinary test would have passed for the wrong reason;
  `node-probe.mts` spawns a real process and is run *by* a test for that reason.

- **🛑 A PERIOD COMPUTED FROM STRUCTURE IS NOT A PERIOD OBSERVED IN THE OUTPUT, and a fixture built by
  repeating a row's own cells is the case where they differ.** The test for "does the shift reduce
  against the right modulus" needed a loop whose period exceeds its section, so a row was stretched
  from 8 steps to 12 on a base of 8 — `period()` said **3 cycles**, correctly. Its haps were
  identical every bar. An 8-step window over a 12-step ring repeats every 3 cycles *unless* the ring
  is `gcd(8, 12) = 4`-periodic, and the obvious construction — `cells[i % 8]` — is exactly that when
  the row is a `x···x···` kick, which the starter beat is. So **the negative control passed**: the
  modulus could be broken and nothing failed. The fix is four inverted steps at the end; the lesson is
  that a fixture for a periodicity claim has to be checked against the *rendered output*, because
  `period()` erring upward is a feature and it means a structurally 3-periodic pattern may be
  musically 1-periodic. Found only by running the control, which is the argument for running them.

- **🛑 A BENCHMARK MEASURES ITS OWN GARBAGE UNLESS EACH MEASUREMENT GETS A PROCESS, and the damage
  arrives looking like a result.** `ProjectAuthority` retains every batch it accepts (`room.ts` says
  so: idle eviction is the only bound), so a phase that has just run 2 000 commands leaves the *next*
  phase timed under its collection. The same medium song reported **0.54 ms, 1.02 ms and 2.01 ms** per
  command across three versions of `bench.mts` that differed only in the order the phases ran —
  whichever went first was fastest, and each ordering looked like a clean result. What exposed it was
  arithmetic that could not be true: pricing the persist phase as `whole − parts` produced a
  **negative** number, twice. Three rules fall out. **Fork per measurement**, so a phase never inherits
  a heap. **Counterfactual, never subtraction** — to price a phase, remove it and re-run, which is why
  `eager`/`defer` are two runs of the same loop rather than one run and a difference; `decide` and
  `serial` are independent probes and are *documented as not summing* to a command. And **minimum, not
  mean**, since cost is bounded below and unbounded above, so a mean reports the machine's mood (same
  reasoning as `sync.ts` taking the quickest of five round trips). ❗Even so, **quote ratios, not
  absolutes**: two runs minutes apart on one idle laptop differ by 2×, and the largest song's number is
  I/O rather than CPU — it went 2.42 → 4.51 ms while both of its CPU phases got *faster*, which is how
  the write-bandwidth problem was found. `docs/LOAD.md` is the write-up.

- **❗A NEGATIVE CONTROL THAT PASSES IS A FINDING ABOUT THE COMMENT.** `io.ts`'s `reappraise` copies
  the room's socket set, `[...subscribed]`; the comment said the copy stopped the iterator skipping a
  socket removed mid-loop. Control (iterate the live `Set`) **passed** — a JS `Set` iterator is
  robust to deleting the element it is on, so that hazard does not exist. The copy stays for the
  reason that is true (the adapter may replace or drop the room set while we emit) and the comment
  now says so. **A control falsifies the comment, not only the code**, and a wrong reason is what the
  next person deletes the line on.

- **A union is not a sum, and a per-name table invites the addition.** The corpus census read "17
  tunes use a built-in waveform" until 2026-08-06, and 17 was a sum: `sawtooth` in 10, `square` in 4,
  `triangle` in 3, double-counting every tune that uses two. It cannot be eyeballed either — `waa2`
  spells both inside one mini string, `.s("sawtooth square".fast(2))`. The real figure is **12**.
  `tools/ingest/sound-census.mjs` computes the union and `census.test.ts` pins it. Generalises to
  anything counted per name.
