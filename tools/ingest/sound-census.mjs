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
 * Where `s(` / `sound(` starts.
 *
 * ❗The character before must not be an identifier one, or `.hs(` and `dogs(` match — but it **may**
 * be a dot, and the first version of this excluded dots to rule those out. `.s('sawtooth')` is the
 * commonest form there is, so the census came back with eighteen names and no oscillator at all, on
 * a corpus where twelve tunes use one. A word boundary is the thing being tested, and `.` is on the
 * right side of it.
 */
const CALLS = /(?:^|[^\w$])(s|sound)\(/g;

/**
 * The index just past the `)` that closes the `(` at `open`, or `-1`.
 *
 * ❗Balanced and string-aware, where the first version matched a *single string literal* directly
 * after the paren. That form is the common one and not the only one, and the three it missed are all
 * in the corpus — see `argumentsOf`. Strings are skipped because a `)` or a `:` inside one is text,
 * which is the bug `keyed` had from the other direction.
 */
function closeOf(src, open) {
  let depth = 0;
  for (let i = open; i < src.length; i++) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      for (i++; i < src.length && src[i] !== quote; i++) if (src[i] === '\\') i++;
      continue;
    }
    if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return i;
  }
  return -1;
}

/** Every plain string literal in a slice, skipping any template that carries a hole. */
function literals(text) {
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const quote = text[i];
    if (quote !== "'" && quote !== '"' && quote !== '`') continue;
    const from = ++i;
    for (; i < text.length && text[i] !== quote; i++) if (text[i] === '\\') i++;
    const body = text.slice(from, i);
    // A hole means the text is not the pattern; counting `${x}` as a name is worse than a gap.
    if (quote === '`' && body.includes('${')) continue;
    out.push(body);
  }
  return out;
}

/**
 * The start of the expression a `.s()` is applied to — walked backwards from the dot.
 *
 * ❗**This exists because the pattern-first form has no argument at all**, and it is not exotic:
 * `stack("<bd!3>", "hh*4", "~ <sn!3>").s()` is how `sampleDrums` plays its whole kit, and
 * `fastcat("bd hh hh", …).sound()` is how two of the stepwise docs pages do. The counter used to see
 * nothing there, so `bd`, `hh` and `sn` were each one tune short — not enough to change what the
 * browser recommends, and enough to make three numbers printed in a docblock wrong.
 */
function receiverStart(src, dot) {
  let depth = 0;
  for (let i = dot - 1; i >= 0; i--) {
    const c = src[i];
    if (c === "'" || c === '"' || c === '`') {
      const quote = c;
      for (i--; i >= 0 && src[i] !== quote; i--);
      continue;
    }
    if (c === ')' || c === ']' || c === '}') depth++;
    else if (c === '(' || c === '[' || c === '{') {
      if (depth === 0) return i + 1;
      depth--;
    } else if (depth === 0 && !/[\w$.]/.test(c)) return i + 1;
  }
  return 0;
}

/**
 * The text every `s(…)` / `sound(…)` in a file is naming its sounds from.
 *
 * Three forms, and the first version of this read only the first:
 *  - `s("bd hh")` — the argument is a literal.
 *  - `s(seq("bd", "hh"))` — the argument is an expression; its literals are the names.
 *  - `stack("bd*2", "hh*4").s()` — **no argument**, and the receiver's literals are the names.
 *
 * Taking every literal inside the argument rather than only a leading one is safe here for a reason
 * worth stating: this is a census of `s()`, and every string inside an `s()` argument in this corpus
 * *is* a sound pattern. It would not be safe applied to `note()`.
 */
function argumentsOf(src) {
  const out = [];
  for (const m of src.matchAll(CALLS)) {
    const open = m.index + m[0].length - 1;
    const close = closeOf(src, open);
    if (close === -1) continue;
    const arg = src.slice(open + 1, close);
    const found = literals(arg);
    if (found.length > 0) {
      out.push(...found);
      continue;
    }
    // Empty parentheses only — an argument that is a variable names nothing this can read, and
    // walking left from it would collect the whole preceding chain's strings on a guess.
    if (arg.trim() !== '') continue;
    const name = m.index + m[0].length - 1 - m[1].length;
    if (src[name - 1] !== '.') continue;
    out.push(...literals(src.slice(receiverStart(src, name - 1), name - 1)));
  }
  return out;
}

/**
 * The names and `:n` variants one sound pattern plays.
 *
 * A bare number is a euclid argument or a replication count, so it is not a name; `~` is a rest and
 * cannot match, because a name starts with a letter. What is left is a step name, which is exactly
 * what `build.ts`'s narrow step-name charset says it may be.
 */
function voicesIn(arg) {
  const out = [];
  for (const token of arg.split(/[\s[\]<>{}(),|]+/).filter(Boolean)) {
    // `bd:3*2` — the variant binds tighter than any operator after it.
    const m = /^([A-Za-z][\w-]*)(?::(\d+))?/.exec(token);
    if (m === null) continue;
    out.push({ name: m[1], variant: m[2] === undefined ? null : Number(m[2]) });
  }
  return out;
}

/**
 * Every filename the vendored pack has, across all its keys.
 *
 * ❗**Read back from `sample-pack.ts`, which `extract-samples.mjs` two files over generates**, so the
 * coupling stays inside this directory. It is the only way to answer the question `outside` asks.
 */
function packFiles() {
  const src = readFileSync(join(ROOT, 'apps', 'prototype', 'src', 'loop', 'sample-pack.ts'), 'utf8');
  const out = new Set();
  // `['bd', ['BT0A0A7', 'BT0AAD0', …]],` — one entry per line, the generator's own format.
  for (const entry of src.matchAll(/\[\s*'[^']*',\s*\[([^\]]*)\]/g)) {
    for (const file of entry[1].matchAll(/'([^']*)'/g)) out.add(file[1]);
  }
  return out;
}

/** `'samples/tidal/sn/ST0T0S3.wav'` → `'ST0T0S3'`. */
const basename = (path) => path.split(/[/\\]/).pop().replace(/\.[a-z0-9]+$/i, '');

/**
 * The names a file **declares a source for itself**, and which of those point at audio the vendored
 * pack does not have.
 *
 * ❗**`outside` is decided by the FILENAME, not by the host, and the version that asked about the
 * host was right by accident.** It flagged a value containing `https?://` — under which `sn` came
 * back clean and was admitted to the browser's shortcut. But `blippyRhodes` and `undergroundPlumber`
 * both fetch `sn/ST0T0S3.wav` from a personal Vercel mirror, with the URL in `samples()`' *second*
 * argument where that test never looked. Read the host and `sn` is foreign; read the filename and it
 * is `ST0T0S3`, which is exactly the file this editor's `sn` plays. The second is the question that
 * was always meant — **does this tune play audio our pack has** — and it does not care who serves it.
 *
 * The contrast is `bass`: `dinofunk` and `randomBells` declare `614637_2434927-hq` and
 * `608286_13074022-lq` from freesound, which are in no pack, so the *name* collides with a pack key
 * neither of them is using and neither is a vote.
 *
 * Over-inclusive within a file on purpose: a nested `{ kalimba: { c5: 'url' } }` marks `c5` too.
 * Being wrong that way costs a name that file did not play anyway.
 */
function localNames(src, pack) {
  const local = new Set();
  const outside = new Set();
  for (const at of [...src.matchAll(/\bsamples\(/g)]) {
    const close = closeOf(src, at.index + at[0].length - 1);
    if (close === -1) continue;
    for (const key of keyed(src.slice(at.index, close))) {
      local.add(key.name);
      const files = literals(key.value).map(basename);
      // No file at all is a `samples('github:…')` form with nothing named — not a declaration of
      // this key, so it says nothing either way.
      if (files.length > 0 && !files.some((f) => pack.has(f))) outside.add(key.name);
    }
  }
  return { local, outside };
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
 *
 * ❗**And the last key's value stops at the brace, not at the end of the call.** `samples({…},
 * 'https://loophole-letters.vercel.app/…')` puts a URL *after* the object, and a final key with no
 * trailing comma used to slice to the end of the whole call and swallow it — so whether a name
 * looked like it came from outside depended on whether it happened to be written last.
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
      if (--depth === 0) {
        if (key !== null) out.push({ name: key, value: call.slice(from, i) });
        return out;
      }
    } else if (depth === 1 && c === ':') {
      const before = /['"]?([\w-]+)['"]?\s*$/.exec(call.slice(0, i));
      key = before === null ? null : before[1];
      from = i + 1;
    } else if (depth === 1 && c === ',' && key !== null) {
      out.push({ name: key, value: call.slice(from, i) });
      key = null;
    }
  }
  return out;
}

function census(entries, pack) {
  /** name → { files, variants, local, outside }, each a Set of file ids */
  const seen = new Map();
  let withBank = 0;
  for (const { id, src } of entries) {
    if (/\.bank\(/.test(src)) withBank++;
    const { local, outside } = localNames(src, pack);
    for (const arg of argumentsOf(src)) {
      for (const { name, variant } of voicesIn(arg)) {
        let at = seen.get(name);
        if (at === undefined) {
          seen.set(name, (at = { files: new Set(), variants: new Map(), local: new Set(), outside: new Set() }));
        }
        at.files.add(id);
        if (local.has(name)) at.local.add(id);
        if (outside.has(name)) at.outside.add(id);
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
      /** Of those files, how many declared a source for this name themselves. */
      local: at.local.size,
      /**
       * ❗Of those, how many named a file **the vendored pack does not have** — the number a
       * shortcut has to subtract.
       *
       * Two tunes play `sn` and both declare it, from `sn/ST0T0S3.wav`, which is exactly the file
       * this editor's `sn` plays: two real votes, however it is served. Two tunes play `bass` and
       * both name freesound uploads: the *name* collides with a pack key neither of them is using,
       * so neither is a vote. See `localNames` for why this asks about the filename and not about
       * the host — the version that asked about the host got `sn` right by not looking.
       */
      outside: at.outside.size,
      variants: Object.fromEntries(
        [...at.variants].sort((a, b) => a[0] - b[0]).map(([n, f]) => [n, f.size]),
      ),
    }))
    .sort((a, b) => b.files - a.files || a.name.localeCompare(b.name));
  return {
    files: entries.length,
    /**
     * Files whose names resolve in a **different pack** — `s("bd").bank("RolandTR909")`.
     *
     * ❗This census's one remaining mis-attribution, and it is **not** docs-only: three of the 31
     * tunes use it (`arpoon`, `flatrave`, `loungeSponge`), so three of the files counted as reaching
     * for `bd` are reaching for a TR909 kick. Discounting all three leaves the same five drums in
     * the same order, so the shortcut stands; the number is printed rather than assumed to be zero
     * because that is the only thing keeping it checkable.
     */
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

const pack = packFiles();
const out = {
  generatedBy: 'tools/ingest/sound-census.mjs',
  origin: manifest.origin,
  /** ❗Kept apart on purpose. See the header: merging these two is how the period cap was lost. */
  tunes: census(load('tune'), pack),
  docs: census(load('docs'), pack),
};

const path = join(CORPUS, 'sound-census.json');
writeFileSync(path, `${JSON.stringify(out, null, 2)}\n`);
console.log(`wrote ${path}`);
console.log(`tunes: ${out.tunes.files} files, ${out.tunes.sounds.length} names, ${out.tunes.withBank} using bank()`);
console.log(`docs:  ${out.docs.files} files, ${out.docs.sounds.length} names, ${out.docs.withBank} using bank()`);
console.log('\ntop of the tunes:');
for (const s of out.tunes.sounds.slice(0, 20)) console.log(`  ${String(s.files).padStart(2)}  ${s.name}`);
