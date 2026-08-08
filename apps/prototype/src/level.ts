/**
 * A level, and the document it renders to.
 *
 * **Authored, not found** — D9. The corpus route failed its pre-registered test (8–12 candidates
 * against a threshold of 25), so every level here is written by hand and none of it pretends
 * otherwise.
 *
 * ## Orbits are load-bearing, not bookkeeping
 *
 * P9: one orbit per layer, because Spike D measured that a `gain(0)` layer sharing an orbit
 * audibly moved its neighbour's reverb (O8) — a *muted* layer colouring an unmuted one. The ghost
 * counts as a layer, so N reference layers need N + 2 orbits: references, the player, the ghost.
 *
 * ## The ghost is a scaffold that dissolves (P4)
 *
 * It plays the answer, muffled, and its gain falls to silence as `match%` rises. Two caveats the
 * plan states deliberately and this prototype should surface rather than hide:
 *
 *  - **Comb filtering at high match%.** Near 100% the player's layer and the ghost are two nearly
 *    identical signals summing, which combs. It is listed as a known weak point in `PLAN.md`
 *    Phase 3; if it sounds bad here, that is the prototype doing its job.
 *  - **Hap-equality is not audio-equality.** `equiv` excludes `orbit` from the value key, so it
 *    will call the player's layer equal to the target while the two sit on different buses.
 */
import type { Chain, Doc, Layer } from '@cimbaloop/loopgraph/ir';
import { chain, doc, layer, lit, m, op, words, call } from '@cimbaloop/loopgraph/build';
import { type Rational, rational } from '@cimbaloop/loopgraph/rational';
import { period } from '@cimbaloop/loopgraph/period';

export interface Level {
  id: string;
  name: string;
  /** One sentence, shown to the player. Names the *musical* goal, never the operator. */
  brief: string;
  cps: number;
  /** Layers that keep playing. The music never stops (P1). */
  reference: { name: string; chain: Chain }[];
  /** The removed layer — what the player rebuilds, and what `score()` grades against. */
  target: { name: string; chain: Chain };
  /**
   * P3 binds here, and it binds at **execution**, not in the UI: `paletteVocabulary` refuses
   * anything outside this list, so a level cannot be won by an operator it did not teach.
   * P6: exactly one of these is new relative to the previous level.
   */
  palette: readonly string[];
  /**
   * ❗How many steps the mini-notation step view may hold. **This is a P6 guard, not a UI limit.**
   *
   * P5 grants a step view inside mini-notation, and that grant is an alternate spelling of the
   * operator being taught: eight hats typed as eight steps is hap-identical to `s("hh").fast(8)`,
   * so level 1 would be winnable without `fast` and "one new operator per level" would be
   * decoration. Cap it below the taught operator's reach and the operator is the only route.
   * `level.test.ts` enumerates the whole reachable step space and asserts none of it wins.
   */
  maxSteps: number;
  /** The scoring grid (§7.4). 1/16 unless the level is triplet-based. */
  grid: Rational;
}

export const GHOST_CUTOFF = 700;
export const GHOST_MAX_GAIN = 0.45;

/** P4's curve. Squared so the scaffold lingers while you are lost and leaves decisively at the end. */
export function ghostGain(matchPct: number): number {
  const remaining = Math.max(0, Math.min(1, 1 - matchPct / 100));
  return remaining * remaining * GHOST_MAX_GAIN;
}

/**
 * The playing document: references, then the player's attempt, then the ghost — each on its own
 * orbit. `player === null` is the first state of every level and renders as a muted layer rather
 * than a missing one, so the orbit assignment does not shift when the player places their first
 * tile.
 */
export function renderDoc(level: Level, player: Chain | null, matchPct: number): Doc {
  const layers: Layer[] = level.reference.map((r, i) =>
    layer(r.chain, { name: r.name, orbit: i + 1 }),
  );

  const playerOrbit = level.reference.length + 1;
  layers.push(
    player === null
      ? layer(chain(call('silence')), { name: 'yours', orbit: playerOrbit, muted: true })
      : layer(player, { name: 'yours', orbit: playerOrbit }),
  );

  const gain = ghostGain(matchPct);
  if (gain > 0.001) {
    layers.push(
      layer(withGhostVoice(level.target.chain, gain), {
        name: 'ghost',
        orbit: playerOrbit + 1,
      }),
    );
  }

  return doc(layers, [{ kind: 'setcps', value: level.cps }]);
}

/** Muffle and attenuate, without touching the target chain the score is computed against. */
function withGhostVoice(target: Chain, gain: number): Chain {
  return {
    ...target,
    ops: [...target.ops, op('lpf', lit(GHOST_CUTOFF)), op('gain', lit(gain))],
  };
}

/**
 * §2.1's window: `max(period(player), period(target))` — the **max**, not each side's own period,
 * or `s("bd sn")` and `s("bd sn").slow(2)` compare equal.
 *
 * `period()` is total and returns `unknown` rather than throwing, so a player mid-edit cannot
 * crash the scorer. Anything not `exact` falls back to the cap; over-observing is safe, and
 * under-observing is the silent failure `period.md` §9 forbids.
 */
export function windowFor(player: Chain | null, target: Chain, cap = 16n): Rational {
  const of = (c: Chain | null): Rational => {
    if (c === null) return rational(1n);
    const p = period(c, { cap });
    return p.kind === 'exact' ? p.cycles : rational(cap);
  };
  const a = of(player);
  const b = of(target);
  return a.n * b.d >= b.n * a.d ? a : b;
}

// ── the levels ──────────────────────────────────────────────────────────────────────────────

const ctlChain = (fn: string, pattern: string, ...ops: ReturnType<typeof op>[]): Chain =>
  chain(call(fn, m(words(pattern))), ...ops);

const KICK_SNARE = [
  { name: 'kick', chain: ctlChain('s', 'bd ~ bd ~') },
  { name: 'snare', chain: ctlChain('s', '~ sd ~ sd') },
];
/** References may use anything — they are played, never graded. Hence the free `gain`. */
const KICK_HATS = [
  { name: 'kick', chain: ctlChain('s', 'bd ~ ~ ~') },
  { name: 'hats', chain: ctlChain('s', 'hh', op('fast', lit(8)), op('gain', lit(0.35))) },
];

/**
 * ❗**A level can only teach an operator the score can see.** `matchPct` is the mean of tiers 1–3
 * and tier 4 is advisory (`equiv.md` §6.4), so an operator whose whole effect is a tier-4 control —
 * `gain`, `pan`, `room`, `crush`, `vowel` — is **invisible to grading**, and a level built on one is
 * won by ignoring it. `quiet-hats` was exactly that until `level.test.ts` grew the load-bearing
 * gate: its answer scored 100% with the `gain` tile never placed.
 *
 * What is teachable, then: the timing operators (tier 1) and the tier-3 controls — `s`, `speed`,
 * `cutoff`/`lpf`, `n`. `gain` stays in the tile catalogue because it is a real operator a player
 * will want; it stays out of every palette because offering it would mean offering a route to a
 * 100% that sounds wrong, which is P2's honest limit turned into a trap.
 */

/**
 * Level 1 teaches `*` and nothing else. The reference gives a kick and a snare on a plain
 * backbeat; the hole is the hat layer, and the only way to get eight hats from one tile is to
 * speed it up.
 */
const straightEight: Level = {
  id: 'straight-eight',
  name: 'Eight on the hat',
  brief: 'The hats are missing. Put them back — eight of them, evenly.',
  cps: 0.5,
  reference: KICK_SNARE,
  target: { name: 'hats', chain: ctlChain('s', 'hh', op('fast', lit(8))) },
  palette: ['s', 'fast'],
  maxSteps: 4,
  grid: rational(1n, 16n),
};

/**
 * Level 2 adds `lpf` — the same rhythm, darker. It replaced a `gain` level that the score could
 * not see; `lpf` writes `cutoff`, which is tier 3, so placing the tile is the only way to 100%.
 */
const darkHats: Level = {
  id: 'dark-hats',
  name: 'Take the edge off',
  brief: 'The hats are back, and they hiss. Round them off so they sit behind the kit.',
  cps: 0.5,
  reference: KICK_SNARE,
  target: { name: 'hats', chain: ctlChain('s', 'hh', op('fast', lit(8)), op('lpf', lit(400))) },
  palette: ['s', 'fast', 'lpf'],
  maxSteps: 4,
  grid: rational(1n, 16n),
};

/** Level 3 adds `euclid` — the first rhythm that cannot be spelled by repetition. */
const euclidLevel: Level = {
  id: 'euclid-three',
  name: 'Three against eight',
  brief: 'A clave, not a metronome: three hits spread evenly across eight steps.',
  cps: 0.5,
  reference: KICK_HATS,
  // ❗`rs`, not `rim` — `rim` is not a name in dirt-samples and plays nothing at all, silently.
  // See `@cimbaloop/sequencer-model/samples`; the whole level was mute and no test could tell.
  target: { name: 'clave', chain: ctlChain('s', 'rs', op('euclid', lit(3), lit(8))) },
  palette: ['s', 'fast', 'lpf', 'euclid'],
  maxSteps: 4,
  grid: rational(1n, 16n),
};

/** Level 4 adds `speed` — the first operator that changes a sample rather than when it plays. */
const dropTheOctave: Level = {
  id: 'drop-the-octave',
  name: 'Drop the octave',
  brief: 'That cymbal is thin and clipped. Make it deeper, and let it ring.',
  cps: 0.5,
  reference: KICK_SNARE,
  // `ho` is the open hat; `oh` is not a dirt-samples name either.
  target: { name: 'cymbal', chain: ctlChain('s', 'ho', op('fast', lit(2)), op('speed', lit(0.5))) },
  palette: ['s', 'fast', 'lpf', 'euclid', 'speed'],
  maxSteps: 4,
  grid: rational(1n, 16n),
};

/**
 * Level 5 adds `ply` — the one that separates "more often" from "more of each". `fast(3)` repeats
 * the *sequence*; `ply(3)` repeats each step in place, and no arrangement of the other tiles gets
 * there.
 */
const rollIt: Level = {
  id: 'roll-it',
  name: 'Roll it',
  brief: 'Every hit should land three times, in the space it used to take once.',
  cps: 0.5,
  reference: KICK_HATS,
  target: { name: 'toms', chain: ctlChain('s', 'bd sd', op('ply', lit(3))) },
  palette: ['s', 'fast', 'lpf', 'euclid', 'speed', 'ply'],
  maxSteps: 4,
  grid: rational(1n, 16n),
};

export const LEVELS: readonly Level[] = [
  straightEight,
  darkHats,
  euclidLevel,
  dropTheOctave,
  rollIt,
];
