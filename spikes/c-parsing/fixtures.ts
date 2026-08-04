/**
 * A stand-in corpus for Spike C.
 *
 * **This is not the corpus.** Spike C's real gate — "100% of the corpus parses as plain JS" —
 * needs the community tunes, and they are not in this repo: the census that produced D9 read
 * `tunes.mjs` from the upstream Strudel tree, which is not published to npm and was not vendored
 * here. Until it is, these fixtures test the *mechanism* on constructs the census reported as
 * present (with counts), not the population.
 *
 * Each one is written to exercise something the importer must survive, and the shapes are drawn
 * from the census: `$:` layers (78 occurrences across 18 docs files), colon-packed sample names,
 * euclid inside mini-notation (24 literals / 13 tunes), `off` (15), `scale` (23), `stack` (27),
 * preamble `samples()`/`setcps`, comments, and arrow-function operator arguments.
 */
export interface Fixture {
  name: string;
  source: string;
  /** What this fixture is here to prove. */
  note: string;
}

export const FIXTURES: Fixture[] = [
  {
    name: 'bare-expression',
    note: 'the simplest possible pattern — a single trailing expression',
    source: `s("bd sn bd sn")`,
  },
  {
    name: 'chained',
    note: 'chained operators with numeric and mini-notation arguments',
    source: `s("bd*2 [~ sn]").fast(2).gain(0.8).lpf("<400 800>")`,
  },
  {
    name: 'dollar-layers',
    note: '$: layers — the dominant idiom in the docs corpus, and a LabeledStatement in JS',
    source: `setcps(0.5)

$: s("bd*4").bank("RolandTR909")
$: s("~ cp").room(0.3)
$: note("c3 eb3 g3").s("sawtooth").cutoff(600)`,
  },
  {
    name: 'named-and-muted-layers',
    note: 'labels carry name, mute (leading/trailing _) and solo (leading S) — a stack cannot',
    source: `drums: s("bd sn")
_bass: note("c2 g2").s("sawtooth")
Slead: note("c4 e4 g4")`,
  },
  {
    name: 'stack-form',
    note: 'the other spelling of the same construct',
    source: `stack(
  s("bd*4"),
  s("~ cp"),
  note("c3 g3").slow(2)
)`,
  },
  {
    name: 'preamble-and-binds',
    note: 'a real preamble binds more than patterns — samples(), setcps(), const',
    source: `samples('github:tidalcycles/dirt-samples')
setcpm(120)
const bass = note("c2 [eb2 g2]").s("sawtooth")

$: bass.lpf(sine.range(200, 2000).slow(4))
$: s("bd(3,8,2)")`,
  },
  {
    name: 'comments',
    note: 'comments in every position the importer has to decide about',
    source: `// a leading comment, attached to the document
samples('github:tidalcycles/dirt-samples') // trailing on a preamble statement

/* a block comment
   over two lines */
$: s("bd sn") // trailing on a layer
  .fast(2)    // INSIDE a chain — this one has no IR home
  .gain(.8)`,
  },
  {
    name: 'lambdas-and-oprefs',
    note: 'operator arguments that are functions: off(t, f), jux(rev), every(n, f)',
    source: `$: note("c3 e3 g3 b3")
  .off(1/8, x => x.add(note(12)).gain(.5))
  .jux(rev)
  .every(4, x => x.fast(2))`,
  },
  {
    name: 'scale-and-euclid',
    note: 'the two constructs the census found most: scale (23) and euclid inside mini (24)',
    source: `$: n("0 2 4 [6 7]").scale("C:minor").s("piano")
$: s("hh(5,8,1) bd(3,8)")`,
  },
  {
    name: 'template-literal',
    note: 'a template literal with an interpolation — D11 reason 4',
    source: 'const n = 3;\n$: s(`bd*${n} sn`)',
  },
];

/** Sources that are valid JS but that mini-notation cannot parse — D11 reason 3. */
export const BAD_MINI = `$: s("bd [ sn")
$: s("cp*2")`;
