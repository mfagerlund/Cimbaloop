#!/usr/bin/env node
/**
 * Statistics over the **wild** sample — `wild/`, collected by `collect-wild.mjs`.
 *
 * ```
 * node tools/ingest/wild-stats.mjs              # everything
 * node tools/ingest/wild-stats.mjs --min 0.15   # only files that are mostly pattern
 * ```
 *
 * ❗**These numbers are not the corpus's numbers and must never be quoted beside them as one
 * figure.** `corpus/` is a census of one repository — 31 tunes and 618 docs snippets, pinned, with
 * provenance per entry. This is an opportunistic GitHub sample of a third population: live-coded
 * sets, sketches, tutorial copies and application source. The project has already been burned once
 * by merging two populations — the 16-cycle period cap read as 88 % survivable because 434 docs
 * one-liners drowned 27 tunes — so every table here prints *wild* alone, and comparing it with the
 * corpus is a job for a sentence in prose, not for a shared column.
 *
 * Two habits are built in because both were got wrong on the corpus in one afternoon:
 *
 * - ❗**Count the alias that actually occurs.** `lpattack` appears zero times in the vendored tunes
 *   and `.lpa(` appears seven, which read as "nobody uses the filter attack" until the lines were
 *   printed. Every control here is a *set* of spellings.
 * - ❗**A union is not a sum.** `sawtooth` in 10 tunes, `square` in 4 and `triangle` in 3 is 12
 *   tunes using a waveform, not 17 — one file spells two inside a single mini string. Anything
 *   counted per name gets a union across its aliases and never an addition.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'wild';
const argv = process.argv.slice(2);
const at = argv.indexOf('--min');
const MIN_DENSITY = at < 0 ? 0 : Number(argv[at + 1]);
/**
 * ❗**`--kind set` is the comparison that is actually like-for-like with the corpus's tunes.** The
 * sample's biggest carrier is `source` — application code dense enough in pattern language to pass
 * the gate — and an application is not a piece of music. A `.strudel` file is: somebody's set, saved
 * under an extension that says so. Quoting the whole sample against 31 tunes compares a mixture to a
 * genre.
 */
const kindAt = argv.indexOf('--kind');
const KIND = kindAt < 0 ? null : argv[kindAt + 1];

/** Each control, with every spelling superdough or Strudel registers for it. */
const CONTROLS = [
  ['low-pass', ['lpf', 'cutoff', 'ctf']],
  ['resonance', ['resonance', 'lpq']],
  ['filter envelope', ['lpenv', 'lpe']],
  ['filter attack', ['lpattack', 'lpa']],
  ['high-pass', ['hpf', 'hcutoff', 'hpq', 'hresonance']],
  ['band-pass', ['bpf', 'bandf', 'bandq']],
  ['filter model', ['ftype']],
  ['vowel', ['vowel']],
  ['bus filter', ['djf']],
  ['reverb', ['room', 'size', 'roomsize']],
  ['delay', ['delay', 'delaytime', 'delayfeedback']],
  ['distortion', ['distort', 'crush', 'coarse', 'shape']],
  ['pan', ['pan']],
  ['jux', ['jux', 'juxBy']],
  ['scale', ['scale']],
  ['chords', ['voicing', 'chord', 'anchor']],
  ['arp', ['arp', 'arpWith']],
  ['tempo', ['setcps', 'setcpm', 'cps', 'cpm']],
  ['layers', ['stack']],
  /**
   * ❗**Not every construct is a call, and the first version of this table assumed they all were.**
   * `$:` is a *labelled statement* — the transpiler rewrites it to `.p('$')` — so looking for
   * `$(` found one file in fifteen hundred and read as "nobody uses layer labels". It is the same
   * mistake as searching for `lpattack` when the corpus writes `.lpa(`, one level up: there the
   * spelling was wrong, here the *shape* was. `_$:` is the muted form and counts too.
   */
  ['labels ($:)', [], [/^\s*_?\$\w*\s*:/m]],
];

/** `.name(` — the dot must be *allowed*, which is where two counts went wrong today. */
const call = (name) => new RegExp(`(^|[^\\w$])${name}\\s*\\(`, 'm');

/**
 * ❗**The wild sample contains the corpus, and by default that is subtracted.**
 *
 * Measured on the **third and final sweep**: **382 of 4 621 entries are byte-identical to a vendored
 * corpus pattern**, and they are not spread evenly — 365 of them are `minirepl`, because people fork
 * Strudel's website or paste its tutorial pages into their own docs. Only **16 of 753 sets** are
 * affected. So the naive reading of this sample is the corpus counted a second time, wearing
 * different provenance, which is precisely the double-count this project already made once with
 * tunes and docs.
 *
 * ❗**The first sweep read 230 of 1 508 and "43 % of the minirepl carrier", and both were left here
 * after the sample grew 3×.** A count written into a comment does not re-run, so it dates from
 * whichever sweep happened to be current when it was typed, and nothing fails when it stops being
 * true. It survived being quoted in conversation. Anything counted here that matters is printed by
 * the tool at run time (`load()` reports the exclusion on every invocation) — this docblock exists
 * to say *why* the subtraction happens, and a figure in it is an illustration, not a source.
 *
 * Exact matches only, so this is a **floor** — a copy with a changed indent or an added comment is
 * still in. `--with-corpus` puts them back for anyone who wants the raw sample.
 */
const KEEP_CORPUS = argv.includes('--with-corpus');

function corpusHashes() {
  const out = new Set();
  try {
    for (const f of readdirSync(join('corpus', 'patterns'))) {
      out.add(createHash('sha256').update(readFileSync(join('corpus', 'patterns', f), 'utf8').trim()).digest('hex'));
    }
  } catch {
    console.warn('! corpus/patterns not found — the overlap with the census is NOT being subtracted');
  }
  return out;
}

function load() {
  const manifest = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
  const files = new Set(readdirSync(join(OUT, 'patterns')));
  const census = corpusHashes();
  const all = manifest.patterns
    .filter((e) => files.has(e.file) && (e.density ?? 0) >= MIN_DENSITY && (KIND === null || e.kind === KIND))
    .map((e) => {
      const text = readFileSync(join(OUT, 'patterns', e.file), 'utf8');
      const inCorpus = census.has(createHash('sha256').update(text.trim()).digest('hex'));
      return { ...e, text, inCorpus };
    });
  const shared = all.filter((e) => e.inCorpus).length;
  /**
   * ❗**Raw, subtracted and kept on one line, always** — because the failure this guards against is
   * not a wrong number, it is a right number quoted without its column. `4 621` (what the collector
   * fetched) and `737` (sets after the census overlap comes out) are both correct and are two
   * different columns; reported one at a time, a message apart, they read as a figure that keeps
   * changing. Printing the arithmetic makes the relationship impossible to drop.
   */
  const kept = KEEP_CORPUS ? all : all.filter((e) => !e.inCorpus);
  console.log(
    KEEP_CORPUS
      ? `# ${all.length} entries, ❗INCLUDING ${shared} that ARE vendored corpus patterns`
      : `# ${all.length} collected − ${shared} byte-identical to a corpus pattern = ${kept.length} counted` +
        ` (--with-corpus to keep them)`,
  );
  return kept;
}

function main() {
  const all = load();
  if (all.length === 0) {
    console.log('nothing collected — run tools/ingest/collect-wild.mjs first');
    return;
  }

  const byKind = {};
  const repos = new Set();
  for (const e of all) {
    byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;
    repos.add(e.repo);
  }

  console.log(`# wild — ${all.length} patterns from ${repos.size} repositories`);
  if (MIN_DENSITY > 0) console.log(`(density >= ${MIN_DENSITY})`);
  console.log(`\nby kind: ${Object.entries(byKind).map(([k, n]) => `${k} ${n}`).join(', ')}`);

  console.log('\n## controls — files using each, and the share of the sample\n');
  console.log('| control | files | % | spellings seen |');
  console.log('|---|---|---|---|');
  for (const [label, names, shapes = []] of CONTROLS) {
    const hit = [];
    const spellings = new Map();
    for (const e of all) {
      let any = false;
      for (const n of names) {
        if (call(n).test(e.text)) {
          any = true;
          spellings.set(n, (spellings.get(n) ?? 0) + 1);
        }
      }
      for (const re of shapes) if (re.test(e.text)) any = true;
      // ❗The union: a file counts once however many spellings of the control it contains.
      if (any) hit.push(e);
    }
    const seen = [...spellings.entries()].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n} ${c}`).join(', ');
    const pct = ((hit.length / all.length) * 100).toFixed(0);
    console.log(`| ${label} | ${hit.length} | ${pct}% | ${seen || '—'} |`);
  }

  const sounds = new Map();
  for (const e of all) {
    const here = new Set();
    for (const m of e.text.matchAll(/\b(?:s|sound)\s*\(\s*["'`]([^"'`]{1,120})["'`]/g)) {
      for (const w of m[1].split(/[\s<>[\]{}(),|.*!@?~]+/)) {
        const name = w.split(':')[0];
        if (/^[a-z][\w-]*$/i.test(name)) here.add(name);
      }
    }
    // Per *file*, so a name repeated forty times in one set counts once — a popularity measure, not
    // a frequency one. Same reason `sound-census.mjs` counts tunes rather than call sites.
    for (const n of here) sounds.set(n, (sounds.get(n) ?? 0) + 1);
  }

  console.log('\n## the twenty-five most widely used sound names\n');
  const top = [...sounds.entries()].sort((a, b) => b[1] - a[1]).slice(0, 25);
  console.log(top.map(([n, c]) => `${n} ${c}`).join(' · '));
  console.log(`\n${sounds.size} distinct sound names in all.`);
}

main();
