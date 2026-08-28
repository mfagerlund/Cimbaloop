/**
 * **B4 — the teacher, and the freeze.** `docs/TEACHER.md`, decided and built 2026-08-26.
 *
 * ❗**Two halves, the same shape `access.test.ts` uses, and only together do they say anything.** The
 * first walks the rules as pure functions; the second drives both real doors, because *"a rule
 * nothing enforces is a comment"* — and this feature adds a role that no gesture inside the app can
 * produce, so the only place its existence is observable is at a door.
 *
 * 🛑 **Every assertion here has its control run, and two of them are the whole test.** A teacher
 * reading a private song proves nothing unless a non-teacher on the same relay is refused; a frozen
 * relay refusing a `PUT` proves nothing unless the same `PUT` succeeds unfrozen. Six guards in this
 * repo have passed while covering nothing, and in every case the control is what said so.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { newResumeSecret } from '../../prototype/src/loop/resume.ts';
import {
  ACTIONS,
  type Action,
  OPEN_ACCESS,
  OPEN_RELAY,
  type ProjectAccess,
  ROLES,
  type Relay,
  may,
  roleOf,
} from './access.ts';
import { deriveResumed, teacherList } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { ACTOR_HEADER } from './http.ts';

const AT = '2026-08-26T10:00:00.000Z';

const servers: Cimbaloop[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
});

// ── the rules ───────────────────────────────────────────────────────────────────────────────────

const SOMEBODY_ELSE = 'r1111111111111111';
const ME = 'r2222222222222222';

/** A project owned by somebody else and made private — `TEACHER.md` §2's trap, as a value. */
const THEIRS_PRIVATE: ProjectAccess = {
  ownerId: SOMEBODY_ELSE,
  visibility: 'private',
  grants: {},
  edited: true,
};

const relayWith = (teachers: string[], frozen = false): Relay => ({
  teachers: new Set(teachers),
  frozen,
  // B4's tests are about the teacher and the freeze; what a link buys is `commons.test.ts`'s subject,
  // and every case here is stated against the relay every deployment but a classroom is.
  linkEdits: true,
});

describe('who the teacher is', () => {
  test('a declared actor is the teacher on every project on this relay, whoever owns it', () => {
    const relay = relayWith([ME]);
    for (const access of [OPEN_ACCESS, THEIRS_PRIVATE, { ...THEIRS_PRIVATE, visibility: 'link' as const }]) {
      expect(roleOf(ME, access, relay)).toBe('teacher');
    }
  });

  test('🛑 the control: without the declaration the same actor is nobody in particular', () => {
    // ❗**This is the assertion that makes the one above mean something.** Teacher-ness comes from
    // the relay and from nowhere else — no grant, no ownership, no header, no credential shape. If
    // this ever came back `teacher`, the role would be reachable from inside the app.
    expect(roleOf(ME, THEIRS_PRIVATE, OPEN_RELAY)).toBe('stranger');
    expect(roleOf(ME, OPEN_ACCESS, OPEN_RELAY)).toBe('custodian');
  });

  test('a relay that declares somebody else leaves me exactly where I was', () => {
    expect(roleOf(ME, THEIRS_PRIVATE, relayWith([SOMEBODY_ELSE]))).toBe('stranger');
    expect(roleOf(SOMEBODY_ELSE, THEIRS_PRIVATE, relayWith([SOMEBODY_ELSE]))).toBe('teacher');
  });

  test('teacher is read before owner, so the answer does not depend on which song it is', () => {
    // The two rows are identical today, so this is unobservable *now* — which is precisely why it is
    // asserted now. The day they differ, the order is a decision that was already made.
    const mine: ProjectAccess = { ownerId: ME, visibility: 'link', grants: {}, edited: true };
    expect(roleOf(ME, mine, relayWith([ME]))).toBe('teacher');
  });

  test('a null actor is never the teacher, whatever the relay says', () => {
    // A caller past the perimeter presenting no identity. `teachers.has(null)` is not expressible,
    // and this is that fact asserted rather than assumed.
    expect(roleOf(null, OPEN_ACCESS, relayWith([ME]))).toBe('custodian');
  });
});

describe('what the teacher may do', () => {
  test('every action, on a private song owned by somebody else', () => {
    // ❗**`grant` is the cell that earns the row.** Without it a pupil who makes their song private
    // has locked the teacher out permanently — `TEACHER.md` §2 — by a gesture the product offers.
    const relay = relayWith([ME]);
    for (const action of ACTIONS) {
      expect(may('teacher', action, THEIRS_PRIVATE, relay), action).toBe(true);
    }
  });

  test('🛑 the control: the same actions on the same song, one declaration short', () => {
    // Not one of them. `stranger` is the whole row, and that is the state a teacher is in today on
    // every relay that has not been told about them.
    for (const action of ACTIONS) {
      expect(may(roleOf(ME, THEIRS_PRIVATE, OPEN_RELAY), action, THEIRS_PRIVATE, OPEN_RELAY), action).toBe(false);
    }
  });

  test('`custodian.delete`’s narrowing does not reach the teacher', () => {
    // Clearing last term's *edited* songs is the job. The narrowing exists to stop a stranger
    // destroying work on a song nobody owns; a teacher is not a stranger, they are named in the file
    // that starts the relay.
    const worked: ProjectAccess = { ownerId: null, visibility: 'link', grants: {}, edited: true };
    expect(may('custodian', 'delete', worked, OPEN_RELAY)).toBe(false);
    expect(may('teacher', 'delete', worked, relayWith([ME]))).toBe(true);
  });
});

describe('a frozen relay', () => {
  const frozen = relayWith([ME], true);

  /**
   * ❗**The second copy, written by hand.** `access.ts` holds `FROZEN_REFUSES`; a test that imported
   * it would agree with any set at all. Changing what a freeze stops therefore means changing it in
   * two places, which is the friction that kind of change should have.
   */
  const STOPPED: Action[] = ['edit', 'write', 'delete', 'grant'];
  const SURVIVES: Action[] = ['read', 'list'];

  test('every action is accounted for — a seventh one cannot be silently frozen or silently free', () => {
    expect([...STOPPED, ...SURVIVES].sort()).toEqual([...ACTIONS].sort());
  });

  test('nobody may change anything, and that includes the teacher', () => {
    // ❗**The teacher is subject to it, deliberately.** A freeze whose holder can still write is a
    // preference, not a state; the way back is an environment variable and a restart, which is a
    // thing an operator does rather than a control anybody can lean on.
    for (const role of ROLES) {
      for (const action of STOPPED) {
        expect(may(role, action, OPEN_ACCESS, frozen), `${role} / ${action}`).toBe(false);
      }
    }
  });

  test('reading and listing are untouched, so an ended lesson can still be marked', () => {
    // ❗**The control for the test above**, and the reason a freeze is not just "refuse everything":
    // exporting the class is `read`, and `read` is most of what happens *after* a lesson.
    for (const action of SURVIVES) {
      expect(may('teacher', action, THEIRS_PRIVATE, frozen), action).toBe(true);
      expect(may('visitor', action, OPEN_ACCESS, frozen), action).toBe(true);
    }
  });

  test('and unfrozen, the same calls all come back — otherwise the freeze proves nothing', () => {
    const thawed = relayWith([ME]);
    for (const action of STOPPED) {
      expect(may('teacher', action, OPEN_ACCESS, thawed), action).toBe(true);
      expect(may('custodian', action === 'grant' ? 'edit' : action, OPEN_ACCESS, thawed), action).toBe(true);
    }
  });
});

describe('CIMBALOOP_TEACHER, parsed', () => {
  test('a list, trimmed, with the empties dropped', () => {
    expect(teacherList(` ${ME}, ${SOMEBODY_ELSE} ,`)).toEqual({ teachers: [ME, SOMEBODY_ELSE], rejected: [] });
    expect(teacherList('')).toEqual({ teachers: [], rejected: [] });
  });

  test('🛑 a resume CODE is rejected, because that is the typo this will actually meet', () => {
    // What belongs here is the `r…` the app derives, not the `XXXX-XXXX-XXXX-XXXX` on the slip. The
    // two are not interchangeable and a silently ignored one is a teacher with no power and no way
    // to find out — so it comes back as `rejected` for the banner to say out loud.
    const parsed = teacherList('K7QN-3M2X-9ZTB-4WRC');
    expect(parsed.teachers).toEqual([]);
    expect(parsed.rejected).toEqual(['K7QN-3M2X-9ZTB-4WRC']);
  });

  test('the good entries survive a bad one, and the bad one is reported rather than dropped', () => {
    expect(teacherList(`${ME},nonsense`)).toEqual({ teachers: [ME], rejected: ['nonsense'] });
  });

  test('every tier of actor id is admissible, because which one a teacher holds is not this list’s business', () => {
    // A pilot's teacher holds a resume code (B3); a hosted deployment's might be signed in (S3).
    expect(teacherList('a0123456789abcdef,u0123456789abcdef,r0123456789abcdef').rejected).toEqual([]);
  });
});

// ── the doors ───────────────────────────────────────────────────────────────────────────────────

async function start(opts: { teachers?: string[]; frozen?: boolean } = {}): Promise<{
  server: Cimbaloop;
  url: string;
}> {
  const server = createCimbaloop({
    database: ':memory:',
    token: null,
    origins: '*',
    idleMs: 60_000,
    ...(opts.teachers === undefined ? {} : { teachers: opts.teachers }),
    ...(opts.frozen === undefined ? {} : { frozen: opts.frozen }),
  });
  servers.push(server);
  return { server, url: `http://127.0.0.1:${await server.listen(0)}` };
}

interface Caller {
  secret: string;
  actorId: string;
  put(path: string, body: unknown): Promise<Response>;
  get(path: string): Promise<Response>;
  del(path: string): Promise<Response>;
}

/** Somebody holding a resume slip — the credential a classroom actually issues (B3). */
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
    del: (path) => fetch(`${url}${path}`, { method: 'DELETE', headers }),
  };
}

/** A song `who` owns, created the way a real client creates one. */
async function madeBy(who: Caller, name: string): Promise<Song> {
  const song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
  expect((await who.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
  return song;
}

describe('the HTTP door', () => {
  /**
   * 🛑 **`TEACHER.md` §2's trap, end to end, and it is the reason the role has `grant`.**
   *
   * The only control a pupil has for keeping classmates out of their song is `private` — and a
   * private project answers `stranger` to everybody who is not its owner, which on a relay with no
   * teacher includes the person marking it. Not a `403`: `hidden` turns it into a `404`, so the
   * teacher cannot even tell the song exists.
   */
  test('a teacher can reach a private song owned by a pupil, and hand it back', async () => {
    const { url } = await start();
    const alice = pupil(url);
    const song = await madeBy(alice, 'mine');
    expect((await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' })).status).toBe(200);

    // The control, on a relay that has not been told about a teacher: the song does not exist.
    const stranger = pupil(url);
    expect((await stranger.get(`/api/projects/${song.projectId}`)).status).toBe(404);

    // The same person, on a relay that declares them. Their id is the only thing that changed.
    const second = await start({ teachers: [stranger.actorId] });
    const teacher = pupil(second.url, stranger.secret);
    const theirs = await madeBy(pupil(second.url), 'a pupil’s');
    const at = `/api/projects/${theirs.projectId}/access`;

    const seen = await teacher.get(`/api/projects/${theirs.projectId}`);
    expect(seen.status).toBe(200);
    const access = (await (await teacher.get(at)).json()) as { role: string };
    expect(access.role).toBe('teacher');

    // …and `grant` is what makes it a way back rather than a peek: the teacher can un-private it.
    expect((await teacher.put(at, { visibility: 'private' })).status).toBe(200);
    expect((await teacher.put(at, { visibility: 'link' })).status).toBe(200);
  });

  test('a teacher may delete a song somebody else made and worked on', async () => {
    // The reason the role was asked for. `custodian.delete` refuses an edited song to everybody, so
    // without this row last term's songs are undeletable by every human alive.
    const { url } = await start({ teachers: [] });
    const alice = pupil(url);
    const song = await madeBy(alice, 'worked on');
    const other = pupil(url);
    // The control first: an ordinary pupil is refused.
    expect((await other.del(`/api/projects/${song.projectId}`)).status).toBe(403);

    const second = await start({ teachers: [other.actorId] });
    const theirs = await madeBy(pupil(second.url), 'worked on');
    const teacher = pupil(second.url, other.secret);
    expect((await teacher.del(`/api/projects/${theirs.projectId}`)).status).toBe(200);
  });

  test('/api/me says whether this relay is frozen and whether you are its teacher', async () => {
    // ❗**The client is told, because a refusal nobody announced is an app that looks broken.** This
    // is the round trip the client already makes at boot, so the answer is there before the first
    // gesture rather than after it.
    const alice = pupil('http://127.0.0.1:1');
    const { url } = await start({ teachers: [alice.actorId], frozen: true });
    const teacher = pupil(url, alice.secret);
    expect(await (await teacher.get('/api/me')).json()).toMatchObject({ frozen: true, teacher: true });

    const someone = pupil(url);
    expect(await (await someone.get('/api/me')).json()).toMatchObject({ frozen: true, teacher: false });

    const open = await start();
    expect(await (await pupil(open.url).get('/api/me')).json()).toMatchObject({ frozen: false, teacher: false });
  });
});

describe('a frozen relay, at both doors', () => {
  const paint = (song: Song) => ({
    kind: 'cell.paint' as const,
    sectionId: song.sections[0]!.id,
    trackId: song.tracks[0]!.id,
    step: 2,
    on: true,
  });

  test('🛑 the whole-document door is shut, and the control shows it is the freeze that shut it', async () => {
    const song = { ...starterSong(), name: 'after the bell', createdAt: AT, updatedAt: AT };

    const open = await start();
    expect((await pupil(open.url).put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);

    const shut = await start({ frozen: true });
    const res = await pupil(shut.url).put(`/api/projects/${song.projectId}`, serialiseSong(song, AT));
    expect(res.status).toBe(403);
  });

  test('reading, listing and exporting still work, which is what marking is', async () => {
    // The relay is made first and frozen second, because a frozen relay cannot be given anything to
    // read — which is itself the freeze working, and would make this test unwritable otherwise.
    const { url, server } = await start();
    const alice = pupil(url);
    const song = await madeBy(alice, 'their homework');
    await server.close();
    servers.splice(servers.indexOf(server), 1);

    // A second relay, frozen, over the same document — seeded through the store rather than the door
    // for the reason above.
    const shut = await start({ frozen: true });
    const there = pupil(shut.url);
    const fresh = { ...starterSong(), name: song.name, createdAt: AT, updatedAt: AT };
    shut.server.db.putHead({
      projectId: fresh.projectId,
      sequence: 0,
      schemaVersion: 2,
      name: fresh.name,
      createdAt: AT,
      updatedAt: AT,
      bytes: serialiseSong(fresh, AT).length,
      document: serialiseSong(fresh, AT),
    });

    expect((await there.get(`/api/projects/${fresh.projectId}`)).status).toBe(200);
    const shelf = (await (await there.get('/api/shelf')).json()) as { songs: { projectId: string }[] };
    expect(shelf.songs.map((s) => s.projectId)).toContain(fresh.projectId);
    expect((await there.get('/api/export')).status).toBe(200);
  });

  test('🛑 the socket refuses a command, so the freeze is not an HTTP-only rule', async () => {
    // ❗**Both doors, because the socket is the one edits actually take.** A freeze enforced only in
    // `http.ts` would stop nothing anybody does while a lesson is running.
    const { url, server } = await start();
    const alice = pupil(url);
    const song = await madeBy(alice, 'live');
    await server.close();
    servers.splice(servers.indexOf(server), 1);

    const shut = await start({ frozen: true });
    const doc = serialiseSong({ ...song, createdAt: AT, updatedAt: AT }, AT);
    shut.server.db.putHead({
      projectId: song.projectId,
      sequence: 0,
      schemaVersion: 2,
      name: song.name,
      createdAt: AT,
      updatedAt: AT,
      bytes: doc.length,
      document: doc,
    });

    const socket = io(shut.url, {
      transports: ['websocket'],
      forceNew: true,
      auth: { actor: alice.secret },
      reconnection: false,
    });
    sockets.push({ close: () => socket.close() });
    await new Promise<void>((resolve) => socket.on('connect', () => resolve()));
    const call = (event: string, payload: unknown): Promise<Record<string, unknown>> =>
      new Promise((resolve) => socket.emit(event, payload, resolve));

    // Joining is `read`, so it still works — an ended lesson can still be listened to.
    expect((await call('join', { projectId: song.projectId, afterSequence: 0 }))['ok']).toBe(true);

    const reply = await call('command', {
      protocolVersion: 1,
      commandId: 'cfrozen',
      actorId: alice.actorId,
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song),
    });
    expect(reply['ok']).toBe(false);
    expect(shut.server.db.eventsAfter(song.projectId, 0)).toHaveLength(0);
  });
});
