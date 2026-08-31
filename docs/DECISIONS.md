# Decisions

Append-only log. Newest at the bottom of each section.

## Settled

- **D1 — Source language: Strudel.** Chosen over Sonic Pi, TidalCycles, ORCA, FoxDot.
  Rationale: it *is* the Tidal pattern language (rich compositional operators, matches the
  intended UI); it is JavaScript so we can execute reference loops directly rather than
  approximating them; patterns decompose cleanly along `stack`/`$:` seams so "remove a part"
  is a tree edit; and above all **a pattern is a queryable function `TimeSpan → Hap[]`**,
  which hands us a deterministic, structural scoring function for free. No audio analysis
  anywhere in this project.

- **D2 — Platform: web.** Follows from D1. The engine is JS, the corpus is JS, and the
  Strudel community already shares patterns as URL hashes, which gives us level sharing in
  the format the source community uses. Godot buys us nothing here (no physics, no 3D).
  A desktop/commercial pivot is deliberately deferred to Phase 7.

- **D3 — Source format is code, not MIDI.** A MIDI file carries only the *what*. A coded
  loop carries the *how* — `euclid(3,8)` is a technique, not a pile of notes. Since the goal
  is teaching people to make loops, the corpus must be technique-bearing.

- **D4 — Grade the sound, not the source.** Scoring compares queried haps, never code text.
  `s("bd*4")` and `s("bd bd bd bd")` are both correct answers. This is a design commitment,
  not an implementation detail: it means the game never punishes a player for finding a
  different route to the right groove.

- **D5 — The music never stops.** No evaluate/submit/preview button anywhere in the game or
  the studio. Edits hot-swap at the next cycle boundary.

- **D6 — This is a closed-source proof of concept. Licensing is out of scope.** (2026-08-02.)
  Any corpus will do; loops can be licensed from the community later if the game turns out to
  be fun. AGPL obligations attach to *distribution or network interaction*, so a private PoC
  incurs none. If it works, the parts that need replacing get rewritten for the commercial
  version; if it is a dud, it gets dropped. This closes what were O1, O2 and O3.

  Practical consequences, so this does not have to be re-derived later:
  - Corpus sourcing is unconstrained — repo tunes, docs, community patterns, anywhere.
  - Default sample banks are fine to use as-is.
  - **The one thing to still do now:** record `source` / `author` / `origin-url` per pattern
    from the first commit. Not for compliance — because reconstructing provenance for a few
    hundred loops after the fact is miserable, and a commercial rewrite would need it.
  - Phase 7's "show it to the Strudel community" is *not* to be done during the PoC. It is
    the one irreversible act here: third-party contributions to a codebase make a later
    relicensing need unanimous consent.

- **D7 — Toolchain: TypeScript + Vite + React, npm workspaces, vitest.** (2026-08-02, closes
  O6.) O6 called this low-stakes and it is; the cost of leaving it open was blocking the repo
  scaffold, so it is closed by fiat rather than by investigation. Vite because Strudel's own
  tooling and examples are Vite-shaped and the packages are ESM. React because the tile UI is a
  tree that re-renders from IR state, which is the boring case React is good at — Svelte would
  have been an equally fine call and nothing in the design depends on the choice. npm workspaces
  over pnpm because Node 22 ships npm 11 and the repo has four packages, not forty.

  Two things this decision *does* constrain:
  - **Tiles are custom DOM on CSS grid, not a node-graph library.** The layout is structured
    columns and nested containers (P5), not free-form wires. A general graph library would be
    fought, not used.
  - **Strudel package versions are pinned exactly**, no ranges, and recorded in every level's
    hermetic bundle. Phase 3's exit criterion evaluates emitted code in the official REPL "at
    our pinned versions", which is meaningless if the versions float.

- **D8 — Cimbaloop is the internal and external project name.** (Settled 2026-08-03; closes O5.)
  Use **Cimbaloop** consistently for the project, product, and game. All project materials should
  be updated accordingly. This decision records that requirement but deliberately does not perform
  the wider rename, so existing headings, identifiers, filenames, and prose may still carry the
  former working title.

  **Executed 2026-08-03.** The rename has since been carried out: repo directory
  `C:\Dev\Loophole` → `C:\Dev\Cimbaloop`, root package `loophole` → `cimbaloop`, npm scope
  `@loophole/*` → `@cimbaloop/*`, and all headings and prose. Two categories were deliberately
  left alone: the ordinary English word *loophole* where it means a gap in an argument, and the
  vendored `corpus/` — it is generated, and `loophole-letters.vercel.app` is a real upstream
  sample URL. The artefact name **LoopGraph** is not the project name and is unchanged.

  A preliminary clearance pass found no actual exact-name use. It covered general web search;
  Steam and Apple app searches; npm, PyPI, and crates.io; indexed USPTO, EUIPO, WIPO, and PRV
  results; GitHub; Bandcamp; SoundCloud; and OpenCorporates. The only apparent exact-string hits
  were OCR errors that joined the historical notation *cimbalo op. 1*. This is sufficient for
  the project naming decision, but it is not professional legal clearance and must not be
  represented as such.

- **D9 — The found-corpus route does not clear its own bar. Phase 4 becomes level authoring,
  with found loops as a supplement.** (2026-08-02.) PLAN Phase 0 pre-registered the rule and the
  number *before* counting: fewer than 25 viable candidates and the route is abandoned. The count
  came in at **8–12 candidate holes from 5–7 tunes**. Counting every reachable in-repo source,
  including docs snippets, the ceiling is ~20–28 — still short, and every gate that could not be
  measured (*inferable*, *not trivial*, audibility) only subtracts.

  Recon that cannot fail is not recon. The number was set in advance and it was missed; this is
  the pre-committed consequence, taken on schedule rather than relitigated.

  **What actually killed it**, measured and in order — none of these is the licensing question
  the plan spent its first review round on:
  1. **The 16-cycle period cap** — 8 of 20 splittable multi-layer tunes exceed it. The good tunes
     are *songs*, not loops: `swimming` ~51 cycles, `zeldasRescue` ~48, `belldub` ~40. The plan
     anticipated the cap as a scoring constraint and never as a corpus filter.
  2. **Stochastic operators (O9)** — 8 of 31 tunes, and they cluster in exactly the *best*
     multi-layer material (`amensister`: 3 of 5 layers; `meltingsubmarine`: all 4).
  3. **Random and continuous signals as control arguments** — 8 tunes. `perlin.range(…)` feeding
     `cutoff` is unreproducible from a quantised palette (P3). A distinct failure from O9.
  4. **Sparse layers** — many surviving layers are one hit per cycle and fail the ≥8-events gate.

  **The cap is worth one revisit before this is final, and only one.** `specs/period.md` §7
  independently concluded that 16 is provisional and that the cap filters on *arithmetic
  coincidence* — coprime `slow` factors — which is uncorrelated with musical quality. Dropping the
  cap entirely takes the count to 14 tunes / 16–24 holes. That is the single largest lever
  available and it is not a "loosen the gate and ship unwinnable puzzles" move, because the cap
  governs query cost rather than winnability. It still does not reach 25 with the unmeasured gates
  applied, so it changes the mix rather than the decision.

  **What this does not change.** Phases 1–3 are untouched: the corpus is still the *test* corpus
  for the roundtrip oracle, where 31 tunes plus 475 docs snippets is ample, and representability
  is still measured against real community code. What changes is only where *levels* come from.

  **Honest limits on the evidence.** Nothing was executed, so hap counts and periods are text
  approximations of quantities the Phase 0 spikes will compute properly. Community sources
  beyond the repo — `bakery.astro`, the Discord, pattern-in-URL shares — were not reachable by
  static clone and are the one direction that could still move the number. Re-running the census
  against real haps once Spike A lands is cheap; the script is written and the method is recorded.

- **D10 — Untrusted pattern evaluation runs in three tiers, and the URL format is constrained by
  it.** (2026-08-02.) Specified in [`specs/security.md`](specs/security.md). *N — analysis*: no
  network, no audio, in a Worker, unconditionally killable; carries the Phase 1 oracle, Phase 4's
  filters and Phase 5's live scoring. *B — bundle playback*: samples by hash from the hermetic
  bundle, still no network. *R — recording*: network through a parent-mediated allowlist proxy,
  ingest only, dev machine only.

  The consequence that had to be settled now rather than in Phase 3: **a pattern-in-URL link can
  only express sample references that resolve inside the bundle**, so a shared link does not play
  arbitrary community material. The alternative is giving every shared link a network channel.

  Recorded because it is a genuinely load-bearing coincidence: Phase 4's *reproducibility*
  requirement (hermetic bundle, hashes, no mutable network dependencies) and the *security*
  requirement turn out to be the same rule.

  **⚠️ Largely superseded by D12 (2026-08-03).** The three tiers exist because the premise was
  "we must execute untrusted JavaScript". D12 removes the premise. What survives: the
  *reproducibility* half above, unchanged and still load-bearing — a shared link can still only
  express bundle-resolvable samples — and resource limits, because a safely-built pattern can
  still be ruinously expensive. What goes: Tier N as a *security* boundary, and Tier B's frame as
  a code-isolation device. Read D12 before implementing anything from `specs/security.md` §5–§7.

- **D11 — `import.ts` parses the RAW source with acorn. It does not read transpiler output.**
  (2026-08-02, closes O4.) Use `acorn.parse` with the *same options Strudel uses*
  (`ecmaVersion: 2022, allowAwaitOutsideFunction: true, locations: true, onComment`), then apply
  Strudel's desugaring as **interpretation rules in the IR builder** rather than as a text
  rewrite. There are nine rules and each is a one-line AST predicate; four of them cover
  everything a real corpus pattern contains.

  The plan's prior lean was the opposite ("post-transpile is more faithful and less work").
  Reading the transpiler source reversed it, on four findings:

  1. **Source locations do not survive.** `escodegen.generate()` is called with no sourcemap
     option, and formatting is normalised (`.3` → `0.3`, `1/8` → `1 / 8`, quotes swapped). Only
     mini-notation leaves and sliders keep original offsets, via `m(value, offset)` and the
     `miniLocations` array. For the exact construct an `Opaque` node must quote — an arrow
     function, a `.fmap`, a custom helper — post-transpile output gives **nothing**. Locations
     are the whole argument: `Opaque` needs to quote the user's actual text, and "this construct
     defeated the importer" needs to point at it.
  2. **Comments are destroyed.** `onComment` is used only to find `/* mini-off */` regions;
     escodegen never gets `attachComment`. PLAN §3.2 has `Comment(text)` in `Stmt` and Phase 1
     explicitly worries about comment loss — post-transpile that battle is lost before it starts,
     and acorn's `onComment` wins it for free.
  3. **The transpiler is all-or-nothing**, which is incompatible with P7. One non-mini
     double-quoted string (`samples("https://…")`) throws for the *whole file*; so does a file
     whose last statement is not an expression, so **a preamble-only file cannot be transpiled at
     all in 1.2.6**. "Representable subset plus an opaque fallback" requires per-node failure.
  4. ~~**It corrupts interpolated template literals silently.** Only `quasis[0]` is read, so
     `` s(`bd ${a}`) `` becomes `s(m('bd ', 13))` with the interpolation dropped and no warning.~~
     **Corrected 2026-08-03 by running it** (Spike C): it does not drop them, it **throws** —
     `` s(`bd*${n} sn`) `` raises `[mini] parse error` and takes the whole file down, the same
     failure mode as reason 3. An interpolation-free template literal transpiles fine, so it is
     the `${}` specifically. The decision is unaffected and the reason is if anything stronger;
     but "silently drops" describes a bug that does not exist, and an importer written against
     that description would hunt for missing output instead of catching a throw.

  **The tradeoff, honestly: we take on drift risk.** The sugar rules are upstream's to change and
  `main` has already restructured the transpiler since 1.2.6. Three things make that acceptable:
  versions are pinned exactly (D7); the surface is nine small rules; and **the Phase 1 roundtrip
  harness is itself the drift alarm** — it evaluates both sides through the *real* transpiler, so
  if our desugaring diverges the haps diverge and the harness goes red.

  Two riders. **Execution still goes through the real transpiler** — `evaluate()` stays the only
  path from text to a live pattern; this decision governs only which text we *read* to build the
  IR. And **take `miniLocations` for free** for the studio's step-grid highlighting, which is a
  Phase 2/3 convenience, not an import path.

- **D12 — We do not execute untrusted JavaScript. LoopGraph is the execution format, and
  `Opaque` becomes a rejection.** (2026-08-03.) Implemented:
  [`packages/loopgraph/src/eval.ts`](../packages/loopgraph/src/eval.ts). Evidence:
  [`spikes/a-headless/07-eval-differential.test.ts`](../spikes/a-headless/07-eval-differential.test.ts),
  33 assertions.

  A `Doc` is walked and each node becomes a call to a **whitelisted function supplied by the
  caller**. Source text never reaches `eval`, `new Function`, the transpiler or a `<script>`.
  Fourteen fixtures are written twice — as real Strudel source and as IR — and required to
  produce **identical haps**; the source side goes through `evaluate()`, the IR side through
  `evalDoc()`. They agree, including the two cases that look like they force evaluation:
  `.off(.25, x => x.add(12))`, where the closure is one *we* construct from IR, and `jux(rev)`,
  a bare operator reference.

  **Why this was not obvious.** This document already records that writing our own runtime is
  ~9,100 lines, and that number was doing work it should not have been. It measures reimplementing
  `pattern.mjs`, `controls.mjs`, `signal.mjs` and krill. What D12 needs is an **interpreter over
  the IR that drives Strudel's runtime** — a tree-walk against a function table, ~230 lines.
  Different thing, different order of magnitude.

  **The one string that survives is mini-notation**, and it goes to krill, a PEG parser that
  produces an AST and cannot produce code. `emitMini` reconstructs the string from the tree rather
  than building krill's AST directly, because the `?` seed is the *ordinal position of the `?` in
  the parsed string* (P8) — the string is load-bearing state.

  **What it changes.**
  - **P7 is rewritten.** `Opaque` was a fallback that carried source text and re-executed it on
    every load; it is now a **rejection** (`UnrepresentableError`, naming the node). That deletes
    the **replay** entry point — the fourth one `PLAN.md` §2 calls out — because we store IR, not
    source.
  - **D10 collapses** to "don't execute untrusted code, plus resource limits". See the note added
    to D10 for exactly what survives.
  - **`vocab.ts` stops being a curriculum list and becomes the language definition.** An operator
    not in the vocabulary is not expressible. That is the trade, and it is the right one for a
    game: D9 already made levels *authored*, in a Studio that emits IR by construction, so
    representability for the product is ~100% rather than the ≥90% Phase 1 gate. The corpus is
    test material, not the curriculum.
  - **P1 gets easier.** Graph → source → transpile → eval on every edit was always the wrong path
    for something that must hot-swap at the next cycle boundary. Graph → Pattern is direct.

  **What it costs, stated plainly.**
  - JavaScript is still executed **once, at development time**: Phase 1's roundtrip gate is
    `haps(source) == haps(IR)`, and proving the safe path faithful requires the unsafe one. That
    runs on a pinned corpus in the hardened child process (`tools/ingest/period-histogram.mjs`),
    never in the product.
  - Mini-notation strings still reach krill. That is parser robustness on untrusted input, not
    code execution.
  - **Resource limits survive untouched.** `.fast(1e9)` is a denial of service from perfectly
    safe IR. D12 removes the code-execution threat, not the cost threat.
  - "Paste any Strudel pattern and play it" is gone. `PLAN.md` listed it as a risk, not a feature.

  **Two holes the implementation had, both found by its own tests, both worth knowing because
  they are the generic shape of this mistake.**
  1. A vocabulary written the obvious way — `const VOCAB = { s, note }` — is an ordinary object,
     so `VOCAB['constructor']` resolves to `Object`, and `Object.constructor` is `Function`. One
     lookup of a name nobody added, and you have arbitrary code execution *through the mechanism
     built to prevent it*. Fixed twice over: a `PROTOTYPE_TRAPS` refusal list, and a
     `vocabulary()` helper backed by a `Map`, which has no prototype chain.
  2. Reaching for `pattern[op.fn]` first — the natural implementation, since `register()` installs
     every operator on `Pattern.prototype` — means **no whitelist at all** for operators. The test
     suite passed while `fast`, `off` and `jux` were absent from the vocabulary it claimed to
     enforce. The vocabulary is now consulted first and its verdict is final; the method form is
     only a calling convention. Without this, P3's "palette constrained per level" is decorative.

  **On picking an existing safe language instead.** Rejected: LoopGraph must exist anyway for the
  graph editor, and a second notation means two translation layers. Worth recording that Strudel
  shipped one themselves — **Mondo Notation**, found in the corpus on 2026-08-03 — which is
  independent evidence that "patterns need not be JavaScript" is a conclusion others reach from
  the same starting point.

## Verified — research done 2026-08-02

Established by direct inspection of the Strudel sources and the npm/GitHub APIs during the
first review round. These are facts now, not open questions.

- **The project has moved to Codeberg** — `codeberg.org/uzu/strudel`. Its README asks that
  the project not be forked back to GitHub. Relevant to `tools/ingest` and to any public
  repo we publish.
- **Strudel is AGPL-3.0-or-later, confirmed**, across `@strudel/core` 1.2.6, `@strudel/mini`,
  `@strudel/webaudio` 1.3.0, `@strudel/transpiler`, `@strudel/tonal`, `@strudel/soundfonts`,
  `@strudel/draw`, `superdough`, and the transitive `@kabelsalat/web`.
- **A Pattern is `State -> [Hap]`, not `TimeSpan -> [Hap]`.** `State = { span, controls }`,
  and `controls` is how `randSeed` is threaded. `queryArc(begin, end)` is a convenience that
  builds the State — and it *swallows exceptions*, returning `[]` on error.
- **A Hap is `(whole, part, value, context, stateful)`.** `whole` may be absent (continuous
  values); only haps where `whole.begin == part.begin` have an onset and make a sound.
- **Randomness is deterministic** as a pure function of time and `controls.randSeed`. P8's
  literal claim holds — but see the `?` seed problem below, which is a different failure.
- **Mini-notation `?` carries a positional seed.** In `krill.pegjs`: `var seed = 0;` and the
  degrade op pushes `{ amount: a, seed: seed++ }` — the *ordinal position of the `?` within
  the parsed string*. Reordering or splitting a mini string changes which events drop.
- **Default drum samples are unlicensed.** `ritchse/tidal-drum-machines` (Strudel's default
  drum bank) and `tidalcycles/Dirt-Samples` both report `license: null` on the GitHub API,
  and the former samples classic commercial drum machines. `sgossner/VCSL` is CC0.
- **The repo's example corpus is small and encumbered.** `website/src/repl/tunes.mjs` holds
  roughly 40 tunes; ~18 carry `// @license CC BY-NC-SA 4.0`; several are transcriptions of
  third-party compositions the Strudel contributors cannot license at all (Koji Kondo,
  John Coltrane, Hirokazu Tanaka). The docs examples, by contrast, are mostly single-layer
  snippets that fail our own "≥2 layers" filter.

  **Superseded in the specifics by the corpus census below** — the shape of this claim held, the
  numbers did not: it is **31** tunes, not ~40, and **26** licence markers, not ~18.
- **Writing our own runtime is ~9,100 lines, not "a few hundred."** Verified line counts on
  `main`: `pattern.mjs` 4190, `controls.mjs` 3312, `signal.mjs` 1082, `mini.mjs` 261,
  `krill.pegjs` 303 — before `superdough`, which is the actual sampler/synth engine.

- **⛔ `@strudel/core@1.2.6` does not import in Node as shipped.** Its bundle imports `SalatRepl`
  from `@kabelsalat/web@0.4.1`, which does not export it, so a clean `npm i @strudel/core@1.2.6`
  followed by `import '@strudel/core'` fails outright. Confirmed by installing it. **Spike A hits
  this on its first line** — expect to shim the export, vendor a patch, or pick a different
  version, and budget for it rather than debugging it cold.

- **The transpiler, read at 1.2.6** (published 2026-01-18; `main` has since diverged
  substantially — pin the version). One `estree-walker` pass over an **acorn** ESTree AST
  (`ecmaVersion: 2022, allowAwaitOutsideFunction: true, locations: true`), regenerated with
  **escodegen**. The AST is local and thrown away; `transpiler()` returns only
  `{ output, miniLocations, widgets }`. The rules: every **double-quoted** string *anywhere*
  becomes `m(value, offset)` — the predicate is literally `node.raw[0] === '"'`, so it fires on
  object keys and `.color("#ff0000")` alike, while **single-quoted strings are untouched**;
  untagged template literals likewise; `LabeledStatement` becomes `.p('label')`; bare `samples(…)`
  gains an `await`; `slider(v,min,max)` becomes `sliderWithID('slider_<offset>', …)`; the last
  statement gains a `return`.

- **`$:` is `.p()`, and it is the same construct as a top-level `stack`.** `$` is just a valid JS
  identifier, so `$: x` parses as a label and the rule is generic over *all* labels — `drums:
  s("bd sn")` works identically. Downstream (`core/repl.mjs`), every registered pattern is
  `stack`ed and **that stack replaces the program's return value entirely**, so in a file with any
  `$:` line a trailing bare expression is evaluated and discarded. A label starting or ending with
  `_` returns `silence` — that is the mute syntax — and a key starting with `S` solos. So `$:`
  carries mute/solo/name that a plain `stack` branch does not, and PLAN §3.2's layer rule must be
  stated over both forms.

## Measured — corpus census, 2026-08-02

Static analysis of `codeberg.org/uzu/strudel` at commit `ebc25467` (2026-07-29). Counted by
script, not by eye; no pattern was executed, so event counts and periods are text approximations.
This is Phase 0's corpus reconnaissance, and it **corrects four claims made above and in PLAN**.

| Claim as written | Measured |
|---|---|
| ~40 tunes in `tunes.mjs` | **31** live exports (32 with the commented-out `outroMusic`) |
| ~18 CC BY-NC-SA markers | **26** markers, all CC BY-NC-SA 4.0 — 25 of the 31 live tunes, all `@by Felix Roos` |
| "`$:` appears zero times in the repo corpus" | **True of `tunes.mjs` only.** Repo-wide: **78 occurrences across 18 docs files**, where it is the *dominant* layering idiom — 21 of 25 multi-layer docs examples use `$:`, only 4 use `stack` |
| "no `jux`, no `euclid`" in the frequency data | **`jux` appears 3×.** `.euclid()` as a chained operator is genuinely 0 — but euclidean rhythm is pervasive **inside mini-notation**: 24 literals across 13 of 31 tunes, plus `euclidLegato` ×2 and `euclidLegatoRot` ×1 |

**Operator frequency, measured** (top of 88 distinct; method calls and bare calls combined):
`s` 56, `slow` 46, `add` 45, `note` 44, `gain` 39, `range` 33, `stack` 27, `delay` 23, `scale` 23,
`color` 21, `fast` 19, `clip` 18, then `cutoff`/`n`/`room`/`struct`/`sustain` 17, `decay` 16,
`off` 15, `samples` 13. **`every` appears once.**

PLAN Phase 1's list was right in membership, wrong in order, and omitted `stack`, `color`, `n` and
`samples`. Its *conclusion* survives and is strengthened: the corpus teaches sound design and note
entry, not compositional operators. Correcting `jux` to 3 and finding euclid alive in mini-notation
does not rescue the README's thesis — it relocates euclid **into the mini-notation step grid that
P5 explicitly quarantines**.

Two consequences that are not about level counts:

- **`import.ts` must handle `$:` as a layering idiom, not only top-level `stack`.** The docs
  corpus — the one useful for operator coverage — is mostly `$:`. §3.2's layer rule covers only
  `stack` and is incomplete as written.
- **`color` at 21 and `pianoroll` at 9 confirm the whitelist exclusion** in `specs/equiv.md` §4 is
  load-bearing, not hypothetical: inaudible visualisation controls are all over real patterns.

## Verified — Spikes A and C, running code, 2026-08-03

Measured against `@strudel/core@1.2.6`, `@strudel/mini@1.2.6`, `@strudel/tonal@1.2.6`,
`@strudel/transpiler@1.2.6`, `acorn@8.18`, Node 22.20. Full write-ups:
[`spikes/a-headless/FINDINGS.md`](../spikes/a-headless/FINDINGS.md),
[`spikes/c-parsing/FINDINGS.md`](../spikes/c-parsing/FINDINGS.md). **Six of these correct
something previously recorded as verified**, which is the argument for running the spikes rather
than reading the source twice.

| Previously recorded | Measured |
|---|---|
| `@kabelsalat/web@0.4.1` "does not export `SalatRepl`" | **It does**, from `dist/index.mjs`. The package declares `"type": "module"` and points `main` at `dist/index.js`, an IIFE with no ESM exports. Bundlers read `module` and work; Node reads `main` and dies. Node-only, three lines of config, nothing patched. An npm `overrides` shim does **not** work — npm drops the package from the tree |
| `Fraction`'s `n`/`d` are integers (`equiv.md` ~~§4.3~~ **§2.4**, renumbered; corrected 2026-08-31) | **BigInt**, with the sign in a third BigInt field `s`. `n` is unsigned, so `` `${n}/${d}` `` collides for ±; `toFraction()` is sign-safe |
| — | **`Fraction(n, d)` silently ignores `d`.** Strudel's memoising wrapper takes one value, so `Fraction(1, 96)` is `1`. Use `Fraction('1/96')` |
| — | **`queryArc` returns structural, not chronological, order.** `s("bd sn").fast(2)` → bd@0, bd@1/2, sn@1/4, sn@3/4 |
| `.scale()` writes `note` (`equiv.md` §5.6) | True — **but `note` values are strings**. `note("c e g")` → `"c"`; `.scale()` → `"C3"`; `note(60)` → `60`. Three spellings, three keys. The normaliser must convert note names to MIDI (`c` = `c3` = 48, `c4` = 60, `cs3` = `c#3` = `db3` = 49) |
| `lpf(x)` may write `cutoff` + `resonance` + `lpenv` (`equiv.md` §5.5) | ~~**No control writes more than one key.** 483 controls, 151 aliases, zero multi-key. §5.5 collapses to a flat rename. The colon expansion `s("bd:3:0.8")` → `{s, n, gain}` is mini-notation, not a control~~ ❗**RETRACTED 2026-08-03 — see the correction below. The original claim was right and this row was wrong.** |
| — | **Continuous signals sample at `span.begin`**, not the midpoint (`signal.mjs:19`), and receive `state.controls` — which is how a `ref()` signal reaches live state |
| `queryArc` swallows exceptions | Confirmed, and `Pattern.query(state)` **is** reachable and does propagate. The empty-vs-threw distinction works exactly as `equiv.md` ~~§4.1~~ **§7.2** (renumbered; corrected 2026-08-31) designed it |
| D11 reason 4: the transpiler "silently drops template-literal interpolations" | **Wrong — it throws.** `` s(`bd*${n} sn`) `` raises `[mini] parse error` and takes the whole file with it, same failure mode as reason 3. The correction strengthens D11; the wording described a bug that does not exist |
| D11 reasons 1–3 | All three confirmed by running the transpiler |

❗**Correction, 2026-08-03 — the multi-key row above is retracted, and the way it failed is the
lesson.** A *"Verified"* row asserted `lpf(x)` writes only `cutoff`. Measured against
`@strudel/core@1.2.6`: `lpf(800)` → `{cutoff: 800}` but `lpf("800:0.5")` →
`{cutoff: 800, resonance: 0.5}`. Nineteen controls are registered in the array form
`registerControl(['cutoff','resonance','lpenv'], …)`, and `createParam` fans them out whenever
the value arrives as an **array** — which mini-notation's `:` produces. `s("bd:3:0.8")` →
`{s, n, gain}` is therefore control expansion, not mini-notation expansion.

The spike probed each control with a **bare number**, a path that cannot reach the fan-out
branch. It then recorded the undetectable category as empty — `"multiKey": {}` — and §5.5 was
declared collapsed on the strength of that empty object. **A probe that cannot observe a
category must report "not tested", never `{}`**: this row is the house style's own rule ("numbers
are either measured or explicitly marked provisional") failing on a measurement whose method did
not cover what it claimed to settle. `equiv.md` §5.4 now carries the real table requirement.

**P-A…P-G, all seven answered** (`specs/period.md` §9). P-A slowcat uses the child-clock offset
convention (`<bd <sn cp>>` → 4). P-B `fast`/`slow` are pure linear scalings; `fast(0)` and
negatives yield **silence**, not an error. P-C `every`/`iter` index on the absolute cycle with no
re-basing. P-D a patterned time argument **windows** the inner pattern rather than restarting it,
and is sampled per cycle — §6's derivation holds, so `strictTimeArgs` now defaults off for
`fast`/`slow` with enumerable arguments. P-E `rand` is time-hashed; `degrade` is aperiodic.
**P-F `arrange` sections do NOT restart** — the `Σnᵢ` simplification the spec floated is wrong,
and the conservative rule is exact. **P-G a rational `ply`/`segment` count contributes its
denominator** — `ply(3/2)` has period 2; the tabled `T(x) ⊔ T(arg)` gives 1 and is wrong.

One incidental finding with teeth: **identical cycles can differ by an ulp** — `segment(2.5)`
emits `0.5` at cycle 0 and `0.4999999999999998` at cycle 2 for the same event. Independent
evidence for quantising control values rather than comparing them exactly.

❗**Second correction, 2026-08-03, from building `equiv`: the fan-out happens BEFORE the hap
exists, so the retraction above over-corrected.** `createParam` runs inside `withValue`/`fmap`, so
`equiv` never sees `{cutoff: [800, 0.5]}` — it sees `{cutoff: 800, resonance: 0.5}`, already
canonical, exactly as it never sees the alias `lpf`. There is therefore **no one-to-many transform
to write**. What the fan-out actually imposes is a *completeness constraint on the value-key
whitelist*: if a primary is whitelisted, every key it can fan out to must be whitelisted or
explicitly excluded, or an emitted `.lpf("800:.5")` silently loses its resonance and the oracle
passes a lossy roundtrip. Enforced as a test over the enumerated 19; it found two real gaps in
`equiv.md` §4's table, `hpenv` and `shapevol`.

**`?` seeds from its ordinal position, and the FIRST one's ordinal is zero.** `equiv.md` V21
asserted `s("bd*8?")` differs from `s("bd*8").degradeBy(0.5)`; measured, they are hap-**identical**,
because ordinal 0 is the offset a bare `degradeBy` already uses. The vector tested nothing. The
underlying claim is true and shows up one position later: `s("[bd*8?, hh*8?]")` differs from
`stack(s("bd*8?"), s("hh*8?"))`, since the second `?` is offset only when the two share a string.
**Consequence for Phase 1's `emit`: splitting or reordering a mini string silently re-seeds every
`?` after the split** — a roundtrip bug class that no amount of hap-diffing on a *single* layer
would catch, and a second, independent reason for O9's bar on stochastic operators.

## Measured — the corpus, vendored and run, 2026-08-03

The corpus is now **in the repo** ([`corpus/`](../corpus/README.md)), extracted by
`tools/ingest/extract-corpus.mjs` from `codeberg.org/uzu/strudel@ebc25467` — the same commit as
the 2026-08-02 census, so the numbers compare directly. **649 patterns, 541 after exact-text
deduplication**: 31 tunes from `tunes.mjs`, 618 docs snippets from `<MiniRepl tune={…}>` tags and
` ```strudel ` fences. Every entry carries `origin.{repo,commit,path,line,url}`, `author` and
`license`. This unblocks the two Phase 0 gates that had no data.

**Gate 1 — Spike C's coverage gate: ✅ 100% of the JS corpus parses as plain JS** under Strudel's
own acorn options, bar three snippets in `learn/code.mdx` that are *deliberately* invalid (the
page teaches syntax by showing what breaks). D11's premise holds. Statement census over 526
programs: `ExpressionStatement` 593, `LabeledStatement` 72, `VariableDeclaration` 30 — `$:` is
present in quantity, as the census said, so §3.2's layer rule really must cover both spellings.

**The corpus contains a language that is not JavaScript.** `learn/mondo-notation.mdx` teaches
**Mondo Notation**, a lisp-like standalone pattern language, through `<MiniRepl mondo …>` tags.
Its 12 snippets read as 24 broken Strudel patterns unless the `mondo` prop is used as a
discriminator. Nothing downstream expects a second surface language; recorded because an
importer that meets one will produce nonsense rather than an error.

**Gate 2 — the period histogram: ❗ the 16-cycle cap is falsified.** Full analysis in
[`specs/period.md`](specs/period.md) §7.1. **2 of 27 runnable tunes (7.4%) have a period ≤ 16**,
and the smallest period belonging to an actual composition is **20**. Seventeen tunes never
repeat within 64 cycles, so no cap admits them. Meanwhile 93.8% of the docs snippets fit, with a
median period of **1** — which is how 16 ever looked reasonable: it is the teaching-snippet
number, and merging the populations lets 434 one-liners drown out the tunes. This corroborates
D9 from the running-code side and makes it worse than the text census assumed. Raising the cap
does not rescue it: 32 admits 7 of 27, 64 admits 10, at 4× the per-edit query cost.

**A static filter now exists, and it is not a safety mechanism** —
[`packages/loopgraph/src/sandbox/filter.ts`](../packages/loopgraph/src/sandbox/filter.ts), whose
header says so at length. Over the corpus: **491 allow, 1 flag, 37 deny**. The denials are 32
`samples()` calls (the D10 "bundle-resolvable samples only" population, named at last), the 3
deliberate parse failures, and 2 recipes that monkeypatch `Pattern.prototype`. **Zero live-state
findings in 529 patterns** — the deny-list found nothing to deny in the entire official corpus,
which is an argument that the enumeration is cheap insurance rather than the boundary.

Two corrections the corpus forced on code already written:

- ❗ **`DENIED_PREFIXES` was guesswork and it misfired.** The `rot` stem denied hydra's *visual*
  `.rotate(0.18)`. Replaced with `DENIED_MOTION`, the 51 real exports enumerated from
  `packages/motion`; only `gamepad` survives as a prefix, because that package really does
  generate names. The old list also denied `absOriBeta`, which does not exist — the package
  spells it `absOriB` — so the stems were hiding their own inaccuracy in both directions.
- ❗ **`queryArc` swallowing exceptions has a specific, flattering failure mode.** A pattern that
  throws on every query fingerprints as identical-every-cycle and reports **period 1**.
  `goodTimes` did exactly this and sat in an earlier histogram run as a measured result. Any
  ingest-time period check must first establish via `Pattern.query` — which propagates — that
  cycle 0 produced haps at all.

**And the `main`/`module` packaging bug is endemic to this dependency tree, not a one-off.**
`@strudel/soundfonts` is unusable in Node for the same reason as `@kabelsalat/web`, one layer
down in `soundfont2` — except `soundfont2` ships no ESM build at all, so there is nothing to
alias to and the five tunes that call `.piano()` can only be stubbed. Expect this shape again.

## Measured — the vertical prototype, played, 2026-08-03

Three findings, all from building `apps/prototype/` rather than from reading anything. Each was
invisible to the specs and to every test that existed before it.

- ❗ **Strudel's scheduler does not swap at a cycle boundary.** `cyclist.setPattern` replaces
  `this.pattern` immediately and the next tick — every ~100 ms, not cycle-aligned — queries
  whatever is there. **P1's "edits hot-swap at the next cycle boundary" is therefore a
  requirement we implement, not a behaviour we inherit**, and implementing it costs up to one
  whole cycle of edit-to-audible latency: 2 s at cps 0.5. `engine.ts` ships both modes because
  which one is right is a question about feel. Note this does not contradict Spike B, which
  measured that a *cycle-aligned* swap does not click — it swapped through `evaluate(source)`,
  aligned by the spike's own code, on a path D12 has since deleted.
- ❗ **P5's step view is an alternate spelling of the operator the level is teaching.** Eight hats
  typed as eight steps is *hap-identical* to `s("hh").fast(8)` — same onsets, same values, 100% —
  so level 1 was winnable without `fast` and P6 was decoration. The mini step view is the one
  timeline P5 grants, and granting it hands the player a second route to every rhythm the taught
  operator produces. Fixed with a per-level `maxSteps` cap set below the taught operator's reach;
  `tiles.test.ts` enumerates the **entire** reachable step space and asserts none of it wins,
  plus a companion test asserting that raising the cap to 8 *does* break it.
- ❗ **A level can only teach an operator the score can see, and that rules out most controls.**
  `matchPct` is the mean of tiers 1–3; tier 4 is reported and never gates a win (`equiv.md`
  §6.4). So `gain`, `pan`, `room`, `crush` and `vowel` are **invisible to grading**, and a level
  built on one is won by ignoring it. The authored level `quiet-hats` was exactly that: its
  answer scored 100% with the `gain` tile never placed, and every other test passed. The
  teachable set is the timing operators (tier 1) and the tier-3 controls — `s`, `speed`,
  `cutoff`/`lpf`, `n`. **This constrains curriculum design well past the prototype**: dynamics
  and space, which are most of what makes a loop sit right, cannot be level goals under the
  current tier table. Either the curriculum stays away from them, or §8's whitelist revision
  promotes some of them — which is a major bump and a re-run over every curated level, by
  design. Gate: `level.test.ts`, "every operator in the target is load-bearing".

- ❗ **A test that only constructs IR proves nothing about IR that runs.** Found by playing it:
  `words("bd ~ bd ~")` built `{kind:'step', name:'~'}` rather than a `rest`, which emits correctly
  (a step name is written verbatim; krill reads `~` back as a rest) and so built, scored and
  round-tripped green — while `validate.ts` refused it at the runtime boundary, correctly, because
  step names go into mini source unquoted. It reached the browser because **`renderDoc` builds a
  `Doc` and never evaluates one**, and the test asserting the reference layers were playable called
  only `renderDoc`. Every other test evaluated single-layer documents made from the target and the
  player, so the reference layers, the ghost and the muted placeholder were executed by no test at
  all. `validateLevel` now evaluates the whole playing document at three stages — empty board,
  mid-play, solved — because those are three different documents. The narrow `STEP_NAME` charset
  was not the bug and was not widened; widening it stays a decision, not a tweak.

## Measured — the loop editor, played, 2026-08-04

The tile board was rejected by playtest ("too cumbersome and not expressive enough"); the grid
editor that replaced it was not. These are the findings from building the grid's second round —
per-step controls, popovers, spreads.

- ❗ **A control pattern applies with the *sound's* structure, so a rest in it deletes a hit.**
  `.gain("1 .5 1 1")` is `pat.set(…)` → `_opIn` → `appLeft` (`@strudel/core/controls.mjs:48`,
  `pattern.mjs:1115`): the left pattern's haps are kept and the right is *sampled*. Two
  consequences, both silent. **(a)** A roll does not fragment — all three hits of `bd*3` take the
  value at their step, which is what makes per-step controls line up with per-step subdivision at
  all. **(b)** "No filter on *this* step" cannot be written `~`, because the hap lines up with a
  rest and is dropped: the step goes **mute**, not unfiltered. It is written `20000` instead
  (`LPF_OPEN`), which is above hearing. Asserted on haps in `loop/model.test.ts`, including the
  polymeter case where the alignment could have slipped.
- ❗ **`rev` must be applied after any per-step control pattern.** The pattern is aligned to the
  painted cells; reversing the sound first lands every per-step value on the wrong step. For a
  *scalar* control the order makes no difference at all, which is why the old chain order
  (`rev` first) was fine right up until controls became per-step, and why nothing failed when it
  stopped being fine. `rowChain` now fixes `rev` last unconditionally.
- ❗ **P1 is a main-thread budget, not just a UI rule.** Reported from play: the music stopped
  intermittently, with `skip query: too late 32` in the console. Strudel's scheduler wakes on an
  interval **on the main thread**, queries the next span and hands events to the audio clock; a
  busy thread means a late query and a dropped tick. Three ordinary-looking things were competing
  with it — a `requestAnimationFrame` playhead setting a float 60×/s (now a step, with a bail-out
  when it has not changed), `emitMini` recomputed per row inside those renders for a closed
  `<details>` (now memoised), and **one full `evalDoc` per slider input event** (now coalesced to
  one commit per 60 ms, trailing). Together roughly a 15× cut in main-thread work per second of
  dragging. The general form is the finding: **under P1, "runs every frame" and "runs per input
  event" are correctness questions.** Coalescing is deliberately *not* a submit button — nothing
  waits for the user — and it is trailing-edge because a leading-edge throttle drops the final
  value of a drag and leaves the audio disagreeing with the grid.
- ❗ **A hover-revealed control cannot survive the click that reveals it.** The `▲▼` subdivision
  buttons appeared on cell hover and did nothing when clicked. A `click` needs `pointerdown` and
  `pointerup` on the *same node*; `pointerdown` painted the cell, the paint re-rendered the row,
  and by `pointerup` the button was a different node. This is not a React quirk — any UI whose
  controls exist only while hovered has it, and it is invisible to every headless test because the
  model function it would have called is correct. Replaced by a right-click popover, which stays
  open, plus the number keys that already worked.
- **Spread is an action, not state.** A euclid *chip* overlaying the cells means the grid can show
  one rhythm while playing another, and the earlier fix — drop the chip on any paint — kept the
  hazard alive in the model. Applying a spread now **paints the cells** and records `(hits, steps)`
  only as a *spelling* for the readout, cleared by any cell edit. `litCells` is therefore nothing
  but `cells`. "Which spread is this?" is recomputed from the paint (`matchedSpread`) rather than
  remembered, so it cannot go stale; `(k,n)` has exactly *k* onsets, so there is only ever one
  candidate to test.
- ❗ **`emitMini` flattened a nested sequence, and only per-step microtiming could expose it.**
  `seq(a, seq(b, c), d)` emitted `a b c d`: four slots where the tree says three, the inner pair
  each taking a full step, every onset after them displaced. The function's own doc comment
  described the correct rule and the code implemented it for postfix operators only. It survived
  because nothing in the project had ever built a nested sequence — every `MiniTree` was flat or
  self-delimiting — until `[~ bd@2]` needed one. Fixed for `seq` and `choice`, the two kinds with
  no delimiters of their own, as children of the three sequential parents; regression suite
  [`packages/loopgraph/src/emit-mini.test.ts`](../packages/loopgraph/src/emit-mini.test.ts). The
  general form: a `MiniTree` is unambiguous, a mini string is not, so **every emitter case is a
  claim about precedence** — and `emit.ts` (Phase 1) inherits the whole class of them.
- **Per-step microtiming is a nested slot, chosen over two other designs that both cost more.**
  A single hit moved later inside its own step is `[~ bd@2]`, stored as `Cell.nudge` in 24ths of a
  step (24 being the smallest denominator that makes both eighths and thirds exact integers, so the
  emitted `@` weights need no rounding). The alternatives were considered and rejected on
  mechanism, not taste: a **control pattern cannot carry time**, because a control is sampled at
  the hap's onset and so cannot move it; and **splitting the row into two stacked chains** — the
  "two Strudel lines" reading — costs an orbit under P9 and re-seeds every `?` after the split
  (the `equiv.md` V21 finding). Nesting leaves the row one chain with an unchanged slot count,
  which is exactly what keeps the per-step `gain`/`lpf` patterns aligned. Later only; a hit that
  must arrive *before* its step is the row-level `shift`.
- **A row can span cycles and sit off the grid, and both were already in the vocabulary.**
  `.slow(n)` reads the row over *n* cycles; `.late`/`.early` slide it by a fraction of one. Two
  things had to be got right rather than assumed. **(a)** `slow(2)` is *not* "play every other
  cycle" — it doubles every step, so `s("bd ~ bd ~").slow(2)` still fires on every downbeat. I
  predicted otherwise and the engine said no; the picker is therefore labelled **span**, and a row
  that genuinely rests for a bar is one whose later steps are empty (both cases are fixtures).
  **(b)** The playhead reads `floor(step / slow)`, which equals the true step only for **integer**
  `slow` — so the offered set is integers, and that is a correctness constraint, not a menu. The
  nudge is stored in cycles (what the operator takes, what the source says) but picked in fractions
  of a *step*, capped at one, which is what lets the grid draw it: the strip slides by exactly the
  fraction of a cell it is shifted by, so a row sitting between the beats looks like it does.
- **Width belongs to the steps.** At sixteen steps the row's own pickers were taking more width
  than the music. Everything used less than every few seconds moved into a popover; the cells strip
  keeps a hittable minimum and scrolls rather than squeezing.

## Open — real, and unaffected by the licensing descope

- **O8 — Layer removal is not acoustically clean.** Layers sharing an orbit interact: one
  layer's effect controls can overwrite another's, and Strudel's own docs demonstrate a
  *muted* kick altering another layer's reverb. So `full − layer` is not the same as
  subtracting that layer's haps, which is what level generation assumes. Resolution in PLAN
  Phase 0 (spike) and Phase 4 (per-layer orbit isolation plus a candidate filter).
  - **Mechanism, read from source 2026-08-03** (`superdough/superdoughoutput.mjs`): an orbit owns
    exactly **one** reverb node and **one** delay node. `getReverb` **regenerates the shared
    impulse response** whenever an event's `roomsize`/`roomfade`/`roomlp`/`roomdim` differ from
    the last one's; `getDelay` does `setValueAtTime` on the shared node. Last writer wins, and a
    `gain(0)` layer still reaches both — nothing short-circuits a silent event. O8 is therefore
    **confirmed by construction**; what is still open is whether it is audible enough to
    constrain level selection, and that is what the spike measures.
  - Corollary that cost three drafts of the spike: the reverb block is gated on `room > 0` with
    no default for `room`, so **a layer without `.room()` is not connected to the bus at all** and
    cannot be coloured by it. "One layer with reverb, one without" is not a weak test of O8, it is
    a test of nothing.
  - **Measured 2026-08-03 — confirmed audibly, in the strongest available form.** Two variants
    with *identical audible content*, differing only by a `gain(0)` layer that wants
    `roomsize(14)` on the shared orbit: the audible kick moved from a small room into a large
    hall. A layer the player cannot hear changed one they can. So **P9 is load-bearing**, muting
    is not acoustic subtraction, and level generation may not treat `full − layer` as a hap
    subtraction. Spike write-up: [`spikes/BROWSER-FINDINGS.md`](../spikes/BROWSER-FINDINGS.md).
  - **The control passed: distinct orbits isolate.** The identical silent layer on `orbit(2)`
    changed nothing. Taken together the two results settle the strategy — the hazard is real
    *and* **P9 is a sufficient fix**, which neither half establishes alone.
  - **The ghost needs its own orbit (P4).** On the player's orbit, the reference dragged the
    player's own layer into its reverb — the scaffold colouring the thing being scored. A level
    with N layers therefore needs **N+1** orbits, and since each orbit builds its own reverb
    node, orbit count is a Phase 5 resource budget rather than a routing detail.
  - ❗ **New consequence — P9's rewrite is not sound-preserving.** If orbit topology is audible
    then changing it is audible, so a tune whose layers deliberately share a bus will not sound
    the same once every layer gets its own. The level's reference becomes a rendition, not the
    original. This is what the "candidate filter" below was gesturing at, and it is now exactly
    specifiable: **a candidate is affected iff two layers share an orbit and disagree on any
    orbit-global parameter** — `roomsize`/`roomfade`/`roomlp`/`roomdim` (plus
    `ir`/`irspeed`/`irbegin`), `delaytime`/`delayfeedback`, `djf`, `duckorbit`. Those are exactly
    the values `Orbit` keeps one copy of. Sharing while agreeing on all of them is harmless.
  - **Binds on `vocab.ts` (Phase 1): `orbit` must not be player-settable.** Isolation is the
    entire fix, so an `orbit` tile in the palette would let a player undo it and reintroduce O8
    inside a level. `eval.ts` already pins one orbit per layer by appending the op itself; the
    vocabulary must not offer a second way to set it. Phase 1 also owes a test that a trailing
    `.orbit(n)` really overrides an earlier one in the imported chain, since the rewrite relies
    on it.

- **O9 — Stochastic operators cannot be graded, and the reason is not determinism.** Mini
  notation `?` carries a seed equal to its *ordinal position in the parsed string*, so
  `s("bd*8?")` and `s("bd*8").degradeBy(0.5)` drop different events, and reordering layers
  changes which. For any target using `?`, the player would have to reproduce the syntactic
  position — exactly the source-matching D4 forbids. P8's prescribed spike (query twice,
  diff) cannot detect this, because the patterns *are* deterministic.

  Working resolution: stochastic operators stay playable in backing layers but are barred
  from removable layers and from the taught vocabulary. Revisit only if a level design
  genuinely needs them.

*(O1–O3 closed by D6. O4 closed by D11. O5 closed by D8. O6 closed by D7. O7 closed by
[`specs/equiv.md`](specs/equiv.md), which pins both relations; its residual
dependencies are Spike A confirmations, marked ⚠ in the spec.)*

---

## D13 — The vocabulary is enforced at three points, and the `Doc` is validated before any of them

*(Settled 2026-08-03, after an adversarial cross-model review of the whole project. Not a new
direction: D12 unchanged, this is D12 actually holding.)*

D12 says `vocab.ts` is the language definition and "an operator not in the vocabulary is not
expressible". Review found that false as implemented, in two independent ways, plus a missing
boundary. All three are now closed, with regression tests named in
[`../spikes/a-headless/07-eval-differential.test.ts`](../spikes/a-headless/07-eval-differential.test.ts)
and [`../packages/loopgraph/src/validate.test.ts`](../packages/loopgraph/src/validate.test.ts).

- **Identity, not spelling.** `applyOp` consulted the vocabulary for the *name* and then invoked
  `pattern[op.fn]`, so the receiver's prototype chain chose the implementation. `PROTOTYPE_TRAPS`
  does not cover it — the collision is with the builtins one layer out. `every`, `filter`,
  `slice`, `splice` are registered Strudel operators *and* `Array.prototype` methods; `slice` is
  on `String.prototype`, and `evalSource` returns a bare `literal` unwrapped, so
  `chain(lit('bd'), op('slice', …))` reached `String.prototype.slice` and produced the string
  `"d"` where a Pattern belonged. **`applyOp` now calls the function the vocabulary returned**,
  in `register()`'s curried standalone form. The 14 hap-identity fixtures still pass, so the
  method path bought nothing.

- **Mini-notation is not a bypass.** `evalArg`/`evalSource` handed the `MiniTree` to krill with
  no vocabulary consultation anywhere, so the entire grammar shipped with every level regardless
  of palette: `bd*4` without `fast`, `[bd, hh]` without `stack`, `bd(3,8)` without `euclid` — the
  dominant spelling of euclid in this corpus — and `bd*8?` in defiance of O9. **`MINI_CAPABILITY`
  maps each construct to the operator it is** and checks the one vocabulary. Bare sequencing,
  `!`, `@` and `..` are exempt: step weights and enumerations, not time transforms.

- **`validate.ts`, called unconditionally by `evalDoc`.** Under D12 the graph replaced source
  text as the untrusted input and nothing checked it. This is `security.md` §7's AST depth (64)
  and node count (20 000) rows, which had been measured over source text and had no code. Plus
  finite literals, well-formed identifiers, bounded expansion factors, and a **narrow step-name
  charset**, because `emitMini` writes `step.name` verbatim into mini source — so
  `{kind:'step', name:'bd*999999999'}` was a hap bomb requiring no operator, no vocabulary and no
  JavaScript. Not an optional wrapper, per `PLAN.md` §3.4's own rule.

**Consequence for `vocab.ts` (Phase 1):** it must now enumerate mini-notation's operators —
`fast`, `slow`, `stack`, `slowcat`, `polymeter`, `randcat`, `degrade`, `euclid` — or ordinary
patterns become unplayable. This makes P6 ("one new operator per level") bind on the punctuation
as well as the method spelling, which is the intended reading.

**Still open, and not closed by this decision:** pinning a layer's orbit requires `orbit` to be
*in* the vocabulary, since `evalLayer` appends it as an ordinary op — which is also what lets a
player chain their own `.orbit(…)`. O8's note above says the vocabulary must not offer a second
way to set it. Both cannot hold as written; the fix is a mechanism that pins the orbit without
exposing the name, and it is owed before Phase 4.

## Measured — the audio engine's effect topology, 2026-08-05

Read from the installed packages (`superdough@1.3.0`, `@strudel/core@1.2.6`), not from
documentation, while deciding what a "mixer" can be. Full write-up in `ROADMAP.md` §4.

- **`lpf` is per voice.** It aliases the event property `cutoff` (`controls.mjs:1204`), and every
  hap pulls its own `BiquadFilterNode` from a pool into that voice's FX chain
  (`superdough.mjs:347`, applied at `:660`). **There is no shared LPF node in the engine.**

- **The loss from that is smaller than the intuitive answer**, and the correction is the useful
  part: a biquad is linear and time-invariant, so filtering each track then summing is
  *mathematically identical* to summing then filtering. For a static filter a shared value **is** a
  shared node, audibly. The difference appears only under a per-note filter envelope — each voice's
  filter restarts at its own onset, so the voices stop being time-invariant relative to each other —
  or under the nonlinear ladder/drive types. `Track.lpf` is a static number, so a named shared LPF
  is honest rather than a compromise.

- **Orbit-global state is exactly four things** (`superdoughoutput.mjs:19`): one `reverbNode`, one
  `delayNode`, one `djfNode` and the output gain that `duckorbit` ducks. `room` and `delay` amounts
  are per-event *sends* into the shared nodes. Under P9 (one orbit per track) orbit-global equals
  track-global, so per-track reverb and delay sends are safe and already in `FULL_VOCABULARY`,
  emitted by nothing. ❗Per-**cell** `room`/`delay` must be refused: a control pattern on an
  orbit-global parameter regenerates the impulse response per event.

- **`djf` is the one true bus filter, and it leaks.** `getDjf` (`:41`) splices a worklet into the
  orbit's summing node; `DJFProcessor` (`worklets.mjs:313`) takes 0..1, 0.5 bypass, below lowpass,
  above highpass, resonance fixed at 0.1. The node is created lazily and **never removed**, keeping
  the last value any event gave it — so a track that sends `djf` intermittently leaves its bus
  filtered. Same family as the reverb-regeneration trap.

- **A genuinely shared filter is reachable, and is a trap.** An event can `.bus(n)`
  (`superdough.mjs:956`) and the special sound `s("bus")` receives that sum through a full event FX
  chain including `cutoff` (`synth.mjs:372`). But the receiver is a **scheduled voice with an ADSR
  and a lifetime** — `holdend = begin + value.duration`, then it disconnects. A persistent insert
  would need a hidden gapless receiver layer per bus, an orbit each under P9, filter state
  restarting at every retrigger, and each source track's dry path suppressed. Engine work, not UI
  work; recorded as rejected rather than unexamined.

**How this was found matters.** Two reviewers answered one brief independently — the Codex CLI and
an Opus subagent with no memory of the authoring. They agreed on the order; each found something
the other and the author missed. The `bus`/`s("bus")` route above was found by one of them after
the author had already told the user `djf` was the only shared filter — a confident wrong claim
about this codebase, made from a partial read of the same file.

## Open — the build order, 2026-08-05

`ROADMAP.md` is the agreed order: **R0** close the gate already owed (soak + playtest) · **R1**
local library · **R2** mixer, narrowly, with the effect schema frozen · **R3** collaboration spike
with no network · **R4** thin server · **R5** collaboration for real. It departs from
`COLLABORATIVE-SEQUENCER.md` §12 in three named places and says why in its §3.

The decision with the widest blast radius, and it is **not** closed: whether an effect is a value on
a track or a named object with an id, typed parameters and ordered assignments. R2 decides it, and
R2 exists before R4 because a schema change made after data lives on a server and is replicated
between peers costs a migration across heads, snapshots, events and connected replicas.

## Measured — how filters are actually used, corpus census, 2026-08-05

Pure text analysis over the vendored corpus (541 unique patterns; 31 tunes and 606 JS docs
snippets, counted separately per the standing rule that merging the two populations is how the
16-cycle cap survived). Full table and consequences in `ROADMAP.md` §4.6.

- **A per-step filter pattern appears in 0 of 31 real tunes.** Thirteen tunes use a low-pass, 20
  calls between them: **10 a plain number, 10 a signal, 0 per-step.** In the docs it is 43 number,
  14 signal, 5 per-step, 5 `<alt>`.

- **It is not filter-specific. Only 2 of 31 tunes use a per-step control pattern of any kind**
  (`gain`/`pan`/`speed`/`lpf` — `amensister`, `loungeSponge`), against **11 of 31 using a
  signal-driven control.** The editor's per-step control machinery is built, correct, and barely
  touched by real compositions.

- **The sweep is a single idiom and the corpus fixes its defaults.** `<shape>.range(lo,hi).slow(n)`,
  n=24: sine 11, saw 6, perlin 4, tri 2, cosine 1; `slow` median **7**, bimodal at 1 and 7/8/16;
  `lo` median **300** Hz, `hi` median **4000** Hz. `sine.range(300,4000).slow(8)` is a defensible
  default, and the control is a four-parameter panel rather than a lane.

- **`lpenv` is in 7 of 31 tunes**, `resonance` in 4, `lpq` in 2 — the second most common filter
  treatment after a bare number, and none of the three is exposed by the editor or present in
  `FULL_VOCABULARY`.

❗**The census is evidence about what is easy to type, not about what is wanted.** This corpus is
Strudel's own repository: `sine.range(…)` is one line while sixteen filter values by hand is tedious
in text and trivial in a grid, which is the gap a graphical editor exists to close. D9 is the
standing warning about inferring design from a found corpus and it applies. The census is acted on
anyway because 0-of-31 against 10-of-20 is too wide to build against, and because the sweep is the
cheaper feature — not because the corpus settles the musical question.

**Method note.** The design it falsified was one round of review away from being built: two
independent reviewers were asked what a "mixer" could be and both answered well, the owner corrected
the question to "several lpf values on a track", and the corrected reading — a drawn per-step lane —
was still wrong. Neither the reviewers nor the correction was the check that caught it; the corpus
was, and only because the owner said to interrogate it.

## Measured — the browser soak, both runs, 2026-08-05

`npm run soak`, Firefox 152 on `asus2024` (12 cores), cps 0.5, 6 sections × 6 tracks, 12
occurrences, ~130 s each, every gesture finding its target in both runs.

| | cached | control (cache off) |
|---|---|---|
| krill parses | **250** | **2098** |
| dropped ticks (`skip query: too late`) | 0 | 0 |
| duration | 129 s | 131 s |
| console lines seen | — (field added after) | 40 |

- **The cache is confirmed, on the parse count: 8.4×.** That is the deterministic integer measure
  the house discipline asks for, and it is the number that discriminated. Note the uncached run
  keeps the `partChain` memo — what it loses is the `Chain → Pattern` reuse — so 8.4× is the
  evaluator cache alone, not both mechanisms.

- ❗**The dropped-tick gate did not discriminate, and the reason is structural rather than a
  property of this workload.** Read off `zyklus.mjs` and `cyclist.mjs`: the clock wakes on a fixed
  **100 ms** `setInterval` and calls back for every phase inside `t + interval + overlap`, both
  hardcoded `0.1` in `Cyclist`'s `createClock` call, so the lookahead is **200 ms** at any tempo;
  `repl.mjs` passes no `interval`, so the phase step is zyklus's default **50 ms**. A query is
  skipped iff `phase < t`, and a tick leaves `phase ≥ t + 0.2`. **A tick is therefore dropped iff
  the main thread blocks for more than 200 ms in one synchronous go**, and roughly one more per
  further 50 ms. Sustained load does not do it: 2098 parses spread across hundreds of separate
  commits each yield to the event loop, and the clock catches up on the next wake.

  So `late` is a **single-block-duration** measure, not a throughput one. `coalesce()`'s 60 ms floor
  and the memos keep every commit far under the lookahead, which is why the historical
  `skip query: too late 32` needed a genuinely long block — a `setState` per input event on a
  document that re-parsed wholesale — and not merely a busy one.

- ❗**The uncached run was a control for the cache, not for the instrument.** `late: 0` from a
  working editor and `late: 0` from a monitor that never counts the string are the same reading, and
  nothing in the report could tell them apart. `seen: 40` proves the console patch is installed; it
  does not prove the string is ever matched. The missing control is a **positive** one — block the
  main thread past the lookahead and the scheduler *must* report — and it comes with a prediction
  (`expectedLate`) rather than being a knob, so a stall run checks the model as well as the monitor.

- ✅ **Positive control run, and it proves both.** 400 ms block once per cycle, cache on, same
  document: **78 dropped ticks from 15 blocks — 5.2 per block against a predicted 5**, with the
  console showing fifteen bursts ~8.9 s apart of 4 to 6 lines each. The monitor sees the line, so
  both clean sheets above are real results; and the 200 ms lookahead model derived from
  `cyclist.mjs` is confirmed **quantitatively**, not just directionally. The 4–6 spread is phase
  alignment — a block lands at an arbitrary offset on the 50 ms grid. Parses were 250, identical to
  the cached run, which is the determinism check falling out for free.

  ❗**The verdict printed that agreement as "78 dropped (predicted ~5)".** `expectedLate` is per
  block and the comparison used a whole run's total, so a model that was right to within one tick
  read as an order of magnitude wrong — the kind of error that gets a correct model abandoned.
  Fixed with `stallCount` (**not** `floor(ticks / cycleTicks)`: the first block lands inside cycle
  0, so a run reporting 14 cycles stalls 15 times) and a per-block mean in the text. Generalisation:
  **put a prediction and an observation in the same units before printing them side by side**, and
  a harness that reports a rate against a total will do this every time.

- The drag contributes ~0 parses and that is correct, not a hole: `gain` emits as a **scalar** op,
  so no mini string changes and `rt.mini` is never called. It still exercises `evalDoc` plus a full
  React reconcile per coalesced commit, which is what it is there for. Roughly 224 of the cached
  run's 250 parses are the painting (16 paints × 14 cycles).

## Measured — the song editor, played, 2026-08-05

R0's playtest gate: a person building an arrangement from sections in the real editor. **It works
out.** One observation, and it is the kind that only a playtest produces — everything about it was
correct, tested and documented, and it was still wrong on the surface:

- ❗**A section shorter than its parts cuts them, silently.** §4.1's `ribbon(0, bars)` is doing
  exactly what it is specified to do, `Help.tsx` explained it, and the length `<select>`'s own
  tooltip said it. None of that reaches somebody who has just painted 32 steps into a 1-bar section
  and is listening to sixteen of them. Asked for as "a warning would be nice… maybe that's on
  purpose, so it's a slight warning, not an error."

  Built as `clippedIn`/`barsNeeded` plus a `✂` on the section chip in amber (`--lit`, the attention
  colour) rather than red (`--bad`, the error colour), which **grows the section to fit when
  pressed**. `checkSong` never sees it: a part longer than its section is legal and sometimes the
  point — a two-bar fill over a one-bar section is an A/B alternation for free.

  Two design points worth keeping. It measures the **last lit step**, not `cells.length`: a row
  grown to 32 with hits in the first sixteen loses nothing, and a warning that fires on every row
  anybody lengthened and thought better of is one that is ignored on the day it is right. And it
  **offers the remedy** instead of only reporting — when the cut is a surprise, growing the section
  is the only thing anybody wants, and when it is deliberate the mark is a glyph you leave alone.

- **Generalisation.** Correct-and-documented is not the same as *visible at the moment it bites*.
  This is the same shape as the `:disabled` finding — a decline nobody drew — one surface up: a
  model behaviour nobody drew. The documentation was not missing; the **signal at the point of
  surprise** was.

## Measured — the 2026-08-04 playtest observations are LOST, 2026-08-05

Declared, not assumed. The Phase 0 playtest of 2026-08-04 passed and nobody wrote down what was
observed; `CLAUDE.md` carried a ❗ asking for it and R0 carried a box waiting on it. Asked directly,
nobody remembered it. It is **gone**, the box is closed as lost, and the 2026-08-05 song-editor
session above is Phase 3's brief in its place.

The cost is that we cannot say what a first-time player found hard on the board, only what today's
player found hard in the editor — a different surface, so it is not a substitute, only a
replacement. **The rule that would have prevented it: a playtest's write-up is part of the
playtest.** An untranscribed session decays within a day, and a signoff box pointing at a memory is
a box that can only ever be closed by declaring a loss.

## D14 — The library is an interface with two implementations, and a song is dated by the thing that writes it

*(Settled 2026-08-05, building R1. `ROADMAP.md` R1 is the brief; `library.ts` is the interface.)*

`ProjectStore` is `COLLABORATIVE-SEQUENCER.md` §8.1's first application-owned interface, implemented
by IndexedDB and by a map, and implemented again by a server at R4. Five decisions inside it are the
ones a later session should not have to re-derive:

- **Every method is async, including the ones IndexedDB could answer synchronously**, because a
  server cannot — an interface whose local implementation is quietly synchronous accumulates callers
  that all break at once, later, in a phase that is about something else.
- **Nothing throws, and a read returns a `ReadResult`.** `readSong`'s reason for a load ("a load that
  throws is a blank editor") holds harder for a write: an autosave fires on a timer nobody is
  waiting for, and a `QuotaExceededError` escaping it tears down the render that fired it. And the
  bytes in IndexedDB are exactly as untrusted as a file — R4's signoff says it outright, *the trust
  boundary does not weaken because the bytes came from us* — so `read` goes back through `readSong`
  and adapters store **serialised text**, never live objects. A map of live objects passes every
  contract test while sharing structure with the caller, so a later edit retroactively changes what
  was "saved": the exact illusion a store exists to dispel.
- **`updatedAt` is stamped by the store, not by `applyEdit`.** A timestamp the edits maintain is a
  timestamp in the undo stack — ctrl+Z would change when the song was modified — and every verb that
  currently declines by identity would have to mint a new object to keep it honest, costing a render
  and a full `evalDoc` per no-op. The document does not know what time it is; the thing that writes
  it does.
- **An imported file becomes a new project.** The alternative — a file *is* the project it was
  exported from — makes re-importing an older export silently overwrite newer work, through the
  button people press when they are already afraid of losing something. Minting costs a visible,
  deletable duplicate. `createdAt` survives, because the music really was made then; the same rule
  makes a v1 payload date from its `savedAt` rather than from now, so recovering old work does not
  sort the library by when it was recovered.
- **Two writes per save, mirror first.** `localStorage` keeps *which song is open* (so the boot is
  still a synchronous read in a `useState` initialiser — the flash-and-undo-stack rule), IndexedDB
  keeps the shelf. Ordering follows: a failed shelf write costs the list, never the song on screen.

❗**Discoverability finding, same day, and it is the clipping lesson again one surface up.** The
library shipped behind a `songs 2` button in the transport and was asked about within the hour —
*"how do I switch between songs? how do I save? where's the list?"* — with that button visible in the
bar. The cause was not the button: **the song's name appeared nowhere on screen**, so the thing being
edited read as *the* loop rather than as one named document among several, and a shelf of documents
is not something you go looking for when you do not believe you have one. Fixed by making the song
the *first readout* in the transport (`song  first beat`, plus `of 3`), which is how the other four
facts in that bar already work — the readout is the button that opens the panel behind it.
**Generalisation: a feature that announces itself only in the label of its own control is not
discoverable. The thing it operates on has to be visible first.**

❗**And one finding that outlives R1: `serialiseSong` sorts keys at every level.** `JSON.stringify`
emits in insertion order, so the same song serialised from `songFromLoop` and from `shapeSong`
differed by where `createdAt` was declared — and R1's acceptance test is a byte comparison across a
save and a reload. It was reporting the construction history of an object rather than the music in
it. Arrays are untouched, because order is meaning there. Generalisation: **before comparing
serialised forms, make the serialisation a function of the value alone** — otherwise the test passes
or fails on facts about the program rather than about the data.

## D15 — A track's filter is ONE authority, and a sweep is the whole of it

`ROADMAP.md` §4.6.1 item 1, built 2026-08-05. The corpus census above is the *why*; this is the rule
that had to be written down before the code could be, and R2 asks for it by name ("a named shared
filter and a per-cell override are two authorities over one value and the rule has to be written
down").

**`Track.lpf` is a `Filter`: a number, a `Sweep`, or `null`.** A `Sweep` is `{shape, from, to,
slow}` and emits `sine.range(300, 4000).slow(8)`. `from` may be above `to` — `range` is
`mul(to − from).add(from)`, so a descending sweep needs no second shape and the vocabulary stays one
name smaller.

**A swept track has no per-step filter, and this is forced rather than chosen.** `lpf` applies
`appLeft`, so `.lpf(sweep).lpf("800 20000 …")` does not blend the two — the second replaces the
first outright, and every step *without* an override would stamp `LPF_OPEN` over the sweep and
delete it. There is no spelling of "the sweep, except here". So:

- the step panel's `lpf` field is **disabled with the reason on it** while the track sweeps — a rule
  nobody drew is a bug report waiting (the `.hits__b:disabled` lesson);
- the stored per-cell values are **left alone**, so turning the sweep off hands them straight back.
  Same discipline as `Row.hold`: a stored *request* the emitter may decline to honour, never a
  stored value the emitter silently disagrees with.

**Rejected: making the per-step lane multiply the sweep** (`.lpf(sine.range(…).mul("1 1 .5 1"))`).
It composes, and it changes what a per-cell value *means* from a cutoff in Hz to a factor — a second
unit for one control, in the panel that already has to explain three.

**Two consequences recorded so they are not rediscovered.**

- ❗**`perlin` is deterministic and aperiodic**, and both halves matter. It is `signal((t, controls)
  => _perlin(t, controls.randSeed))` — a pure function of its `State`, so `signals.ts`'s behavioural
  gate passes it and P8's warning about stochastic patterns does not apply. But `period.ts` classes
  it under `APERIODIC_SIGNALS`, so **a track sweeping with perlin has no period** and can never be a
  level's removable layer. Admitted anyway (4 of 24 corpus uses); the disqualification is a known
  property, not a surprise waiting in Phase 5.
- ❗**`filterKey` is the single reading of "the same filter"**, because `song.ts` compares a track
  two ways and both broke on an object. `chainKey` joins the fields into a string, where a `Sweep`
  becomes `[object Object]` — two different sweeps hash identically and `partChain`'s memo returns
  the chain built for the *other* one, which is the music not following the control. `sameTrack`'s
  `===` fails the opposite way, reporting every structurally equal sweep as a change and re-parsing
  on the scheduler's thread. **Generalisation: the day a memoised field stops being a scalar, every
  key and every equality derived from it is a bug — and one of the two directions is silent and
  wrong rather than merely slow.**

**Verified — a signal is sampled at the BEGINNING of its span, not the middle.** `signal.mjs:19` is
`new Hap(undefined, state.span, func(state.span.begin, state.controls))`. So a hit reads the sweep
at its own **onset**: the first hit of `sine.range(300, 4000)` on an 8-step row is 2150 Hz, the dead
centre of the travel, not the value a quarter-step later. The test asserting this was written the
other way round — `appLeft` queries the control over the sound hap's whole span, which makes the
midpoint the plausible answer — and the engine corrected it. Nothing in the editor depends on which
it is; it is recorded because the panel draws the *signal* while the music is a set of samples taken
off it, and where they are taken is the entire difference between the picture and the sound.

**`shapeAt` is a second derivation of what the engine computes, and is checked against it.** The
panel draws the sweep because it is the one control whose value is a shape and three selects reading
`sine · 300 → 4000 · over 8 cycles` describe it without showing it. Deriving one fact twice is the
shape this project has been bitten by (the three-step tie the row and the roll disagreed about), so
`model.test.ts` queries the real signal and asserts the five formulas against it — the same
discipline that caught the multi-word `.scale()` bug. `perlin` returns `null` and the panel draws a
band instead of a line: a plausible squiggle that is not the one you will hear is worth less than
saying so.

## D16 — An effect is a VALUE ON A TRACK. There is no effect registry, and `SCHEMA_VERSION` stays at 2

`ROADMAP.md` R2's third work item and its first signoff box — *"are effects values on tracks, or
named objects with ids, typed parameters and ordered assignments? This is the whole reason R2
precedes R4."* Decided by the owner 2026-08-06: **values on tracks.**

A `Track` carries `lpf`, and will carry `room`, `delay`, `resonance` and `lpenv`, as fields. No
`song.effects` map, no effect ids, no assignment list, no indirection between a track and the sound
it makes. The document R4 puts on a wire is the document the editor already has.

**The freeze does not bump the version, and that is the point.** `SCHEMA_VERSION` stays at **2**.
A version number is a promise that older bytes read differently; nothing about writing this decision
down changes a byte, and a bump here would spend the one signal migrations depend on to mark a
meeting. R2's remaining fields are *additions* — `readSong` shapes an absent field to a default,
which is the door every song already comes through.

**Why, in the order the arguments actually bind:**

- **Sharing is not a sound, it is a convenience.** §4.1: a static filter is linear and
  time-invariant, so filtering each track and summing is identical to summing and filtering. Three
  tracks "sharing" an LPF is three filters that agree — audibly the same as three tracks whose
  panels happen to read `800`. A registry buys *edit once, hear it in three places*, which is a UI
  affordance, and paying for it in the schema is paying in the wrong currency.
- **Real routing is refused on engine grounds, not schema grounds.** §4.4: the only genuine shared
  filter superdough offers is `s("bus")`, a **scheduled voice with an ADSR and a lifetime** —
  `holdend = begin + value.duration`, then `bus.disconnect(envGain)`. A persistent insert needs a
  hidden gapless receiver per bus, an orbit each under P9, filter state restarting at every
  retrigger. Building the registry would not bring that any closer.
- **The corpus has none of it.** 0 of 31 real tunes share a filter, and Strudel has no construct for
  it: every `.lpf()` belongs to the pattern it is chained onto. Building an indirection the source
  language cannot express is the mistake §4.6 caught one item earlier, when the per-step lane — the
  obvious design, about to be built — turned out to be the least-used filter form there is.
- **❗The escape hatch is measured, not hoped for.** This freeze is only safe if reversing it is
  cheap, and R2's own first item is the measurement: `Track.lpf` went from `number` to
  `number | Sweep | null` — a scalar to a structure, the widening that broke both derived
  comparisons in `song.ts` — and it cost **one shaper function in `storage.ts` and no version bump
  at all**, because every field already passes through a load boundary that shapes unknown input to
  a default. A later `{ref: EffectId}` arm on the same field is the same size of change, done again.
  **A decision to defer is only as good as the evidence that the deferred thing stays cheap**, and
  here that evidence is a commit from yesterday rather than a prediction.

**Rejected: named objects with ids, typed parameters and ordered assignments, now.** The real
argument for it is R3, not R2 — a named effect is a stable address for two people editing one thing
concurrently, and the collaboration spike is the next phase. It loses because a track field is
*already* a stable address (`trackId` + field name) with no lifetime question attached: an effect
object nobody references has to be either garbage-collected or shown, and both are work in service
of a feature nobody asked for. Ordered assignments additionally imply the effect *chain* order is
editable, which superdough does not offer — the per-event FX order is fixed in `superdough.mjs`.

**Rejected: freeze values-on-tracks but stub an empty `effects: {}` and bump to 3.** A field that is
always `{}` is a claim about the future written in the present tense, and it is the kind of claim
that gets read as a contract by the next thing that serialises a song. The union-arm evidence above
is what reserves the door; an empty object is decoration on top of it that also costs the version
number a real migration will want.

**What this does not decide.** Whether the editor ever offers *link these tracks' filters* is a UI
question and stays open — it can be built as an editing gesture that writes the same value into
several tracks, with no schema involvement whatsoever. That is worth naming, because "we cannot link
filters" is the wrong reading of this decision: what is refused is a *stored* link, not the gesture.

**❗One caveat, recorded rather than resolved.** §4.1's linearity argument weakens the moment
`lpenv` exists (R2's next item): a per-note filter envelope makes each voice's filter time-varying
relative to the others, so filter-then-sum stops equalling sum-then-filter and a shared filter
becomes a genuinely *different* sound rather than a convenience. That is an argument for §4.4's
routing, which is rejected on the engine grounds above and does not become buildable because the
schema changed shape. An envelope is still a value on a track.

## D17 — `equiv` 2.0.0 admits `lpattack`, and this is the re-run §8 asks for

`specs/equiv.md` §8 is the governing rule and it is deliberately expensive: *"the whitelist grows
only at a major bump, and only accompanied by a re-run over every curated level reporting which
levels' known-good answers changed `matchPct`."* Owner's call, 2026-08-06, on the measurement
below. **`equivVersion` 1.0.0 → 2.0.0**, one key added, tier 3.

**Why it is worth a major bump.** The vendored corpus sets `lpattack` in **all seven** of its
`lpenv` uses, at 0.1–0.2 s against superdough's 5 ms default. That is not a detail: it is the whole
difference between a filter envelope that *swells* and one that snaps, and it is what makes the
corpus's acid basses sound like the record rather than like a click. R2's filter editor shipped
`lpenv` without it precisely because of this rule, and the sound was audibly the poorer half.

❗**It is not a correction of an oversight.** `attack`/`decay`/`sustain`/`release` have been
whitelisted since 1.0.0 and are the **amplitude** envelope; `lpattack` is the *filter* envelope's,
a different envelope on a different parameter. Whitelisting one said nothing about the other, which
is why this is an add and not a patch. Nor is it a fan-out completion like `hpenv` and `shapevol`:
`lpattack` is `registerControl('lpattack', 'lpa')`, a single name with nothing to fan out from.

**The re-run, in numbers.** `apps/prototype/src/revalidate.test.ts` — kept as a *job* rather than
as a note, because an obligation discharged by remembering to is the thing §8 exists to prevent.

| Level | known-good answer | attempt differing **only** in `lpattack` |
|---|---|---|
| | 1.0.0 → 2.0.0 | 1.0.0 → 2.0.0 |
| `straight-eight` | 100.00 → 100.00 | **100.00 → 66.67** |
| `dark-hats` | 100.00 → 100.00 | **100.00 → 66.67** |
| `euclid-three` | 100.00 → 100.00 | **100.00 → 66.67** |
| `drop-the-octave` | 100.00 → 100.00 | **100.00 → 66.67** |
| `roll-it` | 100.00 → 100.00 | **100.00 → 66.67** |

**No curated level's known-good answer moved** — none of the five targets carries the key, so the
mandated report is "nothing changed", and that is a measured nothing rather than an assumed one.
What did change is the set of *wrong* answers that used to be accepted, which is the risk §8 is
actually about: at 1.0.0 a filter envelope with a 150 ms swell scored **exactly 100%** against one
with none, because the key was dropped from the value key and filed under `NormHap.unknown`.

❗**A self-score cannot detect a whitelist change, and building the report around one would have
reported success for any implementation.** Scoring a target against itself compares the same haps
on both sides, so every key agrees whether or not it is in the value key. The near-miss column is
the measurement; the self column is recorded only so that "it cannot move" is checked rather than
asserted. Same failure shape as `equiv.md` V21, which compared a thing to itself and would have
passed for any implementation.

**200/3, not merely "less than 100".** `matchPct` is the mean of tiers 1–3 (§6.4) and `lpattack` is
tier 3, so a key on every hap collapses that tier while tiers 1 and 2 are untouched. The test pins
the exact figure, because a vaguer assertion would pass just as well had the key landed in the
wrong tier — the one thing about this entry that was a judgement rather than a lookup.

**Rejected: admitting the rest of the filter envelope while the bump is open.** `lpdecay`,
`lpsustain` and `lprelease` have **0** corpus uses between them against `lpattack`'s 7. Taking them
now would be cheaper — one bump instead of two — and that is exactly the reasoning §8 forbids: a
whitelist that grows because growing is cheap is the silently-growing whitelist the rule is written
against. Each costs its own major bump if it is ever wanted. `revalidate.test.ts` records the
exclusion as a test, so it is a choice somebody made rather than a gap somebody left, and asserts
the same three are absent from `FULL_VOCABULARY` too — the two lists agreeing is the property that
would break first if one were widened carelessly.

**❗A consequence in the editor, and it is a real trap rather than a note.** `createFilter` decides
`hasEnvelope` from `[lpattack, lpdecay, lpsustain, lprelease, lpenv].some(v => v !== undefined)`
and *then* `env = nanFallback(env, 1, true)`. So emitting `.lpattack(0.15)` beside `lpenv: 0` does
not mean "an attack shaping nothing" — it means **a one-octave filter envelope**, conjured from a
control that presents itself as being about timing, on a track whose panel says the envelope is
off. `rowChain` therefore emits the attack only inside the `lpenv` branch, and the panel disables
it until there is an envelope to shape. Generalisation, and it is the same one `room > 0` taught
one commit earlier: **in superdough, "is this feature on" is frequently derived from whether any of
its parameters was mentioned at all**, so *not emitting* is a meaning, and emitting a neutral value
is not the same as staying silent.

## Measured — which sounds the corpus plays, 2026-08-06

`tools/ingest/sound-census.mjs` → `corpus/sound-census.json`, and
`apps/prototype/src/loop/census.test.ts` holds the interface to it. The question was which of the
sound browser's forty names are worth leading with, and the answer is short enough to be surprising.

**Drums, by tune count: `bd` 11, `hh` 10, `sd` 8, `cp` 4, `sn` 2, and everything else 1 or 0.** The
498 docs snippets rank the same names in the same order — `bd` 150, `hh` 97, `sd` 69, `cp` 29 — and
that agreement is worth stating precisely because the two populations usually disagree: docs measure
what is cheap to type in a one-liner, which is how the 16-cycle period cap survived being wrong.
Where they agree the claim is stronger than either alone; where they disagree the tunes win.

**Pitched: `sawtooth` 10, `square` 4, `triangle` 3, and not one melodic *sample* in any tune.**
`moog`, `juno`, `gtr`, `pad`, `sitar` and the rest of the curated melodic slice appear in zero
tunes. The corpus reaches for an oscillator or for a file it fetches itself. `gm_` soundfonts are 42
docs snippets and 0 tunes, which is the finding that demoted them to a documentation feature.

**❗A union is not a sum, and the repo had this wrong.** `CLAUDE.md` said 17 of 31 tunes use a
built-in waveform. 17 is 10 + 4 + 3 — the per-name counts added up, double-counting every tune that
uses two. The union is **12**. `waa2` is why it cannot be eyeballed: it spells two waveforms inside
one mini string, `.s("sawtooth square".fast(2))`. Any table of per-name counts invites this
addition, so the census computes the union itself.

**❗Popularity is about the audio, not the string, and two names go opposite ways on it.** Two tunes
play `sn` and both *declare* it — from dirt-samples' own `sn/ST0T0S3.wav`, which is exactly the
sample this editor's `sn` is: two real votes. Two tunes play `bass` and both fetch their own from
freesound: the name collides with a pack key neither is using, so no votes. The census therefore
records `local` (this file declared a source) and `foreign` (that source is a URL outside any pack)
separately, and the shortcut rule subtracts only the second. Subtracting `local` — the obvious
version — drops `sn` and keeps the wrong distinction.

**Three bugs in the counter, all silent, all found by a number looking wrong rather than by review.**
Worth recording because each is a shape rather than a typo:
- The call regex excluded a dot before `s(` to rule out `.hs(`, which also ruled out **`.s(…)`** —
  the commonest form there is. The census came back with 18 names and no oscillator at all, on a
  corpus where twelve tunes use one. A word boundary was the thing being tested and `.` is on the
  right side of it.
- Foreign-audio detection ran **per `samples()` call** rather than per key, so a tune declaring a
  whole tidal kit and one freesound sound in the same object condemned the kit for the company it
  keeps: `bd`, `hh` and `sn` all came back foreign.
- The per-key scanner then took the `:` inside `https://` for a key separator, dropping every
  declaration whose URL sat directly against its key. The count that came back was plausible and
  half the truth. **A scanner over source has to know where the strings are**, and the values this
  one exists to read are URLs.

**Not done: a larger corpus.** The open question was whether 31 tunes is too thin a base. There is
no cheap route to more of the same kind. `extract-corpus.mjs` already takes everything
`codeberg.org/uzu/strudel` ships; strudel.cc's REPL shares patterns as URL hashes, which are not
enumerable, so there is no index to crawl; TidalCycles has a far larger public body but it is a
different language and would need its own importer while exercising none of our vocabulary. And
soliciting patterns from the Strudel community is the one irreversible act during the PoC. So the
census stands on 31, with the docs' 498 as a second population rather than as more of the first —
which is what makes the agreement on the drums load-bearing rather than decorative.

## Measured — what browser storage actually limits, 2026-08-06

Raised as *"the local storage thing is cray cray — as the owner of the browser I should be able to
allow a site more. 5 MB? Aren't there other storage alternatives? This tool won't work offline at
all even if we make it a PWA."* Three separate questions, and they have three different answers.

**The 5 MB is `localStorage`'s, there is no permission that raises it, and the library is not on
it.** The cap is a spec-era convention with no browser UI behind it — the answer to "as the owner I
should be able to allow more" is *not for that API, ever*. `idb.ts` put the shelf on IndexedDB for
exactly this reason, where the quota is a share of free disk (Chrome up to ~60% of the volume).
`localStorage` keeps one key, the song that is open, and it keeps it because it is the only store
that answers **synchronously**, which is what makes `useState(loadSong)` possible and what keeps the
starter beat from flashing over the player's work.

**`persist()` is the grant that exists, and it is about eviction rather than size.** Without it an
origin is *best-effort*: a browser short of disk may evict the whole origin, IndexedDB included,
with no prompt and no warning. Built as `quota.ts` + a line in the library panel.

- **Nothing is gated on it, and nothing may become gated on it.** A refusal — or a browser with no
  such API — changes what the panel is *entitled to promise*, and not one thing about how the editor
  behaves. `quota.test.ts` scans for a branch on `persisted` in any save path.
- **`persisted` is a tri-state and collapsing it is the real hazard.** `null` (no API, insecure
  context) is one `!` away from `false`, and the difference on screen is between saying nothing
  about eviction and telling somebody their work may be cleared — a false alarm about the one thing
  they cannot check.
- **Asked by a button, never at boot.** Chrome decides silently on engagement; **Firefox prompts**.
  A permission dialog on page load, about a subject the player has not thought about yet, is the
  reliable way to be told no permanently. Also guarded by scan.
- `estimate()` gives usage against quota, which is worth showing for the same reason the panel
  already says "this browser only": a limit nobody can see is one you meet by losing something. It
  also makes `library.ts`'s already-handled `quota` fault something a player can anticipate.

**Offline is not a storage problem and the PWA framing points at the wrong thing.** The bundle and
IndexedDB work offline today. **The samples do not**: superdough fetches every one from
`raw.githubusercontent.com` at play time, and a cold sample with no network is a *dropped voice*
rather than an error — so an offline session today is oscillators-only, silently. Fixing it is a
service worker caching those fetches into the Cache API (the same disk-share quota), which is not a
small change and is **not in scope** unless somebody decides it is. Notes for whoever does:

- The URLs are chosen inside superdough, so it is intercepting `fetch` for those origins, not a list
  we maintain.
- `warm()` already resolves the exact URL a trigger uses, including `getSoundIndex`'s modulo wrap,
  so a deliberate "download the pack" action can drive the same path and let the worker cache the
  results. That is the honest version; hoping a session happened to touch everything is not.
- A service worker in dev is a well-known way to serve stale code. If it lands it must be off
  outside a production build.

## Measured — corrections to the sound census, after review, 2026-08-06

Two independent reviewers were pointed at the day's work and told to re-count rather than read. The
entry above stands except where corrected here; the corrections are what the counting found.

**The drum counts were each one tune low.** `bd` is **12**, `hh` **11**, `sn` **3** (`sd` 8 and `cp`
4 were right). `sampleDrums` plays its whole kit through `stack("<bd!3 …>", "hh*4", "~ <sn!3 …>")
.s()` — a `.s()` with **no argument at all**, the pattern-first idiom — and the counter required a
string literal after the paren, so it saw nothing. Two docs pages miss the same way
(`fastcat("bd hh hh", …).sound()`) and one puts an expression where the literal goes
(`s(seq("bd", "hh", …))`), which is why the docs figures moved to `bd` 153, `hh` 100, `cp` 32. All
three forms are read now and `census.test.ts` pins the five counts, because **the shortcut survived
the bug**: every affected name was still over the threshold, so the list was right and three numbers
printed beside it were not — which is exactly what a list-only assertion cannot see.

**❗And `sn` was in the shortcut by accident, which is the more instructive one.** The rule
subtracted tunes that had declared a name from *foreign* audio, and "foreign" was tested by looking
for `https?://` in the declaration's value. Both `sn` tunes put their URL in `samples()`' **second
argument**, where that test never looked — so `sn` scored zero foreign and was admitted. Had the base
argument been read the same way, both would have been foreign and `sn` would have dropped out. The
human judgement was right and the code reached it by not looking.

The rule is now about the **filename**: `outside` means *this declaration names no file the vendored
pack has*. `blippyRhodes` and `undergroundPlumber` fetch `sn/ST0T0S3.wav` from a personal Vercel
mirror rather than from dirt-samples, and `ST0T0S3` is exactly the file this editor's `sn` plays, so
they are votes however they are served. `dinofunk` and `randomBells` name freesound uploads that are
in no pack, so `bass` is not. **Popularity is about the audio, and the filename is the evidence** —
the same shape as `cr` being a ride, arriving from the other end.

**Three more counter bugs, all silent:** the last key of a `samples({…}, 'base')` sliced its value to
the end of the whole call and swallowed the base URL, so a name's foreign-ness depended on whether it
happened to be written last; `.bank()` is used by three *tunes* and not only by the docs, as the
docblock claimed (discounting all three leaves the same five drums in the same order, so the shortcut
stands); and the oscillator union is confirmed at 12.

**Four wrong sentences in the filter ⓘ**, all found by recount and all now fixed. `caverave` **does**
reuse one cutoff across two layers — by naming a whole voice and playing two parts through it, which
is sharing an instrument rather than copying a number, but "the settings are always different" was
false and `census.test.ts`'s own docblock said so. One of the ten sweeps (`arpoon`'s perlin) sets no
rate at all. One of the 21 filtered layers is a **csound** instrument, not an oscillator or a sample.
And "six workshop snippets" is six *files*, four after the manifest's deduplication — the one number
in the repo that had not been taken from the de-duplicated population.

**Two guards that could not see the failure they were written for.** The class-exists-in-the-
stylesheet scan used `` `[^`]*` `` for a template, and a backtick class cannot cross a backtick — so
any `className` containing a **nested** template silently did not match *at all*. That is `.row`'s,
the biggest in the editor, so the guard shipped without ever reading `row--muted`, `row--pitched`,
`row--panel`, `row--silent`, `row--shadowed` or the three classes the commit before it had just
added. And the storage scan matched `persisted` followed by an operator — every operator it listed
comes *after* the identifier, so `if (!state.persisted)`, the exact tri-state collapse that file is
written about, passed silently. Generalisation: **a guard that skips its input and says nothing is
worse than one that reports a false positive**, because the pass is indistinguishable from coverage;
and a canary should be a *name it must find*, not a count.

## Measured — a second corpus, from the wild, 2026-08-06

**A separate collection was gathered on request: an opportunistic GitHub sample, into `wild/`, which
is deliberately NOT COMMITTED.** `tools/ingest/collect-wild.mjs` collects it and
`tools/ingest/wild-stats.mjs` reads it. Attribution and licence are out of scope by instruction;
where a file was found is recorded — repo, path, URL — which is also what makes the sample
dedupable and re-fetchable.

❗**The whole count, in one table, because quoting a cell out of it is how this got misreported.**
800 repositories were *walked*; 336 contributed a kept file and 93 contributed a set. "Raw" is what
the collector fetched, "kept" is what the stats read — the difference is the census overlap below.
Every figure elsewhere in this section is from the **kept** column.

| carrier | raw | corpus dupes | **kept** | what it is, in plain words |
|---|---|---|---|---|
| **set** | 753 | 16 | **737** | **a `.strudel` file** — Strudel's own save format. Somebody made a piece of music and saved it. The only carrier comparable to the corpus's 31 tunes, and **the population every percentage in this section is over** |
| minirepl | 2 006 | 365 | 1 641 | a one-line snippet embedded in a documentation web page (`<MiniRepl>`). Median 114 bytes — a teaching example, not a piece |
| fence | 327 | 1 | 326 | a fenced code block inside a markdown file — docs and notes |
| source | 1 535 | 0 | 1 535 | **a JavaScript program, not music** — a library, editor, or test harness that *manipulates* patterns. It says `note(` and `stack(` and so passes any "is this Strudel" test; one of them is a diagnostic script whose first line is `console.log('noteToMidi exists?')` |
| **total** | **4 621** | **382** | **4 239** | |

❗**Why the total is never the number quoted.** Every question this sample was gathered to answer —
does anyone use the high-pass, are soundfonts real, is `djf` dead — is a question about *what people
play*. Answered over all 4 239, it is mostly a measurement of how often a word appears in
documentation and in other people's application source. 3 502 of the 4 239 files are not music.
This is the **same merge that made the 16-cycle period cap read as 88 % survivable** (§`period.md`
7.1) — 434 docs one-liners counted beside 27 tunes whose real median was 20 — and that one stood as
an engineering decision until the populations were separated. `--kind set` is not a refinement of
the default; it is the only comparison that answers the question, and the default is the scrape.

**1.64 MB and 40 567 lines of sets**, median file 979 B — the size that matters for any question
about what the sample can support, and a fifth of the raw byte count, because `source` is four
times the music and is not music.

❗**These numbers must never be quoted beside the corpus's as one figure**, and the tooling enforces
it rather than asking. `corpus/` is a census of one repository at one commit; this is a differently
shaped population, and merging two populations is precisely what made the 16-cycle period cap read
as 88 % survivable when the tunes' real median was 20. The gitignore, the separate stats script and
the marked provenance are three copies of that one rule.

**Two things it overturns, one it confirms.**

**High-pass is real: 24 % of sets (180 files) against 1 of 31 tunes.** It rose from 13 % to 24 % as
the sample grew 158 → 737, i.e. it firmed up rather than washing out, and it is now the clearest
control the editor does not have. **Soundfonts are not a documentation feature: 31 % of sets use a
`gm_`**, across 123 distinct ones led by `gm_celesta`, `gm_pad_warm` and `gm_epiano1`, against zero
tunes. `instruments.ts` demoted them on that zero, which was a true statement about `tunes.mjs` — 31
files by a handful of authors close to the project — and a false one about what people play. Neither
finding is a decision: soundfonts are fetched per instrument at first use, and a cold sample's first
hit is *discarded* rather than delayed, so the argument against them was always loading and remains
untouched. What moved is the claim it rested on. **Confirmed dead**, now on 737 files rather than 31:
`ftype` 1 %, `vowel` 2 %, band-pass 2 %, `djf` **0 %** — including the `ftype: ladder` this session
guessed would earn a slot.

**`.lpf(` beats `.cutoff(` 491 to 25, and the corpus tunes are the reverse (12 to 3).** The vendored
tunes are older code; the editor emits `.lpf(`, which is current practice. Same shape one row down:
`lpq` 138 against `resonance` 18, where the editor deliberately emits the long name because a row's
readout is a teaching surface. Also `$:` layer labels in **41 %** of sets.

**The public well is dry, and the sample is 91 people.** Two follow-ups, 2026-08-07.

**Concentration.** The 737 sets come from **91 distinct GitHub owners across 93 repositories**. Ten
owners account for **54 %**; 33 contributed exactly one; the most prolific single person has **55**.
So this is not a sample *of* the Strudel community, it is close to being the whole of its public
output. Two consequences. A model trained here learns **ten people's habits**, not "how Strudel is
written", and augmentation makes that worse rather than better — permuting one author's file into
fifty samples does not produce a second author. And **one person using this editor twice a day for a
month would out-produce the corpus's largest contributor**; about twelve such users would double it.
❗Those songs would be *this editor's dialect* — degrees, a fixed track/part/section shape, ~40
vocabulary entries against Strudel's hundreds — so they are in-distribution for an in-editor
assistant and out-of-distribution for anything meant to read Strudel at large.

**A second-opinion sweep for sources beyond GitHub code search found ~30–50 more sets in total**,
against a hoped-for multiple. Probed and empty: Codeberg, sourcehut, Bitbucket, the strudel.cc
Bakery (its DB load was removed before archival), the Showcase and ICLC/Algorave archives (video and
papers, no source), Strudelmarket (10 seeded demo snippets), StrudelHub (self-described AI-written).
`awesome-strudel`'s 18 featured tracks deduplicate to **zero** — they point at two repos already
walked. The one real find is **[patterns.slab.org/swatch](https://patterns.slab.org/swatch/) — 18
Patternuary daily patterns, all 18 novel** against `corpus/` and `wild/`, but **6.4 KB in total**,
mean 364 B against the sets' 979: a **+0.4 % increment by bytes**. TidalCycles was evaluated and
rejected as a *set* source — a `.tidal` file is Haskell, so it is `source`, and harvesting its
mini-notation yields `minirepl`-shaped fragments stripped of layer relationships, controls and
tempo. It could support a separate rhythm-grammar study; it must not be mixed into these numbers.

❗**The reviewer reported the right count from an invented mechanism, which is the failure mode to
expect from it.** It described the Swatch archive as a directory of `01.txt`…`17.txt` and gave fetch
instructions parsing `^[0-9]+[a-z]*\.txt$`. Those files **404**; the page is 18 `./#<base64>` share
links with the source in the URL fragment. A collector written to that spec would have silently
returned nothing, and "18" — the one number that was right — is what made the rest read as checked.
**Verify the mechanism, not just the total.**

**Three method findings, and each is a repeat of a lesson already in this file.**

**The sample contained the census.** **382 of the 4 621 entries** are byte-identical to a vendored
corpus pattern, and they land almost entirely in one carrier — **365 of the 382 are `<MiniRepl>`**,
against 16 sets and 1 fence — because people fork Strudel's website and paste its tutorial pages into
their own repos. Left in, the "wild" numbers would have been the corpus counted a second time wearing
different provenance. Subtracted by default; exact matches only, so the figure is a floor.

❗**A fourth count was wrong, and it is the one that was quoted at a human.** The figures above read
"230 of 1 508, 43 % of the `minirepl` carrier" until 2026-08-07 — true of the **first** sweep and
left in place while the sample grew 3×, both in this file and in `wild-stats.mjs`'s docblock. Nothing
failed, because **a number written into prose does not re-run**. Two rules follow, and the second is
the one that actually bit: anything that matters is printed by the tool at run time — `load()` now
reports the exclusion on every invocation — and **a total and a subtotal must be published as one
table, or they get quoted as a series.** `4 621` (raw) and `737` (kept) are two columns of the table
above; quoted one per message they read as a number that keeps changing, which is how they were read.

**Presence cannot tell a pattern from a program that manipulates patterns.** The first sweep kept an
LSP server, a SuperCollider renderer and a sample loader, all of which say `s(` and `stack(`. The
test is the **density** of musical lines, not their presence: real material scored 0.88, 0.58, 0.35,
0.22 and 0.15 and the next file down was 0.06, so the threshold sits in the measured gap. Density is
recorded on every entry including ungated ones, because re-collecting costs a rate-limited sweep and
re-thresholding should not.

**Three counts were wrong in one afternoon, all in the same family.** A regex excluding `.` before
the name reported **zero** filter use in the tunes, since `.lpf(` is the dominant form — the identical
mistake `sound-census.mjs` made with `.s(`. Searching for `lpattack` reported zero where the corpus
writes `.lpa(` **seven** times, which nearly falsified a documented number that was correct.
And `labels ($:)` read 1 in 1 508 because the table assumed every construct is a call, where `$:` is
a labelled statement. Generalisation, in three parts: **count the spelling that occurs, not the one
you would write; a construct is not always a call; and a union is not a sum.**

## D18 — A command is intent, an event is a resolved fact, and `decide` is apply-then-diff

R3, 2026-08-07. `specs/collaboration-protocol.md` §3 and §6; the evidence is `docs/R3-FINDINGS.md`.

**Decided:** a `SongCommand` records what was *asked*; a `SongEvent` records what *happened* and
carries a **whole entity** (`part.set` with the resolved `Part`, not a cell and an index). `decide`
runs the existing verb and then **diffs** the resulting `Song` against the prior one; `evolve` is
assignment.

**Why both objects, rather than one.** Every gesture verb in `model.ts` is a resolver, and this is
enumerable rather than asserted: a tie is a request `slotsOf` truncates, `holdOver` deletes the notes
the drag crossed, any cell edit drops `Row.euclid`, `chordDegrees` declines on a collision,
`clampVariant` rewrites a `:n`, `applySpread` repaints the row. A protocol carrying only commands
makes every replica re-derive those against a base that may differ; one carrying only events cannot
rebase a pending edit onto a base it was not composed against.

**Why apply-then-diff.** A per-command table of "which fields this one writes" is the shape this
repo has been bitten by five times — `chainKey`, `sameTrack`, the engine-in-a-ref sweep, the
track-mix probe, and `ROADMAP.md` §6.1's own gap count, which said 17 when the answer was 18. A
differ cannot leave a field off, and a test enumerates `Song`'s keys **from a real value** to prove
each is either diffed or frozen.

**Rejected:** cell-granular events. `applySpread` repaints a row and `holdOver` deletes several
notes, so they would be re-batched immediately (invariant 6 — a gesture never tears); and the
inverse for undo could not then be read off the previous document, which is the mechanism D19 rests
on.

**Consequence.** `schemaVersion`, `projectId`, `createdAt` and `updatedAt` are **frozen**: no command
may move them, `diff` throws by name, and `decide` turns that into a `frozen_field` rejection rather
than letting an exception escape into the transport.

## D19 — New ids come from a seed carried in the command, never from the authority

R3, 2026-08-07. `song.ts`'s `Ids`/`seededIds`/`newSeed`; `specs/collaboration-protocol.md` §4.

**Decided:** a command carries a 64-bit `seed`, and `applyCommand` threads a deterministic
`Ids = (prefix) => prefix + seed + ordinal` through every verb that mints. Applying one command
twice produces the identical document.

**The finding it answers.** Nine sites in `song.ts` mint ids, and one of them is not obvious:
`editPart` **creates a part** when a gesture paints into a section where the track has none. So two
replicas applying "the same" gesture produced two different documents, while every structural
comparison in the repo reported them equal. Nothing about this is visible from the protocol spec,
which was written against a model (`Loop`/`Row`) that had no entity creation on the edit path.

**Why not authority-minted ids returned in the event** — the obvious alternative, and it is about
identity rather than tidiness. An authority-minted id changes what you have just painted into the
moment the acknowledgement lands, taking any selection, any open panel and any undo entry that
pointed at it. A seeded source makes the optimistic id *the* id. It is only safe because `newId` is
`getRandomValues(8)` — 64 bits, no counter, no `Math.random` — which was checked, not assumed.

**Two traps recorded with it.** Threading the parameter, three of the nine sites were missed on the
first pass (`removeSection`, `unsilenceTrack`, `unsharePart`) — the familiar "a list of inputs to
keep complete is a thing you can leave one off", caught by the *property* (every fresh id contains
the seed) rather than by re-reading the list. And **a React state updater may not mint the seed**:
an updater may be invoked more than once, so `setSong((s) => applyCommand(s, c, seededIds(newSeed())))`
mints a second seed on a replay and the document's ids stop matching the envelope's. The seed is
minted outside the updater and a fresh `seededIds` built inside it; guarded by a scan, with its
negative control run.

## D20 — The edit core does not link Strudel, and that is a licence boundary rather than a preference

R3, 2026-08-07. `euclid.ts`, `euclid.test.ts`, `node-probe.mts`.

**Measured:** `@strudel/core`, `/mini`, `/tonal`, `/webaudio` and `superdough` are all
**AGPL-3.0-or-later**, read from the installed `package.json` files. D6 parks *licensing* for the
PoC, and that covers what the browser already ships; it does not cover **AGPL §13**, the network
clause, which did not exist as a question until R4 put a server in the plan.

The edge was two hops and invisible: `model.ts → euclid.ts → ../runtime.ts → @strudel/*`, so
`song.ts`, `commands.ts` and therefore `decide` all linked it. `euclidOnsets` read its rhythms off
the engine deliberately, because a hand-written Bjorklund had disagreed at `(2,5)` and `(4,9)`.

**Re-measured: over every `(k, n)` a row can reach — 2 144 pairs — an independently written
Bjorklund agrees with the engine exactly**, those two included, with no rotation-only matches. The
old implementation was **buggy**, not a different defensible reading.

**Decided:** `euclid.ts` computes its own onsets; `euclid.test.ts` diffs all 2 144 against the engine
on every run, with a sensitivity control; the edit core links nothing but `@cimbaloop/loopgraph`,
asserted by a **transitive** import walk from the protocol roots. Copying Strudel's own `bjorklund`
was rejected — it is the same AGPL exposure plus the irreversible act the scope guardrail exists to
prevent.

**Generalisations, both transferable.** *An independent implementation is dangerous exactly to the
extent that it is spot-checked* — `(3,8)` and `(5,8)` divide evenly and agree even when the
implementation is broken, which is why eyeballing missed it — so **exhaustive beats delegated when
the space is small enough to exhaust**, and it turns a version bump from a silent wrong answer into a
failing test. And *a recorded lesson is a claim*: re-measuring one cost an hour and removed a
constraint that would have shaped R4's whole architecture.

**Proved, not argued.** `node --experimental-strip-types apps/prototype/src/loop/node-probe.mts`
boots a `ProjectAuthority`, executes a `row.spread` and prints `x..x..x.` in a real Node process,
run *by* a test — because it could not fail inside vitest, whose alias exists precisely to make
Strudel importable there. Getting it to run found three TypeScript **parameter properties**
(`constructor(readonly x: …)`), TS-only syntax that makes a file unloadable by Node's strip-only
mode along with everything importing it. One line each; without the probe they would have surfaced
as a server that would not boot.

## D21 — The vocabulary is part of the HOST, and the boundary is a directory rather than a dependency

R4, 2026-08-08. `packages/sequencer-model/`, `apps/server/src/core.ts`, `boundary.test.ts`.
Answers `ROADMAP.md` R4's "decide where the package boundary falls, **first**", deferred by R3 with
its enabler proved (D20) and one question open.

**The question, as R3 left it:** `model.test.ts` and `song.test.ts` verify the model *against the
engine*, the engine is the app's `runtime.ts`, and `runtime.ts` also holds `FULL_VOCABULARY`. Is the
vocabulary part of the model or part of the host?

**Decided: the host, and it is not a judgement call.** `FULL_VOCABULARY` binds `core.s`, `core.fast`,
`scale` — it *is* the engine binding, one name at a time. In the model it would put `@strudel/*`
inside the package a server links, which is exactly what D20 forbids and what §13 makes expensive.
The licence decides this; nothing else needed weighing.

**What follows, and it is the awkward half:** the model's most load-bearing tests do not live with
the model. `apps/prototype` is the model's test host, stated once rather than discovered per file.
**Every** test stayed, not only the engine differentials — the split line would otherwise have been
"does this test happen to need a fixture", which is not a boundary anybody can maintain: `song.test.ts`
needs the engine, `census.test.ts` needs the corpus, `library.test.ts` needs the browser's IndexedDB,
`commands-cover.test.ts` needs the app's presets. Four hosts, one home.

**Measured, and it is the reason this decision does not say what it was going to say.** A workspace
`package.json` **is not a link boundary**. `packages/loopgraph` declares exactly `acorn` and
`fraction.js`, and from inside it `require.resolve('@strudel/core')` returns
`C:\Dev\Cimbaloop\node_modules\@strudel\core` — npm hoists, Node's resolution walks up, and a
dependency list it never consults constrains nothing. So the package cannot *enforce* D20; the
guarantee is still the import walk plus the plain-Node probe, and the draft of this entry that
claimed otherwise was wrong.

**What the move does buy, then.** Three things, all real and none of them enforcement:

- **The server stops reaching into an app's `src/`.** `apps/server` imported
  `../../prototype/src/loop/*.ts`, so deploying the relay meant shipping the editor's source. That
  is a packaging fact, not hygiene. `core.ts` still exists and is still the one production file that
  names the dependency — its comment predicted "when it is, only this file changes", and that held.
- **The walk gets stronger by getting simpler.** It used to traverse a closure from four roots,
  because the members were mixed in a directory with React components and browser adapters — and
  `euclid.ts` had hidden two hops down exactly that way. The boundary is now a directory, so
  `boundary.test.ts` **enumerates** every file in it instead of reaching them. Enumeration cannot
  miss a member; traversal can only promise it reached the ones something imports.
- **The direction is stated in one place.** A file in `packages/sequencer-model` importing from
  `apps/` is now visibly wrong rather than merely inadvisable.

**One exception to "the tests stay in the app", and it is principled rather than a fudge:**
`boundary.test.ts` lives *in* the package. It needs no fixture, it is about that directory, and a
boundary test left behind in the app protects nothing the day the package travels without it.

**Found by doing it.** Seven source scans read files by path; six failed loudly on the move and the
seventh — `library.test.ts`'s "only `readSong` parses a stored song" — **passed**, because it lists
its own directory and the files it polices had left. A guard built on a directory listing retires
silently when the listing shrinks, so both scans now assert what they read. Writing the new guard
then reproduced two of this repo's standing traps in one sitting: its planted violation was spelled
literally *in a file the scan reads*, so the negative control failed the scan it was controlling
(comment-stripping does not help — a string literal is not a comment); and a bare
`/\bfrom\s*'([^']+)'/` matched `v['from']` in `storage.ts` and ran three lines to the next
apostrophe, reporting arithmetic as an import. Neither errored. The end-to-end control was then run
properly — a real `@strudel/core` import planted in `euclid.ts` — and **both** halves caught it
independently, the scan by name and the plain-Node probe by dying.

**Not moved, deliberately:** `runtime.ts` and `audio.ts` (the engine binding — the whole point),
the React components and hooks, `identity.ts`/`session.ts`/`transport.ts`/`httpStore.ts` (a client,
not a model), `idb.ts` (a browser adapter of a model interface), and `presets.ts` (content the app
offers, not structure the model needs). `store-contract.ts` moved *with* `library.ts`, because a
contract belongs to the interface it constrains and three of its four implementations are outside
the app.

---

## D22 — The server is the library; the browser holds a read cache

U4, 2026-08-10. `apps/prototype/src/loop/cachedStore.ts`, `listIndex.ts`, `config.ts`, `quota.ts`.
`UI-PLAN.md` §2 is the argument; §3.7 is the specification; §8 is what it costs.

**With a server configured it is authoritative for both the listing and every document.** IndexedDB
is demoted from *the shelf* to *a cache*: it may be stale, it may be evicted, it is never the source.
`localStorage` keeps two jobs — which song is open (so `useState(loadSong)` still paints without a
flash) and a **summary index** of the listing (so `/songs` paints without one either). Disagreement
rule: **the server wins, silently.** No merge, no conflict UI.

**A build with no server is a development / classroom mode, not a product mode**, and it carries its
own sentence on the About page rather than being described as a limitation.

**What this supersedes.** `config.ts`'s opening — *"the editor is local-first and goes online only
when told to"* — which was the ancestor of the eviction warning, the persistence button, the
two-write framing and `work offline`, and which was already half-dead eleven lines below itself
(every build since 2026-08-09 carries a server). And `httpStore.ts`'s stated non-goal, which set out
the two honest rules for reconciling a local copy with a remote one — "the server, always", or a
conflict the player resolves — and declined to pick. **This picks the first**, which is why the cache
is a decorator with no reconciliation in it: there is nothing to reconcile.

**D14 survives unchanged.** The five-method `ProjectStore` contract is fine, and what changed is
which implementation is *authoritative* — never part of D14. ❗The plan put freshness on
`list()`'s return; it is on the decorator instead. `ProjectStore` is implemented four times and one
of those is the **server's own store**, where "did this come from a cache" has no meaning and
`http.ts` would unwrap a field it can never read.

**🛑 Reads fall back and writes do not, and that asymmetry is the whole safety argument.** A queued
write is an unreplicated draft in the store this decision has just declared disposable — evictable,
and with the eviction warning cut — arriving through the door somebody uses *because* they are
already worried about losing something. `session.ts` already refuses edits while reconnecting and
says why: rebasing an hour of guesses onto other people's work is not something this can honestly do.

**What it costs, and the largest one is real.** **Offline editing worked and now does not.** Offline
is a *condition* rather than a choice: read and listen from the cache, edits refused with a reason.
`cimbaloop.offline`, `work offline` and `go online` are gone at both ends — there is no mode to
switch into because there is no longer a mode. The owner's §10 Q4 answer is what makes this
acceptable (*"we mainly need to support the case where you're online"*). ❗If offline editing ever
comes back, the persistence button comes back with it.

**Also cut:** the persistence grant and the storage sentence. `quota.ts` survives with exactly one
caller — the cache, when a **cache write** fails, where a number is what makes "out of room"
actionable. Nothing was ever gated on the grant, which is why removing it changes no behaviour. The
2026-08-06 storage measurement above stays true; it stops driving a UI.

**Not yet measured, and the plan says so:** every cold read is now a network read. Twenty-five fresh
classroom machines is twenty-five cold reads at a relay `LOAD.md` measured for a different traffic
shape. §2 cost 3 requires that rig to be re-run **before** the pivot is called done; this decision
records the design, not that measurement.

## D23 — An invitation is a redeemable capability, and ownership is never claimed later

**Settled 2026-08-10, S4/U7.** Two halves of one question — *how does somebody else get into a
private song* — and the second half is a decision **not** to build something.

**A code is exchanged once for a per-actor grant; it is never a credential re-presented per request.**
The alternative is smaller and needs no second table, and it has no implementation of "disinvite one
person": a link pasted into a class chat is a permanent seat for everybody who scrolls back. Redeeming
into a grant is what makes an individual revocation mean anything, and it is why §A2's two acts —
withdraw the invitation, remove the person — are two acts in the UI rather than one. `project_invite`
stores **SHA-256 of a 128-bit code**, so a stolen database is a set of records rather than a stack of
live invitations; the width is pre-registered because the hashing is worthless without it, and reads
as protection anyway. The consequence people meet is that a code is shown **once**.

**The rule bent knowingly:** `http.ts` says a secret belongs in a header and never in a path. An
invitation *is* a link somebody pastes into a chat, and a header-only invitation cannot be sent. What
follows is the defaults — one use, seven days — so a leaked log line is a spent capability.

**And `Make this mine` is not built** — §10 Q2, asked and answered *no* the same day. `db.claim` is
safe in itself (the refusal is in its `WHERE`, one statement, no race), but ownership is claimed at
creation and **never afterwards** by design, so a claim has no undo: on a shared machine whoever signs
in first becomes the permanent owner of somebody else's song, and everybody else drops to `visitor`.
`7239d8e` measured the same shape from the other side. The answer to *"I want a song that is mine"*
stays **duplicate it while signed in**, which costs a copy — and a copy can be thrown away.
❗`db.claim` therefore keeps its tests and has no caller among the routes. That is the state, not an
oversight: what is missing is a **door**, not the mechanism.


---

## D24 — A signed-in account stores a display name, and deleting one is a route rather than an email address

**Settled 2026-08-19, closing `SONG-MANAGEMENT.md` §10.1a.** That section asked whether a signed-in
actor has a *name* the server stores, weighed three answers, and said **decide before S3 ships**. S3
shipped on 2026-08-08 and was exercised against real Google on 2026-08-15 with `account(actor_id,
email, name, picture, …)` in the schema. So the decision was made by implementation and never
written down, which is the state this entry ends: **the name is stored, deliberately, and the price
it brings is paid rather than deferred.**

**Why stored.** §10.1a's middle option — the inviter labels the seat, nothing from Google touches
the database — is the better privacy answer and the worse product one, and R4.5's roster is what
settled it: a list of who is here that reads `zesty otter` for somebody who signed in with their
real name is a roster nobody can use to say *"leave that track alone for a minute"*. The label
option also does not survive contact with the case it was designed for, since a teacher labelling
eight seats by hand is the coordination the tool exists to remove. `presence.ts`'s assigned name
stays exactly as it is for the anonymous tier, which is still the default.

**The price, and it was overdue.** `privacy.html` shipped on 2026-08-12 saying that deleting an
account removes the name, the address, the picture address and the identifier, that *"you will be
asked what should happen to songs you own"*, and that somebody who *"cannot get to the control"* may
ask by email. **There was no control, no route, and no statement anywhere deleting an account row.**
The page was published; the mechanism was not written. That is the sharpest version of this repo's
recurring failure — a claim and its implementation kept in two places, disagreeing silently — with
the twist that the reader relying on it is by construction the one person who could not check.

**What is settled, therefore:**

- **Account deletion is a control in the product**, not a mailbox. `DELETE /api/me`, reached from the
  account panel behind the picture in the header.
- **The songs question is a required parameter with no default.** *"You will be asked"* is a promise
  about the flow, and a default would honour its letter while choosing on somebody's behalf between
  two answers that differ by every song they ever made.
- **`keep` disowns and relinks.** An unowned *private* project is reachable by no role in the matrix,
  so keeping it while leaving it private would mean keeping it where nobody can ever open it. Same
  rule S0.5's `freeAnonymouslyOwned` reached from the other direction, and `ownership.test.ts` now
  requires the two spellings to agree.
- **Grants and invitations go with the identifier.** A grant on somebody else's song *is* the id
  filed where its holder cannot see it; an invitation minted by an account that no longer exists is
  a live capability with nobody behind it.
- **The identifier is not erasable, only unstorable**, and the page must not imply otherwise:
  `deriveNamedActor(sub)` is a pure function of Google's subject, so signing in again produces the
  same id — into a database where nothing is filed under it.
- **`privacy.test.ts` holds the page and the mechanism together, in both directions.** The page may
  not carry the promise without the route, and the route may not be removed while the page promises
  it.

## D25 — An export is a rendering of the HAP LIST, never a second walk over the model

Settled 2026-08-25, building the MIDI export (`apps/prototype/src/loop/midi.ts`).

**The question.** A `.mid` needs pitches. The obvious implementation walks `Song` — occurrences,
sections, rows, cells — and converts each degree to a note.

**Why that is wrong here, and it is not a matter of taste.** The model does not know what a degree
*is*. `partChain` emits `.scale("C4:minor")` and the actual notes are worked out inside
`@strudel/tonal` at play time, so an exporter walking the model would need its own interval table.
That table is a **second declaration of what a degree means**, and it would disagree with the first
one the moment either changed — silently, because a MIDI file that plays the wrong notes still opens
perfectly. Same family as `song-model.md`'s *a type signature copied into a test fake is a second
declaration, and it rots*, landing in the one artefact whose entire purpose is to be trusted by
software we do not control.

**The decision.** An exporter evaluates the same `songDoc` the transport plays, queries it, and
renders the resulting haps. **P2 already says the hap list is the meaning of a pattern** — scoring,
roundtrip verification, level validation and partial credit are all hap diffs — so an exporter is
one more consumer of the relation this project already has, rather than a new interpretation of the
document. The consequence worth stating plainly: *the file cannot disagree with what you heard*,
because the thing it is made of is the thing you heard.

**What follows, and is not optional:**

- **It lives in the HOST, and that is D21 rather than an accident.** The vocabulary belongs to
  `apps/prototype`, which already links Strudel in a browser; `packages/sequencer-model` still links
  no audio engine and `boundary.test.ts` still says so. An exporter in the model package would have
  had to carry the scale table, which is how the wrong answer would have arrived — as a dependency
  problem rather than as a musical one.
- **`queryArc` swallows exceptions and returns `[]`**, so *"nothing sounds"* and *"the pattern threw"*
  arrive identically. Both are refused with a reason rather than written out. A valid empty file is
  the worse outcome by a distance: it opens, in silence, in front of whoever it was sent to.
- **Only onsets are written.** `whole` is absent for continuous signals, and a hap whose
  `whole.begin` is not its `part.begin` is the tail of a note that began earlier — superdough drops
  both, and an exporter that did not would write notes nobody can hear.
- **What the format cannot carry is said on the control**, not discovered downstream. A `.mid` holds
  notes and timing; voices, filters and reverb stay here. Found out in the DAW, that reads as a
  broken export rather than as MIDI being MIDI.
- **One track per orbit**, because orbit is the one stable per-`Track` key (P9, assigned at creation,
  never derived from array position) — so a reordered song re-exports as a diff rather than a
  reshuffle. **Drums on channel 10**, or a beat opens as a chromatic melody of unrelated pitches.

**What this does not settle.** Audio export. A `.wav` is not a hap list, so none of the argument
above transfers to it: capturing sound means the engine's output, and the honest version of that is
a realtime capture through a `MediaStreamDestination` rather than an offline render. That is a
separate decision and it has not been taken.

## D26 — Cimbaloop is AGPL-3.0-or-later, and the offer is a route rather than an email address

2026-08-25. `LICENSE`, `.gitattributes`, `apps/prototype/source.html`, `source.test.ts`,
`scripts/deploy.sh`. **Supersedes D6 in part**, and closes `SCHOOL.md` B1.
Full argument: `docs/LICENCE.md`.

**Measured, from the installed packages rather than from memory:** `@strudel/core` 1.2.6, `/mini`
1.2.6, `/tonal` 1.2.6, `/webaudio` 1.3.0 and `superdough` 1.3.0 are **AGPL-3.0-or-later**. Everything
else in the tree — React, Socket.IO, acorn, fraction.js — is MIT. Five packages is the whole
exposure, which is smaller than four documents' worth of prose implied.

**Decided: the combined work is AGPL-3.0-or-later, and it always was.** `vite build` bundles those
five into the client, and serving that bundle to a browser hands the recipient a copy — conveying,
not "mere interaction over a network". So the licence was settled the day `runtime.ts` imported the
engine, and the only open question was whether to comply, stop serving, or replace the engine. D6
parked licensing on the ground that nothing was being distributed; a public address since 2026-08-12
and a classroom goal ended that ground, and D6 no longer covers what it was written to cover.

🛑 **The correction that made this cheap, and it had been wrong in this repo for months.** The
guardrail reads *do not show the studio to the Strudel community during the PoC*, and `DEPLOY.md`
§9.2 states its reason precisely: **outside contributions** would create copyright holders whose
unanimous consent relicensing would need. **Complying with the AGPL requires accepting none.** The
obligation runs to the people who received a copy, not to the public — nothing in it asks for a
public repository, an issue tracker, a pull-request queue or an announcement. Those had been treated
as one act, and they are two. So the repo stays private and unadvertised, and the source is offered
at `/source` to exactly the people §13 names.

**What follows, and is not optional:**

- **The archive is `git archive "$at"`, from the commit, inside `build()`.** A tar of the working
  tree would be right almost always and wrong exactly when somebody left an edit in it — the one
  case a recipient has no way to detect. Taking the same `$at` the build takes is also what makes the
  rollback path produce the previous commit's source with nobody remembering to. It lives *inside*
  `build()` because `emptyOutDir` wipes `dist/`.
- **The prefix names the commit and the About panel prints the same sha**, so the recipient's check
  needs no trust in the page making the offer.
- **`verify()` checks the page and the archive separately**, because they fail separately: the page
  is a build input, the archive is a deploy artefact. Either one alone reads as fine from the other's
  check. **No Caddyfile change was needed** — `try_files {path} {path}.html` already serves both.
- **`corpus/` is excluded by `.gitattributes`, not by a flag in the script.** A rule spelled in the
  tree travels with the commit; one spelled in the script is a rule the next script does not have.
  It is not Corresponding Source under any reading — verified 2026-08-25 that nothing the app builds
  or runs reads it — and `ROADMAP.md` §7 item 4's "must not ship" was a sentence in a plan until that
  line existed. `source.test.ts` holds the **control** that nothing else is `export-ignore`d, because
  a later exclusion would remove files from the offer while the deploy still went green.
- **The `LICENSE` is verbatim and is checked against a copy we did not write** — byte-identical to
  `node_modules/@strudel/core/LICENSE`. The document says on its own second page that changing it is
  not allowed, so the copyright notice sits in `README.md` rather than prepended to it.
- **Crediting an upstream licence is not declaring your own.** `About.tsx` had named *Strudel's*
  AGPL since it was written and never named Cimbaloop's; only the second is owed to a recipient.
- **Per-file SPDX headers are not owed** and were rejected as churn: §5(a) asks that *modified* files
  carry notices, and the files being modified there are the Program's, which is Strudel, which we do
  not modify. `LICENCE.md` §4.1.

**What this does not settle. `Dirt-Samples` reports `license: null`, and B2 is therefore not
independent of this decision.** Today the app *links* to `raw.githubusercontent.com` and distributes
no audio at all. Hosting the mirror a classroom needs makes us the redistributor of unlicensed sound,
from our own domain, to a school — a stronger act than the AGPL question, because with the AGPL we at
least know what the terms are. Choosing a pack we may serve is owed before the mirror is built, and
it is a product decision as much as a legal one: a different pack changes which sounds `presets.ts`
can name.

---

## D27 — Ownership belongs to a credential that can COME BACK, and a slip of paper is one

**Settled 2026-08-25.** `docs/CLAIM.md` is the design; B3 in `docs/SCHOOL.md` is why it was needed.

**S0.5 wrote the rule and could only spell it one way.** *"Ownership belongs to a credential that can
come back"* is `access.ts`'s own sentence, and it was written the day an anonymous `sessionStorage`
secret was found owning songs on the dev database — a tab closed hours earlier, the song undeletable
and ungrantable by every human alive. The predicate that came out of it was `isNamedActor`, because a
Google account was the only credential in existence that could return.

That made **durable** and **signed in** the same word. And S9's classroom switch declares a
deployment with no sign-in at all — so on the box a school is actually given, *every* song is
unowned, `roleOf` returns `custodian` to everybody, the shelf lists the whole relay to every pupil,
and an edited song cannot be deleted by anyone. `SONG-MANAGEMENT.md` §10.7.3 had already found the
same wall from the other side: *"irreversibility presupposes a durable principal, and there is
none"*.

**The decision: a third actor tier, and the durability lives in the person.** A **resume code** is
eighty bits the browser mints when somebody asks for it, shown once to be written down, and typed
back in on whatever machine they sit at next. `isNamedActor` at the claim site becomes
`isDurableActor` — an allow-list of two, never `!ACTOR_ID.test(id)`.

**Why this is not S0.5 again.** S0.5's defect was ownership claimed by a credential that vanished
*without anybody doing anything*. A resume code vanishes only if a person loses a piece of paper,
which is the failure mode of every password on every school computer. Nothing auto-mints one; it
exists because somebody asked and wrote it down. That distinction is the whole of the argument, and
it is why `newResumeSecret` carries a 🛑 saying nothing may call it on a schedule.

**Why there is no table.** `actor.ts` already argued derivation over registration on three counts — a
new failure mode at boot, a row per tab kept for ever, and a second door to get authorisation wrong.
All three are unchanged one tier out, and the id is a pure function of the code, so **a slip works
against a relay that has never heard of it**, on any process, after any restart. `docs/CLAIM.md` §6.1
records that the design estimated a table and was wrong.

**Why eighty bits, and why base32 on paper.** Actor ids are printed in the history panel, so a
classmate can read a target id off the screen and attack the single unsalted SHA-256 offline — four
dictionary words would fall in minutes. Eighty bits does not, and is sixteen Crockford characters in
four groups, which is a product key rather than a wall of hex. The alphabet drops `I`, `L`, `O` and
`U`; `fromCode` folds the first three back, because refusing a code over a serif on a one is a pupil
losing their work. Key-stretching was rejected: `scryptSync` in the handshake would block the
single-threaded relay upstream of `decide → persist → broadcast`.

**Why `privacy.html` did not have to change its promise.** It says the identity is *"gone when you
close the tab"*, and `privacy.test.ts` pins that to `identity.ts` never naming `localStorage`. The
resume code is in `sessionStorage` too — deliberately the opposite of what sign-in chose, because a
session on a personal device should survive and a code typed on a shared lab machine must not sign
the next pupil in as the previous one. Nothing in the browser outlives the tab. What comes back is
the human, and the page now has a section saying exactly that.

**What it deliberately does not do.** No listing of slips, no expiry, no revoking a lost one, and no
recovery — the last is the same fact as *nothing about it is stored on the server*, seen from the
other side. All four are a teacher's concerns and all four belong to **B4**, which
`SONG-MANAGEMENT.md` §10.6 says must not be invented half at a time inside another feature.

**Supersedes** S0.5's *spelling*, not its rule. **Related:** D23 (ownership is never claimed later —
unchanged, and the panel and the new one both say so), D24 (`DELETE /api/me` still asks
`isNamedActor`, because durable is not named and a resumed actor has no account to delete).


## D28 — A classroom gets its OWN RELAY, because one relay is one shelf

**Settled 2026-08-26.** `docs/PERIMETER.md` is the argument; B5 in `docs/SCHOOL.md` is the question
it was asked.

**B5 asked whether the bundled perimeter token matters at school scale, and the answer is no.**
`DEPLOY.md` §9.1 measured that `VITE_CIMBALOOP_TOKEN` lands in the bundle as a string literal in
clear; what §9.1 could not yet say is that its one caveat — *"private does not mean much until S3
lands"* — is now discharged, because S3 landed 2026-08-15 and D27 landed 2026-08-25. Every control
with weight is downstream of the token and keys on the actor, never on it: the 64-bit project id,
`MATRIX`, server-derived identity, the custodian narrowing on `edited`, and ownership by a credential
that can come back. **Extracting the token grants nothing that loading the page grants**, and every
pupil in the room holds it legitimately, so against the population that will actually be at the
machines it was never a control at all.

**The finding that earned a decision is a different one: `/api/shelf` is a property of the RELAY and
takes no scoping parameter.** There is no class, no room, no group — `roleOf` makes an unowned
link-visible project a `custodian` for everybody and an owned one a `visitor`, and both rows have
`list`. Inside one class that is right, and is half of the *"listen to what everyone made"* that
`SCHOOL.md` §2 lists as missing. Across two populations it is wrong in both directions: pupils get a
shelf of whatever strangers have left on the public site, and strangers get the class's work with
`visitor.edit` and `visitor.write` true. Ownership by resume code stops deletion, not editing.

**The decision: a school runs its own relay** — own process, own SQLite file, own `CIMBALOOP_TOKEN`,
`CIMBALOOP_ANONYMOUS_ONLY=1`. This costs a second unit and a second address and no code, because *one
process, one SQLite file* is already the bound `server_lock` enforces. Its token is generated for it
and is **not** `cimbaloop.com`'s, so that a leak from either is not a leak of both.

❗**Stated rather than discovered:** on such a relay, with no resume codes handed out, every song is
unowned and every pupil is therefore a `custodian` of every song — free to edit anything and to
delete anything nobody has edited yet. That is the commons `MATRIX`'s custodian row documents and in
a classroom it is probably what is wanted; it is written down because a teacher should be told it
rather than discover it.

**What this is not.** Not scoping, not a class object, not a permission. Anybody wanting the class's
work private *from the class* needs `private` visibility plus grants — which exists — plus somebody
to administer it, which is **B4**. **Related:** D26 (the deploy already builds per-box from
`/etc/cimbaloop.env`, which is where the second token lives), D27 (a resume code is what makes a
pupil's song undeletable by their neighbours).


## D29 — We do NOT mirror the samples. Linking is not redistributing, and the owed thing is a network check

**Settled 2026-08-26.** `docs/SAMPLES.md` is the measurement and the four options; B2 in
`docs/SCHOOL.md` is the blocker it answers.

**The easy option was closed by the people who assembled the pack.** `Dirt-Samples` has no `LICENSE`,
its README says nothing about redistribution, and `GET /repos/tidalcycles/Dirt-Samples/license`
answers 404. Asked in public whether the pack may be bundled into another free-software project,
Tidal's maintainer answered *"the provenance of the contents of Dirt-Samples is largely unknown"*.
That is not a licence we failed to find; it is one that does not exist. Hosting those files and
pointing `VITE_CIMBALOOP_SAMPLES` at them would make **us** the redistributor of unlicensed audio, to
a school, from our own domain — a stronger act than the AGPL question D26 settled, because there we
at least know what the terms are.

**Linking is not that act.** `samples()` registers `raw.githubusercontent.com` URLs and each browser
fetches from GitHub; we distribute nothing. So the decision is to keep doing that, and to pay for it
somewhere else.

**What is owed instead is a check, and a bound that is only stated is not a bound.** B2's real
content is that a filtered or throttled school network fails *one row at a time, minutes in, as
silence*. `scripts/preflight.mjs` — `npm run preflight` — fetches the manifest, the canary, and the
first variant of every one of the 42 sounds the picker offers, and times each against `COLD_LEAD`
read out of `audio.ts`. **350 ms is the discard threshold, not a nicety**: a cold sample scheduled
350 ms out and not loaded in time is dropped, so *"can this network fetch the sounds"* has no verdict
and *"can it fetch them inside 350 ms"* does. Its first step is a URL that must 404, because a
captive portal answers everything with a 200 and a probe that only asks for things that exist cannot
tell the two apart.

❗**What it cannot do is stand in for a classroom.** One machine is not twenty-five, and the second
run is fast because the CDN edge is warm. Both are printed rather than left for a reader to assume.

**What was measured on the way, and is worth keeping.** A mirror would be **501 files, not 2 038** —
the app offers 42 of the pack's 218 names. The whole `808*` family **is**
`tidalcycles/sounds-tr808-fischer`, **CC0-1.0**, with a named copyright holder and per-pack
`clean-0.1` metadata; `sgossner/VCSL` is CC0 too. But **no preset names an `808*` sound** and
`COMMON_SOUNDS` — the census result over both populations — is unlicensed to the last name, so a
CC0-only mirror would silence all eighteen presets. That is why option B was rejected and option C,
a hybrid mirror, is the shape to take **when a pilot is booked on a network the preflight fails**.

**Related:** D26 (the same §5 reasoning about who conveys what, applied to audio instead of code),
D28 (the other classroom item that turned out to be a deployment shape rather than a build).

---

## D30 — The audio export is the ENGINE'S OWN OFFLINE RENDERER, and the export owns the reboot

**2026-08-26.** `docs/AUDIO-EXPORT.md`, built the same day. Supersedes the assumption in
`SCHOOL.md` §2 that a realtime capture through a `MediaStreamDestination` was the honest route.

**The decision.** A `.wav` is produced by calling `@strudel/webaudio`'s `renderPatternAudio` on the
same pattern the transport plays, and the export is responsible for putting the engine back
together afterwards. We write **no encoder**, tap **no master node**, and record **nothing in
realtime**.

**Why the premise it replaces was wrong.** D25's boundary holds — a `.wav` is not a hap list, so
this is the engine's output rather than a second walk over the model — but the sentence that
followed it did not survive contact with `node_modules`. The engine already ships an offline
renderer, and it is better than a capture on every axis that is about the *file*:

- **~100× realtime.** Eight seconds of audio in 63 ms, measured. A capture costs the length of the
  song, every time, and a mistake is found four minutes in.
- **It cannot record the cold-sample discard.** `renderPatternAudio` `await`s `superdough(…)` for
  every hap *before* `startRendering()`, and an offline context's `currentTime` is 0 until then, so
  `onTriggerSample`'s "took too long" drop — which loses the first hit of every sample in a fresh
  session, by construction — has nothing to fire against. A realtime capture writes that loss into
  the file, and the first export of a session is the one missing the crash in bar 1.
- **Its encoder is already correct**, and `audioBufferToWav` is private to `webaudio.mjs`, so the
  alternative was writing a second one. Copying theirs is legally free under D26 and still an
  irreversible act.

**🛑 What it costs, and why that is a decision rather than a detail.** `renderPatternAudio`'s second
statement is `await audioContext.close()` on the **live** context, and its `finally` runs
`setAudioContext(null)` and `resetGlobalEffects()`. Spike E measured what that leaves behind: a
`running` context, an advancing cyclist, a present master node — and **peak level zero**. Every
state flag reads healthy. So the export carries three obligations, in `exportWav`'s `finally`:
**hush before** (the live cyclist ticks into the *offline* context during the render, and whatever
it schedules lands in the file), **recover after**, and **recover even when the render throws** — a
failed export that also silently kills the music is the worst outcome available.

**What this makes true.** Cimbaloop now has an exit that needs nothing on the other side. `.mid`
was the first one (D25) and it still wants a DAW; a `.wav` plays on a phone, in a message, on a
school's projector. For `SCHOOL.md`'s "could someone make real music with it", that is the half
that was missing.

**Related:** D25 (an export renders the hap list — still true; this renders the *sound* of the same
pattern, and `songPattern` is the one declaration both go through), D26 (the licence under which
copying from the engine is free and still avoided), D29 (the other decision this month that was
settled by reading the installed package rather than the upstream repository).

## D31 — A section may OVERRIDE a track's mix, and an override is always something somebody chose

**2026-08-26.** `docs/MIX.md`, decided and built the same day. Closes the second of `SCHOOL.md`
§2's three ceilings.

**The decision.** `Section.mix[trackId]` holds a partial `TrackMix`, and `trackHere(track, section)`
merges it. An override is created only by a deliberate per-control gesture — shape **C** of §3, not
a mode and not the new default — so the marker beside a control is *always* information.

**Why C rather than A.** A is the friendlier product: one `here` / `everywhere` toggle at the top of
the panel, in vocabulary the silence chip already uses. It was refused on one argument. A mode is a
thing you can be in without noticing, and this one would be invisible from the grid — ten minutes
spent editing the chorus's filter with the toggle on `everywhere` is a real session, and the way out
of it is a design job (make the mode visible *outside* the panel) rather than a checkbox. C changes
nothing for anyone who does not want the feature, and it is the only one of the three where an
absent mark means *this value is the track's* rather than *this value is the track's, probably*.
`editor-ui.md` carries the same failure twice already — *"a mark is only information once its
absence is"* and *"a claim held in state can be earned and never un-earned"*.

**Why B was refused.** B inverts what the app does today: turning a knob while a section is open
would always write that section. The first thing anybody does is set up a sound, so every track
would arrive carrying an override of whichever section they happened to be in — and a marker that is
on everywhere is not a marker.

**Three fields a section may not override, for three different reasons.** `muted` collides —
`parts[trackId] = null` is already the per-section mute and it has a recovery shelf, so a second
spelling is `SONG-MODEL.md` §2.3's round-trip bug arriving through a different door. `soloed` is
document-level by construction: `evalDoc` drops every non-soloed layer from the whole stack, so a
solo scoped to one section would silence the others. `name` is not a mix — a track called one thing
in the verse and another in the chorus is a second track wearing a disguise.

**🛑 The guard is a source scan, and the type system could not have been it.** `partChain(track, …)`
and `partChain(trackHere(track, s), …)` have the same type, so a reading path added later compiles
clean while disagreeing with the other four — the screen showing a value you cannot hear, or the
section sounding right while the song does not. `mixhere.test.ts` reads the text of the first
argument at every call of the two merges, with an allow-list of three deliberate raw calls (the merge
itself, the whole-song voice sweep, and `editPart` — where using `trackHere` would be a *bug*,
because `splitRow` writes the row back onto the track).

**What the build found that the brief had wrong.** §2 counted three reading paths and there are
five: `songText` builds its own `rowText(rowOf(…))` rather than going through `partChain`, so the
shown source would have disagreed with the music, and `clippedIn` is section-scoped and was not
counted at all. The scan found `songText` before it had a caller — and then found a hole in itself,
because its comment-stripper treated a template literal like a quoted string and blanked the very
call it existed to see. A guard that passes by not looking is this repository's most expensive
failure shape; both halves are now pinned by controls.

**Two commands, not one.** `section.mix` writes, `section.mixOff` removes. `section.silence` is one
command carrying a boolean *because its two directions are not independent* — silencing shelves the
part so un-silencing can give it back — and these two have nothing to recover. "Clear" also cannot
ride inside the patch: `undefined` does not survive JSON, and `null` is a **legal `Filter`** meaning
*no filter at all*.

**What it cost.** One optional field, no schema bump — an absent `mix` reads back byte-identical, the
same D16 argument `room` and `delay` arrived under. Collab cost is ~zero, because an override is keyed
by section *and* track, so two people working on different sections cannot conflict. The part that was
not cheap is the one §3 named: every mix control in the panel now has to answer *this track, or this
track here?*, and `Editor.tsx`'s `rowEdit` answers it **per key** — the panel draws the effective row,
so an overridden field whose slider still wrote the track would move on screen and change nothing you
could hear.

**Not in scope, and both remain open decisions rather than omissions:** per-section **tempo** and
per-section **key**. `SONG-MODEL.md` §2.2 has why they are harder rather than merely later — `base`
cannot move to the section while a part may appear in two, and a key change re-reads every degree.
A mix has no such coupling: it is a leaf value on the way to the engine.

**Related:** D16 (`room`/`delay` per track, and the argument that an addition needs no version bump),
D21 (the edit core owns what an edit *means*), D25 (an export renders the hap list — so `.mid` and
`.wav` inherit the override for free, through `songDoc`), D28 (the other decision that turned on a
property being scoped to the wrong thing).

## D32 — A TEACHER is declared by the relay, because no gesture inside the app can produce one

**2026-08-26.** `docs/TEACHER.md`, briefed, decided and built the same day. Closes B4, the last
blocker on `SCHOOL.md`'s list that was a build rather than a booking.

**The decision.** `CIMBALOOP_TEACHER` names one or more actor ids in the relay's environment;
`roleOf` returns a seventh role, `teacher`, for any of them, on every project on that relay. The row
is every cell. `CIMBALOOP_FROZEN=1` makes the relay read-only for everybody, the teacher included.

**Why the relay and not the app.** Three measured facts leave no other route. A classroom has no
accounts by design (S9 collapses the client id, so `isNamedActor` is false for everybody, for ever).
B3's resume code is the only durable credential left, and `deriveResumed` has no table behind it —
so the relay cannot tell a teacher's `r…` from a pupil's `r…`, which is D27 working rather than a
gap in it. And every role is **per project**: `owner` is set at creation and never claimed
afterwards, `editor` and `viewer` exist only where an owner made a grant, and a teacher must act on
songs they neither created nor were granted. Teacher-ness is therefore a property of the *relay*,
which is the third time that shape has been right — S9 declares a deployment has no accounts, D28
gives a classroom its own relay, `PERIMETER.md` gives that relay its own token.

**Why not a `t`-prefixed teacher code.** A credential the relay never issued cannot confer power the
relay has to decide: anybody who learned the prefix would mint themselves a teacher on any relay.
`deriveResumed`'s whole safety is that the id it derives is worth exactly what the code is worth,
which is one pupil's songs. The question *which teacher ids are honoured* is the decision, and an
environment variable is that question answered directly.

**Why `grant` is in the row, which is the cell worth arguing about.** The only control a pupil has
for keeping classmates out of their song is `private` — and a private project answers `stranger` to
everybody who is not its owner, *including the person marking it*, as a `404` rather than a `403`.
Without `grant` a teacher locked out that way is locked out permanently, by a gesture the product
actively offers. `edit` and `write` then follow rather than being chosen: anyone who may grant may
grant themselves, so withholding either would be a rule that reads as a restriction and enforces
nothing.

**Why the freeze binds the teacher.** A freeze whose holder can still write is a preference, not a
state. The way back is the way in — an environment variable and a restart, which an operator does
and nobody can lean on. The cost is stated rather than discovered: **a teacher cannot end a lesson
from inside the app**, and a pilot whose operator is not in the room will feel that.

**What made it safe.** `roleOf` and `may` both grew a **required** `Relay` parameter. An optional one
would have left every existing call site compiling and answering the old question — this repo's
"guard that is not on the path traffic takes". Required, the compiler enumerated **fourteen** sites
across both doors. Both mechanisms were falsified on purpose before being believed: breaking the
teacher lookup reddens five tests, breaking the freeze reddens three.

🛑 **What this did NOT decide, and it is the finding the brief turned up on the way.** `visitor.write`
is `true`, so on a relay whose shelf lists the whole class — which is every classroom, since
`/api/shelf` takes no scoping parameter (D28) — **any pupil may replace any other pupil's song
wholesale.** That is `visitor.edit`'s argument working as written, and the teacher role is a remedy
for it rather than a prevention. Preventing it means either §10.6's guest participation mode or
narrowing a cell the whole collaboration story depends on. Left open, deliberately, and written down
so it is a decision rather than a surprise.

**And the slips are paper.** `SCHOOL.md` filed *"no listing slips, no expiry, no revoking a lost
one"* under B4. Listing turns out not to need the relay at all — `newResumeSecret` and `toCode` are
pure functions in the tab, so `/roster` prints thirty codes and sends none of them anywhere, and
**the sheet is the list**. Expiry and revocation are the table D27 declined: a reversal of that
decision rather than an addition to it, and they stay unbuilt.

**Related:** D27 (ownership belongs to a credential that can come back — the teacher holds one of
those and nothing new), D28 (one relay is one shelf, which is what makes the shelf a class list and
also what makes §2's finding bite), D26 (the licence, the other decision settled by reading what the
deployment already was), S9 (a mode has to be declared to be a mode — `CIMBALOOP_TEACHER` and
`CIMBALOOP_FROZEN` are two more declarations in the same file).

---

## D33 — A RELAY declares what holding a link buys, and a link on a class relay listens

**2026-08-28.** `docs/TEACHER.md` §10. Closes §2's finding, which D32 named and deliberately left
open — the last thing on `SCHOOL.md`'s classroom list that was a build rather than a booking or a
brief.

**The decision.** `CIMBALOOP_LINK=listen` makes a link to a song **somebody owns** open-and-listen
rather than editable, and working together an invitation the owner mints (S4). `Relay.linkEdits` is
the third field beside `teachers` and `frozen`; `listener` is a seventh role with `viewer`'s cells.
Unset — every relay in existence, `cimbaloop.com` included — is `edit`, which is R4's model.

**Why the relay, for the third time.** Because a pupil legitimately holds every link the moment
`/api/shelf` answers them (`PERIMETER.md` §3: one relay is one shelf, and D28 makes that the class
list on purpose). *"Only edit what you were sent"* is therefore not a rule the client can be asked
to keep, and it is not a fact about any one song. The deployment says what a link means or nothing
does — the same shape as S9, D28 and D32.

🛑 **Why it narrows an owned song and cannot narrow an unowned one.** An anonymous maker's identity
dies with the tab, so an unowned song has nobody to belong to — narrowing it would lock the maker
out rather than protect them, which is `7239d8e` with a switch on it. So `roleOf` reads `linkEdits`
**after** the unowned commons, and the honest consequence is that a pupil who takes no resume slip
keeps today's arrangement. That is not a gap to be closed later: it is D27 restated. **What the
decision does is give the slip a reason a pupil can feel** — take the code and your song is yours.

**Why a seventh role rather than reusing `viewer`.** They are the same permission and a different
fact, and exactly one surface can tell: *Shared with you* says **"Somebody gave you a role on
these"**, which must not appear over a song nobody shared. Two roles with identical rows is the
`stranger`/`unauthenticated` precedent — they earn different words, not different cells.

🛑 **The finding the build produced, which was older than the feature.** `SessionState.canEdit` was
`status === 'live' && replica !== null` and **never consulted the role**, so a `viewer` — and on a
frozen relay everybody — got the whole editor: optimistic gestures, refusals one command at a time,
a banner, a pending queue that never drained. `menus.tsx` had documented the opposite the whole
time. The join ack and the `role` push now carry **`mayEdit`**, decided by the server from the same
matrix as the refusal, because a client mapping role → permission is the second copy of the table.
Without that fix this feature would have shipped as a classroom full of editors that do nothing.

**Related:** D32 (the teacher — a remedy where this is the prevention, and the two are complementary
rather than alternatives), D28 (one relay is one shelf, which is what makes this necessary), D27
(ownership belongs to a credential that can come back — this is what makes it worth having), S4 (the
invitation, which is the way back in and needed no change).

## D34 — LoopGraph is the EXECUTION FORMAT; `equiv/` is an obligation and `sandbox/` an archive

**2026-08-28.** `docs/LOOPGRAPH.md`. Closes `ROADMAP.md` §7 item 5, open since 2026-08-05:
*"decide what it is for, or decide it is dormant."*

**The item's framing is what the measurement falsifies.** It offers two answers and the package
needs three, because three unrelated things share it:

- **The spine** — `ir` `build` `eval` `validate` `rational` `period`, 1 889 lines. D12's execution
  format. Twenty-two files import `eval`, eighteen import `ir`, and eight of the importers are on
  the deployed path. It is not code with a *future*; it is what runs when anybody presses play, and
  `CLAUDE.md`'s "the only code with a future" has been wrong since R3 took the tree.
- **`equiv/`** — the game's grader, retained for **one standing obligation** and nothing else:
  `equiv.md` §8's re-validation over the authored levels whenever the scoring whitelist changes,
  which `revalidate.test.ts` performs on every `npm test`. Delete the grader and §8 is discharged by
  remembering to, which is the exact thing §8 exists to prevent.
- **`sandbox/`** — the archive of a boundary D12 removed the need for. `filter.ts` and `signals.ts`
  still do corpus triage (P7, D10) for one spike; `protocol.ts` has **no consumer at all**.

**Measured, not asserted.** The built chunks contain no `equiv/` and no `sandbox/` — seven distinct
literals, zero hits, with the control that two literals from `eval.ts` are found. The single
crossing from the product into `equiv/` is `runtime.ts`'s `import type { Clock }`, and a type is
erased before a bundler sees it.

**Nothing is deleted, and `protocol.ts` least of all.** Deleting is the one move that cannot be
undone by reading, and it buys 425 lines nobody is paying for: the bundle carries none of them and
the 64 sandbox tests cost 100 ms. What is actually wrong is a *sentence* — `security.md`'s
"partially implemented" lands on a reader auditing D12 as *there is a validated boundary between me
and hostile data*, and there is not. The sentence is what gets fixed.

**The disposition is a test.** `disposition.test.ts` classifies every importer of the two restricted
directories against a map of path → **reason**, so both ways of being wrong are red: a new importer
nobody decided on, and an exemption left by a file that no longer imports it. It asserts
`runtime.ts`'s crossing is type-only — the only thing standing between the grader and the bundle —
and three of its seven tests are controls. All four failure modes were run red on purpose.

❗**And one went red unprovoked**: the barrel assertion, because the docblock explaining why
`index.ts` no longer exports `sandbox/` contains the string `sandbox/`. `pages.test.ts`'s trap, and the
**fifth** time this repo has hit it — `privacy.test.ts` counts three before `pages.test.ts`, each
writing the lesson down where it bit. Reading stripped is now the default rather than the remedy.

**Also closed here: `ROADMAP.md` §7 item 1, `djf`.** Measured — it appears nowhere in `apps/` or
`packages/` and never has. §4.3's leak stands (the node is created lazily and never removed), but
the reason not to offer it is smaller: **under P9 there is one orbit per track**, so `djf`'s bus is
one track, and the "only genuinely shared filter" is not shared. Over the `lpf` a track already has
it adds a coarser, non-removable second filter on the same sum. Not offered.

**Related:** D12 (why the sandbox has no premise), D20/D21 (the other two boundaries in this repo
that are a directory plus a scan rather than a `package.json`), D9 (the game the grader was written
for).


## Open — recording your own sound, and the promise it would falsify, 2026-08-28

Briefed in `docs/RECORD.md`, **no code**. Recorded here because three of the four are decisions
rather than engineering, and one of them is ours rather than the pilot organisation's.

1. 🛑 **Do we withdraw `About.tsx`'s no-chat sentence, or keep voice off the shelf?** ⬜ **Open, and
   it is OURS.** The app tells every visitor *"there is no chat, and that is deliberate … the only
   thing you can send another person here is music"*, and `CLAUDE.md` carries the same as what makes
   the school case safe rather than merely unaddressed. A microphone plus a shelf the whole class can
   open is user-to-user audio delivery: D33 narrowed *editing*, not listening. **Either the feature
   keeps that sentence true or the sentence goes first** — the order is the difference between a
   decision and a defect, and it is the same shape as D24 and as `privacy.html`'s *published*
   visibility. `RECORD.md` §4.1.
2. **May a school store children's voices on our relay?** ⬜ **Open, and NOT ours** — `RECORD.md`
   §4.2. It decides whether the relay switch in §5 item 5 is ever turned on, and it is asked of a
   deployment where `CIMBALOOP_ANONYMOUS_ONLY=1` means there is no account to attach a consent to.
   Related: `COLLABORATIVE-SEQUENCER.md` §14 item 6, which should be answered for **voice** before
   it is answered for publishing.
3. **Does the loop keep playing while you record?** ⬜ Open. P1 says the music never stops; a
   microphone on a classroom laptop hears the speakers. `RECORD.md` §3.1 — a question about feel,
   so it wants a person and a laptop rather than a paragraph.
4. **What is the byte budget?** ⬜ Open. 2 MiB is the hard ceiling (`MAX_BODY`); the useful number is
   smaller and prices the relay's disk rather than only the song — see below.

**Measured while briefing it, and it moved the recommendation** (`RECORD.md` §2.1.1, §3.4):

- **An event carries a whole entity (D18), so any field that grows is written again on every
  gesture.** `events.ts:124` diffs tracks by reference identity, and nothing ever deletes a
  `project_event` row — `prune` drops the in-memory `seen` map, and the only `DELETE` reaching events
  is the `project_head` cascade. ✅ **Measured**, `npm run bench`'s `tail` phase, added the same day:
  a mix event is **257 B and flat in the size of the song** at every shape, because it is priced by
  the entity rather than by the change — and it is currently *smaller* than a paint's 309 B, which is
  why nobody had cause to notice that one of them can grow. A 40 kB recording takes it to ~40 kB:
  **~160× on the payload, ~68× on the row**, and `DRAG_MS = 100` makes a slider drag ~400 kB/s into a
  table that only grows. The fix is an entity of its own — a `sounds` map on `Song` with its own
  event kind — not a smaller recording. ❗The bench phase found the mechanism **twice**: its first
  version cycled the gain and the track on the same modulus, so every repeat was a correct
  `no_effect` and the reading came back as **1 byte per command** — plausible, small, and entirely
  wrong. It now counts and prints what the authority accepted.
- **The checkpoint rewrites the whole document once a second**, so eight recordings make a room
  ~350 kB/s against `LOAD.md` §4's 31 kB/s, three times the row §2 already flags as *"a measurement
  of the disk"*. §5's *"~600 concurrent editors"* does not survive. **This one is not fixed by the
  entity separation** and is the honest argument for the beside-the-document option D-numbered
  nowhere yet.
- **`mint.ts` limits creation and deliberately not writes**, and the reasoning is sound *because a
  document is text somebody typed*. A recording removes the premise: 2 MiB per `PUT` at any rate with
  no storage bound in `db.ts`, and a socket ceiling of 256 kB chosen under a comment reading *"a few
  kilobytes"*. ❗Thirty enthusiastic pupils reach the same arithmetic as a script, so **the budget is
  the capacity plan, not a hardening pass**, and it has to be true on the relay.

**Related:** D18 (why an event carries a whole entity), D28 (one relay is one shelf), D33 (what a
link buys), D32/§9.1 of `TEACHER.md` (the freeze is the only lever, so no moderation layer exists),
D24 and `ROADMAP.md` §7 item 3 (a published page promising what nothing implements — twice already).
