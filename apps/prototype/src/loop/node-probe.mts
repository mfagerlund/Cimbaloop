/**
 * Can the edit core run **outside a browser and outside vitest** — i.e. on an R4 server?
 *
 * Run with `node --experimental-strip-types apps/prototype/src/loop/node-probe.mts`.
 *
 * This is the claim `euclid.test.ts`'s source scan makes, proved rather than argued. The scan says
 * no module in the closure *imports* Strudel; this actually loads the closure in plain Node, where
 * a stray `@strudel/*` would fail immediately and loudly — the `@kabelsalat/web` `SalatRepl` error
 * that `CLAUDE.md` documents, and that vitest's alias exists to paper over. A test run inside
 * vitest could never discover it.
 *
 * ❗Kept as a script rather than a test for exactly that reason: making it a `*.test.ts` would run
 * it under the alias and it would pass for the wrong reason.
 */
import { ProjectAuthority, envelope } from './authority.ts';
import { applyCommand } from './commands.ts';
import { starterSong } from './song.ts';

const song = starterSong();
const drum = song.tracks.find((t) => !t.pitched)!;
const section = song.sections[0]!;

const authority = new ProjectAuthority(song);
const result = authority.execute(
  envelope(
    { kind: 'row.spread', sectionId: section.id, trackId: drum.id, hits: 3 },
    { commandId: 'c1', actorId: 'server', seed: 'deadbeef', baseSequence: 0 },
  ),
);

if (!('sequence' in result)) throw new Error(`rejected: ${result.reason}`);

const after = authority.snapshot().song;
const part = Object.values(after.parts).find((p) => p.trackId === drum.id)!;
const lit = part.cells.map((c) => (c.on ? 'x' : '.')).join('');

// A spread is the command that used to reach the engine, so it is the one worth running here.
console.log(`sequence ${result.sequence}, ${result.events.length} events`);
console.log(`euclid ${part.euclid?.hits}/${part.euclid?.steps} → ${lit}`);
if (lit !== 'x..x..x.') throw new Error(`wrong rhythm in plain node: ${lit}`);

// And a second command, to show the authority carries state rather than being a one-shot.
const second = applyCommand(after, { kind: 'song.update', patch: { cps: 0.7 } });
console.log(`cps ${after.cps} → ${second.cps}`);
console.log('OK — the edit core runs in plain Node with no Strudel and no bundler.');
