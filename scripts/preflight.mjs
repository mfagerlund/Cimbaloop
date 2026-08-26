/**
 * **Can this network actually fetch the sounds?** Run it on a school machine before a class sits
 * down, from the room they will be sitting in, on their wifi.
 *
 * ```
 * node scripts/preflight.mjs                                  # the shipping pack
 * node scripts/preflight.mjs github:owner/repo/branch         # some other pack
 * node scripts/preflight.mjs https://host/path/strudel.json   # a mirror
 * ```
 *
 * ## Why this exists rather than a mirror
 *
 * B2 of `docs/SCHOOL.md`: **every sound in this app is a file on `raw.githubusercontent.com`,
 * fetched at play time.** `samples()` registers URLs and the *first trigger* fetches the audio, so a
 * network that throttles GitHub does not fail at boot where the canary would catch it — it fails one
 * row at a time, minutes in, as silence.
 *
 * The obvious answer was to host the files ourselves. `docs/SAMPLES.md` is why we do not:
 * `Dirt-Samples` carries no licence, and Tidal's own maintainer has said in public that *"the
 * provenance of the contents of Dirt-Samples is largely unknown"*. Linking to GitHub distributes
 * nothing; mirroring it would make us the redistributor of unlicensed audio, to a school, from our
 * own domain. **Option A was taken 2026-08-26 — do not mirror, and check the network instead.**
 * This script is that check, and it is the whole of what option A owes.
 *
 * ## What it measures, and what it does not
 *
 * It fetches the manifest and then the **first variant of every sound the app offers** — 42 names,
 * read out of `samples.ts` rather than listed here — and times each one against `COLD_LEAD`.
 *
 * 🛑 **350 ms is not a nicety, it is the discard threshold.** `audio.ts` schedules a never-played
 * sample 350 ms out; `onTriggerSample` awaits the buffer and then checks `currentTime > t`, so a
 * fetch that misses the lead is **discarded** — the hit does not play, the console says
 * `took too long`, and on a picker the first click on every unheard sample is silent. A network
 * where the median is 800 ms is a network where the app appears broken while every layer of it
 * reports success.
 *
 * ❗**One machine is not twenty-five.** `SCHOOL.md` names two halves of B2 and this measures the
 * first: *is GitHub reachable from here, and how fast*. The second — twenty-five cold caches inside
 * the same minute — needs twenty-five machines, and no script on one laptop can stand in for it.
 * Say so in the write-up rather than letting a green run here read as a green classroom.
 *
 * 🛑 **Step 1 is the control and the rest is worthless without it.** A captive portal, a filtering
 * proxy or a DNS hijack answers *everything* with a 200, and a probe that only ever asks for things
 * that exist cannot tell that apart from a working network. So the first fetch is for a path that
 * **must** 404, and if it succeeds this script refuses to report anything else. Same rule as the six
 * guards in `docs/lessons/guards-and-tests.md` that passed while covering nothing.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** `apps/prototype/src/audio.ts`, as text. The three readers below all parse it. */
export const audioSource = () => readFileSync(join(root, 'apps/prototype/src/audio.ts'), 'utf8');

/**
 * `audio.ts`'s `COLD_LEAD`, in ms — `null` if it is no longer there to read.
 *
 * ❗**Read from the source rather than restated**, because the whole verdict below is *"is this
 * network faster than the number the app discards at"*, and a preflight measuring against a stale
 * copy of that number would pass a network the app cannot use. `null` rather than a default for the
 * same reason: a threshold nobody could find is not a threshold of 350.
 */
export function coldLeadMs(src) {
  const m = /^const COLD_LEAD = ([\d.]+);/m.exec(src);
  return m === null ? null : Math.round(Number(m[1]) * 1000);
}

/**
 * The pack this build would load, resolved the way `audio.ts` resolves it. `null` if unreadable.
 *
 * ❗Parsed out of the source rather than restated here. A second copy of the address is the thing
 * that goes stale silently, and then the preflight cheerfully measures a pack nobody loads.
 */
export function shippingPack(src) {
  const repo = /^export const SAMPLE_REPO = '([^']+)';/m.exec(src);
  const branch = /^export const SAMPLE_BRANCH = '([^']+)';/m.exec(src);
  return repo === null || branch === null ? null : `github:${repo[1]}/${branch[1]}`;
}

/** superdough's `githubPath`, `sampler.mjs` — `github:owner/repo[/branch]` → a raw URL. */
export function githubPath(base, subpath = '') {
  let path = base.slice('github:'.length);
  if (path.endsWith('/')) path = path.slice(0, -1);
  const [user, repo, branch = 'main'] = path.split('/');
  return `https://raw.githubusercontent.com/${user}/${repo}/${branch}/${subpath}`;
}

/** What `samples()` actually fetches for a pack address. */
export const manifestUrl = (pack) => (pack.startsWith('github:') ? githubPath(pack, 'strudel.json') : pack);

/** superdough's base for relative entries: the manifest's `_base`, else the manifest's directory. */
export function baseOf(manifest, url) {
  const b = manifest._base;
  if (typeof b === 'string' && b !== '') return b.startsWith('github:') ? githubPath(b, '') : b;
  return url.slice(0, url.lastIndexOf('/') + 1);
}

/**
 * The names the picker offers, read out of `samples.ts`'s `SOUND_GROUPS`.
 *
 * ❗**Read, not restated.** 42 names copied into this file would be a second declaration of the
 * app's vocabulary, and `docs/lessons/guards-and-tests.md` has the entry about what happens next.
 * The count is asserted below: a regex that matches nothing must not read as "nothing is offered".
 */
export function offeredNames(src = readFileSync(join(root, 'packages/sequencer-model/src/samples.ts'), 'utf8')) {
  const start = src.indexOf('export const SOUND_GROUPS');
  if (start < 0) return [];
  const end = src.indexOf('\n];', start);
  const block = src.slice(start, end < 0 ? undefined : end);
  const names = [...block.matchAll(/sounds: \[([^\]]*)\]/g)]
    .flatMap((m) => [...m[1].matchAll(/'([^']+)'/g)].map((n) => n[1]));
  return [...new Set(names)];
}

function die(msg) {
  console.error(`\n  ✗ ${msg}\n`);
  process.exit(1);
}

/** A timed GET. Returns `{ ok, status, ms, bytes }` and never throws. */
async function get(url) {
  const t0 = performance.now();
  try {
    const res = await fetch(url, { redirect: 'follow' });
    const buf = await res.arrayBuffer();
    return { ok: res.ok, status: res.status, ms: Math.round(performance.now() - t0), bytes: buf.byteLength, body: buf };
  } catch (e) {
    return { ok: false, status: String(e?.cause?.code ?? e?.name ?? 'error'), ms: Math.round(performance.now() - t0), bytes: 0 };
  }
}

/** Run `jobs` with at most `n` in flight, in order. */
async function pool(jobs, n) {
  const out = new Array(jobs.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, jobs.length) }, async () => {
      for (let i = next++; i < jobs.length; i = next++) out[i] = await jobs[i]();
    }),
  );
  return out;
}

const kb = (b) => `${(b / 1024).toFixed(0)} KB`;
const mb = (b) => `${(b / 1024 / 1024).toFixed(1)} MB`;

// ── the run ─────────────────────────────────────────────────────────────────────────────────────
//
// ❗**Gated the way `tick.mjs` gates its own**, so `preflight.test.ts` can import the readers above
// without this file reaching for the network. Everything below runs only when it is the script.
if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  const src = audioSource();
  const coldLead = coldLeadMs(src);
  if (coldLead === null) die("could not read COLD_LEAD out of audio.ts — has it moved? Refusing to guess a threshold.");
  const shipped = shippingPack(src);
  if (shipped === null) die('could not read SAMPLE_REPO/SAMPLE_BRANCH out of audio.ts');

  const env = process.env['VITE_CIMBALOOP_SAMPLES']?.trim();
  const pack = process.argv[2] ?? (env === undefined || env === '' ? shipped : env);
  const url = manifestUrl(pack);

  console.log(`\n  pack   ${pack}`);
  if (url !== pack) console.log(`         → ${url}`);
  console.log(`  lead   ${coldLead} ms, read from audio.ts's COLD_LEAD — a fetch slower than this is DISCARDED\n`);

  // 1 · the control. Everything below is meaningless if this passes.
  const bogus = `${url.slice(0, url.lastIndexOf('/') + 1)}cimbaloop-preflight-must-not-exist-${'x'.repeat(12)}.json`;
  const ctl = await get(bogus);
  if (ctl.ok) {
    die(
      `control: a URL that cannot exist answered ${ctl.status}.\n` +
        `    ${bogus}\n` +
        `    This network answers everything — a captive portal, a filtering proxy or a hijacked DNS.\n` +
        `    Nothing this script could measure would mean anything, so it has measured nothing.`,
    );
  }
  console.log(`  1  control · a URL that must not resolve … ${ctl.status}, good — this probe can see a failure`);

  // 2 · the manifest. This is the one fetch `samples()` makes at boot, and the canary catches it.
  const man = await get(url);
  if (!man.ok) {
    die(
      `manifest: ${url}\n    answered ${ctl.status === man.status ? man.status : man.status} after ${man.ms} ms.\n` +
        `    This is the failure the app's boot canary reports as "sample pack did not load".\n` +
        `    On a school network the usual cause is that raw.githubusercontent.com is filtered.`,
    );
  }
  let manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(man.body));
  } catch {
    die(`manifest: ${url} answered ${man.status} with ${kb(man.bytes)} that is not JSON.`);
  }
  const keys = Object.keys(manifest).filter((k) => !k.startsWith('_'));
  console.log(`  2  manifest · ${keys.length} names, ${kb(man.bytes)}, ${man.ms} ms`);

  // 3 · the canary, which is the same name audio.ts asserts after samples() resolves.
  if (!Object.hasOwn(manifest, 'bd')) {
    die(`canary: "bd" is not in this manifest. Valid JSON, and not a sample pack — the same state audio.ts refuses.`);
  }
  console.log(`  3  canary · "bd" is in the manifest`);

  // 4 · what the app offers, read from samples.ts.
  const names = offeredNames();
  if (names.length === 0) die('read 0 sound names out of samples.ts — the reader is broken, not the network');
  const missing = names.filter((n) => !Object.hasOwn(manifest, n));
  console.log(
    `  4  vocabulary · the picker offers ${names.length} names` +
      (missing.length === 0 ? ', all present in the manifest' : `, ❗${missing.length} MISSING: ${missing.join(' ')}`),
  );
  if (missing.length > 0) {
    console.log(`     (that is upstream drift, not a network problem — see extract-samples.mjs --check)`);
  }

  // 5 · the first variant of each, which is what a cold machine pays on the first hit of every row.
  const base = baseOf(manifest, url);
  const targets = names
    .filter((n) => !missing.includes(n))
    .map((n) => {
      const v = manifest[n];
      const first = Array.isArray(v) ? v[0] : Object.values(v)[0];
      const rel = Array.isArray(first) ? first[0] : first;
      return { name: n, url: (Array.isArray(v) && v._base ? v._base : base) + rel };
    });

  const t0 = performance.now();
  const results = await pool(targets.map((t) => () => get(t.url).then((r) => ({ ...t, ...r }))), 6);
  const wall = Math.round(performance.now() - t0);

  const failed = results.filter((r) => !r.ok);
  const okd = results.filter((r) => r.ok);
  const slow = okd.filter((r) => r.ms > coldLead).sort((a, b) => b.ms - a.ms);
  const times = okd.map((r) => r.ms).sort((a, b) => a - b);
  const median = times.length === 0 ? 0 : times[Math.floor(times.length / 2)];
  const bytes = okd.reduce((a, r) => a + r.bytes, 0);

  console.log(`  5  audio · first variant of each, ${targets.length} files, 6 at a time`);
  console.log(`       ok        ${okd.length}${failed.length > 0 ? `   ✗ failed ${failed.length}` : ''}`);
  console.log(`       median    ${median} ms      slowest ${times.at(-1) ?? 0} ms`);
  console.log(`       total     ${mb(bytes)} in ${(wall / 1000).toFixed(1)} s`);
  for (const f of failed.slice(0, 8)) console.log(`       ✗ ${f.name.padEnd(10)} ${f.status}   ${f.url}`);
  for (const s of slow.slice(0, 8)) console.log(`       ⚠ ${s.name.padEnd(10)} ${s.ms} ms   over the ${coldLead} ms lead`);

  // ── the verdict ─────────────────────────────────────────────────────────────────────────────────

  console.log('');
  if (failed.length > 0) {
    console.log(`  ✗ ${failed.length} of ${targets.length} sounds could not be fetched from this network.`);
    console.log(`    Those rows will be silent, one at a time, with nothing on screen saying why.`);
    console.log(`    Ask for ${new URL(base).host} to be allow-listed, and run this again.\n`);
    process.exit(1);
  }
  if (slow.length > 0) {
    console.log(`  ⚠ every sound is reachable, but ${slow.length} of ${targets.length} took longer than the ${coldLead} ms`);
    console.log(`    cold lead. The first hit of those rows is discarded and plays nothing; the second is fine.`);
    console.log(`    Usable, and it will feel broken on the first pass through a new kit.\n`);
    process.exit(0);
  }
  console.log(`  ✓ all ${targets.length} sounds reachable, median ${median} ms, all inside the ${coldLead} ms lead.`);
  console.log(`    ❗One machine is not twenty-five. This says nothing about a room of cold caches`);
  console.log(`    arriving in the same minute — SCHOOL.md B2's other half.`);
  console.log(`    ❗The FIRST run is the honest one. A second is fast because the CDN edge is now warm,`);
  console.log(`    which is good news for machines 2–25 and tells you nothing about machine 1.\n`);
}
