/**
 * Loader for the vendored corpus (`corpus/`, produced by `tools/ingest/extract-corpus.mjs`).
 *
 * Shared by Spike C's parse gate and Spike A's period histogram. Reads from disk rather
 * than importing JSON so a missing corpus fails with a sentence instead of a resolver error.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const CORPUS_DIR = join(REPO_ROOT, 'corpus');

export interface CorpusEntry {
  id: string;
  kind: 'tune' | 'docs';
  carrier: string;
  lang: 'js' | 'mondo';
  file: string;
  sha256: string;
  duplicateOf?: string;
  title?: string;
  author: string | null;
  license: string | null;
  origin: { repo: string; commit: string; path: string; line: number; url: string };
  stats: { lines: number; chars: number; dollarLayers: number; hasStack: boolean; hasSamples: boolean };
}

export interface CorpusManifest {
  generatedBy: string;
  origin: { repo: string; commit: string };
  counts: { total: number; unique: number; tunes: number; docs: number; mondo: number; skipped: number };
  skipped: unknown[];
  patterns: CorpusEntry[];
}

export function loadManifest(): CorpusManifest {
  const path = join(CORPUS_DIR, 'manifest.json');
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as CorpusManifest;
  } catch {
    throw new Error(
      `No corpus at ${path}. Regenerate it: clone https://codeberg.org/uzu/strudel and run\n` +
        `  node tools/ingest/extract-corpus.mjs <checkout>`,
    );
  }
}

export function readSource(entry: CorpusEntry): string {
  return readFileSync(join(CORPUS_DIR, 'patterns', entry.file), 'utf8');
}

/** Deduplicated corpus — the German workshop pages carry byte-identical tunes. */
export function uniquePatterns(m: CorpusManifest = loadManifest()): CorpusEntry[] {
  return m.patterns.filter((p) => !p.duplicateOf);
}
