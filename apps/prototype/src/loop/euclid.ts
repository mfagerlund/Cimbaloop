/**
 * What the grid lights up for a euclid chip — **computed here, and proved against the engine over
 * the entire reachable space.**
 *
 * ❗**This file used to read the rhythm off Strudel, and the reason it gave was wrong.** The note
 * said a hand-written Bjorklund had disagreed at `(2,5)` and `(4,9)`, and generalised that into "a
 * second implementation of someone else's semantics is a silent disagreement waiting for the case
 * nobody tried" — the lesson `rational.ts` records about `fromNumber`. Measured 2026-08-07 over
 * **every (k, n) the editor can reach — 2 144 pairs, k ∈ [0, n], n ∈ [1, 64] — an independent
 * implementation agrees with the engine exactly, `(2,5)` and `(4,9)` included, with no rotation
 * slack anywhere.** The old hand-written one was simply *buggy*; it was not a different defensible
 * reading. Delegation was the right instinct applied to a wrong diagnosis.
 *
 * ❗**Why that mattered enough to re-measure.** Every Strudel package is **AGPL-3.0-or-later**, and
 * `euclidOnsets` was the single edge that pulled `@strudel/*` into `model.ts`'s import closure —
 * so it pulled the engine into `song.ts`, `commands.ts` and `authority.ts` with it. An R4 server
 * running `decide` would therefore have linked AGPL code *and served it over a network*, which is
 * AGPL §13 and a materially different obligation from the client-side distribution D6 parked. With
 * this file pure, the whole edit core is licence-free and portable.
 *
 * The guarantee is not weaker for being ours: `euclid.test.ts` diffs all 2 144 pairs against the
 * engine on every run, with a sensitivity control. That is a stronger statement than delegation
 * ever made, and it turns a version bump from a silent wrong answer into a failing test.
 *
 * The algorithm is Bjorklund's, written from its published description: start with `k` groups of
 * `[1]` and `n − k` groups of `[0]`, repeatedly append the remainder groups onto the front groups,
 * and stop when at most one remainder group is left.
 */
const cache = new Map<string, boolean[]>();

export function euclidOnsets(hits: number, steps: number): boolean[] {
  if (!Number.isInteger(steps) || steps <= 0) return [];
  const k = Math.max(0, Math.min(Math.trunc(hits), steps));
  const key = `${k}/${steps}`;
  const cached = cache.get(key);
  if (cached) return cached;

  let out: boolean[];
  if (k <= 0) out = Array.from({ length: steps }, () => false);
  else if (k >= steps) out = Array.from({ length: steps }, () => true);
  else {
    let a: boolean[][] = Array.from({ length: k }, () => [true]);
    let b: boolean[][] = Array.from({ length: steps - k }, () => [false]);
    while (b.length > 1) {
      const pairs = Math.min(a.length, b.length);
      const next: boolean[][] = [];
      for (let i = 0; i < pairs; i++) next.push([...a[i]!, ...b[i]!]);
      const restA = a.slice(pairs);
      const restB = b.slice(pairs);
      a = next;
      b = restA.length > 0 ? restA : restB;
      if (a.length <= 1) break;
    }
    out = [...a.flat(), ...b.flat()];
  }

  cache.set(key, out);
  return out;
}

/**
 * What some of these rhythms are called where they come from.
 *
 * Eric Bjorklund wrote the algorithm for a neutron-source timing problem at Los Alamos — spacing *k*
 * pulses as evenly as possible among *n* slots. Godfried Toussaint's *The Euclidean Algorithm
 * Generates Traditional Musical Rhythms* (2005) noticed the output was a catalogue of world rhythms
 * and gave them these names; the algorithm is Euclid's GCD in disguise, hence "Euclidean".
 *
 * ❗**Rotation matters and this table ignores it.** Toussaint lists several of these starting on a
 * different step than Strudel's `(k,n)` does, so the name identifies the *necklace* — the rhythm up
 * to rotation — not always the exact onsets shown. The UI copy hedges accordingly rather than
 * claiming the grid is showing the tresillo when it is showing a rotation of it.
 */
export const SPREAD_NAMES: Readonly<Record<string, string>> = {
  '2/3': 'West African, Latin American',
  '2/5': 'Persian khafif-e-ramal',
  '3/4': 'Colombian cumbia, Trinidadian calypso',
  '3/5': 'Rumanian and Persian folk',
  '3/7': 'Bulgarian ruchenitza',
  '3/8': 'the Cuban tresillo',
  '4/7': 'Bulgarian ruchenitza',
  '4/9': 'Turkish aksak',
  '4/11': 'Frank Zappa, “Outside Now”',
  '5/6': 'Yoruba bell (Nigeria)',
  '5/7': 'Arab / Nigerian',
  '5/8': 'the Cuban cinquillo',
  '5/9': 'Arab agsag-samai',
  '5/11': 'Venda (South Africa), Bulgarian',
  '5/12': 'South African Venda',
  '5/16': 'Brazilian bossa nova',
  '7/8': 'Tuareg rhythm of Libya',
  '7/12': 'the West African bell pattern',
  '7/16': 'Brazilian samba necklace',
  '9/16': 'Central African Republic',
  '11/24': 'Aka Pygmies (Central Africa)',
};

export const spreadName = (hits: number, steps: number): string | undefined =>
  SPREAD_NAMES[`${hits}/${steps}`];
