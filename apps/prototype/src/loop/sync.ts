/**
 * Shared phase — `ROADMAP.md` R4.5 item 3.
 *
 * Asked for as: on a call together, hearing the same bar at the same time, so that *"that drum beat
 * needs more MEAT"* refers to something.
 *
 * ## What is already shared, and what is not
 *
 * **Tempo is shared by construction.** `cps` is a field on the song, so two instances of the same
 * document run at the same *rate* without anything being done about it.
 *
 * **Phase is shared by nothing.** `Cyclist.start()` sets `num_ticks_since_cps_change = 0` and
 * `num_cycles_at_cps_change = 0`, and `stop()` sets `lastEnd = 0` (`cyclist.mjs`) — so **cycle 0 is
 * the moment you pressed play**. Two people who started four seconds apart are four seconds apart for
 * ever, and nothing in the system ever converges them. `setPattern` does not touch the counter; only
 * a stop does. That is the same fact `songDoc`'s `origin` already works around locally, and this is
 * the same trick pointed at a clock somebody else can also see.
 *
 * ## The shape: a common clock, then a constant shift
 *
 * 1. **The server is the reference.** Everyone can reach it, there is no leader to elect, and it is
 *    the one clock every peer already has a socket to. Estimated by Cristian's algorithm over that
 *    socket — `offsetOf` below.
 * 2. **The canonical cycle position is a function of server time and `cps` alone**, so every peer
 *    computes the same one without talking to any other peer.
 * 3. **The correction is `δ = localCycle − canonical`, applied as `late(δ)`.**
 *
 * ❗**δ is constant in time, and that is what makes one measurement enough.** Both `localCycle` and
 * `canonical` advance at `cps` cycles per second, so their difference does not move. It moves only as
 * the two *clocks* diverge — the audio context's crystal against the system clock — which is drift,
 * measured in parts per million.
 *
 * ❗**Hence a button, not a service.** Continuous sync means something trimming playback rate against
 * a reference: a materially larger machine, running for ever, on the thread the scheduler wakes on,
 * and a new way for the music to stop. A press when it feels off costs nothing and cannot fight the
 * scheduler. P1 is what would pay for the other design.
 *
 * ❗**Changing the tempo invalidates a sync.** `canonical` is server-seconds × `cps`, and
 * server-seconds is a number around 1.8 × 10¹²; multiplying it by a *different* `cps` moves the
 * canonical position by an amount with no relation to the old one, while the local cyclist's counter
 * carries on smoothly from where it was. Both peers land somewhere, neither lands together. Press
 * sync again after a tempo change — `syncStale` is the predicate, and the readout says so.
 *
 * ## Not a problem: the call's own audio delay
 *
 * Each person hears their own local render, so equal cycle position means the same bar in both
 * rooms. Only the conversation about it is late, and that is what conversation is like.
 */

import type { Doc } from '@cimbaloop/loopgraph/ir';
import { period } from '@cimbaloop/loopgraph/period';
import { toNumber } from '@cimbaloop/loopgraph/rational';

/**
 * One round trip, four stamps — the NTP shape.
 *
 * `t1` and `t2` are separately reported even though this server answers synchronously and they are
 * almost always equal, because they are what makes the estimate *honest*: with only one server stamp
 * the algorithm has to assume the server spent no time thinking, and that assumption is invisible
 * when it is wrong.
 */
export interface TimeSample {
  /** Local clock when the request left. */
  t0: number;
  /** Server clock when it arrived. */
  t1: number;
  /** Server clock when the reply left. */
  t2: number;
  /** Local clock when the reply landed. */
  t3: number;
}

/**
 * Cristian's algorithm: how far ahead of this machine the server's clock is.
 *
 * `((t1 − t0) + (t2 − t3)) / 2`. It is exact when the two one-way delays are equal and wrong by half
 * their difference when they are not, which is what `roundTripOf` bounds.
 */
export function offsetOf(s: TimeSample): number {
  return (s.t1 - s.t0 + (s.t2 - s.t3)) / 2;
}

/** Time on the wire, with the server's own thinking taken out of it. */
export function roundTripOf(s: TimeSample): number {
  return s.t3 - s.t0 - (s.t2 - s.t1);
}

/**
 * The sample to believe: the one with the **smallest** round trip.
 *
 * ❗Not the average, and this is the one place the obvious statistic is the wrong one. Network delay
 * is bounded below and unbounded above — a sample can only ever be *late* — so a mean is dragged by
 * every queued packet and never pulled back. The quickest exchange is the one with the least room in
 * it for the asymmetry the algorithm cannot see. This is what NTP does and for this reason.
 */
export function bestSample(samples: readonly TimeSample[]): TimeSample | null {
  let best: TimeSample | null = null;
  for (const s of samples) {
    if (best === null || roundTripOf(s) < roundTripOf(best)) best = s;
  }
  return best;
}

/** What one press of sync learned about the two clocks. */
export interface ClockSync {
  /** How far ahead of this machine the server is, in milliseconds. */
  offsetMs: number;
  /** The round trip of the sample this came from. */
  roundTripMs: number;
  /**
   * How wrong `offsetMs` can be, in milliseconds — **the number the signoff asks to be stated**.
   *
   * Half the round trip, and that is a real bound rather than a guess: the true offset differs from
   * Cristian's estimate by half the difference between the two one-way delays, and neither delay can
   * be negative, so the error cannot exceed half the round trip.
   */
  toleranceMs: number;
  /** How many round trips were taken. Fewer than asked for means some failed. */
  samples: number;
}

export function clockSync(samples: readonly TimeSample[]): ClockSync | null {
  const best = bestSample(samples);
  if (best === null) return null;
  // A round trip cannot be negative. It reads as one when the two clocks are far enough apart that
  // the server's stamps bracket more than the local pair does — the estimate is still the best
  // available, but the *bound* on it has to stay a bound.
  const roundTripMs = Math.max(0, roundTripOf(best));
  return { offsetMs: offsetOf(best), roundTripMs, toleranceMs: roundTripMs / 2, samples: samples.length };
}

export interface PhaseInput {
  /** The scheduler's cycle position — `engine.now()`. */
  localCycle: number;
  /** The local wall clock, read as close to `localCycle` as the two calls allow. */
  localMs: number;
  /** From `ClockSync`. */
  offsetMs: number;
  cps: number;
  /**
   * A period of the playing pattern, in cycles.
   *
   * ❗**Only ever used to keep the number small, so erring upward is safe and erring downward is
   * not.** Any multiple of the true period gives the same music; a value that is *not* a multiple
   * leaves two peers agreeing on the beat and disagreeing about which bar it is in.
   * `packages/loopgraph`'s `period()` errs upward by design, which is why it is the right source.
   */
  period: number;
}

/**
 * The shift to hand `late()`, in cycles, in `[0, period)`.
 *
 * ❗**Reduced in milliseconds before it becomes cycles.** Server time is ~1.8 × 10¹² ms; turned
 * into cycles first it is ~10⁹, where a double's precision is about 10⁻⁷ and every `Fraction` built
 * from it carries a ten-digit numerator into the query path. Reducing first keeps every intermediate
 * value inside one period.
 *
 * ❗**Rounded to six places for the same reason `originShift` is** — a raw float off the audio clock
 * would otherwise put a seventeen-digit literal into a `Fraction`, and 10⁻⁶ of a cycle is two
 * microseconds at `cps` 0.5.
 */
export function phaseShift(input: PhaseInput): number {
  const { localCycle, localMs, offsetMs, cps } = input;
  const period = Number.isFinite(input.period) && input.period > 0 ? input.period : 1;
  if (!Number.isFinite(localCycle) || !Number.isFinite(localMs) || !Number.isFinite(offsetMs)) return 0;
  if (!Number.isFinite(cps) || cps <= 0) return 0;

  const periodMs = (period / cps) * 1000;
  const serverMs = localMs + offsetMs;
  const canonical = (mod(serverMs, periodMs) / 1000) * cps;
  return Number(mod(localCycle - canonical, period).toFixed(6));
}

/** Euclidean remainder — JS `%` keeps the sign of the dividend, and every use here needs `[0, m)`. */
function mod(x: number, m: number): number {
  return ((x % m) + m) % m;
}

/**
 * The longest shift worth asking `late` to carry, in cycles.
 *
 * `phaseShift` returns a value in `[0, period)`, so the period *is* the bound on the shift — and a
 * `late` of ten thousand cycles is a `Fraction` with a five-digit numerator on the query path of
 * every hap, for an alignment nobody can hear the far end of. 256 cycles is eight and a half minutes
 * at `cps` 0.5.
 */
export const MAX_SYNC_PERIOD = 256;

/**
 * A period of the playing document, in cycles — the modulus `phaseShift` reduces against.
 *
 * ❗**`period()` rather than the song's length, because the two differ exactly where it matters.**
 * `songDoc` wraps every entry in `ribbon(0, bars)`, so the arrangement's period really is its
 * length; `sectionDoc` does not, so **a row shorter than the grid is polymetric** and the section
 * comes round several times before the music does. That is one click away in this editor — and it is
 * the case where reducing against the wrong modulus leaves two peers on the same beat of different
 * bars, which sounds like the sync not having worked.
 *
 * ❗**Erring upward is safe here and erring downward is not**, which is why `period()` is the right
 * source: it is specified to return *a* period rather than the least one. Anything that is not
 * `exact` — an unknown op, a live signal, a period past the cap — falls back to what the caller
 * knows about its own transport, and that is a real degradation rather than a neutral default: a
 * fallback shorter than the truth aligns the grid and not the bar.
 */
export function periodOf(doc: Doc, fallback: number): number {
  const found = period(doc);
  if (found.kind !== 'exact') return fallback;
  const cycles = toNumber(found.cycles);
  if (!Number.isFinite(cycles) || cycles <= 0 || cycles > MAX_SYNC_PERIOD) return fallback;
  return cycles;
}

/**
 * Whether a recorded sync still describes the music.
 *
 * ❗The tempo is the one input a peer can change out from under a correction, and it does not
 * degrade the answer gently — see the note at the top of this file. Anything else that changes (a
 * new section, a repainted row, a track added) leaves δ correct, because δ is about the *clock*.
 */
export function syncStale(syncedAtCps: number, cps: number): boolean {
  return syncedAtCps !== cps;
}
