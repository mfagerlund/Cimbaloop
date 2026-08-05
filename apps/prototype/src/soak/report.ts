/**
 * The run's deliverable — `ROADMAP.md` R0's signoff is a list of things that must be *recorded*,
 * and a number that was only ever on screen is not recorded.
 *
 * ❗**A soak that reports to a `<div>` produces nothing.** R0's gate asks for "device, cps, section
 * count, duration, console captured" and for the control run's numbers alongside the cached run's —
 * which means the two runs have to be *comparable*, in the same units, hours apart, possibly on
 * different machines. That is a document, not a readout. `format` is pure so the shape of that
 * document is testable, and so a run can be replayed into it without a browser.
 *
 * The device fields are captured rather than typed. A soak whose provenance depends on somebody
 * remembering to write down which laptop it was is a soak whose two halves can silently be from two
 * machines — and the whole point of the control run is that it differs from the cached run in
 * exactly one thing.
 */

export interface Attempt {
  tried: number;
  found: number;
}

export interface Run {
  /** ISO timestamp, from the caller — nothing here reads a clock. */
  at: string;
  /** `navigator.userAgent`, verbatim. Long and ugly; the alternative is a guess. */
  agent: string;
  /** `navigator.hardwareConcurrency`, or 0 when the browser will not say. */
  cores: number;
  cached: boolean;
  cps: number;
  tracks: number;
  sections: number;
  occurrences: number;
  /** Wall-clock milliseconds the driver ran. */
  elapsedMs: number;
  ticks: number;
  cycleTicks: number;
  /** `skip query: too late`. The number the gate is about. */
  late: number;
  /** krill parses over the whole run, from the counting runtime. */
  parses: number;
  /**
   * ❗**Proof of life for the instrument itself.** `late` is counted by patching `console.log`, so a
   * patch that never installed reports `late: 0` — a PASS earned by measuring nothing, which is the
   * harness's own failure mode reproduced one level inside it. `@strudel/core`'s `logger` calls
   * `console.log` for every line it emits, `[cyclist] start` among them, so a run that boots an
   * engine and sees **zero** console lines has a dead monitor rather than a quiet one.
   */
  seen: number;
  attempts: Record<string, Attempt>;
  lines: readonly { at: number; text: string }[];
}

export type Outcome = 'void' | 'pass' | 'fail' | 'inconclusive' | 'control-failed';

/**
 * ❗**A run with a missed selector is `void`, and that is checked before anything else.** If a step
 * found no target the workload drove nothing, and "zero dropped ticks" is then a statement about an
 * idle page. Silence from a broken instrument reads exactly like success.
 */
export function verdict(run: Run): { outcome: Outcome; text: string } {
  // ❗Before the selectors, because it is the more basic failure: a dead monitor cannot report a
  // dropped tick, so `late: 0` from a run that saw no console output at all is not a result.
  if (run.seen === 0) {
    return {
      outcome: 'void',
      text: 'VOID — the console monitor saw nothing all run. `[cyclist] start` alone should have reached it, so the patch is not installed and the dropped-tick count means nothing.',
    };
  }
  const missed = Object.entries(run.attempts).filter(([, a]) => a.found < a.tried);
  if (missed.length > 0) {
    return {
      outcome: 'void',
      text: `VOID — ${missed.map(([k]) => k).join(', ')} found no target, so the workload drove nothing. Fix the selectors in \`workload.ts\` and run again.`,
    };
  }
  if (run.cached) {
    return run.late === 0
      ? { outcome: 'pass', text: 'PASS — no tick was dropped. Now run it again with the cache OFF; that run must fail.' }
      : {
          outcome: 'fail',
          text: `FAIL — ${run.late} dropped tick${run.late === 1 ? '' : 's'}, i.e. that many holes in the music.`,
        };
  }
  return run.late === 0
    ? {
        outcome: 'inconclusive',
        text: 'INCONCLUSIVE — the control run was supposed to fail. With no evaluator cache the workload is still too light to drop a tick, so the cached run proves nothing about the cache.',
      }
    : {
        outcome: 'control-failed',
        text: `CONTROL FAILED AS EXPECTED — ${run.late} dropped ticks with no cache. The cached run's pass is a real result.`,
      };
}

const pct = (a: Attempt): string => (a.tried === 0 ? '—' : `${a.found}/${a.tried}`);

/** Markdown, because the destination is `DECISIONS.md` under Measured and a chat message. */
export function format(run: Run): string {
  const v = verdict(run);
  const seconds = run.elapsedMs / 1000;
  const kinds = Object.keys(run.attempts).sort();

  return [
    `## Soak — ${run.cached ? 'cached' : 'CONTROL, evaluator cache off'} — ${run.at}`,
    '',
    `**${v.text}**`,
    '',
    '| | |',
    '|---|---|',
    `| dropped ticks (\`skip query: too late\`) | **${run.late}** |`,
    `| duration | ${seconds.toFixed(0)} s |`,
    `| krill parses | ${run.parses} |`,
    `| console lines seen | ${run.seen} |`,
    `| parses per second | ${seconds > 0 ? (run.parses / seconds).toFixed(1) : '—'} |`,
    `| document | ${run.sections} sections × ${run.tracks} tracks, ${run.occurrences} occurrences |`,
    `| cps | ${run.cps} |`,
    `| workload cycles | ${Math.floor(run.ticks / run.cycleTicks)} |`,
    `| evaluator cache | ${run.cached ? 'on' : 'OFF (control)'} |`,
    `| cores | ${run.cores === 0 ? 'unreported' : run.cores} |`,
    '',
    '### Gestures — found / attempted',
    '',
    kinds.length === 0 ? '_none_' : kinds.map((k) => `- \`${k}\` ${pct(run.attempts[k]!)}`).join('\n'),
    '',
    '### Console',
    '',
    run.lines.length === 0
      ? '_nothing recorded._'
      : ['```', ...run.lines.map((l) => `${(l.at / 1000).toFixed(1)}s  ${l.text}`), '```'].join('\n'),
    '',
    `<sub>${run.agent}</sub>`,
    '',
  ].join('\n');
}
