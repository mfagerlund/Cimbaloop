/**
 * What the grid lights up for a euclid chip — **taken from the engine, not computed a second time.**
 *
 * ❗The first version of this was a hand-written Bjorklund, and its differential test caught it
 * immediately: for `(2,5)` it lit steps 0 and 3 while Strudel plays 0 and 2, and `(4,9)` disagreed
 * in three places. Both readings are *a* euclidean rhythm; only one is the rhythm you are hearing.
 * `(3,8)` and `(5,8)` agreed, which is exactly why a hand-written one is dangerous — the cases
 * everybody checks by eye are the cases that divide evenly.
 *
 * This is the same lesson `rational.ts` records about `fromNumber`: a second implementation of
 * someone else's semantics is a silent disagreement waiting for the case nobody tried. Deriving the
 * display from the pattern that actually plays makes the agreement structural.
 *
 * Cost is one `evalDoc` and one one-cycle query per distinct `(hits, steps)`, memoised — the picker
 * offers a few dozen combinations in total.
 */
import type { MiniTree } from '@cimbaloop/loopgraph/ir';
import { call, chain, doc, layer, m, num, step } from '@cimbaloop/loopgraph/build';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { FULL_VOCABULARY, core, makeRuntime } from '../runtime.ts';

interface QueryHap {
  whole?: { begin: { valueOf(): number } };
  part: { begin: { valueOf(): number } };
}

const cache = new Map<string, boolean[]>();

export function euclidOnsets(hits: number, steps: number): boolean[] {
  if (!Number.isInteger(steps) || steps <= 0) return [];
  const k = Math.max(0, Math.min(Math.trunc(hits), steps));
  const key = `${k}/${steps}`;
  const cached = cache.get(key);
  if (cached) return cached;

  const out = Array.from({ length: steps }, () => false);
  if (k > 0) {
    const tree: MiniTree = { kind: 'euclid', child: step('x'), pulses: num(k), steps: num(steps) };
    const { pattern } = evalDoc(
      doc([layer(chain(call('s', m(tree))), { orbit: 1 })]),
      makeRuntime(FULL_VOCABULARY),
    );
    const state = new core.State(new core.TimeSpan(core.Fraction('0'), core.Fraction('1')), {});
    // `query`, never `queryArc` — the latter swallows exceptions and returns `[]`, which would
    // render as "this rhythm is silent" instead of as an error.
    for (const hap of (pattern as { query: (s: unknown) => QueryHap[] }).query(state)) {
      // Only haps with an onset sound; a fragment carried over from an earlier cycle is not a hit.
      if (hap.whole === undefined) continue;
      if (Number(hap.whole.begin.valueOf()) !== Number(hap.part.begin.valueOf())) continue;
      const i = Math.round(Number(hap.whole.begin.valueOf()) * steps);
      if (i >= 0 && i < steps) out[i] = true;
    }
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
