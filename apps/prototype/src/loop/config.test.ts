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
import { acceptableServer, serverConfig } from './config.ts';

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
 * 🛑 **Working offline was a decision, and after U4 it is not a state anybody can choose.**
 *
 * This block used to hold five tests about `cimbaloop.offline` — that the flag was recorded rather
 * than a URL deleted, that it did not squat on the old key, that `?server=` cleared it, that
 * rejoining worked, and that an absent build server must not light a "go online" button. All five
 * were correct and all five are now about machinery that does not exist: D22 makes offline a
 * *condition* (the relay is unreachable) rather than a mode, so `forgetServer`, `rejoinServer` and
 * `ServerConfig.offline` are gone together with the two buttons at either end of them.
 *
 * ❗**Deleted rather than left passing against a shim**, and the replacement below is the load-bearing
 * half: the claim worth guarding is no longer "the flag round-trips", it is **"nothing writes a
 * decision to storage at all"** — because the failure mode this cut introduces is somebody adding
 * one back, one call site at a time, without the mode it belonged to.
 */
describe('there is no offline mode to switch into', () => {
  test('serverConfig writes nothing, whatever it is asked', () => {
    const store = fakeStorage();
    // ❗Every path through it: an explicit override, a refused one, and none at all. The override
    // used to clear the flag on its way past, which is the write this asserts is gone.
    serverConfig({ search: '?server=http://127.0.0.1:8787' }, store);
    serverConfig({ search: '?server=ws://nope' }, store);
    serverConfig({ search: '' }, store);
    expect(store.length, 'serverConfig recorded a decision in storage').toBe(0);
  });

  test('a browser that pressed “work offline” before this release is not held offline by it', () => {
    // ❗**The migration that is deliberately absent.** The key is never read, so a stale `'1'` from a
    // previous build changes nothing — and this is the test that says so, rather than a cleanup
    // whose only job is to tidy something invisible.
    const store = fakeStorage({ 'cimbaloop.offline': '1' });
    expect(serverConfig({ search: '?server=http://127.0.0.1:8787' }, store).url).toBe(
      'http://127.0.0.1:8787',
    );
  });

  test('the config is two fields, and `offline` is not one of them', () => {
    // The header rendered a "go online" button off this field. Both ends went together; a field that
    // survived its button is a field something will start reading again.
    expect(Object.keys(serverConfig({ search: '' }, fakeStorage())).sort()).toEqual(['token', 'url']);
  });
});

describe('the address decides the room', () => {
  const strip = (text: string): string =>
    text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
  /**
   * ❗**Two files, because U1 split them, and the claim now spans the seam.** The shell reads the
   * arrival address once into state; the editor turns an address into a room. Scanning only the
   * shell would leave `setRoomId` uncounted, and scanning only the editor would leave the `?song=`
   * upgrade unwatched — each half green over an app that had lost the other.
   */
  const app = strip(readFileSync(join(SRC, 'App.tsx'), 'utf8'));
  const editor = strip(readFileSync(join(SRC, 'Editor.tsx'), 'utf8'));

  /**
   * ❗**Rewritten for U3, and the claim it makes is stronger than the one it replaces — 2026-08-10.**
   *
   * This used to assert that `roomId` was `useState` seeded from `route.projectId`, and that exactly
   * one line in the app was allowed to move it. Both were guards around a *reconciliation*: two
   * pieces of state, the address and the room, kept in step by an effect that could only ever notice
   * a disagreement one render after it happened. §5.2 removed the second piece of state instead — the
   * room is the mounted document's id, a `const`, and a different room is a different mount — so
   * there is nothing left to keep in step and the old scans were guarding a shape that no longer
   * exists. They would have gone green for ever on the day `roomId` was deleted, which is the
   * failure `docs/lessons/guards-and-tests.md` opens with.
   */
  test('the room is the mounted document, and a different room is a different mount', () => {
    expect(app, 'the arrival route is no longer read once into state').toContain(
      'useState<Route>(() => upgradedRoute() ?? currentRoute())',
    );
    // The room is derived, not held. A `const` cannot drift from the document it names.
    expect(editor, 'roomId is no longer the mounted document').toContain(
      'const roomId = initial.projectId;',
    );
    expect(
      [...(editor.match(/setRoomId/g) ?? []), ...(app.match(/setRoomId/g) ?? [])],
      'the room became state again — the address and the room can now disagree',
    ).toHaveLength(0);
    // ❗**And this is what makes the address decide it.** The document a session holds is fixed for
    // its lifetime, so the only way to change rooms is to mount a new one, and `playing` is set in
    // the same commit as the address (the test below). Without the key the whole argument collapses:
    // the session would go on holding — and joining — whatever it booted with.
    const mount = /<SongSession\s+key=\{([^}]+)\}/.exec(editor);
    expect(mount, 'the session is no longer mounted under a key').not.toBeNull();
    expect(mount![1], 'the key is not the playing document').toBe('playing.projectId');
    // Negative control: this scan is reading a file that still holds the component it is about.
    expect(editor, 'the scan is looking at a file with no session in it').toContain(
      'function SongSession(',
    );
  });

  test('and the document never moves without the address', () => {
    // 🛑 The disagreement this whole describe block exists for: the URL naming one song while the
    // editor plays, edits and **autosaves** another. It used to be prevented by an effect that
    // watched for it; it is now prevented by there being one statement that changes either, and it
    // changes both.
    const hand = /const handOver = async[\s\S]*?\n {2}\};/.exec(editor);
    expect(hand, 'handOver is no longer the one door onto a different document').not.toBeNull();
    const body = hand![0];
    expect(body, 'the swap no longer moves the address with the document').toContain(
      "goTo({ kind: 'song', projectId: next.projectId, panel: null }, 'replace')",
    );
    expect(body, 'the swap no longer flips the mounted document').toContain('setPlaying(next)');
    expect(
      editor.match(/setPlaying\(/g) ?? [],
      'something other than handOver puts a document on screen',
    ).toHaveLength(1);
  });

  test('a room somebody sent us is never created by adopting our own song into it', () => {
    // `save` writes `mine` under `mine.projectId`, so adopting into a room we were sent would write a
    // *different* project and rejoin the same empty one — a retry loop that publishes your song as a
    // side effect and never reports that the link points at nothing.
    expect(editor).toContain('mine.projectId !== roomId');
  });
});
