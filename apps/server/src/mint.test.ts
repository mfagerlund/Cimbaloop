/**
 * The creation rate limit — `mint.ts`, `UI-PLAN.md` §10 Q6.
 *
 * ❗**Half of this file is about what must *not* be limited**, and that is the half worth having. A
 * limiter that refuses too much is indistinguishable from a broken save, arrives on a timer nobody
 * pressed, and is reported as "it stopped saving my work". The unit tests pin the window; the
 * end-to-end tests drive a real server and prove that saving an existing song is untouched.
 */
import { afterEach, describe, expect, test } from 'vitest';
import { createCimbaloop } from './app.ts';
import { mintLimit, sourceOf } from './mint.ts';
import { serialiseSong } from '@cimbaloop/sequencer-model/storage';
import { starterSong } from '@cimbaloop/sequencer-model/song';
import { ACTOR_HEADER } from './http.ts';

describe('a fixed window per source', () => {
  test('lets the first n through and refuses the rest', () => {
    let ms = 0;
    const limit = mintLimit({ perWindow: 3, nowMs: () => ms });
    expect([limit.take('a'), limit.take('a'), limit.take('a')]).toEqual([true, true, true]);
    expect(limit.take('a'), 'the fourth was allowed').toBe(false);
    expect(limit.left('a')).toBe(0);
  });

  test('one source’s flood does not spend another’s', () => {
    // 🛑 The whole reason this is keyed at all. A global counter would let one script stop a class.
    const limit = mintLimit({ perWindow: 2, nowMs: () => 0 });
    limit.take('a');
    limit.take('a');
    expect(limit.take('a')).toBe(false);
    expect(limit.take('b'), 'a second source was refused for the first one’s traffic').toBe(true);
  });

  test('the window ends, and it ends on time', () => {
    let ms = 0;
    const limit = mintLimit({ perWindow: 1, windowMs: 1000, nowMs: () => ms });
    expect(limit.take('a')).toBe(true);
    ms = 999;
    expect(limit.take('a'), 'the window ended early').toBe(false);
    ms = 1000;
    expect(limit.take('a'), 'the window never ended — a refusal with no way out').toBe(true);
  });

  /**
   * 🛑 **The bound, because the thing meant to stop a flood must not be a way to cause one.** One
   * entry per source address held for an hour is unbounded memory addressed by whoever is flooding.
   */
  test('the map is bounded, and the oldest windows go first', () => {
    const limit = mintLimit({ perWindow: 1, nowMs: () => 0, maxKeys: 10 });
    for (let i = 0; i < 200; i++) limit.take(`source-${i}`);
    expect(limit.size(), 'the limiter grows without bound under a flood').toBeLessThanOrEqual(10);
    // The control: it really did see all of them, so the cap is what shrank it.
    expect(limit.take('source-199'), 'the most recent source was the one dropped').toBe(false);
  });

  test('expired windows are dropped without waiting for the cap', () => {
    let ms = 0;
    const limit = mintLimit({ perWindow: 1, windowMs: 100, nowMs: () => ms });
    for (let i = 0; i < 5; i++) limit.take(`s${i}`);
    expect(limit.size()).toBe(5);
    ms = 200;
    limit.take('later');
    expect(limit.size(), 'lapsed windows are held for ever').toBe(1);
  });
});

describe('which source a request is from', () => {
  const req = (forwarded?: string, remote = '10.0.0.1') => ({
    headers: forwarded === undefined ? {} : { 'x-forwarded-for': forwarded },
    socket: { remoteAddress: remote },
  });

  test('the socket address, when nothing is trusted', () => {
    expect(sourceOf(req('1.2.3.4'), false), 'an untrusted header chose the bucket').toBe('10.0.0.1');
  });

  /**
   * 🛑 **This is the check that decides whether the limit limits anybody.** With the header believed
   * on a directly-reachable port, every request picks its own bucket by setting one line — a rate
   * limit that refuses nothing, silently, and passes any test that only counts one source.
   */
  test('the first forwarded entry, when the deployment says so', () => {
    expect(sourceOf(req('1.2.3.4, 10.9.9.9'), true)).toBe('1.2.3.4');
    expect(sourceOf(req('  1.2.3.4  '), true)).toBe('1.2.3.4');
  });

  test('an empty or absent header falls back rather than sharing one bucket', () => {
    expect(sourceOf(req(''), true)).toBe('10.0.0.1');
    expect(sourceOf(req(undefined), true)).toBe('10.0.0.1');
    expect(sourceOf({ headers: {} }, true)).toBe('unknown');
  });
});

describe('against a real server', () => {
  const servers: { close: () => Promise<void> }[] = [];
  afterEach(async () => {
    for (const s of servers.splice(0)) await s.close();
  });

  const start = async (mintsPerHour: number) => {
    const server = createCimbaloop({ database: ':memory:', token: null, origins: '*', mintsPerHour });
    servers.push(server);
    const port = await server.listen(0, '127.0.0.1');
    return `http://127.0.0.1:${port}`;
  };

  const put = (base: string, id: string, name: string): Promise<Response> =>
    fetch(`${base}/api/projects/${id}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', [ACTOR_HEADER]: 'mint-test-secret-0123456789' },
      body: serialiseSong({ ...starterSong(), projectId: id, name }, new Date().toISOString()),
    });

  test('creating stops at the limit, with a 429 and a sentence', async () => {
    const base = await start(2);
    expect((await put(base, 'gaaa1', 'one')).status).toBe(200);
    expect((await put(base, 'gaaa2', 'two')).status).toBe(200);
    const third = await put(base, 'gaaa3', 'three');
    expect(third.status).toBe(429);
    expect(((await third.json()) as { error: string }).error).toMatch(/too many new songs/i);
  });

  /**
   * 🛑 **The half that matters more.** `PUT` is both "make this song" and "save this song", and the
   * second runs on a timer while somebody works. A limiter that could not tell them apart would
   * throttle the autosave of the person the app is for — arriving as "it stopped saving", with no
   * gesture to connect it to.
   */
  test('saving an existing song is never limited, however long you work', async () => {
    const base = await start(1);
    expect((await put(base, 'gbbb1', 'mine')).status).toBe(200);
    // Well past the limit, all to a project that already exists.
    for (let i = 0; i < 8; i++) {
      expect((await put(base, 'gbbb1', `mine ${i}`)).status, `save ${i} was refused`).toBe(200);
    }
    // The control: the limit really was reached, so the saves above passed *because* they are saves.
    expect((await put(base, 'gbbb2', 'another')).status).toBe(429);
  });

  test('a refused creation writes nothing', async () => {
    const base = await start(1);
    await put(base, 'gccc1', 'first');
    expect((await put(base, 'gccc2', 'refused')).status).toBe(429);
    // ❗A 429 that had already written the row would be the worst of both: the limit reported and the
    // flood stored. `writeUnlessLive` is after the check, and this is what says so.
    expect((await fetch(`${base}/api/projects/gccc2`)).status).toBe(404);
  });
});
