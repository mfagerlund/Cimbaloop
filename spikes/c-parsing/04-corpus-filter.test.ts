/**
 * Spike C / 4 — run the static filter over the whole corpus and check the committed report.
 *
 * This answers a curation question, not a security one. `specs/security.md` is explicit that a
 * static check is not the boundary; what it buys here is a *named list* of which vendored
 * patterns reach for the network, the DOM or live input, which is exactly what D10's
 * "bundle-resolvable samples only" and P7's representability accounting need.
 *
 * Nothing in this file evaluates anything.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { filterSource, type Finding } from '@cimbaloop/loopgraph/sandbox/filter';
import { CORPUS_DIR, loadManifest, readSource, uniquePatterns } from './corpus.ts';

const manifest = loadManifest();
const patterns = uniquePatterns(manifest).filter((p) => p.lang !== 'mondo');

interface Row {
  id: string;
  verdict: string;
  url: string;
  findings: { rule: string; name: string; line: number }[];
}

const rows: Row[] = patterns.map((p) => {
  const r = filterSource(readSource(p));
  return {
    id: p.id,
    verdict: r.verdict,
    url: p.origin.url,
    findings: r.findings.map((f: Finding) => ({ rule: f.rule, name: f.name, line: f.line })),
  };
});

describe('corpus filter report', () => {
  test('every pattern gets a verdict, and the committed report still describes them', () => {
    const byVerdict = { allow: 0, flag: 0, deny: 0 } as Record<string, number>;
    const byRule: Record<string, number> = {};
    const byName: Record<string, number> = {};

    for (const r of rows) {
      byVerdict[r.verdict] = (byVerdict[r.verdict] ?? 0) + 1;
      for (const f of r.findings) {
        byRule[f.rule] = (byRule[f.rule] ?? 0) + 1;
        byName[`${f.rule}:${f.name}`] = (byName[`${f.rule}:${f.name}`] ?? 0) + 1;
      }
    }

    const report = {
      note: 'Static triage only. NOT a safety certificate — see packages/loopgraph/src/sandbox/filter.ts.',
      corpus: manifest.origin,
      scanned: rows.length,
      byVerdict,
      byRule,
      byName: Object.fromEntries(Object.entries(byName).sort((a, b) => b[1] - a[1])),
      denied: rows.filter((r) => r.verdict === 'deny'),
      flagged: rows.filter((r) => r.verdict === 'flag'),
    };

    /**
     * 🛑 **A test may not write into the repository, and this one did — on every `npm test`.**
     * `corpus/` is documented as generated and never hand-edited, and this rewrote one of its files
     * as a side effect of running the suite: a CI run left a dirty tree, and a change to `filter.ts`
     * silently rewrote the committed artefact instead of disagreeing with it. **Never let a
     * conversion be its own evidence** — the same rule `assets/` exists for, where a generator
     * whose input was one of its outputs would have degraded the mark a little per run.
     *
     * So the committed report is now the **expectation**: the run compares, and regenerating is a
     * deliberate act with a name.
     */
    const text = JSON.stringify(report, null, 2) + '\n';
    const at = join(CORPUS_DIR, 'filter-report.json');
    if (process.env['CIMBALOOP_WRITE_CORPUS'] === '1') {
      writeFileSync(at, text, 'utf8');
    } else {
      expect(
        readFileSync(at, 'utf8'),
        'corpus/filter-report.json no longer matches what filter.ts produces — rerun with CIMBALOOP_WRITE_CORPUS=1 and commit the diff',
      ).toBe(text);
    }

    console.log('verdicts:', JSON.stringify(byVerdict));
    console.log('rules:', JSON.stringify(byRule));
    console.log('top names:', JSON.stringify(Object.entries(report.byName).slice(0, 12)));

    expect(byVerdict.allow! + byVerdict.flag! + byVerdict.deny!).toBe(rows.length);
  });

  test('the corpus is not clean — which is the finding, not a failure', () => {
    // Recorded as an inequality, not a pinned number: the point is that "vendored from the
    // official repo" and "safe to execute" are different claims, and the corpus proves it.
    const dirty = rows.filter((r) => r.verdict !== 'allow');
    expect(dirty.length).toBeGreaterThan(0);
  });

  test('the three deliberate counter-examples fail closed as parse errors', () => {
    for (const id of ['docs/learn-code-002', 'docs/learn-code-003', 'docs/learn-code-004']) {
      const row = rows.find((r) => r.id === id)!;
      expect(row.verdict).toBe('deny');
      expect(row.findings[0]?.rule).toBe('parse-error');
    }
  });
});
