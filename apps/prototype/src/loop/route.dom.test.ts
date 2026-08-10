// @vitest-environment jsdom
/**
 * The router against a **real** `History`, rather than the injectable `Nav` the rest of its tests use.
 *
 * ❗**`route.ts` says of itself that "only `popstate` needs a browser, and only a browser can produce
 * one", and that sentence was the gap.** Every other test in this repo hands `goTo` a fake `Nav` and
 * asserts what was written to it — which proves the intent and cannot prove the wiring. Three things
 * are only true in a document and were therefore only ever true by argument: that `pushState` really
 * does *not* fire `popstate` (the reason the listener list exists), that the back button really does
 * fire one (the reason `onRoute` also subscribes), and that `history.back()` lands where the mark in
 * `history.state` says it will.
 *
 * `// @vitest-environment jsdom` is per-file on purpose. The other 1 900 tests keep running with no
 * DOM at all, so this file buys the wiring check without making the suite depend on a simulated
 * browser — and without letting anything that needs a document be written accidentally.
 *
 * ❗What this still does **not** cover: the editor. `runtime.ts` imports Strudel and `audio.ts` boots
 * an `AudioContext`, neither of which exists here, so mounting `App` would fail for reasons that have
 * nothing to do with routing. This is the address bar, not the application.
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { closeOverlay, currentRoute, goTo, hrefFor, onRoute, openOverlay, parseRoute } from './route.ts';

const ID = 'gc7f47309184732e9';

/** A `popstate` is delivered on a task, not synchronously — so waiting for one is part of the test. */
const popped = (): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      window.removeEventListener('popstate', done);
      reject(new Error('no popstate arrived within 1s'));
    }, 1_000);
    const done = (): void => {
      clearTimeout(timer);
      window.removeEventListener('popstate', done);
      resolve();
    };
    window.addEventListener('popstate', done);
  });

let stop: (() => void) | undefined;

beforeEach(() => {
  window.history.replaceState(null, '', '/');
});
afterEach(() => {
  stop?.();
  stop = undefined;
});

describe('the address bar, in a document', () => {
  test('a push changes the URL and tells the app, though the browser does not', async () => {
    let popstates = 0;
    const onPop = (): void => {
      popstates += 1;
    };
    window.addEventListener('popstate', onPop);

    let told = 0;
    stop = onRoute(() => {
      told += 1;
    });

    goTo({ kind: 'song', projectId: ID, panel: null }, 'push');
    expect(window.location.pathname).toBe(`/s/${ID}`);
    expect(currentRoute()).toEqual({ kind: 'song', projectId: ID, panel: null });

    // 🛑 The whole reason the listener list exists. If this ever becomes 1, `onRoute` is subscribing
    // twice to the same change and every push does its work twice.
    expect(popstates, 'pushState fired a popstate — the listener list is now a double-notify').toBe(0);
    expect(told, 'a push did not announce itself').toBe(1);

    window.removeEventListener('popstate', onPop);
  });

  test('the back button announces itself through the same subscription', async () => {
    let told = 0;
    stop = onRoute(() => {
      told += 1;
    });

    goTo({ kind: 'song', projectId: ID, panel: null }, 'push');
    expect(told).toBe(1);

    const arrived = popped();
    window.history.back();
    await arrived;

    expect(window.location.pathname).toBe('/');
    expect(currentRoute()).toEqual({ kind: 'shelf' });
    // 🛑 The half no injected `Nav` can reach: the browser moved us and the app was told.
    expect(told, 'the back button changed the URL without telling the app').toBe(2);
  });

  test('a replace leaves nothing to go back to', async () => {
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push');
    goTo({ kind: 'page', page: 'about' }, 'replace');
    expect(window.location.pathname).toBe('/about');

    const arrived = popped();
    window.history.back();
    await arrived;
    // The song entry was overwritten, so back goes past it to the shelf.
    expect(window.location.pathname).toBe('/');
  });

  /**
   * ❗**The claim I got wrong, settled by running it.** Reviewing the shelf I asserted that a click
   * pushed `/s/B` twice — once from the `Link` and once from the read completing — leaving two
   * identical history entries so the first Back press appeared to do nothing. That is false: `goTo`
   * returns early when the URL it would write is the one already showing. The race the guard in
   * `App.tsx` fixes is the *other* order — Back pressed while the read is in flight — where the URL
   * has changed and the push is therefore not a no-op.
   */
  test('pushing the address you are already at is not a second entry', async () => {
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push');
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push');
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push');
    expect(window.location.pathname).toBe(`/s/${ID}`);

    const arrived = popped();
    window.history.back();
    await arrived;
    expect(window.location.pathname, 'the repeated pushes each made an entry').toBe('/');
  });

  test('an overlay we pushed closes by going back; one that was cold-loaded does not', async () => {
    // Ours: opened from inside the app, so there is something behind it.
    goTo({ kind: 'song', projectId: ID, panel: null }, 'push');
    openOverlay({ kind: 'song', projectId: ID, panel: 'share' });
    expect(window.location.pathname).toBe(`/s/${ID}/share`);
    expect((window.history.state as { overlay?: boolean } | null)?.overlay).toBe(true);

    const arrived = popped();
    closeOverlay({ kind: 'song', projectId: ID, panel: null });
    await arrived;
    expect(window.location.pathname).toBe(`/s/${ID}`);
  });

  test('🛑 a cold-loaded overlay closes without walking out of the app', () => {
    // A pasted link: this entry is the first one, and nothing of ours is behind it.
    window.history.replaceState(null, '', `/s/${ID}/share`);
    expect((window.history.state as { overlay?: boolean } | null)?.overlay).toBeUndefined();

    closeOverlay({ kind: 'song', projectId: ID, panel: null });
    // Replaced, not popped — `back()` here would have left the site entirely.
    expect(window.location.pathname).toBe(`/s/${ID}`);
  });

  /**
   * ❗**`goTo`'s `state` argument applies to `push` only — `replace` accepts it and discards it.**
   * `replaceState` is called with `history.state`, so the mark on the entry being overwritten is
   * carried onto its replacement. Nothing is broken by it today, because no caller passes a
   * non-null state with `replace`: `openOverlay` pushes, and every `replace` in the app takes the
   * default. Pinned rather than changed for exactly that reason — the behaviour is deliberate for
   * the callers that exist, and the hazard is the *next* one, who would reasonably expect an
   * argument the signature offers to have an effect.
   */
  test('replace preserves the mark and ignores the state it was handed', () => {
    window.history.replaceState(null, '', `/s/${ID}`);
    openOverlay({ kind: 'shelf' });
    expect((window.history.state as { overlay?: boolean } | null)?.overlay).toBe(true);

    goTo({ kind: 'song', projectId: 'gother1234567890a', panel: null }, 'replace', null);
    expect(window.location.pathname).toBe('/s/gother1234567890a');
    expect(
      (window.history.state as { overlay?: boolean } | null)?.overlay,
      'replace now honours its state argument — closeOverlay’s fallback changed meaning',
    ).toBe(true);
  });

  test('a real location is where `?server=` is carried from', () => {
    window.history.replaceState(null, '', `/s/${ID}?server=https%3A%2F%2Fexample.test`);
    expect(hrefFor({ kind: 'page', page: 'about' })).toBe('/about?server=https%3A%2F%2Fexample.test');
    // The control: no parameter, no suffix.
    window.history.replaceState(null, '', `/s/${ID}`);
    expect(hrefFor({ kind: 'page', page: 'about' })).toBe('/about');
  });

  test('what the browser reports for a mangled address is what the parser was given', () => {
    // ❗The parser is tested on strings; this checks the string it actually receives. A browser
    // normalises some of what a person can type, and the empty-segment rule only matters for what
    // survives that normalisation.
    window.history.replaceState(null, '', `/s//${ID}`);
    expect(window.location.pathname).toBe(`/s//${ID}`);
    expect(parseRoute(window.location.pathname)).toEqual({ kind: 'unknown' });
    expect(currentRoute()).toEqual({ kind: 'unknown' });
  });
});
