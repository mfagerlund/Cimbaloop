/**
 * **A browser that has never been here must not leave a song behind.**
 *
 * ```
 * node scripts/firstboot.mjs <page-base> <relay-base>
 * # e.g. against a throwaway relay and a dev server pointed at it:
 * #   PORT=8795 CIMBALOOP_DB=/tmp/fb.db npm start --prefix apps/server
 * #   VITE_CIMBALOOP_SERVER=http://127.0.0.1:8795 npm run prototype -- --port 5195
 * #   node scripts/firstboot.mjs http://localhost:5195/ http://127.0.0.1:8795
 * ```
 *
 * ❗**The relay must be empty when this starts** — the first check asserts it, because every count
 * below is an absolute rather than a delta. Point `CIMBALOOP_DB` at a scratch file, never at
 * anything real.
 *
 * ## Why it is a browser and not a test
 *
 * `route.test.ts` asserts the *shape* — the editor is mounted by exactly one route branch, and that
 * branch is the one naming a song — which is what stops the original defect coming back the way it
 * arrived. What a source scan cannot see is a **second** thing that joins a room: a preview, an
 * audition, a background session kept warm for the transport. Only a real boot against a real relay
 * can answer "what did this browser write", and the answer has to be read off the server.
 *
 * 🛑 **The measure is the server's count, never the page.** The defect this exists for was invisible
 * on screen: the shelf looked empty, because the song that had been created was a starter beat
 * nobody had opened. It showed up as 43 unowned `first beat` rows on the production box, found by
 * looking at the database. `docs/lessons/editor-ui.md` has the mechanism.
 *
 * 🛑 **Step 5 is the control and it is the whole test.** "0 songs" is also what a harness asking the
 * wrong URL reports, which is exactly how those rows accumulated under a green suite. It presses the
 * button that is *supposed* to create one, and if that count does not move then nothing above it
 * meant anything.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = [
  join(process.env.ProgramFiles ?? '', 'Google/Chrome/Application/chrome.exe'),
  join(process.env['ProgramFiles(x86)'] ?? '', 'Google/Chrome/Application/chrome.exe'),
].find((p) => existsSync(p));
const base = process.argv[2];
const api = process.argv[3];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const profile = mkdtempSync(join(tmpdir(), 'firstboot-'));
const b = spawn(CHROME, [
  '--headless=new', '--disable-gpu', '--remote-debugging-port=9471',
  `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check',
  '--mute-audio', '--autoplay-policy=no-user-gesture-required', 'about:blank',
]);
process.on('exit', () => { try { b.kill(); } catch {} });

let t = null;
for (let i = 0; i < 80 && t === null; i++) {
  await sleep(200);
  try { t = (await (await fetch('http://127.0.0.1:9471/json/list')).json()).find((x) => x.type === 'page') ?? null; } catch {}
}
if (t === null) { console.log('no browser'); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener('open', r, { once: true }));
let id = 1;
const w = new Map();
ws.addEventListener('message', (m) => {
  const x = JSON.parse(m.data);
  if (x.id !== undefined) { const p = w.get(x.id); if (p) { w.delete(x.id); x.error ? p.reject(new Error(x.error.message)) : p.resolve(x.result); } }
});
const send = (method, params = {}) => new Promise((res, rej) => { const n = id++; w.set(n, { resolve: res, reject: rej }); ws.send(JSON.stringify({ id: n, method, params })); });
const ev = async (e) => (await send('Runtime.evaluate', { expression: `(async()=>{${e}})()`, awaitPromise: true, returnByValue: true })).result.value;
const until = async (e, what, ms = 30000) => {
  const end = Date.now() + ms;
  for (;;) { if (await ev(`return ${e};`)) return true; if (Date.now() > end) { console.log('  TIMEOUT:', what); return false; } await sleep(200); }
};
const go = async (path) => { await send('Page.navigate', { url: new URL(path, base).href }); };
// Asked from node, not from the page: the page's own fetch would be one more thing that has to be
// working for the count to be believed.
const songs = async () => (await (await fetch(`${api}/api/projects`)).json()).songs.length;

let pass = 0, fail = 0;
const ok = (s) => { console.log('  ok   ' + s); pass++; };
const no = (s, d = '') => { console.log('  NO   ' + s + (d ? ' — ' + d : '')); fail++; };

await send('Runtime.enable');
await send('Page.enable');

const empty = await songs();
if (empty === 0) ok('the relay starts with no songs'); else no('the relay is not fresh', String(empty));

console.log('\n1 · a first-ever boot lands on the shelf and writes nothing');
await go('/');
await until(`document.querySelector('.first') !== null`, 'the empty shelf');
if (await ev(`return document.querySelector('.first__h')?.textContent?.includes('Nothing here yet') === true;`))
  ok('it says there is nothing here yet');
else no('the empty shelf did not render');
// The old create was a join round trip — under a second. Six is not a measurement, it is room.
await sleep(6000);
const afterBoot = await songs();
if (afterBoot === 0) ok('and the server still holds 0 songs'); else no('the boot created a song', String(afterBoot));
// 🛑 The editor is what joins, and the shelf must not be mounting one. Checked on the markup rather
// than inferred from the count, because a create that is merely *slow* would pass the count above.
if (await ev(`return document.querySelector('.transport') === null;`)) ok('no editor is mounted on the shelf');
else no('the shelf mounted an editor');

console.log('\n2 · nor does reloading it, three times');
for (let i = 0; i < 3; i++) {
  await send('Page.reload');
  await until(`document.querySelector('.first') !== null`, `the shelf after reload ${i + 1}`);
  await sleep(1500);
}
const afterReloads = await songs();
if (afterReloads === 0) ok('still 0 after three reloads'); else no('a reload created a song', String(afterReloads));

console.log('\n3 · nor does walking to the other pages and back');
for (const p of ['/about', '/how', '/']) {
  await go(p);
  await sleep(1200);
}
await until(`document.querySelector('.first') !== null`, 'the shelf again');
const afterWalk = await songs();
if (afterWalk === 0) ok('still 0 after /about, /how and back'); else no('a page visit created a song', String(afterWalk));

console.log('\n4 · nor does a mistyped address, which used to render a song underneath');
await go('/s/g0000000000000000/typo');
await sleep(3000);
const afterTypo = await songs();
if (afterTypo === 0) ok('still 0 after a bad URL'); else no('a bad URL created a song', String(afterTypo));

console.log('\n5 · CONTROL — the button that is supposed to create one, does');
await go('/');
await until(`document.querySelector('.first__go') !== null`, 'the make-something button');
await ev(`document.querySelector('.first__go').click(); return true;`);
await until(`location.pathname.startsWith('/s/')`, 'the new song');
await sleep(2500);
const afterNew = await songs();
if (afterNew === 1) ok('pressing it made exactly 1 — the count above could see a create');
else no('the control did not create exactly one song', String(afterNew));

console.log('\n6 · and a boot that DOES have a song reopens it rather than minting another');
await go('/');
await until(`document.querySelector('.lib__list') !== null || document.querySelector('.first') !== null`, 'the shelf with a song');
await sleep(1500);
await send('Page.reload');
await until(`document.querySelector('.lib__list') !== null || document.querySelector('.first') !== null`, 'the shelf after a reload');
await sleep(4000);
const afterSecondBoot = await songs();
if (afterSecondBoot === 1) ok('still exactly 1 after a second boot');
else no('the second boot minted another', `1 → ${afterSecondBoot}`);
if (await ev(`return document.querySelector('.lib__list') !== null;`)) ok('and the song is on the shelf');
else no('the song is not listed');

console.log(`\n${pass} ok, ${fail} failed`);
try { b.kill(); } catch {}
process.exit(fail === 0 ? 0 : 1);
