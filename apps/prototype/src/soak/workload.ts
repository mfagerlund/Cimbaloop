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
 * ❗**It drags the filter, and until R2 it dragged `gain`.** When R0 wrote this the track's filter
 * was a `<select>` — there was no knob to drag, which was half of what R2 was for — and `gain` was
 * the stand-in because the cost is identical: `sameTrack` lists `lpf` and `gain` side by side, so
 * either invalidates the same `partChain` memo in the same way. R2's signoff asks for *a filter
 * drag*, so the cycle now opens a track's panel, puts its filter into **sweep**, and drags
 * `resonance`. Strictly heavier than the step it replaces rather than merely different: a swept
 * track redraws `SweepDraw`'s 97-point path on every commit as well.
 *
 * ❗**And the step it replaces was dispatching events React discarded — for the whole of R0.**
 * `slider.value = x; dispatchEvent(new Event('input'))` reads as typing into the control. It is
 * not: react-dom installs its *own* `value` setter on every tracked input (`trackValueOnNode`),
 * and that setter updates the tracker's `currentValue` as well as the node — so
 * `updateValueIfChanged` then finds nothing changed, `getInstIfValueChanged` returns undefined,
 * and `onChange` is never called. `range` is in react-dom's `supportedInputTypes`, so this is the
 * path a slider takes. The element was found, the event was dispatched, `found: true` was recorded
 * 900 times a run, and the app heard none of it — **the flattering failure `Outcome.found` exists
 * to catch, arriving through the one door `found` cannot see.** `setValue` below calls the
 * *prototype's* setter, which the node's own property shadows, leaving the tracker stale so React
 * fires. A `<select>` is exempt and the mode switch below says so: react-dom routes `change` on a
 * select through `getTargetInstForChangeEvent`, which never consults the tracker.
 *
 * Generalisation, and it is not about this harness: **a synthetic event is only a gesture if the
 * framework agrees it happened.** Anything that drives a real app from outside has to be checked
 * against the framework's own dispatch rules, not against whether the element was there.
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
  /** One labelled control in an open popover. Which one is decided by its label — see `FIELDS`. */
  field: '.pop__field',
  /** The label inside a field. */
  label: '.pop__label',
  /**
   * 🛑 **The word itself, which stopped being the label's whole text on 2026-08-26.** D31 put the
   * per-section `here` chip *inside* `.pop__label`, so `label.textContent` became `lpf` plus the
   * chip's own text and matched no `FIELDS` entry: `filter` and `slide` found nothing, and every
   * cycle of the drag that R2's signoff is about drove air. Nothing said so — the guards below check
   * that each **class** is rendered somewhere and that the panel still *labels* a field `lpf`, and
   * both of those stayed true. A guard keyed on a control's shape cannot see the control changing
   * shape around it.
   */
  word: '.pop__word',
  /** A range input inside a field. */
  slider: '.pop__control input.slider',
  /** A dropdown inside a field. */
  pick: '.pop__control .pick',
  /** A section chip in the strip. */
  section: '.sec',
  /** A track's mute dot. */
  mute: '.row__mute',
} as const;

/**
 * ❗**The two controls the workload reaches for, named by the word on screen.** Everything else in
 * `SELECTORS` is a class; these are labels, because the alternative is adding a class to the
 * product's markup for the harness's benefit, and the label is already what identifies a control to
 * a person. The objection this replaces — *"a selector that names a field would rot silently when it
 * moves"* — was right about the silence and is answered by checking it: `soak.test.ts` greps both
 * labels out of `menus.tsx`, so a renamed field fails an ordinary test run rather than producing a
 * two-minute session that dragged nothing. Naming the field is now **required** anyway, since
 * "whatever slider the panel put on screen first" is `gain` and R2 asks for the filter.
 */
export const FIELDS = {
  /** The mode dropdown — off / fixed / sweep. */
  filter: 'lpf',
  /** The slider the drag moves. */
  drag: 'resonance',
} as const;

/** The mode the `filter` action selects. Exported so the test can look for it in the component. */
export const SWEEP_MODE = 'sweep';

/** One thing a person does. Everything here is deterministic in `tick`. */
export type Action =
  | { kind: 'paint' }
  | { kind: 'menu' }
  | { kind: 'filter' }
  | { kind: 'slide'; at: number }
  | { kind: 'close' }
  | { kind: 'section' }
  | { kind: 'mute' };

/** Driver period. 16 ms is one animation frame, i.e. the rate a real drag delivers input events. */
export const TICK_MS = 16;

/**
 * How many commits one cycle's drag should be worth — sixty input events over ~960 ms, through
 * `engine.ts`'s trailing 60 ms coalescer.
 *
 * ❗**This is the number that reads a run, and R2's first run had nothing to read.** It came back
 * `slide 900/900` with 297 parses against R0's 250 — which is consistent both with a drag that
 * arrives and is absorbed by the caches, and with a drag that never arrives while the harness counts
 * an element it found. Ceiling rather than floor deliberately: `coalesce` is trailing, so the last
 * position of a drag always commits, and a burst of `n` events over `t` ms costs `ceil(t / 60)`.
 */
export const DRAG_COMMITS = Math.ceil((60 * TICK_MS) / 60);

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
 * | 130 | put that track's filter into `sweep`, so there is a filter to drag |
 * | 150–209 | **drag the resonance slider, one input event per tick** |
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
  // ❗Five ticks after the panel opens, not the same one: the popover has to be committed before
  // anything inside it can be found. And before the drag, because `resonance` is *disabled* without
  // a cutoff and an event at a disabled input is a gesture that drove nothing.
  if (t === 130) return { kind: 'filter' };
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
 * The open panel's field carrying exactly this label, or `null`. See `FIELDS`.
 *
 * ❗**The word, not the label's whole text** — `SELECTORS.word` has the story. The fallback keeps a
 * field whose label carries no `.pop__word` findable rather than invisible, since a field this
 * cannot see is a gesture the run silently does not make.
 */
function field(doc: Document, label: string): Element | null {
  for (const el of doc.querySelectorAll(SELECTORS.field)) {
    const mark = el.querySelector(SELECTORS.word) ?? el.querySelector(SELECTORS.label);
    if (mark?.textContent?.trim() === label) return el;
  }
  return null;
}

/**
 * Set a control's value so that **React hears about it** — see the header.
 *
 * `el.value = v` runs react-dom's own setter, which updates the value tracker as a side effect, so
 * the change event that follows is discarded as a no-op. The prototype's setter is the one the
 * node's own property shadows; calling it directly leaves the tracker stale, which is the whole
 * difference between a drag and a mime. Resolved per call rather than at module scope: this file is
 * imported by a Node test run, where `HTMLInputElement` does not exist.
 *
 * Returns whether it could. ❗There is deliberately **no fallback to `el.value = v`** — that is the
 * broken path, and reinstating it under an `if` would turn a missing setter into a run that reports
 * a drag it did not deliver. A miss is the honest answer, and `verdict` voids on one.
 */
function setValue(el: HTMLInputElement, value: string): boolean {
  const native = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  if (native === undefined) return false;
  native.call(el, value);
  return true;
}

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

    case 'filter': {
      // ❗A `<select>` is the one control here that does *not* need `setValue`: react-dom routes
      // `change` on a select through `getTargetInstForChangeEvent`, which returns the instance
      // unconditionally and never consults the value tracker. Stated rather than left to look like
      // an oversight beside the slider three lines down.
      const sel = field(doc, FIELDS.filter)?.querySelector<HTMLSelectElement>(SELECTORS.pick) ?? null;
      if (sel === null || ![...sel.options].some((o) => o.value === SWEEP_MODE)) return found(false);
      sel.value = SWEEP_MODE;
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return found(true);
    }

    case 'slide': {
      // ❗**The filter's own slider, by the label the player reads** — see `FIELDS`. Not "whatever
      // range input the panel put on screen", which is `gain`: R2's signoff asks for a filter drag.
      const slider = field(doc, FIELDS.drag)?.querySelector<HTMLInputElement>(SELECTORS.slider) ?? null;
      // ❗`disabled` is a **miss**, not a hit. Resonance does nothing without a cutoff — superdough
      // wraps its whole filter block in `if (fx.cutoff !== undefined)` — so the panel disables it,
      // and a disabled input swallows the event silently. Reporting `found` there would be the
      // harness's own flattering failure: a drag that drove nothing, counted as a drag.
      if (slider === null || slider.disabled) return found(false);
      const min = Number(slider.min || 0);
      const max = Number(slider.max || 1);
      const step = Number(slider.step || 0.01);
      // A sweep across the range and back, so the value genuinely changes on every event — React
      // bails on a re-render when the value it is handed is the one it already has.
      const phase = action.at / 60;
      const raw = min + (max - min) * (phase < 0.5 ? phase * 2 : 2 - phase * 2);
      if (!setValue(slider, String(Math.round(raw / step) * step))) return found(false);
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
