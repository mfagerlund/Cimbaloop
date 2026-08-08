# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Repository state

**Phase 0 is COMPLETE. The exit criterion — a playtest with someone who is not us — passed
2026-08-04, and the verdict was that it works well.** `PLAN.md`'s phase numbering is history; the
build order is `docs/ROADMAP.md`, R0–R5.

**R0 is SIGNED OFF (2026-08-05)** — the browser soak, its cache control, a positive control that
proves the monitor, and a song-editor playtest that works out.

**R1 is BUILT (2026-08-05) and awaiting its countersign** — the editor keeps a **library** of songs,
not one song. `Song` carries `projectId`/`createdAt`/`updatedAt` at `SCHEMA_VERSION = 2`, minted by
`readSong` when absent so the v1 migration is the door every song already comes through. `library.ts`
is the async `ProjectStore` (D14) with a map adapter, `idb.ts` the IndexedDB one, and the contract
suite runs unchanged against both — the server implements the same five methods at R4. The
countersign is a *human* gate (6–8 people, two sessions a week apart) and is the one thing left.

**R2 is SIGNED OFF (2026-08-07)** — the mixer, narrowly. A track carries a **`Filter`** (a number, a
`Sweep` of `{shape, from, to, slow}` emitting `sine.range(300, 4000).slow(8)`, or off) for **both**
`lpf` and `hpf`, plus `resonance`, `lpenv`, `lpattack`, `room` and `delay`. The decisions it was
there to make are made: **D15** one authority per track, so a swept track has no per-step `lpf` and
the step panel declines *visibly* while keeping the overrides for when the sweep goes; **D16** the
effect schema is **values on tracks**, no ids and no registry, at `SCHEMA_VERSION` **2**; **D17** the
price of an `equiv` whitelist add, paid once for `lpattack` (1.0.0 → 2.0.0) and not again for `hpf`.
Per-cell `room`/`delay` is refused by a test that names §4.2. No routing graph was built. §4.6.1
item 4, the per-step lane, is last or never — the countersign says the sweep works in the hand, not
that the lane was compared against it.

**R4's relay is BUILT (2026-08-07), and it works in the hand** — driven live from two separate
browsers, playback running on one while the other edits, *"my changes make it through without any
delay"*. That configuration is the interesting one: an arriving event is a `setSong`, i.e. an
`evalDoc` on the thread the cyclist wakes on, so a remote edit is a **scheduler** question before it
is a transport one, and it held. R3's countersign is still open and the gap is now **two people**
rather than two browsers — one person driving both sides cannot answer "is this faster than working
alone", which is the question R3 exists to falsify. `apps/server/` is one process, one SQLite file (`node:sqlite`, **synchronous**, which is
what keeps `decide → persist → broadcast` uninterruptible and why the accepted bound is one process —
`server_lock` now **enforces** that bound rather than stating it),
R3's `ProjectAuthority` per room, the HTTP library API and a Socket.IO relay. On the client
`session.ts` and `transport.ts` hold the rules, `useSong.ts` is the seam — **offline the document is
`useHistory`, online it is `replica.visible`**, and nothing downstream knows which. Verified in two
real browsers: join, peer count, an edit crossing each way, a project the server had never seen
adopted and rejoined, undo enabled per actor. ❗**What was built first was R4's second half plus R5's
transport**; R4's own first half followed on 2026-08-08 — anonymous identity, ownership and the
permission matrix, export, the restore drill and the writer lock. **What is still missing is
accounts**: `CIMBALOOP_TOKEN` remains one shared secret at the perimeter answering only *may you talk
to this server*, and the matrix sits behind it keyed on a derived anonymous `actor_id`. Three of R4's
four signoff boxes are now ticked; the fourth asks two *accounts* to share a private project and is
blocked on the named half of identity. Read `docs/R4-FINDINGS.md` and `apps/server/README.md`.

**R4.5 is BUILT (2026-08-08)** — all three items: the command in the log with `chronicle.ts` reading
it back, the peer-edit flash, and the sync button (`±2 ms` in a browser against the real relay). Of
its five signoff boxes one is ticked and four are human: a remote edit *noticed* by somebody not
expecting one, the peer-fed soak **run** (the harness is built, the run needs a person at a browser),
two instances synced on two real *machines*, and the countersign on a call.

**S3 — the named half of identity — is BUILT (2026-08-08), and untested against real Google.** A
Google ID token is spent **once** at `POST /api/signin` for a session secret of ours, because an ID
token lives about an hour and presented as the credential it is a hard sign-out mid-session on a
socket that then reconnects into a refusal loop. `google.ts` verifies (signature, `aud`, `iss`,
`exp`, and `alg` against an allow-list rather than read from the token) and derives `u…` from `sub`
under its own domain label; **the raw subject is never stored**. `session.ts` is the exchange,
`session` the table — and it holds a *hash* of the secret, so a backup is records rather than working
credentials. Both credential formats ride the **same slot** and are told apart by shape. On the
client `signin.ts` is the single reading (`credential()`), `useAccount.ts` makes it **state** so
signing in re-opens the socket by being a render, and `SignIn.tsx` is the button — which takes its
client id from `/api/me`, so the id the browser offers under and the id the server checks `aud`
against cannot drift. Set `CIMBALOOP_GOOGLE_CLIENT_ID`; unset is a real mode (S9's classroom switch)
and the boot banner says which. ❗**The privacy page changed with it and is not deployed** — read
`DEPLOY.md` §7.6, which says deploy the page *before* setting the client id.

**R3 is BUILT (2026-08-07).** Every gesture is a serialisable
command — `SongCommand`, 36 variants — and the whole path exists: `commands.ts` (`applyCommand`),
`events.ts` (`diff`/`evolve`/`invert`/`matches`), `authority.ts` (`decide`, `ProjectAuthority`),
`replica.ts` (optimistic `confirmed`/`pending`/`visible`). **`decide` is apply-then-diff**, so there
is no per-command event authoring and no list of touched fields to keep complete; **an event carries
a whole entity**, which is what makes `evolve` an assignment and what lets `invert` read an undo off
the previous document. Commands are intent, events are resolved, and `pending` holds *commands* so a
rebase re-decides rather than replaying a stale preview. `collab.test.ts` runs §11's ten scenarios
plus undo with **no timers**, comparing five documents by haps plus `cps` plus layer
id/name/orbit/mute. The countersign needs two browsers and a relay; the transport is deliberately
unimplemented (spec §11), so it moves to R4. Read `docs/R3-FINDINGS.md` before touching any of it.

**The loop editor now does pitched rows as well as drums** (2026-08-04). A row carries `pitched`,
and a cell is then a list of **scale degrees** rather than a hit: same click/drag, same wheel (pitch
instead of hit-count), same digits, plus ties and chords. Voices are superdough's six oscillators
and a curated melodic slice of the pack. Degrees rather than note names, so a wrong note is
unreachable by any gesture (P3 in the model, not the UI) and the key transposes the whole loop at
once. Measured justification, from the vendored corpus: **24 of 31 real tunes use `note(`, 17 use
`.scale()`, 12 use a built-in waveform — and 0 use a `gm_` soundfont**, so soundfonts are a docs
feature; chords/voicings were the next real gap at 8 of 31 and are now in.
❗**That waveform count read 17 until 2026-08-06 and 17 was a sum, not a union.** `sawtooth` is in 10
tunes, `square` in 4 and `triangle` in 3, and 10+4+3 double-counts every tune that uses two —
`waa2` spells both inside one mini string, `.s("sawtooth square".fast(2))`, so it cannot be
eyeballed either. `tools/ingest/sound-census.mjs` computes the union and
`apps/prototype/src/loop/census.test.ts` pins it. Generalisation for anything counted per name: **a
union is not a sum**, and a per-name table invites the addition.

**The editor edits a SONG, not a loop** (2026-08-05). `docs/SONG-MODEL.md` is the brief and all five
of its stages are built. Fixed **tracks** (what the sound *is*), per-track **parts** (what it
plays), **sections** that pick one part per track, and an ordered list of **occurrences** — a repeat
is a second occurrence with its own id, never a `repeats: 2`. `resolve(song, sectionId)` hands the
grid today's `Loop`, and `editRow` lifts any `Loop → Loop` verb from `model.ts` onto the current
section's part, which is the entire reason the grid, the roll, the panels and their tests carried
over untouched. Two documents, not a switcher: `sectionDoc` loops what you are editing, `songDoc`
emits one `arrange` layer per track with every entry `ribbon(0, bars)`. **Orbit is now a field on
`Track`**, assigned at creation and never from array position — reordering is a reading order, not a
routing change. Open decisions 1, 2, 4, 9 and 10 are closed by what was built; 3 (structural edits
mid-play re-map absolute time) is the one that is now *reachable*.

**A pitched row expands into a piano roll** (`Roll.tsx`, ▸ in the row head) — a *transposed
rendering of the same cells*, no roll state and nothing to keep in sync. It exists for the three
things the compact row genuinely cannot do: show contour, show a chord (a cell is 1.85rem and
`0·2·4` does not fit), and give a tie an end you can drag. Expanded/collapsed is component state,
deliberately **not** part of `Loop` — it is a property of this session's attention, not of the
music, and does not belong in a preset or in a shared URL.

Git: `mfagerlund/Cimbaloop`, **private**, `main`. Initialised 2026-08-04, one commit for all of
Phase 0. Private is not incidental — the scope guardrail below (do not show this to the Strudel
community during the PoC) is what it enforces, and the vendored `corpus/` makes it load-bearing.

```
npm install                          # npm workspaces: packages/*, apps/*, spikes
npm test                             # vitest, whole workspace (~1 861 as of 2026-08-08)
npm run typecheck                    # tsc --noEmit over everything
npm run check                        # typecheck + test
npx vitest run packages/loopgraph    # one package
npx vitest run spikes/a-headless/04-period-semantics.test.ts   # one file
npx vitest run -t 'slowcat'          # one test by name
npm run spike:browser                # Vite dev server for the browser spikes (B, D, S1)
npm run prototype                    # the vertical prototype — needs a human with headphones

node tools/ingest/extract-corpus.mjs <strudel-checkout>   # regenerate corpus/ (text only)
node tools/ingest/period-histogram.mjs                    # ~1 min, EXECUTES the corpus
node tools/ingest/sound-census.mjs                        # → corpus/sound-census.json, text only
```

| Path | What |
|---|---|
| `docs/ROADMAP.md` | **The agreed build order, R0–R5, with a signoff per phase. Start here.** §4 is the measured brief on what a "mixer" can be in this engine; §6 is the end-to-end contract every command owes. **R4.5** was added 2026-08-07 — history in the log, visible remote edits, a clock-sync button — deliberately ahead of R4's accounts, since none of it needs identity |
| `docs/ROADMAP-HISTORY.md` | The signoff records for R0–R3: what each phase established, what it cost, who countersigned. Split out 2026-08-07 so `ROADMAP.md` is a build order rather than an archive. ❗§4 and §6 stayed in `ROADMAP.md` at their existing numbers, because ~20 source files cite them by section |
| `docs/COLLABORATIVE-SEQUENCER.md` | The product direction — a shared live sequencer, not a game. Its §12 phases are superseded as an *order* by `ROADMAP.md` and remain the record of what each contains |
| `docs/PLAN.md` | The game's phased build plan. The long one, and now history: the record of how LoopGraph and the sequencer arrived here |
| `docs/R3-FINDINGS.md` | **R3's write-up** — the gap recounted, the three findings, what was measured, what was tried and rejected, and the five things R3 did not settle |
| `docs/R4-FINDINGS.md` | **R4's write-up** — what the relay cost, where it left the spec (§11's `connect()` was a guess and wrong), what was rejected, the one defect only a browser could find, and the six things R4 did not settle |
| `docs/LOAD.md` | **What the relay costs, measured** — per-command cost, capacity, the bounds that are not CPU, and the three ways the benchmark measured itself before it measured the server. Reproduce with `npm run bench` (`apps/server/bench.mts`) |
| `apps/server/` | The relay. `db.ts` is the schema (`project_head` = the materialised document **as of its own `sequence`**, a checkpoint written about once a second; `project_event` = the tail, and the durable record; `server_lock` = the writer lock, one row, plus the `fence`), `room.ts` one authority per open project plus `checkpoint` and `prune` (`RELEARN` rows on reopen, `REMEMBER_MS` of residency while live), `wire.ts` the envelope check, `io.ts` the socket, `http.ts` the library API, `core.ts` the **only** file naming `@cimbaloop/sequencer-model`, `actor.ts` R4's identity (a secret in, an actor id out, no table), `access.ts` R4's **permission matrix** — a literal table, no database or request in it, called by both doors — `backup.ts` (`VACUUM INTO`, read-only against the source) with `restore.test.ts`, the restore drill that runs on every `npm test`, and `lock.test.ts`, which is what makes "one process" a rule rather than a request. `README.md` covers running, configuring and deploying it |
| `docs/DECISIONS.md` | Settled (D1–D21), Verified (Strudel facts), Measured, Open. **Append-only** |
| `docs/specs/{equiv,period,security}.md` | The three pinned specs |
| `docs/GLOSSARY.md` | Terms used precisely |
| `packages/loopgraph/src/` | `ir.ts` `build.ts` `rational.ts` `period.ts` `eval.ts` `validate.ts` `equiv/` `sandbox/` — the only code with a future. `eval.ts` is D12's keystone; `equiv/` is the one relation that does all four jobs below |
| `spikes/a-headless/` | Spike A + the period differential tests + `07-eval-differential.test.ts` (D12's evidence) + `08-equiv-vectors.test.ts` (`equiv.md` §10 against the real engine). `FINDINGS.md` is the write-up |
| `spikes/c-parsing/` | Spike C. `FINDINGS.md` likewise |
| `spikes/{b-hotswap,d-orbits,s1-kill}/` | Browser spikes — **run 2026-08-03**, all three answered. `spikes/BROWSER-FINDINGS.md` |
| `corpus/` | The vendored Strudel corpus + `manifest.json`, `filter-report.json`, `period-histogram.json`, `sound-census.json`. **Generated** — read `corpus/README.md`, never hand-edit |
| `apps/prototype/` | The editor, and Phase 0's vertical prototype under it. `runtime.ts` is the only file that imports Strudel and **is** the vocabulary — D21 puts it in the host, and Phase 1's `vocab.ts` was never built; `engine.ts` is the IR hot-swap; `tiles.ts` is the board's model — every edit is a pure `Chain → Chain`, so `tiles.test.ts` tests the board without a browser; `board/` is React (Option A). `level.test.ts` runs P3's winnability gate headlessly |
| `packages/sequencer-model/src/` | **The edit core, D21's package (2026-08-08).** What a song *is*, what an edit *means*, how two people's edits reconcile — no audio, no React, no browser, no network. `model.ts` is the loop (rows in, `Doc` out); `song.ts` the song (`Track`/`Part`/`Section`/`Occurrence`, `resolve`, `editRow`, `sectionDoc`/`songDoc`, `checkSong`); `commands.ts`/`events.ts`/`authority.ts`/`replica.ts` R3's protocol; `storage.ts` the one door a stored song comes through; `bundle.ts` many songs in one file, every one of them still coming through that door; `library.ts` R1's `ProjectStore` (D14) plus `store-contract.ts`; `samples.ts`/`instruments.ts`/`sample-pack.ts`/`euclid.ts` the vocabulary a row can name. **A row is `pitched` or not**, and that one flag decides whether a cell is a hit or a scale degree. `Filter`/`Sweep`/`filterKey`/`shapeAt` are R2's moving low-pass (D15). ❗**Every test of this code lives in `apps/prototype` except `boundary.test.ts`** — read the package `README.md` before wondering why |
| `packages/sequencer-model/src/boundary.test.ts` | The one rule: **it links no audio engine** (AGPL §13). Enumerates every file in the package and rejects any import outside it but `@cimbaloop/loopgraph`, then spawns a real `node` to prove the graph loads without one. ❗A `package.json` cannot enforce this — npm hoists, so `@strudel/core` resolves from inside `packages/loopgraph`, which does not depend on it |
| `apps/prototype/src/loop/` | The loop editor — the surface that replaced the board after the playtest. Since D21 this is the **host**: React components, the browser adapter (`idb.ts`), the hooks, and every test of the model except the boundary one. `presets.ts` is content the app offers |
| `apps/prototype/src/loop/session.ts` | R4's client. `transport.ts` is Socket.IO (`onOpen` + `join`, because **joining recurs** on every reconnection), `session.ts` the replica driver, `useCollab.ts`/`useSong.ts` the React seam, `Room.tsx` the readout, `config.ts` whether there is a server at all, `httpStore.ts` a fourth `ProjectStore`. R4.5 adds `presence.ts` (whose edit just landed, and in what colour), `sync.ts` (shared phase) and `chronicle.ts` (a stored command → a sentence, or a stated absence; `History.tsx` is the panel behind **log**). `identity.ts` is R4's anonymous identity — a 128-bit secret per tab per origin, and **nothing else**: the id is derived on the server (`apps/server/src/actor.ts`) and arrives on the join ack, and the display name is `presence.ts`'s `assignedName`, a pure function of the id |
| `apps/prototype/src/loop/library.test.ts` | R1's library, tested — one contract suite over **both** browser adapters under `fake-indexeddb`, and the source scan proving `readSong` is the only door. ❗That scan reads **both** roots since D21; it went green on the move while covering nothing, which is why it now asserts what it scanned |
| `apps/prototype/src/soak/` | `ROADMAP.md` R0's browser soak — `npm run soak`. Mounts the **real editor** and drives its real markup for a stated duration, counting `skip query: too late`. `workload.ts` splits the pure schedule from the DOM driving; the cache toggle is the control run, which is **expected to fail**. R4.5 box 3 adds `peer.mts` (`npm run soak:peer` — a **separate node process**, since two tabs share the thread under test) and `peers.ts`, which counts `.row__flash` mounts so a run *claiming* a peer that received nothing is void |
| `tools/ingest/` | `extract-corpus.mjs` (text only), `period-histogram.mjs` (executes patterns, hardened child), `strudel-node-resolver.mjs`, `extract-samples.mjs` (→ `sample-pack.ts`), `sound-census.mjs` (→ `sound-census.json`, what the corpus actually *plays*; tunes and docs counted apart) |

**Read the three `FINDINGS.md` files before touching the specs.** Spikes A, C and the browser
spikes each falsified something the specs asserted, and the corrections are recorded there first.

**Phase 0's last item, the vertical prototype, is built** — `apps/prototype/`, spine first (audio,
IR hot-swap, live scoring, the ghost, five authored levels through P3's winnability gate) then
Option A's board (lanes as layers 1:1 with orbits, chains left to right, palette docked under the
hole). `npm run prototype`. **It has been playtested by someone who is not us (2026-08-04) and it
works** — that was the actual Phase 0 exit criterion, the one no amount of green tests substitutes
for, and it is now met. ❗The *observations* from that session were never written down and are
**declared lost** (2026-08-05) — nobody remembered them when asked. The **2026-08-05 song-editor
playtest** is Phase 3's brief in their place (`DECISIONS.md`, Measured). Rule that follows: **a
playtest's write-up is part of the playtest**, or a signoff box ends up pointing at a memory.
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
execution format and `Opaque` is a rejection** · **D20 the edit core does not link Strudel, and that
is a licence boundary rather than a preference** · **D21 the vocabulary belongs to the HOST, and the
boundary is a directory with a scan on it rather than a `package.json`.**

## What this is

A game that teaches loop-building: a real community [Strudel](https://strudel.cc) pattern plays
with one layer surgically removed, and the player rebuilds the missing layer from a palette of
operator tiles while the music keeps running. Three artefacts in dependency order — **LoopGraph**
(the IR: Strudel source ↔ editable graph), **Studio** (visual editor built on it, doubles as the
level-curation tool), **Game** (Phases 1→3→4→5).

❗**`apps/studio/` and `apps/game/` were the planned layout and were never built.** The prototype's
board is as far as the game got, and the sequencer took the tree instead: `packages/loopgraph/`,
`packages/sequencer-model/`, `apps/prototype/`, `apps/server/`, `corpus/`, `spikes/`, `tools/ingest`.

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

- **🛑 `el.value = x` DOES NOT DRIVE A REACT INPUT — the event is dispatched and then discarded, and
  the harness reports a hit.** The R0 soak's drag, the one gesture the whole soak exists to apply,
  did `slider.value = v; dispatchEvent(new Event('input'))` sixty times a cycle for two minutes and
  React heard none of it. `initInput` calls `track(element)` on **every** input it mounts, and
  `trackValueOnNode` replaces the node's own `value` property with a setter that records
  `currentValue` *as well as* forwarding to the prototype's — so after an assignment
  `updateValueIfChanged` finds `node.value === currentValue`, `getInstIfValueChanged` returns
  `undefined`, and no `onChange` is produced. The fix is to call the **prototype's** setter, which
  the node's own property shadows: `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,
  'value').set.call(el, v)`, leaving the tracker stale so React fires. Three details that decide
  whether it applies: `range` is in `supportedInputTypes`, so a slider takes the tracked path; a
  **`<select>` does not** — `change` on a select goes through `getTargetInstForChangeEvent`, which
  never consults the tracker, so a plain assignment is correct there and looks like an inconsistency
  unless it says why; and `updateValueIfChanged` *passes* an untracked node (`if (!tracker) return
  true`), which is exactly the assumption that would have made this workaround cargo, so `initInput`
  is the link to check rather than assume. All five links are pinned against the installed
  `react-dom-client.development.js` in `soak.test.ts` — the dev bundle deliberately, since
  `npm run soak` is a Vite dev server. **Generalisation: a synthetic event is only a gesture if the
  framework agrees it happened**, so anything driving a real app from outside has to be checked
  against that framework's dispatch rules — "the element was there and the event was sent" is not
  evidence, and it is what `found: true` measures. Corollary already recorded from the CSS side and
  now hit again from this one: the scan added to forbid the bad line matched the **comment
  explaining it**, so a guard against a mistake must run on a comment-stripped copy.

- **🛑 REORDERING A KEYED LIST BLURS THE CONTROL THAT DID IT — and only in one direction, which is
  the hardest possible shape to report.** React reconciles by key, so a reorder *moves* the existing
  DOM node with `insertBefore`, whose spec'd remove-then-insert steps reset the focused area to the
  body (this is the whole reason `Node.moveBefore()` exists). Which node moves is decided by React's
  `lastPlacedIndex` and it is **asymmetric**: moving a track *down* re-inserts the dragged row and
  blurs its grip, moving it *up* re-inserts the row it passed and focus survives. So the grid's ↑/↓
  reorder route worked upwards, and downwards it worked exactly once and then scrolled the page,
  because the second press went to the body and no `preventDefault` ran. The fix is to hold the
  element across the commit and re-focus it in an effect with **no dependency list** — the thing
  being waited for is *the commit*, not any value. Generalisation: **any keyboard route that
  reorders the list it lives in has to put its own focus back**, and testing it upwards proves
  nothing about downwards. `Sections.tsx`'s ←/→ on the arrangement strip is the same family.

- **🛑 A drag holds INDICES, and undo is a window listener — so the document can change under a
  gesture that pointer capture makes look exclusive.** `setPointerCapture` routes pointer events;
  it does nothing about `keydown` on `window`, so ctrl+Z is live for the whole drag. Press a track's
  grip, drag to the top, undo an earlier edit that removed a track: the measured spans still
  describe the old stack, `from` still points at the old position, the insertion line is still
  drawn — and the release computes a delta the model declines, so the line promised a move and
  nothing happened. `reorder.ts`'s `stillTheSame` ends a drag whose stack has changed, so it draws
  nothing and commits nothing. **A length check is not enough**: the case undo actually produces is
  the *same* tracks in a different order, where every stale index still points at a row and at the
  wrong one.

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

- **🛑 A COMMAND IS UNTRUSTED INPUT, AND CHECKING ITS TARGETS IS NOT CHECKING ITS RESULT.** R3's
  `decide` verified that the section, track and occurrence a command named still existed, and never
  that the document it produced was a song. Six ways through, all found by adversarial review *after*
  1 400 tests were green, all verified by running them: a forged `undo` (its `inverse` is
  client-supplied events that `evolve` applies wholesale, bypassing every verb and clamp at once),
  `section.setPart` assigning a part belonging to another track or to nothing, `track.update` writing
  `sound` or `pitched` because `Partial<TrackMix>` is erased before the wire, and unclamped
  `row.length` (`5000` → 5 000 cells; `0` → the row destroyed) and `song.setBase` (`4096`, latent
  until the next paint into a silent slot mints a 4 096-cell part). **`checkSong` on the result**
  closes four in one line and generalises to commands nobody has written; the two numbers needed
  clamps, and that split is the lesson — *a validator answers "is this a song"; it cannot answer "is
  this a number anybody meant".* This is D12 one layer out: we do not execute untrusted JavaScript,
  and we must not apply untrusted **events** either. Sharpest case: a forged track id outside
  `validate.ts`'s IDENTIFIER charset is a deterministic `InvalidDocError` on every peer's next
  `evalDoc` — it converges perfectly, and everyone in the room is equally dead.
  ❗**Property tests were structurally unable to find any of these**, because each is a *valid*
  command sequence producing an *invalid* document, which is a question they were not asking. That
  is the argument for adversarial review as a separate act, not a nicer version of more tests.
  ❗**A second review, of the fixes, found six more, and the fix rate is the real finding.** The
  worst: `MIX_FIELDS` was put on `track.update`, which has **no non-test call site**, while
  `row.update` — the door `onRow` actually sends — stayed unguarded and writes the same track fields
  through `splitRow`. *A guard belongs on the path traffic takes, and which of two commands anything
  reaches is a `grep`, not a judgement.* Also: `checkSong(next).length > 0` was a **lock-out**, since
  a document with ≥2 pre-existing problems refuses every one-command repair (compare against the
  base and reject only what the command *introduced* — `checkSong` is a *growing* validator, so
  rooms opened under a looser one must not be sealed by a tighter one). And **shape first, then
  check**: `key` was the one field `shapeSong` passed through untouched, so tightening `checkSong`
  to reject an off-list mode made saved songs *unopenable* — via `loadSong`, i.e. the autosave, i.e.
  the starter beat replacing somebody's work. **Two rounds, fourteen defects: writing a guard is
  about as error-prone as writing the thing it guards.** One of the fixes' own compile-time
  completeness checks was *inert* — `readonly (keyof T)[]` widens `(typeof X)[number]` straight back
  to `keyof T`, so `Exclude<…>` is always `never`; `as const satisfies` is the form that works — and
  only its negative control said so.

- **🛑 STRUDEL IS AGPL-3.0-OR-LATER, AND A SERVER LINKING IT IS A DIFFERENT QUESTION FROM A BROWSER
  LOADING IT.** `@strudel/core`, `/mini`, `/tonal`, `/webaudio` and `superdough` all are — checked
  against the installed `package.json` files, not assumed. D6 parks *licensing* for the PoC and that
  covers what the browser already ships; it does not cover **AGPL §13**, the network clause, which
  did not exist as a question until R4 put a server in the plan. The edge that mattered was invisible
  and two hops long: `model.ts → euclid.ts → ../runtime.ts → @strudel/*`, so `song.ts`,
  `commands.ts` and therefore `decide` all linked it. Removed in R3 (see below) and now asserted by a
  **transitive** import walk from the protocol roots — the first version of that test named seven
  files and would have proved nothing about the eighth, which is exactly how `euclid.ts` hid.
  Corollary: copying from the engine is not a workaround, it is the same exposure plus the
  irreversible act the scope guardrail exists to prevent.
  ▸ **D21 (2026-08-08) made that closure a package, `packages/sequencer-model`** — so the walk
  **enumerates** a directory instead of traversing from four roots, which is what `euclid.ts` had
  hidden two hops beneath. ❗**And a `package.json` does not enforce any of it.** `packages/loopgraph`
  declares exactly `acorn` and `fraction.js`, and `require.resolve('@strudel/core')` from inside it
  returns the **root** `node_modules` copy: npm hoists, Node's resolution walks up, and a dependency
  list nothing consults constrains nothing. Measured before the claim went into the decision, which
  is the only reason D21 does not assert the opposite.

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

- **🛑 A PURE FUNCTION THAT MINTS AN ID IS NOT DETERMINISTIC, AND ANYTHING TWO PEERS BOTH RUN MUST
  BE.** Nine sites in `song.ts` mint: painting into a section where a track has no part *creates*
  one, `addTrack` creates one per section, `duplicateSection` copies every part it can see. Two
  replicas applying the same gesture produced two different documents, while every structural
  comparison in the repo reported them equal. Fixed with `Ids`/`seededIds` — a **seed carried in the
  command**, threaded through every minting verb — not with an authority-minted id returned in the
  event, and the reason is identity rather than tidiness: an authority-minted id changes what you
  just painted into the moment the acknowledgement lands, taking any selection, open panel or undo
  entry pointing at it. Guard: per command, every id in the result that was not in the base must
  contain the seed. ❗Threading it, three of the nine sites were missed on the first pass
  (`removeSection`, `unsilenceTrack`, `unsharePart`) — the same "a list of inputs to keep complete is
  a thing you can leave one off" shape, caught by the property rather than by re-reading the list.

- **❗A TS PARAMETER PROPERTY MAKES A FILE UNLOADABLE BY NODE, AND THE WHOLE IMPORT GRAPH WITH IT.**
  `constructor(readonly path: string)` is TypeScript-only *syntax*, not an erasable type, so
  `node --experimental-strip-types` refuses the file outright — and every module that imports it.
  Three instances (`events.ts`, `packages/loopgraph/src/{eval,validate}.ts`), one line each to fix,
  found only by actually running the edit core in a plain Node process. The generalisation is about
  the probe, not the syntax: **a portability claim that is only ever tested inside the bundler that
  papers over the problem is not tested at all.** `vitest.config.ts`'s alias exists precisely to make
  Strudel importable in Node, so an ordinary test would have passed for the wrong reason;
  `node-probe.mts` spawns a real process and is run *by* a test for that reason.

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

- **🛑 `.scale()` CONSUMES `n`, so `.s("moog:3")` applied before it is read as the DEGREE.**
  `@strudel/tonal`'s `scale` destructures `const { note, n, value, ...rest }` and rebuilds the hap
  as `{...rest, note}` — `n` never comes back. That is the good news and the whole reason scale
  *degrees* are safe as a grid axis: a degree can never be mistaken for a `:n` sample index. The
  bad news is the ordering. `n("0").s("moog:3").scale("C3:minor")` does **not** play degree 0 on
  `moog:3`; `s` sets `n:3`, `scale` resolves `note ?? n ?? value`, finds the *sample index*, and
  plays **degree 3 — F3 — on `moog:0`**. Two wrong things from one transposition, both silent, and
  the emitted text looks fine either way. `rowChain` emits `scale` then `s`, and
  `model.test.ts`'s "the negative control" builds the wrong order by hand and asserts the F3.
  Found by querying; no amount of reading the string would have shown it.

- **Samples are repitched from C3 by PLAYBACK RATE, not note-mapped.** `util.mjs`'s
  `getCommonSampleInfo`: `transpose = midi - 36`, `playbackRate = speed * 2^(transpose/12)`. Every
  dirt-samples bank is the array form, so one recording is stretched across the range — pitching up
  **shortens** the sample, and `speed` multiplies on top. Consequences: a melodic sample row's
  `octave` is not a transposition of the same sound, it is a different sound (which is why the
  browser previews at the row's own root, `PreviewVoice.note`); `moog:1` is `Mighty Moog C3` and so
  plays unstretched at octave 3; and a **drum** row must never acquire a `note`, or the kit
  repitches. The oscillators (`registerSynthSounds`, already called at boot) have none of this,
  which is the real argument for them being the default melodic voice.

- **🛑 A synth name has NO PACK to be checked against, and fails exactly like `rim` did.**
  `s("sawtoot")` is a well-formed hap and silence. `isRealSound('sawtooth')` is correctly `false` —
  an oscillator is not a pack entry — so `sample-pack.ts` cannot gate it and a gate loosened to let
  synths through stops checking names at all. The only authority is superdough's own
  `registerSynthSounds()`, so `samples.test.ts` **reads `node_modules/superdough/synth.mjs`** the
  same way the log deny-lists are checked. It earns its keep on a detail it was very reasonable to
  get wrong: the aliases (`saw`, `tri`, `sqr`, `sin`) are registered in a **separate pass at the
  foot of the function**, not in the loop, so skimming it concludes they do not exist. Generalise:
  **two kinds of name need two authorities**, and `isPlayableVoice = isRealSound || isSynth` is the
  shape — never one predicate widened until it stops rejecting anything.

- **A chord is a mini STACK, which is why it costs the timing nothing — and why the roll is honest.**
  `Cell.degs` is a list; several degrees emit as `[0,2,4]`, **one slot and one onset with N haps**.
  Ties, per-step controls and the polymeter all count *slots*, so a chord that had been spelled as a
  second stacked chain would have cost an orbit (P9), re-seeded any `?` (P8) and desynchronised
  every control pattern — for something that is not even polyrhythmic. The UI consequence is the
  real one: a piano roll's grammar says a column can hold several notes, so with a single `deg` per
  cell the roll would have *moved* notes rather than added them — a view that looks polyphonic and
  is not. **The model change and the view are the same feature**; shipping the roll over a
  monophonic cell would have meant rewriting its click handling later.

- **Clamp a chord as a whole, never note by note.** `[12,14]` transposed up with a per-note clamp
  becomes `[14,14]` — one note, and nothing brings the interval back on the way down. Same failure
  one level up: a per-cell clamp flattens a rising row into a held note at the ceiling,
  irreversibly. `transposeCell`/`transposeRow` compute the available room across the whole
  chord/row *before* anything moves. Generalisation: **a clamp applied inside a structure destroys
  the structure**; apply it to the transform, not to the elements.

- **A tie changes the slot count, so the per-step control patterns have to change with it.**
  `.gain("1 .5 1 1")` lines up with the sound by *position* (`appLeft`), so emitting the sound from
  merged slots (`n("0@2 ~ 3")`) and the controls from raw cells (`gain("0.2 0.5 0.9 0.4")`) moves
  every value after the first tie by one step. Audible only as the accents being subtly wrong, and
  invisible on screen. `slotsOf` is the single structure **both** trees are built from, and the
  control tree carries the same `@` weights (`gain("0.2@2 0.9 0.4")`). Same family as the
  `rev`-after-controls rule: anything that reorders or reshapes one of the two patterns is a claim
  about the other.

- **A `Row.hold` is a REQUEST; `slotsOf` resolves it.** A tie is truncated at the next lit step and
  at the row's end, recomputed every render — so painting a note into the middle of a tie cannot
  leave a stored value disagreeing with the grid, and clearing it again gives the tie back. Same
  choice `matchedSpread` makes and for the same reason: there is no stored value to go stale.

- **`argText` wrote string literals unquoted, and nothing noticed for the whole drum era.**
  `rowText`'s promise is "the source a player could have typed". Every drum op takes a number or a
  mini string, so the first string-valued op the editor ever emitted — `.scale("C3:minor")` — came
  out as `.scale(C3:minor)`, which is not valid JavaScript. Generalisation: **a formatter is only
  tested by the argument kinds that have actually occurred**, and adding a kind is where it breaks.
  ❗**It happened again from the other side, exactly as `ROADMAP.md` §4.6.1 predicted it would.** The
  filter sweep is the first argument that is a *pattern* — `.lpf(sine.range(300, 4000).slow(8))` —
  and the two wrong answers are both plausible: quote it and krill reads a step name, fall through
  the `switch` and it renders `…`, which is a readout that has quietly stopped being source. Emission
  is now `chainText`/`sourceText`/`argText`, mutually recursive, with `rowText` one call into it, so
  a chain in argument position is rendered by the same code as a chain at top level.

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

- **🛑 TWO TABS IS NOT TWO BROWSERS — THEY SHARE `localStorage`, WHICH WAS THE THING UNDER TEST.**
  R4's relay was verified in "two browsers" that were two tabs of one Chrome profile: the peer count
  went to 2, an edit crossed each way, and it proved nothing. The room is the open song's
  `projectId`; a browser with no song of its own mints a starter beat with a fresh one; two tabs of
  one profile read the *same* mirror and therefore boot the *same* id. In two genuinely separate
  browsers each joined its own room, each correctly reported **just you**, and they showed different
  music — reported within minutes of the first real attempt, and the cheap test could not have failed.
  **When a test uses one instance to stand in for two, list what that instance is holding in common
  before believing the result** — here it was the entire input to the thing being tested.
  Two consequences worth keeping apart:
  - **The fix is that the address carries the song**, `?song=<projectId>`, kept current by
    `rememberSong` (`replaceState`, never `pushState` — switching songs is not navigation, and a back
    button that rejoined every room you had visited is a worse answer to "go back" than none). The
    shelf is the second route and already worked: with a server configured the library lists the
    *server's* songs, so opening one is joining its room.
  - ❗**`config.ts` had documented the false claim in prose** — *"open the same URL in Firefox and
    Chrome and they are in the same room"* — and `Room.tsx`'s tooltip told people to *"send them this
    page's address"*. Both were written before the feature existed and both read as descriptions of
    it. **A docblock is not evidence**, and a tooltip that promises a capability is a spec somebody
    will hold you to; the tooltip is now a `copy link` button, because an affordance is the only form
    of that promise that cannot be wrong.
  Guard: `config.test.ts`, which tests `requestedSong`/`rememberSong` and then scans `App.tsx` for the
  two lines that connect them — the room seeded from the address, and the refusal to adopt a room that
  is not this browser's own song (`save` writes under `mine.projectId`, so adopting into a room
  somebody sent you writes a *different* project and rejoins the same empty one: a retry loop that
  publishes your song as a side effect and never reports that the link points at nothing). Both
  negative controls run, and the first one's regex was tightened after its control showed it matching
  across lines.

- **🛑 A FAILURE THE APP ANSWERS BY ITSELF MUST NOT ALSO BE REPORTED, AND `setError` ONLY EVER SETS.**
  R4's first boot against a server: the browser holds a song the server has never seen, joins, is told
  `missing`, writes the project, rejoins, and is live — two round trips, no user involvement, and
  `session.ts` says so in as many words (*"`'missing'` is not an error to show; it is a question with
  an obvious answer"*). `App` implemented that answer *and* pushed `collab.error` into the shared
  banner in a one-line effect, so a completely healthy first boot came up with a red **no such
  project** over it. The banner is one `useState` shared by the library, autosave, imports and the
  Strudel log, so nothing clears it on recovery and nothing could: clearing it wholesale when
  `collab.error` goes null would wipe an unrelated message. The fix is at the source — do not report
  the one fault that has a recovery path, and keep reporting `unreadable`, which retrying cannot fix.
  Three things worth carrying:
  - **The suite could not see it.** The recovery works, the document is right, the socket is live, the
    chip reads `just you`. Every assertion anyone would write about this path passes. It took opening
    the page — the first time the React layer had ever run — and it was the *only* defect that first
    run found, which is roughly the exchange rate this codebase keeps getting between a green suite
    and a browser.
  - **A write-only reporter needs a condition, not a clear.** Anything that pushes a transient
    upstream failure into a persistent surface has to decide *at the push* whether the failure is
    terminal, because by the time it is not, the message is somebody else's to erase.
  - **The chip and the banner disagreed, and the banner was the liar.** Two surfaces derived from the
    same session state at different moments — the `tieCells` lesson again, one layer out: the chip
    reads the *current* status, the banner remembers a past one.
  Guard: `library.test.ts`, "a project that does not exist yet is not reported as an error", a source
  scan on a **comment-stripped** copy (the prose above the effect names every token it looks for), and
  its negative control was run.

- **🛑 A CROSS-ORIGIN FETCH CARRYING A CUSTOM HEADER IS REFUSED BEFORE IT IS SENT, AND NODE'S `fetch`
  CANNOT SEE IT.** Reported from a running browser as *"the server is not answering — this song is
  still saved in this browser (TypeError: NetworkError…)"*, against a relay answering every one of
  those requests with a 200. `httpStore` sends `x-cimbaloop-actor` on **every** request; a custom
  header makes the request **preflighted**, and `http.ts`'s allow list read `'authorization,
  content-type'` — correct when written, never updated when R4 added the header. So the browser
  refused each request *before sending it*, `fetch` rejected with a bare `TypeError`, and `httpStore`
  classified that as `OFFLINE`. Now built from `ACTOR_HEADER`, so the constant and the allowance
  cannot drift.
  ❗**The suite was structurally blind, and the reason is the transferable part: every server test
  drives the API with Node's `fetch`, which does not implement CORS at all.** It sends the header and
  gets a 200, so the allow list affects no existing assertion — the mechanism only exists in a
  browser. A same-origin deployment never preflights either, so the *only* configuration that
  exercises it is a page on one port talking to a relay on another, which is exactly the development
  setup and exactly what no automated test runs. Same family as `el.value = x` not driving a React
  input: **a client that is not the real client does not exercise the rules the real client obeys.**
  ❗**And it read as an environment problem because half the app stayed alive.** WebSockets are *not*
  subject to CORS, so the socket connected, the room chip was healthy and peers counted correctly
  while the shelf was dead — the chip-and-banner disagreement again, one layer down, with the
  transport and the API disagreeing about whether the server exists. Guard: `cors.test.ts` asks the
  preflight question the way a browser asks it, and its third test reads the header names out of
  `httpStore`'s own builder so the *next* header fails by name. Both negative controls run.
  ❗Unrelated but found in the same hour: **port 8787 is taken on `asus2024` by another project's
  service** (`morex.cli serve`, bound to `127.0.0.1`). A `0.0.0.0` bind loses to a specific
  `127.0.0.1` bind on Windows, so the relay started, logged its banner, and every request went to the
  other process, which closed the connection without speaking HTTP. Use `PORT=8788`.

- **🛑 `score()`'s deadline is checked AFTER the work is done, so it does not bound spending — it
  discards an answer already paid for. And a target-side failure carries no reason out at all.**
  Found 2026-08-07 when `revalidate.test.ts` failed under full-suite load and passed alone:
  `straight-eight` read `expected NaN to be 100`, on `LEVELS[0]` only, at 2 514 ms against 46 ms for
  the whole file in isolation. The chain is four hops and every one is silent. `observe` runs the
  query to completion, *then* asks `now() - started > limits.deadlineMs` (250 ms under
  `SCORE_LIMITS`, §7.6) and throws the result away; `score` maps that to `targetError` with
  `matchPct: 0`; `limitDiagnostic` mints a diagnostic only for `hapCount`, and `playerFailure` is set
  only for `playerError` — so a **target** that blows the deadline produces zero diagnostics and no
  failure object, i.e. a hard 0% with nothing saying why. The test's `pct` then folded all three
  causes into `NaN`. Three things worth separating:
  - **The cost is warm-up, not the pattern.** The first score in a process pays evaluation and krill
    parsing; every later one runs warm. That is why exactly one test in the file failed, and why the
    suite had been green until `apps/server`'s three files added enough parallel load to push the
    first one past 250 ms. A budget that only ever trips on the first call is measuring the process,
    not the work.
  - **A retrospective deadline cannot do a deadline's job.** The signal-sampling loop checks *inside*
    the loop and genuinely bounds; the discrete path cannot stop a slow query it has already run. Its
    only effect is to convert a correct answer into a 0. Under P1 that means a GC pause mid-solve
    reports the player at 0%, driving the P4 ghost to full volume, with no diagnostic. Not changed
    here — `equiv.md` §1's diagnostic codes are a closed set and §7.6's budget is spec'd and
    provisional, so this is a governed change, not a fix to slip into a transport commit.
  - **A report must measure the music, not the machine.** `revalidate.test.ts` is §8's re-validation
    *report*, so it now passes `EXACT_LIMITS` — the existing "oracle, take your time" tier that
    `08-equiv-vectors.test.ts` already uses — rather than borrowing the per-keystroke budget.
    ❗`level.test.ts` and `tiles.test.ts` still score through `scoreAttempt`, which hardcodes the
    product default, so they carry the same latent flake on their own first call; left alone
    deliberately, because threading `limits` through a product signature to steady a test is the
    wrong trade until one of them actually flakes. **Generalisation: a wall-clock limit inside a pure
    function makes every test of that function a test of the machine**, and it will fail on whichever
    assertion happens to run first.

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

- **🛑 A negative margin does not "reach across" a flex `gap` — it CANCELS it, and the damage is
  downstream of the element that has it.** A tie was drawn as `margin-right: calc(-1 *
  var(--cell-gap))`, which reads as the cell extending over the gap to join the next one. Flex adds
  gap and margin, so the sum was zero: **every step after a tie sat one gap left of its column**,
  compounding per tie, on rows that happened to hold one. Precisely the failure the whole
  fixed-`--cell` layout exists to prevent, arriving through the one property that looked cosmetic.
  Worse in the roll, where lanes tie at different steps and so fell out of register with *each
  other*. The fix is an **out-of-flow** bridge — an absolutely positioned `::before` spanning the
  gap — so a tie costs the layout nothing. Note its containing block is the **padding** box, so the
  offsets must step over the 1px border too (`right: calc(-1 * var(--cell-gap) - 1px)`) or a
  hairline of row background shows through the join. Generalisation: **decoration that spans the
  space between two laid-out boxes must not be laid out**, and in this grid any property that
  changes a cell's footprint is an alignment bug, not a style.

- **🛑 Two views derived the same fact from `slotsOf` and disagreed — and a three-step note is the
  smallest thing that shows it.** The compact row asked "does a slot longer than one step *start*
  here", which is true at a run's first cell and nowhere else, so a three-step tie bridged one seam
  of its two and drew as a two-step bar plus a loose cell; the roll asked "am I in a run and not at
  its end" and drew it correctly. Neither question is the harder one — **deriving one fact twice is
  what made a disagreement possible**, and every two-step fixture in `model.test.ts` passed
  throughout, because with two steps the two questions coincide. `tieCells(row)` is now the single
  per-cell array (`start` / `covered` / `joins`) that both views render, so it is testable
  headlessly; a predicate living in a `.tsx` render is one that can only be checked by looking.
  Generalisation: **a fact about layout that two components each compute is a fact that will
  eventually differ**, and ties are where it surfaces because the compact row and the roll are the
  same array drawn two ways.

- **🛑 A melodic SAMPLE ignores the length of its note — `clip` is what makes a note last as long as
  the grid says.** `superdough/sampler.mjs:313`: with no `clip`, `loop` or `release`, the duration is
  replaced by `sliceDuration`, the sample's **own recorded length**. So a `moog` bass rings for
  seconds, the next note lands on top, and eight steps later the row is a chord — reported as
  "`moog-walk` quickly sounds like a massive chaotic moog chord". Two failures from that one line and
  **the unreported one is worse**: a tie is *inaudible* on a sample row, because a longer hap plays
  the identical sound, so every note-length gesture in the roll was editing a picture of the music.
  `rowChain` now emits `.clip(1)` on pitched **sample** rows; oscillators are exempt (`synth.mjs`
  already ends its envelope at the hap), which is exactly why this survived — synths are most of what
  a pitched row plays. Trap inside the trap: the sampler only tests `clip != null` and **ignores the
  value**, so `clip(0.5)` does not halve a sample the way `synth.mjs:131` halves an oscillator —
  never offer it as a proportion. Generalisation: **a control that is silent on one voice class and
  not another will be found by the voice you added last**, and "the emitted source looks right" says
  nothing about it — this is invisible in the text *and* in the haps.

- **🛑 Three ways to do a thing, none of them available: the note length shipped with a wheel
  gesture, a key that listened in the wrong place, and a 6px hover-revealed handle.** Reported as
  "I still don't understand how to extend or shorten a note — none of those seem to work, and
  scrolling doesn't work on a laptop", which is three separate defects with one cause: **each route
  was added next to the code that needed it, and none was checked against a device or a place the
  player actually is.** (a) shift+scroll needs hardware the target machine does not have; (b) `T`
  read `hover.current`, which **only the compact cells ever wrote** — so the documented tie key did
  nothing while the pointer was over the roll, which is exactly where the hint sends you; (c) the
  resize grip was 6px wide and drawn only on `:hover`, i.e. findable only by someone who knew. Now:
  the handle is always drawn and **answers a click as well as a drag** (`RollDrag.moved`
  distinguishes them — a press that never reached another step is a click and adds one step),
  clicking along a held note ends it there, the roll writes `hover.current`, and the wheel is
  mentioned last everywhere. Generalisation: **an affordance is only real on the device and in the
  view the player is in** — count the routes *per surface*, not per feature, and a control revealed
  on hover is not a route.

- **One press on a note, two meanings, decided on release — and that is what lets a 28×16px box hold
  both.** The roll's note body takes a *move-or-click*: dragged up or down it transposes, released
  without moving it does what clicking that box meant (remove the note, or end it there). Same shape
  as the resize handle's click-vs-drag, and the same `moved` flag. Two details that are not
  incidental: only the entered box's **degree** is read, never its step, so a diagonal drag still
  just transposes; and `moved` is set only when the degree actually *changes*, or a two-pixel
  horizontal wiggle turns "click to delete this note" into a silent no-op. What it displaced —
  dragging from a lit box used to start an **erase** sweep — was worth less than moving a note, and
  erasing one at a time is a click each. Note `moveDegree` moves **one** note of a step where
  `transposeCell` moves the whole step (clamped across the chord, per the clamp-the-structure rule):
  offering only the latter would make a chord impossible to voice by hand.

- **A gesture that silently declines is indistinguishable from a broken one.** Dragging a note's end
  over a neighbour *looked* like it was working — the pointer moved, `hold` climbed — while the bar
  stopped dead, because `slotsOf` truncates a tie at the next lit step. Reported as "dragging looks
  like it's going to work when there's a blocking note but it doesn't". The fix is `holdOverRow`,
  which **clears the way**: the edit and the resolution answer opposite directions and are not in
  conflict — dragging a note's end over a neighbour is a statement about *this note's length*, so
  the neighbour goes; painting a note into an existing tie is a statement about *that step*, so the
  tie gives way. Both are "the last thing you said wins". Because it deletes, the drag is **state,
  not a ref**: the roll previews the result and strikes through the notes it would clear, and only
  commits on release, so dragging out and back costs nothing. Coupled unit trap it introduced —
  `setHold` took *extra* steps and `holdOver` takes the **total**, which is five call sites that all
  compile either way; `GridProps.onHold` names the unit for that reason.

- **An incremental tie edit must aim at the NOTE and count from the RESOLVED length.** `setHold`
  lights the cell it is handed, so `T` aimed at the hovered index **split** a held note whenever the
  pointer was over its tail — the key whose only job is holding a note longer, cutting it in two.
  And counting `hold + 1` from the stored request lets a tie truncated to 2 climb 5, 6, 7 with
  nothing moving on screen, so the gesture reports itself as broken. `noteAt(row, index)` returns
  both halves and is what every incremental caller uses; the step panel's select stays absolute and
  still shows request-vs-resolution, which is the one place that difference is worth seeing.

- **A tie belongs to the STEP, not to the note — so a roll that hides that looks broken.** `hold` is
  a field on `Cell`, so a column is an attack or a continuation for *every* degree in it at once.
  Consequences the player meets immediately: adding a note at a held note's own step joins its chord
  and inherits its length, while adding one part-way through starts a new step and shortens it. Both
  are correct and neither is guessable, and in the roll it was invisible — the click lands in a lane
  that *looks* empty, and the note it shortens is two lanes away. Fixed by drawing `covered` across
  the whole column (`.roll__cell--under`) rather than only where a note happens to be, plus the
  consequence stated in the step's tooltip before the click. The limitation itself stands: sustaining
  one degree while attacking another is two parts, hence a second chain, which costs an orbit (P9)
  and re-seeds any `?` (P8). **When a model constraint is real, make it visible — do not let a view
  imply a freedom the model does not have.**

- **The row head is a shared column, so adding a control to one kind of row misaligns every row.**
  `.row`'s head was a literal `10.5rem` and a pitched row's head grew to 14.6rem (mute + voice +
  roll toggle + octave), overflowing under `.cells` — the reported symptom being the octave chip
  half-hidden behind the step slots. **Three literals were derived from that one width** — the grid
  column, `.roll__deg`'s gutter, and the `padding-left` on `.row__text` and `.roll__hint` — each
  pre-computed by hand (`10.8`, `11.2`) and each silently wrong once the head changed. Now one
  `--head-w`/`--head-gap` pair on `.grid`, with the roll's lane gap set *to* `--head-gap` so its
  gutter **is** the head column rather than a number that adds up to it. The column is sized for the
  widest head there is and a drum row leaves the remainder empty on purpose: heads that size to
  their own content put step 1 in a different place on every row.
  ❗**It then happened again, to the person who had just written that paragraph.** The song model's
  `here` chip joined `.row__stats` without `--head-w` moving, so five chips (~306px) sat in a 256px
  column and the `⋯` was drawn *on top of step 1* — reported from a screenshot, invisible to 889
  green tests. The number is now derived from the chips' worst case and that arithmetic is in the
  docblock, but the transferable fix is the other one: **`.row__stats` wraps.** The width is a
  *prediction* about a mono font's advance that nothing headless can check, so a layout that depends
  on one should fail by growing, not by overlapping — being wrong now costs a head one line of height
  instead of putting a control on top of the music.

- **🛑 That fix's variable was called `--head`, and `--head` was already the playhead's colour.**
  Custom properties are untyped *and* dynamically scoped, so `--head: 14.8rem` on `.grid` shadowed
  `:root`'s `#6fb2d8` for **everything inside the grid**: `.cell--head`, `.roll__cell--head`, the
  custom-step marker and the grip's hover all resolved to `box-shadow: … 14.8rem`, which is invalid
  at computed-value time and therefore **drops the whole declaration**. The playhead stopped being
  drawn — from a change that was purely about column widths, with no error, no warning and CSS that
  still parses. Renamed to `--head-w`; the guard is `apps/prototype/src/loop/css.test.ts`, which
  fails on any property declared as both a colour and a length (and on any `var()` with no
  declaration anywhere). Generalisation: **a custom property is a name in a namespace shared by
  every scope**, and the collision is silent in both directions — the shadowing rule never errors,
  and an invalid substitution deletes a declaration rather than falling back to it.

- **🛑 A multi-word `.scale()` name is parsed as a mini SEQUENCE, and three of the eight modes had
  been playing the wrong scale.** `register` patternifies a string argument through mini-notation,
  and mini splits on whitespace — so `.scale("C3:minor pentatonic")` is not a scale name, it is a
  two-step sequence: the first half of every cycle played `C3:minor` and the second half played
  `pentatonic`, which tonal resolves as C **major** pentatonic. `harmonic minor` was worse — its
  first half threw (`Scale name C3 harmonic is incomplete`) and those haps were silently dropped, so
  half the notes vanished. `hirajoshi` was correct only because it is one word. The fix is the
  colon form, `C3:minor:pentatonic`, which is what superdough's own code expects: `scale` opens
  `if (Array.isArray(scale)) scale = scale.flat().join(' ')` under the comment "Supports ':' list
  syntax in mininotation". **How it was found is the transferable part** — a `SCALE_STEPS` table was
  added so the editor could *name* a chord, and rather than trusting it, `model.test.ts` plays every
  mode and reads the semitones off the haps. The table was right and the engine disagreed; that is
  the only way this was ever going to surface, because the emitted source read correctly, the grid
  drew correctly, and it simply sounded like a different scale. Generalisation: **any string
  argument containing a space is a mini sequence**, so a value that is conceptually one token must
  never be spelled with one.

- **Chords are an action on `Cell.degs`, and that is why nothing downstream needed a case.**
  `chordDegrees` writes a list of degrees and is then done — the roll, `slotsOf`, `transposeCell`,
  the per-step controls and `emitMini` all carry on working, because a chord was only ever a mini
  stack (`[0,2,4]`: one slot, one onset, several haps). A "chord mode" on a row would have been a
  second description of the music to keep in sync; the panel instead *recomputes* what the step is
  (`stackedShape`) and highlights it, the same discipline as `matchedSpread`. Two rules it inherits
  and one it adds: an edit out of range **declines rather than clamps** (a clamp inside a structure
  destroys the structure — a triad squashed at the ceiling is `[12,14,14]`), an inversion that would
  land on a note already in the chord declines too (`[0,7]` rotated up is one note, i.e. a silent
  deletion), and because both are declines the buttons are **disabled**, since a gesture that
  silently does nothing is indistinguishable from a broken one. The payoff of degrees over note
  names is the whole feature: stacking `+2` is diatonic by construction, so the quality falls out of
  the key and **there is no wrong chord for the same reason there is no wrong note** — P3 in the
  model rather than in the UI.

- **🛑 `disabled` was doing all that declining, and `.hits__b` had NO `:disabled` STYLE — so the
  panel that declines correctly and the panel that is broken were the same pixels.** Reported one
  session after the entry above as "clicking triad, 7th etc doesn't seem to do anything, and there's
  an add dropdown that can't be changed", which is precisely what the step panel does at an **unlit**
  step: every pitched control is gated on `c.on`, and the starter loop's melody row is half rests.
  `:hover` still matches a disabled element, so it even lit up under the pointer. Three things were
  wrong and only the third is cosmetic:
  - **The step verb was the row verb.** `chordStep` called `chordCell`, which `chordRow` also calls
    — and a row-wide "triads" must not fill every rest, so it declines at a dark cell. But the panel
    is opened at a rest exactly when there is something to *add*. `stackCell` is the step's own verb:
    a **stack** places a chord and lights the step, the way a digit key does; the other four stay
    declines, because there is nothing to invert, thin or add a third to. It builds from
    `cellRoot` only — a cleared cell keeps its `degs`, and stacking from notes the grid is not
    drawing is building on a secret.
  - **The panel re-derived the rule** (`c.on && chordDegrees(...) !== null`) instead of asking the
    model. It now reads `stackCell(c, edit) !== c`, so button and behaviour cannot disagree — the
    `tieCells` lesson, one surface later. Same for the row menu, whose buttons were never disabled at
    all.
  - **Add `:disabled` styling, and guard it.** `css.test.ts` now fails on any element carrying
    `disabled=` whose classes have no `:disabled` rule. ❗Its first negative control **passed** — the
    scan was reading a *comment* mentioning `.hits__b:disabled` as the rule, so every scan in that
    file now runs on a comment-stripped copy. Generalisation: **"declines visibly" is a claim about
    the stylesheet, not about the model**, and a decline nobody drew is a bug report waiting.

- **`×2` is a length control the steps picker cannot express, and it is only sound because a row is
  a POLYMETER.** Asked for as "I might want to double a row — a doubling button or a copy method".
  `doubleRow` appends a copy of the cells and doubles the length; because `{…}%base` keeps the step
  duration, the row then takes twice as long to come round rather than playing twice as fast. Were
  the length a *subdivision*, the identical cell array would have made `×2` a tempo control wearing
  the wrong label — invisible in the model and audible immediately, which is why the test asserts
  cycle 1's onsets against the engine rather than the cells. Two smaller traps it carried:
  `lengthOptions(current)` exists because `×2` reaches 40 and 48, which are not in `LENGTHS`, and a
  `<select>` whose value is missing from its options renders **blank** (the `tieLengths` trap again);
  and `MAX_LENGTH` exists because a doubling button with no ceiling is 256 slots in four presses.
  Growing through the picker still pads with rests — 16→20 has no repeat to make, and **doubling is
  the one resize where "what goes in the new space" has an answer.**
  ❗The `:disabled` guard added the day before **paid for itself on this commit**: `.toggle` had no
  disabled style, and `×2` at the ceiling is the app's first disabled toggle.

- **The roll is the only surface where pointing at a place names a PITCH, and a chord needs one.**
  The follow-up question was "I assumed I was supposed to pick the root note and create a chord
  there" — and the design's answer had been *yes, by placing the note first*, which is true, unsaid,
  and one gesture longer than it looks. The compact grid cannot do better: a cell there is a step and
  nothing more, so a chord placed at a rest could only be rooted on the tonic. **A roll cell is a
  step and a degree**, so right-clicking one opens the step panel *told which lane it came from*
  (`Menu.deg` → `CellMenu.root` → `stackCell(c, edit, root)`), and `triad` means a triad on that
  note. `Hover` carries `deg` too, so `C` over a lane agrees with right-clicking it — a route that
  works on one surface and not the neighbouring one is the failure mode this editor has already had
  twice (`T` reading a `hover` only the compact cells wrote). A **lit** step ignores the lane: the
  notes you can see win over the lane the pointer was in, or right-clicking empty space would
  silently replace a chord. The panel's label is now `chord on 4` rather than `chord`, which is the
  cheap half of the fix and the half that would have prevented the question.

- **The manual moved behind an ⓘ, and the modal has to swallow keys to be safe.** Reported as "a
  ton of text dumped right in the UI". `Help.tsx` holds every sentence, `Info.tsx` the button and
  its modal; what stays on the surface is only what a gesture needs to be *discoverable* (that
  distinction is the earlier "an affordance is only real on the device and in the view the player
  is in" lesson — prose can move, an affordance cannot). Two things the modal must do, both
  invisible until they bite: it is **portalled to `document.body`**, or an ⓘ inside a popover is
  trapped under it — note React portals bubble events through the *React* tree, so the popover's
  click-away scrim (a sibling, not an ancestor) correctly never sees a click inside the modal; and
  its `keydown` listener is **capture-phase on `window` and stops propagation on every key**,
  because `Grid` and `Popover` both listen bubble-phase on the same node — otherwise Escape closes
  the modal *and* the panel under it, and a digit typed while reading paints the hovered cell.

- **🛑 A cache the code was written *for* can still hit zero, and only a COUNT will say so.**
  `SONG-MODEL.md` §7.1 prescribed two mechanisms — memoise `partChain` so an unedited track's
  subtree is the same object, and a `Chain → Pattern` cache in `eval.ts` — and both were built and
  both were correct. There was a third thing: **`evalLayer` minted a fresh wrapper chain on every
  call** to append the orbit op, so the evaluator's cache missed *unconditionally at every layer
  root*. In `songDoc` that is invisible, because the memoised chain is reached one level down
  through an `arrange` arg and hits fine; in `sectionDoc` the layer root **is** the part chain, so
  the document you actually edit against re-parsed everything, for ever, while the benchmark's other
  numbers looked perfect. The fix is a `WeakMap<Chain, Map<orbit, Chain>>` — it memoises **IR, not a
  compiled `Pattern`**, so it is not the D12 surface the other cache is. Generalisations, both
  transferable: **the last hop before the cache is where identity is lost**, and a performance claim
  is only a claim if the primary number is deterministic and integer-valued (`rebuild.test.ts`
  counts `rt.mini` calls; a wall-clock mean would have reported success either way, and its
  **uncached control run** is what distinguishes a working cache from a gentle workload).

- **🛑 The vocabulary is an object, so put the cache on that object.** `SONG-MODEL.md`'s open
  decision 9 asked whether a `Chain → Pattern` cache should be keyed on vocabulary identity or sit
  behind the check — because a cache that hands back a pre-built `Pattern` is a path to the engine
  that never consulted the whitelist, D12 escape shape 3 exactly. The answer that cannot be
  forgotten: **the cache is a field of `Runtime`, beside the `lookup` that *is* the vocabulary.**
  `paletteVocabulary` narrows by building a *new* runtime, so it gets a new `WeakMap` for free and
  there is no key anyone could omit. The second condition is easy to lose and is enforced at the one
  call site: **never cache while `ctx.scope` is non-empty**, since a chain under a lambda compiles
  differently per binding.

- **A verb whose whole job is copying can drop the copies, and the spread is where it happens.**
  `duplicateSection` built `parts = {...song.parts}`, filled in every copied part, and then returned
  `{...song, sections, song: […]}` — **without `parts`**. Every copied part existed for the duration
  of the function. Four tests failed four unrelated-looking ways (a missing `.cells`, a silent
  section, a "references missing part" from the validator), and the shape is worth naming: a
  builder that accumulates into several locals and returns one object literal has as many chances to
  forget a field as it has locals, and every symptom is downstream. `checkSong` is what turned it
  into one sentence.

- **🛑 Restore state in the INITIALISER, never in an effect — an effect makes the load an edit.**
  Reading the autosave in a `useEffect` renders the starter beat first and replaces it a frame
  later, which is a visible flash of somebody else's music over the player's work *and*, worse, is
  one `setSong` — so it lands in the undo stack and **ctrl+Z takes them back to the starter loop**.
  `useState(loadSong)` makes it simply what the session started as. Same family one door along:
  importing a file uses `reset`, not `set`, because undo crossing between two different pieces of
  music lands every later redo in whichever one the pointer happened to be in.

- **🛑 `JSON.stringify` emits keys in INSERTION order, so two spellings of the same song produce
  different bytes — and R1's acceptance test was a byte comparison.** `songFromLoop` declares
  `createdAt` last, `shapeSong` writes it third, and `{...song, name}` moves whichever key it
  touches; so a song that had merely been read back once no longer matched itself. The comparison
  was reporting the *construction history of the object* rather than the music in it, which is the
  opposite of what a persistence test is for. `serialiseSong` now sorts keys at every level (arrays
  untouched — order is meaning there), which also stops a `Record` like `parts` rewriting its whole
  entry because an edit happened to enumerate it differently. Generalisation: **before comparing
  serialised forms, make the serialisation a function of the value alone**, or the test passes and
  fails on facts about the program. Found by the test failing, not by review.

- **The library is two writes per save, and the ORDER is the whole design.** `localStorage` keeps
  *which song is open* — so the boot is still `useState(loadSong)`, a synchronous read in the
  initialiser, which is the rule that stops the starter beat flashing over your work and stops the
  load landing in the undo stack. IndexedDB keeps the shelf. Mirror first: a full disk or a private
  window then costs the *list*, never the song on screen. ❗And `useLibrary`'s `mirror` is the
  `ReadResult` the session already read, **not a fresh `loadSong()`** — `readSong` mints a new
  `projectId` for a v1 payload on *every* read, so re-reading would file the migration under an id
  the open document does not have and the next autosave would file it again under the id it does.
  One upgrade, two library entries, and the copy you then open is the one that stops being updated.

- **The playhead problem has a third answer: report the step, and let CSS interpolate.** The song
  strip's sweep glides at 60fps while React commits four to eight times a second, because the
  marker's position is a custom property with `transition: left 110ms linear`. This is the same
  scheduler constraint that killed the float-per-frame playhead, and the reflex fix (smooth = state
  per frame) would have reintroduced it for a visual nicety. `linear`, not `ease` — a marker that
  accelerates between beats lies about where the beat is.

- **🛑 The day a memoised field stops being a scalar, every key and every equality derived from it
  breaks — and only one of the two directions is loud.** `Track.lpf` became `number | Sweep | null`
  for R2's filter sweep, and `song.ts` compares a track in two places. `chainKey` joins the fields
  with `|` into `partChain`'s memo key, where an object stringifies to **`[object Object]`**: two
  different sweeps on one track hash identically and the memo hands back the chain built for the
  *other* one — not a slow cache, the **wrong music**, playing a filter the panel is not showing, with
  no error. `sameTrack`'s `===` fails the opposite way: two structurally equal sweeps are never the
  same object, so the track reports itself changed on every render and re-parses its mini string on
  the scheduler's thread. `filterKey` is now the single reading of "the same filter" and both call
  it. Generalisation: **widening a field's type is a change to every derived comparison, and a
  stringified key is where a type change goes silent** — `chainKey` still compiled, still ran, and
  still returned a string.

- **🛑 An effect cleanup is NOT a teardown, and Fast Refresh is where that difference bites.**
  Reported as "I often get *the library is closed*", within a day of the library shipping.
  `useLibrary` had `useEffect(() => () => store.close(), [store])`, which reads as "release the
  connection when this component goes away" and is not what it does: **a cleanup runs whenever the
  effect re-runs**, and React Fast Refresh re-runs every effect on a hot update while `useState`
  *preserves* what it is holding. So every file saved during a dev session closed the store, and the
  same preserved instance came back permanently dead — `ProjectStore.close()` is deliberately a
  one-way latch, because a store that silently reopened after an explicit close would be hiding a
  lifecycle bug. The autosave's *mirror-first* ordering is what stopped this costing anyone work: the
  song on screen kept reaching `localStorage`, only the shelf went stale. Deleted rather than
  repaired, and that is the transferable half — `App` mounts once and never unmounts, so the cleanup
  could only ever fire spuriously, and `openDb`'s `onversionchange` is what actually releases the
  connection at the one moment it matters. **A teardown that never runs on a real teardown is not a
  safety net; it is an extra way to fail.** Guarded by a source scan (`library.test.ts`, "nothing
  closes the store as a React cleanup"), because reproducing it needs a DOM *plus* a hot update and
  would then be asserting React's own semantics.

- **A signal is sampled at the BEGINNING of its span, not the middle.** `@strudel/core`'s
  `signal.mjs:19` is `new Hap(undefined, state.span, func(state.span.begin, state.controls))`. So a
  hit reads a swept control at its own **onset**: the first hit of `sine.range(300, 4000)` on an
  8-step row is 2150 Hz, dead centre of the travel, not the value a quarter-step in. The midpoint is
  the plausible answer — `appLeft` queries the control over the sound hap's whole span — and the test
  asserting it was written that way and was corrected by the engine. Matters wherever a *drawing* of
  a signal sits beside the *sound* of it: the picture is the signal, the music is a set of samples
  taken off it, and where they are taken is the whole difference.

- **🛑 In superdough, NOT emitting is a meaning — "is this on" is derived from whether any parameter
  was mentioned at all.** Three instances now, all silent, all found by reading the engine rather
  than by testing the editor. `room > 0` gates the *entire* reverb block, so a dry track must stay
  unconnected and `.room(0)` is a different graph for the same silence. `delay` likewise, plus
  `delaytime > 0 && delayfeedback > 0`. And the sharpest: `createFilter` computes
  `hasEnvelope = [lpattack, lpdecay, lpsustain, lprelease, lpenv].some(v => v !== undefined)` and
  *then* `env = nanFallback(env, 1, true)` — so emitting `.lpattack(0.15)` beside `lpenv: 0` is not
  an attack shaping nothing, it is **a one-octave filter envelope conjured from a control about
  timing**, on a track whose panel says the envelope is off. The rule that falls out: **a neutral
  value and no value are different inputs**, so an emitter that "helpfully" writes defaults turns
  features on. `rowChain` emits the attack only inside the `lpenv` branch for exactly this.

- **A whitelist add is a governed act with a price, and `equiv.md` §8 names it.** Admitting
  `lpattack` cost `equivVersion` 1.0.0 → **2.0.0** plus a re-run over every curated level (D17).
  Two things worth carrying forward. **A self-score cannot detect a whitelist change** — the same
  haps on both sides agree about every key, in or out — so a re-validation built on self-scores
  reports success for any implementation, the identical defect `equiv.md` V21 had. The measurement
  is a **near miss**: an attempt differing from the target *only* in the new key, which went
  100.00 → 66.67. And **200/3 is pinned rather than `< 100`**, because `matchPct` is the mean of
  tiers 1–3 and a vaguer assertion would pass just as well had the key landed in the wrong tier —
  which is the one part of a whitelist entry that is a judgement rather than a lookup. The re-run
  lives in `apps/prototype/src/revalidate.test.ts` as a **job**, since an obligation discharged by
  remembering to is precisely what §8 exists to prevent.

- **🛑 A filter control's range is a MEASUREMENT, and the plausible reading of the source is off by
  an order of magnitude.** `resonance` looks like a 0–1 control: superdough's default `q` is 1, and
  `worklets.mjs:302` literally does `resonance = clamp(resonance, 0, 1)`. That clamp belongs to the
  **ladder** model; the default `ftype` is `12db`, a biquad whose `Q` is assigned straight through
  (`helpers.mjs`, `filter[key].value = q`), and the corpus's six uses are **8, 10, 10, 10, 12, 20**.
  A 0–1 slider would have offered the bottom 5% of the control and read as broken. Two more from the
  same census, both the opposite of the intuitive default: **six of seven `lpenv` uses are negative**
  (start bright, fall to the cutoff), and **all seven also set `lpattack`** to 0.1–0.2 s against a
  5 ms default, so the corpus's filter envelope is a swell where the naive one is a snap. And the
  precondition that governs all of them: **`superdough.mjs:659` wraps the entire filter block in
  `if (fx.cutoff !== undefined)`**, so `resonance`/`lpenv` on a track with no `lpf` reach the hap and
  are then discarded — emitted, plausible in the readout, doing nothing. Generalisation: **a control
  whose default is a *neutral* value tells you nothing about its useful range**, and the clamp you
  find first may belong to a code path you are not on.

- **🛑 Adding a field to `Track` means editing FIVE enumerations of its fields, and the compiler can
  only see three.** `Track`, `rowOf`, `splitRow` and `shapeTrack` are typed, so a new field is a type
  error in each and TypeScript walks you to them — it found both track constructors on the first
  `room`/`delay` build. `chainKey` joins fields into a **string** and `sameTrack` `&&`s comparisons;
  both compile perfectly with a field left out, and the two failure modes are the ones D15 already
  recorded from the other direction — a field missing from `chainKey` is a memo handing back the
  chain built for a *different value of it* (wrong music, silent), a field missing from `sameTrack`
  is an edit the document discards while reporting success. This is the same "a list of inputs to
  keep complete is a thing you can leave one off" shape that cost four review rounds over the engine
  refs. Guard: `song.test.ts`'s **"every field of the mix is accounted for"**, whose probe table is
  checked against `Object.keys` of a real track at runtime, so **a future field with no probe fails
  by name** rather than being silently uncovered. Both negative controls were run — deleting
  `track.room` from `chainKey` fails the memo test, deleting it from `sameTrack` fails the edit test,
  each naming `room`. Generalisation: **where the type system cannot enumerate for you, enumerate
  from the type at runtime** — a hand-written list of fields to test rots exactly as fast as the
  hand-written lists it is testing.

- **`room` and `delay` are the only controls that reach a node the ORBIT owns, and `0` must emit
  nothing at all.** Everything else in the track panel is computed inside the voice; these two are
  sends into `Orbit.reverbNode`/`Orbit.delayNode` (`superdoughoutput.mjs:19`), one of each per orbit.
  Two consequences that are not preferences. **Absent ≠ zero:** `superdough.mjs:937` gates the whole
  reverb block on `room > 0` with no default, so a dry track must stay *unconnected* rather than
  connected and sending nothing — the same fact that made Spike D's first three drafts unable to
  discriminate anything. And **neither may ever join `CELL_CONTROLS`** (§4.2): a control pattern over
  an orbit-global parameter re-tunes a node the whole track is already playing through, once per
  event. What makes the amount safe at all is P9 — one orbit per track means the shared node is
  shared with nobody. `delay` additionally rides superdough's own defaults, and they are good ones:
  `delaysync` is 3/16 of a **cycle**, so the repeat is tempo-relative, and both it and
  `delayfeedback` are gates as well as defaults (`delay > 0 && delaytime > 0 && delayfeedback > 0`),
  which is why a bare amount is the whole control.

- **🛑 CYCLE 0 IS THE MOMENT YOU PRESSED PLAY, so tempo is shared by construction and phase is shared
  by nothing.** `Cyclist.start()` zeroes `num_ticks_since_cps_change` and `num_cycles_at_cps_change`,
  and `stop()` zeroes `lastEnd`; `setPattern` touches none of them. `cps` is a field on the *song*, so
  two instances run at the same rate without anything being done about it — and four seconds apart
  for ever, with nothing in the system converging them. `songDoc`'s `origin` was already this fact
  seen from one machine. Three things fall out of it that are not obvious in advance:
  - **The correction is constant in time, which is why one measurement is enough and why it is a
    button.** `δ = localCycle − canonical` where both terms advance at `cps`, so their difference
    does not move; it moves only as the two *clocks* diverge, which is crystal drift. Continuous sync
    would mean trimming playback rate against a reference — a much larger machine, running for ever,
    on the thread the scheduler wakes on.
  - **A local correction must never enter a shared document.** The `late` lives in `engine.ts`, not
    in the `Doc`: written into the document it would send one person's clock error to everybody, and
    the source readout would describe that machine rather than the music.
  - **A tempo change invalidates a sync and nothing else does**, because the canonical position is
    server-seconds × `cps` over a number around 1.8 × 10¹². The readout is dropped rather than left
    standing, since a number that has quietly stopped being true is worse than no number.
  ❗**And a measurement needs its own deadline, which the browser found and the suite could not.**
  Pointed at a relay built before the `time` handler existed, the emit had nothing to answer it, so
  five rounds at the ten-second *command* timeout left the button reading `syncing…` for nearly a
  minute; every test had a server that answers. **A timeout that is right for a command is wrong for
  a measurement** — an edit that took eight seconds still wants to land, while a clock round trip
  slower than two seconds reports a ±1 000 ms tolerance, which is not a sync, so waiting for it is
  waiting for nothing. Second half of the fix: **two consecutive failures is not a lost packet, it is
  a server that is not answering**, so give up rather than wait out the arithmetic.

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

- **🛑 A RETENTION WINDOW'S UNIT MUST MATCH WHAT IT PROTECTS AGAINST, and two windows over the same
  set can honestly disagree about theirs.** `ProjectAuthority` retains an answer per command so a
  retry is replayed rather than re-decided (invariant 4), and a room held that set for its whole
  lifetime — ~36 000 batches an hour at the client's coalesced ceiling. Idle eviction bounds the rooms
  people *leave*; the room somebody keeps open all day had no bound at all. Two constants now cover
  the same set and are deliberately in different units: **`RELEARN` (512 rows)** is what a reopening
  room reads off the tail — it bounds a **read**, and a read is priced in rows — while
  **`REMEMBER_MS` (10 minutes)** is how long a live room keeps an answer, which bounds a **residency**
  against a client that has been away, and *that* is a duration. A count there would give ten minutes
  of cover to an idle project and **fifty seconds** to one somebody is dragging a filter through:
  least protection exactly when there is most traffic to be cut off by. Note this is a *different*
  argument from the checkpoint's time-vs-count below, which was about convergence — the shapes look
  identical and the reasons are not.
  Two things that fell out of building it. **`prune` takes a sequence, not a clock**: the authority
  stamps each answer with the sequence it stood at, and `Room.prune` keeps a ~11-entry ruler of
  `{at, sequence}` marks that turns "ten minutes ago" into a number — so the semantic core still reads
  no wall clock and `collab.test.ts` still runs §11 with no timers. **The marks live on the `Room`,
  not in a fourth map beside `live`**: state that dies with the room should be held by the room, and
  then there is no cleanup path to leave incomplete.
  ❗**And the hazard this was supposed to reintroduce is already closed, by a guard written for
  something else.** Spec §7.2 records that a replica recovering while still holding a command the
  snapshot has answered re-previews it with the *same* seeded ids — measured as two tracks sharing an
  orbit, O8 exactly. Trimming `applied` makes that reachable again. But `decide` now runs `checkSong`
  on its result (R3's adversarial-review fix), `checkSong` refuses a duplicate
  track/part/section/occurrence id, and the replica's own `project` decides through the same function
  — so the second application is `invalid_result` on both sides. What survives is only the commands
  that re-apply *cleanly* and mean something else the second time: `soloTrack` is `!t.soloed`, so a
  toggle flips back. Named in a test rather than left to be rediscovered. Generalisation: **before
  pricing a weakening, check whether the failure it exposes is still reachable** — the guard that
  closes it may have been added since the warning was written, and the warning does not update itself.
  ❗A related trap in its own tests: the server-side reopen case **could not discriminate** the choice
  it claimed to test, because a mark can never record a sequence below the one a room reopened at. Only
  the negative control said so. The assertion stayed, relabelled as what it does prove, and the real
  claim moved to the direct-call test where breaking it actually fails something.

- **A time bound converges and a count does not — which is why the head write is deferred by seconds,
  not by commands.** "Checkpoint every N commands" leaves a room that stops at N−1 stale for ever, and
  `heads()` is what the shelf lists, so its `name` and `updated_at` would be permanently wrong for
  every song anybody edited and walked away from. A room that is dirty at a tick is always written at
  that tick, and what the window buys is bounded by how many commands arrive inside it — which the
  client's drag coalescing already caps at ~10/s per editor, so the two multiply. Generalises past this
  case: **a threshold on an accumulating quantity needs a flush on the transitions**, or the last
  partial batch never lands. Note the *durability* question is separate and was never the constraint —
  the event tail is written per command, so the head being behind costs a replay and nothing else.

- **🛑 A NAME RESOLVED FROM THE PRESENT AND APPLIED TO THE PAST IS A LIE EXACTLY FOR THE COMMANDS THAT
  CHANGED THE NAME.** The history viewer turns an id into something readable by looking it up in the
  document on screen — a `Track` has no name, so `hh:1` is what it is *called today*. That is a
  defensible approximation for 34 of the 36 commands and self-refuting for the other two:
  `track.setVoice` renders as "set **sd:2** to sd", and `section.update`'s rename as "renamed
  **bridge** to bridge", because by the time anybody reads the line the lookup returns the value that
  very command wrote. Both arms take the value **off the command** instead, which is the one fact
  about the past they hold. Generalisation, and it is not about names: **anything that annotates a
  historical record with current state must exempt the entries that wrote the state it is reading**,
  or the record describes its own effect and reads as a bug. Adjacent and already recorded from the
  other direction — the chip and the banner disagreeing because they read the same session state at
  different moments; this is the same disagreement across *time* rather than across surfaces.
  ❗The lookup missing is fine and is the normal case: `track.remove`'s target is gone by definition,
  so it degrades to "a track". A miss is honest; a hit can be the lie.

- **A log's absences are plural, and collapsing them is how a reader learns to distrust it.** Three
  different things reach the viewer as "no description": a row committed before `project_event.command`
  existed (permanent — the intent was never written down and nothing recovers it), a row whose JSON
  will not parse, and a `kind` this build has no wording for (a newer peer, or a forged one). `Told`
  has three arms rather than a string plus a fallback sentence, because the tempting single answer —
  "an edit" — **reads as information** and the log does not have it. Same rule the `:disabled` work
  produced one layer along: a decline nobody drew is a bug report waiting, and an absence nobody named
  is a fact nobody can check. The unknown `kind` is additionally the one string on that surface an
  unknown peer chose, so it is filtered to `\w.-` and clamped to 32 characters before it is shown —
  React escapes it, which is not the same as it being a sensible thing to put in a log line.

- **🛑 A REDUNDANT GESTURE WAS AN ERROR ONLINE AND SILENT OFFLINE, and the surface it landed on
  cannot take a message back.** Reported from the running app as a red `no_effect: row.update changed
  nothing`. Grab any mixer slider, move it and come back inside one `DRAG_MS` window: supersession
  rewrites the *held* command to the value the room already holds, the authority applies it, nothing
  moves, and the rejection goes into the one shared banner — which nothing clears, because `setError`
  only ever sets (the same write-only-reporter shape as the `missing` join). Offline the identical
  wiggle is absorbed without a trace: every verb in `model.ts` declines by identity and a
  `history.set` whose updater returns its input is a no-op. **Two implementations of "did anything
  happen", agreeing only when something did** — and the local one was right.
  `CollabSession.transmit` now withdraws a command its own basis refuses as `no_effect`, so the
  round trip is not spent and the two sides agree about nothing.
  ❗**The basis is not `visible`, and that is the whole difficulty.** `visible` is the projection of
  the *entire* pending queue, so it already contains the command's own effect — asking whether the
  command changes it asks whether applying a value twice differs from applying it once, which for
  every scalar in the mixer is *no*. Judged that way every step of every drag looks pointless: the
  negative control fails **13 of 21** drag tests, i.e. the mixer stops reaching the room at all.
  `baseFor` is `confirmed` plus the commands queued **ahead** of it, which is what the authority will
  actually be holding, and it is also why a command queued *behind* an unacknowledged one is still
  correctly a change.
  ❗**This is not the local filtering `replica.ts` refuses to do**, and the distinction is worth
  keeping: that refusal is about *reachability* — a command dropped because a pending guess made it
  look impossible is one the authority never gets to accept — where this is about a request that
  resolves to nothing against the state the authority will decide it against. Nothing else is
  intercepted, and after it a `no_effect` that does arrive means what the spec says it means.
  Generalisation: **when one action has a local implementation and a remote one, check that they
  agree about the null case**, not only about success — and a transient failure pushed into a
  persistent surface has to be *worth* being permanent.

- **🛑 TWO CREDENTIAL FORMATS IN ONE SLOT MUST HAVE DISJOINT SHAPES, AND THE COLLISION IS NOT AN
  ERROR — IT IS BEING SOMEBODY ELSE.** S3's session secret travels where the anonymous secret already
  did: `x-cimbaloop-actor`, and the socket's `auth.actor`. Spelled the same way — 32 hex — a session
  secret is a perfectly valid input to `deriveActor`, which mints a perfectly good `a…` from it. So
  the holder would be **signed in and simultaneously anonymous**: owning nothing, looking at an empty
  shelf, with no failure anywhere to report. Hence the `cs1.` prefix, the version in it so a third
  format is a third disjoint shape rather than a migration, and a test on each side asserting the
  disjointness rather than reading it off the regexes — which are the thing that would be edited.
  The same shape one layer out is **where the credential is read**: four doors used to call
  `actorSecret(url)` directly, and leaving any one of them would have made that door a different,
  anonymous person — the socket owning songs while the shelf shows none. `credential()` is the single
  reading and `signin.test.ts` scans for the others on a comment-stripped copy, because the prose
  explaining the rule names the token the scan looks for. Generalisation: **when one slot carries two
  kinds of thing, "unrecognised" must be reachable** — if every input is valid to *some* reader, a
  mistake is a silent reassignment rather than a refusal.
  ❗And the credential became something that **changes while the page is open**, which retired the
  argument for reading it inside an effect. `useCollab` justified `actorSecret(url)` on that line by
  the synchronous-read rule; correct until signing in has to re-open the socket, at which point a
  value React cannot see change is the engine-in-a-ref bug with a credential in it. It is a prop now.
  ❗A third instance of the same family, found by the tests: the socket handshake read `Date.now()`
  while the API read an injected clock, so an expired session was refused by one door and admitted by
  the other. Harmless in production, where they are the same function — and exactly the "one fact
  derived twice" shape that has already put two surfaces in this repo into honest disagreement.

- **🛑 A CLIENT-ASSERTED IDENTITY IS A LOG OF SELF-REPORTED AUTHORSHIP, AND IT LOOKS EXACTLY LIKE A
  REAL ONE.** Until R4's identity half, `CollabSession` minted `newId('a')` per page load and the
  server wrote down whatever `actorId` arrived — so anybody past the shared token could sign an edit
  as anybody, and the history panel R4.5 shipped was evidence about nothing. The fix is that a browser
  holds a **128-bit secret** and never derives an id from it: the server derives `a` + 16 hex of
  `SHA-256("cimbaloop/actor/1:" + secret)` in the handshake, pins it to the connection, tells the
  client on the **join ack**, and refuses any envelope that disagrees. Four things worth carrying:
  - **Derivation beats registration, and the reasons are not aesthetic.** A `POST /api/identity` is a
    request that can fail with **no reconnect policy**, where the socket retries for ever — so a
    server briefly down at page load would leave a browser with no identity and no route to one but a
    reload. It is also a row per tab, which is a table of exactly what anonymous mode exists not to
    keep, and one more door that hands out a credential. Derivation is the same guarantee with no
    state: same secret, same actor, on any process, after any restart.
  - **Refused, never re-signed.** Stamping the pinned id over a mismatched claim is the forgiving
    option and breaks the sender silently: `session.ts` decides "was this batch mine" by comparing
    `batch.actorId` with its own, so an edit committed under a different actor drops out of its undo
    stack and flashes as somebody else's on its own screen. Also **the client no longer computes its
    own id at all** — the join ack is the single source, so what it signs with cannot disagree with
    what will be checked.
  - **Identity and authorisation are two middlewares.** The token answers *may you talk to this
    server*; the identity answers *who are you*, and it runs **whether or not a token is set** —
    otherwise development, the configuration everything is written and demonstrated in, keeps
    accepting whatever a client claims.
  - **An assigned name is the whole moderation surface, and it is a pure function of the id.** Two
    closed 64-word lists, so every peer computes the same words with nothing stored, nothing sent and
    no column to review or delete — which is what lets anonymous be the default in a school. Names
    collide (~0.4% for six people) and there is deliberately **no discriminator suffix**, because
    `zesty otter 2` reads as a bug; `actorHue` is seeded **separately** so a shared name is not also a
    shared colour. One hash sliced twice would have failed exactly when the tie-break is needed.
  ❗`sessionStorage`, not `localStorage`, and it makes the *test* honest as well as the privacy: two
  tabs of one browser share `localStorage`, so "two people are in the room" would have been provable
  with one person — the `config.ts` lesson, one layer down.

- **🛑 A PERMISSION MATRIX IS ONLY A MATRIX IF THE DEFAULT ROW IS ARGUED, AND THE DEFAULT IS THE ROW
  NOBODY DESIGNS.** R4's signoff asked for owner/editor/viewer/visitor/unauthenticated "tested as
  rules, not as hidden buttons" — the phrasing is a warning, since a UI that omits a delete button
  implements nothing and the route is still there. So `access.ts` is a literal table with no database,
  no request and no socket in it, both doors call it, and the test writes the table out **a second
  time by hand** (reading `MATRIX` would agree with any table at all). What the five named roles do
  not cover is every project that already exists, and getting that wrong is what breaks a running
  deployment:
  - **`custodian` — nobody owns it.** Every song written before ownership existed, and every song
    written by a caller presenting no identity, has `ownerId: null`. Filed under `visitor` they become
    permanently **undeletable**; fixed by giving `visitor` the delete instead, anybody you sent a link
    to can destroy a song you own. They are genuinely different cases. It withholds `grant` alone —
    which is *also* what prevents an unowned project going private, a one-way door with a song behind
    it since `roleOf` then returns `stranger` for everybody and there is no owner to undo it. The
    first draft had a second guard in the route for that; it was **unreachable**, and an unreachable
    guard makes a reader conclude the table does not cover the case. Deleted, and the reason moved
    into the matrix where it lives once.
  - **`stranger` is not a synonym for `unauthenticated`.** One presented no credential, the other
    presented a good one and has no business with this project — and they earn different answers.
    A stranger asking about a private project gets **`404` with the byte-identical body a missing
    project gets**, because a `403` is an existence oracle: ask about ids until one answers
    differently and the different ones are real. The test asserts the *bodies match*, not merely that
    both are 404 — a distinct message leaks exactly as well as a distinct status.
  - **A grant is read before visibility**, or every grant on a link project is a no-op that reads as
    if it worked. Configured, displayed and inert is the worst kind of permission bug.
  - **Ownership is claimed at creation and never afterwards**, or a later writer holding a link locks
    out everybody else holding the same link.
  - **Permissions are re-read per request, never pinned at join.** A permission that only applies to
    people who have not connected yet is not a permission, and a room somebody is sitting in is
    exactly where a revocation matters.
  ❗**`visitor.list = true`, and the elegant rule was rejected on measurement.** "An unlisted link is
  unlisted, so it should not appear on your shelf" is coherent and makes a song somebody sent you
  reachable only from the URL they sent — closing the tab loses it. Turning it off is one line and
  eight failing tests, which is the right amount of friction for a change that empties every shelf.

- **🛑 A CHECKPOINT READ RAW IS A STALE ANSWER, AND THE ONLY THING THAT HID IT WAS THE HAPPY PATH
  WRITING THE CHECKPOINT ON THE WAY OUT.** `project_head` is a materialised view about a second
  behind its tail, by design. `Rooms.open` replays the events after it; `store.read` — i.e.
  `GET /api/projects/:id`, i.e. the shelf — asked a live room when there was one and otherwise read
  the row **raw**. Ordinary running never showed it, because `left` checkpoints when the last person
  leaves and `close` checkpoints at shutdown, so a cold project's head is current. It is wrong
  exactly when the process stopped without reaching either: a crash, a `SIGKILL`, or a backup taken
  mid-session and restored later. Measured by the restore drill on its **first run** — ten painted
  steps, none of them in the restored copy's `GET`, while the same file opened as a *room* had all
  ten. Fixed by extracting `materialise` from `Rooms.open` so both callers share it: **deriving one
  fact twice is what lets two readers disagree**, and here the disagreement was between what the
  shelf shows and what the room plays, differing silently by whatever the last checkpoint missed.
  ❗**The drill is the lesson, not the bug.** `ROADMAP.md` had said out loud that "a backup exists"
  is not an acceptance test and that documenting the command is not the drill — and the documented
  command turned out to call `sqlite3`, which is **not installed on either development machine**, so
  the written procedure could not be executed at all. Two defects, both found by running the thing
  once. Now `restore.test.ts`, on every `npm test`, because an obligation discharged by remembering
  to is what a signoff box exists to prevent.
  Smaller, and it cost fifteen minutes: **a test whose failure prints two 2 000-character JSON
  strings tells you nothing** — vitest truncates the middle, which is where the difference was.
  Compare *values* with `toEqual`, not `JSON.stringify` with `toBe`.

- **🛑 A BOUND THAT IS ONLY STATED IS NOT A BOUND, AND THE FAILURE IT PERMITS NAMES THE SYMPTOM
  RATHER THAN THE CAUSE.** "One process, one SQLite file" is what the whole durability argument rests
  on — `decide → persist → broadcast` is uninterruptible only because `node:sqlite` is synchronous
  and nothing else is deciding — and for months the only thing keeping it was a docblock saying so.
  A second server pointed at a live database is one deploy script or one mistyped `CIMBALOOP_DB`
  away, and what it produced was a `RoomFailed` per room reporting a **duplicate sequence**: loud,
  correct, and describing the collision rather than the two servers. `server_lock` now takes the
  bound at boot in a single `ON CONFLICT … WHERE` statement (one statement, for the same reason
  `claim` is one — a read-then-write has a window in which two booting processes both see it free,
  and a lock with a race in it is worse than none because it tells *both* they won).
  Three things worth keeping:
  - **Acquisition is the easy half.** A boot check stops the second server somebody *starts*; it does
    nothing about the process that stalls past the stale window — a suspending laptop, a snapshotting
    VM — loses the lock to a takeover and wakes up still holding in-memory rooms whose sequences the
    new writer is now also issuing. So the heartbeat's `false` is not a retryable failure: retrying
    would take the lock *back* and leave two writers. It fences, permanently, and the process exits.
    **A heartbeat whose answer is ignored is a timer.**
  - **The fence is one `run` wrapper, not a check per method**, because the methods are a list and a
    list is a thing you can leave one off. `lock.test.ts` enumerates the `Db` interface **at runtime**
    and requires each method to either throw or be *named a reader*, so one added later that reaches
    its statement directly fails by name — the `song.test.ts` "every field of the mix is accounted
    for" shape, one layer down. Negative control run: bypassing `run` in `setVisibility` fails with
    `['setVisibility']`.
  - ❗**A lock is a statement about a process, not about the data — so it must not travel in a
    backup.** `VACUUM INTO` copies every table and `server_lock` is a table, so a backup taken from a
    *running* server carried a warm lock held by a process still alive elsewhere. Restoring it was
    refused for fifteen seconds, naming a holder on another machine, at exactly the moment somebody
    is recovering from a disaster. Found while writing the lock, not after deploying it, and only
    because the control was run: the failure message showed the restored copy naming the still-live
    original. `backup.ts` clears it **on the copy**, which leaves the read-only-against-the-source
    guarantee intact, and a second test asserts the source keeps its own.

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
