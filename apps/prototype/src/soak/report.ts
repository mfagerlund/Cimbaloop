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

import { DRAG_COMMITS, LOOKAHEAD_MS, expectedLate, stallCount } from './workload.ts';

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
   * `evalDoc` calls over the whole run — i.e. **edits the app actually accepted**.
   *
   * ❗**Added because R2's first run could not be read without it.** It reported 297 parses against
   * R0's 250 and `slide 900/900`, and those two facts are consistent with two opposite stories: a
   * drag that arrives and costs almost nothing because the caches absorb it, or a drag that never
   * arrives at all while the harness counts a target it found. `found` cannot tell them apart — it
   * is a claim about the *element*, not about the framework agreeing an event happened, which is
   * exactly the door the react-dom value tracker came through. This is the number that separates
   * them: a one-second drag through the 60 ms coalescer is ~16 commits, so a cycle's drag is worth
   * ~16 here or it did not land.
   */
  commits: number;
  /**
   * ❗**Proof of life for the instrument itself.** `late` is counted by patching `console.log`, so a
   * patch that never installed reports `late: 0` — a PASS earned by measuring nothing, which is the
   * harness's own failure mode reproduced one level inside it. `@strudel/core`'s `logger` calls
   * `console.log` for every line it emits, `[cyclist] start` among them, so a run that boots an
   * engine and sees **zero** console lines has a dead monitor rather than a quiet one.
   */
  seen: number;
  /**
   * Milliseconds the driver blocks the main thread once per cycle, or 0 for a normal run.
   *
   * ❗**The positive control, and the one the first pair of runs was missing.** Cache-on and
   * cache-off both read `late: 0`, which is consistent with a working editor *and* with a monitor
   * that never counts the string — the readings are identical. A block longer than the scheduler's
   * 200 ms lookahead **must** produce the line, so this is the run that decides which of the two the
   * clean sheet was. See `workload.ts`'s `LOOKAHEAD_MS` for where the number comes from.
   */
  stallMs: number;
  /**
   * Whether this run was supposed to have a peer feeding it — `ROADMAP.md` R4.5 signoff box 3.
   *
   * ❗**Declared by the operator, and checked against `flashes`.** It is the *claim*; `flashes` is the
   * evidence. Deriving it from `flashes > 0` instead would make the two agree by construction and
   * there would be nothing left to catch — the interesting run is exactly the one where somebody
   * started `soak:peer`, it silently connected to the wrong room, and the soak sailed through with
   * `late: 0`. Same shape as `stallMs`: an input that says what the run was *for*, so the verdict can
   * tell a clean sheet from a run that measured nothing.
   */
  peerFed: boolean;
  /** `.row__flash` elements mounted — remote edits that reached the screen. See `peers.ts`. */
  flashes: number;
  /** Distinct actors seen flashing, by hue. */
  peerActors: number;
  /** Milliseconds to the first remote edit, or `null` if none arrived. */
  firstFlashMs: number | null;
  attempts: Record<string, Attempt>;
  lines: readonly { at: number; text: string }[];
}

export type Outcome =
  | 'void'
  | 'pass'
  | 'fail'
  | 'inconclusive'
  | 'control-failed'
  | 'instrument-ok'
  | 'instrument-blind';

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
  /**
   * 🛑 **A run that never started is not a clean run, and it read as one for eighteen days.**
   * Measured 2026-08-28: `Soak` mounts `<App/>`, and since U0 the app renders **by route** — at
   * `/soak.html` the route is `unknown`, so what mounted was the chrome and a "no such page", the
   * transport button never appeared, `start()` gave up with a note, and the report printed
   * **PASS — no tick was dropped**. Every instrument in this file was working: `seen` counted the
   * two console lines Vite writes, and the selector check compares `found < tried` **per kind of
   * gesture**, so a run with *no kinds at all* has nothing to compare and falls through clean.
   *
   * ❗The same rule as the three below it, applied one step earlier: `seen`, `found` and `flashes`
   * each catch an instrument that saw nothing, and this catches the workload that did nothing. An
   * empty `attempts` is not "no misses"; it is no evidence.
   */
  if (run.ticks === 0 || Object.keys(run.attempts).length === 0) {
    return {
      outcome: 'void',
      text: `VOID — the workload never ran: ${run.ticks} tick${run.ticks === 1 ? '' : 's'} and no gesture was even attempted. Read the note under the controls; the usual cause is that the editor never mounted, and a dropped-tick count from a page with no editor on it is a statement about nothing.`,
    };
  }
  const missed = Object.entries(run.attempts).filter(([, a]) => a.found < a.tried);
  if (missed.length > 0) {
    return {
      outcome: 'void',
      text: `VOID — ${missed.map(([k]) => k).join(', ')} found no target, so the workload drove nothing. Fix the selectors in \`workload.ts\` and run again.`,
    };
  }
  // ❗**A peer-fed run that received nothing is void, and this must come before the gates.** The
  // failure it catches is silent and flattering in equal measure: `soak:peer` connects to the wrong
  // room, or is refused every command, and the soak reports a serene `late: 0` for a session with no
  // remote traffic in it. Third instance of one rule in this file — `seen`, `found`, and now
  // `flashes`: an instrument that cannot say what it saw cannot report a clean result.
  if (run.peerFed && run.flashes === 0) {
    return {
      outcome: 'void',
      text: 'VOID — this run was marked peer-fed and not one remote edit ever reached the screen. Check `soak:peer`’s own output: it prints what it sent, and says so loudly when nothing landed. Until a flash arrives, `late: 0` here is a statement about a session nobody else was in.',
    };
  }
  // ❗The positive control outranks both gates, because it is not asking about this document at all
  // — it is asking whether a dropped tick would have been *seen*. Until one run answers yes, every
  // `late: 0` in this file is an unfalsified claim.
  if (run.stallMs > 0) {
    const stalls = stallCount(run.ticks, run.cycleTicks);
    const each = expectedLate(run.stallMs);
    const want = each * stalls;
    if (run.late > 0) {
      const per = stalls === 0 ? run.late : run.late / stalls;
      // ❗The model is a claim about **one** block, so it is checked per stall. Agreement to within a
      // tick is expected: the block lands at an arbitrary offset on the 50 ms phase grid, so a 400 ms
      // stall costs 4, 5 or 6 depending where it falls.
      const agrees = each > 0 && Math.abs(per - each) <= 1;
      return {
        outcome: 'instrument-ok',
        text: `INSTRUMENT PROVEN — ${run.late} dropped tick${run.late === 1 ? '' : 's'} from ${stalls} × ${run.stallMs} ms, i.e. ${per.toFixed(1)} per block against a predicted ${each}. ${
          agrees
            ? 'The monitor sees the failure it exists to see, and the 200 ms lookahead model is confirmed to within a tick — so a clean run is a real result.'
            : `The monitor works, but the model does not fit: it predicts ${each} per block. Either the lookahead is not ${LOOKAHEAD_MS} ms here or the block is costing more than itself.`
        }`,
      };
    }
    return run.stallMs > LOOKAHEAD_MS
      ? {
          outcome: 'instrument-blind',
          text: `INSTRUMENT BLIND — ${run.stallMs} ms is past the scheduler's ${LOOKAHEAD_MS} ms lookahead, so ~${want} ticks (${each} × ${stalls} blocks) should have been dropped and none was counted. Either the monitor is not seeing the line or the block did not land on the scheduler's thread. Every other clean run in this file is void until this is fixed.`,
        }
      : {
          outcome: 'inconclusive',
          text: `INCONCLUSIVE — a ${run.stallMs} ms block is inside the ${LOOKAHEAD_MS} ms lookahead, so zero dropped ticks is the predicted result and proves nothing. Raise the stall above ${LOOKAHEAD_MS} ms.`,
        };
  }

  if (run.cached) {
    // ❗The peer-fed pass is a *different claim* and says so, because it is the one R4.5 box 3 asks
    // for. A pass with no peer says the editor holds its tick under one person; this says it holds
    // while somebody else's edits are landing and being drawn, which is the thing that had only ever
    // been judged by ear.
    const fed =
      run.peerFed && run.flashes > 0
        ? ` ${run.flashes} remote edit${run.flashes === 1 ? '' : 's'} were applied and drawn while it ran, from ${run.peerActors} peer${run.peerActors === 1 ? '' : 's'} — R4.5 box 3, as a count rather than an ear.`
        : '';
    return run.late === 0
      ? {
          outcome: 'pass',
          text: `PASS — no tick was dropped.${fed} Now the control run with the cache OFF, and a stall run to prove the monitor can see a drop at all.`,
        }
      : {
          outcome: 'fail',
          text: `FAIL — ${run.late} dropped tick${run.late === 1 ? '' : 's'}, i.e. that many holes in the music.${fed}`,
        };
  }
  return run.late === 0
    ? {
        outcome: 'inconclusive',
        text: `INCONCLUSIVE on dropped ticks — the control was expected to fail and did not. That is a fact about the *measure*, not about the cache: a tick is dropped only by a single block longer than the ${LOOKAHEAD_MS} ms lookahead, and ${run.parses} parses spread over hundreds of separate commits never blocks that long. Judge the cache on the parse count against the cached run, and prove the monitor with a stall run.`,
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
  const cycles = Math.floor(run.ticks / run.cycleTicks);

  const title =
    (run.stallMs > 0
      ? `POSITIVE CONTROL, ${run.stallMs} ms stall per cycle`
      : run.cached
        ? 'cached'
        : 'CONTROL, evaluator cache off') + (run.peerFed ? ', peer-fed' : '');

  return [
    `## Soak — ${title} — ${run.at}`,
    '',
    `**${v.text}**`,
    '',
    '| | |',
    '|---|---|',
    `| dropped ticks (\`skip query: too late\`) | **${run.late}** |`,
    `| duration | ${seconds.toFixed(0)} s |`,
    `| krill parses | ${run.parses} |`,
    `| commits (\`evalDoc\`) | ${run.commits} |`,
    // ❗The line that says whether the drag landed. Everything else in a cycle is a handful of
    // gestures; the drag is a burst of sixty input events through a 60 ms coalescer, so it is worth
    // roughly as much again on its own. Printed as an expectation beside the number, because a bare
    // count is exactly what the first run gave and it could be read either way.
    `| commits per cycle | ${cycles > 0 ? (run.commits / cycles).toFixed(1) : '—'} — the drag should be ~${DRAG_COMMITS} of them |`,
    `| console lines seen | ${run.seen} |`,
    // ❗Printed on every run, not only peer-fed ones. "peer: none" is a fact about the run that the
    // reader of a *later* comparison needs — two reports differing only in this line is the whole
    // point of recording it, and a row that appears and disappears cannot be diffed.
    `| remote edits drawn (\`.row__flash\`) | ${
      run.peerFed
        ? `**${run.flashes}** from ${run.peerActors} peer${run.peerActors === 1 ? '' : 's'}${
            run.firstFlashMs === null ? '' : `, first at ${(run.firstFlashMs / 1000).toFixed(1)} s`
          }`
        : `${run.flashes} — no peer declared`
    } |`,
    `| parses per second | ${seconds > 0 ? (run.parses / seconds).toFixed(1) : '—'} |`,
    `| document | ${run.sections} sections × ${run.tracks} tracks, ${run.occurrences} occurrences |`,
    `| cps | ${run.cps} |`,
    `| workload cycles | ${cycles} |`,
    `| evaluator cache | ${run.cached ? 'on' : 'OFF (control)'} |`,
    `| induced stall | ${
      run.stallMs === 0
        ? 'none'
        : `${run.stallMs} ms × ${stallCount(run.ticks, run.cycleTicks)} blocks, predicting ${expectedLate(run.stallMs)} drops each`
    } |`,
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
