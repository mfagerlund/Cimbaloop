/**
 * The edit core, imported once.
 *
 * ❗**This file exists so that the dependency appears in exactly one place.** `@cimbaloop/sequencer-model`
 * is the edit core, and `boundary.test.ts` is what licenses a server to hold it at all: every
 * `@strudel/*` package and `superdough` are AGPL-3.0-or-later, and **§13 is a network clause**, so a
 * server that linked the engine would convey it to every browser that connected. R3 cut the last edge
 * (`model.ts → euclid.ts → runtime.ts`) and proved the result boots in a plain `node` process. This is
 * the consumer that fact was for.
 *
 * ▸ **The direction is now right.** This used to import `../../prototype/src/loop/*.ts` — a server
 * reaching into an app's `src/`, which meant deploying the relay shipped the editor's source — and
 * said that when `packages/sequencer-model` existed, only this file would change. D21 made the
 * package and that held: the file list below is unchanged, only where it comes from.
 */
export {
  type CommandEnvelope,
  type Decision,
  type EventEnvelope,
  type Rejection,
  type Snapshot,
  PROTOCOL_VERSION,
  ProjectAuthority,
} from '@cimbaloop/sequencer-model/authority';

export { envelope } from '@cimbaloop/sequencer-model/authority';
export { type SongCommand } from '@cimbaloop/sequencer-model/commands';
export { newSeed } from '@cimbaloop/sequencer-model/song';
export { type SongEvent, evolve } from '@cimbaloop/sequencer-model/events';
export { type ProjectId, type Song, checkSong, newId, starterSong } from '@cimbaloop/sequencer-model/song';
export { type ReadResult, readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
export {
  type BundleResult,
  MAX_BUNDLE,
  bundleNameFor,
  exportLibrary,
  importBundle,
  readBundle,
  serialiseBundle,
} from '@cimbaloop/sequencer-model/bundle';
export {
  type Outcome,
  type ProjectStore,
  type SongSummary,
  byRecency,
  stamp,
  summarise,
} from '@cimbaloop/sequencer-model/library';
