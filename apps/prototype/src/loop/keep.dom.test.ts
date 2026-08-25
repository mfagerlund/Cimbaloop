// @vitest-environment jsdom
/**
 * Taking a resume code must not blank the panel that is showing it — B3, `docs/CLAIM.md`.
 *
 * 🛑 **Found in a browser and reachable from nowhere else.** `smoke.mjs` step 8 opened the *keep my
 * work* panel on a relay with no sign-in, pressed **give me a code**, and no code ever appeared. The
 * mechanism: `useAccount`'s effect ran `setReady(false)` unconditionally with `generation` in its
 * dependencies, so **every credential change** made the first `/api/me` unknown again — and `SignIn`
 * returns `null` while `!ready`, so the entire account corner of the header unmounted and remounted
 * around the request. A popover's open state is its own component's, so the panel went with it.
 *
 * ❗**It raced, which is why it is a test rather than a fix.** The code renders in the commit before
 * the effect runs, so on a fast `/api/me` the panel flickered and survived and on a slow one it
 * closed. The *same build* passed the same check against the same relay one path over. A feature
 * that works on one machine and not the next, with nothing failing anywhere, is precisely the class
 * of defect this repo keeps recording — and a browser check that catches it half the time is not a
 * guard.
 *
 * ❗**Mounted for real, for `adopt.dom.test.ts`'s reason.** What is under test is *when* state moves,
 * across an await, in a component's lifetime. A source scan can see that `setReady` is called; it
 * cannot see that it is called on a dependency that has no business making the answer unknown.
 *
 * ❗**No `App` and no JSX** — same convention: `runtime.ts` imports Strudel and `audio.ts` boots an
 * `AudioContext`, so the subject is the hook and a probe component around it.
 */
import { createElement, useEffect } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { type Account, useAccount } from './useAccount.ts';
import { newResumeSecret, toCode } from './resume.ts';

const URL = 'https://relay.test';

/** Every `/api/me` this test answers, so a test can assert how many times it was asked. */
let asks: string[] = [];

beforeEach(() => {
  asks = [];
  // A relay with no sign-in — S9's classroom, which is the deployment the defect was found on.
  vi.stubGlobal('fetch', async (input: unknown) => {
    asks.push(String(input));
    return {
      ok: true,
      status: 200,
      json: async () => ({ actorId: null, signIn: null, anonymous: true, account: null }),
    } as unknown as Response;
  });
  globalThis.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.sessionStorage.clear();
});

/** A mounted root. The probe is `Probe(seen)` so each mount records into its own array. */
function mount(): { root: ReturnType<typeof createRoot> } {
  const host = document.createElement('div');
  document.body.append(host);
  return { root: createRoot(host) };
}

async function settle(): Promise<void> {
  // Two turns: one for the fetch's `then`, one for the render it schedules.
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('taking a resume code', () => {
  test('🛑 leaves `ready` true, so nothing above it unmounts mid-gesture', async () => {
    const live: Account[] = [];
    const m = mount();
    await act(async () => {
      m.root.render(createElement(Probe(live)));
    });
    await settle();
    expect(live.at(-1)!.ready, 'the first answer landed').toBe(true);

    const before = live.length;
    await act(async () => {
      live.at(-1)!.startResume();
    });
    await settle();

    // 🛑 The assertion. Not one committed render between the code arriving and the answer landing
    // may report `ready: false`, because that is a frame in which `SignIn` renders nothing — and the
    // panel showing the code is inside it.
    const during = live.slice(before);
    expect(during.length, 'the bump did commit renders').toBeGreaterThan(0);
    expect(during.map((a) => a.ready), 'ready went false while re-asking').not.toContain(false);
    expect(live.at(-1)!.resumeCode).toMatch(/^cr1\.[0-9a-f]{20}$/);
    // ❗And it really did re-ask — otherwise this test would pass by the effect never running, which
    // is the shape of a guard that covers nothing.
    expect(asks.length, 'the credential change re-asked /api/me').toBeGreaterThan(1);
    m.root.unmount();
  });

  test('a code typed in is the same code, and it reaches the credential', async () => {
    const live: Account[] = [];
    const m = mount();
    await act(async () => {
      m.root.render(createElement(Probe(live)));
    });
    await settle();

    const secret = newResumeSecret();
    await act(async () => {
      expect(live.at(-1)!.useResume(toCode(secret)!)).toBe(true);
    });
    await settle();
    expect(live.at(-1)!.resumeCode).toBe(secret);
    // ❗`actor` is what every door presents. If the code did not reach it, the socket would stay open
    // as the tab's anonymous actor and the shelf would ask as somebody else, with no fault anywhere.
    expect(live.at(-1)!.actor).toBe(secret);
    m.root.unmount();
  });

  test('a mistyped code changes nothing, and says so', async () => {
    const live: Account[] = [];
    const m = mount();
    await act(async () => {
      m.root.render(createElement(Probe(live)));
    });
    await settle();
    const was = live.at(-1)!.actor;

    await act(async () => {
      expect(live.at(-1)!.useResume('NOT-A-REAL-CODE-AT-ALL')).toBe(false);
    });
    await settle();
    expect(live.at(-1)!.resumeCode).toBeNull();
    expect(live.at(-1)!.actor).toBe(was);
    m.root.unmount();
  });

  test('stopping goes back to the tab’s own identity', async () => {
    const live: Account[] = [];
    const m = mount();
    await act(async () => {
      m.root.render(createElement(Probe(live)));
    });
    await settle();

    await act(async () => {
      live.at(-1)!.startResume();
    });
    await settle();
    const withCode = live.at(-1)!.actor;

    await act(async () => {
      live.at(-1)!.stopResume();
    });
    await settle();
    expect(live.at(-1)!.resumeCode).toBeNull();
    expect(live.at(-1)!.actor).not.toBe(withCode);
    // The anonymous secret is a bare 32 hex — `identity.ts`. Shape, because the value is invented.
    expect(live.at(-1)!.actor).toMatch(/^[0-9a-f]{32}$/);
    m.root.unmount();
  });
});

/** The probe, as a component factory so each mount gets its own array. */
function Probe(seen: Account[]): () => null {
  return function P(): null {
    const account = useAccount({ url: URL });
    useEffect(() => {
      seen.push(account);
    });
    return null;
  };
}
