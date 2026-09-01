/**
 * The two injected boundaries, in one place: `eval.ts`'s `Runtime` and `equiv`'s `Clock`.
 *
 * Both exist because `packages/loopgraph` does not import Strudel. This file is where Strudel
 * actually gets imported, and it is the only such file in the prototype.
 *
 * ## This IS the vocabulary
 *
 * D12 makes the vocabulary the language definition: `eval.ts` consults it first and its verdict is
 * final, which is how P3's per-level palette binds at execution rather than merely in the UI.
 *
 * ▸ **This docblock used to call itself a stand-in for a `vocab.ts` that Phase 1 would write.** That
 * file was never built and now will not be: Phase 1 belongs to the game's numbering, which
 * `PLAN.md` records as history, and the sequencer took the tree instead. What Phase 1's version was
 * to add — arity, arg types, teaching blurbs, difficulty weights — is *curriculum*, and only the
 * game needed it. The binding is the whole of what a vocabulary has to be, and D21 settled where it
 * lives: **the host's**, because binding `core.s` and `core.fast` is what makes it the engine, and
 * in `packages/sequencer-model` it would put AGPL inside the package a server links.
 *
 * Two rules it must not break, both learned the hard way (`CLAUDE.md`, D12's four escapes):
 *
 *  - **`vocabulary()`, not an object literal.** A plain object resolves `VOCAB['constructor']` to
 *    `Object`, and `Object.constructor` is `Function`. The helper is `Map`-backed.
 *  - **Never reach for `pattern[op.fn]`.** `register()` puts every operator on
 *    `Pattern.prototype`, so indexing the receiver authorises a *name* while the prototype chain
 *    picks the *implementation*. `applyOp` calls the function the vocabulary returned; nothing
 *    here should undo that.
 */
import * as core from '@strudel/core';
import { mini } from '@strudel/mini';
// ❗A side-effect import is NOT enough. It registers `.scale` on `Pattern.prototype`, which is
// exactly the route D12 forbids: `applyOp` calls the function the vocabulary returned and never
// indexes the receiver. So the *standalone* export is what has to be named here — and because a
// missing name fails closed (`lookup` → `undefined` → `VocabularyError`), getting this wrong is
// silent. `core.scale` is `undefined`; `scale` lives in `@strudel/tonal`.
import { scale } from '@strudel/tonal';
import { type Runtime, vocabulary } from '@cimbaloop/loopgraph/eval';
import type { Clock } from '@cimbaloop/loopgraph/equiv';
import { toString } from '@cimbaloop/loopgraph/rational';

// Without this, `s("bd sn")` is ONE hap holding the literal string "bd sn". No error, plausible
// output, and every measurement downstream silently degrades. Spike A asserts it with a negative
// control; here it just has to happen before anything is built.
core.setStringParser(mini);

/**
 * Everything the prototype's levels can reach. Deliberately small — P3 says ugly must be
 * unreachable, and the per-level palette narrows this further at the UI layer.
 *
 * ❗`orbit` is here because it has to be: `evalLayer` pins a layer's orbit by appending an
 * ordinary `orbit` op, dispatched through `applyOp`, so its absence throws `VocabularyError` for
 * every document. That is the contradiction D13 flags as still open — being in the vocabulary is
 * also exactly what lets a player chain their own `.orbit(…)` and undo P9's isolation. The
 * prototype does not expose it in any palette, which is a UI-level fix and therefore not a fix.
 */
const FULL_VOCABULARY_ENTRIES = {
  // sources
  s: core.s,
  sound: core.sound,
  note: core.note,
  n: core.n,
  silence: core.silence,
  stack: core.stack,
  cat: core.cat,
  slowcat: core.slowcat,
  fastcat: core.fastcat,

  // time
  fast: core.fast,
  slow: core.slow,
  rev: core.rev,
  early: core.early,
  late: core.late,
  iter: core.iter,
  ply: core.ply,
  segment: core.segment,
  // `ribbon(offset, cycles)` loops a window of the pattern, so a section plays the same thing
  // every time it comes round however long the part is. `arrange`'s entries do NOT restart on
  // their own (P-F), and this is the song model's answer to that — see `docs/SONG-MODEL.md` §4.1.
  ribbon: core.ribbon,
  // `arrange(...[cycles, pattern])` — the arrangement itself. ❗Source position only: `applyOp`
  // calls `allowed(...args, pattern)` with the receiver appended last, so used as an operator it
  // would try to destructure a `Pattern` as `[cycles, chain]`. It throws rather than corrupting.
  arrange: core.arrange,
  euclid: core.euclid,
  euclidRot: core.euclidRot,
  off: core.off,
  every: core.every,
  jux: core.jux,
  polymeter: core.polymeter,
  degrade: core.degrade,
  degradeBy: core.degradeBy,

  // controls
  gain: core.gain,
  pan: core.pan,
  lpf: core.lpf,
  cutoff: core.cutoff,
  /**
   * ❗Both are the *full* spellings rather than `lpq`/`lpe`, because a row's readout is a teaching
   * surface — `.lpf(800).resonance(10).lpenv(-4)` says what it does and `.lpf(800).lpq(10).lpe(-4)`
   * does not. The corpus prefers `resonance` 4:2 over `lpq`, so this is also the commoner spelling.
   *
   * Both are already in `equiv`'s control whitelist, and not by luck: `lpf` is registered as the
   * array `['cutoff','resonance','lpenv']`, so `lpf("800:10:-4")` fans out to all three, and the
   * rule that every key a whitelisted primary fans out to must itself be whitelisted had already
   * pulled them in. `lpattack` is **not** whitelisted, which is why it is not offered (§4.6.1).
   */
  resonance: core.resonance,
  lpenv: core.lpenv,
  /**
   * ❗**Setting this ALONE turns the filter envelope on with a depth of 1 octave.** `createFilter`
   * decides `hasEnvelope` from `[lpattack, lpdecay, lpsustain, lprelease, lpenv].some(v => v !==
   * undefined)` and then does `env = nanFallback(env, 1, true)` — so an attack with no `lpenv`
   * beside it is not "an attack applied to nothing", it is a whole envelope nobody asked for.
   * `rowChain` therefore emits it only when there is an envelope to shape.
   */
  lpattack: core.lpattack,
  hpf: core.hpf,
  room: core.room,
  delay: core.delay,
  speed: core.speed,
  crush: core.crush,
  vowel: core.vowel,
  attack: core.attack,
  release: core.release,
  /**
   * ❗Load-bearing for pitched **sample** rows, and not for the reason it looks like.
   *
   * `superdough/sampler.mjs` ends a sample at `sliceDuration` — its own natural length — unless
   * `clip`, `loop` or `release` is set (line 313). So a melodic sample ignores the length of the
   * note entirely: a `moog` bass rings on for its whole recording and the next note lands on top of
   * it, which is how `moog-walk` turned into one chaotic chord. Two consequences, and the second is
   * the one that matters here: **a tie is inaudible without this** — a longer hap plays the
   * identical sound — so the note-length gestures would have been editing a picture of the music.
   *
   * Note the sampler only tests `clip != null`; the *value* is ignored, so `clip(0.5)` does not
   * halve a sample the way it halves a synth (`synth.mjs:131`). Do not offer it as a proportion.
   */
  clip: core.clip,
  scale,

  // signals
  sine: core.sine,
  saw: core.saw,
  tri: core.tri,
  square: core.square,
  cosine: core.cosine,
  /**
   * ❗Deterministic but **aperiodic**. `perlin` is `signal((t, controls) => _perlin(t,
   * controls.randSeed))` — a pure function of its `State`, so `signals.ts`'s behavioural gate (query
   * twice at different wall-clock times, require identical haps) passes it, and P8's warning about
   * stochastic patterns does not apply. What does apply is `period.ts`, which lists it under
   * `APERIODIC_SIGNALS`: a track sweeping with perlin has no period, so it can never be a level's
   * removable layer. That is a real consequence of admitting it and the reason it is written here.
   */
  perlin: core.perlin,
  /**
   * `range(min, max, pat)` — the sweep's other half, and the reason a signal is usable at all: a raw
   * `sine` is 0..1, which as a cutoff is inaudible. Registered with the pattern last
   * (`pattern.mjs:1771`), which is exactly the curried form `applyOp` calls.
   */
  range: core.range,

  // ❗see the note above — required by evalLayer, exposed in no palette
  orbit: core.orbit,
};

export const FULL_VOCABULARY = vocabulary(FULL_VOCABULARY_ENTRIES);

/**
 * **The vocabulary's names, derived from the vocabulary rather than written beside it.**
 *
 * `vocabulary()` returns a `lookup`, deliberately — a `Map` closed over, with no prototype chain to
 * walk into — so the names are not recoverable from it and every consumer that needs to *enumerate*
 * the whitelist had no way to. That is why `period.ts`'s `setKnownControls` had no caller for the
 * life of the project and `isKnownControl` answered `true` for everything: the lockstep
 * `docs/specs/period.md` §5 requires was declared, and nothing could have kept it.
 *
 * ❗**Not a second list.** A hand-written array beside the object rots exactly as fast as the object
 * it mirrors — `CLAUDE.md`'s rule about enumerating from the type at runtime. `Object.keys` of the
 * literal is the same fact read twice, so a name added above appears here without anybody
 * remembering to add it.
 */
export const FULL_VOCABULARY_NAMES: readonly string[] = Object.freeze(
  Object.keys(FULL_VOCABULARY_ENTRIES),
);

/**
 * Narrow the vocabulary to a level's palette. **This is where P3 binds.** Anything outside the
 * list is not merely hidden from the UI — it fails to execute, which is the difference between a
 * constraint and a suggestion.
 *
 * `orbit` is always admitted, for the reason in `FULL_VOCABULARY`'s note.
 */
export function paletteVocabulary(allowed: readonly string[]): (name: string) => unknown {
  const permitted = new Set([...allowed, 'orbit', 'silence', 'stack']);
  return (name: string) => (permitted.has(name) ? FULL_VOCABULARY(name) : undefined);
}

/**
 * ❗**One runtime, one cache, one vocabulary** — see `Runtime.cache` for why that is the whole
 * safety argument. `paletteVocabulary` narrows the whitelist by producing a different `lookup`,
 * which is passed to a different call of this function, which mints a different `WeakMap`. There is
 * no path by which a `Pattern` compiled under the full vocabulary is served to a narrowed one.
 *
 * `cached` is opt-out rather than opt-in because the boundary is the runtime and every caller that
 * shares a runtime already shares a vocabulary. Tests that want to *count* compilations pass
 * `false` and get the old behaviour exactly.
 */
export function makeRuntime(lookup: (name: string) => unknown, cached = true): Runtime {
  return {
    lookup,
    mini: (source: string) => mini(source),
    stack: (patterns: unknown[]) => core.stack(...(patterns as never[])),
    silence: core.silence,
    ...(cached ? { cache: new WeakMap() } : {}),
  };
}

/**
 * A `Runtime` that reports how many mini strings it has parsed, and how many documents it has been
 * asked to build.
 *
 * ❗**Parses are not commits, and R2's first soak run could not be read because of it.** A run
 * showing few parses is either an editor whose caches are working or a harness whose gestures are
 * not arriving, and those are opposite conclusions. `commits` counts the top-level `stack` — one per
 * `evalDoc`, pinned by a test — so the two questions come apart: commits near zero means nothing
 * reached the app, commits high with parses low means the caches did their job.
 */
export type Counting = Runtime & { parses: () => number; commits: () => number };

/**
 * Wrap a runtime so krill parses can be counted.
 *
 * ❗**The primary number of every performance claim in this project is a count, not a time.**
 * `rebuild.test.ts` counts parses per edit because a wall-clock mean on a laptop is noise and would
 * report "no regression" whatever the truth; `ROADMAP.md` R0's browser soak counts them for the same
 * reason, against a live scheduler. One wrapper, so the harness and the benchmark cannot disagree
 * about what is being counted.
 *
 * It spreads the wrapped runtime, so `cache` — present or absent — carries through untouched. That
 * matters: R0's control run is `makeRuntime(FULL_VOCABULARY, false)` wrapped in this, and a wrapper
 * that rebuilt the object would have quietly restored the cache it exists to remove.
 */
export function counting(rt: Runtime): Counting {
  let n = 0;
  let stacks = 0;
  return {
    ...rt,
    mini: (source: string) => {
      n += 1;
      return rt.mini(source);
    },
    // ❗`evalDoc` combines a document's layers with exactly one `stack`, whatever the caches did —
    // it is the one call that cannot be skipped by a cache hit, which is why it is the commit
    // counter. A `stack` *op* inside a row would inflate it, so the claim is pinned to the fixture
    // it is used on rather than asserted in general: `soak.test.ts`, "one stack per evalDoc".
    stack: (patterns: unknown[]) => {
      stacks += 1;
      return rt.stack(patterns);
    },
    parses: () => n,
    commits: () => stacks,
  };
}

/**
 * `equiv`'s injected boundary. Note `Fraction(toString(q))` — the **string** form. Strudel's
 * `Fraction` wrapper silently ignores a second argument, so `Fraction(1, 96)` is `1`.
 */
export const clock: Clock = {
  makeState: (begin, end, controls) =>
    new core.State(new core.TimeSpan(core.Fraction(toString(begin)), core.Fraction(toString(end))), controls),
};

export { core };
