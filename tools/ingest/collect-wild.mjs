#!/usr/bin/env node
/**
 * Collect Strudel patterns **from the wild** — GitHub, not the vendored upstream repo.
 *
 * ```
 * node tools/ingest/collect-wild.mjs            # collect into wild/
 * node tools/ingest/collect-wild.mjs --repos 40 # smaller sweep
 * ```
 *
 * ## What this is, and what it is not
 *
 * `corpus/` is a **census**: every pattern in one repository at one pinned commit, with author and
 * licence recorded per entry, vendored and committed. Its numbers are load-bearing — `DECISIONS.md`
 * quotes them, `census.test.ts` pins them — and it must not move.
 *
 * This is the opposite kind of thing: an **opportunistic sample** of what people actually write,
 * gathered for statistics and possible later use. It is deliberately *not committed* (`wild/` is
 * ignored), so nothing here can quietly become evidence in a document. Attribution and licence are
 * out of scope by instruction; **where a file was found is not**, and every entry carries repo, ref,
 * path and a URL — which is also what makes the collection dedupable and re-fetchable rather than a
 * pile of anonymous text.
 *
 * ❗**The two populations must never be merged, and this project has already made that mistake
 * once.** The 16-cycle period cap looked 88 % survivable because 434 docs one-liners were counted
 * alongside 27 tunes; the tunes' real median was 20 and 17 never repeated at all. `wild/` is a third
 * population, shaped differently again — live-coded sets, half-finished sketches, tutorial copies —
 * so any number taken from it is a statement about *that*, and belongs beside the corpus's numbers
 * rather than added to them. `kind` is recorded per entry for exactly this reason.
 *
 * ## Why several searches rather than one
 *
 * Each query is blind to what the others surface. `extension:strudel` finds performance sets and
 * misses every repo that keeps patterns in markdown; `@strudel/core` in a `package.json` finds
 * applications and misses the sets; a topic search finds the well-tagged and misses the rest. The
 * union is the point, and **the union is not the sum** — the same repo arrives from three angles, so
 * everything is deduped by `owner/repo` and then by content hash.
 *
 * Discovery is only half of it. A repo that surfaced *once* usually holds many patterns, so each hit
 * is expanded by walking that repo's tree — which is where most of the yield comes from.
 *
 * ## Rate limits
 *
 * GitHub's code search allows ~10 requests a minute, which is the binding constraint; the tree and
 * contents APIs are 5 000/hour, and `raw.githubusercontent.com` is not counted against either. So
 * searches are kept small and numerous, trees are one request per repo, and file bodies come from
 * raw. Everything is fetched through `gh` except the raw bodies, so auth is whatever `gh auth` says.
 */
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

const OUT = 'wild';
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i < 0 ? fallback : Number(argv[i + 1]);
};

/** How many repos to expand by walking their tree. The sweep's main cost. */
const REPO_CAP = flag('repos', 200);
/** Per repo, how many candidate files to consider, best first. Stops one monorepo eating the run. */
const FILES_PER_REPO = flag('files', 150);
/** Results per search. Small and many beats large and few — see the rate-limit note. */
const PER_QUERY = flag('per-query', 200);
/** Skip anything implausible as a hand-written pattern. */
const MAX_BYTES = 300_000;

/**
 * ❗**Every query is a different way of being wrong.** Extensions find files whose *name* says
 * Strudel, dependency hits find projects that *build* on it, prose hits find people writing *about*
 * it. None of them finds the person who committed a `.js` full of patterns with no manifest, which
 * is why the tree walk below looks at every plausible file in a repo any of these reached.
 */
const CODE_QUERIES = [
  ['--extension=strudel'],
  ['--filename=package.json', '@strudel/core'],
  ['--filename=package.json', '@strudel/web'],
  ['--extension=mdx', 'strudel'],
  ['--extension=md', 'strudel.cc'],
  ['--extension=js', 'setcps'],
  ['--extension=js', 'setcpm'],
  ['--extension=ts', '@strudel/core'],
];

const REPO_QUERIES = [['--topic=strudel'], ['--topic=strudel-cc'], ['strudel', 'live', 'coding']];

/** Paths worth reading at all. */
const KEEP = /\.(strudel|md|mdx|js|mjs|ts|txt)$/i;
const SKIP_PATH = /(^|\/)(node_modules|dist|build|vendor|\.git|coverage|test-fixtures)(\/|$)|\.d\.ts$|\.min\.js$/i;

/**
 * ❗**The gate that decides whether a file is a pattern, and it has to be cheap and specific.**
 * `strudel` as a word appears in every README of every repo here; what does not is the *language* —
 * a sound call, a note call, a tempo statement, a mini string with an operator in it. A file has to
 * show one of these before it is kept, or the sample fills with prose about Strudel rather than
 * Strudel.
 */
const MARKERS = [
  /\bs\s*\(\s*["'`]/,
  /\bnote\s*\(\s*["'`]/,
  /\bn\s*\(\s*["'`]/,
  /\bsound\s*\(\s*["'`]/,
  /\bsetcps?m?\s*\(/,
  /\bstack\s*\(/,
  /\$\s*:/,
  /\.(jux|off|ply|euclid|struct|segment|chop|degrade|superimpose|room|lpf|gain|speed|fast|slow|rev)\s*\(/,
];
const looksLikeStrudel = (text) => MARKERS.some((re) => re.test(text));

/**
 * ❗**Presence cannot tell a pattern from a program that manipulates patterns, and the first sweep
 * proved it.** Of eighteen `.js`/`.ts` files kept by "contains a Strudel marker", most were
 * *tooling* — `render-pattern-sc.mjs`, `on-demand-loader.ts`, an LSP server — which mention `s(` or
 * `stack(` in passing. A pattern is not a file that says these words; it is a file made almost
 * entirely of them, so the test is **density**, not presence.
 *
 * Measured on that first sweep, the separation is clean and the gap is wide: real material scored
 * 0.88, 0.58, 0.35, 0.22 and 0.15, and the next file down was 0.06 — an LSP at 0.00 with seven
 * musical lines in 7 720. The threshold sits in the gap rather than at a round number.
 *
 * `density` and `musicalLines` are recorded on **every** entry, including the ones admitted without
 * a gate, because re-collecting costs a rate-limited sweep and re-thresholding should not. A
 * `.strudel` file that turns out to be a 974-line library of helper functions (0.04, and there is
 * one) stays in — its extension is its author saying what it is — but it is filterable afterwards
 * rather than indistinguishable.
 */
const SOURCE_DENSITY = 0.15;
const SOURCE_MIN_LINES = 3;

function density(text) {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '' && !l.startsWith('//') && !l.startsWith('*') && !l.startsWith('/*'));
  const musical = lines.filter((l) => MARKERS.some((re) => re.test(l))).length;
  return { musicalLines: musical, codeLines: lines.length, density: lines.length === 0 ? 0 : musical / lines.length };
}

const gh = async (args) => {
  const { stdout } = await run('gh', args, { maxBuffer: 64 * 1024 * 1024 });
  return stdout;
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * ❗**Code search is 10 requests a minute, and exceeding it fails the request rather than queuing
 * it.** The first full sweep lost all eight code queries to one 403 — the sizing probes beforehand
 * had already spent the window, so discovery ran on the repo searches alone and the run looked like
 * a thin corpus rather than a throttling problem. A retry after the window is the whole fix; the
 * pause between queries is what stops it being needed.
 */
const ghJson = async (args, retries = 1) => {
  try {
    return JSON.parse(await gh(args));
  } catch (err) {
    const msg = String(err);
    if (retries > 0 && /rate limit|403/i.test(msg)) {
      console.warn('  … rate limited, waiting 65 s');
      await sleep(65_000);
      return ghJson(args, retries - 1);
    }
    console.warn(`  ! ${args.slice(0, 3).join(' ')} — ${msg.split('\n')[0]}`);
    return [];
  }
};

/** Repos reached by any modality, with the queries that found each — provenance for the *search*. */
async function discover() {
  const repos = new Map();
  const add = (name, via) => {
    if (typeof name !== 'string') return;
    const seen = repos.get(name);
    if (seen === undefined) repos.set(name, { name, via: [via] });
    else if (!seen.via.includes(via)) seen.via.push(via);
  };

  for (const [at, q] of CODE_QUERIES.entries()) {
    // Under the 10/min ceiling with room for the pagination each query does on its own.
    if (at > 0) await sleep(8_000);
    const via = `code:${q.join(' ')}`;
    process.stdout.write(`search ${via} … `);
    const hits = await ghJson(['search', 'code', ...q, `--limit=${PER_QUERY}`, '--json', 'repository,path']);
    for (const h of hits) add(h.repository?.nameWithOwner, via);
    console.log(`${hits.length} files, ${repos.size} repos so far`);
  }

  for (const q of REPO_QUERIES) {
    const via = `repo:${q.join(' ')}`;
    process.stdout.write(`search ${via} … `);
    const hits = await ghJson(['search', 'repos', ...q, `--limit=${PER_QUERY}`, '--json', 'fullName']);
    for (const h of hits) add(h.fullName, via);
    console.log(`${hits.length} repos, ${repos.size} total`);
  }

  return [...repos.values()];
}

/**
 * How promising a path is, before its content is known. Only the extension and the folder are
 * available at this point, and that is enough for the ordering that matters.
 *
 * ❗**The cap has to discard the worst candidates, not the last ones.** A tree arrives in the
 * repository's own order, so a flat `slice()` keeps whatever sorts first — which in a monorepo is
 * `.github/` and `docs/` while `sets/` never gets read. The cap exists to stop one repository eating
 * the sweep; deciding *which* files it eats is this function's job.
 */
function priority(path) {
  if (/\.strudel$/i.test(path)) return 0;
  if (/(^|\/)(sets?|patterns?|tunes?|live|jams?|sketch\w*)\//i.test(path)) return 1;
  if (/\.(md|mdx)$/i.test(path)) return 2;
  return 3;
}

/** Every plausible path in a repo, from one tree request, best first. */
async function treeOf(repo) {
  const body = await ghJson(['api', `repos/${repo}/git/trees/HEAD?recursive=1`, '--jq', '{t:.tree}']);
  const tree = Array.isArray(body?.t) ? body.t : [];
  return tree
    .filter((e) => e.type === 'blob' && KEEP.test(e.path) && !SKIP_PATH.test(e.path) && (e.size ?? 0) <= MAX_BYTES)
    .map((e) => e.path)
    .sort((a, b) => priority(a) - priority(b) || a.localeCompare(b))
    .slice(0, FILES_PER_REPO);
}

const raw = async (repo, path) => {
  const url = `https://raw.githubusercontent.com/${repo}/HEAD/${path.split('/').map(encodeURIComponent).join('/')}`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const text = await res.text();
  return text.length > MAX_BYTES ? null : text;
};

/**
 * Pull the patterns out of one file.
 *
 * ❗**A `.strudel` file is one pattern; a markdown file is several.** Splitting fences matters more
 * than it sounds: a tutorial page holding twelve snippets counted as one document would weight a
 * single author's twelve examples as one, and counted as twelve *lines of one file* would lose the
 * boundaries entirely. Same reasoning as the vendored extractor's three carriers, one population
 * further out.
 */
function patternsIn(path, text) {
  const out = [];
  const take = (kind, body) => out.push({ kind, text: body, ...density(body) });

  if (/\.strudel$/i.test(path)) {
    // The extension is the author saying what the file is, so no gate — see `SOURCE_DENSITY`.
    if (looksLikeStrudel(text)) take('set', text);
    return out;
  }
  if (/\.(md|mdx)$/i.test(path)) {
    // A fenced block is already delimited by someone who meant it as a pattern.
    for (const m of text.matchAll(/```+\s*strudel[^\n]*\n([\s\S]*?)```/g)) {
      if (looksLikeStrudel(m[1])) take('fence', m[1]);
    }
    for (const m of text.matchAll(/<MiniRepl[^>]*tune=\{`([\s\S]*?)`\}/g)) {
      if (looksLikeStrudel(m[1])) take('minirepl', m[1]);
    }
    return out;
  }
  // A source file is kept whole or not at all — a pattern inside an application is not separable
  // from the code around it by anything short of parsing, and this is a sample, not a census. It is
  // also the one carrier with no author-supplied signal of intent, hence the density gate.
  const d = density(text);
  if (d.density >= SOURCE_DENSITY && d.musicalLines >= SOURCE_MIN_LINES) out.push({ kind: 'source', text, ...d });
  return out;
}

/** Run `jobs` with at most `n` in flight. */
async function pool(items, n, work) {
  let i = 0;
  const workers = Array.from({ length: Math.min(n, items.length) }, async () => {
    while (i < items.length) {
      const at = i++;
      try {
        await work(items[at], at);
      } catch (err) {
        console.warn(`  ! ${String(err).split('\n')[0]}`);
      }
    }
  });
  await Promise.all(workers);
}

async function main() {
  console.log(`collecting into ${OUT}/ — repos<=${REPO_CAP}, files/repo<=${FILES_PER_REPO}\n`);
  const found = await discover();
  console.log(`\n${found.length} repos discovered; expanding the first ${Math.min(REPO_CAP, found.length)}\n`);

  /**
   * ❗**A sweep adds to the collection; it does not replace it.** The first version wiped
   * `patterns/` on start, which is fine until a run loses a modality to a rate limit — then the
   * obvious fix, running it again, destroys the good half to retry the bad one. Discovery is
   * rate-limited and partial by nature, so **merging is the only mode that makes a second attempt
   * cheap**, and content-hash names mean a re-collected file simply overwrites itself.
   */
  mkdirSync(join(OUT, 'patterns'), { recursive: true });
  const seen = new Map();
  let priorWalked = null;
  try {
    const prior = JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8'));
    for (const e of prior.patterns ?? []) seen.set(e.sha256, e);
    priorWalked = prior.walkedRepos ?? null;
    console.log(`merging into ${seen.size} patterns already collected\n`);
  } catch {
    console.log('starting a fresh collection\n');
  }

  /**
   * ❗**Discovery finds more repos than a run expands, so the next run must start where this one
   * stopped.** The first two sweeps discovered 685 and expanded 400; without this the obvious third
   * sweep re-walks those 400 — 26 000 file fetches — to reach the 285 nobody has looked at. Recorded
   * rather than derived, because search results shift between runs and "the first 400" is not a
   * stable set. `--rewalk` forces a full pass when a repo may have gained patterns since.
   */
  const walked = new Set(argv.includes('--rewalk') ? [] : (priorWalked ?? []));
  if (walked.size > 0) console.log(`skipping ${walked.size} repos already walked (--rewalk to redo)\n`);

  let files = 0;
  let repoNo = 0;

  for (const repo of found.filter((r) => !walked.has(r.name)).slice(0, REPO_CAP)) {
    walked.add(repo.name);
    repoNo += 1;
    const paths = await treeOf(repo.name);
    if (paths.length === 0) continue;
    let kept = 0;
    await pool(paths, 8, async (path) => {
      const text = await raw(repo.name, path);
      if (text === null) return;
      files += 1;
      for (const p of patternsIn(path, text)) {
        const body = p.text.trim();
        if (body.length < 20) continue;
        const sha = createHash('sha256').update(body).digest('hex');
        if (seen.has(sha)) {
          seen.get(sha).alsoIn.push(`${repo.name}/${path}`);
          continue;
        }
        const file = `${sha.slice(0, 16)}.txt`;
        writeFileSync(join(OUT, 'patterns', file), body, 'utf8');
        seen.set(sha, {
          file,
          sha256: sha,
          kind: p.kind,
          bytes: body.length,
          density: Number(p.density.toFixed(3)),
          musicalLines: p.musicalLines,
          codeLines: p.codeLines,
          repo: repo.name,
          path,
          url: `https://github.com/${repo.name}/blob/HEAD/${path}`,
          foundVia: repo.via,
          alsoIn: [],
        });
        kept += 1;
      }
    });
    console.log(`[${repoNo}/${Math.min(REPO_CAP, found.length)}] ${repo.name} — ${paths.length} files, +${kept}`);
  }

  const entries = [...seen.values()];
  const byKind = {};
  for (const e of entries) byKind[e.kind] = (byKind[e.kind] ?? 0) + 1;

  writeFileSync(
    join(OUT, 'manifest.json'),
    `${JSON.stringify(
      {
        generatedBy: 'tools/ingest/collect-wild.mjs',
        at: new Date().toISOString(),
        note: 'Opportunistic sample from GitHub. NOT the vendored corpus, NOT a census, and never to be merged with corpus/ numbers.',
        counts: { reposThisRun: repoNo, reposWalked: walked.size, filesRead: files, patterns: entries.length, byKind },
        walkedRepos: [...walked].sort(),
        patterns: entries,
      },
      null,
      1,
    )}\n`,
    'utf8',
  );

  console.log(`\n${entries.length} unique patterns from ${files} files across ${repoNo} repos`);
  console.log(Object.entries(byKind).map(([k, n]) => `  ${k}: ${n}`).join('\n'));
}

await main();
