/**
 * S1 — can a responsive parent kill a frame that is spinning in a tight loop?
 *
 * Method: run a 20 ms heartbeat in the parent and record the longest gap between ticks. Start a
 * victim spinning for 10 s. After 2 s, try to kill it. Then report three things: whether the
 * parent kept ticking, whether the kill actually stopped the victim, and how badly the parent
 * stalled. A stalled parent is the failure mode that matters — a kill that only works because
 * the victim finished on its own is not a kill.
 */
const SPIN_MS = 10_000;
const KILL_AFTER_MS = 2_000;

const beat = document.getElementById('beat')!;
const beatCount = document.getElementById('beatcount')!;
const stallEl = document.getElementById('stall')!;
const host = document.getElementById('host')!;
const tbody = document.querySelector('#results tbody')!;

let ticks = 0;
let longestStall = 0;
let last = performance.now();

setInterval(() => {
  const now = performance.now();
  longestStall = Math.max(longestStall, now - last);
  last = now;
  ticks++;
  beat.textContent = ['·', '•'][ticks % 2]!;
  beatCount.textContent = String(ticks);
  stallEl.textContent = longestStall.toFixed(0);
}, 20);

function resetStall() {
  longestStall = 0;
  last = performance.now();
}

/**
 * ❗Re-entrancy guard, added after the first real run.
 *
 * `longestStall`, `last` and the heartbeat are module-level and shared. Clicking a second case
 * while the first is still running makes the second `resetStall()` zero the counter the first is
 * accumulating, so the first reports a stall belonging to a window it never ran in. That is
 * exactly what happened on the first run: a row reading "NO — parent froze" next to a 3 ms
 * stall, which is not a possible pair of measurements. It was two runs' numbers in one row.
 *
 * A test whose failure mode is an *incoherent* result rather than a wrong one is worse than no
 * test, because the incoherence is easy to read as a finding.
 */
let running = false;

async function guarded(fn: () => Promise<void>): Promise<void> {
  if (running) {
    log('a case is already running — wait for it to report');
    return;
  }
  running = true;
  try {
    await fn();
  } finally {
    running = false;
  }
}

function log(msg: string) {
  const el = document.getElementById('status');
  if (el) el.textContent = msg;
}

/**
 * Whether a sandboxed frame gets its own process is a browser and platform decision the page
 * cannot request, so the result is only meaningful next to the browser that produced it.
 */
function stamp() {
  const el = document.getElementById('ua');
  if (el) el.textContent = navigator.userAgent;
}
stamp();

function report(name: string, parentRan: boolean, killed: boolean, stall: number) {
  const cls = (ok: boolean) => (ok ? 'yes' : 'no');
  const row = document.createElement('tr');
  row.innerHTML =
    `<td>${name}</td>` +
    `<td class="${cls(parentRan)}">${parentRan ? 'yes' : 'NO — parent froze'}</td>` +
    `<td class="${cls(killed)}">${killed ? 'yes' : 'NO'}</td>` +
    `<td>${stall.toFixed(0)} ms</td>`;
  tbody.appendChild(row);
}

/** The victim, as a string, so both the Worker and the iframe run byte-identical code. */
const SPIN_SOURCE = `
  const started = Date.now();
  postMessage ? postMessage({alive: true}) : null;
  while (Date.now() - started < ${SPIN_MS}) { /* tight loop, never yields */ }
  const done = {finished: true};
  if (typeof postMessage === 'function') postMessage(done);
  else parent.postMessage(done, '*');
`;

document.getElementById('worker')!.addEventListener('click', () => guarded(async () => {
  log('Worker spinning — 10 s, kill at 2 s. Do not switch tabs.');
  resetStall();
  const ticksBefore = ticks;
  const blob = new Blob([SPIN_SOURCE], { type: 'text/javascript' });
  const worker = new Worker(URL.createObjectURL(blob));
  let finished = false;
  worker.onmessage = (e) => {
    if (e.data?.finished) finished = true;
  };

  await sleep(KILL_AFTER_MS);
  worker.terminate();
  await sleep(SPIN_MS - KILL_AFTER_MS + 500);

  report('Tier N — Worker + terminate()', ticks > ticksBefore + 50, !finished, longestStall);
  log('done');
}));

document.getElementById('frame')!.addEventListener('click', () => guarded(async () => {
  log('Frame spinning — 10 s, kill at 2 s. Do not switch tabs.');
  resetStall();
  const ticksBefore = ticks;
  let finished = false;
  const onMessage = (e: MessageEvent) => {
    if ((e.data as any)?.finished) finished = true;
  };
  window.addEventListener('message', onMessage);

  const iframe = document.createElement('iframe');
  // `allow-scripts` WITHOUT `allow-same-origin` is the Tier B/R configuration: an opaque origin,
  // no access to our storage or DOM. Whether the browser also gives it its own process — which
  // is what decides this spike — is not something the page can request.
  iframe.setAttribute('sandbox', 'allow-scripts');
  iframe.srcdoc = `<!doctype html><meta charset="utf-8"><body>spinning…<script>${SPIN_SOURCE}<\/script>`;
  host.appendChild(iframe);

  await sleep(KILL_AFTER_MS);
  iframe.remove();
  await sleep(SPIN_MS - KILL_AFTER_MS + 500);
  window.removeEventListener('message', onMessage);

  report('Tier B/R — sandboxed iframe + remove()', ticks > ticksBefore + 50, !finished, longestStall);
  log('done');
}));

document.getElementById('reset')!.addEventListener('click', () => {
  tbody.innerHTML = '';
  host.innerHTML = '';
  resetStall();
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
