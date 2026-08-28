# `packages/loopgraph`, and what it is for

**The disposition. `ROADMAP.md` §7 item 5, open since 2026-08-05:** *"It is the only code
`CLAUDE.md` calls 'the only code with a future', written for a game the product brief supersedes.
`equiv/` grades player input against a target; nothing in R0–R5 needs that. Decide what it is for,
or decide it is dormant."*

**Answered 2026-08-28, and the item's own framing is what the measurement falsifies.** It offers two
answers — *for something*, or *dormant* — and the package needs three, because three different
things live in it and they have nothing to do with each other. One is the product's spine, one is a
standing obligation, and one is an archive of a mechanism a decision removed the need for.

---

## 1 · What is in it, measured

3 704 lines of source and 1 307 of test, 161 tests, nine test files, all green
(`npx vitest run packages/loopgraph`, 2026-08-28). ❗**The first numbers written here counted the
tree without `disposition.test.ts` and `index.ts`’s rewrite — the two things the same commit
added.** Re-measured 2026-08-28 after a sweep of this file’s own claims; the only figure that
moved a conclusion is the one in §1.2. Importer counts are **files outside the
package**, over `apps/`, `packages/`, `spikes/` and `tools/`.

| Module | Source | Tests in the package | Importing files | In the deployed bundle |
|---|---:|---:|---:|---|
| `ir.ts` | 94 | — | 18 | **yes** |
| `build.ts` | 83 | 7¹ | 14 | **yes** |
| `eval.ts` | 472 | 7¹ | 22 | **yes** |
| `validate.ts` | 353 | 15 | 4 | **yes** |
| `rational.ts` | 160 | 11 | 7 | **yes** |
| `period.ts` | 727 | 33 | 3 | **yes** |
| `equiv/` (5 files) | 1 191 | 24 | 4, one of them a **type** | **no**, measured |
| `sandbox/` (3 files) | 601 | 64 | **1**, a spike test | **no**, measured |
| `index.ts` — the barrel | 23 | — | **0** | no |

¹ `emit-mini.test.ts` is the package's only test of `eval.ts`, and it tests one function of it.

**The eight files that ship** — reachable from `apps/prototype/index.html`, the deployed site's only
module entry — are `engine.ts`, `runtime.ts`, `loop/App.tsx`, `loop/Editor.tsx`, `loop/midi.ts`,
`loop/sync.ts` and `sequencer-model`'s `model.ts` and `song.ts`. **Six more are the game**:
`game.ts`, `level.ts`, `tiles.ts` and `board/`'s three components, and since 2026-08-28 `board.html`
is not a build input (`DEPLOY.md` §9.2, `pages.test.ts`), so **none of them is on the deployed
site**.

### 1.1 The bundle contains no `equiv/` and no `sandbox/`, and that is measured rather than argued

`npm run build`, then grep the two emitted chunks for a literal unique to each module:
`differs`, `equivVersion`, `filterSource`, `DENIED`, `elapsedMs`, `runtimeVersions`, `hapCount` —
**zero hits, all seven, both chunks**.

❗**With the control, because a grep that finds nothing is the same output as a grep that looked
nowhere.** `not in the vocabulary` (`eval.ts:88`) and `skip query` are each found once in
`index-*.js`. The scan can see the package; it does not see those two directories.

The mechanism is unremarkable and worth stating anyway: the single crossing from the product into
`equiv/` is `runtime.ts:38`, `import type { Clock }`, and a type is erased before a bundler sees it.

### 1.2 Two-fifths of the package's tests cover the part with no consumer

`sandbox/` is **16 %** of the source and **40 %** of the tests — 64 of 161. `eval.ts`, D12's
keystone and the file the whole security argument rests on, has **seven** tests here, all of them
about `emitMini`; its real coverage is `apps/prototype`'s `model.test.ts`, `song.test.ts`,
`rebuild.test.ts` and `spikes/a-headless/07-eval-differential.test.ts`.

That is not a defect — it is `sequencer-model`'s rule again (*"every test of this code lives in
`apps/prototype`"*, its `README.md`), and for the same reason: what `eval.ts` means is only visible
with a real engine on the other side, which the package deliberately cannot import. **But it means
the package's own test count says nothing about which of its code is load-bearing**, and reading it
the other way round is how you get "the only code with a future".

### 1.3 The barrel has no importer, and it advertises the archive

`index.ts` re-exports `protocol`, `filter` and `signals` alongside the spine. **Nothing imports it**
— not one `from '@cimbaloop/loopgraph'` in the tree; every consumer names a subpath. So the
package's advertised surface, the `.` entry in its `exports` map, is read by nobody and offers a
sandbox to whoever reads it first.

Its docblock is stale in the other direction too: *"`import`, `emit`, `mini` and `vocab` are Phase
1."* `emitMini` shipped inside `eval.ts`; the vocabulary is `eval.ts`'s `vocabulary()`, not a
`vocab.ts` — a file `CLAUDE.md` and `DECISIONS.md` both still name, and which has never existed.

---

## 2 · The three things

### 2.1 The spine — `ir` `build` `eval` `validate` `rational` `period`

**This is the product's execution format and there is no question about it.** D12: source text never
reaches `eval`, `new Function`, the transpiler or a `<script>`; `evalDoc` calls `validate.ts`
unconditionally; the vocabulary is a `Map` with no prototype chain. Every song this app plays is
built by this code, and `period()` is what `sync.ts` asks how long a document is.

It was written for the game and it is not the game's. Nothing needs deciding here except to stop
calling it a thing with a *future*: 1 889 lines of it are what runs when anybody presses play.

### 2.2 `equiv/` — an obligation, not a feature

`score()` grades a player's attempt against a target, and the product has no player. It is used by
`game.ts`, by `revalidate.test.ts` and by `spikes/a-headless/08-equiv-vectors.test.ts`.

**It is retained, and the reason is a standing obligation rather than a plan.** `equiv.md` §8: the
whitelist grows only at a major bump, *and only accompanied by a re-run over every curated level
reporting which levels' known-good answers changed `matchPct`*. `revalidate.test.ts` **is** that
re-run and it executes on every `npm test`. Delete the grader and the obligation is discharged by
remembering to, which is what §8 exists to prevent; delete the levels and the re-run has nothing to
run over.

❗**So the game's code is not kept out of sentiment, and this is the second time that has needed
saying** — `pages.test.ts` says it about `board.html` in the same words. What is worth adding is the
bound: **the grader may not enter the product path.** It has not, and the only thing standing
between the two today is that `runtime.ts` happens to have written `import type`.

### 2.3 `sandbox/` — an archive of a boundary that was never crossed

`specs/security.md` §5.4/§5.5's message protocol, §7's limit table and rate limiter, §8's live-state
deny-list and the static source filter. **D12 removed the premise**: we do not execute untrusted
JavaScript, so there is no sandbox for a parent to validate messages from.

Three files, three different fates on the evidence:

- **`filter.ts` and `signals.ts` have a live job that is not the sandbox's.** Corpus triage —
  *which of these 529 vendored patterns reaches for the network, the DOM, live input* — is a
  curation question (P7, D10), and `spikes/c-parsing/04-corpus-filter.test.ts` runs it: 491 allow,
  1 flag, 37 deny, zero live-state findings in 529 official patterns. `filter.ts`'s own header
  spends nine lines saying it is **not** the boundary. It stays, and it is not dormant.
- **`protocol.ts` has no consumer at all.** 278 lines and 31 tests, imported by its own test file
  and by nothing else — ~~and by a barrel nobody reads~~, which §4 of this document removed when
  it rewrote `index.ts`, so the sentence outlived its own fix by one section. It is the parent side of a conversation with a sandbox that does not
  exist and is not planned.

🛑 **The hazard is not the lines, it is the reading.** `security.md`'s header opens *"partially
implemented — what is now code and tested: `protocol.ts` …"*, which is true and lands, on a reader
auditing D12, as *there is a validated boundary between me and hostile data*. There is not. That is
this repo's own recurring shape — **a guard that is not on the path traffic takes** — with the
unusual twist that here it is correct for the guard to be off the path, and only the sentence is
wrong.

---

## 3 · The decision

**LoopGraph is the execution format. `equiv/` is an obligation and `sandbox/` is an archive, and
both are held where they are by a scan rather than by anybody's intention.**

1. **The spine is the product's and is described as such.** `CLAUDE.md`'s *"the only code with a
   future"* is struck. It is the code with a present, and the sentence has been misleading since R3
   took the tree.
2. **`equiv/` stays, for `equiv.md` §8 and for nothing else**, and the bound is written down: no
   file on the deployed path may import it as a value. The one crossing is a type and stays a type.
3. **`sandbox/` stays too, and `protocol.ts` is not deleted.** Deleting is the one move that cannot
   be undone by reading, and it buys 425 lines nobody is paying for — the bundle carries none of it
   (§1.1), its 64 tests cost 100 ms, and the design it renders is `security.md`'s, so the
   spec would survive the deletion and the *rendering* would not. What is actually wrong is a
   sentence, and a sentence is what gets fixed.
4. **The barrel stops advertising the archive.** `index.ts` re-exports the spine and `equiv`; the
   sandbox is reachable by its subpath, which is how its one consumer already reaches it.
5. **The disposition is a test.** `disposition.test.ts` classifies every importer of `equiv/` and
   `sandbox/` in the tree against a named list with a reason beside each, so both ways of being
   wrong are red: a new importer nobody decided on, and a stale exemption for an importer that no
   longer exists. It asserts `runtime.ts`'s crossing is type-only, and it asserts what it read.

**What this does not decide:** whether the game is ever opened again. It is not deployed, it is not
in the roadmap, and §2.2 is the whole of why its code is here. If `equiv.md` §8's obligation is ever
retired, the grader and the levels go together and this file is where to start.

---

## 4 · What was built

- **`packages/loopgraph/src/disposition.test.ts`** — the scan, seven tests. It walks every
  `.ts`/`.tsx` in `apps/`, `packages/`, `spikes/` and `tools/` (239 files, 2026-08-28), extracts
  every `@cimbaloop/loopgraph…` specifier with whether its statement is `import type`, and checks
  the two restricted directories against `ALLOWED`, a map of path → reason. Three of the seven are
  controls, because a scan that silently reads nothing agrees with every rule you can state and a
  type-only detector that always answers `true` proves the crossing is a type without looking.
  **All four failure modes were run red before the file was kept** (§4.1).
- **`packages/loopgraph/src/index.ts`** — the sandbox re-exports removed, the Phase 1 sentence
  replaced with what the modules actually are, and a line naming this file.
- **`docs/specs/security.md`** — a status line under the title. The spec is not rewritten: §1
  already carries D12's supersession in a quoted block, and what was missing is that
  *"partially implemented"* now means *rendered, tested and unreachable*.
- **`docs/ROADMAP.md` §7** — item 5 answered here, item 1 answered in place (§5 below), item 2's
  decisions 5 and 6 marked with the answer they got on 2026-08-28.
- **`CLAUDE.md`** — the `loopgraph` row, and `vocab.ts` corrected to `eval.ts`'s `vocabulary()`
  wherever it is named as a file.

### 4.1 The controls, and the one that went red on its own

Each of the four ways to be wrong was **made to happen** and the matching test watched to fail:

| Broken on purpose | What went red |
|---|---|
| A new file in `loop/` importing `score` as a value | *nothing imports `equiv/` or `sandbox/` without a reason written down* |
| An `ALLOWED` entry for a file that does not exist | *every reason still names a file that still imports one of them* |
| `runtime.ts`'s `import type { Clock }` rewritten as `import { type Clock }` | **both** the type-only control and the deployed-path rule |

❗**And one failed without being provoked.** The barrel assertion was red on its first run, because
the docblock that explains *why* `index.ts` no longer exports `sandbox/` contains the string
`sandbox/`. It is `pages.test.ts`'s trap exactly — *"a scan of the raw text would find the
rationale and report the rule broken"* — and it is the **fifth** time this repo has hit it:
`privacy.test.ts`'s header already counts three (`css.test.ts`, `library.test.ts`, and
`privacy.html`'s own docblock) and `pages.test.ts` is the fourth. Every one of those files writes
the lesson down where it bit, and it happened again anyway, which is the argument for reading
comment-stripped **by default** rather than after being bitten. The stripper has the control `pages.test.ts` gives it: an assertion on a line it must not
have eaten.

---

## 5 · The other item on that list: `djf`

**`ROADMAP.md` §7 item 1 — *"whether `djf` is offered at all, given §4.3's leak"* — is answered no,
and the argument is shorter than the leak.**

Measured 2026-08-28: **`djf` appears nowhere in `apps/` or `packages/`.** It has never been offered,
so this closes a question rather than removing a control.

§4.3's finding stands — `getDjf` splices a worklet into the orbit's summing node, the node is
created lazily and **never removed**, and it retains the last value any event gave it, so a track
that sends `djf` intermittently leaves its bus filtered. But the reason not to offer it is now
simpler than that:

❗**Under P9 there is one orbit per track, so `djf`'s "bus" is one track.** §4.3 describes it as
*"the only genuinely shared filter reachable without changing routing"*, and shared is exactly what
it cannot be here: `Track.orbit` is assigned at creation, one per track, because P9 requires it.
What `djf` would add over the `lpf` a track already has — a `Filter` with resonance and an
envelope, plus an independent `hpf` — is **a second, coarser, non-removable filter on the same
sum**, spelled as a `0..1` knob whose bypass is `0.5`.

**Decided: not offered, and §4.3 is kept as the record of why the obvious mixer control is a
trap.** If per-track orbits are ever abandoned — which P9 forbids for a measured reason — this
becomes a live question again and the leak is the first thing to re-read.
