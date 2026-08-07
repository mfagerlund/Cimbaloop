/**
 * The edit core, imported once.
 *
 * ❗**This file exists so that the path appears in exactly one place.** The modules below are the
 * closure `euclid.test.ts` walks — `commands.ts`, `authority.ts`, `events.ts`, `song.ts`, `model.ts`,
 * `euclid.ts`, `instruments.ts`, `samples.ts`, `sample-pack.ts`, `storage.ts`, `library.ts` — and
 * that test is what licenses a server to hold them at all: every `@strudel/*` package and
 * `superdough` are AGPL-3.0-or-later, and **§13 is a network clause**, so a server that linked the
 * engine would convey it to every browser that connected. R3 cut the last edge (`model.ts →
 * euclid.ts → runtime.ts`) and proved the result boots in a plain `node` process. This is the
 * consumer that fact was for.
 *
 * ❗**The direction of this import is wrong and is meant to be temporary.** A server reaching into an
 * app's `src/` is backwards; the right shape is `packages/sequencer-model`, which `R3-FINDINGS.md`
 * defers to R4 with the boundary question stated: the model's tests verify it *against the engine*,
 * and the engine is the app's `runtime.ts`. The answer this file assumes — move the source, leave the
 * differential tests in the app, because verifying a model against an engine is the host's job — is
 * recorded there and not yet executed. When it is, only this file changes.
 */
export {
  type CommandEnvelope,
  type Decision,
  type EventEnvelope,
  type Rejection,
  type Snapshot,
  PROTOCOL_VERSION,
  ProjectAuthority,
} from '../../prototype/src/loop/authority.ts';

export { envelope } from '../../prototype/src/loop/authority.ts';
export { type SongCommand } from '../../prototype/src/loop/commands.ts';
export { newSeed } from '../../prototype/src/loop/song.ts';
export { type SongEvent, evolve } from '../../prototype/src/loop/events.ts';
export { type ProjectId, type Song, checkSong, newId, starterSong } from '../../prototype/src/loop/song.ts';
export { type ReadResult, readSong, serialiseSong } from '../../prototype/src/loop/storage.ts';
export {
  type Outcome,
  type ProjectStore,
  type SongSummary,
  byRecency,
  stamp,
  summarise,
} from '../../prototype/src/loop/library.ts';
