/**
 * The browser smoke pass — the editor, in a real browser engine, driven by real key events.
 *
 * ❗**This exists because "the editor has never been rendered anywhere" was true until 2026-08-09.**
 * Every test in this repo runs with no DOM (`route.dom.test.ts` opts into jsdom for the History API
 * and nothing else), because mounting `App` needs Strudel and an `AudioContext`. That is a sound
 * trade for the model, and it leaves a whole class invisible: an affordance that renders, looks
 * right, and does nothing when you press a key. Round 6's review found two of those in code the
 * repo notes as never having been opened in a browser, and observed that a browser pass would have
 * caught one in a minute. This is that minute.
 *
 * ❗**Real key events, not synthetic ones.** `Input.dispatchKeyEvent` over CDP produces a trusted
 * event that takes the whole propagation path — which is the only way to see a capture-phase
 * `stopPropagation` on `window` swallow a React `onKeyDown` five nodes below it. `el.dispatchEvent`
 * from page script would too, but `el.value = x` famously does *not* drive a React input, and the
 * moment a harness starts poking values instead of pressing keys it has stopped testing the thing
 * that broke.
 *
 * No dependency: Chrome is already installed and node 22+ has a global `WebSocket`, so this is CDP
 * by hand rather than Playwright plus a browser download.
 *
 *   node scripts/smoke.mjs                      # starts its own vite, picks its own port
 *   node scripts/smoke.mjs http://localhost:5190/ # against the dev server, which needs the relay up
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROMES = [
  `${process.env['ProgramFiles']}\\Google\\Chrome\\Application\\chrome.exe`,
  `${process.env['ProgramFiles(x86)']}\\Google\\Chrome\\Application\\chrome.exe`,
  `${process.env['LOCALAPPDATA']}\\Google\\Chrome\\Application\\chrome.exe`,
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A CDP session: one WebSocket, ids matched to replies, events fanned to listeners. */
async function attach(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let next = 1;
  const waiting = new Map();
  const listeners = [];
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id !== undefined) {
      const pending = waiting.get(msg.id);
      waiting.delete(msg.id);
      if (pending === undefined) return;
      if (msg.error !== undefined) pending.reject(new Error(`${msg.error.message}`));
      else pending.resolve(msg.result);
    } else {
      for (const fn of listeners) fn(msg);
    }
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { send, on: (fn) => listeners.push(fn), close: () => ws.close() };
}

/**
 * Evaluate in the page and return the value.
 *
 * ❗`awaitPromise` and `returnByValue` both on: a step that returns a promise must be awaited *in
 * the browser*, or the harness races the page and reports whatever was true a tick too early.
 */
async function evaluate(cdp, expression) {
  const out = await cdp.send('Runtime.evaluate', {
    expression: `(async () => { ${expression} })()`,
    awaitPromise: true,
    returnByValue: true,
  });
  if (out.exceptionDetails !== undefined) {
    throw new Error(`page threw: ${out.exceptionDetails.exception?.description ?? out.exceptionDetails.text}`);
  }
  return out.result.value;
}

/** Poll the page until `expression` is truthy, or give up. */
async function until(cdp, expression, what, ms = 15_000) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await evaluate(cdp, `return ${expression};`)) return true;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
}

/**
 * The same poll, as a **verdict** rather than an exception.
 *
 * ❗**Because "it never happened" is sometimes the finding, not the crash.** `until` throwing is right
 * when the thing waited for is a precondition the harness cannot proceed without — a mount, a route.
 * It is wrong when the wait *is* the claim: a step that needs to say *"the room never went live"* and
 * then decline to blame the control it was about to press needs the answer in a variable, not in a
 * stack trace that takes the remaining checks with it.
 */
async function reached(cdp, expression, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await evaluate(cdp, `return ${expression};`)) return true;
    if (Date.now() > deadline) return false;
    await sleep(150);
  }
}

/**
 * Say so, loudly, when the relay this build talks to is not running.
 *
 * 🛑 **Every step below step 1 needs it, and nothing said so.** `apps/prototype/.env.development`
 * points a dev build at `http://localhost:8787`, and D22 made the server the library — so with no
 * relay up, `+ New song` writes nowhere and step 2 fails as *"timed out waiting for the new song to
 * open"* after twenty seconds. That reads exactly like a regression in the app, and on 2026-08-19 it
 * stopped a deploy that turned out to be fine. The docblock at the top of this file says the harness
 * "starts its own vite, picks its own port", which is true, and is why nobody expects a second
 * process to be needed.
 *
 * A warning rather than a refusal: running against a build with no server configured is legitimate,
 * and this cannot tell that apart from a relay somebody forgot to start.
 */
function relayAddress() {
  const env = 'apps/prototype/.env.development';
  const relay = /VITE_CIMBALOOP_SERVER=(\S+)/.exec(existsSync(env) ? readFileSync(env, 'utf8') : '');
  return relay === null ? null : relay[1];
}

async function relayIsUp() {
  const relay = [relayAddress()];
  if (relay[0] === null) return;
  try {
    if ((await fetch(`${relay[0]}/api/health`)).ok) return;
  } catch {
    /* falls through to the warning */
  }
  console.log(
    `\x1b[33m! ${relay[0]} is not answering — this build talks to it, so every step past "it boots"`,
  );
  console.log(`  will fail as a timeout. Start it first:  pwsh scripts/dev-relay.ps1\x1b[0m\n`);
}

/** A real key, down and up, with the text a printable key would insert. */
async function key(cdp, { key: k, code, text, modifiers = 0 }) {
  const base = { key: k, code: code ?? k, windowsVirtualKeyCode: virtualKey(k), modifiers };
  await cdp.send('Input.dispatchKeyEvent', {
    ...base,
    type: text === undefined ? 'keyDown' : 'keyDown',
    ...(text === undefined ? {} : { text }),
  });
  await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

function virtualKey(k) {
  if (k === 'Enter') return 13;
  if (k === 'Escape') return 27;
  if (k === 'Backspace') return 8;
  if (k === 'Tab') return 9;
  // The four arrows, because a `<input type=range>` is driven by them and by nothing else a
  // harness is allowed to use — and Chrome decides what an arrow *does* from this code, not from
  // `key`. Without them the event arrives, React sees no change, and the control reads as broken.
  if (k === 'ArrowLeft') return 37;
  if (k === 'ArrowUp') return 38;
  if (k === 'ArrowRight') return 39;
  if (k === 'ArrowDown') return 40;
  if (k.length === 1) return k.toUpperCase().charCodeAt(0);
  return 0;
}

async function type(cdp, s) {
  for (const ch of s) await key(cdp, { key: ch, text: ch });
}

// ---------------------------------------------------------------- the checks

let passed = 0;
let failed = 0;
const ok = (what) => {
  console.log(`  \x1b[32mok\x1b[0m   ${what}`);
  passed++;
};
const no = (what, detail = '') => {
  console.log(`  \x1b[31mNO\x1b[0m   ${what}${detail === '' ? '' : ` — ${detail}`}`);
  failed++;
};

async function main() {
  const chrome = CHROMES.find((p) => p !== undefined && existsSync(p));
  if (chrome === undefined) throw new Error('no Chrome found; set one of the paths in CHROMES');

  let url = process.argv[2];
  let vite = null;
  if (url === undefined) {
    vite = spawn('npx', ['vite', '--config', 'apps/prototype/vite.config.ts', '--port', '5199', '--strictPort'], {
      shell: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    url = 'http://localhost:5199/';
    await new Promise((resolve, reject) => {
      const deadline = setTimeout(() => reject(new Error('vite did not start')), 60_000);
      vite.stdout.on('data', (d) => {
        if (String(d).includes('ready in')) {
          clearTimeout(deadline);
          resolve();
        }
      });
    });
  }

  const profile = mkdtempSync(join(tmpdir(), 'cimbaloop-smoke-'));
  const port = 9333;
  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      // ❗An audio-less engine still has to boot: `audio.ts` opens an `AudioContext` and Strudel's
      // scheduler starts on it. A muted context is a real context, which is what we want; disabling
      // audio entirely would make this pass on a build that cannot boot the engine at all.
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  /**
   * ❗**The whole tree, not the child we spawned.** `shell: true` means `vite` is a grandchild of a
   * `cmd.exe`, and killing the shell leaves the dev server holding port 5199 — so the *next* run
   * dies with `vite did not start`, which reads as a broken harness rather than as a leak from the
   * run before. Measured the tedious way: two consecutive negative-control runs, the second of which
   * never got as far as the build it was meant to falsify.
   */
  const cleanup = () => {
    try { browser.kill(); } catch {}
    if (vite !== null) {
      try {
        if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(vite.pid), '/T', '/F'], { stdio: 'ignore' });
        else process.kill(-vite.pid, 'SIGKILL');
      } catch { try { vite.kill(); } catch {} }
    }
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  process.on('exit', cleanup);

  // Wait for the debugging endpoint.
  let target = null;
  for (let i = 0; i < 100 && target === null; i++) {
    await sleep(200);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page') ?? null;
    } catch {}
  }
  if (target === null) throw new Error('chrome never exposed a debugging target');

  const cdp = await attach(target.webSocketDebuggerUrl);
  const consoleErrors = [];
  const exceptions = [];
  cdp.on((msg) => {
    if (msg.method === 'Runtime.consoleAPICalled' && msg.params.type === 'error') {
      consoleErrors.push(msg.params.args.map((a) => a.value ?? a.description ?? '').join(' '));
    }
    if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params.exceptionDetails.exception?.description ?? msg.params.exceptionDetails.text);
    }
  });
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.navigate', { url });
  await until(cdp, `document.querySelector('#root')?.children.length > 0`, 'the app to mount');

  console.log(`\nsmoke: ${url}\n`);
  await relayIsUp();
  console.log('1 · it boots');
  ok('mounted');

  // Give the engine a moment to finish booting before judging the console.
  await sleep(2500);
  if (exceptions.length === 0) ok('no uncaught exception');
  else no('uncaught exception', exceptions[0]);
  if (consoleErrors.length === 0) ok('no console.error');
  else no('console.error', consoleErrors[0]);

  // ❗The invariant with the sharpest teeth: the scheduler shares the main thread, and a late query
  // is a dropped tick — the music silently stops. The soak measures this properly; here we only
  // assert that a quiet boot did not already produce one.
  const late = consoleErrors.filter((m) => m.includes('skip query')).length;
  if (late === 0) ok('no dropped scheduler tick during boot');
  else no('dropped scheduler ticks during boot', String(late));

  /**
   * 2 · The one act this page exists for.
   *
   * ❗**Rewritten in U2, together with the thing it drove.** This step used to press `+ new song`,
   * wait for a naming field, type into it and check that Enter committed — the round-6 regression,
   * where `Modal` swallowed every key on `window` and the field could not be typed into at all.
   * §6.5 cut the naming step: a song is created immediately, named `new song`, and renamed from its
   * own row. So the assertion moves to what replaced it, and the keyboard claim moves to step 3,
   * which drives the field that still exists.
   */
  console.log('\n2 · + New song makes one and opens it');
  const made = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('#root')?.children.length > 0`, 'the app to mount');
    // ❗`/` is an alias now. If the entry effect did not replace it, every link on the page is still
    // right and the *address* is the thing that regressed — which is complaint 1, so it is asserted.
    await until(cdp, `location.pathname === '/songs'`, '/ to become /songs');
    await until(cdp, `document.querySelector('.page') !== null`, 'the collection');
    const pressed = await evaluate(
      cdp,
      `const b = [...document.querySelectorAll('button')].find((x) => /new song/i.test(x.textContent ?? ''));
       if (b === undefined) return false;
       b.click();
       return true;`,
    );
    if (pressed !== true) return { pressed: false };
    // The write lands before the navigation — see `App.startSong` — so this waits for the store.
    await until(cdp, `location.pathname.startsWith('/s/')`, 'the new song to open', 20_000);
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');
    return {
      pressed: true,
      name: await evaluate(cdp, `return document.querySelector('.top__song')?.textContent ?? null;`),
    };
  })();
  if (made.pressed !== true) {
    no('found the "new song" button');
  } else {
    ok('pressed + New song and landed in a song');
    // ❗Not just *a* name: `starterSong` calls every song it makes "first beat", which is how one
    // browser ended up holding forty rows that all read the same. `freeName` is what stops it.
    if (made.name !== null && /new song/i.test(made.name)) ok(`it arrived named “${made.name}”`);
    else no('the new song is not named from the list', JSON.stringify(made.name));
  }

  /**
   * 3 · The keyboard claim, on the field that still takes one.
   *
   * 🛑 **This is round 6's regression, re-aimed.** `Modal` used to listen capture-phase on `window`
   * and stop propagation on every key, which killed every React `onKeyDown` in the app — including
   * the ones inside the modal. The naming field it was found on is gone; the row rename field is the
   * same shape and is still there, and it still carries the `stopPropagation` that scopes Escape to
   * *this name* rather than to the surface around it.
   */
  console.log('\n3 · a row renames from its ⋯, and Escape cancels the name only');
  const renamed = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('.lib__row') !== null`, 'a row', 20_000);
    const open = async () => {
      await evaluate(
        cdp,
        `document.querySelector('.lib__row button[aria-label^="more for"]')?.click(); return true;`,
      );
      await until(cdp, `document.querySelector('.lib__menu') !== null`, 'the row menu');
      await evaluate(
        cdp,
        `const b = [...document.querySelectorAll('.lib__menu button')].find((x) => x.textContent?.trim() === 'rename');
         b?.click();
         return true;`,
      );
      await until(cdp, `document.querySelector('.lib__row input') !== null`, 'a rename field');
      await evaluate(cdp, `document.querySelector('.lib__row input').focus(); return true;`);
    };

    await open();
    // A fresh suffix per run: a rename to the name it already has is a no-op the row will not show,
    // which reads exactly like "Enter does not commit". A harness that leaves state behind must not
    // depend on it being absent.
    const SUFFIX = ` r${Date.now() % 100000}`;
    await evaluate(cdp, `const i = document.querySelector('.lib__row input'); i.setSelectionRange(i.value.length, i.value.length); return true;`);
    await type(cdp, SUFFIX);
    const typed = await evaluate(cdp, `return document.querySelector('.lib__row input')?.value ?? null;`);
    await key(cdp, { key: 'Enter' });
    let committed = false;
    for (const deadline = Date.now() + 20_000; Date.now() < deadline; ) {
      const shows = await evaluate(
        cdp,
        `return [...document.querySelectorAll('.lib__name')].some((n) => (n.textContent ?? '').includes(${JSON.stringify(SUFFIX.trim())}));`,
      );
      if (shows === true) {
        committed = true;
        break;
      }
      await sleep(250);
    }

    // …and Escape abandons the next one without taking the page with it.
    await open();
    await type(cdp, 'zzz');
    await key(cdp, { key: 'Escape' });
    await sleep(500);
    return {
      typed: typed !== null && typed.includes(SUFFIX.trim()),
      committed,
      fieldClosed: await evaluate(cdp, `return document.querySelector('.lib__row input') === null;`),
      pageStayed: await evaluate(cdp, `return document.querySelector('.lib__list') !== null && location.pathname === '/songs';`),
    };
  })();
  if (renamed.typed) ok('typing reaches the rename field');
  else no('typing reaches the rename field');
  if (renamed.committed) ok('Enter commits the rename');
  else no('Enter commits the rename', 'the new name never appeared in the list');
  if (renamed.fieldClosed === true && renamed.pageStayed === true) ok('Escape closed the name, the page stayed');
  else if (renamed.pageStayed !== true) no('Escape navigated away from the collection');
  else no('Escape did nothing');

  /**
   * 4 · The navigation walk — `UI-PLAN.md` §5.4, as amended by §10 Q5.
   *
   * The plan wrote this gate to prove the music *survives* a route change. The owner chose the other
   * reading — **it stops when you leave a song** — so the walk proves the opposite claim with the
   * same rig, and the interesting assertion is the one that was going to be incidental: after
   * leaving `/s/:id`, no engine is left running.
   *
   * ❗**The negative control is a build with the editor's teardown removed**, and it must fail the
   * `live === 0` check. Run it before believing the split: delete the `return () => engine.stop()`
   * in `Editor.tsx` and this step goes red while everything else here stays green — which is what
   * says the check has teeth. Nothing else in the suite can see it: 1 978 vitest files run with no
   * DOM, and a scheduler nobody stopped is audible and invisible.
   */
  console.log('\n4 · leaving a song stops the music, and every page renders');
  const census = async () => evaluate(cdp, `return globalThis.cimbaloop?.engineCensus() ?? null;`);
  const walk = await (async () => {
    // Start from a real song. The shelf's first row is one, and after step 2 there is always one.
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('#root')?.children.length > 0`, 'the app to mount');
    const opened = await evaluate(
      cdp,
      `const a = document.querySelector('.lib__row a[href^="/s/"]');
       if (a === null) return null;
       a.click();
       return a.getAttribute('href');`,
    );
    if (opened === null) return { opened: null };
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');

    // ▶ boots the engine. It is a network fetch of the whole sample pack, so this is waited for.
    //
    // 🛑 **Waited for on the *button*, not only on the census, and the negative control is what
    // said so.** `boot` counts the engine as soon as the repl exists, which is before `warm` has
    // resolved and therefore before the editor has been handed it. The first version of this step
    // navigated away in that window — where the editor's own "the page went while I was booting"
    // guard correctly stops the engine — so the control build **passed**, because a different
    // correct path did the stopping. The button reading `stop` is what says the engine is installed
    // and the teardown is the only thing left that can release it.
    await evaluate(cdp, `document.querySelector('.btn--play')?.click(); return true;`);
    await until(
      cdp,
      `document.querySelector('.btn--play')?.getAttribute('aria-label') === 'stop'
       && globalThis.cimbaloop?.engineCensus().live === 1`,
      'an engine, installed',
      30_000,
    );
    const playing = await census();
    // The editor's own entry, read while the editor is the page. `loop editor` is the one nav entry
    // that is not always present — it needs a song to point at — so this is also the check that it
    // appears at all.
    const inSong = await evaluate(
      cdp,
      `const nav = [...document.querySelectorAll('.top__nav a')];
       const lit = nav.filter((a) => a.classList.contains('top__link--here'));
       return JSON.stringify({
         entries: nav.map((a) => a.textContent.trim()),
         lit: lit.map((a) => a.textContent.trim()),
         agree: lit.every((a) => a.getAttribute('aria-current') === 'page'),
       });`,
    );

    // …and leaving unmounts it. `/songs` is `/`, reached the way a person reaches it.
    await evaluate(cdp, `document.querySelector('.brand__home')?.click(); return true;`);
    await until(cdp, `document.querySelector('.transport') === null`, 'the editor to go');
    await sleep(400);
    const left = await census();

    /**
     * Every other page still draws something — and says which one it is.
     *
     * ❗**`here` is read from the rendered nav, not from the route**, because the defect this covers
     * was a nav that rendered perfectly on every route and marked none of them. Reported as *"there's
     * no indication what page you're on when you're on about or how it works"*, and the follow-up is
     * what makes it worth a gate: marking two entries made the unmarked routes read as *nowhere*, so
     * the property is not "about is marked" but **exactly one entry is marked, on every surface that
     * has one**. A `.top__link--here` that lost its `aria-current`, or the two drifting onto
     * different entries, is the same bug wearing a passing screenshot.
     */
    const pages = {};
    const marks = {};
    for (const [name, path] of [
      ['songs', '/'],
      ['about', '/about'],
      ['how', '/how'],
      ['a typo', '/no-such-page'],
    ]) {
      await cdp.send('Page.navigate', { url: new URL(path, url).href });
      await until(cdp, `document.querySelector('#root')?.children.length > 0`, `${name} to mount`);
      // The shelf is in this walk for its nav mark, not for a modal — it does not draw one.
      if (name !== 'songs') {
        pages[name] = await evaluate(
          cdp,
          `return (document.querySelector('.modal')?.textContent ?? '').length;`,
        );
      }
      marks[name] = await evaluate(
        cdp,
        `const nav = [...document.querySelectorAll('.top__nav a')];
         const lit = nav.filter((a) => a.classList.contains('top__link--here'));
         const said = nav.filter((a) => a.getAttribute('aria-current') === 'page');
         return JSON.stringify({
           entries: nav.map((a) => a.textContent.trim()),
           lit: lit.map((a) => a.textContent.trim()),
           // The two must land on the same entry, or one audience is being told something else.
           agree: lit.length === said.length && lit.every((a, i) => a === said[i]),
         });`,
      );
    }
    return { opened, playing, left, pages, marks, inSong };
  })();

  if (walk.opened === null) {
    no('found a song to open from the collection');
  } else {
    ok(`opened ${walk.opened} from the collection`);
    if (walk.playing?.live === 1) ok('▶ boots exactly one engine');
    else no('▶ boots exactly one engine', JSON.stringify(walk.playing));
    // 🛑 The claim this step exists for.
    if (walk.left?.live === 0) ok('leaving the song stopped it');
    else no('leaving the song left an engine running', JSON.stringify(walk.left));
    // ❗Asserts what was looked at: one boot, not zero. `live === 0` is also what a build that never
    // booted anything reports, and that build would pass the line above for the wrong reason.
    if (walk.left?.booted === 1) ok('and exactly one was ever booted');
    else no('the engine count does not describe one boot', JSON.stringify(walk.left));
    for (const [name, len] of Object.entries(walk.pages)) {
      if (len > 40) ok(`${name} renders a page`);
      else no(`${name} renders a page`, `${len} characters`);
    }

    /**
     * 🛑 **The nav says where you are, on every surface that is a place.**
     *
     * The pairs checked per route are `exactly one entry lit` and `the class and the attribute are
     * on the same entry` — the second because they are one statement to two audiences, and a mark
     * that is visible but silent passes any screenshot.
     *
     * ❗**`a typo` is the negative control and it is the reason this gate means anything.** It is not
     * a place, so nothing may be lit there; without it, a nav that lit `songs` unconditionally would
     * pass every line above.
     */
    const song = JSON.parse(walk.inSong);
    if (song.lit.length === 1 && song.lit[0] === 'loop editor' && song.agree) {
      ok(`the nav says “loop editor” while you are in one (${song.entries.length} entries)`);
    } else {
      no('the nav does not mark the editor', walk.inSong);
    }
    if (!song.entries.includes('loop editor')) no('no `loop editor` entry exists at all', walk.inSong);

    for (const [name, raw] of Object.entries(walk.marks)) {
      const m = JSON.parse(raw);
      const want = name === 'a typo' ? 0 : 1;
      if (m.lit.length !== want) {
        no(`${name}: ${m.lit.length} nav entries marked, wanted ${want}`, raw);
      } else if (!m.agree) {
        no(`${name}: --here and aria-current are on different entries`, raw);
      } else if (want === 0) {
        ok('a typo is not a place, and nothing in the nav claims it is');
      } else {
        ok(`${name} is marked in the nav (“${m.lit[0]}”)`);
      }
      // The `loop editor` entry must be gone once there is no song to point at.
      if (name !== 'a typo' && m.entries.includes('loop editor')) {
        no(`${name} offers a “loop editor” entry with nothing open`, raw);
      }
    }
  }

  /**
   * 5 · The swap — `UI-PLAN.md` §5.2, U3.
   *
   * 🛑 **The gate reads "play A, open B — no gap", and under §10 Q5 the preset picker is the path
   * that still means anything.** Reaching another song from the collection now goes *through*
   * `/songs`, which unmounts the editor and stops the engine on purpose (step 4). Auditioning a
   * preset is the one gesture left that replaces the document without leaving the page, so it is
   * where "the audio survives a swap" is either true or not.
   *
   * ❗**Four checks, and each is the control for another.** `booted` unchanged is trivially true on a
   * build where nothing swapped at all, so the address and the *song name* have to move for it to
   * mean anything; and a name that moved without a remount would be `handOver` writing into a session
   * that kept A's origin, A's section and A's undo stack, which is the shape U3 exists to delete.
   *
   * ❗**Two negative controls, both run.** Delete `key={playing.projectId}` and the name check fails —
   * the URL and the chip say B while `useSong` goes on holding A. Key the *shell's* `<Editor>` on the
   * route instead and the census check fails — the engine is torn down and never comes back, which is
   * the gap this whole arrangement is built to avoid.
   */
  console.log('\n5 · a preset swaps the song without restarting the audio');
  const swap = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('#root')?.children.length > 0`, 'the app to mount');
    const opened = await evaluate(
      cdp,
      `const a = document.querySelector('.lib__row a[href^="/s/"]');
       if (a === null) return null;
       a.click();
       return true;`,
    );
    if (opened === null) return { opened: false };
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');
    await evaluate(cdp, `document.querySelector('.btn--play')?.click(); return true;`);
    await until(
      cdp,
      `document.querySelector('.btn--play')?.getAttribute('aria-label') === 'stop'
       && globalThis.cimbaloop?.engineCensus().live === 1`,
      'an engine, installed',
      30_000,
    );
    const before = { census: await census(), path: await evaluate(cdp, `return location.pathname;`) };

    // The preset chip opens the loop panel. Any of the four does — they are one panel — and this is
    // the one somebody reaching for a preset would press.
    await evaluate(
      cdp,
      `const c = [...document.querySelectorAll('.transport__stats .chip')]
         .find((x) => x.querySelector('.chip__k')?.textContent === 'preset');
       c?.click();
       return true;`,
    );
    await until(cdp, `document.querySelector('.pick--preset') !== null`, 'the preset picker');

    /**
     * 🛑 **ON SCREEN IS NOT THE SAME AS ACCEPTING INPUT, AND THIS STEP SPENT A WHOLE AFTERNOON ON THE
     * DIFFERENCE.** The wait above proves the picker *rendered*. It renders `disabled` while the room
     * is being joined — `canEdit` is `status === 'live'`, by design (`session.ts`), and a socket takes
     * a second or two — so for that window the select exists, looks right, and `.focus()` on it is a
     * silent no-op. The ArrowDown then went nowhere and this step reported *"ArrowDown loaded
     * nothing"*, which is indistinguishable from the preset picker being broken. It was not; the
     * harness was pressing a key into a disabled control, and the app was correct throughout.
     *
     * ❗**Waiting on the engine was not enough, and that is the trap**: booting audio (samples from
     * cache) finishes *before* the join does, so every earlier check in this step passed while the
     * document was still read-only. **The precondition is the permission, not the audio.**
     *
     * ❗**A check, not a `sleep`.** "The editor becomes editable once the room is joined" is a claim
     * this harness should be making anyway — it is R4's whole premise — so the wait is reported, and a
     * timeout here says *the join never completed* rather than blaming the control it was about to
     * press. That distinction is the entire value of the line.
     */
    const editable = await reached(
      cdp,
      `document.querySelector('.pick--preset')?.disabled === false`,
      30_000,
    );

    // ❗A real ArrowDown on the focused select, not `el.value = …`. The panel's own hint promises
    // ↓/↑ walk the list, so this drives the affordance the UI advertises rather than the state
    // behind it — which is this harness's whole reason for existing.
    await evaluate(cdp, `document.querySelector('.pick--preset').focus(); return true;`);
    /**
     * ❗**Read before the key, so a failure can say what was pressed *on*.** The first version of this
     * step reported `ArrowDown loaded nothing` and nothing else, which is a sentence with no next
     * action in it: a disabled select, a select already on its last option, a focus that went
     * somewhere else and a genuinely dead `onChange` all produce it, and they are four different
     * bugs. `guards-and-tests.md`'s rule — **a check must assert what it looked at** — applies to a
     * check's *failure message* too, because the message is the only part anybody reads.
     */
    const armed = await evaluate(
      cdp,
      `const s = document.querySelector('.pick--preset');
       return {
         disabled: s.disabled,
         value: s.value,
         index: s.selectedIndex,
         options: s.options.length,
         focused: document.activeElement === s,
         active: document.activeElement?.className ?? null,
         held: document.querySelector('.shell')?.classList.contains('shell--held') ?? null,
       };`,
    );
    await key(cdp, { key: 'ArrowDown', code: 'ArrowDown' });
    let moved = false;
    for (const deadline = Date.now() + 20_000; Date.now() < deadline; ) {
      if ((await evaluate(cdp, `return location.pathname;`)) !== before.path) {
        moved = true;
        break;
      }
      await sleep(200);
    }
    // Let the remount settle before reading the census: the flip and the mount are one commit, but
    // an engine torn down by a wrongly-placed key is stopped in a cleanup that runs just after it.
    await sleep(800);
    return {
      opened: true,
      moved,
      before: before.census,
      after: await census(),
      chip: await evaluate(cdp, `return document.querySelector('.top__song')?.textContent ?? null;`),
      // ❗**The name of the preset that was chosen, read off the option that is selected**, because
      // `songFromLoop` names the song after it. Comparing the two is what gives this check teeth: a
      // build with no `key` still moves the address and still lights the preset chip, and the only
      // thing that says the document did not follow is the song name, which stays the old one.
      picked: await evaluate(
        cdp,
        `const s = document.querySelector('.pick--preset');
         return s === null ? null : { id: s.value, name: s.selectedOptions[0]?.textContent ?? null };`,
      ),
      pickerUp: await evaluate(cdp, `return document.querySelector('.pick--preset') !== null;`),
      editable,
      armed,
      // What the key actually did to the control, as against what it did to the address. A selection
      // that moved with an address that did not is `onChange` not firing or not navigating; a
      // selection that did not move is the key never reaching the select.
      landed: await evaluate(
        cdp,
        `const s = document.querySelector('.pick--preset');
         return s === null ? null : { value: s.value, index: s.selectedIndex };`,
      ),
      stillPlaying: await evaluate(
        cdp,
        `return document.querySelector('.btn--play')?.getAttribute('aria-label') === 'stop';`,
      ),
    };
  })();

  if (swap.opened !== true) {
    no('found a song to open');
  } else if (swap.editable !== true) {
    // The room never went live, so nothing below is answerable — and blaming the picker would be a
    // wrong answer rather than a missing one. See `editable` above.
    no('the room joined, so the document is editable', JSON.stringify(swap.armed));
  } else if (swap.moved !== true) {
    no(
      'the preset picker changed the address',
      `ArrowDown loaded nothing — ${JSON.stringify({ armed: swap.armed, landed: swap.landed })}`,
    );
  } else {
    ok('the editor became editable once the room was joined');
    ok('a preset moved the address to its own song');
    // 🛑 The remount delivered the new document — without the key this is still the old song's name.
    if (swap.picked?.name != null && swap.chip !== null && swap.chip.trim() === swap.picked.name.trim()) {
      ok(`the editor is holding “${swap.chip}” (preset ${swap.picked.id})`);
    } else {
      no(
        'the address moved but the document did not',
        JSON.stringify({ chip: swap.chip, picked: swap.picked }),
      );
    }
    // 🛑 The claim this step exists for: one engine, and it is the same one.
    if (swap.after?.live === 1 && swap.after?.booted === swap.before?.booted) {
      ok('the same engine played through the swap — no reboot, no gap');
    } else {
      no('the swap restarted the audio', JSON.stringify({ before: swap.before, after: swap.after }));
    }
    // The one thing a swap carries on purpose — see `Resume`. Auditioning is a run of switches.
    if (swap.pickerUp === true && swap.stillPlaying === true) ok('the picker survived it, and so did ■');
    else no('the picker or the transport did not survive the swap', JSON.stringify(swap));
  }

  /**
   * 6 · S1 and B2 — the two surfaces `CLAUDE.md` had flagged as **never opened in a browser**.
   *
   * 🛑 **They were built 2026-08-08 and verified by tests, a live HTTP probe and `npm run build`, and
   * that is exactly the combination round 6 showed cannot see an affordance that renders, looks right
   * and does nothing.** A panel is a permission surface; its failure mode is a control that draws and
   * refuses, or a heading that claims a filing the rows do not have.
   *
   * ❗**What is checkable here is the *visitor* path, and that is stated rather than implied.** The
   * owner half of S1 — the private/link toggle, the grant list, revoking somebody — needs an account,
   * and an account needs a real Google credential, which no headless run can mint. That half is a
   * human gate (`GATES.md`), and this step must not be read as covering it. What it does cover is the
   * half a pupil sees, which is also the half that ships in the classroom.
   *
   * ❗**The link sentence is asserted, not just the panel.** `Access.tsx` deliberately carries no
   * second copy of the permission matrix, so the one sentence it *does* make about a link project is
   * load-bearing prose — and prose that has never been rendered is prose nobody has read.
   */
  console.log('\n6 · the access panel and the shelf’s groups render (visitor path)');
  const admin = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('.lib__row a[href^="/s/"]') !== null`, 'the collection');
    /**
     * ❗**The groups only exist in the *everything here* view, and the default is *on this device*.**
     * `groupShelf` returns `null` without the server's per-row detail, and the device view has none —
     * deliberately, because inventing headings from absent data is how a browser-only shelf ends up
     * promising an account. So a check that read the groups off the default view read a flat list and
     * called the feature missing, which is the harness blaming the app for its own starting position
     * (the same shape as step 5's `disabled` select, one surface along).
     */
    await evaluate(
      cdp,
      `const b = [...document.querySelectorAll('.seg__b')].find(x => (x.textContent ?? '').trim() === 'everything here');
       b?.click();
       return true;`,
    );
    await until(
      cdp,
      `document.querySelector('.panel__h') !== null || document.querySelector('.lib__empty') !== null`,
      'the server view to answer',
    );
    const groups = await evaluate(
      cdp,
      `return { heads: [...document.querySelectorAll('.panel__h')].map(h => (h.textContent ?? '').trim()),
                rows: document.querySelectorAll('.lib__row').length };`,
    );
    await evaluate(cdp, `document.querySelector('.lib__row a[href^="/s/"]').click(); return true;`);
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');
    // The same barrier step 5 had to learn: the panel asks the server, so it has nothing to draw
    // until the room is joined. Waiting on the *button's existence* would be waiting on markup again.
    const joined = await reached(cdp, `document.querySelector('.room__access')?.disabled === false`, 30_000);
    await evaluate(cdp, `document.querySelector('.room__access')?.click(); return true;`);
    /**
     * 🛑 **`.acc__role`, and nothing else — the `|| includes('Share this song')` half was a blind
     * wait.** The sharing section renders from props the moment the panel mounts, so that clause was
     * satisfied *before* `useAccess` had answered: the step went on, found no role and no link
     * sentence, and reported *"the panel said what a link means"* as the failure. Both of the things
     * it then measured are drawn from the access answer, so waiting on something that is not the
     * access answer is waiting on nothing. Intermittent, and it failed for the wrong reason —
     * `docs/lessons/guards-and-tests.md`, *a harness that fails for the wrong reason is not a red
     * test, it is a blind one*.
     */
    const up = await reached(cdp, `document.querySelector('.acc__role') !== null`, 20_000);
    return {
      groups,
      joined,
      up,
      panel: await evaluate(
        cdp,
        `return {
           heads: [...document.querySelectorAll('.panel__h')].map(h => (h.textContent ?? '').trim()),
           role: document.querySelector('.acc__role')?.textContent ?? null,
           says: (document.body.textContent ?? '').includes('Anyone with this link can open this song and change the music'),
           dead: [...document.querySelectorAll('.acc__pick, .acc__who, .lib__b')].filter((c) => c.disabled === true).length,
         };`,
      ),
    };
  })();

  // B2 · the grouping is a product decision, and every role has to land somewhere or a song silently
  // leaves the shelf. One group is the right answer for an anonymous caller; zero is not.
  if (admin.groups.rows > 0 && admin.groups.heads.some((h) => /Yours|Shared with you|Everyone/.test(h))) {
    ok(`the shelf groups by role (${admin.groups.heads.join(' · ')} over ${admin.groups.rows} rows)`);
  } else {
    no('the shelf drew a role group', JSON.stringify(admin.groups));
  }

  if (admin.joined !== true) {
    no('the room joined, so the access panel has something to ask about');
  } else if (admin.up !== true) {
    no('the access panel opened', 'pressed access and no role was ever drawn — the panel never got its answer');
  } else {
    ok(`the access panel opens and knows the caller (role: ${admin.panel.role ?? 'not shown'})`);
    // ❗The sentence, not the panel. It is the only thing `Access.tsx` says about a link project, and
    // saying nothing where a person expects a rule is how the old heading grew a second matrix.
    if (admin.panel.says === true) ok('and it states what a link means, in words');
    else no('the panel said what a link means', JSON.stringify(admin.panel));
  }

  /**
   * 7 · The MIDI export, pressed — the one artefact this app makes for somebody else.
   *
   * 🛑 **A download cannot be observed from here, and pretending otherwise is the trap.** The button
   * ends in `a.click()` on an object URL; headless Chrome does not write it anywhere this harness can
   * read, and asserting "the button exists and was clicked" would be a check that passes on a build
   * where `renderMidi` returns a refusal every time. So this does two things a click alone cannot:
   * it presses the real control and reads the readout the press produces, **and** it renders the file
   * in the page and inspects the actual bytes.
   *
   * ❗**The readout is the half that proves the button is wired.** `exportMidi` writes either a
   * summary or the reason it refused into the same span, so a build where the handler never ran shows
   * nothing at all — which is exactly what a control that renders, looks right and does nothing looks
   * like, and is why this harness exists.
   *
   * ❗**The bytes are the half that proves what came out.** `MThd`, format 1, and a track count that
   * matches the header are cheap to check and impossible to fake by accident; a suite of unit tests
   * proves the encoder in node, and this proves the same code path produces a file in a browser —
   * where `Blob`, `TextEncoder` and `Uint8Array` are somebody else's implementations.
   */
  console.log('\n7 · the MIDI export produces a file, in a browser');
  const midi = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('.lib__row a[href^="/s/"]') !== null`, 'the collection');
    await evaluate(cdp, `document.querySelector('.lib__row a[href^="/s/"]').click(); return true;`);
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');
    // The song panel is behind the same chip family step 5 uses; the loop panel and the song panel
    // are one popover, and `preset` is the chip a person reaching for either would press.
    await evaluate(
      cdp,
      `const c = [...document.querySelectorAll('.transport__stats .chip')].find(x => x.querySelector('.chip__k')?.textContent === 'preset');
       c?.click();
       return true;`,
    );
    const button = await reached(
      cdp,
      `[...document.querySelectorAll('button.toggle')].some(b => (b.textContent ?? '').trim() === 'midi')`,
      15_000,
    );
    if (!button) return { button: false };

    /**
     * ❗**The download is intercepted at `URL.createObjectURL`, which is the real path rather than a
     * hook added for the test.** A `<a download>` click writes nothing this harness can read, and a
     * debug export on `window` would be production code existing only so a test can pass — the shape
     * this repo has refused elsewhere. Wrapping the browser's own function observes exactly what the
     * user's browser is handed, including the `Blob` type, and `download.ts` revokes the URL on a
     * timer so nothing here changes its lifetime.
     */
    await evaluate(
      cdp,
      `const real = URL.createObjectURL.bind(URL);
       globalThis.__grabbed = null;
       URL.createObjectURL = (blob) => { globalThis.__grabbed = blob; return real(blob); };
       return true;`,
    );
    await evaluate(
      cdp,
      `[...document.querySelectorAll('button.toggle')].find(b => (b.textContent ?? '').trim() === 'midi').click();
       return true;`,
    );
    const said = await reached(cdp, `[...document.querySelectorAll('.readout')].some(r => /notes over/.test(r.textContent ?? ''))`, 10_000);
    return {
      button: true,
      said,
      readout: await evaluate(
        cdp,
        `return [...document.querySelectorAll('.readout')].map(r => (r.textContent ?? '').trim()).join(' | ');`,
      ),
      file: await evaluate(
        cdp,
        `const blob = globalThis.__grabbed;
         if (blob === null || blob === undefined) return null;
         const buf = new Uint8Array(await blob.arrayBuffer());
         const chunks = [];
         let at = 14;
         while (at + 8 <= buf.length) {
           const id = String.fromCharCode(buf[at], buf[at+1], buf[at+2], buf[at+3]);
           const len = (buf[at+4] << 24) | (buf[at+5] << 16) | (buf[at+6] << 8) | buf[at+7];
           chunks.push(id);
           at += 8 + len;
         }
         return {
           type: blob.type,
           size: buf.length,
           magic: String.fromCharCode(buf[0], buf[1], buf[2], buf[3]),
           format: (buf[8] << 8) | buf[9],
           declared: (buf[10] << 8) | buf[11],
           found: chunks.length,
           allMTrk: chunks.every((c) => c === 'MTrk'),
           landed: at === buf.length,
         };`,
      ),
    };
  })();

  if (midi.button !== true) {
    no('the song panel offers a midi export', 'no button labelled midi');
  } else if (midi.said !== true) {
    // ❗Prints the readout, because "the export refused" and "the handler never ran" are different
    // bugs and the readout is the only thing that tells them apart. See step 5 on failure messages.
    no('pressing midi exported something', `the readout says: ${midi.readout}`);
  } else {
    ok(`the midi button exports — ${midi.readout}`);

    // 🛑 What actually came out. Unit tests prove the encoder in node; this proves the same path
    // produces a file in a browser, where Blob, TextEncoder and Uint8Array are other implementations.
    const f = midi.file;
    if (f === null) {
      no('the export handed the browser a file', 'no Blob reached URL.createObjectURL');
    } else if (f.magic !== 'MThd' || f.format !== 1) {
      no('the file is a format-1 Standard MIDI File', JSON.stringify(f));
    } else if (f.declared !== f.found || f.allMTrk !== true || f.landed !== true) {
      // A track count that lies, or a chunk length that does not land exactly on the end, is a file
      // a DAW either truncates or refuses — and neither shows up until somebody opens it.
      no('every chunk is an MTrk whose length lands on the end of the file', JSON.stringify(f));
    } else {
      ok(`and it is a real .mid — ${f.size} bytes, ${f.found} chunks, ${f.type}`);
    }
  }

  /**
   * ── 8 · *keep my work* — B3's resume code, in a real browser ──────────────
   *
   * ❗**The one thing no vitest file can say about this feature.** `resume.test.ts` proves the
   * codec, `access.test.ts` proves the relay hands ownership to a resumed actor, and neither of them
   * renders a control — which is the gap this script exists for: round 6 found two affordances that
   * rendered, looked right and did nothing, invisible to every passing test.
   *
   * ❗**Two ways in, and it takes whichever this deployment has.** With no sign-in configured
   * (S9's classroom) the control is in the header; with sign-in configured it is inside the sign-in
   * panel under a divider. A step that only knew one would pass against a dev relay and cover
   * nothing on the box a school is actually given.
   *
   * ❗**Proved against the relay, not against the markup.** Showing a code is easy; the claim is
   * that the code *is an identity the server accepts*, so this takes the secret the app stored and
   * asks `/api/me` with it, exactly as the app's own doors do.
   */
  console.log('\n8 · keeping your work — a code, and a relay that accepts it');

  const keep = await (async () => {
    const relay = relayAddress();
    const opened = await evaluate(
      cdp,
      `const b = document.querySelector('.keep__open') ?? document.querySelector('.account__in');
       if (b === null) return null;
       b.click();
       return b.className;`,
    );
    if (opened === null) return { opened: null };
    const panel = await reached(cdp, `document.querySelector('.keep') !== null`, 15_000);
    if (panel !== true) return { opened, panel };
    const warned = await evaluate(
      cdp,
      `return (document.querySelector('.keep__warn')?.textContent ?? '').trim();`,
    );
    await evaluate(cdp, `document.querySelector('.keep__get').click(); return true;`);
    const shown = await reached(cdp, `document.querySelector('.keep__code') !== null`, 10_000);
    const code = await evaluate(
      cdp,
      `return (document.querySelector('.keep__code')?.textContent ?? '').trim();`,
    );
    const said =
      relay === null
        ? null
        : await evaluate(
            cdp,
            `const key = Object.keys(sessionStorage).find(k => k.startsWith('cimbaloop.resume.'));
             const secret = key === undefined ? null : sessionStorage.getItem(key);
             if (secret === null) return { secret: null };
             const r = await fetch(${JSON.stringify(relay)} + '/api/me', {
               headers: { 'x-cimbaloop-actor': secret },
             });
             const body = await r.json();
             return { secret, status: r.status, actorId: body.actorId ?? null };`,
          );
    return { opened, panel, warned, shown, code, said };
  })();

  if (keep.opened === null) {
    no('there is a way to keep your work', 'neither .keep__open nor .account__in is in the header');
  } else if (keep.panel !== true) {
    no('the keep panel opens', `pressed ${keep.opened} and .keep never appeared`);
  } else {
    ok(
      `the keep panel opens (via ${keep.opened.includes('keep__open') ? 'the header control' : 'the sign-in panel'})`,
    );

    // ❗**The sentence, not the panel** — the same check the access panel gets. Ownership is
    // claimed at creation and never afterwards, so a panel that does not say so invites somebody to
    // take a code at the end of the lesson and believe their work is now safe. It is not.
    if (/before/i.test(keep.warned ?? '')) ok('and it says a code has to come before the song');
    else no('the panel says when a song gets its owner', JSON.stringify(keep.warned));

    if (keep.shown !== true) {
      no('pressing "give me a code" shows a code', 'no .keep__code appeared');
    } else if (!/^[0-9A-HJKMNP-TV-Z]{4}(-[0-9A-HJKMNP-TV-Z]{4}){3}$/.test(keep.code)) {
      // A code somebody cannot read off the screen is not a code. Crockford's alphabet is the point:
      // no I, L, O or U, so the three confusions that happen on paper cannot be written down.
      no('the code is sixteen readable characters in four groups', JSON.stringify(keep.code));
    } else {
      ok(`it shows a code — ${keep.code}`);
      const said = keep.said;
      if (said === null) {
        console.log('  (no relay configured for this build, so the code was not offered to one)');
      } else if (said.secret === null) {
        no('the code was stored for this sitting', 'nothing under cimbaloop.resume.*');
      } else if (
        said.status !== 200 ||
        typeof said.actorId !== 'string' ||
        !/^r[0-9a-f]{16}$/.test(said.actorId)
      ) {
        // 🛑 The whole feature in one assertion: the relay must derive a *resumed* actor from it.
        // An `a…` here means the credential reached the server as an anonymous secret — which owns
        // nothing, silently, exactly as it did before B3.
        no('the relay accepts the code as a resumed actor', JSON.stringify(said));
      } else {
        ok(`and the relay knows it — ${said.actorId}, a credential that can come back`);
      }
    }
  }

  /**
   * 9 · The dice, pressed — `SCHOOL.md` §2's *surprise me*.
   *
   * 🛑 **This is precisely the affordance class round 6 found twice: renders, looks right, does
   * nothing.** It is a button in a panel header wired through four files — `menus.tsx` →
   * `Grid.tsx` → `Editor.tsx` → a command — and every one of those hops is a place a prop can be
   * dropped with the compiler satisfied. 2 354 tests prove `diceRow` and prove the command; none of
   * them presses the button.
   *
   * ❗**The measure is the cells, not the click.** A press that opened nothing, a handler that ran
   * and was refused by the authority, and a roll that landed on the pattern that was already there
   * all look identical from the button's side. So this reads the row's lit steps before and after
   * and requires them to differ — and it presses **up to four times**, because a row can
   * legitimately roll the same rhythm twice and a single-press assertion would flake at exactly the
   * rate the generator repeats itself.
   *
   * ❗**The panel must stay open**, and that is a claim about the feature rather than about the
   * harness: `clear` and `delete` close because you are done with the track, and this one is meant
   * to be pressed again. If it closed, the second press below would find nothing — so the retry
   * *is* the check.
   */
  console.log('\n9 · the dice rolls new steps, in a browser');
  const dice = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('.lib__row a[href^="/s/"]') !== null`, 'the collection');
    await evaluate(cdp, `document.querySelector('.lib__row a[href^="/s/"]').click(); return true;`);
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');
    /**
     * The same barrier steps 5–7 need, and for the same reason: a document that is still read-only
     * refuses the command, and blaming the button for that would be a wrong answer rather than a
     * missing one.
     *
     * ❗**The barrier lives in a panel, so the panel has to be open to read it.** `.pick--preset` is
     * inside the song panel, not on the page — the first version of this step waited for it without
     * opening anything and timed out after thirty seconds reporting *the room never joined*, which
     * was false. A barrier you cannot see is not a barrier; it is `docs/lessons/guards-and-tests.md`'s
     * *satisfied by something else on the page*, arriving from the other end.
     */
    await evaluate(
      cdp,
      `const c = [...document.querySelectorAll('.transport__stats .chip')].find(x => x.querySelector('.chip__k')?.textContent === 'preset');
       c?.click();
       return true;`,
    );
    const editable = await reached(cdp, `document.querySelector('.pick--preset')?.disabled === false`, 30_000);
    if (!editable) return { editable: false };

    // The track panel is behind the row's `gain` chip — the same popover the `⋯` opens. One `menu`
    // holds whichever panel is up, so this replaces the song panel rather than stacking on it.
    await evaluate(
      cdp,
      `const c = [...document.querySelectorAll('.row .chip')].find(x => x.querySelector('.chip__k')?.textContent === 'gain');
       c?.click();
       return true;`,
    );
    const opened = await reached(
      cdp,
      `document.querySelector('.pop__act[aria-label="roll the steps"]') !== null`,
      10_000,
    );
    if (!opened) return { editable, opened: false };

    const read = `return [...document.querySelectorAll('.row')[0].querySelectorAll('.cell')].map(c => c.classList.contains('cell--on') ? 1 : 0).join('');`;
    const before = await evaluate(cdp, read);
    let after = before;
    let presses = 0;
    let stillOpen = true;
    for (let i = 0; i < 4 && after === before; i++) {
      stillOpen = await evaluate(
        cdp,
        `const b = document.querySelector('.pop__act[aria-label="roll the steps"]');
         if (b === null) return false;
         b.click();
         return true;`,
      );
      if (!stillOpen) break;
      presses++;
      after = await evaluate(cdp, read);
    }
    return { editable, opened: true, before, after, presses, stillOpen };
  })();

  if (dice.editable !== true) {
    no('the room joined, so the document is editable');
  } else if (dice.opened !== true) {
    no('the track panel offers a dice', 'no .pop__act[aria-label="roll the steps"] after opening the panel');
  } else if (dice.stillOpen !== true) {
    // Not a nicety: the point of the button is pressing it again.
    no('the panel survives a roll', `it was gone after ${dice.presses} press(es)`);
  } else if (dice.before === dice.after) {
    no(
      'pressing the dice changes the steps',
      `${dice.presses} presses and the row is still ${dice.before} — a control that renders and does nothing`,
    );
  } else {
    ok(`the dice rolls the steps — ${dice.before} → ${dice.after} in ${dice.presses} press(es)`);
    ok('and the panel is still open, so it can be pressed again');
  }


  /**
   * 10 · The audio export — `docs/AUDIO-EXPORT.md`, in a browser.
   *
   * 🛑 **This is the only place the `.wav` is ever produced by this repository.** `wav.test.ts`
   * asserts the *order* — hush, render, recover, unhush — with a call log, and says so plainly:
   * there is no `AudioContext` in vitest, so nothing there can know whether a file comes out. Spike
   * E proved the renderer works against the engine; this proves the button in the app reaches it.
   *
   * ❗**The blob is intercepted at `URL.createObjectURL`, exactly as step 7 does**, and for the same
   * reason: it is the path the user's browser actually takes, and `renderPatternAudio` hands its
   * anchor a URL from that function. A `<a download>` click writes nothing this harness can read.
   *
   * ❗**The header is parsed, not glanced at.** `RIFF`/`WAVE` is satisfied by 44 bytes of header
   * over no audio at all — which is precisely what a render of an empty arrangement would produce —
   * so this reads `byteRate` out of the fmt chunk and checks that the payload is long enough to be
   * *seconds* of sound rather than a container. A stub file passes the first check and fails this.
   *
   * ❗**Recovery is NOT asserted here, and that is deliberate rather than an omission.** Whether the
   * engine comes back after `renderPatternAudio` closes its context is a level measurement — every
   * state flag reads healthy either way — and it is Spike E's job (`spikes/e-render/probe.mjs`,
   * `strudel-engine.md`). Claiming it here off a button that merely re-enabled would be the exact
   * confident wrong answer that lesson is about.
   */
  console.log('\n10 · the audio export writes a real .wav, in a browser');
  const wav = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('.lib__row a[href^="/s/"]') !== null`, 'the collection');
    await evaluate(cdp, `document.querySelector('.lib__row a[href^="/s/"]').click(); return true;`);
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');
    await evaluate(
      cdp,
      `const c = [...document.querySelectorAll('.transport__stats .chip')].find(x => x.querySelector('.chip__k')?.textContent === 'preset');
       c?.click();
       return true;`,
    );
    const button = await reached(
      cdp,
      `[...document.querySelectorAll('button.toggle')].some(b => (b.textContent ?? '').trim() === 'wav')`,
      15_000,
    );
    if (!button) return { button: false };

    await evaluate(
      cdp,
      `const real = URL.createObjectURL.bind(URL);
       globalThis.__wav = null;
       URL.createObjectURL = (blob) => { globalThis.__wav = blob; return real(blob); };
       return true;`,
    );
    await evaluate(
      cdp,
      `[...document.querySelectorAll('button.toggle')].find(b => (b.textContent ?? '').trim() === 'wav').click();
       return true;`,
    );
    // Generous: this boots the engine if the page has not, renders, and then re-fetches the sample
    // pack over the network on the way back up.
    const said = await reached(
      cdp,
      // ❗`[0-9]` rather than `\d`, and it is not a style choice: this string is a **template
      // literal**, where an unknown escape is simply dropped — `\d` becomes `d`, so the pattern
      // silently became `/of audio, d+ bars/` and the step timed out reporting "the export says
      // what it wrote" as the failure while the readout beside it said `0:02 of audio, 1 bars`.
      `[...document.querySelectorAll('.readout')].some(r => /of audio, [0-9]+ bars/.test(r.textContent ?? ''))`,
      90_000,
    );
    return {
      button: true,
      said,
      readout: await evaluate(
        cdp,
        `return [...document.querySelectorAll('.readout')].map(r => (r.textContent ?? '').trim()).join(' | ');`,
      ),
      file: await evaluate(
        cdp,
        `const blob = globalThis.__wav;
         if (blob === null || blob === undefined) return null;
         const head = new DataView(await blob.slice(0, 44).arrayBuffer());
         const tag = (at) => String.fromCharCode(head.getUint8(at), head.getUint8(at + 1), head.getUint8(at + 2), head.getUint8(at + 3));
         return {
           size: blob.size,
           type: blob.type,
           riff: tag(0),
           wave: tag(8),
           channels: head.getUint16(22, true),
           sampleRate: head.getUint32(24, true),
           byteRate: head.getUint32(28, true),
           bits: head.getUint16(34, true),
         };`,
      ),
    };
  })();

  if (wav.button !== true) {
    no('the song panel offers a wav export', 'no button.toggle reading "wav"');
  } else if (wav.said !== true) {
    no('the export says what it wrote', `readouts were: ${wav.readout}`);
  } else if (wav.file === null) {
    no('a blob reached the browser', 'URL.createObjectURL was never called — a control that renders and does nothing');
  } else if (wav.file.riff !== 'RIFF' || wav.file.wave !== 'WAVE') {
    no('the file is a WAV', `header read "${wav.file.riff}"/"${wav.file.wave}"`);
  } else if (wav.file.byteRate <= 0) {
    no('the header declares a byte rate', JSON.stringify(wav.file));
  } else {
    const seconds = (wav.file.size - 44) / wav.file.byteRate;
    ok(
      `the wav export writes ${wav.file.size} bytes — ${wav.file.channels}ch ${wav.file.bits}-bit ` +
        `${wav.file.sampleRate} Hz, ${seconds.toFixed(2)}s`,
    );
    // A header over silence is 44 bytes and a fraction of a second of anything is a stub. One
    // second is well under any real arrangement and well over anything accidental.
    if (seconds >= 1) ok('and it is seconds of audio rather than a container');
    else no('the wav holds real audio', `only ${seconds.toFixed(3)}s of payload — that is a stub`);
  }

  /**
   * 11 · The per-section mix override — D31, `docs/MIX.md`.
   *
   * 🛑 **The claim this step exists for is that one value now lives in two places, and the control
   * knows which.** The panel draws the *effective* row, so once a field is overridden here a slider
   * that still wrote the track would move on screen and change nothing you can hear — `MIX.md` §3's
   * whole argument, and the reason shape C was chosen. No vitest file can see it: `Editor.tsx`'s
   * routing is a closure over the section on screen, and mounting `App` needs Strudel.
   *
   * ❗**The measure is the readout in the other section, not the chip.** A lit chip proves a command
   * was accepted; it does not prove the merge reaches the screen, and those are different bugs one
   * file apart. So this reads `gain` in section A, overrides it, drives the slider with **real arrow
   * keys** — `el.value = x` does not drive a React input, which is this file's founding rule — and
   * then reads `gain` in section B and requires it to be what it was.
   *
   * ❗**A second section is created rather than assumed**, because the chip is deliberately absent
   * in a one-section song: with one section, *here* and *everywhere* are the same place. Its absence
   * there is the feature, so this asserts that too.
   */
  console.log('\n11 · a track sounds different in one section, in a browser');
  const over = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('.lib__row a[href^="/s/"]') !== null`, 'the collection');
    await evaluate(cdp, `document.querySelector('.lib__row a[href^="/s/"]').click(); return true;`);
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');
    // The same join barrier steps 5–9 need, read where it lives — inside the song panel.
    await evaluate(
      cdp,
      `const c = [...document.querySelectorAll('.transport__stats .chip')].find(x => x.querySelector('.chip__k')?.textContent === 'preset');
       c?.click();
       return true;`,
    );
    if (!(await reached(cdp, `document.querySelector('.pick--preset')?.disabled === false`, 30_000))) {
      return { editable: false };
    }
    await key(cdp, { key: 'Escape' });

    /** Open the track panel on the first row, via its `gain` chip. */
    const openTrack = async () => {
      await evaluate(
        cdp,
        `const c = [...document.querySelectorAll('.row .chip')].find(x => x.querySelector('.chip__k')?.textContent === 'gain');
         c?.click();
         return true;`,
      );
      return reached(cdp, `document.querySelector('.pop__field') !== null`, 10_000);
    };
    /** The `gain` field's readout, as the panel prints it. */
    const readGain = `return [...document.querySelectorAll('.pop__field')]
        .find(f => f.querySelector('.pop__word')?.textContent === 'gain')
        ?.querySelector('.readout')?.textContent ?? null;`;

    // With one section there is no "here" to mean anything, and the chip must not be offered.
    const sections = await evaluate(cdp, `return document.querySelectorAll('.sec').length;`);
    let aloneHasChip = null;
    if (sections === 1) {
      if (!(await openTrack())) return { editable: true, opened: false };
      aloneHasChip = await evaluate(cdp, `return document.querySelector('.pop__here') !== null;`);
      await key(cdp, { key: 'Escape' });
    }
    // A second section, so there is an elsewhere for the override not to reach.
    if (sections < 2) {
      await evaluate(cdp, `document.querySelector('.arr__add')?.click(); return true;`);
      if (!(await reached(cdp, `document.querySelectorAll('.sec').length > 1`, 10_000))) {
        return { editable: true, grew: false };
      }
    }
    /**
     * Select one section of the strip.
     *
     * 🛑 **`.click()` does not select a section**, and this step's first run reported the feature
     * broken because of it: `SectionChip` selects on `onPointerDown`, which a scripted click never
     * fires, so both halves of the comparison below read the *same* section and the override
     * looked like it had leaked. Focusing the name input is a path a real keyboard takes — the
     * chip carries `onFocus={onSelect}` for exactly that — and the result is checked rather than
     * assumed, because a selection that silently does not happen is what produced the wrong answer.
     */
    const select = async (i) => {
      await evaluate(cdp, `document.querySelectorAll('.sec')[${i}]?.querySelector('.sec__name')?.focus(); return true;`);
      return reached(cdp, `document.querySelectorAll('.sec')[${i}]?.classList.contains('sec--sel') === true`, 5_000);
    };

    // Back to the first section, which is the one this overrides.
    if (!(await select(0))) return { editable: true, selected: false };
    if (!(await openTrack())) return { editable: true, opened: false };

    const chip = `[...document.querySelectorAll('.pop__field')]
        .find(f => f.querySelector('.pop__word')?.textContent === 'gain')
        ?.querySelector('.pop__here')`;
    const offered = await evaluate(cdp, `return ${chip} !== null;`);
    if (offered !== true) return { editable: true, opened: true, aloneHasChip, offered: false };

    /**
     * ❗**The layout, measured rather than looked at.** Widening the label track is the kind of
     * change this panel has already been broken by twice: `.pop` sets `overflow-y: auto`, so CSS
     * computes `overflow-x: auto` too and anything that will not shrink arrives as a **horizontal
     * scrollbar on the whole panel** — invisible in one column, and the way the two-column layout
     * reported itself the first time. And a chip that overflows the label cell is clipped rather
     * than wrapped, which looks like nothing at all.
     */
    const layout = await evaluate(
      cdp,
      `const pop = document.querySelector('.pop');
       const chips = [...document.querySelectorAll('.pop__here')];
       return {
         sideways: pop.scrollWidth - pop.clientWidth,
         chips: chips.length,
         clipped: chips.filter((c) => {
           const box = c.getBoundingClientRect();
           const cell = c.parentElement.getBoundingClientRect();
           return box.right > cell.right + 0.5 || box.left < cell.left - 0.5;
         }).length,
       };`,
    );

    const before = await evaluate(cdp, readGain);
    await evaluate(cdp, `${chip}.click(); return true;`);
    const lit = await reached(cdp, `${chip}?.classList.contains('pop__here--on') === true`, 5_000);

    // ❗Real key events into the focused slider. A range input is one of the few controls a keyboard
    // drives natively, which is what lets this move a value without poking `el.value`.
    await evaluate(
      cdp,
      `[...document.querySelectorAll('.pop__field')]
         .find(f => f.querySelector('.pop__word')?.textContent === 'gain')
         ?.querySelector('.slider')?.focus();
       return true;`,
    );
    for (let i = 0; i < 6; i++) await key(cdp, { key: 'ArrowLeft' });
    const moved = await evaluate(cdp, readGain);
    await key(cdp, { key: 'Escape' });

    // The other section, opened the same way.
    if (!(await select(1))) return { editable: true, selected: false };
    if (!(await openTrack())) return { editable: true, opened: false };
    const elsewhere = await evaluate(cdp, readGain);
    const elseLit = await evaluate(cdp, `return ${chip}?.classList.contains('pop__here--on') === true;`);
    return { editable: true, opened: true, aloneHasChip, offered: true, lit, before, moved, elsewhere, elseLit, layout };
  })();

  if (over.editable !== true) {
    no('the room joined, so the document is editable');
  } else if (over.grew === false) {
    no('a second section can be added', '+ section did not produce one');
  } else if (over.selected === false) {
    no('a section can be selected from the strip', 'the chip never took .sec--sel');
  } else if (over.opened !== true) {
    no('the track panel opens', 'no .pop__field after clicking the gain chip');
  } else if (over.offered !== true) {
    no('a mix field offers the here chip', 'no .pop__here in the gain field of a two-section song');
  } else if (over.lit !== true) {
    no('pressing here claims the value', 'the chip never took .pop__here--on — the command was refused or never sent');
  } else if (over.moved === over.before) {
    no('the slider moves the overridden value', `six ArrowLefts and gain is still ${over.before}`);
  } else if (over.elsewhere !== over.before) {
    // The failure this whole step is for: the override leaked out of the section that owns it.
    no(
      'the other section keeps the track’s value',
      `it was ${over.before}, the override set ${over.moved}, and the other section now reads ${over.elsewhere}`,
    );
  } else if (over.elseLit !== false) {
    no('the chip is unlit in the section that did not claim it', 'the mark is not per-section');
  } else {
    ok(`gain is ${over.moved} in one section and ${over.before} in the other`);
    ok('and the here chip is lit only in the section that claimed it');
  }
  if (over.layout !== undefined) {
    if (over.layout.sideways > 1) {
      no('the track panel does not scroll sideways', `${over.layout.sideways}px of overflow with the wider label column`);
    } else {
      ok(`the wider label column costs no sideways scroll (${over.layout.chips} chips drawn)`);
    }
    if (over.layout.clipped > 0) no('every here chip fits its label cell', `${over.layout.clipped} clipped`);
    else ok('and every chip fits inside its label cell');
  }
  if (over.aloneHasChip === true) {
    no('a one-section song offers no here chip', 'the chip was drawn where here and everywhere are the same place');
  } else if (over.aloneHasChip === false) {
    ok('a one-section song offers no here chip, because there is no elsewhere');
  }

  /**
   * 12 · The slip roster — B4, `docs/TEACHER.md` §6.
   *
   * 🛑 **Every other check on this feature is a pure function.** `resume.test.ts` proves `toCode`
   * round-trips and `teacher.test.ts` proves the relay's half; neither can see whether `/roster`
   * *renders*, and no vitest file in this repo mounts `App`. The class of bug this step exists for
   * is the one round 6 found twice: an affordance that renders, looks right and does nothing.
   *
   * ❗**It reads the CODES, not the count of `<li>`s.** Thirty empty slips is exactly what a broken
   * `toCode` produces — `Roster` filters `null` out, so a codec that failed would render a shorter
   * sheet of blanks rather than throw. So the shape is matched, and the codes are checked to be
   * **distinct**: a `useMemo` returning one value thirty times is a plausible way to get this wrong
   * and would hand a whole class the same credential.
   *
   * ❗**Changing the size mints a fresh sheet**, which is asserted because the alternative — keeping
   * the first N — would quietly give two classes the same twenty codes. The control is that the new
   * sheet shares no code with the old one.
   */
  console.log('\n12 · the slip roster prints real, distinct codes');
  const roster = await (async () => {
    await cdp.send('Page.navigate', { url: new URL('/roster', url).href });
    const there = await reached(cdp, `document.querySelector('.slip__code') !== null`, 15_000);
    if (!there) return { there: false };
    const read = `[...document.querySelectorAll('.slip__code')].map(e => (e.textContent ?? '').trim())`;
    const first = await evaluate(cdp, `return ${read};`);
    // A different size is a different sheet — the select is a real control, so it gets a real change.
    await evaluate(
      cdp,
      `const s = document.querySelector('.roster__pick');
       s.value = '10';
       s.dispatchEvent(new Event('change', { bubbles: true }));
       return true;`,
    );
    await until(cdp, `document.querySelectorAll('.slip__code').length === 10`, 'the smaller sheet');
    const second = await evaluate(cdp, `return ${read};`);
    return { there: true, first, second };
  })();

  if (roster.there !== true) {
    no('/roster renders a sheet of slips', 'no .slip__code ever appeared');
  } else {
    const shape = /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/;
    const bad = roster.first.filter((c) => !shape.test(c));
    if (roster.first.length !== 30) no('the default sheet holds thirty slips', `${roster.first.length} drawn`);
    else if (bad.length > 0)
      no('every slip carries a code', `${bad.length} did not read as one, e.g. ${JSON.stringify(bad[0])}`);
    else if (new Set(roster.first).size !== roster.first.length) {
      no('the codes are distinct', 'a repeat would hand two people the same credential');
    } else {
      ok(`thirty distinct codes, e.g. ${roster.first[0]}`);
      const shared = roster.second.filter((c) => roster.first.includes(c));
      if (roster.second.length !== 10) no('changing the size redraws the sheet', `${roster.second.length} slips`);
      else if (shared.length > 0) no('a resized sheet is a NEW sheet', `${shared.length} codes carried over`);
      else ok('and asking for ten mints ten new ones rather than keeping the first ten');
    }
  }
  /**
   * 🛑 **A shelf row's writing controls, against what the relay will actually allow.**
   *
   * `rename` and `delete` were drawn on every row of every group for every role until 2026-08-28,
   * because `GET /api/shelf` sent the role and no `can` — so `Library.tsx` had nothing to gate on.
   * The commonest row on the live site is a `custodian` on a song somebody has edited, and
   * `custodian.delete` is narrowed by whether the project has ever been edited, so the commonest
   * press there is spent the app's only confirmation and was then answered `403`.
   *
   * ❗**Both directions, on ONE song, in one run** — a disabled delete is also what a shelf that
   * refuses everybody everything looks like. The same row is read before and after an edit, so the
   * measure is the *flip*: the control it draws changes because the song changed, which is a fact no
   * vitest file can see (`can` crosses a route, an adapter and a component to get here).
   */
  console.log('\n13 · the shelf offers delete only where the relay would allow it');
  const shelf = await (async () => {
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('.page') !== null`, 'the collection');
    /**
     * 🛑 **Put the slip down first, and press the real control to do it.** Step 8 took a resume
     * code, so this browser is a *durable* actor — and ownership is claimed at creation (D27), so
     * every song made from here on is **owned**, and an owner may delete their own song however
     * edited it is. The narrowing under test is `custodian`'s, which only exists on a song nobody
     * owns; without this the step measures the owner row and reports the feature broken. `.keep__drop`
     * is `stopResume` — the button the panel offers for exactly this — rather than reaching into
     * storage, which would be the harness inventing a state instead of reaching one.
     */
    await evaluate(
      cdp,
      `(document.querySelector('.keep__open') ?? document.querySelector('.account__in'))?.click();
       return true;`,
    );
    if (await reached(cdp, `document.querySelector('.keep__drop') !== null`, 10_000)) {
      await evaluate(cdp, `document.querySelector('.keep__drop').click(); return true;`);
      await reached(cdp, `document.querySelector('.keep__get') !== null`, 10_000);
    }
    await key(cdp, { key: 'Escape' });
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('.page') !== null`, 'the collection');
    const pressed = await evaluate(
      cdp,
      `const b = [...document.querySelectorAll('button')].find((x) => /new song/i.test(x.textContent ?? ''));
       if (b === undefined) return false;
       b.click();
       return true;`,
    );
    if (pressed !== true) return { made: false };
    await until(cdp, `location.pathname.startsWith('/s/')`, 'the new song to open', 20_000);
    const id = await evaluate(cdp, `return location.pathname.split('/')[2] ?? null;`);
    if (id === null) return { made: false };

    /** Open this song's row menu on the shelf and read what it offers. */
    const rowMenu = async () => {
      await cdp.send('Page.navigate', { url });
      const there = await reached(cdp, `document.querySelector('a[href="/s/${id}"]') !== null`, 15_000);
      if (!there) return null;
      await evaluate(
        cdp,
        `const row = document.querySelector('a[href="/s/${id}"]').closest('.lib__row');
         [...row.querySelectorAll('button')].find(b => (b.textContent ?? '').includes('\u22ef'))?.click();
         return true;`,
      );
      if (!(await reached(cdp, `document.querySelector('.lib__menu') !== null`, 10_000))) return null;
      return evaluate(
        cdp,
        `const menu = document.querySelector('.lib__menu');
         const del = menu.querySelector('.lib__b--bad');
         const ren = [...menu.querySelectorAll('button')].find(b => (b.textContent ?? '').trim() === 'rename');
         return {
           delDisabled: del?.disabled ?? null,
           delTitle: del?.title ?? null,
           renDisabled: ren?.disabled ?? null,
         };`,
      );
    };

    const fresh = await rowMenu();
    if (fresh === null) return { made: true, read: false };

    // Now edit it — one section added is one command, and one command is what `edited` counts.
    await evaluate(cdp, `document.querySelector('a[href="/s/${id}"]').click(); return true;`);
    await until(cdp, `document.querySelector('.transport') !== null`, 'the editor');
    /**
     * 🛑 **The same join barrier steps 5–9 need, and it is not optional here either.** Until the ack
     * arrives `canEdit` is false, the arrangement strip is `inert`, and `+ section` does nothing —
     * so a step that pressed straight away would report *"edited the song"* as the failure and blame
     * the feature for the harness being early.
     */
    await evaluate(
      cdp,
      `const c = [...document.querySelectorAll('.transport__stats .chip')].find(x => x.querySelector('.chip__k')?.textContent === 'preset');
       c?.click();
       return true;`,
    );
    if (!(await reached(cdp, `document.querySelector('.pick--preset')?.disabled === false`, 30_000))) {
      return { made: true, read: true, fresh, joined: false };
    }
    await key(cdp, { key: 'Escape' });
    const sections = await evaluate(cdp, `return document.querySelectorAll('.sec').length;`);
    await evaluate(cdp, `document.querySelector('.arr__add')?.click(); return true;`);
    const grew = await reached(cdp, `document.querySelectorAll('.sec').length > ${sections}`, 15_000);
    if (!grew) return { made: true, read: true, fresh, edited: false };

    const worked = await rowMenu();
    return { made: true, read: true, fresh, edited: true, worked };
  })();

  if (shelf.made !== true) no('made a song to read the shelf against');
  else if (shelf.read !== true) no('opened the row menu on the shelf');
  else if (shelf.joined === false) no('the room never went live, so nothing here is about the shelf');
  else if (shelf.edited !== true) no('edited the song, so the relay would narrow the delete');
  else if (shelf.worked === null) no('re-opened the row menu after the edit');
  else if (shelf.fresh.delDisabled !== false) {
    no('a song nobody has touched offers delete', `disabled=${shelf.fresh.delDisabled}`);
  } else {
    ok('a fresh song offers delete');
    if (shelf.worked.delDisabled !== true) {
      no('the same row refuses delete once the song is edited', `disabled=${shelf.worked.delDisabled}`);
    } else if (!/cannot delete/i.test(shelf.worked.delTitle ?? '')) {
      no('the refused control says so in words', JSON.stringify(shelf.worked.delTitle));
    } else {
      ok('and once it has been edited the same row refuses it, in words');
    }
    // ❗`rename` is the other door and it is `write`, which a custodian keeps — so it must NOT flip.
    // Without this the step passes for a client that disables the whole menu after any edit.
    if (shelf.worked.renDisabled === false) ok('rename is untouched, because write is a different permission');
    else no('rename was disabled too, so this is a blanket rather than an answer', `disabled=${shelf.worked.renDisabled}`);
  }

  console.log(`\n${passed} passed, ${failed} failed`);
  cdp.close();
  cleanup();
  process.exit(failed === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(`\n\x1b[31msmoke failed to run:\x1b[0m ${e.message}`);
  process.exit(2);
});
