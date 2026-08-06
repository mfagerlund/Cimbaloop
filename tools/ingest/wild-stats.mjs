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
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const OUT = 'wild';
const argv = process.argv.slice(2);
const at = argv.indexOf('--min');
const MIN_DENSITY = at < 0 ? 0 : Number(argv[at + 1]);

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
  ['pan', ['pan', 'jux', 'juxBy']],
  ['scale', ['scale']],
  ['chords', ['voicing', 'chord', 'anchor']],
  ['arp', ['arp', 'arpWith']],
  ['tempo', ['setcps', 'setcpm', 'cps', 'cpm']],
  ['layers', ['stack']],
  ['labels', ['\\$']],
];

/** `.name(` — the dot must be *allowed*, which is where two counts went wrong today. */
const call = (name) => new RegExp(`(^|[^\\w$])${name}\\s*\\(`, 'm');

function load() {
  const manifest = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
  const files = new Set(readdirSync(join(OUT, 'patterns')));
  return manifest.patterns
    .filter((e) => files.has(e.file) && (e.density ?? 0) >= MIN_DENSITY)
    .map((e) => ({ ...e, text: readFileSync(join(OUT, 'patterns', e.file), 'utf8') }));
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
  for (const [label, names] of CONTROLS) {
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
