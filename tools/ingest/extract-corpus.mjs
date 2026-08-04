#!/usr/bin/env node
/**
 * Extract the Strudel corpus into `corpus/`.
 *
 * Usage:  node tools/ingest/extract-corpus.mjs <path-to-strudel-checkout>
 *
 * Reads three carriers of pattern source out of a Strudel checkout:
 *
 *   1. `website/src/repl/tunes.mjs`      — the REPL's example tunes, one per `export const`
 *   2. `<MiniRepl tune={`…`} />` in .mdx — the docs' live examples
 *   3. ```strudel fences in .mdx         — the docs' non-live examples
 *
 * Writes one `.txt` per pattern plus a `manifest.json` carrying provenance
 * (`origin.repo`, `origin.commit`, `origin.path`, `origin.line`, `author`, `license`)
 * for every entry, per the project's "record provenance from the first commit" rule.
 *
 * This is a text extractor. It does not evaluate anything — see
 * `spikes/c-parsing/03-corpus-parse.test.ts` (parse gate) and
 * `spikes/a-headless/06-corpus-period.test.ts` (period histogram) for the
 * passes that do.
 */
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as acornParse } from 'acorn';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const OUT_DIR = join(REPO_ROOT, 'corpus');
const ORIGIN_REPO = 'https://codeberg.org/uzu/strudel';

// ── helpers ────────────────────────────────────────────────────────────────

const sha256 = (s) => createHash('sha256').update(s, 'utf8').digest('hex');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

function walk(dir, pred, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) walk(p, pred, acc);
    else if (pred(p)) acc.push(p);
  }
  return acc;
}

/** Cooked value of a template literal we have already checked has no `${}`. */
function cookTemplate(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length) {
      const c = raw[++i];
      out += c === 'n' ? '\n' : c === 't' ? '\t' : c === 'r' ? '\r' : c;
    } else out += raw[i];
  }
  return out;
}

/**
 * Scan forward from the backtick at `start` to its matching close, respecting
 * backslash escapes and `${…}` nesting. Returns {raw, end, hasInterpolation}.
 */
function scanTemplate(text, start) {
  let depth = 0;
  let hasInterpolation = false;
  for (let i = start + 1; i < text.length; i++) {
    const c = text[i];
    if (c === '\\') { i++; continue; }
    if (depth === 0 && c === '$' && text[i + 1] === '{') { hasInterpolation = true; depth++; i++; continue; }
    if (depth > 0) {
      if (c === '{') depth++;
      else if (c === '}') depth--;
      continue;
    }
    if (c === '`') return { raw: text.slice(start + 1, i), end: i, hasInterpolation };
  }
  return null;
}

/** `// @by Felix Roos` style markers Strudel puts at the head of a tune. */
function readMarkers(source) {
  const markers = {};
  for (const line of source.split('\n')) {
    const m = /^\s*\/\/\s*@(\w+)\s+(.*)$/.exec(line);
    if (m) markers[m[1]] = m[2].trim();
    else if (!/^\s*\/\//.test(line) && line.trim() !== '') break; // header block only
  }
  return markers;
}

// ── carrier 1: tunes.mjs ───────────────────────────────────────────────────

function extractTunes(checkout) {
  const rel = 'website/src/repl/tunes.mjs';
  const path = join(checkout, ...rel.split('/'));
  const text = readFileSync(path, 'utf8');
  const ast = acornParse(text, { ecmaVersion: 2022, sourceType: 'module', locations: true });
  const out = [];

  for (const node of ast.body) {
    if (node.type !== 'ExportNamedDeclaration' || node.declaration?.type !== 'VariableDeclaration') continue;
    for (const decl of node.declaration.declarations) {
      const init = decl.init;
      if (init?.type !== 'TemplateLiteral') continue;
      if (init.expressions.length > 0) {
        out.push({ skipped: 'template-interpolation', name: decl.id.name, line: decl.loc.start.line });
        continue;
      }
      out.push({
        name: decl.id.name,
        source: init.quasis[0].value.cooked,
        path: rel,
        line: init.loc.start.line,
      });
    }
  }
  return out;
}

// ── carrier 2 & 3: the docs ────────────────────────────────────────────────

function extractDocs(checkout) {
  const pagesDir = join(checkout, 'website', 'src', 'pages');
  const files = walk(pagesDir, (p) => p.endsWith('.mdx')).sort();
  const out = [];

  for (const file of files) {
    const rel = relative(checkout, file).split(sep).join('/');
    const text = readFileSync(file, 'utf8');

    // <MiniRepl … tune={`…`} … />
    for (let i = text.indexOf('tune={`'); i !== -1; i = text.indexOf('tune={`', i + 1)) {
      const lit = scanTemplate(text, i + 'tune={'.length);
      if (!lit) continue;
      if (lit.hasInterpolation) {
        out.push({ skipped: 'template-interpolation', path: rel, line: lineOf(text, i) });
        continue;
      }
      // The `mondo` prop switches the REPL to Mondo Notation — a lisp-like standalone
      // pattern language, *not* JavaScript. Without this the parse gate reads 24 of these
      // as broken Strudel. `learn/mondo-notation.mdx` is the only page that uses it.
      const tagStart = text.lastIndexOf('<MiniRepl', i);
      const props = tagStart === -1 ? '' : text.slice(tagStart, i);
      const lang = /(^|\s)mondo(\s|$)/.test(props) ? 'mondo' : 'js';
      out.push({ carrier: 'minirepl', lang, source: cookTemplate(lit.raw), path: rel, line: lineOf(text, i) });
    }

    // ```strudel … ```
    const fence = /^```strudel\b[^\n]*\n([\s\S]*?)^```/gm;
    for (let m = fence.exec(text); m; m = fence.exec(text)) {
      out.push({ carrier: 'fence', lang: 'js', source: m[1], path: rel, line: lineOf(text, m.index) });
    }
  }
  return out;
}

// ── main ───────────────────────────────────────────────────────────────────

const checkout = process.argv[2];
if (!checkout) {
  console.error('usage: node tools/ingest/extract-corpus.mjs <path-to-strudel-checkout>');
  process.exit(2);
}

const commit = execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();

const slug = (s) =>
  s.replace(/^website\/src\/pages\//, '').replace(/\.mdx$/, '').replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase();

const raw = [];
const skipped = [];

for (const t of extractTunes(checkout)) {
  if (t.skipped) { skipped.push({ ...t, kind: 'tune' }); continue; }
  raw.push({ id: `tunes/${t.name}`, kind: 'tune', carrier: 'export', lang: 'js', ...t });
}

const perFile = new Map();
for (const d of extractDocs(checkout)) {
  if (d.skipped) { skipped.push({ ...d, kind: 'docs' }); continue; }
  const base = slug(d.path);
  const n = (perFile.get(base) ?? 0) + 1;
  perFile.set(base, n);
  raw.push({ id: `docs/${base}-${String(n).padStart(3, '0')}`, kind: 'docs', ...d });
}

// Deduplicate on exact source text. German workshop pages are translations of the
// English ones and carry byte-identical tunes; keeping both would double-count the
// histogram. The duplicate keeps a manifest entry pointing at the original.
const firstByHash = new Map();
const entries = [];

for (const r of raw) {
  const source = r.source.replace(/\s+$/, '');
  const hash = sha256(source);
  const markers = readMarkers(source);
  const original = firstByHash.get(hash);
  if (!original) firstByHash.set(hash, r.id);

  entries.push({
    id: r.id,
    kind: r.kind,
    carrier: r.carrier,
    lang: r.lang,
    file: `${r.id.replace('/', '__')}.txt`,
    sha256: hash,
    ...(original ? { duplicateOf: original } : {}),
    title: markers.title ?? (r.kind === 'tune' ? r.name : undefined),
    author: markers.by ?? null,
    license: markers.license ?? null,
    origin: {
      repo: ORIGIN_REPO,
      commit,
      path: r.path,
      line: r.line,
      url: `${ORIGIN_REPO}/src/commit/${commit}/${r.path}#L${r.line}`,
    },
    stats: {
      lines: source.split('\n').length,
      chars: source.length,
      dollarLayers: (source.match(/^\s*\$?\w*\s*:\s*/gm) ?? []).filter((s) => /^\s*[\w$]+\s*:/.test(s)).length,
      hasStack: /\bstack\s*\(/.test(source),
      hasSamples: /\bsamples\s*\(/.test(source),
    },
    source,
  });
}

rmSync(join(OUT_DIR, 'patterns'), { recursive: true, force: true });
mkdirSync(join(OUT_DIR, 'patterns'), { recursive: true });

for (const e of entries) writeFileSync(join(OUT_DIR, 'patterns', e.file), e.source, 'utf8');

const manifest = {
  generatedBy: 'tools/ingest/extract-corpus.mjs',
  origin: { repo: ORIGIN_REPO, commit },
  counts: {
    total: entries.length,
    unique: entries.filter((e) => !e.duplicateOf).length,
    tunes: entries.filter((e) => e.kind === 'tune').length,
    docs: entries.filter((e) => e.kind === 'docs').length,
    mondo: entries.filter((e) => e.lang === 'mondo').length,
    skipped: skipped.length,
  },
  skipped,
  patterns: entries.map(({ source, ...rest }) => rest),
};

writeFileSync(join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');

console.log(JSON.stringify(manifest.counts, null, 2));
if (skipped.length) console.log('skipped:', JSON.stringify(skipped, null, 2));
