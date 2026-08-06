/**
 * The value-key whitelist — `specs/equiv.md` §4 — and the control fan-out table §5.4 needs.
 *
 * This is **data, and it is versioned**. §8: the whitelist grows only at a major bump, and only
 * accompanied by a re-run over every curated level reporting which known-good `matchPct` values
 * changed. It lives in its own file so that growth is visible in a diff rather than buried in the
 * canonicaliser.
 *
 * Keys not listed here are dropped from the value key, their names recorded in `NormHap.unknown`
 * and raised as `unknownKey`. That is deliberate and not an error: real corpus patterns carry
 * controls we have not classified, and an erroring oracle is an unused oracle.
 */

/** §4's tier rule, stated so the table below is derived rather than asserted. */
export type Tier = 2 | 3 | 4;

export interface ControlSpec {
  /** `'pitchOrIndex'` is `n` alone — §6.2 decides its tier per hap, from the hap. */
  tier: Tier | 'pitchOrIndex';
  type: 'num' | 'str';
  /** §5.3. Only meaningful for `type: 'num'`. */
  quantum?: number;
}

/** §5.3's default for a numeric key with no entry of its own. */
export const DEFAULT_QUANTUM = 1e-6;

const num = (tier: Tier, quantum = DEFAULT_QUANTUM): ControlSpec => ({ tier, type: 'num', quantum });
const str = (tier: Tier): ControlSpec => ({ tier, type: 'str' });

/**
 * §4's table, verbatim, plus the two keys §5.4's completeness rule adds (marked ❗).
 *
 * The tier rule: **tier 3 changes which sound is playing** — source selection, envelope, filter.
 * **Tier 4 changes how much of it there is and where it sits** — level, position, sends.
 */
export const WHITELIST: ReadonlyMap<string, ControlSpec> = new Map<string, ControlSpec>([
  // ── tier 2: pitch ────────────────────────────────────────────────────────────────────────
  ['note', { tier: 2, type: 'num', quantum: DEFAULT_QUANTUM }],
  ['n', { tier: 'pitchOrIndex', type: 'num', quantum: DEFAULT_QUANTUM }],

  // ── tier 3: which sound ──────────────────────────────────────────────────────────────────
  ['s', str(3)],
  ['bank', str(3)],
  ['cutoff', num(3, 1e-3)],
  ['resonance', num(3, 1e-4)],
  ['lpenv', num(3, 1e-4)],
  ['hcutoff', num(3, 1e-3)],
  ['hresonance', num(3, 1e-4)],
  // ❗ Not in §4's table. `hcutoff` is registered as `['hcutoff','hresonance','hpenv']`, so
  // `.hpf("800:.5:2")` writes `hpenv` and §4 as written would drop it. See FANOUT below.
  ['hpenv', num(3, 1e-4)],
  ['attack', num(3)],
  ['decay', num(3)],
  ['sustain', num(3)],
  ['release', num(3)],
  /**
   * ❗**Added at 2.0.0**, and the four lines above are why it is a separate entry rather than an
   * oversight corrected: `attack`/`decay`/`sustain`/`release` are the **amplitude** envelope, and
   * `lpattack` is the *filter* envelope's — a different envelope on a different parameter, and
   * whitelisting one says nothing about the other.
   *
   * Tier 3 by §4's rule as stated at the head of this table — it shapes the filter, so it changes
   * *which sound is playing* rather than how much of it there is. That puts it inside `matchPct`,
   * beside `cutoff`, `resonance` and `lpenv`.
   *
   * Admitted because the vendored corpus sets it in **all seven** of its `lpenv` uses, at 0.1–0.2 s
   * against superdough's 5 ms default — so before this, a filter envelope that swells and one that
   * snaps were *equal*, which the re-validation measured at exactly 100% on all five curated levels
   * (`apps/prototype/src/revalidate.test.ts`). Unlike `hpenv` and `shapevol` below it is not a
   * fan-out completion: `lpattack` is `registerControl('lpattack','lpa')`, a single name.
   */
  ['lpattack', num(3)],
  ['clip', num(3)],
  ['legato', num(3)],
  ['speed', num(3)],
  ['begin', num(3)],
  ['end', num(3)],
  ['unit', str(3)],

  // ── tier 4: how much, and where in the mix ───────────────────────────────────────────────
  ['gain', num(4)],
  ['velocity', num(4)],
  ['pan', num(4)],
  ['room', num(4)],
  ['size', num(4)],
  ['delay', num(4)],
  ['delaytime', num(4)],
  ['delayfeedback', num(4)],
  ['dry', num(4)],
  ['shape', num(4)],
  // ❗ Not in §4's table, for the same reason: `shape` is `['shape','shapevol']`.
  ['shapevol', num(4)],
  ['crush', num(4)],
  ['coarse', num(4)],
  ['vowel', str(4)],
]);

/**
 * Excluded **on purpose**, and the exclusion is part of the version (§4).
 *
 * `orbit` is the load-bearing one: Phase 4 rewrites it per layer under P9, so including it makes
 * every level unwinnable. It is also, per §9, slightly dangerous — Spike D measured that orbit
 * assignment is audible, so two patterns this relation calls equal can sound different. That is
 * the right trade (we grade the layer, not the bus) but it is why the candidate filter, not
 * `equiv`, is what keeps the gap from mattering.
 */
export const EXCLUDED: ReadonlySet<string> = new Set([
  'orbit',
  'color',
  'colour',
  'pianoroll',
  'label',
  'activeLabel',
]);

/**
 * §5.4, the corrected form. **`createParam` fans out before the hap exists**, so this is not a
 * transform `equiv` applies — it is a *completeness constraint on the whitelist above*.
 *
 * `createParam` (`@strudel/core/controls.mjs:10-38`) spreads an **array** value across the
 * registered names positionally, and mini-notation's `:` is what produces the array. Enumerated
 * from `registerControl([…])` at `@strudel/core@1.2.6` — 19 call sites, all of them:
 *
 *     lpf("800:0.5")      -> {cutoff: 800, resonance: 0.5}
 *     room(".5:8")        -> {room: 0.5, size: 8}
 *     s("bd:3:0.8")       -> {s: 'bd', n: 3, gain: 0.8}
 *
 * The rule this table enforces (see `controls.test.ts`): **if a primary is whitelisted, every key
 * it can fan out to must be whitelisted or explicitly excluded** — otherwise an emitted
 * `.lpf("800:.5")` silently loses its resonance and the oracle passes a lossy roundtrip. Applying
 * it to §4's table is what surfaced `hpenv` and `shapevol` as gaps.
 */
export const FANOUT: ReadonlyMap<string, readonly string[]> = new Map([
  ['s', ['s', 'n', 'gain']],
  ['note', ['note', 'n']],
  ['bandf', ['bandf', 'bandq', 'bpenv']],
  ['tremolo', ['tremolo', 'tremolodepth', 'tremoloskew', 'tremolophase']],
  ['pw', ['pw', 'pwrate', 'pwsweep']],
  ['cutoff', ['cutoff', 'resonance', 'lpenv']],
  ['vib', ['vib', 'vibmod']],
  ['vibmod', ['vibmod', 'vib']],
  ['hcutoff', ['hcutoff', 'hresonance', 'hpenv']],
  ['delay', ['delay', 'delaytime', 'delayfeedback']],
  ['label', ['label', 'activeLabel']],
  ['mode', ['mode', 'anchor']],
  ['room', ['room', 'size']],
  ['ir', ['ir', 'i']],
  ['shape', ['shape', 'shapevol']],
  ['distort', ['distort', 'distortvol', 'distorttype']],
  [
    'compressor',
    ['compressor', 'compressorRatio', 'compressorKnee', 'compressorAttack', 'compressorRelease'],
  ],
  ['color', ['color', 'colour']],
  ['transient', ['transient', 'transsustain']],
]);

export const isWhitelisted = (key: string): boolean => WHITELIST.has(key);

/** §5.3. Unlisted numeric cases fall back to `DEFAULT_QUANTUM`. */
export const quantumFor = (key: string): number => WHITELIST.get(key)?.quantum ?? DEFAULT_QUANTUM;
