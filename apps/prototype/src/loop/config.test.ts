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
import { acceptableServer, forgetServer, rememberSong, requestedSong, serverConfig } from './config.ts';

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
  test('the query wins, and is remembered so a reload stays online', () => {
    const store = fakeStorage();
    expect(serverConfig({ search: '?server=http://127.0.0.1:8787' }, store).url).toBe('http://127.0.0.1:8787');
    expect(serverConfig({ search: '' }, store).url).toBe('http://127.0.0.1:8787');
  });

  test('and forgetting it is what puts the editor back offline', () => {
    const store = fakeStorage();
    serverConfig({ search: '?server=http://127.0.0.1:8787' }, store);
    forgetServer(store);
    expect(serverConfig({ search: '' }, store).url).toBeNull();
  });

  test('a token never comes from the address', () => {
    const store = fakeStorage();
    const got = serverConfig({ search: '?server=http://x.example&token=hunter2' }, store);
    expect(got.token, 'a token in a URL is a token in a history file').toBeUndefined();
  });

  test('a refused query string leaves the remembered server alone', () => {
    const store = fakeStorage({ 'cimbaloop.server': 'https://cimba.example' });
    expect(serverConfig({ search: '?server=ws://nope' }, store).url).toBe('https://cimba.example');
  });
});

describe('which song the address asks for', () => {
  test('a well-formed project id, or nothing', () => {
    expect(requestedSong({ search: '?song=gc7f47309184732e9' })).toBe('gc7f47309184732e9');
    expect(requestedSong({ search: '?server=http://x.example' })).toBeNull();
    expect(requestedSong({ search: '' })).toBeNull();
  });

  test('and it is validated here, because it is about to become a room name', () => {
    // The same charset the server enforces in `wire.ts`. A room name reaching the socket from a query
    // string is untrusted input twice over.
    for (const bad of ['', '9leading', 'has-dash', 'has_underscore', 'a', `${'x'.repeat(65)}`, '../etc']) {
      expect(requestedSong({ search: `?song=${encodeURIComponent(bad)}` }), bad).toBeNull();
    }
  });
});

describe('keeping the address current', () => {
  const rig = (href: string) => {
    const calls: string[] = [];
    const history = { state: null, replaceState: (_s: unknown, _t: string, url: string) => void calls.push(url) };
    return { calls, history: history as unknown as History, location: { href } as Location };
  };

  test('the open song lands in the query, next to the server', () => {
    const { calls, history, location } = rig('http://localhost:5173/?server=http%3A%2F%2F127.0.0.1%3A8787');
    rememberSong('gc7f47309184732e9', history, location);
    expect(calls).toHaveLength(1);
    const url = new URL(calls[0]!);
    expect(url.searchParams.get('song')).toBe('gc7f47309184732e9');
    expect(url.searchParams.get('server'), 'the server must survive the rewrite').toBe('http://127.0.0.1:8787');
  });

  test('an unchanged song writes nothing', () => {
    const { calls, history, location } = rig('http://localhost:5173/?song=gc7f47309184732e9');
    rememberSong('gc7f47309184732e9', history, location);
    expect(calls, 'a no-op replaceState per render is still a per-render side effect').toEqual([]);
  });

  test('switching songs replaces rather than pushes', () => {
    // ❗A back button that walked you through every song opened this session, rejoining each room on
    // the way, is a worse answer to "go back" than doing nothing.
    const source = readFileSync(join(SRC, 'config.ts'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    expect(source).toContain('replaceState');
    expect(source, 'switching songs is not navigation').not.toContain('pushState');
  });
});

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
    // Line-bounded on purpose: an initialiser matched across lines would let `requestedSong()`
    // anywhere further down the file satisfy this, which is the shape of a scan that cannot fail.
    const seed = /^.*\broomId\b.*useState.*$/m.exec(app);
    expect(seed, 'roomId is no longer declared with useState on one line').not.toBeNull();
    expect(seed![0], 'a browser holding its own starter beat must still join the room it was sent').toContain(
      'requestedSong()',
    );
  });

  test('a room somebody sent us is never created by adopting our own song into it', () => {
    // `save` writes `mine` under `mine.projectId`, so adopting into a room we were sent would write a
    // *different* project and rejoin the same empty one — a retry loop that publishes your song as a
    // side effect and never reports that the link points at nothing.
    expect(app).toContain('mine.projectId !== roomId');
  });
});
