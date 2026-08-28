/**
 * Live membership invalidation — `SONG-MANAGEMENT.md` §A2 and S2.5, whose gate is *"the removed
 * client cannot edit **and receives no later batch**"*.
 *
 * ❗**The second half is the whole point, and the first half already worked.** `io.ts` re-reads
 * `db.access` per command, so a revoked actor stopped *writing* the moment the row changed — that is
 * `access.test.ts`'s "a revoked grant takes effect on the next command". Nothing checked reading:
 * `join` puts a socket in a Socket.IO room and every batch goes to that room, so a revoked viewer — or
 * **everybody**, the instant a song goes private — kept receiving the music until they happened to
 * disconnect. Checking outgoing commands revokes writing; reading is what "make this private" is
 * about, and without this the toggle S1 draws is a label.
 *
 * ## How a negative is proved here, since "no message arrived" is otherwise a race
 *
 * 🛑 **A round trip on the victim's own socket is the barrier.** Socket.IO preserves ordering per
 * connection, so once a request the victim sent has been answered, anything the server emitted to
 * that connection *earlier* has already been delivered. `time` is the right request to use because it
 * deliberately needs no room (`io.ts`) — it still answers a socket that has just been thrown out of
 * one. Asserting on a timer instead would be a test that passes on a fast machine.
 *
 * ❗**Every removal test carries a positive control in the same test**: the victim is shown receiving
 * a batch *before* the access change. Without it, a collector that was never wired up reports the
 * same silence as a working eviction — the `Outcome.found` failure this repo has already shipped.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { deriveActor } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';
import { ACTOR_HEADER } from './http.ts';

const AT = '2026-08-08T10:00:00.000Z';

const servers: Cimbaloop[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
});

async function start(): Promise<{ server: Cimbaloop; url: string }> {
  const server = createCimbaloop({ database: ':memory:', token: null, origins: '*', idleMs: 60_000 });
  servers.push(server);
  return { server, url: `http://127.0.0.1:${await server.listen(0)}` };
}

interface Caller {
  secret: string;
  actorId: string;
  put(path: string, body: unknown): Promise<Response>;
}

function caller(url: string, secret = newSecret()): Caller {
  const headers = { 'content-type': 'application/json', [ACTOR_HEADER]: secret };
  return {
    secret,
    actorId: deriveActor(secret)!,
    put: (path, body) =>
      fetch(`${url}${path}`, {
        method: 'PUT',
        headers,
        body: typeof body === 'string' ? body : JSON.stringify(body),
      }),
  };
}

/**
 * A song `who` owns.
 *
 * ❗The claim is seeded through `db` for `access.test.ts`'s reason: ownership belongs only to a
 * *named* actor, and no caller in a test file mints one. The matrix does not care which tier an owner
 * id came from, and this file is about what happens to a **socket** when the row changes.
 */
async function own(server: Cimbaloop, who: Caller, name: string): Promise<Song> {
  const song = { ...starterSong(), name, createdAt: AT, updatedAt: AT };
  expect((await who.put(`/api/projects/${song.projectId}`, serialiseSong(song, AT))).status).toBe(200);
  expect(server.db.claim(song.projectId, who.actorId)).toBe(true);
  return song;
}

/** A socket that keeps every batch and every eviction it was sent. */
function watcher(url: string, actor: string) {
  const socket = io(url, { transports: ['websocket'], forceNew: true, auth: { actor }, reconnection: false });
  const batches: unknown[] = [];
  const evictions: { projectId?: unknown; error?: unknown }[] = [];
  const peers: number[] = [];
  const roles: { projectId?: unknown; role?: unknown }[] = [];
  socket.on('event', (b: unknown) => batches.push(b));
  socket.on('role', (r: { projectId?: unknown; role?: unknown }) => roles.push(r));
  socket.on('evicted', (e: { projectId?: unknown; error?: unknown }) => evictions.push(e));
  socket.on('peers', (p: { count: number }) => peers.push(p.count));
  const handle = {
    batches,
    evictions,
    peers,
    roles,
    connected: new Promise<void>((resolve) => socket.on('connect', () => resolve())),
    call: (event: string, payload: unknown): Promise<Record<string, unknown>> =>
      new Promise((resolve) => socket.emit(event, payload, resolve)),
    /** Everything the server has already sent this connection has arrived by the time this resolves. */
    settle: async (): Promise<void> => {
      await new Promise((resolve) => socket.emit('time', {}, resolve));
    },
    close: () => socket.close(),
  };
  sockets.push(handle);
  return handle;
}

type Watcher = ReturnType<typeof watcher>;

const paint = (song: Song, step: number) => ({
  kind: 'cell.paint' as const,
  sectionId: song.sections[0]!.id,
  trackId: song.tracks[0]!.id,
  step,
  on: true,
});

let nth = 0;
const edit = (who: Watcher, actorId: string, song: Song, step: number): Promise<Record<string, unknown>> =>
  who.call('command', {
    protocolVersion: 1,
    commandId: `c${(nth += 1).toString().padStart(6, '0')}`,
    actorId,
    seed: 'abc123',
    baseSequence: 0,
    command: paint(song, step),
  });

/** Join, and prove the room is really carrying batches to this socket before anything is taken away. */
async function joinedAndFed(
  watching: Watcher,
  owner: Watcher,
  ownerId: string,
  song: Song,
  step: number,
): Promise<void> {
  await watching.connected;
  expect((await watching.call('join', { projectId: song.projectId, afterSequence: 0 }))['ok']).toBe(true);
  expect((await edit(owner, ownerId, song, step))['ok']).toBe(true);
  await watching.settle();
  expect(watching.batches, 'the positive control failed: this socket never received a batch').toHaveLength(1);
}

describe('a song going private empties its room', () => {
  test('🛑 a visitor in the room is told, and receives nothing afterwards', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'ours for now');

    const owner = watcher(url, alice.secret);
    await owner.connected;
    await owner.call('join', { projectId: song.projectId, afterSequence: 0 });
    const visitor = watcher(url, bob.secret);
    await joinedAndFed(visitor, owner, alice.actorId, song, 1);

    expect((await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' })).status).toBe(200);

    // Told, and told about the right project.
    await visitor.settle();
    expect(visitor.evictions).toHaveLength(1);
    expect(visitor.evictions[0]?.projectId).toBe(song.projectId);
    expect(typeof visitor.evictions[0]?.error).toBe('string');

    // ❗**And receives no later batch** — the half of the gate that did not work. The owner goes on
    // editing; the barrier is the visitor's own round trip, not a timer.
    expect((await edit(owner, alice.actorId, song, 5))['ok']).toBe(true);
    await visitor.settle();
    expect(visitor.batches, 'a removed reader is still being sent the music').toHaveLength(1);

    // Nor may they edit — already true before S2.5, asserted here so the two halves are one gate.
    expect((await edit(visitor, bob.actorId, song, 9))['ok']).toBe(false);
  });

  test('🛑 every visitor is removed, not the first one', async () => {
    // ❗**The loop walks the very set `socket.leave` mutates**, so this is the shape where a
    // half-finished sweep would hide: one person told, the other left subscribed and still being fed
    // a song that is now private. With a single victim the two implementations are indistinguishable,
    // which is why this test exists beside the one above rather than instead of it.
    const { server, url } = await start();
    const alice = caller(url);
    const song = await own(server, alice, 'a crowd');

    const owner = watcher(url, alice.secret);
    await owner.connected;
    await owner.call('join', { projectId: song.projectId, afterSequence: 0 });

    const guests = [watcher(url, newSecret()), watcher(url, newSecret()), watcher(url, newSecret())];
    for (const [i, guest] of guests.entries()) await joinedAndFed(guest, owner, alice.actorId, song, i + 1);

    await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });
    expect((await edit(owner, alice.actorId, song, 12))['ok']).toBe(true);

    for (const [i, guest] of guests.entries()) {
      await guest.settle();
      expect(guest.evictions, `guest ${i} was not told`).toHaveLength(1);
      // Each guest joined one edit later than the last, so what it should be holding is however many
      // landed while it was in — and nothing at all from after the removal.
      expect(guest.batches, `guest ${i} is still being sent the music`).toHaveLength(guests.length - i);
    }
    expect(server.io.sockets.adapter.rooms.get(song.projectId)?.size ?? 0).toBe(1);
  });

  test('the owner is not removed from their own room', async () => {
    // 🛑 **The control that stops "remove everybody" from passing the test above.** A `reappraise`
    // that dropped every socket in the room would satisfy every assertion about the visitor, and the
    // person who pressed the button would lose the song they had just made private.
    const { server, url } = await start();
    const alice = caller(url);
    const song = await own(server, alice, 'mine');

    const owner = watcher(url, alice.secret);
    await owner.connected;
    expect((await owner.call('join', { projectId: song.projectId, afterSequence: 0 }))['ok']).toBe(true);

    await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });
    await owner.settle();
    expect(owner.evictions).toEqual([]);
    // Still in the room, which is a stronger claim than "not told": a socket removed silently would
    // also report no eviction.
    expect((await edit(owner, alice.actorId, song, 3))['ok']).toBe(true);
    await owner.settle();
    expect(owner.batches).toHaveLength(1);
  });

  test('a viewer with a grant keeps the room when it goes private', async () => {
    // The second control, and the one that says the rule being applied is the *matrix* rather than
    // "everybody but the owner". A grant is read before visibility (`roleOf`), so this seat survives.
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'invited');
    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'viewer' } });

    const owner = watcher(url, alice.secret);
    await owner.connected;
    await owner.call('join', { projectId: song.projectId, afterSequence: 0 });
    const viewer = watcher(url, bob.secret);
    await joinedAndFed(viewer, owner, alice.actorId, song, 1);

    await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });
    await viewer.settle();
    expect(viewer.evictions).toEqual([]);
    expect((await edit(owner, alice.actorId, song, 6))['ok']).toBe(true);
    await viewer.settle();
    expect(viewer.batches, 'a viewer with a grant stopped receiving the music').toHaveLength(2);
  });
});

/**
 * 🛑 **Deleting a song is losing a room, and `DELETE` was the door that never said so.**
 *
 * `PUT /access` learned this in S2.5 and `DELETE` did not, but the interesting half is *why*
 * routing the delete through the same hook was not enough on its own: `reappraise` read
 * `db.access(projectId) ?? OPEN_ACCESS`, and a deleted project has no access row — so it evaluated
 * as an **open** project and every reader passed `may(read)`. The `??` collapsed two different
 * facts, "not created yet" and "deleted", and only one of them means everybody may look.
 */
describe('a deleted song empties its room', () => {
  test('🛑 a visitor is told, rather than left holding a song that no longer exists', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'briefly ours');

    const owner = watcher(url, alice.secret);
    await owner.connected;
    await owner.call('join', { projectId: song.projectId, afterSequence: 0 });
    const visitor = watcher(url, bob.secret);
    await joinedAndFed(visitor, owner, alice.actorId, song, 1);

    const deleted = await fetch(`${url}/api/projects/${song.projectId}`, {
      method: 'DELETE',
      headers: { [ACTOR_HEADER]: alice.secret },
    });
    expect(deleted.status).toBe(200);

    await visitor.settle();
    expect(visitor.evictions, 'the reader was left subscribed to a deleted song').toHaveLength(1);
    expect(visitor.evictions[0]?.projectId).toBe(song.projectId);
    // The owner is removed too — unlike a privacy change, there is nothing left for anybody.
    await owner.settle();
    expect(owner.evictions, 'the owner is still in a room whose song is gone').toHaveLength(1);
  });
});

describe('a revoked grant empties one seat', () => {
  test('🛑 “I revoked it and they are still editing” — the case §A2 names', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'group work');
    await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });
    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'editor' } });

    const owner = watcher(url, alice.secret);
    await owner.connected;
    await owner.call('join', { projectId: song.projectId, afterSequence: 0 });
    const editor = watcher(url, bob.secret);
    await joinedAndFed(editor, owner, alice.actorId, song, 1);

    expect(
      (await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: null } })).status,
    ).toBe(200);

    await editor.settle();
    expect(editor.evictions).toHaveLength(1);
    expect((await edit(owner, alice.actorId, song, 7))['ok']).toBe(true);
    await editor.settle();
    expect(editor.batches).toHaveLength(1);
  });

  test('a revocation on a LINK project takes the role and not the room', async () => {
    // ❗Not an oversight and worth pinning: revoking an editor on a link song leaves them a
    // `visitor`, who may read *and* edit. Nothing is removed, because nothing was lost — the link is
    // still the permission. Somebody expecting a revocation to eject them is expecting `private`, and
    // the access panel says so before the press.
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'open house');
    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'viewer' } });

    const owner = watcher(url, alice.secret);
    await owner.connected;
    await owner.call('join', { projectId: song.projectId, afterSequence: 0 });
    const guest = watcher(url, bob.secret);
    await joinedAndFed(guest, owner, alice.actorId, song, 1);

    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: null } });
    await guest.settle();
    expect(guest.evictions).toEqual([]);
    expect((await edit(guest, bob.actorId, song, 8))['ok']).toBe(true);

    // ❗**And they are told what they are now.** Keeping the room is the *quiet* outcome: nothing
    // is refused, nothing stops, and a surface showing the role would go on saying `viewer` for as
    // long as the socket stayed up. `evicted` covers the loud case; this is the same silent middle
    // one notch in.
    // ❗`mayEdit` rides the push beside the word — the demotion has to reach the *editor*, not only
    // the chip. A `visitor` on a link relay still edits, which is what makes this the quiet case.
    expect(guest.roles).toEqual([{ projectId: song.projectId, role: 'visitor', mayEdit: true }]);
  });

  test('the role rides the join ack, so a surface has it before anything changes', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'who am i');
    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'editor' } });

    const owner = watcher(url, alice.secret);
    await owner.connected;
    const mine = await owner.call('join', { projectId: song.projectId, afterSequence: 0 });
    expect(mine['role'], 'the owner is not told they own it').toBe('owner');

    const guest = watcher(url, bob.secret);
    await guest.connected;
    const theirs = await guest.call('join', { projectId: song.projectId, afterSequence: 0 });
    expect(theirs['role']).toBe('editor');

    // The control. A role that arrived from the *client* would be whatever the client said, so what
    // has to be shown is that two connections to one project get two different answers, decided by
    // the server from the grant rather than from anything either socket offered.
    expect(mine['role']).not.toBe(theirs['role']);
  });

  test('a promotion is pushed too, not only a demotion', async () => {
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'promote me');
    await alice.put(`/api/projects/${song.projectId}/access`, {
      visibility: 'private',
      grants: { [bob.actorId]: 'viewer' },
    });

    const owner = watcher(url, alice.secret);
    await owner.connected;
    await owner.call('join', { projectId: song.projectId, afterSequence: 0 });
    const guest = watcher(url, bob.secret);
    await guest.connected;
    expect((await guest.call('join', { projectId: song.projectId, afterSequence: 0 }))['role']).toBe('viewer');

    await alice.put(`/api/projects/${song.projectId}/access`, { grants: { [bob.actorId]: 'editor' } });
    await guest.settle();
    expect(guest.evictions, 'a promotion threw somebody out').toEqual([]);
    expect(guest.roles).toEqual([{ projectId: song.projectId, role: 'editor', mayEdit: true }]);
  });
});

describe('the room corrects itself', () => {
  test('the peer count drops for the people still in it', async () => {
    // ❗Without this the owner's chip goes on reading `2 here` over a room of one — exactly the kind
    // of readout `Room.tsx` exists to keep honest, and the one somebody checks to see whether the
    // thing they just pressed did anything.
    const { server, url } = await start();
    const alice = caller(url);
    const bob = caller(url);
    const song = await own(server, alice, 'counting');

    const owner = watcher(url, alice.secret);
    await owner.connected;
    await owner.call('join', { projectId: song.projectId, afterSequence: 0 });
    const visitor = watcher(url, bob.secret);
    await visitor.connected;
    await visitor.call('join', { projectId: song.projectId, afterSequence: 0 });
    await owner.settle();
    // The positive control for the collector: the second join is what made this 2.
    expect(owner.peers.at(-1), 'the peers collector never fired').toBe(2);

    await alice.put(`/api/projects/${song.projectId}/access`, { visibility: 'private' });
    await owner.settle();
    expect(owner.peers.at(-1)).toBe(1);
    // And the subscription itself is gone, not merely the number — a count corrected while the
    // socket stayed subscribed would be a readout lying in the other direction.
    expect(server.io.sockets.adapter.rooms.get(song.projectId)?.size ?? 0).toBe(1);
  });
});
