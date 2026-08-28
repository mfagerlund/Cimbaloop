/**
 * **The browser soak, driven by a machine** — `apps/prototype/src/soak/`, `ROADMAP.md` R0 and R4.5.
 *
 * ```
 * pwsh scripts/dev-relay.ps1                        # a relay, if you want the peer half
 * npm run prototype                                 # the app on 5190
 * node scripts/soak-headless.mjs http://localhost:5190/            # a plain run
 * node scripts/soak-headless.mjs http://localhost:5190/ --stall 400  # the positive control
 * node scripts/soak-headless.mjs http://localhost:5190/ --no-cache   # the cache control
 * node scripts/soak-headless.mjs http://localhost:5190/ --peer --minutes 2
 * #   …and in another terminal, once it has booted:
 * #   npm run soak:peer -- --server http://127.0.0.1:8787 --minutes 2
 * ```
 *
 * 🛑 **This is not `ROADMAP.md` R4.5 box 3, and it must not be read as it.** That box asks for a
 * person at a browser, on a machine the peer is not running on; this is one headless renderer on
 * loopback. What it gives is a number, on demand, from a machine — and the reason that is worth
 * having is the whole story below.
 *
 * ## Why it exists
 *
 * **The soak could not run at all between 2026-08-10 and 2026-08-28, and it reported PASS.** `Soak`
 * mounts the real `<App/>`; U0 made the app render **by route**, and `/soak.html` is not one — so
 * the chrome mounted, `.btn--play` never appeared, `start()` gave up after sixty seconds, and the
 * verdict printed *"PASS — no tick was dropped"* because every instrument was working and there was
 * nothing to instrument. R0's instrument was dismantled by an unrelated feature two days after it
 * was built; nobody noticed for eighteen days, because the only thing that runs it is a person, and
 * the box it serves is exactly the thing nobody has got round to.
 *
 * A harness whose failure mode is *"a human has not run it lately"* is one that rots between runs.
 * This is the thing that can be run on a whim, and after any change to the editor's markup.
 *
 * ❗**Its CDP block is a third copy** — `smoke.mjs` and `firstboot.mjs` each carry their own, for the
 * same reason: these are standalone scripts with no dependencies, and a shared module would be the
 * one file whose breakage stops all three. Said out loud rather than hidden; if a fourth arrives,
 * that trade has changed.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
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

/** One WebSocket, ids matched to replies. */
async function attach(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });
  let next = 1;
  const waiting = new Map();
  ws.addEventListener('message', (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id === undefined) return;
    const pending = waiting.get(msg.id);
    waiting.delete(msg.id);
    if (pending === undefined) return;
    if (msg.error !== undefined) pending.reject(new Error(msg.error.message));
    else pending.resolve(msg.result);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = next++;
      waiting.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  return { send, close: () => ws.close() };
}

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

async function until(cdp, expression, what, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    if (await evaluate(cdp, `return ${expression};`)) return true;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await sleep(500);
  }
}

/**
 * A real click at the element's centre.
 *
 * ❗`el.click()` is a strictly smaller event than a click — a control that acts on `pointerdown` does
 * not act on it, and the feature then takes the blame (`docs/lessons/guards-and-tests.md`).
 */
async function click(cdp, selector) {
  const box = await evaluate(
    cdp,
    `const el = document.querySelector(${JSON.stringify(selector)});
     if (el === null) return null;
     el.scrollIntoView({ block: 'center' });
     const r = el.getBoundingClientRect();
     return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`,
  );
  if (box === null) throw new Error(`no element for ${selector}`);
  for (const type of ['mousePressed', 'mouseReleased']) {
    await cdp.send('Input.dispatchMouseEvent', {
      type,
      x: box.x,
      y: box.y,
      button: 'left',
      clickCount: 1,
      buttons: type === 'mousePressed' ? 1 : 0,
    });
  }
}

/** A real key, down and up. `code` matters: Chrome decides what a key *does* from it. */
async function key(cdp, k, text, modifiers = 0) {
  const code = /^[a-z]$/i.test(k) ? `Key${k.toUpperCase()}` : /^[0-9]$/.test(k) ? `Digit${k}` : k;
  const base = { key: k, code, windowsVirtualKeyCode: k.length === 1 ? k.toUpperCase().charCodeAt(0) : 0, modifiers };
  await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyDown', ...(text === undefined ? {} : { text }) });
  await cdp.send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

/**
 * Type a number into a controlled input.
 *
 * ❗**Selecting is a DOM call and typing is not.** `el.value = x` does not drive a React input — the
 * value tracker swallows the change — so the digits are pressed. Selecting the old text first is the
 * only part done through the DOM, and a selection writes no value.
 */
async function setNumber(cdp, selector, value) {
  await click(cdp, selector);
  await evaluate(
    cdp,
    `const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select(); return true;`,
  );
  for (const ch of String(value)) await key(cdp, ch, ch);
}

async function main() {
  const base = process.argv[2];
  if (base === undefined) {
    console.error('usage: node scripts/soak-headless.mjs <page-base> [--minutes N] [--stall MS] [--no-cache] [--peer]');
    process.exit(2);
  }
  const arg = (name, dflt) => {
    const i = process.argv.indexOf(`--${name}`);
    return i === -1 ? dflt : process.argv[i + 1];
  };
  const minutes = Number(arg('minutes', 1));
  const stall = Number(arg('stall', 0));
  const noCache = process.argv.includes('--no-cache');
  const peer = process.argv.includes('--peer');

  const chrome = CHROMES.find((p) => p !== undefined && existsSync(p));
  if (chrome === undefined) throw new Error('no Chrome found; set one of the paths in CHROMES');
  const profile = mkdtempSync(join(tmpdir(), 'cimbaloop-soak-'));
  const port = 9344;
  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      // ❗A muted context is a real context. Disabling audio outright would let this pass on a build
      // that cannot boot the engine at all, which is the one thing the soak is about.
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const cleanup = () => {
    try { browser.kill(); } catch { /* already gone */ }
    try { rmSync(profile, { recursive: true, force: true }); } catch { /* leave it */ }
  };
  process.on('exit', cleanup);

  let target = null;
  for (let i = 0; i < 100 && target === null; i++) {
    await sleep(200);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page') ?? null;
    } catch { /* not up yet */ }
  }
  if (target === null) throw new Error('chrome never offered a page target');
  const cdp = await attach(target.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');

  await cdp.send('Page.navigate', { url: new URL('soak.html', base).href });
  await until(cdp, `document.querySelector('.soak__ctl button') !== null`, 'the soak controls', 60_000);

  await setNumber(cdp, '.soak__ctl input[type=number]', minutes);
  if (stall > 0) await setNumber(cdp, '.soak__ctl label:nth-of-type(3) input[type=number]', stall);
  if (noCache) await click(cdp, '.soak__ctl input[type=checkbox]');
  if (peer) {
    const box = await evaluate(
      cdp,
      `const bs = [...document.querySelectorAll('.soak__ctl input[type=checkbox]')];
       const el = bs[bs.length - 1];
       el.scrollIntoView({ block: 'center' });
       const r = el.getBoundingClientRect();
       return { x: r.left + r.width / 2, y: r.top + r.height / 2 };`,
    );
    for (const type of ['mousePressed', 'mouseReleased']) {
      await cdp.send('Input.dispatchMouseEvent', {
        type, x: box.x, y: box.y, button: 'left', clickCount: 1, buttons: type === 'mousePressed' ? 1 : 0,
      });
    }
  }

  /**
   * ❗**What the controls actually say, printed before the run starts.** Every setting here is typed
   * into a React input, and a run that silently kept the defaults is a run whose report describes a
   * different experiment from the one that was asked for.
   */
  const settings = await evaluate(
    cdp,
    `return {
       numbers: [...document.querySelectorAll('.soak__ctl input[type=number]')].map((i) => i.value),
       checks: [...document.querySelectorAll('.soak__ctl input[type=checkbox]')].map((i) => i.checked),
     };`,
  );
  console.log(
    `minutes=${settings.numbers[0]} stall=${settings.numbers[1]}ms cache=${settings.checks[0]} peer-fed=${settings.checks[1]}\n`,
  );

  await click(cdp, '.soak__ctl button');
  const started = Date.now();
  const ticker = setInterval(() => {
    void evaluate(cdp, `return document.querySelector('.soak__note')?.textContent ?? '';`).then((note) => {
      const at = Math.round((Date.now() - started) / 1000);
      if (note !== '') console.log(`  ${at}s  ${note}`);
    }).catch(() => {});
  }, 15_000);

  // ❗Generous: the app fetches and warms the whole sample pack before the workload starts, and the
  // report is what says whether the run was any good — a timeout here would throw that away.
  await until(cdp, `document.querySelector('.soak__verdict') !== null`, 'the verdict', minutes * 60_000 + 180_000);
  clearInterval(ticker);

  const report = await evaluate(cdp, `return document.querySelector('.soak__log pre')?.textContent ?? '';`);
  const verdict = await evaluate(cdp, `return document.querySelector('.soak__verdict')?.textContent ?? '';`);
  console.log(report === '' ? verdict : report);
  cdp.close();
  cleanup();
  /**
   * ❗**The verdict's own first word decides the exit code**, and the list is `report.ts`'s
   * `Outcome`s spelled as it spells them: `PASS`, `INSTRUMENT PROVEN` and `CONTROL FAILED AS
   * EXPECTED` are the intended results of the run that produced them, and `INCONCLUSIVE` is the
   * uncached control's honest answer about the *measure* rather than a failure. Everything else —
   * `VOID`, `FAIL`, `INSTRUMENT BLIND` — is a non-zero exit, and `VOID` is the one this exists for.
   */
  process.exit(/^(PASS|INSTRUMENT PROVEN|CONTROL FAILED AS EXPECTED|INCONCLUSIVE)/.test(verdict.trim()) ? 0 : 1);
}

main().catch((e) => {
  console.error(`\x1b[31mthe soak could not be driven:\x1b[0m ${e.message}`);
  process.exit(2);
});
