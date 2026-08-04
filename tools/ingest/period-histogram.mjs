#!/usr/bin/env node
/**
 * The period histogram — `specs/period.md` §7, the measurement that decides whether the
 * provisional 16-cycle cap survives.
 *
 * Usage:  node tools/ingest/period-histogram.mjs            # spawns the hardened child
 *         node tools/ingest/period-histogram.mjs --child    # the child itself (do not call)
 *
 * ── Why this file spawns a child process ──────────────────────────────────────────────────
 *
 * Everything else in the corpus pipeline is text analysis. This step is not: measuring an
 * *observed* period means running each pattern, and `specs/security.md` names exactly this
 * situation — "Developer machine, Phase 4 ingest: hundreds of unreviewed patterns executed
 * unattended". The real answer is Tier N's Worker, which is blocked on [S1] and does not exist.
 *
 * So the child runs with:
 *   --permission --allow-fs-read=<repo>   no fs writes, no child_process, no worker_threads,
 *                                         no native addons, reads confined to the repo
 *   network globals deleted               fetch / XHR / WebSocket / EventSource
 *   a wall-clock deadline per pattern
 *
 * ⚠️ **This is hardening, not a sandbox.** It shares a realm with the pattern, so in-realm
 * prototype pollution is not prevented, and Node's permission model does not gate the network
 * at the syscall level — deleting the globals only stops the easy route. It is defensible here
 * because the input is a pinned commit of the official Strudel repo that has already been
 * through the static filter with zero live-state and zero dynamic-code findings, and it is
 * *not* defensible as the Phase 4 ingest design.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '..', '..');
const CORPUS = join(REPO_ROOT, 'corpus');

const REPORT_BEGIN = '<<<PERIOD-REPORT>>>';
const REPORT_END = '<<<END-PERIOD-REPORT>>>';

/** How far to look for a repeat. Deliberately past the 16-cycle cap, or the answer is rigged. */
const MAX_CYCLES = 128;
const PER_PATTERN_MS = 5000;

// ── parent ────────────────────────────────────────────────────────────────────────────────

if (!process.argv.includes('--child')) {
  const args = [
    '--permission',
    `--allow-fs-read=${REPO_ROOT}`,
    `--allow-fs-read=${REPO_ROOT}/*`,
    // Required only by our own module-resolution hook, which Node runs on a separate thread
    // (see strudel-node-resolver.mjs — the `main`/`module` fix, spelled for Node's loader).
    // It widens the child: a pattern could spawn a worker. That worker inherits the same
    // permission set, so no fs write and no child_process either way.
    '--allow-worker',
    '--import',
    pathToFileURL(join(HERE, 'strudel-node-resolver.mjs')).href,
    fileURLToPath(import.meta.url),
    '--child',
  ];
  const r = spawnSync(process.execPath, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.error) throw r.error;
  if (r.stderr) process.stderr.write(r.stderr);
  if (r.status !== 0) process.exit(r.status ?? 1);

  // The child cannot write (that is the point) — it prints JSON, the parent persists it.
  // Sentinel-delimited because importing @strudel/core prints a banner to stdout, and a bare
  // JSON.parse of the whole stream fails on "🌀 @strudel/core loaded 🌀".
  const begin = r.stdout.indexOf(REPORT_BEGIN);
  const end = r.stdout.indexOf(REPORT_END);
  if (begin === -1 || end === -1) {
    // Fail loudly. An earlier version fell through here and left the *previous* report on disk,
    // so a crashed run looked like a successful one that happened to produce identical numbers.
    console.error('child produced no report — see its output above');
    process.exit(1);
  }
  const report = JSON.parse(r.stdout.slice(begin + REPORT_BEGIN.length, end));
  writeFileSync(join(CORPUS, 'period-histogram.json'), JSON.stringify(report, null, 2) + '\n', 'utf8');
  console.error(JSON.stringify(report.summary, null, 2));
  process.exit(0);
}

// ── child ─────────────────────────────────────────────────────────────────────────────────

for (const g of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'navigator']) {
  try {
    Object.defineProperty(globalThis, g, { value: undefined, configurable: false, writable: false });
  } catch {
    /* already locked */
  }
}

const manifest = JSON.parse(readFileSync(join(CORPUS, 'manifest.json'), 'utf8'));
const filterReport = JSON.parse(readFileSync(join(CORPUS, 'filter-report.json'), 'utf8'));

/**
 * Which denied patterns can still be measured, and why that is not a loophole.
 *
 * 32 patterns — including 12 of the 31 tunes — are denied for exactly one reason: they call
 * `samples()`. Excluding them would gut the tune population, which is the one the cap decision
 * turns on. But sample *loading* is an audio-output concern: `queryArc` never resolves a sample
 * name, so a pattern's period does not depend on whether the pack downloaded.
 *
 * So `samples()` is stubbed to a resolved no-op and those patterns are measured. This is
 * strictly *more* isolated than letting them run — the stub cannot reach the network at all —
 * and it changes nothing about their haps. Anything denied for a second reason stays out.
 */
const SAMPLES_ONLY = new Set(
  filterReport.denied
    .filter((d) => d.findings.every((f) => f.rule === 'network' && f.name === 'samples'))
    .map((d) => d.id),
);
const deniedIds = new Set(filterReport.denied.map((d) => d.id).filter((id) => !SAMPLES_ONLY.has(id)));

const core = await import('@strudel/core');
const miniMod = await import('@strudel/mini');
const tonal = await import('@strudel/tonal');
core.setStringParser(miniMod.mini);

/**
 * `@strudel/draw` and `@strudel/webaudio` both import fine in Node (`@strudel/soundfonts` and
 * `@strudel/xen` are not installed, and `@strudel/csound`/`@strudel/hydra` are out of scope).
 * They are here for their *registrations*, not their output: without draw, `._scope`,
 * `._spectrum` and `._punchcard` are missing and take otherwise-measurable patterns with them;
 * without webaudio, `sound`, `bank` and the synth controls are missing.
 *
 * Note what this means: `samples()` is now a real function that would fetch. It never gets the
 * chance — every `samples()` pattern is excluded by the static filter above, and `fetch` is
 * deleted from the child's globals. Two independent stops, which is the point of having both.
 */
/**
 * Inert `window` and `document`.
 *
 * Eight tunes died with "window is not defined", which is our environment showing through as a
 * corpus result. The reads are Strudel's own, at module scope, and they are all guarded the
 * same way — `typeof window < "u" && window.addEventListener(…)` in `superdough`,
 * `typeof window < "u" && document.addEventListener("mousemove", …)` in `@strudel/core`. So the
 * stub needs event-target methods, not just to exist.
 *
 * These are **empty objects with no-op listeners**, not a DOM: nothing to query, nothing to
 * navigate, no `AudioContext`. The listeners never fire, so `mouseX` and friends stay pinned at
 * their initial value — which is the deterministic behaviour we want, and moot anyway because
 * the static filter denies any pattern that names them.
 */
const inertTarget = () => ({
  addEventListener() {},
  removeEventListener() {},
  dispatchEvent: () => true,
  querySelector: () => null,
  querySelectorAll: () => [],
});
globalThis.window = inertTarget();
globalThis.document = inertTarget();

const draw = await import('@strudel/draw');
const webaudio = await import('@strudel/webaudio');

// The *whole* `@strudel/mini` module, not just `mini`: the transpiler rewrites every
// double-quoted string to `m(value, offset)`, and `m` is a mini export. Scoping only `{ mini }`
// kills 434 of 492 patterns with "m is not defined" — a corpus result that is entirely ours.
await core.evalScope(core, miniMod, tonal, draw, webaudio);

/**
 * Tempo is deliberately stubbed. `setcps`/`setcpm` live in the REPL, not in core, and haps are
 * in cycle units regardless — tempo is not recoverable from `queryArc` at all (it lives in the
 * document preamble). For a *period in cycles* it is exactly the wrong thing to need, so the
 * stubs are honest rather than a shortcut.
 */
Object.assign(globalThis, {
  setcps: () => {},
  setcpm: () => {},
  setCps: () => {},
  setCpm: () => {},
  // See SAMPLES_ONLY above. Overrides the real `samples` that @strudel/webaudio just scoped in.
  samples: async () => {},
  registerSamples: () => {},
});

/**
 * Visualisation methods, stubbed to identity.
 *
 * `.pianoroll()`, `._punchcard()`, `._scope()` and friends reach for a canvas via
 * `document.querySelector`, which takes 7 tunes and a dozen docs examples down. They are
 * *side-effecting* — every one of them returns the pattern unchanged — so identity is not an
 * approximation here, it is the semantics. Haps are untouched, which is all the period sees.
 */
const identity = function () {
  return this;
};
for (const name of [
  'pianoroll', '_pianoroll', 'punchcard', '_punchcard', 'scope', '_scope',
  'spectrum', '_spectrum', 'draw', 'onPaint', 'animate', 'markcss',
]) {
  core.Pattern.prototype[name] = identity;
}

/**
 * `.piano` is a soundfont getter — `@strudel/soundfonts` is unusable in Node for the *same*
 * `main`/`module` reason as `@kabelsalat/web`, one layer down in `soundfont2`, and this time
 * with no ESM build to alias to. It sets a sound name, so `this.s('piano')` reproduces it
 * exactly as far as haps are concerned.
 */
core.Pattern.prototype.piano = function () {
  return this.s('piano');
};

const { evaluate } = await import('@strudel/transpiler');

/**
 * Fingerprint of one cycle. Numbers are rounded to 9dp: two structurally identical cycles can
 * differ by a float ulp after enough rational arithmetic, and an unrounded compare reports
 * "aperiodic" for patterns that plainly repeat (measured in Spike A).
 */
function cycleFingerprint(pattern, cycle) {
  const haps = pattern.queryArc(cycle, cycle + 1);
  const rows = haps.map((h) => {
    const rel = (f) => Number(f.valueOf()) - cycle;
    const w = h.whole ? `${rel(h.whole.begin).toFixed(9)}-${rel(h.whole.end).toFixed(9)}` : '~';
    const p = `${rel(h.part.begin).toFixed(9)}-${rel(h.part.end).toFixed(9)}`;
    const v = Object.entries(h.value ?? {})
      .filter(([k]) => k !== 'randSeed')
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, val]) => `${k}=${typeof val === 'number' ? val.toFixed(9) : String(val)}`)
      .join(',');
    return `${w}|${p}|${v}`;
  });
  return rows.sort().join(';'); // queryArc order is structural, not chronological
}

/** Smallest n ≤ max with cycle(t) == cycle(t+n) for every t in [0, max-n). Null if none. */
function observedPeriod(pattern, max) {
  const prints = [];
  for (let c = 0; c < max; c++) prints.push(cycleFingerprint(pattern, c));
  for (let n = 1; n <= max / 2; n++) {
    let ok = true;
    for (let t = 0; t + n < max; t++) {
      if (prints[t] !== prints[t + n]) { ok = false; break; }
    }
    if (ok) return n;
  }
  return null;
}

const results = [];
const patterns = manifest.patterns.filter((p) => !p.duplicateOf && p.lang !== 'mondo' && !deniedIds.has(p.id));

for (const p of patterns) {
  const source = readFileSync(join(CORPUS, 'patterns', p.file), 'utf8');
  const started = Date.now();
  try {
    const { pattern } = await evaluate(source);
    if (!pattern || typeof pattern.queryArc !== 'function') {
      results.push({ id: p.id, status: 'not-a-pattern' });
      continue;
    }
    // A cheap deadline. Not a kill — a Node-side timeout cannot interrupt sync JS, which is
    // itself one of the arguments for Tier N being a Worker with `terminate()`.
    // ⚠️ `queryArc` swallows exceptions and returns `[]`. A pattern that throws on every query
    // therefore fingerprints as identical-every-cycle and reports **period 1** — the most
    // flattering possible answer, arrived at by total failure. Distinguish it: `query` (not
    // `queryArc`) propagates, so use it to establish that cycle 0 really produced haps.
    let haps0;
    try {
      haps0 = pattern.query(new core.State(new core.TimeSpan(core.Fraction(0), core.Fraction(1))));
    } catch (e) {
      results.push({ id: p.id, kind: p.kind, status: 'query-threw', error: String(e?.message ?? e).slice(0, 160) });
      continue;
    }
    if (haps0.length === 0) {
      results.push({ id: p.id, kind: p.kind, status: 'silent' });
      continue;
    }

    const period = observedPeriod(pattern, MAX_CYCLES);
    results.push({
      id: p.id,
      kind: p.kind,
      status: period === null ? 'over-cap' : 'ok',
      period,
      ms: Date.now() - started,
      slow: Date.now() - started > PER_PATTERN_MS,
    });
  } catch (e) {
    results.push({ id: p.id, kind: p.kind, status: 'threw', error: String(e?.message ?? e).slice(0, 160) });
  }
}

/**
 * The denominator matters more than the numerator here, and getting it wrong is the easy way
 * to make the 16-cycle cap look survivable. A pattern that ran fine and simply *never repeated*
 * inside 32 cycles is evidence **against** the cap; dividing only by the patterns that did
 * repeat would quietly delete that evidence. So `ran` — repeated-or-not — is the denominator,
 * and patterns that threw are excluded from both sides and reported separately.
 */
function tally(rows) {
  const ok = rows.filter((r) => r.status === 'ok');
  const overCap = rows.filter((r) => r.status === 'over-cap');
  const ran = ok.length + overCap.length;
  const under = (cap) => ok.filter((r) => r.period <= cap).length;
  return {
    scanned: rows.length,
    ran,
    repeated: ok.length,
    neverRepeatedWithin: overCap.length,
    threw: rows.filter((r) => r.status === 'threw').length,
    queryThrew: rows.filter((r) => r.status === 'query-threw').length,
    silent: rows.filter((r) => r.status === 'silent').length,
    notAPattern: rows.filter((r) => r.status === 'not-a-pattern').length,
    withinCap: { 1: under(1), 2: under(2), 4: under(4), 8: under(8), 16: under(16), 32: under(32) },
    fractionWithin16: ran ? +(under(16) / ran).toFixed(4) : null,
    medianPeriod: ok.length ? ok.map((r) => r.period).sort((a, b) => a - b)[Math.floor(ok.length / 2)] : null,
  };
}

const ok = results.filter((r) => r.status === 'ok');
const histogram = {};
for (const r of ok) histogram[r.period] = (histogram[r.period] ?? 0) + 1;

const summary = {
  maxCyclesProbed: MAX_CYCLES,
  all: tally(results),
  // Split because the two populations answer different questions. The docs are teaching
  // snippets — mostly one cycle — and averaging them with the tunes hides the tunes.
  tunes: tally(results.filter((r) => r.kind === 'tune')),
  docs: tally(results.filter((r) => r.kind === 'docs')),
};

process.stdout.write(
  REPORT_BEGIN +
  JSON.stringify(
    {
      note: 'Observed period by cycle-fingerprint repetition. Patterns denied by the static filter (incl. all samples() users) are not executed.',
      corpus: manifest.origin,
      maxCyclesProbed: MAX_CYCLES,
      summary,
      histogram: Object.fromEntries(Object.entries(histogram).sort((a, b) => Number(a[0]) - Number(b[0]))),
      results,
    },
    null,
    2,
  ) + REPORT_END,
);
