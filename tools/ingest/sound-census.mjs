/**
 * Which sounds the corpus actually plays — `corpus/sound-census.json`.
 *
 *   node tools/ingest/sound-census.mjs
 *
 * ❗**Generated, like `sample-pack.ts` and `period-histogram.json`, and for the same reason.** The
 * sound browser is about to lead with "what tunes use", which is a claim about a body of patterns
 * that is itself generated — so the ranking has to be re-derivable from the corpus rather than a
 * list somebody typed once and nobody re-counted. A curated list that has drifted from its evidence
 * is worse than an alphabetical one, because it looks like it knows something.
 *
 * ## Two populations, never merged
 *
 * `tunes` are the 31 finished pieces; `docs` are the ~500 teaching snippets. The period cap was
 * falsified by exactly this distinction — 93.8% of the docs fit inside 16 cycles and 2 of 27 tunes
 * did, and merging them made the cap look 88% survivable. The same trap is here in a different
 * shape: docs snippets measure **what is cheap to type in a one-liner**, which is `bd hh sd` far
 * more often than any tune's actual kit. They are counted because that contrast is informative, and
 * they are kept apart because averaging them is a lie.
 *
 * ## What "popularity" is counted in
 *
 * **Files, not occurrences.** `s("hh*16")` repeated eight times in one tune is one tune using `hh`,
 * not eight votes — otherwise the ranking measures how busy a hi-hat part is. Duplicates flagged by
 * the manifest (the German workshop pages carry byte-identical tunes) are dropped first.
 *
 * ❗**Variants are counted per `:n`, and that is the point rather than a detail.** A pack key is a
 * folder name: `cr` is six *rides*, `hh:1` is a crash and `hh:5` is a kick. A census that ranked
 * bare names would recommend `hh` as a hi-hat with a straight face. So the output carries the
 * variant histogram and `samples.ts`'s filenames are what turn it into a recommendation.
 *
 * ## What it deliberately does not do
 *
 * It does not execute anything, and it does not parse JavaScript — it is a regex over source text
 * (D11 governs the *importer*; this is a counter, and a mis-read here costs a wrong number rather
 * than a wrong pattern). Two known limits, both recorded in the output so nobody has to rediscover
 * them:
 *
 *  - **`bank()` is ignored.** `s("bd").bank("RolandTR909")` resolves `bd` in a completely different
 *    pack, so those names are counted as the dirt-samples ones they are not. Only the docs do this;
 *    the tunes are checked and reported.
 *  - **A template literal with a hole is skipped**, rather than counted with the hole in it.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CORPUS = join(ROOT, 'corpus');

/**
 * Every `s(…)` / `sound(…)` call's string argument.
 *
 * ❗The character before must not be an identifier one, or `.hs(` and `dogs(` match — but it **may**
 * be a dot, and the first version of this excluded dots to rule those out. `.s('sawtooth')` is the
 * commonest form there is, so the census came back with eighteen names and no oscillator at all, on
 * a corpus where seventeen tunes use one. A word boundary is the thing being tested, and `.` is on
 * the right side of it. The quote is captured so the close is the *same* quote.
 */
const CALLS = /(?:^|[^\w$])(?:s|sound)\(\s*(['"`])((?:[^\\]|\\.)*?)\1/g;

/** Mini-notation's structure, all of which separates one step name from the next. */
const SEPARATORS = /[\s[\]<>{}(),*/@!?|.%:]+/;

/**
 * The names and `:n` variants one `s(…)` argument plays.
 *
 * `~` is a rest and a bare number is a euclid argument or a replication count, so neither is a name.
 * A leading `-` likewise. What is left is a step name, which is exactly what `build.ts`'s narrow
 * step-name charset says it may be.
 */
function voicesIn(arg) {
  const out = [];
  for (const token of arg.split(/[\s[\]<>{}(),|]+/).filter(Boolean)) {
    // `bd:3*2` — the variant binds tighter than any operator after it.
    const m = /^([A-Za-z][\w-]*)(?::(\d+))?/.exec(token);
    if (m === null || m[1] === '~') continue;
    out.push({ name: m[1], variant: m[2] === undefined ? null : Number(m[2]) });
  }
  return out;
}

/**
 * The names a file **declares a source for itself** — anything given a URL or a file list in its own
 * `samples({…})` call.
 *
 * ❗**Not the same question as "can this editor play it", and the numbers make that obvious.** Three
 * tunes come out `local` on `bd`, and they are pinning dirt-samples' own `bd/BT0A0D0.wav` rather
 * than bringing anything new; `chop` declares a sound called `p` from a freesound URL and
 * `wavyKalimba` a `kalimba` from another. Only the second kind is unreachable here, and what decides
 * that is whether the name is in the vendored pack — an app-side question, answered where `PACK`
 * lives, not here. This flag is what *explains* an odd-looking name in the ranking; it does not
 * filter it.
 *
 * Over-inclusive within a file on purpose: a nested `{ kalimba: { c5: 'url' } }` marks `c5` too.
 * Being wrong that way costs a name that file did not play anyway.
 */
function localNames(src) {
  const local = new Set();
  const foreign = new Set();
  for (const at of [...src.matchAll(/\bsamples\(/g)]) {
    let depth = 0;
    let i = at.index + at[0].length - 1;
    for (; i < src.length; i++) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')' && --depth === 0) break;
    }
    const call = src.slice(at.index, i);
    // ❗**Per key, and the per-*call* version of this was wrong in a way that looked plausible.**
    // Marking every key of a call foreign because the call contains a URL somewhere made `bd`, `hh`
    // and `sn` foreign — `sampleDemo` declares a whole tidal kit and one freesound sound in the same
    // object, so the coarse read condemned the kit for the company it keeps. The names to drop are
    // the ones whose *own* value is a URL.
    for (const key of keyed(call)) {
      local.add(key.name);
      if (/https?:\/\//.test(key.value)) foreign.add(key.name);
    }
  }
  return { local, foreign };
}

/**
 * The top-level `key: value` pairs of the first object literal in a `samples(…)` call, with each
 * value's own text — nested objects and arrays included, so `dino: { b4: 'https://…' }` carries its
 * URL and `bd: ['bd/BT0A0D0.wav', …]` carries its list.
 *
 * Depth-tracked rather than regexed, because the whole point is telling one key's value from the
 * next one's, and that is precisely what a regex over a nested literal cannot do.
 *
 * ❗**Strings are skipped, and the version that did not was wrong on exactly the values this exists
 * to read.** `bass: 'https://cdn.freesound.org/…'` contains a colon, at depth 1, inside the string —
 * so the scanner took `https` for the next key, closed `bass` early and dropped it. Every foreign
 * declaration whose URL sat directly against its key vanished, which is most of them, and the count
 * that came back was plausible and half the truth.
 */
function keyed(call) {
  const open = call.indexOf('{');
  if (open === -1) return [];
  const out = [];
  let depth = 0;
  let key = null;
  let from = 0;
  for (let i = open; i < call.length; i++) {
    const c = call[i];
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      for (i++; i < call.length && call[i] !== quote; i++) if (call[i] === '\\') i++;
      continue;
    }
    if (c === '{' || c === '[') depth++;
    else if (c === '}' || c === ']') {
      if (--depth === 0) break;
    } else if (depth === 1 && c === ':') {
      const before = /['"]?([\w-]+)['"]?\s*$/.exec(call.slice(0, i));
      key = before === null ? null : before[1];
      from = i + 1;
    } else if (depth === 1 && c === ',' && key !== null) {
      out.push({ name: key, value: call.slice(from, i) });
      key = null;
    }
  }
  if (key !== null) out.push({ name: key, value: call.slice(from) });
  return out;
}

function census(entries) {
  /** name → { files: Set<id>, variants: Map<n, Set<id>>, local: Set<id> } */
  const seen = new Map();
  let withBank = 0;
  for (const { id, src } of entries) {
    if (/\.bank\(/.test(src)) withBank++;
    const { local, foreign } = localNames(src);
    for (const call of src.matchAll(CALLS)) {
      const arg = call[2];
      // A hole means the text is not the pattern; counting `${x}` as a name is worse than a gap.
      if (call[1] === '`' && arg.includes('${')) continue;
      for (const { name, variant } of voicesIn(arg)) {
        let at = seen.get(name);
        if (at === undefined) {
          seen.set(name, (at = { files: new Set(), variants: new Map(), local: new Set(), foreign: new Set() }));
        }
        at.files.add(id);
        if (local.has(name)) at.local.add(id);
        if (foreign.has(name)) at.foreign.add(id);
        if (variant !== null) {
          let v = at.variants.get(variant);
          if (v === undefined) at.variants.set(variant, (v = new Set()));
          v.add(id);
        }
      }
    }
  }
  /**
   * ❗**A union over names, which is a different number from summing them.** Ten tunes use
   * `sawtooth`, four `square` and three `triangle`, and that is seventeen *uses* across fewer than
   * seventeen tunes — a tune with a saw bass and a square lead is one tune. The repo's own note
   * says "17 of 31 use a built-in waveform", which is the sum wearing the union's clothes, and this
   * is what settles it.
   */
  const union = (test) =>
    new Set([...seen].filter(([name]) => test(name)).flatMap(([, at]) => [...at.files])).size;
  /** superdough's waveforms and their aliases — `synth.mjs`, including the alias pass at its foot. */
  const OSCILLATORS = /^(sawtooth|square|triangle|sine|saw|sqr|tri|sin|supersaw|pulse)$/;

  const sounds = [...seen]
    .map(([name, at]) => ({
      name,
      files: at.files.size,
      /** Of those files, how many defined this name themselves rather than using a pack's. */
      local: at.local.size,
      /**
       * ❗Of those, how many pointed it at **audio from outside any pack** — a `https://` URL.
       *
       * This is the distinction that decides whether a name belongs in a shortcut, and the reason
       * `local` alone was not enough. Two tunes play `sn` and both declare it — from dirt-samples'
       * own `sn/ST0T0S3.wav`, which is exactly what this editor's `sn` is, so those are two real
       * votes. Two tunes play `bass` and both declare it, one from freesound: the *name* collides
       * with a pack key neither of them is using, so those are no votes at all. Subtracting `local`
       * would have dropped `sn`; subtracting `foreign` drops the right one.
       */
      foreign: at.foreign.size,
      variants: Object.fromEntries(
        [...at.variants].sort((a, b) => a[0] - b[0]).map(([n, f]) => [n, f.size]),
      ),
    }))
    .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));
  return {
    files: entries.length,
    /** Files whose names resolve in a **different pack** — `s("bd").bank("RolandTR909")`. Their
     *  names are counted as the dirt-samples ones they are not, which is this census's one known
     *  mis-attribution and the reason the number is printed rather than assumed to be zero. */
    withBank,
    withOscillator: union((n) => OSCILLATORS.test(n)),
    withSoundfont: union((n) => n.startsWith('gm_')),
    sounds,
  };
}

const manifest = JSON.parse(readFileSync(join(CORPUS, 'manifest.json'), 'utf8'));
const load = (kind) =>
  manifest.patterns
    .filter((p) => !p.duplicateOf && p.kind === kind && p.lang === 'js')
    .map((p) => ({ id: p.id, src: readFileSync(join(CORPUS, 'patterns', p.file), 'utf8') }));

const out = {
  generatedBy: 'tools/ingest/sound-census.mjs',
  origin: manifest.origin,
  /** ❗Kept apart on purpose. See the header: merging these two is how the period cap was lost. */
  tunes: census(load('tune')),
  docs: census(load('docs')),
};

const path = join(CORPUS, 'sound-census.json');
writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote ${path}`);
console.log(`tunes: ${out.tunes.files} files, ${out.tunes.sounds.length} names, ${out.tunes.withBank} using bank()`);
console.log(`docs:  ${out.docs.files} files, ${out.docs.sounds.length} names, ${out.docs.withBank} using bank()`);
console.log('\ntop of the tunes:');
for (const s of out.tunes.sounds.slice(0, 20)) console.log(`  ${String(s.files).padStart(2)}  ${s.name}`);
