/**
 * Identity, over a real socket — `ROADMAP.md` R4's first half, anonymous mode.
 *
 * ❗**The one claim worth testing is a negative one: a connection cannot sign an edit as somebody
 * else.** Everything else here supports it. Before this work `actorId` was a field a client filled
 * in, so the history panel R4.5 shipped was a log of *self-reported* authorship — which looks
 * identical to a real one until somebody has a reason to lie.
 *
 * These tests drive a bare socket rather than `socketTransport`, for the reason `protocol.test.ts`
 * gives about malformed input and which applies twice as hard here: the shipping client builds its
 * envelopes from a pinned id and structurally *cannot* forge one. A test that could only send honest
 * messages would prove nothing about a server's handling of dishonest ones.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { io } from 'socket.io-client';
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { ACTOR_ID, deriveActor, sameActor } from './actor.ts';
import { type Cimbaloop, createCimbaloop } from './app.ts';
import { type Song, serialiseSong, starterSong } from './core.ts';

const AT = '2026-08-07T10:00:00.000Z';

const servers: Cimbaloop[] = [];
const sockets: { close: () => void }[] = [];

afterEach(async () => {
  for (const s of sockets.splice(0)) s.close();
  for (const server of servers.splice(0)) await server.close();
});

async function start(token: string | null = null): Promise<{ server: Cimbaloop; url: string }> {
  const server = createCimbaloop({ database: ':memory:', token, origins: '*', idleMs: 60_000 });
  servers.push(server);
  const port = await server.listen(0);
  return { server, url: `http://127.0.0.1:${port}` };
}

async function seed(url: string): Promise<Song> {
  const song = { ...starterSong(), name: 'identity', createdAt: AT, updatedAt: AT };
  const res = await fetch(`${url}/api/projects/${song.projectId}`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: serialiseSong(song, AT),
  });
  expect(res.status).toBe(200);
  return song;
}

/** A socket that will send whatever it is told to, including things no client would. */
function raw(url: string, auth: Record<string, unknown>) {
  const socket = io(url, { transports: ['websocket'], forceNew: true, auth, reconnection: false });
  const handle = {
    /** Resolves `null` on success, or the handshake's refusal message. */
    settled: new Promise<string | null>((resolve) => {
      socket.on('connect', () => resolve(null));
      socket.on('connect_error', (e: Error) => resolve(e.message));
    }),
    call: (event: string, payload: unknown): Promise<Record<string, unknown>> =>
      new Promise((resolve) => socket.emit(event, payload, resolve)),
    close: () => socket.close(),
  };
  sockets.push(handle);
  return handle;
}

const paint = (song: Song, step: number) => ({
  kind: 'cell.paint' as const,
  sectionId: song.sections[0]!.id,
  trackId: song.tracks[0]!.id,
  step,
  on: true,
});

describe('deriving an actor from a secret', () => {
  test('the same secret is the same actor, and a different one is not', () => {
    const s = newSecret();
    expect(deriveActor(s)).toBe(deriveActor(s));
    expect(deriveActor(s)).not.toBe(deriveActor(newSecret()));
    // ❗The shape `newId('a')` produces, so every actor id ever written to `project_event` reads the
    // same way and nothing downstream — `WIRE_ID`, `actorHue`, the history panel — needs a second era.
    expect(deriveActor(s)).toMatch(ACTOR_ID);
  });

  test('anything that is not a secret derives nothing', () => {
    for (const bad of [undefined, null, 42, {}, '', 'hello', 'A'.repeat(32), `${newSecret()}0`]) {
      expect(deriveActor(bad), JSON.stringify(bad)).toBeNull();
    }
    // ❗Upper-case hex is refused rather than lower-cased. It would derive a *different* actor from
    // the same bytes, so accepting both spellings would split one browser into two identities
    // depending on how its secret happened to be written down.
    expect(deriveActor(newSecret().toUpperCase())).toBeNull();
  });

  test('no secret is recoverable from an actor id', () => {
    // Not a proof — SHA-256 is the proof. This pins the property that would break it: the id must
    // not *contain* the secret, which is what a naive "prefix the first eight characters" would do.
    const s = newSecret();
    expect(deriveActor(s)!).not.toContain(s.slice(0, 8));
  });

  test('sameActor compares equal ids and rejects unequal ones, including by length', () => {
    const a = deriveActor(newSecret())!;
    expect(sameActor(a, a)).toBe(true);
    expect(sameActor(a, deriveActor(newSecret())!)).toBe(false);
    // `timingSafeEqual` throws on differing lengths, so the guard in front of it is load-bearing
    // rather than an optimisation.
    expect(sameActor(a, `${a}x`)).toBe(false);
  });
});

describe('the handshake', () => {
  test('a connection with no identity is refused', async () => {
    const { url } = await start();
    expect(await raw(url, {}).settled).toBe('this server needs an identity');
  });

  test('a connection with a malformed secret is refused, and told which thing was wrong', async () => {
    const { url } = await start();
    // ❗Two different messages for two different mistakes. "You sent nothing" is a client that has
    // not been updated; "you sent rubbish" is a client that has been updated wrongly. Collapsing
    // them costs the person debugging it the only information the server has.
    expect(await raw(url, { actor: 'not-a-secret' }).settled).toBe('that is not an actor secret');
  });

  test('identity is required even when there is no token, which is how development runs', async () => {
    // ❗The configuration everything gets written and demonstrated in has `CIMBALOOP_TOKEN` unset.
    // Had identity been folded into the token check, that configuration would have gone on accepting
    // whatever `actorId` a client claimed — and it is the one everybody actually sees.
    const { url } = await start(null);
    expect(await raw(url, {}).settled).toBe('this server needs an identity');
    expect(await raw(url, { actor: newSecret() }).settled).toBeNull();
  });

  test('a token and an identity are separate doors, and both have to open', async () => {
    const { url } = await start('shared-secret');
    expect(await raw(url, { actor: newSecret() }).settled).toBe('unauthorised');
    expect(await raw(url, { token: 'shared-secret' }).settled).toBe('this server needs an identity');
    expect(await raw(url, { token: 'shared-secret', actor: newSecret() }).settled).toBeNull();
  });
});

describe('who the server says you are', () => {
  test('the join ack carries the derived actor id', async () => {
    const { url } = await start();
    const song = await seed(url);
    const secret = newSecret();
    const s = raw(url, { actor: secret });
    expect(await s.settled).toBeNull();
    const reply = await s.call('join', { projectId: song.projectId, afterSequence: 0 });
    expect(reply['ok']).toBe(true);
    // ❗The client never computes this. It holds a secret and is *told* the id, so the id it signs
    // with cannot disagree with the id the server will check against.
    expect(reply['actorId']).toBe(deriveActor(secret));
  });

  test('reconnecting with the same secret is the same actor', async () => {
    const { url } = await start();
    const song = await seed(url);
    const secret = newSecret();
    const ids: unknown[] = [];
    for (let i = 0; i < 2; i += 1) {
      const s = raw(url, { actor: secret });
      await s.settled;
      ids.push((await s.call('join', { projectId: song.projectId, afterSequence: 0 }))['actorId']);
      s.close();
    }
    // Nothing is stored on either side; the second connection re-derives. That is the whole reason
    // there is no actor table and no mint endpoint — see `actor.ts`.
    expect(ids[0]).toBe(ids[1]);
    expect(ids[0]).toBe(deriveActor(secret));
  });
});

describe('signing an edit', () => {
  test('a command signed by the connection that sent it is accepted', async () => {
    const { server, url } = await start();
    const song = await seed(url);
    const secret = newSecret();
    const s = raw(url, { actor: secret });
    await s.settled;
    await s.call('join', { projectId: song.projectId, afterSequence: 0 });

    const reply = await s.call('command', {
      protocolVersion: 1,
      commandId: 'cmine',
      actorId: deriveActor(secret),
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song, 2),
    });
    expect(reply['ok']).toBe(true);
    const rows = server.db.eventsAfter(song.projectId, 0);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.actorId).toBe(deriveActor(secret));
  });

  test('🛑 a connection cannot sign an edit as somebody else', async () => {
    const { server, url } = await start();
    const song = await seed(url);
    const mine = newSecret();
    const theirs = newSecret();

    const s = raw(url, { actor: mine });
    await s.settled;
    await s.call('join', { projectId: song.projectId, afterSequence: 0 });

    const reply = await s.call('command', {
      protocolVersion: 1,
      commandId: 'cforged',
      // A perfectly well-formed envelope. `checkEnvelope` has no objection to it and cannot have
      // one: it is a *shape* check by design, and this is a shape a real client produces.
      actorId: deriveActor(theirs),
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song, 3),
    });
    expect(reply['ok']).toBe(false);
    expect(reply['error']).toBe('a command must be signed by the connection that sends it');
    // ❗Refused, not re-signed. Nothing was committed under either actor — a rewrite would have
    // landed the edit under `mine`, which is more forgiving and breaks the sender's own undo stack,
    // since `session.ts` decides "was this batch mine" by comparing the id it gets back.
    expect(server.db.eventsAfter(song.projectId, 0)).toHaveLength(0);
  });

  test('the refusal is about the signature, not about the room', async () => {
    // ❗A negative control for the test above. Refusing *everything* would satisfy it just as well,
    // so the same socket must still be able to edit immediately afterwards — one forged envelope
    // must not cost the connection its room.
    const { server, url } = await start();
    const song = await seed(url);
    const mine = newSecret();
    const s = raw(url, { actor: mine });
    await s.settled;
    await s.call('join', { projectId: song.projectId, afterSequence: 0 });

    await s.call('command', {
      protocolVersion: 1,
      commandId: 'cforged',
      actorId: deriveActor(newSecret()),
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song, 3),
    });
    const after = await s.call('command', {
      protocolVersion: 1,
      commandId: 'cgood',
      actorId: deriveActor(mine),
      seed: 'abc123',
      baseSequence: 0,
      command: paint(song, 4),
    });
    expect(after['ok']).toBe(true);
    expect(server.db.eventsAfter(song.projectId, 0)).toHaveLength(1);
  });

  test('the log records the connection, not the claim', async () => {
    const { url } = await start();
    const song = await seed(url);
    const a = newSecret();
    const b = newSecret();
    for (const [i, secret] of [a, b].entries()) {
      const s = raw(url, { actor: secret });
      await s.settled;
      await s.call('join', { projectId: song.projectId, afterSequence: 0 });
      await s.call('command', {
        protocolVersion: 1,
        commandId: `c${i}`,
        actorId: deriveActor(secret),
        seed: 'abc123',
        baseSequence: i,
        command: paint(song, i),
      });
      s.close();
    }
    const res = await fetch(`${url}/api/projects/${song.projectId}/history`);
    const body = (await res.json()) as { entries: { actorId: string }[] };
    // ❗This is what the history panel is *for*, and what it was not before: two actors, each named
    // by something the other could not have written.
    expect(body.entries.map((e) => e.actorId)).toEqual([deriveActor(a), deriveActor(b)]);
  });
});
