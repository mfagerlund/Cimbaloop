/**
 * How many remote edits the page actually *rendered* — `ROADMAP.md` R4.5 signoff box 3.
 *
 * ❗**The box asks whether the flash costs a dropped tick, so the run has to prove a flash happened.**
 * "I started the peer in another terminal" is not evidence, and it fails in the flattering direction:
 * a peer that could not connect, joined the wrong room, or had every command refused leaves a soak
 * reporting `late: 0` for a session with no remote traffic in it at all. That is the harness's own
 * failure mode — the same one `Monitor.seen` exists to catch for the console patch, and the same one
 * `Attempt.found` catches for the workload's selectors. Three instruments, one rule: **a measurement
 * has to say what it measured, not only what it failed to find.**
 *
 * ## Why the DOM rather than a hook into the session
 *
 * `Soak` mounts `<App/>` and deliberately knows nothing about its internals — that is what makes the
 * soak a test of the real editor rather than of a harness-shaped copy of it. `.row__flash` is
 * already exactly the fact wanted: `Grid` mounts one, keyed on `actorId:nonce`, **only** for a batch
 * whose actor is not this session (`session.ts` accumulates on `batch.actorId !== this.actorId`), so
 * counting them counts remote edits that reached the screen. Reaching into `App` for a counter would
 * be measuring the arrival; this measures the render, which is the thing that costs the thread.
 *
 * ❗A remote edit to a section that is **not** on screen still counts, and that is correct rather
 * than sloppy: presence targets a *track*, `Grid` draws one row per track of the current section, so
 * the flash mounts either way — and either way the batch was applied and the document re-evaluated,
 * which is the cost under test.
 *
 * ## Why a MutationObserver is not itself the load
 *
 * It delivers in microtask batches rather than per node, and the callback does nothing but add
 * integers. That is a different animal from the `requestAnimationFrame` playhead this project has
 * already been bitten by — but it is on the measured thread, so it is worth saying out loud rather
 * than assuming, and it is one more reason the positive control (`stallMs`) has to be run.
 */

/**
 * The least of an element this file needs.
 *
 * ❗**Structural, not `instanceof Element`, and that is what makes the harvest testable.** There is
 * no jsdom in this workspace and adding one to test a counter would be adding a DOM implementation
 * to test a claim about counting. The same split `workload.ts` already makes — the pure schedule
 * apart from the impure driving — so the interesting case below can be exercised with three object
 * literals in plain Node.
 */
export interface FlashLike {
  classList: { contains(name: string): boolean };
  querySelectorAll(selector: string): Iterable<FlashLike>;
  style?: { getPropertyValue(name: string): string };
}

/**
 * The flashes in or under one added node — the whole of what the observer does per record.
 *
 * ❗**The node itself *and* its subtree, and the second half is the interesting one.** React commits
 * a whole row at once, so a flash on a track that was not previously rendered arrives as a
 * *descendant* of the added row rather than as an addition of its own. That is exactly the remote
 * edit to a track nobody had touched, which is the case most worth counting and the one a
 * self-only check would silently miss — reporting zero, which reads as "no peer" rather than as
 * "counted wrong".
 */
export function harvest(node: unknown): { flashes: number; hues: string[] } {
  const el = node as Partial<FlashLike> | null;
  if (el === null || typeof el !== 'object' || typeof el.querySelectorAll !== 'function') {
    // A text node, a comment, anything that is not an element. Not a miss — the common case.
    return { flashes: 0, hues: [] };
  }
  const self = el.classList?.contains(FLASH) === true;
  const found: FlashLike[] = self ? [el as FlashLike] : [...el.querySelectorAll(`.${FLASH}`)];
  const hues: string[] = [];
  for (const one of found) {
    const hue = one.style?.getPropertyValue('--actor-hue') ?? '';
    if (hue !== '') hues.push(hue);
  }
  return { flashes: found.length, hues };
}

export interface Peers {
  /** `.row__flash` elements mounted since the observer started — i.e. rendered remote edits. */
  flashes: number;
  /** Distinct actors seen flashing. A peer is one; two is a second person or a second process. */
  actors: number;
  /** Milliseconds from the start to the first flash, or `null` if none ever arrived. */
  firstAtMs: number | null;
  stop(): void;
}

const FLASH = 'row__flash';

/** Count `.row__flash` mounts under `root` until `stop`. */
export function peers(root: Node = document.body, clock: () => number = () => performance.now()): Peers {
  const started = clock();
  const hues = new Set<string>();
  let stopped = false;

  const state: Peers = {
    flashes: 0,
    actors: 0,
    firstAtMs: null,
    stop() {
      if (stopped) return;
      stopped = true;
      observer.disconnect();
    },
  };

  const observer = new MutationObserver((records) => {
    for (const record of records) {
      for (const node of record.addedNodes) {
        const { flashes, hues: seen } = harvest(node);
        if (flashes === 0) continue;
        if (state.firstAtMs === null) state.firstAtMs = clock() - started;
        state.flashes += flashes;
        // The hue is a pure function of the actor id (`presence.ts`), so it stands in for the actor
        // without this file needing to know one. Distinct hues is distinct peers, near enough to
        // answer "was more than one thing feeding me".
        for (const hue of seen) hues.add(hue);
        state.actors = hues.size;
      }
    }
  });
  observer.observe(root, { childList: true, subtree: true });

  return state;
}
