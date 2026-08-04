# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository state

**Phase 0 is COMPLETE. The exit criterion — a playtest with someone who is not us — passed
2026-08-04, and the verdict was that it works well. Phase 1 (LoopGraph IR and roundtrip, the
keystone) is next; `docs/PLAN.md` §Phase 1 is the brief.**

Git: `mfagerlund/Cimbaloop`, **private**, `main`. Initialised 2026-08-04, one commit for all of
Phase 0. Private is not incidental — the scope guardrail below (do not show this to the Strudel
community during the PoC) is what it enforces, and the vendored `corpus/` makes it load-bearing.

```
npm install                          # npm workspaces: packages/*, apps/*, spikes
npm test                             # vitest, whole workspace (589 tests)
npm run typecheck                    # tsc --noEmit over everything
npm run check                        # typecheck + test
npx vitest run packages/loopgraph    # one package
npx vitest run spikes/a-headless/04-period-semantics.test.ts   # one file
npx vitest run -t 'slowcat'          # one test by name
npm run spike:browser                # Vite dev server for the browser spikes (B, D, S1)
npm run prototype                    # the vertical prototype — needs a human with headphones

node tools/ingest/extract-corpus.mjs <strudel-checkout>   # regenerate corpus/ (text only)
node tools/ingest/period-histogram.mjs                    # ~1 min, EXECUTES the corpus
```

| Path | What |
|---|---|
| `docs/PLAN.md` | The phased build plan. The long one; start here |
| `docs/DECISIONS.md` | Settled (D1–D13), Verified (Strudel facts), Measured, Open |
| `docs/specs/{equiv,period,security}.md` | The three pinned specs |
| `docs/GLOSSARY.md` | Terms used precisely |
| `packages/loopgraph/src/` | `ir.ts` `build.ts` `rational.ts` `period.ts` `eval.ts` `validate.ts` `equiv/` `sandbox/` — the only code with a future. `eval.ts` is D12's keystone; `equiv/` is the one relation that does all four jobs below |
| `spikes/a-headless/` | Spike A + the period differential tests + `07-eval-differential.test.ts` (D12's evidence) + `08-equiv-vectors.test.ts` (`equiv.md` §10 against the real engine). `FINDINGS.md` is the write-up |
| `spikes/c-parsing/` | Spike C. `FINDINGS.md` likewise |
| `spikes/{b-hotswap,d-orbits,s1-kill}/` | Browser spikes — **run 2026-08-03**, all three answered. `spikes/BROWSER-FINDINGS.md` |
| `corpus/` | The vendored Strudel corpus + `manifest.json`, `filter-report.json`, `period-histogram.json`. **Generated** — read `corpus/README.md`, never hand-edit |
| `apps/prototype/` | Phase 0's vertical prototype, **built**. `runtime.ts` is the only file that imports Strudel and doubles as the stand-in for `vocab.ts`; `engine.ts` is the IR hot-swap; `tiles.ts` is the board's model — every edit is a pure `Chain → Chain`, so `tiles.test.ts` tests the board without a browser; `board/` is React (Option A). `level.test.ts` runs P3's winnability gate headlessly |
| `tools/ingest/` | `extract-corpus.mjs` (text only), `period-histogram.mjs` (executes patterns, hardened child), `strudel-node-resolver.mjs`, `extract-samples.mjs` (→ `sample-pack.ts`) |

**Read the three `FINDINGS.md` files before touching the specs.** Spikes A, C and the browser
spikes each falsified something the specs asserted, and the corrections are recorded there first.

**Phase 0's last item, the vertical prototype, is built** — `apps/prototype/`, spine first (audio,
IR hot-swap, live scoring, the ghost, five authored levels through P3's winnability gate) then
Option A's board (lanes as layers 1:1 with orbits, chains left to right, palette docked under the
hole). `npm run prototype`. **It has been playtested by someone who is not us (2026-08-04) and it
works** — that was the actual Phase 0 exit criterion, the one no amount of green tests substitutes
for, and it is now met. ❗The *observations* from that session are not yet written down anywhere;
if they still exist, they belong in `docs/DECISIONS.md` under Measured before they decay, because
they are Phase 3's brief and nothing else in the repo records them.
Everything else is answered, and `equiv` is now **implemented** as well as specified (its 36
vectors run against the real engine; V21 came back falsified). The corpus is vendored (Spike C's coverage gate ✅ passes, the period
histogram ❗ falsified the 16-cycle cap), the browser spikes are run (**S1** ✅ the sandboxed frame
is killable, **B** ✅ no audible click at the swap though the onset-error numbers are still
uncaptured, **D** ✅ O8 confirmed and P9 confirmed as its fix), and the sandbox's Worker/frame
wiring is **no longer needed** for the threat it was designed against — D12 removed it.

Toolchain per D7: TypeScript + Vite, npm workspaces, vitest, **React — installed 2026-08-03, with
the board and not before**. The spine stayed framework-free on purpose and still is: `engine.ts`,
`game.ts`, `level.ts` and `tiles.ts` import no React, and every board edit is a pure `Chain → Chain`
in `tiles.ts`, which is why the board's behaviour is tested headlessly. React lives only under
`apps/prototype/src/board/`. `main.tsx` deliberately does **not** use `StrictMode` — its
double-invoked effects would boot a second `AudioContext` and a second scheduler, so the one thing
the prototype measures would be measured against a rig unlike the product.

**Decisions a new session should not relitigate:** D7 toolchain · D8 **Cimbaloop is the settled
internal and external project name**; the rename was performed 2026-08-03 (npm scope is
`@cimbaloop/*`) · D9 the found-corpus route failed its pre-registered test,
so levels are **authored** · ~~D10 three execution tiers~~
**largely superseded by D12**, though the URL format can still only carry bundle-resolvable
samples · D11 parse raw source with acorn,
never transpiler output · **D12 we do not execute untrusted JavaScript; LoopGraph is the
execution format and `Opaque` is a rejection.**

## What this is

A game that teaches loop-building: a real community [Strudel](https://strudel.cc) pattern plays
with one layer surgically removed, and the player rebuilds the missing layer from a palette of
operator tiles while the music keeps running. Three artefacts in dependency order — **LoopGraph**
(the IR: Strudel source ↔ editable graph), **Studio** (visual editor built on it, doubles as the
level-curation tool), **Game** (Phases 1→3→4→5).

Planned layout, per `README.md`: `packages/loopgraph/`, `apps/studio/`, `apps/game/`, `corpus/`,
plus `spikes/` and `tools/ingest`.

## The core mechanism

A Strudel pattern is a function `State -> [Hap]` (where `State = { span, controls }`), not a
recording. **One mechanism does four jobs**, and this is why the whole design hangs together:

- **Scoring** = multiset diff of two hap lists (no FFT, no audio analysis anywhere)
- **Roundtrip verification** = hap-diff of `P` against `emit(import(P))`
- **Level validation** = hap-diff of `full` against `full-minus-layer`
- **Partial credit** = hap-diff restricted to a subset of value keys

Consequences that are easy to get wrong (all verified against Strudel's source, `DECISIONS.md`
"Verified"):

- `controls` is not decoration — it carries `randSeed`. Semantics depend on state, not cycle time.
- `whole` may be absent (continuous signals). Only haps with `whole.begin == part.begin` sound —
  anything comparing haps must filter on `hasOnset()`. But that filter makes continuous signals
  invisible, so signals need a **separate continuous relation**.
- `queryArc` **swallows exceptions and returns `[]`**. "Empty" and "threw" must be distinguished
  or a broken pattern scores zero silently and a broken importer passes its own test.
- Tempo (`setcps`/`setcpm`) is **not recoverable from `queryArc`** — haps are in cycle units.
  It lives in the document preamble as an evaluated statement.

## Load-bearing invariants

Violating one of these is a re-plan, not a tweak. Full text in `docs/PLAN.md` §2.

| | |
|---|---|
| P1 | **The music never stops.** No submit/preview/evaluate button anywhere. Edits hot-swap at the next cycle boundary — ❗which **Strudel's scheduler does not do**: `cyclist.setPattern` swaps immediately and the next ~100 ms tick picks it up. Cycle alignment is ours to implement, and it costs up to one cycle (2 s at cps 0.5) of edit-to-audible latency. Both modes are in the prototype because it is a question about feel. |
| P2 | **Grade event semantics, not source text.** Never string-compare patterns. Honest limit: haps are control events, so this is not grading rendered audio. |
| P3 | **Ugly must be unreachable.** Palette constrained per level. This *constrains level selection* — an unwinnable candidate is filtered out, never "fixed" by loosening the palette. |
| P4 | **The reference is a scaffold that dissolves.** Ghost starts muffled, fades as `match%` rises, silent at 100%. |
| P5 | **The grid is a signal path, not a timeline.** Tiles are operators; a step view exists only inside mini-notation. ❗**That step view is an alternate spelling of whatever operator the level teaches** — eight hats typed as eight steps is *hap-identical* to `s("hh").fast(8)`, so level 1 was winnable without `fast` and P6 became decoration. Levels carry a `maxSteps` cap set below the taught operator's reach, and `tiles.test.ts` enumerates the entire reachable step space to prove none of it wins. Measured 2026-08-03 while building the board. |
| P6 | One new operator per level. |
| P7 | Representability is a growing tested subset. **Outside it is refused, not opaque-but-executable** (rewritten by D12). |
| P8 | Determinism holds, **gradability does not**: mini-notation `?` seeds from its ordinal position in the parsed string. Stochastic ops are barred from removable layers and the taught vocabulary (O9). |
| P9 | **One orbit per layer.** Shared orbits let a *muted* layer alter its neighbour's reverb (O8) — **measured 2026-08-03, and the control confirmed distinct orbits cure it.** The ghost counts as a layer: N layers need N+1 orbits. |

## Things that bite

- **`@strudel/core@1.2.6` does not import in Node — and the reason matters. FIXED.**
  `@kabelsalat/web@0.4.1` *does* export `SalatRepl`, from `dist/index.mjs`. But it declares
  `"type": "module"` while pointing `main` at `dist/index.js`, an **IIFE bundle with no ESM
  exports**. Bundlers read `module` and work; Node reads `main` and dies, and `core/repl.mjs`
  imports `SalatRepl` unconditionally, so *every* Strudel import fails in Node and none fail in
  Vite. The fix is an alias to upstream's own ESM build plus `deps.inline` — both in
  `vitest.config.ts`, nothing patched or vendored. An `overrides` entry pointing at a local shim
  package does **not** work: npm resolves it and then drops the package from the tree.

- **Three Strudel API traps, all measured in Spike A, all silent:**
  `Fraction`'s `n`/`d`/`s` are **BigInt** and the sign lives in `s`, so `` `${n}/${d}` `` collides
  for ±; Strudel's `Fraction` wrapper **silently ignores a second argument**, so `Fraction(1, 96)`
  is `1`; and `queryArc` returns haps in **structural, not chronological, order**.

- **`note` values are strings, not numbers.** `note("c e g")` gives `{note: "c"}`,
  `.scale()` gives `{note: "C3"}`, `note(60)` gives `{note: 60}`. Three spellings of one pitch,
  three different hashable keys. `equiv`'s normaliser must convert note names to MIDI numbers or
  every level whose author spelled notes differently from the target scores zero.

- **Parse raw source with acorn (D11), never the transpiler's output.** The transpiler discards
  source locations (escodegen, no sourcemap), destroys comments, throws for the *whole file* on
  one bad mini-string, and silently drops template-literal interpolations. *(The whole-file throw
  used to be argued as incompatible with P7's per-node `Opaque` fallback. D12 deleted that
  fallback, so the argument is void — but D11 stands on the other three reasons, and Spike C
  found the fourth was wrong anyway: the transpiler throws on interpolations rather than dropping
  them silently.)* Execution no longer goes through `evaluate()` at all in the product (D12);
  this governs which text the importer reads.

- **An orbit owns ONE reverb node and ONE delay node, and a `gain(0)` layer still fights for
  them.** `getReverb` regenerates the shared impulse response whenever an event's
  `roomsize`/`roomfade`/`roomlp`/`roomdim` differ from the last one's; `getDelay` does
  `setValueAtTime` on the shared node. Nothing short-circuits a silent event — `doughTrigger`
  calls `superdough` unconditionally. **But the reverb block is gated on `room > 0` with no
  default, so a layer with no `.room()` is not connected to the bus at all.** Three drafts of
  Spike D tested "one layer with reverb, one without" and could not have discriminated; the third
  was written *as the fix* for the second and reproduced the identical defect. Consequence beyond
  the spike: **P9's orbit rewrite is not sound-preserving**, so a candidate filter is still
  needed — affected iff two layers share an orbit *and disagree* on an orbit-global parameter.
  And **`orbit` must never enter `vocab.ts`**, or a player can undo the isolation.

- **`~` is a `rest` node, never a step name — and the way that survived is the real lesson.**
  `build.ts`'s `words()` used to turn `~` into `{kind:'step', name:'~'}`. That *emits* correctly:
  `emitMini` writes a step name verbatim, krill reads `~` back as a rest, so it built, it scored, it
  round-tripped, and every hap-comparing test was green. `validate.ts` is the only thing that ever
  objects — correctly, since a step name goes into mini source unquoted and its charset is
  deliberately narrow. So the failure appeared **only when something tried to play it**, in the
  browser, as `swap refused: step name is not well-formed: "~"`.
  It reached there because **`renderDoc` builds a `Doc` and never evaluates one**, and the test
  asserting "every reference layer is playable" only called `renderDoc`. Everything else evaluated
  single-layer docs made from the target and the player — so the reference layers, the ghost and the
  muted placeholder were executed by **no test at all**. `validateLevel` and its test now evaluate
  the whole playing document at three stages (empty board, mid-play, solved), because those are
  three different documents. Generalisation: **a test that only constructs IR proves nothing about
  IR that runs**, and `validate.ts` is the boundary where that difference shows up.

- **`emitMini` flattened a `seq` inside a `seq`, and nothing could catch it until something nested
  one.** `seq(a, seq(b, c), d)` emitted `a b c d` — four slots where the tree says three, so the
  inner pair each took a full step and every onset after them moved. The doc comment claimed it
  "brackets whenever a compound child appears in a compound parent"; the code used `group()` only
  for the postfix operators. Fixed for the two kinds that have no delimiters of their own —
  **`seq` and `choice`** (`a b|c d` binds across the whole sequence) — as children of `seq`, `alt`
  and `choice`; `alt`/`stack`/`poly` self-delimit and are left alone. Regression suite:
  `packages/loopgraph/src/emit-mini.test.ts`. Generalisation: a `MiniTree` is unambiguous and the
  string is not, so **every emitter case is a claim about precedence**, and the ones with no
  brackets of their own are where it breaks.

- **Per-step microtiming is a nested slot, not an operator and not a second layer.** A hit placed
  part-way into its own step is `[~ bd@2]` — `Cell.nudge`, counted in **24ths** (the smallest
  number divisible by 8 and 3, so flams and swing are both exact integers). Why not the obvious
  alternatives: a control pattern cannot move an onset (it is *sampled* at the onset), and
  splitting the row into two stacked chains costs an orbit and re-seeds any `?` in the string.
  Nesting keeps the row **one chain with the same slot count**, which is what lets the per-step
  gain/lpf patterns keep lining up. Later only — a hit that must arrive *before* its step is the
  row's `shift`.

- **A control pattern is sampled, not intersected — so a `~` in one deletes a hit.** `.gain("1 .5")`
  is `pat.set(…)` → `appLeft`: the *sound's* haps survive and the control is sampled at their
  onsets. Good news, and the reason per-step controls work at all: `bd*3` under a 4-step gain
  pattern stays three haps, all taking their step's value — no fragmentation. Bad news: "no filter
  on **this** step" cannot be spelled `~`, because that hap lines up with nothing and is **dropped**
  — the step goes *mute*, not unfiltered. It is spelled `20000` (`LPF_OPEN`). Corollary: **`rev`
  must come after any per-step control pattern**, or every value lands on the wrong step. For a
  scalar control the order is irrelevant, which is exactly why `rowChain`'s old `rev`-first order
  was fine until it silently was not.

- **🛑 The scheduler shares the main thread with React, and losing that race stops the music.**
  Symptom: `skip query: too late 32` in the console and the loop going silent, intermittently.
  Strudel's cyclist wakes on an interval, queries the next span and hands events to the audio
  clock; if the main thread is busy when it wakes, the query lands late and the tick is **dropped**.
  Three separate things were eating the thread, and all three looked innocent:
  - a `requestAnimationFrame` playhead calling `setState` with a **float**, re-rendering every row
    of every cell 60×/s to move an indicator four times a second. Report the **step**
    (`Math.floor(pos * base)`) and return `prev` unchanged when it has not moved — React bails.
  - `rowText` (i.e. the real `emitMini`) recomputed per row on every one of those renders, to fill
    a `<details>` that is usually shut. `useMemo`.
  - **`setDoc` on every input event.** A gain-slider drag is one full `evalDoc` per pixel, and
    `evalDoc` re-parses every row's mini string through krill. `immediate` swap mode now coalesces
    to one commit per 60 ms, **trailing edge** — leading-edge-only throttling silently drops the
    last position of a drag, leaving the loop sounding like something the grid is not showing.
    `coalesce()` is exported from `engine.ts` and tested on a fake clock, since the bug it fixes
    only manifests with audio running.
  **Anything that runs per animation frame or per input event is a scheduler problem, not a
  performance nicety.** P1 ("the music never stops") is what is at stake.

- **A hover-revealed control cannot survive the click that reveals it.** The grid's `▲▼` did
  nothing: `click` needs `pointerdown` and `pointerup` on the same node, `pointerdown` painted the
  cell, the re-render replaced the button, and `pointerup` landed on a different node. Nothing
  headless can see this — the model function it would have called is correct and tested. Controls
  that appear on hover over something editable are the pattern to avoid; a popover that stays open
  is the fix.

- **🛑 A cold sample's first hit is DISCARDED, not delayed — and how visible that is depends only
  on how often the sound plays.** The scheduler hands `superdough` an absolute time `latency` ahead
  (`cyclist.mjs`, default **0.1 s**, settable via `repl({latency})`); `onTriggerSample` then awaits
  the buffer and, if `ac.currentTime > t`, logs `loading sound "s:n" took too long` and drops the
  voice. A fetch of a WAV from raw.githubusercontent is far more than 100 ms, so **the first hit of
  every sample in a fresh session is lost, by construction**. A 16-hits-a-bar hat loses 1 of 16 and
  sounds fine; a once-a-bar crash loses the entire first bar, and several if the fetch outlasts one.
  That asymmetry is why it shipped unnoticed until `hh:1` went into `rock-driving`. Fix is
  `audio.ts`'s **`warm()`** — `getSampleBuffer(hapValue, getSound(s).data.samples)`, the load path
  the trigger itself uses minus the node and the scheduling, so it resolves the *same* URL including
  `getSoundIndex`'s modulo-wrap. Both apps warm at boot and on any change to the voice **set**.
  Note `samples()`' `prebake` option is metadata, not preloading; there is no upstream preload API
  for live playback (`renderPatternAudio`'s `[webaudio] preloading` is the offline renderer).
  **A cache warm is the one thing safe to compute from a stale render** — being wrong costs a
  redundant fetch, being late costs a dropped hit — which is why `start()` may pass the click's
  voices without a ref.

- **🛑 The Bash tool cannot see `node_modules`; PowerShell can.** `ls node_modules` returns zero
  entries and `grep -rn <anything> node_modules/` returns nothing, **with no error** — so a search
  that should read "this string is in `helpers.mjs`" reads as "this string exists nowhere", which is
  a confident wrong answer in the one place this project's whole discipline is *verify against the
  installed package*. Use PowerShell (`Select-String -Path ... -Recurse`) for anything under
  `node_modules`, and treat an empty Bash result there as "I did not look", never as evidence.
  Vitest is unaffected — the node_modules-derived gates in `samples.test.ts` read it fine.

- **🛑 The engine lives in `useState`, not a ref — and the four rounds it took to learn that are
  the lesson.** `boot()` fetches the whole sample pack; both apps stay live throughout, and
  `boot(...).then(e => …)` resumes holding the render from the click. Held in a **ref**, the
  engine's arrival is invisible to React: the effects that push state into it bail out on `null`,
  and assigning a ref does not re-run them. So every input had to be mirrored into its own ref and
  read back in the callback — and **a list of inputs to keep complete is a thing you can leave one
  off**. It was, four times: `loopDoc(loop)` dropped the hush, then `doc` was stale, then
  `swapMode` was stale, then `board/App.tsx` turned out to have all three untouched. Each review
  round found exactly the address the previous round's fix had moved the bug to, which reads like
  a hard problem and is one mistake with four spellings. As **state**, the engine's arrival is a
  render; every effect keyed on `engine` re-runs with what is current then, and there is no list.
  Guard: `engine-swap.test.ts`, "the engine is held in state" — a source scan, because reproducing
  it needs a DOM plus a suspended boot and would then be asserting React's own semantics. It also
  deletes the `running` state in both apps: `engine !== null` was the same fact stored twice.
  **Generalisation: anything read after an `await` must be read from a live source — a ref you
  update every render, or, better, a dependency that makes the resumption a render.** A directed
  sweep of every `await`/`.then`/`setTimeout`/`requestAnimationFrame`/`addEventListener` in
  `apps/prototype/src` is ~30 sites and takes minutes; it found all four at once after four review
  rounds had found three one at a time. Enumerate the suspension points, do not wait to be told.

- **🛑 Strudel has been reporting these bugs all along, on a channel nothing listened to.**
  `@strudel/webaudio` calls `setLogger(logger)`, and `@strudel/core`'s `logger` dispatches
  `CustomEvent('strudel.log', {detail:{message,type}})` on `document` for everything it prints —
  `[getTrigger] error: sound rim not found! Is it loaded?` names the `rim`/`oh` bug on the first
  cycle. `audio.ts`'s `onStrudelLog` now feeds the error banner. Two traps: **filtering by
  severity drops nearly everything** (`errorLogger` passes no `type`; the cold-sample discard is
  `'highlight'`), and **admitting everything untyped paints a healthy boot red** (`[cyclist] start`
  is untyped too) — so it denies a list of tags *and* a list of message prefixes, both re-derived
  from `node_modules` by a test after the first version invented `'highlight-off'`. Not on the
  channel at all: `skip query: too late`, a bare `console.log` in `cyclist.mjs` — the one failure
  that literally is "the music stopped" still needs the console.

- **`superdough` modulo-wraps an out-of-range `:n` — it plays the WRONG sample, not silence.**
  `getSoundIndex` is `_mod(Math.round(n), count)`, so `bd:40` is `bd:16`. Every guard that
  described itself as preventing silence was preventing the harder-to-notice failure.
  `clampVariant` sits at the emit boundary in `model.ts` because the `Cell` and euclid paths reach
  the mini string without passing either editor. Related: a resolved `superdough()` is **not** a
  sample that played — a buffer arriving after its target is logged and silently skipped, and the
  call resolves normally, so lateness has to be read off the audio clock.

- **A sample pack's key is a folder name, not a description — `cr` is a RIDE.** Its six files are
  `RIDED0`…`RIDEDA`. `hh`/`hh27`/`drumtraks`/`jazz`/`house` are whole *kits*: `hh:1` is a crash and
  `hh:5` a kick, only `hh:0` is the hat the name promises. `sn`'s 52 entries are ROM codes
  (`ST3T7SA`) describing nothing, and the pack has no brush under any snare name — the brushes are
  `gretsch:2`/`:3`. None of this is visible from the manifest's *keys*, which is all `samples.ts`
  kept, and the failure is silent in the strongest sense: real name, in-range variant, well-formed
  hap, audible sound, **wrong instrument**. It survived a full preset review that then "fixed" two
  jazz presets off `cr` on an invented premise ("the pack has no ride"). Filenames are now vendored
  (`sample-pack.ts`, generated by `tools/ingest/extract-samples.mjs`), asserted in
  `samples.test.ts`, and shown in the sound browser. **Reason about a sample from its filename,
  never from its key.**

- **A level can only teach an operator the score can see, and that rules out most controls.**
  `matchPct` is the mean of tiers 1–3; **tier 4 is reported and never gates a win** (`equiv.md`
  §6.4). So `gain`, `pan`, `room`, `crush` and `vowel` are invisible to grading, and a level built
  on one is won by ignoring the tile it exists to teach — silently, with every other test green.
  The authored `quiet-hats` was exactly that. Teachable: the timing operators (tier 1) and the
  tier-3 controls — `s`, `speed`, `cutoff`/`lpf`, `n`. **The consequence outlives the prototype**:
  dynamics and space cannot be level goals unless `equiv.md` §8's whitelist is revised, which is a
  major bump plus a re-run over every curated level. Gate: `level.test.ts`, "every operator in the
  target is load-bearing" — it removes each op from the target in turn and fails any that the score
  does not miss. `gain` stays in the tile catalogue and out of every palette, because offering it
  would be offering a route to a 100% that sounds wrong.

- **The signal deny-list cannot be a list.** `ref()` is a public core export, so any pattern
  builds a live-state signal in one line. The name list (all four `mouseX` spellings, `whenKey`,
  `timeline`, the gamepad/motion/midi families, transpiler-injected `slider()`) is the fast
  filter; the **gate** is behavioural — query twice at different wall-clock times with identical
  `State`, require identical haps. This is *not* the test P8 rejected: P8 was right that it
  cannot detect stochastic patterns, and it is exactly right for live-state ones.

- **The corpus contains a language that is not JavaScript.** `learn/mondo-notation.mdx` teaches
  **Mondo Notation**, a lisp-like standalone pattern language, via `<MiniRepl mondo …>`. Its 12
  snippets read as 24 broken Strudel patterns unless the `mondo` prop is used as a discriminator.
  Nothing downstream expects a second surface language.

- **`queryArc` swallowing exceptions has a specific, *flattering* failure mode.** A pattern that
  throws on every query fingerprints as identical-every-cycle and reports **period 1** — the best
  possible answer, arrived at by total failure. `goodTimes` did this and sat in a histogram run as
  a measured result. Before believing any period, establish via `Pattern.query` (which propagates)
  that cycle 0 produced haps at all.

- **The `main`/`module` packaging bug is endemic to this dependency tree.** `@strudel/soundfonts`
  is unusable in Node for the same reason as `@kabelsalat/web`, one layer down in `soundfont2` —
  except `soundfont2` ships no ESM build, so there is nothing to alias to. In plain Node (not
  vitest) the `@kabelsalat/web` fix is a `module.register` resolve hook:
  `tools/ingest/strudel-node-resolver.mjs`, used via `node --import`. Note it needs
  `--allow-worker` under `--permission`, because Node runs loader hooks on their own thread.

- **A deny-list of *guessed* name stems will misfire, and the corpus is how you find out.** The
  `rot` stem in `signals.ts` denied hydra's visual `.rotate(0.18)`; the same stems also denied
  `absOriBeta`, which does not exist (`@strudel/motion` spells it `absOriB`). Replaced with the 51
  enumerated real exports. Enumerate from the package, do not pattern-match on prefixes.

- **🛑 WE DO NOT EXECUTE UNTRUSTED JAVASCRIPT. THIS IS D12 AND IT IS NOT NEGOTIABLE WITHOUT A
  NEW DECISION.** `eval.ts` turns a `Doc` into a `Pattern` by calling **whitelisted functions**;
  source text never reaches `eval`, `new Function`, the transpiler or a `<script>`. Measured
  hap-identical to `evaluate()` over 14 fixtures, lambdas and `jux(rev)` included
  (`spikes/a-headless/07-eval-differential.test.ts`). Consequences a new session must not undo:
  - **`Opaque` is a rejection**, not a fallback. `UnrepresentableError`, naming the node.
  - **`vocab.ts` is the language definition**, not a curriculum list. `eval.ts` consults it first
    and its verdict is final — that is how P3's per-level palette binds at execution.
  - **The three tiers of D10 are largely moot.** What survives: resource limits (`.fast(1e9)`
    needs no JS), the hermetic bundle + hashes, bundle-resolvable samples in the URL, and the
    deny-list — now enforced by absence from the vocabulary.
  - **The one place JS is still evaluated** is the Phase 1 roundtrip gate, at development time,
    on a pinned corpus, in the hardened child process. Never in the product.
  - **Four escapes this design has had, all found by review or its own tests**, and they share
    one shape — *the whitelist was consulted, and then something else decided what ran*:
    1. A vocabulary written as an object literal resolves `VOCAB['constructor']` → `Object` →
       `Function`. Use the `Map`-backed `vocabulary()` helper.
    2. Reaching for `pattern[op.fn]` *first* bypasses the whitelist entirely, since `register()`
       puts every operator on `Pattern.prototype`.
    3. Consulting the whitelist and *then still* calling `pattern[op.fn]` authorises a **name**
       while the receiver's prototype chain picks the **implementation**. `every`, `filter`,
       `slice` and `splice` are registered Strudel operators *and* `Array.prototype` methods;
       `slice` is on `String.prototype` too. `applyOp` now calls the function the vocabulary
       returned — `allowed(...args, pattern)`, `register()`'s curried form — and never indexes
       the receiver.
    4. **Mini-notation bypassed the vocabulary completely.** `evalArg`/`evalSource` handed the
       `MiniTree` straight to krill, so every level shipped the whole grammar: no `fast` in the
       palette but `bd*4` played, no `euclid` but `bd(3,8)` played, O9's bar on stochastic ops
       but `bd*8?` played. `MINI_CAPABILITY` now maps each construct to the operator it *is*
       (`*`→`fast`, `<>`→`slowcat`, `[,]`→`stack`, `(3,8)`→`euclid`, `?`→`degrade`, …) and
       checks the same table. Bare sequencing is exempt: it is the base of the notation, not an
       operator.

    **Any lookup that walks a prototype chain is the danger**, and so is any path that reaches
    the runtime without passing the table.
  - **`validate.ts` is the runtime boundary, and `evalDoc` calls it unconditionally.** Under D12
    the `Doc` *is* the untrusted input — it arrives from a URL hash, not from a compiler — and
    TypeScript is erased before it gets there. It enforces `security.md` §7's depth (64) and node
    (20 000) rows, which had no code at all, plus finite literals, well-formed identifiers, and a
    **deliberately narrow step-name charset** — `emitMini` writes `step.name` verbatim into mini
    source, so `{kind:'step', name:'bd*999999999'}` was a hap bomb needing no operator, no
    vocabulary and no JavaScript. Widening that charset is a decision, not a tweak.
  - Mini-notation still round-trips through a *string* to krill (a PEG parser, not JS), because
    the `?` seed is positional in the parsed string (P8).

- **`rational.ts`'s `fromNumber` delegates to `fraction.js`, and inventing our own reading was a
  bug.** It used to run its own continued-fraction convergents with a `1e-12` tolerance, which is
  a *defensible* reading of a float and not the *same* reading Strudel uses:
  `0.0111001` → `101133/9110999` for us, `111001/10000000` for Strudel; `0.123456789` → `10/81`
  for Strudel, which is off by 1.1e-9 and still the answer that matters. `period` is a claim
  about Strudel's timing, so disagreeing by an ulp makes the computed period not a period of the
  pattern that actually plays — the silent under-estimate `period.md` §9 forbids.
  `@strudel/core/fraction.mjs` imports `fraction.js@5.3.4` and only decorates its prototype, so
  delegating makes the agreement structural: a version bump now surfaces as a dependency
  conflict rather than a wrong answer. Avoiding Strudel's memoising *wrapper* (the
  `Fraction(1,96) === 1` trap) is a separate concern and still holds.

- **`period()` errs upward or it is worthless, and it has failed that twice.** `iter`/`chunk`/
  `every` are `slowcat`-shaped — `n · iT(x)`, not `n ⊔ iT(x)` — and the lcm form agrees with the
  truth exactly when `gcd(n, iT(x)) = 1`, which is *every fixture with a one-cycle operand*. The
  suite was green while `<a b c d>.iter(4)` was reported as 4 against a true 16. `brak` and
  `hurry` sat in `WITHIN_CYCLE_OPS` and are not within-cycle at all. Fixtures with **period≠1
  operands** are the ones that discriminate; there are five now, plus the cycle-hashed selectors
  (`shuffle`/`scramble`/`randcat`/…) which reported `exact 1` for genuinely aperiodic patterns.
  `period()` is also now **total** — it catches and returns `unknown`, as `period.md` §2 always
  claimed.

- **`equiv` is two relations, not one** (spec: `specs/equiv.md`; `PLAN.md` §3.5 is the
  rationale) — **implemented**, `packages/loopgraph/src/equiv/`, §10's vectors run against the
  real engine in `spikes/a-headless/08-equiv-vectors.test.ts`. `exact(P, Q)` is the oracle;
  `score(player, target, grid)` is the game. **"No tolerance" governs time only** — control values
  are floats and get a *quantum* table, applied in both relations, because tolerance is not
  transitive and F1 over a multiset needs a hashable key. `orbit` is excluded from the value key
  (Phase 4 rewrites it per layer). Neither relation ever throws: `score` runs on every keystroke
  under P1, and an oracle that throws is one that gets wrapped in a `try` and ignored.
  Three things a new session should not have to rediscover:
  - **`controls.ts` is versioned data and §8 governs it** — the whitelist grows only at a major
    bump, *accompanied by* a re-run over every curated level reporting which `matchPct` values
    moved. That is why it is its own file.
  - **The control fan-out is a whitelist constraint, not a transform.** `createParam` fans an
    array value across the registered names *before the hap exists* — `lpf("800:.5")` is already
    `{cutoff, resonance}` by the time `equiv` sees it, exactly as `lpf` is already `cutoff`. So
    there is nothing to map; the rule is that **every key a whitelisted primary can fan out to
    must itself be whitelisted**, or an emitted `.lpf("800:.5")` loses its resonance and the
    roundtrip passes anyway. Asserted as a test over the 19 array-form registrations; it found
    `hpenv` and `shapevol` missing from the spec's own table.
  - **`equiv` is injected with a `Clock`, not an import.** `Pattern.query` needs Strudel's real
    `State`/`TimeSpan`, but `packages/loopgraph` imports no Strudel (same discipline as `eval.ts`
    and `signals.ts`). Callers pass three lines. Note `Fraction(toString(q))` — the *string* form,
    because `Fraction(1, 96)` is `1`.

- **`s("bd*8?")` IS `s("bd*8").degradeBy(0.5)`, and `equiv.md` V21 said otherwise.** `?` seeds
  from its **ordinal position in the parsed string** (P8), and the first `?` has ordinal 0 —
  which is the offset a bare `degradeBy` already uses, so the vector compared a thing to itself
  and would have passed for any implementation. The real evidence is one position later:
  `s("[bd*8?, hh*8?]")` differs from `stack(s("bd*8?"), s("hh*8?"))`. **The consequence for
  `emit` is the part that matters — splitting or reordering a mini string silently re-seeds every
  `?` after the split**, which no single-layer hap diff can catch, and which is a second
  independent reason for O9's bar on stochastic operators.

- **The 16-cycle period cap is FALSIFIED, and the way it failed is the lesson.** `specs/period.md`
  §7.1: measured over the vendored corpus, **2 of 27 runnable tunes are within 16 cycles**, the
  smallest period of an actual composition is 20, and **17 tunes never repeat inside 64 cycles**
  — no cap admits them. But 93.8% of the *docs snippets* fit, median period **1**. Merging the two
  populations makes the cap look 88% survivable; the tunes are drowned by 434 teaching one-liners.
  Raising the cap does not rescue it (32 → 7 of 27, 64 → 10, at 4× query cost per edit). 16 is
  still provisional but for the opposite reason: it must now be re-derived from Phase 5's query
  budget, because the corpus justification is gone.

- **A top-level `stack` — or the set of top-level labelled statements — unwraps into layers on
  import, and only at top level.** `$:` and `stack` are the *same* construct: `$` is a valid JS
  identifier, so `$: x` is a `LabeledStatement` the transpiler rewrites to `.p('$')`, and the
  REPL stacks every registered pattern. Two consequences: `$:` additionally carries name, mute
  (label starting or ending with `_`) and solo (key starting with `S`), which a `stack` branch
  cannot — so `emit.ts` must choose the `$:` form when a layer uses any of them; and **in a file
  with any `$:` line the stack replaces the program's return value**, so a trailing bare
  expression is evaluated and discarded, not a layer. Tail operators distribute onto branches
  where sound (`.slow(2)`) and otherwise **block the unwrap** (`.room(.5)` would become three
  reverb buses). `emit.ts` must invert this exactly — the first thing Phase 1's roundtrip tests.

## Working on the docs

`docs/DECISIONS.md` is **append-only**, newest at the bottom of each section, and points at
`PLAN.md` and `specs/` rather than duplicating them. The plan has been through two adversarial
review rounds plus a Phase 0 evidence pass, and it states its own weak points deliberately — the
`inferable` heuristic (now demoted by D9), the `constructible` gate, the ghost's comb-filtering
at high match%, authoring throughput (Phase 4 Risk 3, the new one), and the measured-vocabulary
evidence *against* the design thesis. Do not smooth these over; they are load-bearing caveats,
not unfinished sentences.

**Numbers in these docs are either measured or explicitly marked provisional, and that
distinction is the house style.** Where the plan pre-registers a threshold it means it: D9 exists
because the corpus count was set at 25 before counting and came in at 8–12. Do not quietly adjust
a target to match a result.

Scope guardrails: closed-source PoC, licensing deliberately out of scope (D6) — but record
`source`/`author`/`origin-url` per pattern from the first commit. **Do not show the studio to
the Strudel community during the PoC** — outside contributions are the one irreversible act,
since relicensing would then need unanimous consent. Out of scope entirely: multiplayer, mobile,
user-generated levels, MIDI/audio export, accounts, 3D.
