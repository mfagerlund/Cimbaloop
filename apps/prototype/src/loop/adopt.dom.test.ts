// @vitest-environment jsdom
/**
 * When a child's effect reads a store its parent has just replaced.
 *
 * 🛑 **Signing back in left "there is no song here" on screen, and the second request carried the
 * ended session.** Found running `GATES.md` §1 — sign out on a song you hold an editor grant to,
 * get the correct 404, sign back in, and the refusal stays. Two defects in series, one symptom:
 *
 * 1. `Editor`'s acquire effect was keyed on `[route, playing]`, so a credential change could not
 *    make it ask again. `acquire.test.ts` guards that half.
 * 2. Fixing it exposed this one. `App` rebuilds the HTTP store on `account.actor`, `useLibrary`
 *    adopted it in a `useEffect` — and **React runs a child's effects before its parent's**. So the
 *    re-read fired against the store being replaced, sent the old secret, and was answered 404 by a
 *    server entirely right to. Nothing re-ran it, because by the time the new store landed no
 *    dependency of that effect had moved.
 *
 * The second is the one worth a file, because **the whole suite passed before and after the fix and
 * every scan in this package would too**: the code was identical in shape, and only the commit it
 * ran in was wrong. A source scan can see that `setStore` is called. It cannot see *when*. That is
 * what earns this file its jsdom and its `createRoot` — the first hook in this repo mounted for
 * real, mounted to observe an ordering React guarantees and we had assumed backwards.
 *
 * ❗**Deliberately not the editor.** `runtime.ts` imports Strudel and `audio.ts` boots an
 * `AudioContext`, so mounting `App` fails for reasons unrelated to this. The parent-child shape
 * below is the whole of what is under test: a hook whose state comes from a prop, and a child whose
 * effect reads through it.
 *
 * ❗**No JSX**, which is this repo's existing convention for testing components — `about.test.ts`
 * calls them as functions. Here the tree has to be *mounted* rather than rendered to a string,
 * because an effect is the subject, so it is `createElement` and `react-dom/client`.
 */
import { StrictMode, createElement, useEffect } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, test } from 'vitest';
import type { ProjectStore, SongSummary } from '@cimbaloop/sequencer-model/library';
import type { Song } from '@cimbaloop/sequencer-model/song';
import { useLibrary } from './useLibrary.ts';

/** A store that answers nothing and records which one was asked. */
function fakeStore(name: string, seen: string[]): ProjectStore {
  return {
    list: async () => ({ ok: true as const, value: [] as SongSummary[] }),
    read: async () => {
      seen.push(name);
      return { ok: true as const, value: null as Song | null };
    },
    write: async (song: Song) => ({ ok: true as const, value: song }),
    remove: async () => ({ ok: true as const, value: undefined }),
    close: () => {},
  };
}

interface ChildProps {
  read: () => void;
  mark: string;
}

/** The child, standing in for `Editor`: an effect that re-reads when identity moves. */
function Child({ read, mark }: ChildProps): null {
  useEffect(() => {
    read();
    // The dependency is the identity that changed, exactly as in `Editor`'s acquire effect.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mark]);
  return null;
}

interface HarnessProps {
  store: ProjectStore;
  mark: string;
}

/**
 * The parent, standing in for `App`: a new store and a new identity arrive together, because in the
 * real tree both are derived from `account.actor` on one render.
 */
function Harness({ store, mark }: HarnessProps): ReturnType<typeof createElement> {
  const library = useLibrary({ store, mirror: () => null });
  return createElement(Child, { read: () => void library.read('gtest'), mark });
}

function mount(): { root: ReturnType<typeof createRoot> } {
  const host = document.createElement('div');
  document.body.appendChild(host);
  return { root: createRoot(host) };
}

describe('a child effect reads the store its parent was given this render', () => {
  test('a replaced store is in use before any child effect runs', async () => {
    const seen: string[] = [];
    const { root } = mount();

    await act(async () => {
      root.render(createElement(Harness, { store: fakeStore('before', seen), mark: 'anonymous' }));
    });
    expect(seen, 'the first mount did not read at all').toEqual(['before']);

    await act(async () => {
      root.render(createElement(Harness, { store: fakeStore('after', seen), mark: 'signed-in' }));
    });

    expect(
      seen,
      'the child effect read through the store the parent had just replaced — this is the 404 that survives signing in',
    ).toEqual(['before', 'after']);

    await act(async () => {
      root.unmount();
    });
  });

  /**
   * ❗The same assertion under `StrictMode`. `main.tsx` deliberately does **not** use it — that is a
   * decision about the audio scheduler, recorded in `CLAUDE.md` — but an ordering claim that only
   * holds when effects run once is not the claim being made. Double-invocation doubles the reads;
   * what must not appear after the swap is `before`.
   */
  test('and under StrictMode, where every effect runs twice', async () => {
    const seen: string[] = [];
    const { root } = mount();

    await act(async () => {
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(Harness, { store: fakeStore('before', seen), mark: 'anonymous' }),
        ),
      );
    });
    const atMount = seen.length;
    expect(new Set(seen)).toEqual(new Set(['before']));

    await act(async () => {
      root.render(
        createElement(
          StrictMode,
          null,
          createElement(Harness, { store: fakeStore('after', seen), mark: 'signed-in' }),
        ),
      );
    });

    const afterSwap = seen.slice(atMount);
    expect(afterSwap, 'a read went to the old store after the swap').not.toContain('before');
    expect(afterSwap.length, 'the swap caused no read at all').toBeGreaterThan(0);

    await act(async () => {
      root.unmount();
    });
  });
});
