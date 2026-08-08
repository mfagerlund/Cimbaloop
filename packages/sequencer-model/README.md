# @cimbaloop/sequencer-model

The edit core: what a song **is**, what an edit **means**, and how two people's edits are reconciled.
No audio, no React, no browser, no network.

Created by **D21** (R4, 2026-08-08) out of `apps/prototype/src/loop/`, where it had grown up beside
the editor that uses it. It moved because `apps/server` was importing `../../prototype/src/loop/*.ts`
— a server reaching into an app's `src/`, which meant deploying the relay shipped the editor's source.

## What is in here

| | |
|---|---|
| `model.ts` | A **loop**: rows, cells, ties, degrees, filters. Rows in, a `Doc` out |
| `song.ts` | A **song**: tracks, parts, sections, occurrences. `resolve`, `editRow`, `sectionDoc`/`songDoc`, `checkSong` |
| `commands.ts` | `SongCommand` — 36 variants — and `applyCommand`. Every gesture, serialisable |
| `events.ts` | `diff`/`evolve`/`invert`/`matches`. An event carries a whole entity |
| `authority.ts` | `decide` (apply-then-diff) and `ProjectAuthority` |
| `replica.ts` | The optimistic replica: `confirmed`/`pending`/`visible` |
| `storage.ts` | `readSong`/`serialiseSong` — the one door a stored song comes through |
| `library.ts` | `ProjectStore` (D14) and `memoryStore`, plus `store-contract.ts`, the suite all four implementations are held to |
| `euclid.ts` `instruments.ts` `samples.ts` `sample-pack.ts` | The musical vocabulary a row can name |

## The one rule

**It links no audio engine.** Every `@strudel/*` package and `superdough` are AGPL-3.0-or-later, and
§13 is a network clause — so a server linking them would convey them to every browser that connected.
`boundary.test.ts` enumerates every file here and rejects any import outside the package except
`@cimbaloop/loopgraph`, and then spawns a real `node` process to prove the whole graph loads without
one.

❗**The `package.json` is not what enforces this.** npm hoists, Node's resolution walks up, and a
dependency list it never consults constrains nothing: from inside `packages/loopgraph`, which
declares only `acorn` and `fraction.js`, `require.resolve('@strudel/core')` succeeds. The scan and
the probe are the guarantee; the manifest is the statement they check.

## Where the tests are

In `apps/prototype`, all of them, except `boundary.test.ts`.

That is deliberate and it is D21's awkward half. This code is verified **against** things that live
in the host: the engine (`model.test.ts`, `song.test.ts`, `euclid.test.ts` diff 2 144 Euclidean
rhythms against Strudel itself), the vendored corpus (`census.test.ts`), the browser's IndexedDB
(`library.test.ts`), and the app's presets (`commands-cover.test.ts`). Any split would have drawn the
line at "does this test happen to need a fixture", which is not a boundary anybody can maintain — so
`apps/prototype` is this package's test host, said once.

`boundary.test.ts` is the exception because it is about *this directory* and needs nothing else. A
boundary test left behind in the app would protect nothing the day the package travels without it.

## Importing it

Subpaths only — there is no barrel, so an import names the module it depends on:

```ts
import { type Song, starterSong } from '@cimbaloop/sequencer-model/song';
import { applyCommand } from '@cimbaloop/sequencer-model/commands';
```
