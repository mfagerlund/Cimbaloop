/**
 * The loop: player edits a chain → score it → fade the ghost → swap the audio.
 *
 * Everything expensive happens here, on every edit, under P1's no-submit-button rule. `score()`
 * carries a 250 ms deadline for exactly this reason and returns `status: "limit"` rather than
 * blocking; whether real patterns fit inside it is one of the things the prototype measures.
 */
import type { Chain, Doc } from '@cimbaloop/loopgraph/ir';
import { doc, layer } from '@cimbaloop/loopgraph/build';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { type ScoreResult, score } from '@cimbaloop/loopgraph/equiv';
import { type Level, renderDoc, windowFor } from './level.ts';
import { FULL_VOCABULARY, clock, makeRuntime, paletteVocabulary } from './runtime.ts';

/** A single-layer pattern, built through the level's palette so P3 binds at execution. */
function build(c: Chain, palette: readonly string[]): unknown {
  const rt = makeRuntime(paletteVocabulary(palette));
  return evalDoc(doc([layer(c, { orbit: 1 })]), rt).pattern;
}

export interface Attempt {
  result: ScoreResult;
  /** Wall-clock cost of the scoring pass. P1 makes this a per-keystroke budget. */
  elapsedMs: number;
}

/**
 * Grade the player's chain against the level's target. **Never throws** — `score()` is total by
 * design, and a chain the palette refuses is reported as a player error rather than an exception,
 * because mid-edit a chain is often not yet valid.
 */
export function scoreAttempt(level: Level, player: Chain | null): Attempt | null {
  if (player === null) return null;
  const started = performance.now();
  try {
    const p = build(player, level.palette);
    const t = build(level.target.chain, level.palette);
    const window = windowFor(player, level.target.chain);
    const result = score(p as never, t as never, level.grid, { window, clock });
    return { result, elapsedMs: performance.now() - started };
  } catch {
    // `evalDoc` throws for a name outside the palette or an unrepresentable node. Under P1 the
    // player is editing continuously, so an intermediate invalid state is normal, not an error.
    return null;
  }
}

/**
 * **P3's gate, applied to the level rather than to the player.** If the target cannot be built
 * from the level's own palette, the level is unwinnable — and the rule is that such a candidate
 * is *filtered out*, never "fixed" by loosening the palette.
 *
 * Cheap to run and worth running at load: an unwinnable level is indistinguishable, from inside
 * the game, from a player who cannot find the answer.
 */
/**
 * Evaluate a playing document exactly as `engine.ts` does — full vocabulary, because the reference
 * layers and the ghost use operators the player is never offered. Throws what the engine throws.
 */
export function buildDoc(d: Doc): unknown {
  return evalDoc(d, makeRuntime(FULL_VOCABULARY)).pattern;
}

export function validateLevel(level: Level): string | null {
  try {
    build(level.target.chain, level.palette);
  } catch (err) {
    return `target is not constructible from the palette [${level.palette.join(', ')}]: ${(err as Error).message}`;
  }

  // ❗The **whole document**, not just the target chain. Scoring only ever evaluates single-layer
  // docs built from the target and the player, so a reference layer — or the ghost, or the muted
  // placeholder that stands in before the first tile — can be unplayable while every score-shaped
  // test stays green. That is exactly how a `~` step name reached the browser: it built, it scored,
  // it round-tripped, and `validate.ts` refused it at the runtime boundary on the first swap.
  // Three states, because they are three different documents: empty board, mid-play, solved.
  for (const [what, d] of [
    ['empty board', renderDoc(level, null, 0)],
    ['mid-play', renderDoc(level, level.target.chain, 50)],
    ['solved', renderDoc(level, level.target.chain, 100)],
  ] as const) {
    try {
      buildDoc(d);
    } catch (err) {
      return `the playing document does not run (${what}): ${(err as Error).message}`;
    }
  }
  const self = scoreAttempt(level, level.target.chain);
  if (self === null) return 'target failed to score against itself';
  if (self.result.matchPct < 100) {
    return `target scores ${self.result.matchPct.toFixed(1)}% against itself — the relation is not reflexive here`;
  }
  return null;
}
