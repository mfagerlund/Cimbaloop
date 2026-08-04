/**
 * The live-state signal filter — `specs/security.md` §8.
 *
 * Two mechanisms, and the distinction between them is the whole point:
 *
 * - `DENIED_NAMES` is the **fast filter**. It is an enumeration, and enumerations lose: `ref()`
 *   is a public export of `@strudel/core`, so any pattern builds its own live-state signal in
 *   one line and never touches a name on this list.
 * - `checkDeterminism` is the **gate**. Query twice at different wall-clock times with an
 *   identical `State`, require identical haps.
 *
 * The gate is not the test P8 rejected. P8 dismissed query-twice-and-diff for detecting
 * *stochastic* patterns and was right — those are deterministic and pass it. Live-state patterns
 * are not deterministic and fail it. Same shape, opposite verdicts.
 */

/** §8's table, as names. Not claimed exhaustive ([S6]); the rule is categorical. */
export const DENIED_NAMES: ReadonlySet<string> = new Set([
  // core/signal.mjs — all four spellings, because both casings are exported
  'mouseX', 'mousex', 'mouseY', 'mousey',
  'keyDown',
  // …and an OPERATOR, which a deny-list written over `Source = Signal(name)` misses entirely
  'whenKey',
  // core/pattern.mjs — the generic hazard every other live-state pattern is built on
  'ref',
  // core/impure.mjs — "file of shame"; its module-level map mutates during scheduler queries
  'timeline',
  // codemirror — transpiler-INJECTED, so it appears in corpus source as a plain slider(0.5)
  'slider', 'sliderWithID',
  // midi
  'midin', 'midiIn', 'ccIn', 'noteIn',
  // gamepad
  'gamepad',
  // motion — enableMotion plus the families below
  'enableMotion',
]);

/**
 * The `@strudel/motion` exports, **enumerated from the package rather than guessed**.
 *
 * ❗ This replaced a set of prefix stems (`rot`, `acc`, `ori`, `grav`, `absOri`, and the long
 * spellings). The prefixes were the original design and they were wrong in the direction that
 * matters least but is still wrong: `rot` denied hydra's visual `.rotate(0.18)`, a real false
 * positive found by running the filter over the vendored corpus
 * (`learn/hydra.mdx#L14`). Measured at `codeberg.org/uzu/strudel@ebc25467`, `packages/motion`.
 */
export const DENIED_MOTION: ReadonlySet<string> = new Set([
  'accelerationX', 'accelerationY', 'accelerationZ', 'accX', 'accY', 'accZ',
  'gravityX', 'gravityY', 'gravityZ', 'gravX', 'gravY', 'gravZ',
  'orientationAlpha', 'orientationBeta', 'orientationGamma',
  'orientationA', 'orientationB', 'orientationG', 'oriA', 'oriB', 'oriG',
  'orientationX', 'orientationY', 'orientationZ', 'oriX', 'oriY', 'oriZ',
  'absoluteOrientationAlpha', 'absoluteOrientationBeta', 'absoluteOrientationGamma',
  'absoluteOrientationX', 'absoluteOrientationY', 'absoluteOrientationZ',
  'absOriA', 'absOriB', 'absOriG', 'absOriX', 'absOriY', 'absOriZ',
  'rotationAlpha', 'rotationBeta', 'rotationGamma', 'rotA', 'rotB', 'rotG',
  'rotationX', 'rotationY', 'rotationZ', 'rotX', 'rotY', 'rotZ',
]);

/**
 * The one prefix family that survives, because `@strudel/gamepad` really is open-ended:
 * `gamepad0`, `gamepadButton3`, per-axis and toggle variants are generated, not exported one
 * by one. `gamepad` is not a word that occurs innocently in a pattern, so the prefix is safe.
 */
export const DENIED_PREFIXES: readonly string[] = ['gamepad'];

/**
 * Explicitly NOT denied. These are pure functions of `(t, controls.randSeed)`; they belong on
 * O9's *ungradability* list, which is a different list for a different reason. Kept as data so
 * that a future widening of the prefix families cannot quietly swallow them — `rot` would
 * otherwise catch `rotL`/`rotR`, which are pure time rotations.
 */
export const NOT_DENIED: ReadonlySet<string> = new Set([
  'rand', 'rand2', 'irand', 'brand', 'brandBy', 'perlin', 'berlin',
  'choose', 'chooseWith', 'chooseCycles', 'wchoose', 'wchooseCycles',
  'randcat', 'wrandcat', 'shuffle', 'scramble', 'degradeBy', 'sometimesBy',
  'time', 'sine', 'saw', 'square', 'tri', 'isaw', 'cyclesPer', 'per', 'perx',
  'rotL', 'rotR', 'room', 'roomsize', 'rolled', 'root', 'orbit', 'octave',
]);

export function isDeniedName(name: string): boolean {
  if (NOT_DENIED.has(name)) return false;
  if (DENIED_NAMES.has(name) || DENIED_MOTION.has(name)) return true;
  return DENIED_PREFIXES.some((p) => name.startsWith(p));
}

/** Every denied identifier in a set of names — the importer's and the corpus filter's check. */
export function findDeniedNames(names: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const n of names) if (isDeniedName(n)) out.add(n);
  return [...out].sort();
}

// -- the behavioural gate --------------------------------------------------------------------

export interface DeterminismResult {
  deterministic: boolean;
  /** Present when the two probes disagreed: the fingerprints, for the rejection reason. */
  diff?: { first: string; second: string };
}

/**
 * Query twice with an identical `State` and require identical output.
 *
 * `probe` must perform the *same* query both times — same span, same controls, same seed — and
 * return a stable fingerprint of the haps. The caller supplies it because this module deliberately
 * does not depend on Strudel.
 *
 * `delayMs` must be long enough for live state to plausibly change. Zero would pass a
 * mouse-reading pattern whenever the pointer happened to be still, which is most of the time —
 * so the gate is only as good as the wait, and a wait cannot prove absence. It is a filter with
 * false negatives, not a proof; §8 says as much, and the Tier N stubs are what actually make
 * analysis deterministic.
 */
export async function checkDeterminism(
  probe: () => string | Promise<string>,
  options: { delayMs?: number; probes?: number } = {},
): Promise<DeterminismResult> {
  const delayMs = options.delayMs ?? 50;
  const probes = Math.max(2, options.probes ?? 2);

  const first = await probe();
  for (let i = 1; i < probes; i++) {
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    const next = await probe();
    if (next !== first) return { deterministic: false, diff: { first, second: next } };
  }
  return { deterministic: true };
}
