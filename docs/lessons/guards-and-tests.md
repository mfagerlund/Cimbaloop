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

- **🛑 A NEGATIVE CONTROL THAT PLANTS ONE SPELLING PROVES THE SCAN MATCHES THAT SPELLING.**
  `boundary.test.ts` enforces the AGPL boundary (D20) and required the word `from` in single quotes,
  so `import '@strudel/core';` — side-effect, no binding, no `from` — linked the engine and scanned
  clean, as did `await import('…')` and any double-quoted specifier. The control had planted only the
  named form. It now plants ten, asserted one at a time so a regression names the spelling. ❗The
  widened scan's first catch was **this file** — a planted `import('…')` is a real match, because a
  call expression cannot be line-anchored the way a statement can, so `import` is concatenated too.
- **🛑 A VALIDATOR MUST NOT DO WORK PROPORTIONAL TO A NUMBER IT HAS JUST CALLED IMPOSSIBLE.** The
  euclid-consistency check called `euclidOnsets(hits, steps)` beside the bounds check rather than
  after it, so a forged `steps: 1e9` allocated a billion-element array: `JavaScript heap out of
  memory`, in the guard added to stop exactly that. Caught by the suite, which is the only reason it
  is a footnote.
- **The control is what tells you the test is testing.** Of the fifteen regression tests written on
  2026-08-09, **two passed against the unfixed code** and were rewritten. The corrupt-row test seeded
  its bad row *above* the checkpoint, where `materialise`'s existing guard catches it, so it never
  reached the unguarded parser — green, and covering nothing. Running the control is what said so.

- **🛑 A BACKGROUND REPORT IS NOT FINISHED UNTIL ITS PROCESS EXITS, AND A PARTIAL READ LOOKS EXACTLY
  LIKE A COMPLETE ONE.** Two review reports on 2026-08-09 were read while still being appended to:
  one showed 3 findings of an eventual ~20, the other 1 of 11. Both times the fixes were applied, the
  round was declared converged, and the report was quoted in a summary — from a file that was still
  growing. Nothing in the content says "more is coming". Wait for the exit code, then read; a byte
  count that has stopped changing is not proof either, since a reviewer pauses while it verifies.

- **A recovery path that only runs after a failure is the one path that ships untested — so build
  the world where it runs.** `scripts/deploy.sh` rolls back to the previous commit when its checks
  fail, and there is no way to reach that branch on the box without first breaking the live site. It
  is drilled instead (`scripts/deploy-drill.sh`): two real git repositories in a temp directory, stub
  `systemctl`/`npm`/`curl`/`sudo` on `PATH`, and a stub `curl` **keyed to which commit is checked
  out** rather than to call order — so "the site is broken" is a consequence of the deploy, and a
  script that rolled back to the *wrong* commit fails. The assertion that matters is not "it rolled
  back" but "it **rebuilt** after rolling back": a rollback that restarts without building leaves the
  old server serving the new bundle, which is the half-deployed state the script exists to prevent.
- **`grep -oP` refuses to run under a non-UTF-8 locale**, and a deploy script is precisely what gets
  run from a cron entry or a bare ssh session with an environment unlike the shell it was written in.
  `grep: -P supports only unibyte and UTF-8 locales`, and the secret it was extracting came back
  empty. Found by the drill on its first run. `sed -n 's/^KEY=//p'` has no such dependency. The wider
  point: a PCRE look-behind buys nothing over a substitution here, and it costs a portability
  assumption nobody wrote down.
- **A drill that flips its fixture on a timer is a race the drill can lose in both directions.** The
  neighbour-changed case flipped a status code after `sleep 1`, on the assumption the deploy would
  still be running — with stub commands the whole deploy finishes inside the sleep, and the "after"
  probe then reads the *unflipped* fixture and fails for a reason that has nothing to do with the
  code under test. There are exactly five neighbours, so the flip is keyed to **which probe this
  is** (calls 1–5 baseline, 6–10 comparison). Same family as every other fixture in here: make the
  condition a property of the state, never of the clock.
- **🛑 A WHOLE CLASS OF DEFECT IS INVISIBLE TO EVERY TEST THAT RUNS WITHOUT A DOM: THE AFFORDANCE
  THAT RENDERS, LOOKS RIGHT, AND DOES NOTHING.** Round 6 found two of them in code this repo had
  never opened in a browser — Enter not committing a name, Escape destroying the draft and closing
  the shelf — and both were invisible to 1 953 passing tests, to a typecheck, and to five previous
  rounds of people reading the source. `scripts/smoke.mjs` is the answer: headless Chrome over CDP,
  **real key events** (`Input.dispatchKeyEvent`, which takes the whole propagation path — the only
  way to see a capture-phase `stopPropagation` on `window` swallow a React handler five nodes below
  it), no new dependency, because Chrome is installed and node 22+ has a global `WebSocket`. The
  moment a harness starts poking `el.value` instead of pressing keys it has stopped testing the
  thing that broke.
- **A harness that leaves state behind must not depend on that state being absent.** The smoke pass
  typed a fixed song name, and the shelf refuses a name already taken — so it committed on the first
  run and silently no-opped on every run after, which reads *exactly* like "Enter does not commit":
  the very defect the step exists to catch. Two red runs were reported before the harness was
  suspected, and the fix that mattered was already in place. Fresh name per run.
- **A fixed sleep after an action measures the store's latency and calls the result a product
  fault.** The same step waited 1 200 ms for a commit that goes over HTTP against a shelf with 76
  songs in it. Wait for the *condition*, with a deadline.
- **Six rounds in, the count per round is not falling — what changed is *where*.** The relay, which
  earlier rounds hammered, came back with zero serious findings; the surfaces that shipped most
  recently came back with eight. So these rounds measure how well a surface has been *reviewed*,
  not how correct it is, and "no findings" from a reader who has read it four times is close to no
  evidence. The reviewer that found the most was the one pointed at code that had never been opened
  in a browser.
- **🛑 A HARNESS THAT DOES NOT REPORT ITS OWN CONFIGURATION MEASURES WHICHEVER MODE IT HAPPENED TO
  GET.** `scripts/smoke.mjs` was run five times to verify U3's *offline* path. All five ran online:
  `apps/prototype/.env.development` sets `VITE_CIMBALOOP_SERVER=http://localhost:8787`, so every
  dev-mode vite the harness starts is a relay client — and a relay from an earlier session was still
  listening on 8787, so the store was HTTP, the room was live, and every assertion passed for reasons
  that had nothing to do with IndexedDB. Nothing in twenty green checks says which mode ran; the
  discovery was accidental, from noticing that a *fresh browser profile* opened `/songs` with two
  songs already in it. The mode was only pinned down by moving `.env.development` aside and running
  again — which then found nothing, but that is the point: **an untested path and a passing path look
  identical from the outside.** Generalisation: a harness with a mode must print the mode, and
  "offline" is not established by declining to configure a server — it is established by asserting
  that there is none.
- **Deleting a cut feature's tests is part of the cut.** U4 removed the storage-persistence grant, and
  nine passing tests described it in careful detail — the grant returning the *state* rather than the
  answer, a browser with no `persist()` keeping the numbers it does have, the eviction warning never
  printing for a `null`. Every one was correct, and leaving them would have left a suite asserting the
  precise behaviour of code with no callers: the machinery still works, so putting the button back
  looks free, and the reason it was cut lives only in a document. They were replaced by one scan
  asserting **nothing asks for the grant anywhere** — the failure the cut actually introduces — and by
  one asserting the surviving module has **exactly one caller**, because *retained* and *unwired* are
  different states and only one of them is what the plan said.
- **A hand-written list of a type's cases is a guard that silently stops covering the type.**
  `route.test.ts`'s *"every Route kind is answered by something"* looped over
  `['shelf','song','page','unknown']`. U5 added `new` and `copy` to the union; the scan stayed green —
  and would have stayed green if neither outlet had been written, which is the entire claim it exists
  to make. Same family as the `readdirSync` scan that retired when its files moved, and the same fix:
  **enumerate from the type at runtime.** TypeScript unions do not survive to runtime, so the union's
  *source text* is the type — parsed out of `route.ts`, with the parsed count asserted so a regex that
  stops matching fails loudly instead of covering nothing.

- **A dropped-tick counter that has never counted one is a promise, not a measurement.** U6's browser
  gate over a 201-song shelf reported *zero* `skip query: too late` across a run that opened a song out
  of the list, played, and came back — which is exactly what a harness listening on the wrong console
  channel reports. `skip query: too late` is a **warning**, not an error, so a listener filtered to
  `type === 'error'` (which the two earlier harnesses in this repo used, for errors) would have been
  deaf to it and said so with a green tick. The control is two lines: emit one from the page at the end
  of the run and assert the count goes to 1. Generalisation, and it is the sixth time: **a guard that
  reports an absence must be shown capable of reporting a presence**, and the cheapest way is to
  manufacture the presence after the real assertion has been made.
- **A fixture's stated fact is not a fact until something has read it back.** The same gate seeded 201
  songs with hand-picked `updatedAt` values spread over a week, then asserted that *recent* order put
  the newest first — and it failed, naming a song seeded in the middle. The server **stamps the row at
  save time** (`room.ts`: the row's `updated_at`, deliberately not the document's frozen field), so
  every seeded date was overwritten by the write that carried it and "recent" was insertion order. The
  test was wrong and the app was right, which is the failure mode worth naming: a fixture that asserts
  its own inputs back to itself will pass, and this one only failed because the ordering it claimed was
  visible on screen. It also produced the check that mattered more — **opening a song does not bump it**
  (`checkpoint()` runs only for a dirty room), so looking at somebody's song does not reorder
  everybody's shelf.

- **The guard that fires on a schema change is the one that keeps a published document true.**
  Adding `project_invite` turned `privacy.test.ts` red — it enumerates every column in `db.ts`'s
  schema and fails on any the privacy policy does not account for. Ten columns nobody had described
  yet, in a page that says *"that is the whole database"*, on a site where the policy is a legal
  artefact Google requires at a stable URL. The row was written into `privacy.html` before the names
  were allowed through the allow-list, which is the order the guard exists to force — and the thing
  worth transferring is that the guard is not about privacy: it is about a **document that claims to
  be complete**. Any such claim wants a test that fails when the thing it describes grows.
- **An `ok()` that no path can turn into a failure is decoration.** The first run of the invitation
  browser gate printed *"the invitation is withdrawn"* immediately after a `TIMEOUT` on the very
  element that would have proved it — the assertion was unconditional, so it passed while the step
  did nothing. Worse, the step was wrong for a reason the harness could not see: the invitation was
  single-use and already **spent**, so there was no withdraw button to press and the product was
  behaving correctly. Two rules out of one bug: an assertion has to be able to fail, and a harness
  step that reads UI state should also ask the *server* what it holds, because the two disagreeing is
  the finding.
- **Two ways of asking "are these the same document" both answered wrongly, and each answer was
  plausible enough to act on.** 75 rows had to be shown to be untouched starter songs before they
  could be deleted from production. Normalising the minted ids with a regex left **20 distinct
  shapes** — which is nothing but the order `Object.values(parts)` happened to come out in. Diffing
  two documents element-by-element reported dozens of `"on": true` vs `"on": false` — which is what a
  **misaligned** text diff always reports once the two sides differ in length earlier on. Both said
  *"these have been edited"* about documents that were identical. The comparison that works throws the
  text away and rebuilds each song **keyed by content rather than by id**: join tracks to parts
  through the section, drop every minted id, sort. One song, 75 times. The generalisation is that a
  normaliser is a *claim* and needs its own control — flip one cell, change one gain, change the name,
  and check each still reads as different — because a normaliser that has quietly flattened everything
  agrees with itself perfectly.
- **Prefer matching on emptiness over matching on sameness.** The written criterion for the deletion
  was "the document is byte-identical to a starter song", and it cannot pass at all: `starterSong()`
  mints four kinds of id, so two copies of one song are never the same bytes. What was actually
  sound was a list of facts *about the row* — zero events, no owner, `sequence = 0`, no grants, no
  invitations, created before the fix — none of which needs a normaliser to be right. A criterion
  that requires a transformation to evaluate has smuggled a second implementation into the decision.

- **🛑 `rg -r` IS `--replace`, NOT `--recursive`, AND IT REWRITES THE EVIDENCE WITHOUT SAYING SO.**
  Symptom: `rg -rn "chip--song" .` printed three hits reading `.chip.n` and `.n .chip__v` — the class
  I was searching for had been silently replaced by the letter `n` in every line of output. Ripgrep
  is recursive by default, so `-r` is free to mean `--replace`, and `-rn` parses as `-r n`. There is
  no error, no warning, and the hit *count* is correct; only the text is a lie. It read as "the class
  appears in a comment and in two mangled selectors", when the truth was that `scripts/smoke.mjs`
  queries `.chip--song .chip__v` twice and was about to break — the one fact the search existed to
  find. **Generalisation: a search flag that transforms output is indistinguishable from a search
  flag that filters it**, and the failure mode is a confident wrong answer rather than an empty
  result. Same family as the Bash tool's silent blindness to `node_modules`. Use `rg -n` and let
  recursion be the default it already is.

- **🛑 A REGEX MASS-CONVERSION HAS A BLIND SPOT SHAPED EXACTLY LIKE THE CASES YOU DID NOT IMAGINE,
  AND IT REPORTS SUCCESS.** Collapsing fourteen font sizes onto a token ladder was a `sed` over
  `font-size:` and `font:` that handled an optional `600 ` or `700 ` weight. It converted 33 of 34.
  The survivor was `font: italic 600 0.72rem/1 var(--mono)` — a *style* keyword before the weight,
  which the pattern had no branch for. `sed` does not report what it declined to match, so the run
  looked complete and a follow-up `rg` for the literal was the only thing standing between that and
  a stylesheet claiming a discipline it did not have. What actually caught it was writing the guard
  **before** believing the conversion: `css.test.ts`'s ladder test scans the *result* and names the
  offender. **Generalisation: never let the transform be its own evidence.** Convert, then scan the
  output with something that does not share the transform's assumptions, and give that scan a
  negative control — this one was run against a planted `0.86rem` and a planted
  `font: 600 0.91rem`, and caught both.

- **❗RUN THE CONTROL ON A *FIX*, NOT ONLY ON A GUARD — IT WILL SOMETIMES TELL YOU THE BUG COULD NOT
  HAPPEN.** Making the editor's rows stop stretching (`.grid { align-items: flex-start }`) left them
  at `min-width: max-content`, and `.row__text` is a `white-space: nowrap` Strudel line. The reading
  is obvious and was wrong: `min-width` beats `max-width`, so one long line should drag its track
  wider than every other track. I wrote the cap, planted a 621px line in a 649px row, and the row
  stayed at 649 — then took the cap **back off**, and it stayed at 649 again. `.row`'s
  `grid-template-columns` are two fixed lengths, and content never widens a fixed track; an item
  spanning both overflows and scrolls. **Without the second half of that control the cap ships, the
  suite is green, and a permanent docblock explains a mechanism this grid has not got** — the most
  durable kind of wrong, because the next reader has no reason to doubt it. The rule the file already
  states for guards holds for fixes: *assert what you looked at*. A change that prevents nothing is
  indistinguishable from one that prevents something, unless you remove it and watch.
- **A type signature copied into a test fake is a second declaration, and it rots silently.** Three
  session fakes wrote `onPeers: none as (fn: (n: number) => void) => () => void` — restating the
  transport interface rather than pointing at it. When `onPeers` grew from a count to a roster, all
  three went on asserting it hands over a number. TypeScript did catch these, because the fakes are
  annotated `CollaborationTransport` and the widening was in the argument position; the failure mode
  it is worth naming is the one where it does **not** — a restated signature that stays assignable
  while meaning something else, at which point the fake is a rig testing a protocol the app no longer
  speaks. `none as CollaborationTransport['onPeers']` cannot drift, and reads better. Same family as
  the hand-written field lists elsewhere in this file: **anything the type system can enumerate for
  you is a thing you must not enumerate by hand.**
- **🛑 A GUARD KEYED TO A *PHRASE* IS DEFEATED BY REWRITING THE PHRASE, AND ITS OUTPUT IS
  INDISTINGUISHABLE FROM A CLEAN PASS.** `privacy.test.ts` carried the one guard in this repo written
  purely to protect the future: while no sign-in code existed, the policy page had to carry a "not
  built yet" marker; the moment any sign-in code appeared, the marker became forbidden. Exactly the
  right idea — there is no state in which somebody has to remember. It was keyed to the literal
  `Not available yet`. The flag was later reworded to **"Being rolled out"**, sign-in shipped on
  2026-08-12, and the guard went green over a deployed public privacy policy that said *"Cimbaloop
  does not have accounts"*, *"the sign-in button is not on the page yet"*, and *"nothing described
  here has happened to anybody so far"* — three false statements on the one page whose entire job is
  to be true, under a suite of 2 155 tests, for two days. Checked afterwards against the deployed
  file: the replacement list matches **four** separate claims in it.
  The trap is specific and worth naming, because it is the opposite of the usual advice: **every
  branch of that assertion was a `not.toMatch`**, and a `not.toMatch` passes just as happily against
  a pattern that has stopped matching anything at all. A negative assertion is only evidence if
  something proves the matcher can still see a positive. So: key the guard to the **claim** and
  collect every phrasing of it in one named list; hold that list in the one place both surfaces use,
  because the About page and the policy page had drifted onto two private spellings and each was
  watching for a sentence the other no longer said; and give it a **two-sided control** — planted
  text that must match, and innocent text that must not, since a regex matching everything makes the
  guard impossible to satisfy rather than trivial to, and both failures are silent. Same family as
  the source scan that went green when the files moved out from under it, and as this guard's own
  neighbour, which enumerated `actor.ts` and missed `google.ts`.

- **❗Four fake transports failed the build and the fifth failed at runtime, because the fifth was
  cast.** Adding one member to `CollaborationTransport` broke every hand-built fake in the package,
  which is the good outcome and exactly what the *"a signature copied into a test fake is a second
  declaration"* entry predicts: the compiler named all four, each took one line, done before anything
  ran. `sync.test.ts` built its rig with `as unknown as CollaborationTransport` — so it compiled
  clean and then threw `this.transport.onRole is not a function` **from the session's constructor**,
  which meant two unrelated clock tests failed with a message about roles. The cast was reasonable
  where it was written (the rig's whole point is a transport that answers nothing, so most members
  are deliberately absent), and that is the trap: **a cast is a promise that this object is that
  type, and it keeps the promise silently after it stops being true.** The generalisation:
  `as unknown as T` on a test double converts a compile error into a runtime one **in a different
  test** — grep for it whenever an interface grows a member, because the build will not.

- **🛑 A comment-stripper deleted a quarter of the file it was scanning, and the scan stayed green.**
  `title.test.ts` opened with `/\{\s*\/\*[\s\S]*?\*\/\s*\}/g`, meaning *lift the JSX comments out of
  the markup*. But `{` and `/*` are adjacent in a JSX comment only **by convention**, and the first
  `{` in `Editor.tsx` opens an interface whose first member carries a docblock. The lazy body then
  ran to the first comment terminator that happened to be followed by whitespace and a `}` — **26 588
  characters later, 25% of the file** — taking the whole acquire effect with it. Nothing failed,
  because every assertion in that file is about markup living outside the hole. It was found only
  when a second scan of the same file went looking for something inside it and could not find code
  that is plainly there. Two rules, both already in this file, and neither was applied: **a scan must
  assert what it looked at** — landmarks from both ends *and the middle*, plus a floor on how much of
  the file survived, which is now the first `describe` in that file with the old expression as its
  executed control; and **never let a regex conversion be its own evidence**. The generalisation is
  about the regex, though: **a lazy `[\s\S]*?` between two anchors is bounded only by where the
  *closing* anchor next appears, so if the opening anchor is ambiguous the span is unbounded in
  practice.** Here `{` is the most common character in the file. Every other source scan in this tree
  strips block comments *first* and never anchors on a brace, which is why this was a population of
  one — a JSX comment simply collapses to an empty `{}`, and nothing cares.

- **🛑 `prettier --write` on a repo with no prettier config rewrote 629 lines of a file I was making
  a six-line change to.** Reached for out of habit after a hand-edit, on the assumption that a
  TypeScript repo has a formatter. **This one does not** — no `.prettierrc`, no `prettier` key in
  any `package.json`, no format script — so the defaults applied: 80 columns instead of the ~100 the
  file is written to, and double quotes instead of single. `git diff --stat` went from 6 lines to
  **629 insertions and 388 deletions**, and a `css.test.ts` scan of `PLAY_GLYPH` failed immediately
  because the reformat had changed the shape it matches. That failure is the only reason it was
  caught in the same minute rather than being committed as a diff nobody could review. ❗**`git diff
  -w --ignore-blank-lines` does not separate the two**, and it is worth knowing why before reaching
  for it in this state: `-w` ignores whitespace *within* a line, while rewrapping moves words
  *across* lines, so it still reported 426/185. `--word-diff` is the one that sees through it, and
  what it showed was every import in the file requoted. The recovery was `git checkout HEAD --` and
  re-applying five known edits by hand, which only worked because the semantic changes were small
  and written down. **Check for a formatter's config before running the formatter**; a tool with
  defaults will always do *something*, and in a repo that has never run it that something is a
  whole-file rewrite wearing the same commit as your fix.

- **🛑 A guard keyed on the *shape* of a control cannot see the control that is shaped differently.**
  `held.test.ts` enumerated every `<input>`/`<select>` in the song panel whose handler matched
  `on(Loop|Name|Preset)` and asserted `disabled={!canEdit}` on each, with a working negative control.
  It passed while `import` — a `<label>` around a hidden file input, calling `onImport` — could
  replace the entire document during a refusal. Both halves of the key were wrong: the element was
  not in the shape list, and the handler was not in the family. The repair is a second guard keyed on
  **what the prop does to the document** rather than on what draws it, and the older lesson restated:
  a scan must assert *what it looked at*, and "the fields" is not the same set as "the writers".

- **🛑 A probe that discriminates is not necessarily discriminating on what you think.** Sign-in
  looked broken, so `accounts.google.com/gsi/button` was `curl`ed once per origin with an `Origin`
  header: every `localhost` port came back **403**, production came back **400**, and a made-up
  domain came back 403 — which reads exactly like an allow-list, negative control and all. It was
  reported to the owner as the blocker. It was wrong: that endpoint refuses a request lacking GSI's
  own generated parameters, and the 400/403 split was about the parameters, not the origin. The real
  answer came from loading the app in a browser, where Google initialised happily at
  `http://localhost:5190` and drew its button. **A control only controls for the variable you
  varied** — same origin-minus-one-thing is not the same as same-request-minus-one-thing — and the
  second attempt at inferring it was wrong too (`renderButton` inserts a 0×0 iframe whether or not
  the fetch succeeds, so "is there an iframe" could only ever answer yes). Where a fact belongs to a
  third party, **report their words rather than deducing them**.

- **❗An instrument that has never been made to fire is not an instrument.** The console watcher that
  repeats `[GSI_LOGGER]` lines wrote its own output through the `console.log` it had just wrapped,
  and its output quotes Google's text — so it matched its own filter, on every line, for ever. 1.6 MB
  of `Google says: Google says:` before the harness gave up. Nothing about the code looked wrong;
  what found it was forcing a real refusal with a client id that lists no origins, *before* handing
  the thing over. A diagnostic added to save a console can destroy it, and it will do so on exactly
  the occasion it was written for.

- **🛑 THE HARNESS PRESSED A KEY INTO A `disabled` CONTROL, AND REPORTED THE CONTROL AS BROKEN.**
  `smoke.mjs` step 5 failed with *"the preset picker changed the address — ArrowDown loaded
  nothing"*. The picker was fine. It was `disabled`: `canEdit` is `status === 'live'` (`session.ts`,
  deliberately — the editor is read-only until the room is joined), a socket takes a second or two,
  and inside that window the select renders, looks right, and `.focus()` on it is a **silent no-op**.
  The step had waited for `.pick--preset !== null` — which proves a thing is *on screen*, and on
  screen is not accepting input. Three costs, in order of how long each wasted:
  - **It read as a product bug.** The message named the app's affordance, so the first hour went into
    `menus.tsx` and `onPreset`, which were correct the whole time. A probe outside the harness passed
    on the first try, which is what finally pointed at the harness.
  - **Waiting for the engine was the decoy.** The step waits for `engineCensus().live === 1` before
    touching the picker, and that felt like a barrier. It is a barrier on the *wrong thing*: with the
    samples warm, audio boots **faster** than the join, so every check before this one passed while
    the document was still read-only. **The precondition was the permission, not the audio.**
  - **It was a latent race that had been passing.** Nothing changed in the picker; the join got
    slower relative to the boot (a fatter dev database, a warmer sample cache) and the race started
    losing. A green run had never meant the barrier existed.
  Fixes, and the second is the transferable one. **Wait on `disabled === false`, not on existence** —
  and make that wait *a reported check* (`the editor became editable once the room was joined`), so a
  timeout says the join never completed instead of blaming the next control. That needed `reached`
  beside `until`: `until` throws, which is right for a precondition and wrong when the wait **is** the
  claim, because a throw takes the remaining checks with it. Second, **a failure message must carry
  what the check looked at.** *"ArrowDown loaded nothing"* is produced identically by a disabled
  select, a select already on its last option, a focus that went elsewhere, and a genuinely dead
  handler — four different bugs, one sentence. It now prints `disabled`, `selectedIndex`, whether the
  select actually held focus, and whether the shell was `--held`; with that line the diagnosis was
  immediate. The generalisation: **a UI harness must assert a control is usable before it asserts
  what the control does, and `disabled` is the whole difference between rendered and reachable.**

- **🛑 A CLAMP ON AN IMPOSSIBLE VALUE IS A BUG DETECTOR SWITCHED OFF, AND IT HID THE BUG IT WAS
  WRITTEN NEXT TO.** `midi.ts`'s variable-length-quantity encoder began `Math.max(0, Math.round(n))`
  — defensive-looking, three characters, and actively harmful. The negative control wrote every note
  *off* after every note *on*, so the deltas between events ran backwards; each negative delta was
  clamped to `0`, the file still parsed perfectly, and it described a piece in which all thirteen
  notes happen at tick zero. **The test walked the whole event stream and passed**, because it only
  asserted that the stream *parsed*. Two separate failures, and both are the same mistake:
  - **The encoder corrected a value that cannot legitimately occur.** With the events sorted, a
    negative delta is impossible; if one appears the code is wrong and *no file* is the right answer.
    It throws now. **A clamp is a silent correction, and silently correcting the impossible converts
    a loud bug into a quiet wrong answer** — the exact trade this repo spends its lessons on.
  - **Parsing is not the claim; the times are.** The test now reconstructs absolute ticks from the
    deltas and compares them against the note list, so the appended-offs control fails immediately.
  ❗**And a third, found by the same sweep: every timing assertion was *relative*.** Decoded ticks
  were compared against `songNotes`, and both sides went through the same `BEATS_PER_CYCLE` — so a
  control setting it to 3 produced a wholly self-consistent file at three-quarter speed and all
  eleven tests passed. A wrong-tempo export that nothing could see. The fix is an **absolute anchor**
  with the contract written out longhand rather than imported (a cycle is four beats; PPQ is 480),
  because importing the constant makes the test agree with the code by construction — which is the
  one thing it must not do. Seven controls were run in the end; **three of them found something, and
  two of those three were guards that had just gone green.**

- **🛑 A HARNESS THAT FAILS FOR THE WRONG REASON IS NOT A RED TEST, IT IS A BLIND ONE.**
  `scripts/deploy-drill.sh` reported **10 of 16 failing**, and every one of the ten printed the same
  sentence: *"the deploy counter did not move (0 → 0)"*. `deploy.sh` had grown a ratchet — it refuses
  to ship unless `version.json`'s `deploy` number moved between the two commits — and the drill's
  fake repository has no `version.json`, so both reads fell back to `0` and **every run died at the
  ratchet before reaching a single thing the drill exists to exercise**. The backup ran, and then
  nothing: no build, no restart, no rollback, no neighbour comparison. Four days, and the drill is
  the **only** thing that ever executes the rollback branch, because on the real box you cannot reach
  it without breaking the site first.
  ❗**It was found by running it, not by reading it** — and it was run only because a new step was
  being added to the path it drills. Had that step been added without running the drill, it would
  have inherited a harness covering nothing and looked exactly as covered as everything else.
  The two halves of the generalisation:
  - **A red harness is not self-diagnosing.** Ten failures with one cause read as "the thing under
    test is badly broken", which is the reading that makes you stop looking at the harness. The tell
    is that the failures were *identical*, and identical failures across independent cases are a
    property of the rig, not of the code.
  - **A guard added to a script is a guard added to every harness that drives it**, and the harness
    is where it lands first. The ratchet was correct and the drill's fake world was simply older than
    it. So the fix is not only the `version.json` — it is **case 4, which drills the ratchet itself**:
    a commit whose counter did not move must be refused, must say which check refused it, and must
    stop *before* the restart. The check that blinded the drill now has a case in the drill, which is
    the only arrangement under which this cannot recur silently.

- **🛑 A BARRIER THAT IS SATISFIED BY SOMETHING ELSE ON THE PAGE IS NOT A BARRIER.** `smoke.mjs`
  step 6 waited for `.acc__role !== null || document.body.textContent.includes('Share this song')`
  before measuring the access panel. The second clause is drawn from props the instant the panel
  mounts; the first is drawn only once `useAccess` has answered. So the wait was satisfied *before*
  the thing under test existed, the step went on, found no role and no link sentence, and reported
  **"the panel said what a link means" as the failure**. Intermittent — it passed on a fast run and
  failed on a slow one — and the sentence it printed sent the reader to `Access.tsx`'s copy, which
  was fine.
  The generalisation: **wait on the subject, never on a disjunction that includes the scenery.** An
  `||` in a barrier is an invitation for the cheap side to win, and the cheap side is by construction
  the side that does not require the work you are waiting for. If the subject legitimately may not
  appear, the honest shape is to wait for the subject alone and let the timeout say so — the failure
  message is then about the thing that did not happen rather than about the check that ran too early.
  Same family as the drill above: a harness failing for the wrong reason sends you to the wrong file.

- **🛑 A BARRIER THAT IS NOT ON SCREEN YET FAILS AS ITS OWN CAUSE.** The dual of the entry above, and
  found the same week. `smoke.mjs` step 9 waits for `.pick--preset` to be enabled, which is the right
  subject — a document that has not joined the room refuses the command, and blaming the button for
  that would be a *wrong* answer rather than a missing one. But `.pick--preset` lives **inside the
  song panel**, and step 9 arrived on a page where no panel was open. The selector matched nothing,
  the wait ran its full 30 s, and the step printed
  `NO the room joined, so the document is editable` — an assertion about the relay, about a room that
  had in fact joined, for a control that was simply not mounted. Fixed by clicking the `preset` chip
  first, so the barrier's subject exists before it is waited on.
  The generalisation: **a barrier asserts two things at once — that the state is reached, and that
  the thing carrying it is rendered** — and its failure message can only name the first. So a
  barrier is only honest when its subject is unconditionally present by the time the step runs;
  otherwise the step must *make* it present, and the making is part of the step, not setup that
  happened to work in the step before. The tell here is a wait that burns its whole timeout: a state
  that is genuinely slow arrives late, while a node that does not exist takes exactly the maximum,
  every run.

- **🛑 A COMMENT-STRIPPER THAT TREATS A TEMPLATE LITERAL LIKE A QUOTED STRING BLANKS CODE, AND THE
  SCAN THEN REPORTS THE FILE CLEAN.** `mixhere.test.ts` scans `song.ts` for every call of `rowOf` and
  `partChain` and requires the first argument to be a `trackHere(…)` result. It strips comments and
  string literals first, so a call named in a docblock is not a call — and its first version handled
  `` ` `` exactly as it handled `"`: blank to the closing delimiter. `songText` builds its line as a
  template whose hole is `${rowText(rowOf(t, part), …)}`, so **the one call site the brief had
  already got wrong was erased before the regex ran.** The scan found nothing there and said so; the
  test that caught it was the one asserting *which* enclosing functions were found, which named
  `songText` as missing.
  The mechanism: an interpolation is not part of the literal. It is arbitrary code — including
  nested strings, comments and further templates — and it resumes at brace depth, so a stripper has
  to track a stack of open templates and the brace depth each resumes at rather than scan for a
  closing backtick.
  The generalisation is the file's oldest one arriving through new syntax: **a scan must assert what
  it looked at, not only what it failed to find.** "No violations" and "no code" are the same output.
  Here the enumeration assertion was cheap — a list of five function names that must appear — and it
  is the only thing standing between this guard and a permanent, silent, confident pass. Two negative
  controls now pin it: one appends a raw call in a template hole and requires it to be reported, one
  appends the same call written correctly and requires it not to be.

- **🛑 `el.click()` DOES NOT FIRE `pointerdown`, SO A CONTROL THAT SELECTS ON POINTER-DOWN IS NOT
  SELECTED — AND THE FEATURE UNDER TEST TAKES THE BLAME.** `smoke.mjs` step 11 overrides a track's
  gain in one section and reads it back in another, which needs the strip's section chips clicked
  twice. `SectionChip` selects on `onPointerDown`; a scripted `.click()` dispatches `pointerdown`
  never and `click` only, so **neither selection happened** and both halves of the comparison read
  the same section. The step reported *"the other section keeps the track's value — it was 0.80, the
  override set 0.50, and the other section now reads 0.50"*, which is a precise description of the
  bug the step exists to catch, and it was false: the routing was correct and the harness had not
  moved.
  The generalisation: **a scripted `.click()` is a strictly smaller event than a click**, and which
  handler a component chose is invisible from the outside — `onPointerDown` is common for anything
  that must win a race with a drag, which is most things in a grid editor. Drive a real pointer, or
  use a path the component genuinely offers (this one focuses `.sec__name`, which carries
  `onFocus={onSelect}` for the keyboard), and then **assert the state you were trying to reach**.
  The fix here is one line — `reached(… .classList.contains('sec--sel'))` — and it converts a wrong
  answer about the application into a right answer about the harness. Same family as the two barrier
  entries above: a harness that fails for the wrong reason sends you to the wrong file, and this one
  sends you there with corroborating numbers.

- **🛑 A FILE THAT EXPLAINS WHY IT DOES NOT DO X CONTAINS THE STRING X, SO A RAW-TEXT SCAN OF IT
  IS RED BY CONSTRUCTION — AND THIS REPO HAS NOW DONE IT FIVE TIMES.** `disposition.test.ts` (D34)
  asserts that `packages/loopgraph/src/index.ts` no longer re-exports `sandbox/`. It failed on its
  first run: the export was gone, and what matched was the docblock added in the same edit, which
  says *"Not `sandbox/`"* and then spends four lines on why.
  ❗**The count is the entry.** `privacy.test.ts`'s header already calls itself *"the third time this
  repo has hit that shape"* — `css.test.ts` matched a comment describing `.hits__b:disabled`,
  `library.test.ts` matched the prose above the effect it was policing — and `pages.test.ts` then hit
  it a fourth time on `vite.config.ts`, whose comment names `board.html` and `soak.html` while
  explaining that they are deliberately not build inputs. Each of those files writes the lesson down
  at length. It happened again anyway, which means writing it down where it bit is not the fix.
  The mechanism is that a rule and its rationale live in the same file **by design**: the house style
  is that a decision is written where the thing lives, so *the better the comment, the more certainly
  it contains the forbidden token*. The scan is not reading code, it is reading code plus an essay
  about the code.
  ❗**Note the direction, because the neighbouring entry above is the opposite case** — there,
  comment-stripping did *not* save the scan, since the planted violation was a string literal and a
  string literal is not a comment. Both hold at once: **strip comments before scanning, and do not
  believe that stripping is a boundary.** The rule to carry: a scan over a file this repo documents
  reads the stripped copy **by default**, and pairs the strip with the file's oldest rule — an
  assertion on a line the stripper must *not* have eaten, so a stripper that runs away is red rather
  than agreeable.

- **🛑 NINE GUARDS, AUDITED AT ONCE, AND THE QUESTION WAS "COULD THIS PASS WHILE COVERING NOTHING?"**
  Done 2026-08-28 over all 40 filesystem-reading tests in the tree, because this file's oldest rule —
  *run the negative control* — had been applied one guard at a time, as each was written, by whoever
  was already thinking about it. Auditing them as a set is a different act, and it found nine. The
  exemplary ones are worth naming too: `mixhere.test.ts`, `boundary.test.ts` (twelve planted
  spellings, with the control strings *assembled* so the control is not itself inside the scan),
  `title.test.ts` (which re-runs its own **old broken stripper** and proves it was green while
  blind), `disposition.test.ts`, `pages.test.ts`, `migrate.test.ts`.
  - **A guard demanding a claim the app had outgrown, satisfied by an apology for it.**
    `privacy.test.ts` asks whether sign-in is built and then holds the page to the answer. Two tests
    in that file computed *built* differently: the policy test reads the whole `apps/server/src`
    listing (the fix its own docblock records, after S3 put Google verification in `google.ts`), and
    the About test still read `actor.ts` alone. So it answered **false** for thirteen days, took the
    `else` branch, and asserted that `About.tsx` still says *"there are no accounts"* — passing,
    because the sentence survives in a **comment explaining that it is false**. Two of this file's
    entries firing at once: a list of inputs is a thing you can leave one off, and a file that
    explains why it does not do X contains the string X. ❗The fix is not only the input: the branch
    itself is now asserted, because *"sign-in is not built"* is a premise, not a discovery.
  - **A scan blind to exactly the shape it exists to catch.** `protocol.test.ts` reads
    `socket.on('x', identifier` — the shape of a *wrapped* handler — so `socket.on('x', (raw) => …)`,
    the one shape a careless author writes, matched nothing, entered no list, and left the "bare
    handlers" set empty. Under a docblock arguing that passing for the handlers somebody thought of
    says nothing about the fourth. **Counting the registrations is what closes it**: a `socket.on(`
    the parser cannot read is now a failure rather than a silence.
  - **A stripper that blanked code, in its second file.** `docs/MIX.md` §4 records a comment-stripper
    treating a template literal like a quoted string and erasing the one call site the brief had got
    wrong. The same three regexes were in `commands.test.ts`, and `library.test.ts` had a third
    variant whose `//` pass was unanchored and truncated real lines whose *string content* was
    `'// '`. There is now one `strip.ts` — a character walk that keeps interpolations, with
    `mixhere.test.ts` holding its controls — and three files read their input through it.
  - **A file list that had lost the biggest file in the tree.** `commands.test.ts`'s `UI` was
    `App.tsx, Grid.tsx, Roll.tsx, menus.tsx, Sections.tsx` — the surface as it was **before U1 split
    `Editor.tsx` out of `App.tsx`** — so 117 kB carrying every transport control and every panel call
    site sat outside both of its scans from that day. Clean, as it happens. The directory is the
    input now, and the listing is asserted.
  - **`test.each([])` registers no tests and reports nothing.** `vocabulary.test.ts` listed `.tsx`
    files and asserted nothing about the listing, so an empty one would have left the describe
    holding a single passing test about `model.ts`. Its extractor is the gnarliest regex here and the
    three regressions its docblocks narrate survive as prose rather than as tests; two of them are
    now assertions.
  - **A regex that harvested selectors as declarations.** `css.test.ts`'s `declarations()` matched
    `(--[\w-]+)\s*:\s*([^;{}]+)` unanchored, so `.btn--play:disabled {` read as a custom property
    `--play` with the value `disabled`: **16 of 83 "declared" names were BEM modifiers**. A phantom
    only ever widens the set a `var()` may refer to, so the hole is silent, permanent, and shaped
    like the classes this stylesheet uses most.
  - **Three more of the same family.** `css.test.ts`'s `:disabled` scan asserted only that nothing
    was naked — 51 live controls could have dropped to zero and it would still pass (floored now, on
    both sides). Its zen-pairing test opened with `if (!premise) return;`, which is seven assertions
    that switch themselves off the day the premise moves (asserted now). `reorder.test.ts` parsed
    rules with `[^}]*` for the body, which lets an at-rule swallow the rule inside it — so a
    `display: none` nested one level deep would be attributed to a media query (the parse must now
    account for every `display: none` in the file). And `library.test.ts`'s `store.close()` rule has
    **never matched anything** — both occurrences are in docblocks — so it had only ever proved its
    own stripper works; it keeps the rule and gains a control.
  - **A test that wrote into the repository.** `spikes/c-parsing/04-corpus-filter.test.ts` wrote
    `corpus/filter-report.json` on every `npm test`, into a directory documented as generated and
    never hand-edited: a CI run left a dirty tree, and a change to `filter.ts` **rewrote its own
    evidence** instead of disagreeing with it. The committed file is the expectation now, and
    regenerating is `CIMBALOOP_WRITE_CORPUS=1`.

- **🛑 "NO MISSES" AND "NO ATTEMPTS" ARE THE SAME NUMBER OF MISSES.** `report.ts` voids a soak whose
  console monitor saw nothing, whose selectors missed, or whose peer-fed run drew no flash — three
  instruments, one rule, all written down. It still printed **PASS** for a run in which the editor
  never mounted and not one gesture was attempted, because the selector check compares `found <
  tried` **per kind of gesture** and a run with no kinds has nothing to compare: `Object.entries({})`
  is empty, so the filter passes. The empty case is not the clean case, and every scan in this file
  that counts *what it found* needs the same line as the ones that count *what it missed*. Fixed
  2026-08-28 with a `void` branch on `ticks === 0 || no attempts`; the run that exposed it is
  `docs/artifacts/soak-2026-08-28.md`, and `docs/lessons/editor-ui.md` has why the editor was absent.

- **A doc that cites a path or a `§` is making a checkable claim, and for 25 files nothing was
  checking it.** Written 2026-08-31, after `check-doc-paths.py` and `check-doc-sections.py` were
  built to answer *are the docs up to date*. Between them they found five errors that had survived
  every read: `strudel-engine.md` — the lessons file that **governs** `runtime.ts` — placed it at
  ~~`apps/prototype/src/loop/runtime.ts`~~, when the one thing CLAUDE.md emphasises about that file is
  that it lives in the **parent**; `UI-PLAN.md` made the mirror error with `Grid.tsx`; `equiv.md`
  still named the single `equiv.ts` it was specified against, which landed as a **directory**;
  `CLAIM.md` cited ~~`SONG-MANAGEMENT.md` "§595"~~, which is a **line number** wearing a section's
  clothes; and `DECISIONS.md` pointed at ~~`equiv.md` §4.1 and §4.3~~ for two Verified facts that
  renumbering had moved to **§7.2** and **§2.4**. The generalisation: **prose that names a location is
  data, and data rots.** Nothing here needed judgement to find — only something that looked.

- **❗Three drafts of those two scans were wrong in the direction that reports healthy docs as
  broken, and each wrong draft looked exactly as authoritative as the right one.** (a) The section
  scan anchored on `#` headings, but `equiv.md` numbers its subsections as **bold paragraphs**
  (`**5.8 Note names.**`), so five live references read as broken. (b) A `§` near a filename does
  not always belong to that file — `UI-PLAN.md`'s ~~*"measured with `LOAD.md`'s rig (§9 U6)"*~~ means
  **UI-PLAN's own** §9 — so proximity was read as reference and two more were falsely accused.
  (c) Both scans read **struck-through** text, and this repo annotates a correction by striking the
  old value rather than deleting it, so `~~§4.3~~ **§2.4**` was reported as the very defect it
  documents — **a guard that cannot read the house style flags every fix as a fault.** The rule
  the three share: **a scan's false-positive rate is a property of how well it models the thing it
  reads**, and the first draft always models the author's assumptions rather than the corpus.
  Each was caught only by opening the flagged line and finding the doc was right.

- **`$?` after a pipe is the exit code of the last stage, not of the thing being tested.** The first
  negative-control run of both doc guards printed `EXIT=0` for a deliberately broken input, because
  it was `python … | tail -3; echo $?` and `tail` always succeeds. The control appeared to prove the
  guard was blind when the guard was working. Redirect to a file and check `$?` directly, or read
  `${PIPESTATUS[0]}`. Same family as the rest of this file: **a control that fails for the wrong
  reason is not evidence, and one that passes for the wrong reason is worse.**

- **`ON DELETE CASCADE` emptied the table the test was about, so the assertion measured the foreign
  key and reported the guard.** Written to prove that trimming a project's event log leaves the tail
  alone when there is no head row to measure against — `db.removeHead(id)` then
  `expect(rooms.trimLogs(1)).toBe(0)`. It passed on the first run and the zero was meaningless:
  `project_event.project_id REFERENCES project_head(project_id) ON DELETE CASCADE` with
  `foreign_keys = ON` had taken every row with the head, so there was nothing left for the floor to
  spare. Worse than a test that proves nothing: it left a docblock claiming the `NULL` arm protected
  "a project mid-creation, or one whose head write failed", when the schema makes that state
  unreachable. Rewritten to assert what is true — the rows go by cascade, so the arm is belt and
  braces — and the docblock corrected to say so. The generalisation: **when a setup step and the
  thing under test would produce the same observation, the test has no signal**, and the cheap check
  is to assert the intermediate state (`eight rows before`) so the two are told apart by name.

- **A retention test that polled the deleting function passed against the unfixed server.** The claim
  was "the sweep now removes expired session rows"; the test polled `db.pruneSessions(now)` until it
  reported nothing left, then asserted the row was gone. It went green on the first run — against a
  build with no sweep change at all — because `pruneSessions` *deletes*, so the poll was itself the
  thing removing the row and then agreeing with itself that the row had gone. Same family as the
  cascade entry above and worse in one way: there the setup masked the result, here the *observation*
  was the result. The fix is a barrier made of something the sweep does that can be read without
  being changed — a grave, dropped by the same tick, read by `buriedSince` — so the single
  `pruneSessions` call afterwards is asking about a sweep that has definitely completed. The
  generalisation: **an assertion must not be able to cause the state it asserts.** Before writing a
  poll, ask what the polling call does besides answer; if the only way to see a thing is to consume
  it, the test needs a different observable, not a longer timeout.
