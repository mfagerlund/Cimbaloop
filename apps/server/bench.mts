/**
 * What one accepted command costs the server — measured, so the numbers in `docs/LOAD.md` are
 * reproducible rather than remembered.
 *
 * ```
 * npm run bench
 * ```
 *
 * ❗**It imports through `core.ts`**, like everything else on this side of the tree, so the edit core
 * still reaches this app through exactly one door and a benchmark cannot be the thing that widens it.
 * Growing a song therefore happens by *executing commands* against a `ProjectAuthority` rather than
 * by calling `applyEdit`, which is closer to how a song really gets big anyway.
 *
 * ## Why every measurement gets its own process
 *
 * ❗**Because the phases poison each other, and the damage looked like a result.** `ProjectAuthority`
 * retains every batch it accepts (`room.ts` says so: idle eviction is the only bound), so a phase
 * that has just run 2 000 commands leaves a heap full of live objects and the *next* phase is timed
 * under its garbage collection. Measured: the same medium song reported 0.54 ms, 1.02 ms and
 * 2.01 ms per command across three versions of this file that differed only in the order the phases
 * ran. Whichever went first was fastest.
 *
 * Two earlier attempts to attribute cost by subtraction both produced a **negative** persist time,
 * which is what finally made the pollution visible. Subtraction was the wrong tool: `decide` and
 * `serial` below are independent measurements of the two dominant phases, not a partition of `cmd`.
 * To learn what one phase costs, remove it and re-run — the counterfactual, not the difference.
 *
 * ❗**Minimum, not mean.** Cost is bounded below and unbounded above — a laptop's clock scales, other
 * processes burst — so a mean measures the machine's mood. Same reasoning `sync.ts` uses when it
 * picks the quickest of five round trips.
 */
import { fork } from 'node:child_process';
import { mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  type CommandEnvelope,
  type Song,
  ProjectAuthority,
  envelope,
  newSeed,
  serialiseSong,
  starterSong,
} from './src/core.ts';
import { openDb } from './src/db.ts';
import { Room } from './src/room.ts';

const AT = '2026-08-07T10:00:00.000Z';
const N = 2_000;
const REPEATS = 3;
const HERE = fileURLToPath(import.meta.url);

const SHAPES = [
  { label: 'starter    4 tracks, 1 section', tracks: 4, sections: 1 },
  { label: 'medium     8 tracks, 4 sections', tracks: 8, sections: 4 },
  { label: 'large     16 tracks, 8 sections', tracks: 16, sections: 8 },
];

type Phase = 'eager' | 'defer' | 'decide' | 'serial' | 'tail';

let counter = 0;
const wrap = (command: Parameters<typeof envelope>[0], baseSequence: number): CommandEnvelope => {
  counter += 1;
  return envelope(command, { commandId: `c${counter}`, actorId: 'bench', seed: newSeed(), baseSequence });
};

/** A song of a given shape, built the way a person builds one: one command at a time. */
function grow(tracks: number, sections: number): Song {
  const authority = new ProjectAuthority({ ...starterSong(), createdAt: AT, updatedAt: AT });
  let seq = 0;
  const run = (command: Parameters<typeof envelope>[0]): void => {
    const r = authority.execute(wrap(command, seq));
    // ❗`no_effect` is tolerated and nothing else is. `track.add` already gives the track a part in
    // every section, so un-silencing it where it was never silent is correctly a decline — the goal
    // here is a document of a given shape, not a script of gestures that all had to bite.
    if (!('sequence' in r)) {
      if (r.reason === 'no_effect') return;
      throw new Error(`the bench built an illegal song: ${r.reason} ${r.detail}`);
    }
    seq = r.sequence;
  };
  for (let i = 1; i < sections; i += 1) run({ kind: 'section.add' });
  const sectionId = authority.snapshot().song.sections[0]!.id;
  while (authority.snapshot().song.tracks.length < tracks) {
    run({ kind: 'track.add', sound: 'hh', variant: 0, pitched: false, sectionId });
  }
  // Every track audible in every section — the worst document a song of this shape can be.
  for (const s of authority.snapshot().song.sections) {
    for (const t of authority.snapshot().song.tracks) {
      run({ kind: 'section.silence', sectionId: s.id, trackId: t.id, silent: false });
    }
  }
  return authority.snapshot().song;
}

const ms = (f: () => void): number => {
  const t = process.hrtime.bigint();
  f();
  return Number(process.hrtime.bigint() - t) / 1e6;
};

interface Reading {
  ms: number;
  bytes: number;
  /** Bytes the database grew by, `full` only. */
  grew: number;
  /** `tail` only — mean serialised bytes of the event batch one gesture of each kind produces. */
  perPaint?: number;
  perMix?: number;
  /** `tail` only — how many of `N` the authority actually accepted, per gesture. */
  tookPaint?: number;
  tookMix?: number;
}

// ── child: one shape, one phase, a clean heap ─────────────────────────────────
if (process.argv[2] === 'measure') {
  const shape = SHAPES[Number(process.argv[3])]!;
  const phase = process.argv[4] as Phase;
  const song = shape.sections === 1 && shape.tracks === 4
    ? { ...starterSong(), createdAt: AT, updatedAt: AT }
    : grow(shape.tracks, shape.sections);
  const bytes = serialiseSong(song, AT).length;
  const paint = (n: number) => ({
    kind: 'cell.paint' as const,
    sectionId: song.sections[n % song.sections.length]!.id,
    trackId: song.tracks[n % song.tracks.length]!.id,
    step: n % 16,
    on: n % 2 === 0,
  });

  /**
   * ❗**A gain drag goes through `row.update`, not `track.update`** — `commands-cover.test.ts` is
   * where that was found, and `track.update` has **no non-test call site** at all. `splitRow` puts
   * `gain` on the **track**, so `decide`'s diff emits a `track.set`.
   */
  /**
   * 🛑 **The value's period must be coprime with the track count, or this measures nothing.** The
   * first version cycled the gain on `n % 8` and the track on `n % tracks`, so on the 8-track shape
   * every track was handed the *same* value for ever and `decide` correctly answered `no_effect`
   * from command 9 onward. The reading came back as **1 byte per command** — not an error, not an
   * empty result, just a confident small number, which is this repo's whole reason for running the
   * control. 89 is prime and larger than any `tracks` here, so a track never sees a repeat.
   */
  const gain = (n: number) => ({
    kind: 'row.update' as const,
    sectionId: song.sections[n % song.sections.length]!.id,
    trackId: song.tracks[n % song.tracks.length]!.id,
    patch: { gain: 0.05 + (n % 89) / 200 },
  });

  const dir = mkdtempSync(join(tmpdir(), 'cimba-bench-'));
  let low = Infinity;
  let grew = 0;
  let perPaint = 0;
  let perMix = 0;
  let tookPaint = 0;
  let tookMix = 0;
  for (let r = 0; r < REPEATS; r += 1) {
    globalThis.gc?.();
    if (phase === 'tail') {
      /**
       * **What one command appends to `project_event`, by gesture.** `LOAD.md` §6 records
       * *"~0.6 kB per command, flat"*, and this phase is what says which word in that sentence is
       * load-bearing. Measured in **bytes**, so it needs no timing: the loop runs once and the outer
       * repeat costs nothing.
       *
       * ❗**"Flat" is a property of the gesture that was measured, not of the tail.** A cell paint's
       * event carries a `Part`, whose size does not grow with the song. A mix gesture's event
       * carries the whole `Track` (D18 — an event carries a whole entity), so it is priced by the
       * track rather than by the change. **The ratio between the two columns is the thing to read:**
       * it is what any field added to `Track` is multiplied by, on every gesture, permanently —
       * `project_event` is append-only and nothing trims it.
       */
      const sum = (
        label: string,
        make: (n: number) => Parameters<typeof envelope>[0],
        report: (took: number) => void,
      ): number => {
        const authority = new ProjectAuthority(song);
        let total = 0;
        let took = 0;
        for (let n = 0; n < N; n += 1) {
          const r = authority.execute(wrap(make(n), n));
          if (!('sequence' in r)) continue;
          total += JSON.stringify(r.events).length;
          took += 1;
        }
        // ❗**Count what was not measured, and divide by it.** A declined command contributes no
        // bytes, so a gesture the authority refuses reports as a *small mean* rather than as a
        // failure — which is exactly how the first version of this phase read 1 byte per command and
        // looked entirely plausible. Dividing by `took` is the fix; **printing `took` is the guard**,
        // because a mean over three accepted commands is not wrong so much as unfounded.
        //
        // ❗Declines are expected and are not a defect: `paint` alternates a cell's state, so about
        // half of them set it to what it already is, and `decide` correctly answers `no_effect`. The
        // timing phases divide by `N` on purpose — a declined command still costs a `decide`.
        if (took < N / 10) throw new Error(`${label}: the authority took only ${took} of ${N}, which is too few to average`);
        report(took);
        return total / took;
      };
      perPaint = sum('paint', paint, (n) => { tookPaint = n; });
      perMix = sum('mix', gain, (n) => { tookMix = n; });
      low = 0;
    } else if (phase === 'serial') {
      low = Math.min(low, ms(() => {
        for (let n = 0; n < N; n += 1) serialiseSong(song, AT);
      }));
    } else if (phase === 'decide') {
      const authority = new ProjectAuthority(song);
      low = Math.min(low, ms(() => {
        for (let n = 0; n < N; n += 1) authority.execute(wrap(paint(n), n));
      }));
    } else {
      // ❗**The counterfactual, run through the real `Room` both ways** — not `eager` minus a number
      // measured somewhere else. `eager` checkpoints after every command, which is what the server
      // did before the head write was deferred; `defer` lets `checkpoint` fall where it does now,
      // i.e. once at the end of the batch.
      //
      // `defer` is therefore a *marginal* cost. The shipped design still writes one head per second
      // per dirty room, and this loop is far too fast to represent that: 2 000 commands are a second
      // or two of wall clock here, so read it as "plus one eager command per second".
      const eager = phase === 'eager';
      const path = join(dir, `run-${r}.sqlite`);
      const db = openDb(path);
      // ❗**The lock is taken, because the deployed relay always holds one.** Every write then pays
      // the fence check `db.ts`'s `stillMine` does — one prepared `SELECT` against a one-row table
      // — and without this line the bench priced a path production never runs.
      db.takeLock('bench', AT, Date.now(), 15_000);
      db.putHead({
        projectId: song.projectId,
        schemaVersion: song.schemaVersion,
        name: song.name,
        createdAt: AT,
        updatedAt: AT,
        bytes,
        document: serialiseSong(song, AT),
      });
      const room = new Room(song.projectId, db, song, 0, []);
      low = Math.min(low, ms(() => {
        for (let n = 0; n < N; n += 1) {
          room.execute(wrap(paint(n), n));
          if (eager) room.checkpoint();
        }
      }));
      if (!eager) room.checkpoint();
      db.close();
      grew = statSync(path).size;
    }
  }
  rmSync(dir, { recursive: true, force: true });
  const reading: Reading = { ms: low, bytes, grew, perPaint, perMix, tookPaint, tookMix };
  process.send?.(reading);
  process.exit(0);
}

// ── parent: fork one child per measurement, print the table ───────────────────
const measure = (shape: number, phase: Phase): Promise<Reading> =>
  new Promise((resolve, fail) => {
    const child = fork(HERE, ['measure', String(shape), phase], {
      execArgv: ['--disable-warning=ExperimentalWarning', '--expose-gc'],
    });
    let got: Reading | null = null;
    child.on('message', (m) => {
      got = m as Reading;
    });
    child.on('exit', (code) => {
      if (got === null) fail(new Error(`the ${phase} child for shape ${shape} exited ${code} with no reading`));
      else resolve(got);
    });
  });

console.log(`node ${process.version} — ${N} commands per run, best of ${REPEATS}, one process each\n`);
console.log('song                          doc    eager      /s    decide   serial     defer  defer/s      x');

for (const [i, shape] of SHAPES.entries()) {
  const eager = await measure(i, 'eager');
  const decide = await measure(i, 'decide');
  const serial = await measure(i, 'serial');
  const defer = await measure(i, 'defer');
  const was = eager.ms / N;
  const now = defer.ms / N;
  console.log(
    `${shape.label.padEnd(28)}${(eager.bytes / 1024).toFixed(1).padStart(6)}kB` +
      `${was.toFixed(3).padStart(9)}ms${Math.round(1000 / was).toString().padStart(7)}` +
      `${(decide.ms / N).toFixed(3).padStart(10)}${(serial.ms / N).toFixed(3).padStart(9)}` +
      `${now.toFixed(3).padStart(10)}${Math.round(1000 / now).toString().padStart(9)}` +
      `${(was / now).toFixed(1).padStart(7)}`,
  );
}

console.log(
  '\neager is Room.execute with a checkpoint after every command — what the server did before the\n' +
    'head write was deferred. defer is the same loop letting the checkpoint fall where it does now.\n' +
    'decide and serial are independent measurements of the two dominant phases — they are NOT a\n' +
    'partition of either and are not meant to sum to one.\n' +
    'defer is a MARGINAL cost: the shipped design still writes one head per second per dirty room,\n' +
    'which this loop is too fast to show. Read it as "plus one eager command per second".\n' +
    'x is eager/defer: how much of a command the head write was.',
);

console.log('');
console.log('what one command appends to project_event, by gesture — the events column, in bytes');
console.log('');
console.log('song                          doc     paint       mix        x     accepted');
for (const [i, shape] of SHAPES.entries()) {
  const t = await measure(i, 'tail');
  console.log(
    `${shape.label.padEnd(28)}${(t.bytes / 1024).toFixed(1).padStart(6)}kB` +
      `${Math.round(t.perPaint ?? 0).toString().padStart(10)}B` +
      `${Math.round(t.perMix ?? 0).toString().padStart(9)}B` +
      `${((t.perMix ?? 1) / (t.perPaint ?? 1)).toFixed(1).padStart(9)}` +
      `${`${t.tookPaint ?? 0}/${t.tookMix ?? 0}`.padStart(13)}`,
  );
}
console.log('');
console.log('paint carries a Part; mix carries the whole Track (D18: an event carries a whole');
console.log('entity), and nothing ever trims project_event. So the mix column is what ANY field');
console.log('added to Track is multiplied by, on every gesture, permanently. LOAD.md section 6 says');
console.log('"~0.6 kB per command, flat" — that is the whole ROW (ids, actor, command, timestamps);');
console.log('these two columns are the events payload alone, which is the part a fat field grows.');
console.log('Flat is a property of the gesture that was measured, not of the tail. docs/RECORD.md');
console.log('section 2.1.1 is the worked case: a recording carried on a Track.');
