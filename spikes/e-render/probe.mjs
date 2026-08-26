/**
 * Spike E's driver — the page, in headless Chrome, with the answer read back over CDP.
 *
 * The page is a listening test that does not need ears: every phase reports a **peak sample value**
 * off superdough's master bus, so the whole thing is a number and a number can be asserted. This
 * script starts the spikes' vite, opens the page with `?auto=1`, waits for `window.__result`, and
 * prints it. It also allows downloads into a temp directory, because `renderPatternAudio` hands the
 * file over by clicking an anchor — and the `.wav` landing on disk with a `RIFF` header is the
 * cheapest possible proof that the render itself is real.
 *
 *   node spikes/e-render/probe.mjs
 *
 * ❗**`--mute-audio` is not silence.** It mutes the output *device*; the graph still runs and an
 * `AnalyserNode` still reads the samples, which is what makes this measurable on a build machine.
 * `--autoplay-policy=no-user-gesture-required` is what lets the context start without a click.
 */
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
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

async function attach(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const pending = new Map();
  let id = 0;
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', () => reject(new Error('websocket failed')), { once: true });
  });
  ws.addEventListener('message', (e) => {
    const msg = JSON.parse(String(e.data));
    const slot = pending.get(msg.id);
    if (slot !== undefined) {
      pending.delete(msg.id);
      msg.error === undefined ? slot.resolve(msg.result) : slot.reject(new Error(JSON.stringify(msg.error)));
    }
  });
  return {
    send: (method, params = {}) =>
      new Promise((resolve, reject) => {
        const n = ++id;
        pending.set(n, { resolve, reject });
        ws.send(JSON.stringify({ id: n, method, params }));
      }),
    close: () => ws.close(),
  };
}

async function evaluate(cdp, expression) {
  const r = await cdp.send('Runtime.evaluate', {
    expression: `(() => { ${expression} })()`,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails !== undefined) throw new Error(r.exceptionDetails.exception?.description ?? 'page threw');
  return r.result.value;
}

async function main() {
  const chrome = CHROMES.find((p) => p !== undefined && existsSync(p));
  if (chrome === undefined) throw new Error('no Chrome found; set one of the paths in CHROMES');

  const vite = spawn('npx', ['vite', '--config', 'spikes/vite.config.ts', '--port', '5198', '--strictPort'], {
    shell: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  await new Promise((resolve, reject) => {
    const deadline = setTimeout(() => reject(new Error('vite did not start')), 60_000);
    vite.stdout.on('data', (d) => {
      if (String(d).includes('ready in')) {
        clearTimeout(deadline);
        resolve();
      }
    });
  });

  const profile = mkdtempSync(join(tmpdir(), 'cimbaloop-spike-e-'));
  const downloads = mkdtempSync(join(tmpdir(), 'cimbaloop-wav-'));
  const port = 9335;
  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--disable-gpu',
      `--remote-debugging-port=${port}`,
      `--user-data-dir=${profile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );

  const cleanup = () => {
    try { browser.kill(); } catch {}
    try {
      if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(vite.pid), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-vite.pid, 'SIGKILL');
    } catch { try { vite.kill(); } catch {} }
    try { rmSync(profile, { recursive: true, force: true }); } catch {}
  };
  process.on('exit', cleanup);

  let targets = null;
  for (let i = 0; i < 60 && targets === null; i++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
    } catch {
      await sleep(250);
    }
  }
  if (targets === null) throw new Error('Chrome never answered on the debugging port');
  const page = targets.find((t) => t.type === 'page');
  const cdp = await attach(page.webSocketDebuggerUrl);

  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: downloads });

  const logs = [];
  cdp.send('Log.enable').catch(() => {});
  await cdp.send('Runtime.evaluate', { expression: '1' });

  await cdp.send('Page.navigate', { url: 'http://localhost:5198/e-render/?auto=1' });

  const deadline = Date.now() + 120_000;
  let result = null;
  while (Date.now() < deadline && result === null) {
    await sleep(500);
    try {
      result = await evaluate(cdp, 'return window.__result ?? null;');
    } catch {
      /* the page is still loading its module graph */
    }
  }
  if (result === null) {
    const tail = await evaluate(cdp, `return document.getElementById('log')?.textContent ?? '(no log)';`);
    throw new Error(`the page never produced a result. Its log said:\n${tail}`);
  }

  console.log(JSON.stringify(result, null, 2));

  const files = readdirSync(downloads);
  if (files.length === 0) {
    console.log('\nno file was downloaded — the render did not hand anything over');
  } else {
    for (const f of files) {
      const bytes = readFileSync(join(downloads, f));
      const riff = bytes.subarray(0, 4).toString('ascii');
      const wave = bytes.subarray(8, 12).toString('ascii');
      console.log(`\ndownloaded ${f}: ${bytes.length} bytes, "${riff}"/"${wave}"`);
    }
  }
  try { rmSync(downloads, { recursive: true, force: true }); } catch {}

  cdp.close();
  cleanup();
  process.exit(0);
}

main().catch((err) => {
  console.error(err.message ?? err);
  process.exit(1);
});
