/**
 * **The class commons, closed** — `docs/TEACHER.md` §2's finding, answered 2026-08-28 in
 * `docs/SCHOOL.md` §3.1 and built as `Relay.linkEdits` plus the `listener` role.
 *
 * The finding was that on a class relay `/api/shelf` hands every pupil every link, and a link buys
 * `edit` and `write` — so every pupil may change, and wholesale replace, every other pupil's song.
 * D32 named it and deliberately did not fix it; a teacher is a remedy and not a prevention.
 *
 * 🛑 **What this file has to prove is not "a listener cannot edit". It is the asymmetry**, and the
 * asymmetry is the entire design:
 *
 *  - a song **somebody owns** narrows to *open and listen* on a relay that says so, and
 *  - a song **nobody owns** does not, and must not — an anonymous maker's identity dies with the
 *    tab (`7239d8e`), so there is nobody for it to belong to and narrowing it would lock the maker
 *    out of their own work rather than protect it.
 *
 * ❗**Every case has its control**, on the same values against `OPEN_RELAY`. A refusal on a listen
 * relay proves nothing unless the identical request succeeds on an ordinary one: six guards in this
 * repo have passed while covering nothing and the control is what said so every time.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { newResumeSecret } from '../../prototype/src/loop/resume.ts';
import {
  ACTIONS,
  OPEN_ACCESS,
  OPEN_RELAY,
  type ProjectAccess,
  type Relay,
  may,
  roleOf,
} from './access.ts';
import { deriveResumed } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { ACTOR_HEADER } from './http.ts';

const AT = '2026-08-28T10:00:00.000Z';

const servers: Cimbaloop[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
});

// ── the rules ───────────────────────────────────────────────────────────────────────────────────

const ALICE = 'r1111111111111111';
const BOB = 'r2222222222222222';
const HEAD = 'r3333333333333333';

/** A classroom: nobody teaches, nothing is frozen, and a link does not edit. */
const CLASS: Relay = { teachers: new Set(), frozen: false, linkEdits: false };
/** The same relay with a teacher, for the one case that is about both. */
const CLASS_WITH_HEAD: Relay = { teachers: new Set([HEAD]), frozen: false, linkEdits: false };

/** Alice's song, reachable by its id — what a pupil who has taken a resume slip makes. */
const HERS: ProjectAccess = { ownerId: ALICE, visibility: 'link', grants: {}, edited: true };
/** A song made by a pupil who took no slip. Nobody's, and that is not a state anything can fix. */
const NOBODYS: ProjectAccess = { ...OPEN_ACCESS, edited: true };

describe('what a link buys', () => {
  test('a classmate holding the link is a listener, where on an ordinary relay they are a visitor', () => {
    expect(roleOf(BOB, HERS, CLASS)).toBe('listener');
    // The control, and it is the sentence R3's countersign is waiting on: holding a link means
    // editing. Nothing about the *song* differs between these two lines.
    expect(roleOf(BOB, HERS, OPEN_RELAY)).toBe('visitor');
  });

  test('🛑 the owner is untouched, which is the failure this could most easily have been', () => {
    // A relay-wide policy that reached past the owner would be `7239d8e` with a switch on it: the
    // song becomes unreachable by the one person it belongs to. `roleOf` answers owner first.
    expect(roleOf(ALICE, HERS, CLASS)).toBe('owner');
    for (const action of ACTIONS) expect(may('owner', action, HERS, CLASS)).toBe(true);
  });

  test('🛑 a song nobody owns is still everybody’s, because nobody is there to own it', () => {
    // The asymmetry, and the whole reason `linkEdits` is read *after* the unowned commons rather
    // than before it. A pupil who took no slip keeps today's arrangement — including the ability to
    // edit their own song from the next tab, which is what would be lost by narrowing this.
    expect(roleOf(BOB, NOBODYS, CLASS)).toBe('custodian');
    expect(roleOf(BOB, NOBODYS, OPEN_RELAY)).toBe('custodian');
    expect(may('custodian', 'edit', NOBODYS, CLASS)).toBe(true);
    expect(may('custodian', 'write', NOBODYS, CLASS)).toBe(true);
  });

  test('an invitation is the way in, and it still is', () => {
    // S4's grant is checked above visibility, so it is checked above this too. The decision was
    // "listen only, edit by invitation" — a policy that also swallowed grants would have removed
    // the second half and left the first reading as a lockout.
    const invited: ProjectAccess = { ...HERS, grants: { [BOB]: 'editor' } };
    expect(roleOf(BOB, invited, CLASS)).toBe('editor');
    expect(may('editor', 'edit', invited, CLASS)).toBe(true);
  });

  test('a viewer grant is still a viewer, and is not silently renamed by the relay', () => {
    // The two roles carry the same permissions, so a policy that returned `listener` for a granted
    // viewer would be invisible to every permission test and wrong on exactly one surface — the
    // shelf heading that says somebody gave you this.
    const shown: ProjectAccess = { ...HERS, grants: { [BOB]: 'viewer' } };
    expect(roleOf(BOB, shown, CLASS)).toBe('viewer');
  });

  test('private is still private, and the teacher is still the teacher', () => {
    const shut: ProjectAccess = { ...HERS, visibility: 'private' };
    expect(roleOf(BOB, shut, CLASS)).toBe('stranger');
    expect(roleOf(HEAD, HERS, CLASS_WITH_HEAD)).toBe('teacher');
    // A teacher on a listen relay is a teacher on the songs they may need to mark. The declaration
    // is read before anything else, which is what `roleOf`'s ordering docblock argues for.
    expect(may('teacher', 'edit', HERS, CLASS_WITH_HEAD)).toBe(true);
  });

  test('a listener and a viewer are the same row, every cell', () => {
    // `access.ts` writes the row out twice rather than aliasing it, so this is the assertion that
    // the copy is faithful today — and the place the difference would be *decided* if one is ever
    // wanted, rather than discovered by somebody reading the table.
    for (const action of ACTIONS) {
      expect(may('listener', action, HERS, CLASS), action).toBe(may('viewer', action, HERS, CLASS));
    }
    expect(may('listener', 'read', HERS, CLASS)).toBe(true);
    expect(may('listener', 'list', HERS, CLASS)).toBe(true);
    expect(may('listener', 'edit', HERS, CLASS)).toBe(false);
    expect(may('listener', 'write', HERS, CLASS)).toBe(false);
  });
});

// ── the doors ───────────────────────────────────────────────────────────────────────────────────

async function start(linkEdits: boolean): Promise<{ server: Cimbaloop; url: string }> {
  const server = createCimbaloop({ database: ':memory:', token: null, origins: '*', idleMs: 60_000, linkEdits });
  servers.push(server);
  return { server, url: `http://127.0.0.1:${await server.listen(0)}` };
}

interface Caller {
  secret: string;
  actorId: string;
  put(path: string, body: unknown): Promise<Response>;
  get(path: string): Promise<Response>;
}

/** Somebody holding a resume slip — the credential a classroom issues, and what makes a song theirs. */
function pupil(url: string, secret = newResumeSecret()): Caller {
  const headers = { 'content-type': 'application/json', [ACTOR_HEADER]: secret };
  return {
    secret,
    actorId: deriveResumed(secret)!,
    put: (path, body) =>
      fetch(`${url}${path}`, {
        method: 'PUT',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
    get: (path) => fetch(`${url}${path}`, { headers }),
  };
}

/** A song `who` owns, created the way a real client creates one. */
async function madeBy(who: Caller, name: string): Promise<Song> {
  const song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
  expect((await who.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
  return song;
}

describe('the HTTP door', () => {
  test('🛑 a classmate may open a pupil’s song and may not replace it', async () => {
    const { url } = await start(false);
    const alice = pupil(url);
    const song = await madeBy(alice, 'hers');

    const bob = pupil(url);
    // Reading is the point: a class should hear what everybody made.
    expect((await bob.get(`/api/projects/${song.projectId}`)).status).toBe(200);
    // And the hammer `TEACHER.md` §2 measured — `PUT` is a whole document over somebody's work.
    const replaced = await bob.put(
      `/api/projects/${song.projectId}`,
      serialiseSong({ ...starterSong(), projectId: song.projectId, name: 'mine now', createdAt: AT, updatedAt: AT }, AT),
    );
    expect(replaced.status).toBe(403);

    // Untouched, which is a separate fact from the status code: a refusal that had already written
    // would be a `403` over a song that had been replaced anyway.
    const still = (await (await alice.get(`/api/projects/${song.projectId}`)).json()) as { song: { name: string } };
    expect(still.song.name).toBe('hers');
  });

  test('the control: the same request on an ordinary relay replaces the song', async () => {
    // ❗Without this the test above passes on a server that refuses everybody everything.
    const { url } = await start(true);
    const alice = pupil(url);
    const song = await madeBy(alice, 'hers');

    const bob = pupil(url);
    const replaced = await bob.put(
      `/api/projects/${song.projectId}`,
      serialiseSong({ ...starterSong(), projectId: song.projectId, name: 'mine now', createdAt: AT, updatedAt: AT }, AT),
    );
    expect(replaced.status).toBe(200);
  });

  test('🛑 a song nobody owns is still writable by anybody, on the same listen relay', async () => {
    // The asymmetry at the door. This is the case a narrower rule would have broken, and it would
    // have broken it for the pupil who made the song rather than for the classmate passing by.
    const { url } = await start(false);
    const song = { ...starterSong(), name: 'ours', createdAt: AT, updatedAt: AT };
    // Written with no `ACTOR_HEADER` at all, which is what leaves it unowned — a resume slip is
    // what claims a song, and this caller has none on the wire.
    expect(
      (
        await fetch(`${url}/api/projects/${song.projectId}`, {
          method: 'PUT',
          headers: { 'content-type': 'application/json' },
          body: serialiseSong(song, AT),
        })
      ).status,
    ).toBe(200);

    const other = pupil(url);
    const again = await other.put(
      `/api/projects/${song.projectId}`,
      serialiseSong({ ...song, name: 'ours, edited' }, AT),
    );
    expect(again.status).toBe(200);
  });
});

describe('the socket door', () => {
  const paint = (song: Song) => ({
    kind: 'cell.paint' as const,
    sectionId: song.sections[0]!.id,
    trackId: song.tracks[0]!.id,
    step: 3,
    on: true,
  });

  /** Connect, join, and hand back the ack plus a way to send a command. */
  async function joined(url: string, secret: string, song: Song) {
    const socket = io(url, { transports: ['websocket'], forceNew: true, auth: { actor: secret }, reconnection: false });
    sockets.push({ close: () => socket.close() });
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
    const call = (event: string, payload: unknown): Promise<Record<string, unknown>> =>
      new Promise((resolve) => socket.emit(event, payload, resolve));
    const ack = await call('join', { projectId: song.projectId, afterSequence: 0 });
    return { ack, call };
  }

  test('🛑 the join says so, and the command is refused', async () => {
    const { url, server } = await start(false);
    const alice = pupil(url);
    const song = await madeBy(alice, 'hers');

    const bob = pupil(url);
    const { ack, call } = await joined(url, bob.secret, song);
    // Joining is `read`, so a classmate can listen to the room and hear it change.
    expect(ack['ok']).toBe(true);
    expect(ack['role']).toBe('listener');
    /**
     * 🛑 **The half that is not a permission: the client has to be TOLD.** Before this, `canEdit`
     * was "the socket is up and there is a document", so a viewer got the whole editor — every
     * gesture applied locally, every command refused one at a time, a banner, and a pending queue
     * that never drained. Renders, looks right, does nothing.
     */
    expect(ack['mayEdit']).toBe(false);

    const reply = await call('command', {
      protocolVersion: 1,
      commandId: 'clisten0',
      actorId: bob.actorId,
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song),
    });
    expect(reply['ok']).toBe(false);
    // Nothing was written, which the status alone does not say.
    expect(server.db.eventsAfter(song.projectId, 0)).toHaveLength(0);
  });

  test('the control: on an ordinary relay the same classmate joins as a visitor and edits', async () => {
    const { url, server } = await start(true);
    const alice = pupil(url);
    const song = await madeBy(alice, 'hers');

    const bob = pupil(url);
    const { ack, call } = await joined(url, bob.secret, song);
    expect(ack['role']).toBe('visitor');
    expect(ack['mayEdit']).toBe(true);

    const reply = await call('command', {
      protocolVersion: 1,
      commandId: 'cvisit00',
      actorId: bob.actorId,
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song),
    });
    expect(reply['ok']).toBe(true);
    expect(server.db.eventsAfter(song.projectId, 0).length).toBeGreaterThan(0);
  });

  test('the owner still edits their own song on a listen relay', async () => {
    // Stated at the door as well as in the rules, because this is the one thing a policy like this
    // must never take away and the door is where a person would actually meet it.
    const { url } = await start(false);
    const alice = pupil(url);
    const song = await madeBy(alice, 'hers');
    const { ack, call } = await joined(url, alice.secret, song);
    expect(ack['role']).toBe('owner');
    expect(ack['mayEdit']).toBe(true);
    const reply = await call('command', {
      protocolVersion: 1,
      commandId: 'cowner00',
      actorId: alice.actorId,
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song),
    });
    expect(reply['ok']).toBe(true);
  });
});
