/**
 * Spike A / 6 — the period histogram, checked into the test suite as *evidence*, not as a run.
 *
 * The measurement itself lives in `tools/ingest/period-histogram.mjs` and takes about a minute
 * in a hardened child process, because it evaluates every corpus pattern. This file reads its
 * output and asserts the properties the `specs/period.md` §7 decision rests on, so that a
 * regenerated corpus cannot quietly change the conclusion without a test going red.
 *
 * Nothing here evaluates anything.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CORPUS_DIR, loadManifest } from '../c-parsing/corpus.ts';

interface Tally {
  scanned: number;
  ran: number;
  repeated: number;
  neverRepeatedWithin: number;
  threw: number;
  queryThrew: number;
  silent: number;
  withinCap: Record<string, number>;
  fractionWithin16: number | null;
  medianPeriod: number | null;
}

const report = JSON.parse(readFileSync(join(CORPUS_DIR, 'period-histogram.json'), 'utf8')) as {
  corpus: { commit: string };
  maxCyclesProbed: number;
  summary: { all: Tally; tunes: Tally; docs: Tally };
  histogram: Record<string, number>;
  results: { id: string; kind?: string; status: string; period?: number }[];
};

describe('the histogram is the corpus it claims to be', () => {
  test('measured against the same commit the manifest pins', () => {
    expect(report.corpus.commit).toBe(loadManifest().origin.commit);
  });

  test('probed well past the cap it is testing — otherwise the answer is rigged', () => {
    expect(report.maxCyclesProbed).toBeGreaterThanOrEqual(64);
  });

  test('the denominator includes patterns that never repeated', () => {
    // The easy way to make a cap look survivable is to divide only by the patterns that
    // repeated. `ran` must be repeated + neverRepeated for every population.
    for (const t of [report.summary.all, report.summary.tunes, report.summary.docs]) {
      expect(t.ran).toBe(t.repeated + t.neverRepeatedWithin);
    }
  });
});

describe('§7: does the 16-cycle cap survive?', () => {
  test('❗ it does not — the cap admits under a fifth of the tunes', () => {
    const t = report.summary.tunes;
    expect(t.ran).toBeGreaterThanOrEqual(25); // 27 of 31; only the two csound tunes are lost
    expect(t.fractionWithin16!).toBeLessThan(0.2);
  });

  test('❗ most tunes have no period to cap — they never repeat inside 64 cycles', () => {
    const t = report.summary.tunes;
    expect(t.neverRepeatedWithin / t.ran).toBeGreaterThan(0.5);
  });

  test('the docs snippets DO fit, which is how the cap looked reasonable', () => {
    // 94% within 16 and a median period of 1. Teaching one-liners, not loops. Averaging the two
    // populations together is what hides the tunes — hence the split.
    const d = report.summary.docs;
    expect(d.fractionWithin16!).toBeGreaterThan(0.9);
    expect(d.medianPeriod).toBe(1);
  });

  test('the periods that do occur are dominated by 1, 2, 4, 8 — powers of two', () => {
    const h = report.histogram;
    const pow2 = (h['1'] ?? 0) + (h['2'] ?? 0) + (h['4'] ?? 0) + (h['8'] ?? 0);
    const total = Object.values(h).reduce((a, b) => a + b, 0);
    expect(pow2 / total).toBeGreaterThan(0.8);
  });
});

describe('the failure modes are distinguished, not averaged in', () => {
  test('a pattern that throws on query is not counted as measured', () => {
    // `queryArc` swallows exceptions and returns `[]`, so a pattern that throws every query
    // fingerprints as identical-every-cycle and reports **period 1** — the most flattering
    // possible answer, reached by total failure. `festivalOfFingers` did exactly this before
    // the guard existed.
    const statuses = new Set(report.results.map((r) => r.status));
    expect(statuses.has('query-threw') || statuses.has('silent')).toBe(true);
    for (const r of report.results) {
      // `over-cap` records `period: null` — it ran and did not repeat, which is a measurement.
      if (r.status === 'ok') expect(r.period).toBeGreaterThan(0);
      else expect(r.period ?? null).toBeNull();
    }
  });

  test('every result carries exactly one status, and they account for the scan', () => {
    const t = report.summary.all;
    const counted = t.ran + t.threw + t.queryThrew + t.silent;
    expect(counted).toBe(t.scanned);
  });
});
