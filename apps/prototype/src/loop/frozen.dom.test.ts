// @vitest-environment jsdom
/**
 * **A read-only relay has to SAY so — B4's freeze, `docs/TEACHER.md` §5.3.**
 *
 * 🛑 **The failure this guards is the server working perfectly.** `teacher.test.ts` proves the relay
 * refuses every writing action at both doors and that `/api/me` reports `frozen: true`. If the
 * client then ignores that field, the app looks exactly as it always did and nothing lands — the
 * *"renders, looks right, does nothing"* shape, arriving from the server side for once, and
 * invisible to every test that only asks the relay.
 *
 * ❗**Two halves, because the failure can be in either.** The first is the wire → `Account` mapping,
 * which is one `me?.frozen === true` and rots the moment the field is renamed. The second is that
 * `Page` actually draws the banner — a boolean carried faithfully into a component that never reads
 * it is the same silence.
 *
 * ❗**`Page` is mounted for real** rather than scanned, for `adopt.dom.test.ts`'s reason: what is
 * under test is a conditional render, and a source scan can see the JSX without seeing whether the
 * condition ever holds. `App` is still not mounted — that needs Strudel and an `AudioContext`, and
 * `smoke.mjs` is the only thing in this repo that renders it.
 *
 * ❗**The negative control is the whole point of the second test.** A banner that renders
 * unconditionally would pass every assertion below except that one, and would tell every visitor to
 * cimbaloop.com that the site is read-only.
 */
import { createElement, useEffect } from 'react';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Page, type PageProps } from './Chrome.tsx';
import { type Account, useAccount } from './useAccount.ts';

const URL = 'https://relay.test';

/** What the relay answers `/api/me`. Set per test — the field under examination is `frozen`. */
let me: Record<string, unknown> = {};

beforeEach(() => {
  vi.stubGlobal('fetch', async () => ({ ok: true, status: 200, json: async () => me }) as unknown as Response);
  globalThis.sessionStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  globalThis.sessionStorage.clear();
  document.body.innerHTML = '';
});

function host(): HTMLElement {
  const el = document.createElement('div');
  document.body.append(el);
  return el;
}

async function settle(): Promise<void> {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

// ── the wire, into the account ──────────────────────────────────────────────────────────────────

/** Records every committed `Account`, so a field can be read at the end of the run. */
const Probe = (seen: Account[]) =>
  function P(): null {
    const account = useAccount({ url: URL });
    useEffect(() => {
      seen.push(account);
    });
    seen.push(account);
    return null;
  };

describe('what the relay says about itself reaches the account', () => {
  test('frozen and teacher are carried through', async () => {
    me = { actorId: 'r0123456789abcdef', signIn: null, anonymous: true, frozen: true, teacher: true, account: null };
    const seen: Account[] = [];
    const root = createRoot(host());
    await act(async () => {
      root.render(createElement(Probe(seen)));
    });
    await settle();
    expect(seen.at(-1)!.frozen).toBe(true);
    expect(seen.at(-1)!.teacher).toBe(true);
  });

  test('🛑 a relay too old to say either is not frozen and has no teacher', async () => {
    // ❗**The cautious default, in the direction that matters.** `undefined` must read as *"not
    // answered"*, and guessing generously here would draw a read-only banner over a relay that is
    // perfectly writable — which stops everybody working, on every deployment that predates B4.
    me = { actorId: null, signIn: null, account: null };
    const seen: Account[] = [];
    const root = createRoot(host());
    await act(async () => {
      root.render(createElement(Probe(seen)));
    });
    await settle();
    expect(seen.at(-1)!.frozen).toBe(false);
    expect(seen.at(-1)!.teacher).toBe(false);
  });
});

// ── the account, onto the screen ────────────────────────────────────────────────────────────────

/**
 * An `Account` that is not `ready`, so `SignIn` renders nothing.
 *
 * ❗**Deliberate rather than convenient.** The subject is one conditional in `Page`; mounting the
 * whole account corner would drag Google's script loader into a test about a banner, and `SignIn`
 * already returns `null` while the first `/api/me` is outstanding — which is a real state of the
 * app, not a fiction invented for this file.
 */
const account = (frozen: boolean): Account =>
  ({
    actor: null,
    me: null,
    ready: false,
    clientId: null,
    anonymousOnly: false,
    frozen,
    teacher: false,
    resumeCode: null,
    startResume: () => null,
    useResume: () => false,
    stopResume: () => {},
    unreachable: null,
    signIn: async () => ({ ok: false, why: 'unavailable' }),
    signOut: async () => {},
    forget: () => {},
    deleteAccount: async () => ({ ok: false, why: 'unavailable' }),
  }) as unknown as Account;

/**
 * ❗**`children` is required and is deliberately empty here.** The subject is the shell, not a page —
 * and passing a real page would drag whatever that page mounts into a test about one conditional.
 */
const frame = (frozen: boolean): PageProps => ({
  account: account(frozen),
  server: { url: URL, configured: true } as unknown as PageProps['server'],
  error: null,
  onDismiss: () => {},
  here: 'songs',
  children: null,
});

describe('the banner', () => {
  test('a frozen relay draws it, and it says what still works', async () => {
    const el = host();
    const root = createRoot(el);
    await act(async () => {
      root.render(createElement(Page, frame(true)));
    });
    const banner = el.querySelector('.frozen');
    expect(banner, 'no .frozen anywhere in the shell').not.toBeNull();
    const said = (banner!.textContent ?? '').toLowerCase();
    expect(said).toContain('read-only');
    // ❗**What you can still do is half the sentence.** A notice that only says "no" sends somebody
    // to reload the page; the freeze deliberately leaves reading, playing and exporting alone.
    expect(said).toContain('export');
  });

  test('🛑 the control: an ordinary relay draws nothing', async () => {
    const el = host();
    const root = createRoot(el);
    await act(async () => {
      root.render(createElement(Page, frame(false)));
    });
    expect(el.querySelector('.frozen'), 'every visitor would be told the site is read-only').toBeNull();
  });
});
