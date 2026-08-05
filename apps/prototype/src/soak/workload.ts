/**
 * The scripted workload — `ROADMAP.md` R0.
 *
 * ❗**Two halves, deliberately separated.** `plan(tick)` is pure and decides *what a person does
 * when*; `perform` finds the element and dispatches the event. Only the second half can rot when the
 * markup changes, and when it does it must **say so** rather than quietly measure an idle app — a
 * soak whose selectors have gone stale reports a clean run, which is the most flattering possible
 * failure. Hence `Outcome.found`, counted per kind and printed in the report.
 *
 * ## Why this shape of workload
 *
 * Not "an edit every frame for two minutes". That is harsher than any person and would fail without
 * telling us anything about real use. The cycle below is what the editor is actually subjected to:
 * bursts of painting at a human rate, one **slider drag at input-event rate**, a section switch, a
 * mute, and a pause where somebody listens to what they just made.
 *
 * ❗The drag is the part R0 requires and the part that has already broken this app once: a
 * `setSong` per pixel is one `evalDoc` per pixel, each re-parsing every part's mini string, on the
 * thread Strudel's scheduler wakes on. `coalesce()` exists for exactly this and its floor is 60 ms,
 * so a 1 s drag at 60 Hz should produce ~16 rebuilds rather than 60. If that ratio is wrong the
 * soak is measuring a broken coalescer, not a slow evaluator.
 *
 * ❗**It drags `gain`, not `lpf`, and that is a finding rather than a shortcut.** The track's filter
 * is a `<select>` today (`menus.tsx:705`) — there is no filter *knob* to drag, which is half of what
 * R2 is for. `gain` is the right stand-in because the cost is identical: `sameTrack` lists `lpf` and
 * `gain` side by side, so either invalidates the same `partChain` memo in the same way. When R2
 * makes the filter continuous, this step changes its selector and nothing else.
 */

/**
 * ❗**Every class this file selects on, named once so a test can check they still exist.**
 *
 * The first run came back `VOID — slide found no target` in 9 of 15 cycles, and the cause was that
 * `menu` indexed blindly into *all* of `.row__stats`'s buttons. Four of the five open the track
 * panel; the fifth is `.chip--sect`, which **silences the track for the section** — so the harness
 * was not merely failing to open the panel, it was making an edit nobody asked for and not
 * reporting it. A selector that names the control (`.chip--more` is the `⋯`) cannot do that.
 *
 * `soak.test.ts` greps the components for each of these. A class that has been renamed then fails a
 * headless test rather than producing a void run somebody has to notice and re-run.
 */
export const SELECTORS = {
  /** A step in the grid. */
  cell: '.cell',
  /** The `⋯` that opens the track panel — **not** any button in the readout strip. */
  more: '.chip--more',
  /** The strip itself, used only to pick which row's `⋯` to press. */
  stats: '.row__stats',
  /** A range input inside an open popover. */
  slider: '.pop input.slider',
  /** A section chip in the strip. */
  section: '.sec',
  /** A track's mute dot. */
  mute: '.row__mute',
} as const;

/** One thing a person does. Everything here is deterministic in `tick`. */
export type Action =
  | { kind: 'paint' }
  | { kind: 'menu' }
  | { kind: 'slide'; at: number }
  | { kind: 'close' }
  | { kind: 'section' }
  | { kind: 'mute' };

/** Driver period. 16 ms is one animation frame, i.e. the rate a real drag delivers input events. */
export const TICK_MS = 16;

/** Ticks in one repeating cycle of the script — 8 s. */
export const CYCLE_TICKS = 500;

/**
 * What happens at `tick`, or `null` for a tick where nobody touches anything. Pure: the whole
 * schedule is a function of the tick number, so a run is reproducible and the plan is testable
 * without a browser.
 *
 * The cycle, in ticks (16 ms each):
 *
 * | | |
 * |---|---|
 * | 0–124 | painting, one every ~250 ms — a burst of eight steps |
 * | 125 | open a track's panel |
 * | 150–209 | **drag the gain slider, one input event per tick** |
 * | 220 | close the panel |
 * | 250 | switch to another section |
 * | 260–384 | painting again, in the section just opened |
 * | 400 | toggle a mute |
 * | 401–499 | nothing. Somebody is listening |
 */
export function plan(tick: number): Action | null {
  const t = tick % CYCLE_TICKS;
  if (t < 125) return t % 16 === 0 ? { kind: 'paint' } : null;
  if (t === 125) return { kind: 'menu' };
  if (t >= 150 && t < 210) return { kind: 'slide', at: t - 150 };
  if (t === 220) return { kind: 'close' };
  if (t === 250) return { kind: 'section' };
  if (t >= 260 && t < 385) return t % 16 === 4 ? { kind: 'paint' } : null;
  if (t === 400) return { kind: 'mute' };
  return null;
}

/**
 * ❗**The scheduler's own numbers, read off `zyklus.mjs` and `cyclist.mjs` rather than guessed.**
 *
 * `Cyclist` builds its clock with `createClock(getTime, cb, interval, 0.1, 0.1, …)` — the 4th and
 * 5th arguments are the poll period and the overlap, both **hardcoded**, so the clock wakes every
 * **100 ms** and calls back for every phase inside `t + 0.1 + 0.1`. `repl.mjs` passes no `interval`,
 * so the phase step is zyklus's default `duration` of **50 ms**.
 *
 * `cyclist.mjs:55` skips a query iff `phase < t`, and a tick leaves `phase ≥ t + 0.2`. So a tick is
 * dropped **iff the main thread is blocked for more than the 200 ms lookahead in one synchronous
 * go**, and roughly one more per further 50 ms.
 *
 * That is the finding, and it reframes what the soak measures. Sustained load does *not* drop ticks
 * — hundreds of separate commits each yield to the event loop, and the clock catches up on the next
 * 100 ms wake. **`late` is a single-block-duration measure, not a throughput one.** It is why the
 * cached and uncached runs both read 0 while their parse counts differed 8.4×, and why the cache had
 * to be judged on parses.
 */
export const LOOKAHEAD_MS = 200;
export const PHASE_MS = 50;

/**
 * Block the main thread synchronously for `ms` — the soak's **positive control**.
 *
 * ❗The uncached run was a control for the *cache*, not for the *instrument*. It confirmed the cache
 * (via parses) and said nothing about whether the harness could have seen a dropped tick, because
 * `late: 0` from a working editor and `late: 0` from a monitor that never counts the string are the
 * same reading. This is the missing control: block for longer than the lookahead and the scheduler
 * **must** report, so a run that stays clean has a blind instrument rather than a fast machine.
 *
 * Deliberately not an `Action`: `plan` is the schedule of what a *person* does, and no person blocks
 * a thread for 400 ms on purpose. The driver applies this beside the plan, not inside it.
 */
export function block(ms: number, now: () => number = () => performance.now()): number {
  const until = now() + ms;
  let spins = 0;
  while (now() < until) spins += 1;
  return spins;
}

/**
 * How many ticks **one** block of `ms` should cost. The prediction the positive control is checked
 * against.
 *
 * ❗**Per stall, and the first run of the control got that wrong at the comparison rather than
 * here.** A 400 ms stall predicts 5; the run stalled fifteen times and reported 78, which the
 * verdict printed as "78 dropped (predicted ~5)" — a model that was right to within one tick per
 * stall, made to look an order of magnitude wrong by comparing a total to a single event. Multiply
 * by `stallCount` before comparing, and report the per-stall mean, which is the number the model
 * actually predicts.
 */
export function expectedLate(ms: number): number {
  return ms <= LOOKAHEAD_MS ? 0 : Math.floor((ms - LOOKAHEAD_MS) / PHASE_MS) + 1;
}

/**
 * How many times the driver stalled in a run of `ticks`. The driver blocks when
 * `tick % cycleTicks === at`, and the first one lands mid-cycle-0 — so this is *not*
 * `floor(ticks / cycleTicks)`, and a run reporting 14 cycles stalls 15 times.
 */
export function stallCount(ticks: number, cycleTicks = CYCLE_TICKS, at = STALL_AT): number {
  return ticks <= at ? 0 : Math.floor((ticks - at - 1) / cycleTicks) + 1;
}

/**
 * Where in the cycle the stall lands — inside the quiet window, so it is a block on an *idle* thread
 * and not a block plus whatever a gesture was doing. The control tests one variable.
 */
export const STALL_AT = 460;

/** What `perform` did. `found: false` means the selector matched nothing — see the header. */
export interface Outcome {
  kind: Action['kind'];
  found: boolean;
}

const pick = <T>(list: ArrayLike<T>, i: number): T | null => (list.length === 0 ? null : list[i % list.length]!);

/** A real pointer event, so React's delegated listener treats it exactly as it treats a person's. */
function press(el: Element): void {
  el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, pointerId: 1 }));
  el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, cancelable: true, button: 0, pointerId: 1 }));
}

const click = (el: Element): void => {
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 }));
};

/**
 * Apply one action to the live document.
 *
 * ❗`tick` is passed so successive actions of one kind hit *different* targets — always painting
 * cell 0 of row 0 would toggle one step on and off and invalidate one part for the whole run, which
 * is the cheapest possible workload wearing the costume of the intended one.
 */
export function perform(action: Action, tick: number, doc: Document = document): Outcome {
  const found = (ok: boolean): Outcome => ({ kind: action.kind, found: ok });

  switch (action.kind) {
    case 'paint': {
      const cells = doc.querySelectorAll(SELECTORS.cell);
      // A prime stride, so the walk covers the grid instead of cycling a few columns.
      const cell = pick(cells, Math.floor(tick / 16) * 7);
      if (cell === null) return found(false);
      press(cell);
      return found(true);
    }

    case 'menu': {
      // ❗The `⋯` **by its own class**, one row per cycle. See `SELECTORS`: indexing into the strip's
      // buttons hit `.chip--sect` one time in five, which silences the track rather than opening
      // anything — an unreported edit and nine void cycles out of fifteen.
      const el = pick(doc.querySelectorAll(SELECTORS.more), Math.floor(tick / CYCLE_TICKS));
      if (el === null) return found(false);
      click(el);
      return found(true);
    }

    case 'slide': {
      // Whatever range input the open panel put on screen. Deliberately not pinned to a label: the
      // panel is the app's, and a selector that names a field would rot silently when it moves.
      const slider = doc.querySelector<HTMLInputElement>(SELECTORS.slider);
      if (slider === null) return found(false);
      const min = Number(slider.min || 0);
      const max = Number(slider.max || 1);
      const step = Number(slider.step || 0.01);
      // A sweep across the range and back, so the value genuinely changes on every event — React
      // bails on a re-render when the value it is handed is the one it already has.
      const phase = action.at / 60;
      const raw = min + (max - min) * (phase < 0.5 ? phase * 2 : 2 - phase * 2);
      slider.value = String(Math.round(raw / step) * step);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
      return found(true);
    }

    case 'close': {
      doc.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      // Escape is handled on `window` in places, so send it there too rather than guess which.
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      return found(true);
    }

    case 'section': {
      const chips = doc.querySelectorAll(SELECTORS.section);
      const chip = pick(chips, Math.floor(tick / CYCLE_TICKS));
      if (chip === null) return found(false);
      click(chip);
      return found(true);
    }

    case 'mute': {
      const dots = doc.querySelectorAll(SELECTORS.mute);
      const dot = pick(dots, Math.floor(tick / CYCLE_TICKS));
      if (dot === null) return found(false);
      click(dot);
      return found(true);
    }
  }
}
