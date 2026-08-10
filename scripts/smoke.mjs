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
 *   node scripts/smoke.mjs http://localhost:5188  # against a server you already have up
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, existsSync } from 'node:fs';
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
    if (await evaluate(cdp, `return ${expression};`)) return;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(150);
  }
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

  const cleanup = () => {
    try { browser.kill(); } catch {}
    if (vite !== null) { try { vite.kill(); } catch {} }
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

  console.log('\n2 · the shelf takes the keyboard');
  // The shelf is open at `/`. Find its "new song" button by its text, the way a person finds it.
  const pressed = await evaluate(
    cdp,
    `const b = [...document.querySelectorAll('button')].find((x) => /new song/i.test(x.textContent ?? ''));
     if (b === undefined) return false;
     b.click();
     return true;`,
  );
  if (pressed !== true) {
    no('found the "new song" button');
  } else {
    ok('found and pressed "new song"');
    await until(cdp, `document.querySelector('.modal input[type="text"], .modal input:not([type])') !== null`, 'a naming field');

    const before = await evaluate(cdp, `return document.querySelectorAll('.modal li, .modal tr').length;`);
    await evaluate(
      cdp,
      `const i = document.querySelector('.modal input[type="text"], .modal input:not([type])'); i.focus(); return true;`,
    );
    // ❗**A fresh name every run, and the reason is a false red this harness produced.** The shelf
    // refuses a name already taken (`canName = wanted !== '' && !clash`), so a fixed name commits on
    // the first run and silently no-ops on every run after — which reads exactly like "Enter does
    // not commit", the very defect this step exists to catch. A harness that leaves state behind
    // must not depend on it being absent.
    const NAME = `smoke ${new Date().toISOString().replace(/[:.]/g, '-')}`;
    await type(cdp, NAME);
    const typed = await evaluate(
      cdp,
      `return document.querySelector('.modal input[type="text"], .modal input:not([type])').value;`,
    );
    if (typed === NAME) ok('typing reaches the field');
    else no('typing reaches the field', JSON.stringify(typed));

    // 🛑 The check that round 6 was about: Enter must commit.
    //
    // ❗**Waited for, not slept on.** A commit writes through the library — over HTTP when a server
    // is configured — so a fixed sleep measures the store's latency and calls it a product fault.
    // The first version used 1 200 ms and reported a false red on a shelf with 76 songs in it.
    await key(cdp, { key: 'Enter' });
    let committed = false;
    for (const deadline = Date.now() + 20_000; Date.now() < deadline; ) {
      const gone = await evaluate(
        cdp,
        `return document.querySelector('.modal input[type="text"], .modal input:not([type])') === null;`,
      );
      const after = await evaluate(cdp, `return document.querySelectorAll('.modal li, .modal tr').length;`);
      if (gone === true || after > before) {
        committed = true;
        break;
      }
      await sleep(250);
    }
    if (committed) ok('Enter commits the name');
    else no('Enter commits the name', 'the naming field was still open 20 s later');
  }

  console.log('\n3 · Escape while naming cancels the name, not the shelf');
  const escapeState = await (async () => {
    // ❗Back to the shelf first. Committing a name *opens the song it made*, so the modal that held
    // the naming field is gone — and the first version of this step read that as "the field would
    // not re-open", which is a harness fault reported as a product fault.
    await cdp.send('Page.navigate', { url });
    await until(cdp, `document.querySelector('#root')?.children.length > 0`, 'the app to mount again');
    await until(cdp, `document.querySelector('.modal') !== null`, 'the shelf');
    // Re-open naming, type something, press Escape, and see what closed.
    await evaluate(
      cdp,
      `const b = [...document.querySelectorAll('button')].find((x) => /new song/i.test(x.textContent ?? ''));
       b?.click(); return true;`,
    );
    await sleep(400);
    const opened = await evaluate(
      cdp,
      `return document.querySelector('.modal input[type="text"], .modal input:not([type])') !== null;`,
    );
    if (opened !== true) return { opened: false };
    await evaluate(
      cdp,
      `document.querySelector('.modal input[type="text"], .modal input:not([type])').focus(); return true;`,
    );
    await type(cdp, 'abc');
    await key(cdp, { key: 'Escape' });
    await sleep(600);
    return {
      opened: true,
      shelfStillOpen: await evaluate(cdp, `return document.querySelector('.modal') !== null;`),
      namingClosed: await evaluate(
        cdp,
        `return document.querySelector('.modal input[type="text"], .modal input:not([type])') === null;`,
      ),
    };
  })();
  if (escapeState.opened !== true) {
    no('could re-open the naming field');
  } else if (escapeState.shelfStillOpen === true && escapeState.namingClosed === true) {
    ok('Escape closed the name, the shelf stayed');
  } else if (escapeState.shelfStillOpen !== true) {
    no('Escape closed the whole shelf and discarded the draft');
  } else {
    no('Escape did nothing');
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
