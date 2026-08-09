/**
 * Where the server is, and **which song the address is asking for**.
 *
 * ❗The second half exists because of a defect the two-tab test could not have found. The room is the
 * open song's `projectId`; a browser with no song of its own mints a starter beat with a fresh one;
 * so two browsers pointed at one server sat in two rooms, each correctly reporting `just you` and
 * showing different music. Two tabs of one browser share `localStorage` and therefore share the id —
 * **the cheap version of the test could not fail, because the thing under test was the thing they
 * shared.** Generalises past this file: when a test uses one instance of something to stand in for
 * two, check what that instance is holding in common first.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { acceptableServer, forgetServer, rejoinServer, serverConfig } from './config.ts';

const SRC = dirname(fileURLToPath(import.meta.url));

/** `localStorage` is the only browser API `serverConfig` touches, and it is one key. */
function fakeStorage(seed: Record<string, string> = {}): Storage {
  const map = new Map(Object.entries(seed));
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, v),
  } as Storage;
}

describe('what counts as a server', () => {
  test('an origin, and only over http(s)', () => {
    expect(acceptableServer('http://127.0.0.1:8787')).toBe('http://127.0.0.1:8787');
    expect(acceptableServer('https://cimba.example')).toBe('https://cimba.example');
    // ❗The path is dropped, not preserved: the socket path and the API paths are ours to decide, and
    // a stored path would silently reshape both.
    expect(acceptableServer('https://cimba.example/studio/')).toBe('https://cimba.example');
  });

  test('anything else is no server at all', () => {
    for (const bad of ['', '   ', 'ws://x.example', 'javascript:alert(1)', 'file:///etc', 'not a url', null, undefined]) {
      expect(acceptableServer(bad), String(bad)).toBeNull();
    }
  });
});

describe('where the server comes from', () => {
  test('the query wins while it is in the address, and not one reload longer', () => {
    // ❗**The change of 2026-08-09.** This used to assert the opposite — that `?server=` was
    // remembered — and what the stickiness actually bought was a browser pinned for ever to a port
    // it had visited once, ahead of the value its own build carried, with nothing on screen saying
    // why. An override that outlives the session that asked for it is a configuration change made
    // by accident.
    const store = fakeStorage();
    expect(serverConfig({ search: '?server=http://127.0.0.1:8787' }, store).url).toBe('http://127.0.0.1:8787');
    expect(serverConfig({ search: '' }, store).url, 'the override outlived its address').toBeNull();
  });

  test('a token never comes from the address', () => {
    const store = fakeStorage();
    const got = serverConfig({ search: '?server=http://x.example&token=hunter2' }, store);
    expect(got.token, 'a token in a URL is a token in a history file').toBeUndefined();
  });

  test('a refused query string falls through to the build, not to an error', () => {
    const store = fakeStorage();
    expect(serverConfig({ search: '?server=ws://nope' }, store).url).toBeNull();
  });
});

/**
 * ❗**Working offline is a decision, and the only one this file stores.** It is also the single way
 * out of a withdrawn permission (`Room`'s `removed`), so both directions have to work — a button that
 * cannot be un-pressed is worse than no button.
 */
describe('declining the server the build knows about', () => {
  // The build's value cannot be set from a test — Vite substitutes it textually — so `?server=` plays
  // the part of "there is a server", which is exactly the state the flag has to survive.
  const online = { search: '?server=http://127.0.0.1:8787' };

  test('the flag is recorded rather than a URL deleted', () => {
    // ❗The old implementation removed a remembered URL. With the server coming from the build there
    // is nothing to remove, so that became a no-op that reloaded straight back into the failing room.
    const store = fakeStorage();
    forgetServer(store);
    expect(store.getItem('cimbaloop.offline')).toBe('1');
  });

  test('and it does not squat on the old key', () => {
    // A URL where a flag is expected reads as truthy, so reusing `cimbaloop.server` would have put
    // every browser that ever used `?server=` offline exactly once, silently.
    const store = fakeStorage();
    forgetServer(store);
    expect(store.getItem('cimbaloop.server')).toBeNull();
  });

  test('an explicit address overrides the decision, and clears it', () => {
    // Otherwise "put me on this relay" is silently refused by a choice made in another session, and
    // that is indistinguishable from the relay being down — the thing the tester is measuring.
    const store = fakeStorage();
    forgetServer(store);
    expect(serverConfig(online, store).url).toBe('http://127.0.0.1:8787');
    expect(store.getItem('cimbaloop.offline'), 'the decision outlived the override').toBeNull();
  });

  test('rejoining is the way back, and there is one', () => {
    const store = fakeStorage();
    forgetServer(store);
    rejoinServer(store);
    expect(store.getItem('cimbaloop.offline')).toBeNull();
  });

  test('with no server in the build there is nothing to decline', () => {
    // ❗`offline` must stay false here or the header lights a "go online" button that reloads into
    // exactly the same place — a control that visibly does nothing.
    const store = fakeStorage();
    forgetServer(store);
    expect(serverConfig({ search: '' }, store)).toEqual({ url: null, token: undefined, offline: false });
  });
});

/**
 * ❗**Moved, not dropped — 2026-08-08.** `requestedSong` and `rememberSong` are gone; the address is a
 * path now and `route.ts` owns it. Their coverage went with them to `route.test.ts`: the id charset,
 * the server surviving a rewrite, and the no-op write. What stays here is the half that is still
 * about *configuration* — which server, and how it is remembered.
 */

/**
 * ❗**The regression itself.** Everything above can pass while `App` still joins whatever project this
 * browser happens to hold, which is exactly the state that shipped. These two scans are the link
 * between "the address can name a song" and "the address decides the room".
 */
describe('the address decides the room', () => {
  const app = readFileSync(join(SRC, 'App.tsx'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  test('the room is seeded from the address before the local song', () => {
    // ❗**The claim survived the move to paths; only its spelling changed.** `entry` is the route the
    // session arrived on — an upgraded `?song=`, or the path — and `roomId` falls back to the local
    // document *only* when that route names no song. Bounded to the initialiser rather than to a
    // line, because the expression is now three lines long: an unbounded scan would let the word
    // `entry` anywhere in a 1 600-line file satisfy this, which is the shape of a scan that cannot
    // fail.
    expect(app, 'the arrival route is no longer read once into state').toContain(
      'useState<Route>(() => upgradedRoute() ?? currentRoute())',
    );
    const seed = /const \[roomId, setRoomId\] = useState<string>\(\(\) =>([\s\S]{0,200}?)\);/.exec(app);
    expect(seed, 'roomId is no longer declared with a useState initialiser').not.toBeNull();
    expect(seed![1], 'a browser holding its own starter beat must still join the room it was sent').toContain(
      'entry.projectId',
    );
  });

  test('and nothing else may move the room, or the address stops being the truth', () => {
    // ❗The companion effect — "the room changed, correct the address" — fires on the same condition
    // as the effect that joins, so the two take turns undoing each other. One direction only: a
    // navigation becomes a join, never the reverse. This counts the writers.
    const writes = app.match(/setRoomId\(/g) ?? [];
    expect(writes, 'setRoomId is called somewhere other than the one route effect').toHaveLength(1);
  });

  test('a room somebody sent us is never created by adopting our own song into it', () => {
    // `save` writes `mine` under `mine.projectId`, so adopting into a room we were sent would write a
    // *different* project and rejoin the same empty one — a retry loop that publishes your song as a
    // side effect and never reports that the link points at nothing.
    expect(app).toContain('mine.projectId !== roomId');
  });
});
