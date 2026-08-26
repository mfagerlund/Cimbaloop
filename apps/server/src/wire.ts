/**
 * The shape check at the socket, before anything reaches `decide`.
 *
 * ❗**`decide` validates the *result*; this validates the *envelope*, and they are different
 * questions.** R3's sharpest finding was that checking a command's targets is not checking its
 * result, and `checkSong` on the result closed that. But `checkSong` answers "is this a song" — it
 * cannot answer "is this field a string", and until a command has been applied there is no result to
 * ask about. Three things reach the authority ahead of it:
 *
 *  - **`kind`.** `applyCommand`'s switch is exhaustive over the union and has no `default`, so an
 *    unknown kind falls out of `applyEdit` returning `undefined`, and `checkSong(undefined)` then
 *    throws a `TypeError` that `decide` labels `frozen_field`. Not a crash, but a rejection that
 *    names the wrong thing, which is worse than one that names nothing.
 *  - **`seed`.** It is concatenated into every id the command mints, and an id is an IR layer id —
 *    `validate.ts`'s `IDENTIFIER` charset. A seed of `"a-b"` produces a document that is a
 *    deterministic `InvalidDocError` on every peer's next `evalDoc`: it converges perfectly and
 *    everyone in the room is equally dead. `checkSong` does catch this one; rejecting it here makes
 *    the reason legible instead of arriving as a list of malformed ids.
 *  - **`baseSequence`.** Informational to `decide`, but it is written nowhere and compared
 *    everywhere; `NaN` passes every comparison guard, which is exactly how `repeatRow` lost a row.
 *
 * Everything here is a *shape* judgement. No semantics: whether the command is allowed is `decide`'s
 * job and this must not become a second opinion about it.
 */
import { PROTOCOL_VERSION, type CommandEnvelope, type SongCommand } from './core.ts';

/** Matches what `newSeed()` mints, and nothing that could leave `validate.ts`'s identifier charset. */
const SEED = /^[A-Za-z0-9]{1,32}$/;
/** Ids that never enter the document — looser, but still bounded and still printable. */
const WIRE_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * ❗**Derived from `applyCommand`'s dispatch, not copied from the union.** `isPart` routes anything
 * starting `cell.` or `row.` to `editRow` and everything else to `applyEdit`, so those are the two
 * shapes that must be enumerated. A list that drifts from the union fails closed — a new command kind
 * is rejected until it is added here, which is a visible bug on the day it is written rather than an
 * invisible one later.
 */
const KINDS = [
  'cell.paint', 'cell.sub', 'cell.degrees', 'cell.toggleDegree', 'cell.dragNote', 'cell.transpose',
  'cell.hold', 'cell.chord', 'cell.set', 'cell.clearControl', 'cell.reset',
  'row.transpose', 'row.chord', 'row.update', 'row.length', 'row.repeat', 'row.spread', 'row.dice',
  'row.clear',
  'track.add', 'track.remove', 'track.solo', 'track.move', 'track.setVoice', 'track.update',
  'section.add', 'section.duplicate', 'section.remove', 'section.update', 'section.setPart',
  'section.silence', 'section.mix', 'section.mixOff',
  'song.insert', 'song.remove', 'song.reorder', 'song.setBase', 'song.update',
  'undo',
] as const satisfies readonly SongCommand['kind'][];

/**
 * ❗**`as const satisfies`, never `: readonly SongCommand['kind'][]`.** The annotation form widens
 * `(typeof KINDS)[number]` straight back to the full union, so the `Exclude` below is `never`
 * whatever the list says and the check is inert — measured, by deleting an entry and watching it
 * compile. `MIX_FIELDS` in `song.ts` had exactly this hole and only its negative control found it.
 *
 * Both directions are covered: `satisfies` fails on a kind that is not in the union, this fails on a
 * union member that is not in the list. The next command is a compile error here on the day it is
 * written. ❗**No count in this sentence, deliberately** — `access.ts`'s matrix carried "all
 * thirty-six" for as long as it was wrong, because a number in prose beside a table that grows has
 * no guard on it.
 */
type MissingKind = Exclude<SongCommand['kind'], (typeof KINDS)[number]>;
const _kindsAreComplete: MissingKind extends never ? true : MissingKind = true;
void _kindsAreComplete;

export const COMMAND_KINDS: ReadonlySet<string> = new Set<string>(KINDS);

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string };

export function checkEnvelope(raw: unknown): Checked<CommandEnvelope> {
  if (!isRecord(raw)) return { ok: false, error: 'a command envelope must be an object' };
  if (raw['protocolVersion'] !== PROTOCOL_VERSION) {
    return { ok: false, error: `this authority speaks protocol ${PROTOCOL_VERSION}` };
  }
  for (const field of ['commandId', 'actorId'] as const) {
    const v = raw[field];
    if (typeof v !== 'string' || !WIRE_ID.test(v)) {
      return { ok: false, error: `${field} must be 1–64 characters of [A-Za-z0-9_-]` };
    }
  }
  const seed = raw['seed'];
  if (typeof seed !== 'string' || !SEED.test(seed)) {
    return { ok: false, error: 'seed must be 1–32 alphanumeric characters' };
  }
  const base = raw['baseSequence'];
  if (typeof base !== 'number' || !Number.isSafeInteger(base) || base < 0) {
    return { ok: false, error: 'baseSequence must be a non-negative integer' };
  }
  const command = raw['command'];
  if (!isRecord(command)) return { ok: false, error: 'command must be an object' };
  if (typeof command['kind'] !== 'string' || !COMMAND_KINDS.has(command['kind'])) {
    return { ok: false, error: `unknown command kind ${JSON.stringify(command['kind'])}` };
  }
  // ❗**`undo` is the one variant whose payload is applied without passing a verb.** `evolve` assigns
  // whole entities, so `inverse` bypasses every clamp in the model at once; `checkSong` on the result
  // is what actually contains it, and this only bounds the *size* so a single message cannot make the
  // authority walk a million events before that check runs.
  if (command['kind'] === 'undo') {
    for (const field of ['expect', 'inverse'] as const) {
      const list = command[field];
      if (!Array.isArray(list) || list.length > 512) {
        return { ok: false, error: `undo.${field} must be an array of at most 512 events` };
      }
    }
  }
  return {
    ok: true,
    value: {
      protocolVersion: PROTOCOL_VERSION,
      commandId: raw['commandId'] as string,
      actorId: raw['actorId'] as string,
      seed,
      baseSequence: base,
      command: command as unknown as SongCommand,
    },
  };
}

/** `newId('g')` — a letter and sixteen hex digits. Bounded, because it is a table key. */
export const isProjectId = (v: unknown): v is string =>
  typeof v === 'string' && /^[A-Za-z][A-Za-z0-9]{1,63}$/.test(v);
