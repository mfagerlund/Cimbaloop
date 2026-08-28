/**
 * The grid.
 *
 * The gesture that matters most is **drag to paint** — n events per gesture instead of one. That is
 * the whole feel of a drum machine, and the reason the tile board lost: a veteran types
 * `s("bd*2 [~ sn] hh*4")` in one motion, and a UI that costs one click per event never catches up.
 *
 * ## Three gestures, and nothing else on the cell
 *
 * Left click sets or clears, and dragging paints. **1–9 while hovering** turns a step into a roll,
 * **0** clears it. **Right click** opens the step's panel — sample, gain, speed, filter, hits.
 *
 * ❗The hover-revealed `▲▼` that used to do subdivision are gone: they did not work. A React
 * `onClick` needs a `pointerdown` and a `pointerup` on the same element, and the cell they sat on
 * unmounted them between the two — `pointerdown` painted, the paint re-rendered the row, and by
 * `pointerup` the button was a different node. A control that only exists while hovered is a
 * control that a click can dismantle underneath itself, which is why the replacement is a panel
 * that stays open.
 *
 * ## Width belongs to the steps
 *
 * Everything used less than every few seconds lives in a popover. At sixteen steps the row's
 * pickers were taking more width than the music, and cells too narrow to hit are a worse problem
 * than a control one click further away.
 *
 * ❗**Cells are a fixed size and the grid scrolls.** They used to stretch to fill the row, which
 * quietly coupled cell width to everything beside the cells: a wider sound name, or the spread
 * button growing from `spread` to `spread 3/8`, resized the tools column and every cell in that
 * row moved a pixel or two — so rows no longer lined up vertically, which is the one thing a step
 * grid has to get right. Now the step column is `steps × cell` for the *longest* row, identical on
 * every row, and anything that does not fit scrolls. That is also what lets a row be 32 steps long.
 *
 * ## A pitched row is the same three gestures with a different axis
 *
 * | | drum row | pitched row |
 * |---|---|---|
 * | click / drag | on / off | place / erase, at the degree the drag started from |
 * | wheel | ± one hit | ± one scale degree |
 * | shift + wheel | — | lengthen / shorten the tie |
 * | digits | 1–9 hits, 0 clears | 0–9 **is** the degree; shift for below the root |
 * | `T` | — | hold the note longer; shift shortens |
 * | `C` | — | stack a triad on the step; shift takes it back to one note |
 * | Backspace | clear | clear |
 *
 * ❗**`0` means opposite things on the two kinds of row, and that is deliberate.** On a drum row it
 * is "no hits", which is the only thing zero hits can mean. On a pitched row degree 0 is the
 * *tonic* — the most-used note in the scale — and mapping the `1` key to it instead would put a
 * number on screen that is not the number in the emitted source. Backspace clears on both, so the
 * gesture that means "remove this" is the one that is the same everywhere.
 *
 * ❗**A tied cell is still rendered.** It would be tidier to draw one wide cell spanning its steps,
 * and it would break the grid: every row is laid out on the same `--steps` columns, and the whole
 * point of the fixed cell size is that step 5 of row 1 is directly above step 5 of row 4. So a
 * covered cell keeps its box and loses its right border, which reads as one long note and stays in
 * its column.
 */
import type { CSSProperties, JSX, RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';
import { type Anchor, anchorAt } from './Popover.tsx';
import { CellMenu, LengthMenu, RowMenu, SpreadMenu } from './menus.tsx';
import {
  type Cell,
  type CellControl,
  type ChordEdit,
  type Loop,
  NUDGE_DENOM,
  type Row,
  cellDegrees,
  cellRoot,
  headCell,
  isCustom,
  litCells,
  matchedSpread,
  noteAt,
  rowText,
  shiftSteps,
  slotsOf,
  growPlan,
  lengthStops,
  snapLength,
  tieCells,
} from '@cimbaloop/sequencer-model/model';
import { type Touches, actorHue } from './presence.ts';
import { type DropMark, type RowSpan, dropIndex, dropMark, stillTheSame } from './reorder.ts';
import { type Move, type MoveClick, type Resize, Roll, type RollDrag, resizeSteps } from './Roll.tsx';
import { SoundMenu } from './SoundMenu.tsx';
import { melodicHint, melodicVariantCount } from '@cimbaloop/sequencer-model/instruments';
import { sampleFile, soundHint, variantCount } from '@cimbaloop/sequencer-model/samples';
import { underAModal } from './modality.ts';

export interface GridProps {
  /**
   * Whether editing is refused right now — reconnecting, read-only, or evicted.
   *
   * 🛑 **It is `inert` on the root and not a `disabled` on each control, because the list of
   * controls is exactly the thing that rots.** `loop.css` had `.shell--held .sections`, naming a
   * class the markup does not have, and so the arrangement was never held at all: `+ section`,
   * `duplicate`, `repeat this pass`, the name field and the bar count all stayed live under a rule
   * that looked like it covered them. Enumerating them here would have the same failure mode one
   * layer in — a new control is live until somebody remembers it.
   *
   * ❗**And `pointer-events: none` is not a lock.** It stops the pointer and leaves the tab order
   * untouched, so every one of those controls was still reachable with Tab and still fired on
   * Enter. `inert` is the primitive that means what the stylesheet was trying to say: out of hit
   * testing, out of the tab order, out of the accessibility tree, for the whole subtree. The CSS
   * still runs — it is what makes the refusal *visible* — but it is no longer what enforces it.
   */
  held?: boolean | undefined;
  loop: Loop;
  /**
   * Which step of the cycle is sounding, counted on the global grid — or `null` when stopped.
   * A step and not a position: see `App.tsx`, where the difference is 60 renders a second.
   */
  step: number | null;
  /** The per-row `s("…")` readout. Off by default — the footer already shows the whole loop. */
  showText: boolean;
  /** Every row temporarily muted, so the sound browser can audition against silence. */
  hushed: boolean;
  onHush: (on: boolean) => void;
  /**
   * Tracks that are **deliberately silent in the section on screen** — a `null` slot (§2.3).
   *
   * ❗Not the same fact as `Row.muted` and drawn differently on purpose. Mute is a property of the
   * track, everywhere, for as long as it is set; this is a property of *this section*, and the
   * chorus may well want the same track loud. Collapsing the two into one field was the reading
   * `resolve` refuses, because it round-trips wrong: unmuting in the verse would unmute the whole
   * song. The row is still drawn and still paintable — painting into it is how a track stops being
   * silent here, and a track you cannot paint into is one that looks broken.
   */
  silent: ReadonlySet<string>;
  onSilence: (id: string, silent: boolean) => void;
  /** The section the grid is showing — the `here` chip names it, and takes its colour. */
  section: { name: string; hue: number };
  /**
   * D31 — which mix fields each track overrides in the section on screen, and the two gestures.
   *
   * ❗**`null` means "there is nowhere for *here* to mean anything"**, which is a one-section song,
   * not "nothing is overridden". The empty case is `{}`: every chip drawn, none lit. Collapsing the
   * two would hide the affordance in exactly the song where somebody is about to add a section.
   */
  mix: {
    of: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
    /** Give this section its own value for one field, starting from the one on screen. */
    onOverride: (trackId: string, field: string) => void;
    /** Stop overriding it — the track's value comes back. */
    onFollow: (trackId: string, field: string) => void;
  } | null;
  /**
   * Tracks that are soloed. Empty means everything plays.
   *
   * ❗A third silencing fact, and all three are drawn differently because they undo differently:
   * `muted` is the track's own, `silent` is this section's, and this one is a *listening* state
   * that belongs to no track in particular — the rows it quiets are not changed by it at all.
   */
  soloed: ReadonlySet<string>;
  onSolo: (id: string) => void;
  /**
   * Attach this row's level meter — `useMeters`, given a row id and handing back a `ref`.
   *
   * ❗**A bound callback rather than an orbit, and the grid is better off not knowing.** The meter
   * taps superdough's per-orbit bus, and the orbit lives on `Track`, not on `Row` — a `Row`'s id
   * *is* its track's, which is exactly what makes the orbit stable, so the lookup belongs to
   * whoever is holding the song. Handed the number instead, this file would need the mapping, and a
   * component whose whole job is drawing steps would have acquired an opinion about the mixer.
   *
   * ❗**The level never arrives as a prop, and that is P1 rather than taste.** A number that moved
   * through here would re-render every row twenty-five times a second; the hook writes a custom
   * property straight onto the element instead, and CSS turns it into a compositor-only transform.
   * React draws a row when the *song* changes, exactly as before.
   */
  bindMeter: (rowId: string) => (el: HTMLElement | null) => void;
  /** `degs` is the pitched row's other half of a click — which notes to place. Ignored on a drum row. */
  onPaint: (id: string, index: number, on: boolean, degs?: number[]) => void;
  onSub: (id: string, index: number, sub: number) => void;
  /** Replace a step's notes — the number keys and the step panel. Empty clears the step. */
  onDegrees: (id: string, index: number, degs: number[]) => void;
  /** Add or remove one note at a step — the roll's click. */
  onToggleDegree: (id: string, index: number, deg: number) => void;
  /**
   * The roll's vertical drag — one note, or the whole chord when the note grabbed is its bass. Not
   * `onTranspose`, which always moves the whole step: dragging a note *out* of a chord is how you
   * revoice one, and that has to leave the others alone. `dragNoteRow` owns which of the two it is,
   * so the roll's preview and this release cannot disagree about it.
   */
  onDragNote: (id: string, index: number, from: number, to: number) => void;
  /** Relative — the wheel. Separate so the clamp sees the sum rather than the delta. */
  onTranspose: (id: string, index: number, by: number) => void;
  /**
   * Set a note's length. ❗`steps` is the **total**, `1` meaning no tie — not the extra steps that
   * `Cell.hold` stores. Every caller here is a gesture that reasons about the bar it can see, and
   * the two units differing by one silently is the kind of thing that scores as an off-by-one in
   * five places at once.
   */
  onHold: (id: string, at: number, steps: number) => void;
  /** Every note in the row, up or down the scale. */
  onRowTranspose: (id: string, by: number) => void;
  /**
   * Build, voice or take apart the chord on one step — the step panel's buttons and <kbd>C</kbd>.
   * An edit that does not fit is declined by the model, so the panel disables the button rather
   * than letting the press do nothing.
   */
  onChordStep: (id: string, index: number, edit: ChordEdit, root?: number) => void;
  /** The same edit on every lit step of a row — a line becomes a progression. */
  onChordRow: (id: string, edit: ChordEdit) => void;
  onCell: (id: string, index: number, patch: Partial<Cell>) => void;
  onCellClear: (id: string, index: number, key: CellControl) => void;
  onCellReset: (id: string, index: number) => void;
  onRow: (id: string, patch: Partial<Row>) => void;
  /** Name and variant together — the sound browser never changes one without meaning the other. */
  onVoice: (id: string, sound: string, variant: number) => void;
  onLength: (id: string, length: number) => void;
  /** `times` copies of the row end to end — the picker cannot express this, it pads with rests. */
  onRepeat: (id: string, times: number) => void;
  onSpread: (id: string, hits: number) => void;
  /** Roll the row's steps. The **seed is the caller's** — see `Editor.tsx`'s `onDice`. */
  onDice: (id: string) => void;
  /** Up or down the stack — `-1` is towards the top. Declined at either end by the model. */
  onMove: (id: string, by: number) => void;
  onClear: (id: string) => void;
  onRemove: (id: string) => void;
  /** Which panel is open — see `Menu`. State, so that anything anywhere can open one. */
  menu: Menu | null;
  onMenu: (m: Menu | null) => void;
  /**
   * What somebody **else** last changed — `presence.ts`. `NO_TOUCHES` when working alone.
   *
   * ❗Required rather than optional, deliberately. An optional prop nobody passes is a feature that
   * silently does not exist, and this one's entire job is to stop a change going unnoticed.
   */
  remote: Touches;
}

/** Which cell the pointer is over, so a number key knows what it is talking about. */
interface Hover {
  id: string;
  index: number;
  /** The lane, when the pointer is in an open roll — `C` roots its chord there. Never set by the
   *  compact row, where a cell is a step and nothing more. */
  deg?: number;
}

/**
 * Which panel is open, and over what.
 *
 * ❗**Owned by `App`, not by this component**, and the reason is the add buttons. Adding a track
 * opens the sound browser *on it*, which needs the new row's id in the same event that made it — so
 * for as long as this state lived here, the buttons had to live here too, in a bar under the grid,
 * because that is where the popover was. They belong in the transport with everything else that acts
 * on the loop rather than on a track. Held one level up, a panel can be opened from anywhere.
 *
 * `loop` is the odd one out: every other kind names a row, and `App` renders that one itself.
 */
export type Menu =
  /** `deg` is set only when the panel was opened from a **roll lane**, and is the root a chord
   *  placed at a dark step is built on. See `stackCell`. */
  | { kind: 'cell'; id: string; index: number; anchor: Anchor; deg?: number }
  | { kind: 'row'; id: string; anchor: Anchor }
  | { kind: 'sound'; id: string; anchor: Anchor }
  /**
   * The sound browser **detached from any track** — the transport's route in.
   *
   * ❗**It carries a `Row` that is not in the song, and that is the whole trick.** The panel is built
   * around a row: which catalogue to show, what speed and filter to audition through, and which root
   * to preview a sampled melodic voice at (`rootMidi`, and see `PreviewVoice.note` — for a sample the
   * octave is a *different sound*, not a transposition). Handing it a scratch row means detached mode
   * needs no second code path through any of that; the two modes differ only in where a click goes.
   *
   * Nothing persists it and nothing validates it: it dies with the panel, and the only thing it can
   * ever become is the argument to `addTrack`.
   */
  | { kind: 'browse'; row: Row; anchor: Anchor; added: number }
  | { kind: 'spread'; id: string; anchor: Anchor }
  | { kind: 'length'; id: string; anchor: Anchor }
  /** The loop's own panel — tempo, grid, key, preset, and the two switches. No row. */
  | { kind: 'loop'; anchor: Anchor };

/**
 * 🛑 **Which open panel does not survive editing being refused.**
 *
 * The grid itself goes `inert` when `held` — root, not per-control, for the reason `GridProps.held`
 * gives — but these panels are rendered as **siblings of it**, outside that subtree, and four of
 * them were handed no `canEdit` at all. So a step panel or a row panel open at the moment the socket
 * drops (or a role is pushed down, or the bell rings) kept every control it had: dice, clear, remove
 * a track, the whole step editor. Since `CollabSession.send` learned to refuse, pressing one of them
 * does nothing whatever — which is *renders, looks right, does nothing*, the exact shape
 * `smoke.mjs` exists for, arriving through a panel that was already open.
 *
 * ❗**Closed rather than disabled, and the membership is the rule rather than a list.** A panel that
 * takes a `canEdit` has answered the question — `sound` and `browse` audition, `loop` carries
 * `download` and `export`, and all three are deliberately live while held (`menus.tsx`). A panel
 * that takes none has *not* answered it, and enumerating its controls here is the enumeration
 * `GridProps.held` refuses to make. `held.test.ts` holds the two sets against the markup, so a new
 * panel is in one of them by construction: gated, or gone when the editor is.
 */
export const HOLD_CLOSES: ReadonlySet<Menu['kind']> = new Set<Menu['kind']>(['cell', 'row', 'length', 'spread']);

/**
 * What a drag is currently doing.
 *
 * ❗It carries the **degree**, not just the on/off, and that is what makes a pitched drag useful:
 * the note is captured from the cell the drag started on, so dragging away from a placed note
 * repeats it across the steps you sweep — which is most of what a bass line is. Starting on an
 * empty cell repeats whatever that cell last held, so a cleared note comes back where it was.
 */
interface Painting {
  on: boolean;
  degs: number[];
}

/** A track on its way to a new place in the stack. Indices into `loop.rows`, not ids: `from` is what
 *  makes the move relative, and `to` is what the insertion line is drawn from. */
interface TrackDrag {
  id: string;
  from: number;
  to: number;
  /** The stack as it was at the press. See `stillTheSame` — an index means nothing without it. */
  ids: readonly string[];
}

/**
 * Every row's vertical extent, in page coordinates, read from the grip that was just pressed.
 *
 * ❗**Page, not client**, and `:scope > .row` rather than a descendant search. The first is because a
 * drag near the foot of the window can scroll it, and client coordinates would then describe a layout
 * that has moved; the second because a `.row` is not the only thing in the grid that could ever carry
 * that class, and a stray match silently shifts every index by one.
 */
function measureRows(grip: Element): RowSpan[] {
  const grid = grip.closest('.grid');
  if (grid === null) return [];
  return [...grid.querySelectorAll(':scope > .row')].map((el) => {
    const box = el.getBoundingClientRect();
    return { top: box.top + window.scrollY, bottom: box.bottom + window.scrollY };
  });
}

export function Grid(props: GridProps): JSX.Element {
  const painting = useRef<Painting | null>(null);
  const hover = useRef<Hover | null>(null);
  const rollDrag = useRef<RollDrag | null>(null);
  const { menu, onMenu: setMenu } = props;
  /**
   * Which pitched rows are expanded into a roll.
   *
   * ❗Component state, deliberately **not** part of `Loop`. Whether a row is open is a property of
   * this session's attention, not of the music: it does not belong in the document, in a preset, or
   * in the URL a loop would one day be shared by. Two people opening the same loop should not be
   * made to inherit each other's scroll position.
   */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const toggleRoll = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  /**
   * The note-length drag, held as **state** so the roll can draw the result before it happens —
   * see `Resize`. It lives here rather than in `Roll` because the release that commits it lands on
   * the grid, and often outside the row it started in.
   */
  const [resize, setResize] = useState<Resize | null>(null);
  /** The note-transpose drag, state for the same reason `resize` is — it draws before it commits. */
  const [move, setMove] = useState<Move | null>(null);

  /**
   * The length anchor's drag — `.row__size`, and the reason the ghosts past a row's end stopped
   * being buttons.
   *
   * ❗**`to` is the *snapped* length, not the column under the pointer**, so what is drawn is what
   * will be committed. Keeping the raw column here and snapping at the end would mean the row can
   * preview a length it never lands on, which is the same class of bug as a confirmation whose
   * sentence describes a different edit from the one it performs (`wouldLose`).
   *
   * ❗State rather than a ref, because this one *draws*: the ghosts fill in behind it. The whole
   * gesture is `pointerenter` on boxes that already exist — the pattern `resize` and `move` use — so
   * nothing here runs per pointer move, which on this thread is the difference between a preview and
   * a dropped scheduler tick.
   */
  const [sizing, setSizing] = useState<{ id: string; to: number } | null>(null);
  /**
   * ❗**The same drag, in a ref, because the release arrives more than once.** A captured pointer
   * dispatches `pointerup` at the anchor — which bubbles to this grid's own `onPointerUp` — and then
   * `lostpointercapture` after it. All of them run in one batch, so all of them read the *same*
   * stale `sizing`, and the first build committed ×2 twice: an 8-step row released at 16 came back
   * 32. Reading and clearing this ref makes the commit happen once no matter how many routes call
   * it, and it keeps the side effect out of a state updater, which React is entitled to run twice.
   */
  const sizingNow = useRef<{ id: string; to: number } | null>(null);

  /**
   * Commit a new length, choosing the edit from the number — `growPlan`. One function because the
   * drag's release and the anchor's arrow key are the same act arriving by two routes, and a second
   * copy of "is this a whole multiple?" is a second place for it to be answered differently.
   */
  const applySize = (id: string, length: number): void => {
    const row = props.loop.rows.find((r) => r.id === id);
    if (row === undefined || length === row.cells.length) return;
    const plan = growPlan(row, length);
    if (plan.kind === 'repeat') props.onRepeat(id, plan.times);
    else props.onLength(id, plan.length);
  };

  /**
   * The track being dragged into place, and where it would land. State, because the insertion line
   * is drawn from it; **only the index is in it**, and that is the whole reason this is affordable.
   *
   * ❗A drag reports a position sixty times a second and this editor cannot afford sixty renders —
   * the scheduler shares the main thread, and the last three things that ran per frame all ended as
   * `skip query: too late` in the console. So `to` is a *row index*, updated only when it actually
   * changes: at most one render per row crossed, which is the same answer the playhead reached (report
   * the step, not the float) and the same one `onMoveTo` reached one gesture over.
   */
  const [drag, setDrag] = useState<TrackDrag | null>(null);
  /**
   * Every row's box, measured once at the press — see `reorder.ts`. A ref rather than state because
   * nothing draws it, and re-measuring per move would put a forced layout back in the frame budget
   * this was arranged to keep out of.
   */
  const spans = useRef<readonly RowSpan[]>([]);

  /**
   * ❗**Reordering a keyed list blurs the control that did it, and only in one direction.**
   *
   * React reconciles by key, so a reorder *moves* the existing DOM node with `insertBefore` — whose
   * spec'd remove-then-insert steps reset the focused area to the body. Which node moves is decided
   * by React's `lastPlacedIndex`, and it is asymmetric: moving a track **down** re-inserts the
   * dragged row and blurs its grip, while moving it **up** re-inserts the row it passed and focus
   * survives. So ↓ worked exactly once and then scrolled the page, ↑ repeated fine — the hardest
   * possible shape to report, on the route that exists so the drag is not the only way.
   *
   * The element is the same object either way (the key is stable), so holding it across the commit
   * and re-focusing is enough. An effect with no dependency list, because the thing being waited for
   * is *the commit* and not any particular value; it costs one null check per render.
   */
  const refocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    const el = refocus.current;
    refocus.current = null;
    // Only if the element is still in the document — a row can be deleted between the two.
    if (el !== null && el.isConnected) el.focus();
  });

  const startDrag = (id: string, grip: Element, y: number) => {
    const boxes = measureRows(grip);
    const from = props.loop.rows.findIndex((r) => r.id === id);
    // The DOM and the model disagreeing means the spans name rows that are not these rows, and every
    // index derived from them would be off. Declining to start is the only honest answer.
    if (from < 0 || boxes.length !== props.loop.rows.length) return;
    spans.current = boxes;
    setDrag({ id, from, to: dropIndex(boxes, y), ids: props.loop.rows.map((r) => r.id) });
  };

  const dragTo = (y: number) =>
    setDrag((d) => {
      if (d === null) return d;
      const to = dropIndex(spans.current, y);
      // Identically when it has not moved, so React bails and the render does not happen.
      return to === d.to ? d : { ...d, to };
    });

  /**
   * The drag, but only while it still describes the stack on screen.
   *
   * ❗Undo is a **window** listener, so ctrl+Z is live for the whole gesture and pointer capture does
   * nothing about it. `stillTheSame` says why that matters; the effect here is that a stale drag
   * draws no line and commits nothing, rather than promising a gap the release cannot use.
   */
  const live = drag !== null && stillTheSame(drag.ids, props.loop.rows) ? drag : null;

  const endDrag = () => {
    // Read from the render, never from inside an updater — `stop` above says why. `by`, because the
    // model's verb is relative and it is the model that decides whether the move applies.
    if (live !== null && live.to !== live.from) props.onMove(live.id, live.to - live.from);
    setDrag(null);
  };

  const stop = () => {
    painting.current = null;
    // ❗Read from the render's own state, not from inside a state updater: these commit real edits,
    // and a side effect in an updater is one React is entitled to run twice. `stop` is rebuilt every
    // render, so the values it closes over are the current ones.
    if (resize !== null) {
      props.onHold(resize.id, resize.at, resizeSteps(resize));
      setResize(null);
    }
    if (move !== null) {
      // Moved, or not moved — the press on a note's body means one or the other and never both.
      // Dragging away and back lands on `to === deg`, which is a deliberate no-op rather than the
      // click: you did drag, and you undid it.
      if (move.moved) {
        if (move.to !== move.deg) props.onDragNote(move.id, move.at, move.deg, move.to);
      } else if (move.click.kind === 'remove') {
        props.onToggleDegree(move.id, move.at, move.deg);
      } else {
        props.onHold(move.id, move.at, move.click.steps);
      }
      setMove(null);
    }
    /**
     * ❗**A promise still standing here is one nothing released, so it is abandoned, not applied.**
     *
     * This committed at first, and it was wrong in a way only the keyboard could show: the arrows
     * leave a *pending* length on the row, and this runs on every `pointerup` anywhere in the grid —
     * so a click on an unrelated cell committed whatever the arrows had reached. A cell's
     * `pointerdown` calls `preventDefault`, so the anchor never even blurred; the length simply
     * changed under a press that had nothing to do with it.
     *
     * A drag never reaches this branch with anything to do. `pointerup` fires at the anchor first
     * and bubbles here second, and the anchor's own handler has already read and cleared the ref —
     * which is the same guard that keeps `lostpointercapture` from committing a second time.
     */
    if (sizingNow.current !== null) {
      sizingNow.current = null;
      setSizing(null);
    }
  };

  // Digits act on the hovered cell; what they mean depends on the kind of row — hits on a drum row,
  // the degree itself on a pitched one. See the header for why `0` is allowed to differ.
  //
  // Listening on the window rather than the cell keeps it working without the cell having to hold
  // focus, which painting steals. With the step panel open the keys aim at *its* cell instead — the
  // panel covers the grid, so there is no hover to read, and typing 3 at an open panel obviously
  // means that step.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // ❗**A digit typed into a panel on top of this grid must not paint a cell underneath it.**
      // That used to be enforced from the other end, by `Modal` stopping propagation for every key
      // on `window` in the capture phase — which also killed every React handler in the app. The
      // relationship is stated here instead: `modality.ts`.
      if (underAModal()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target: Hover | null =
        menu?.kind === 'cell'
          ? { id: menu.id, index: menu.index, ...(menu.deg === undefined ? {} : { deg: menu.deg }) }
          : menu === null
            ? hover.current
            : null;
      if (target === null) return;
      const row = props.loop.rows.find((r) => r.id === target.id);
      if (row === undefined) return;

      if (e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        props.onPaint(target.id, target.index, false);
        return;
      }
      if (e.key >= '0' && e.key <= '9') {
        e.preventDefault();
        const n = Number(e.key);
        if (!row.pitched) {
          // Unchanged: 1–9 are hits and 0 is "none", which is the only reading zero hits has.
          if (n === 0) props.onPaint(target.id, target.index, false);
          else props.onSub(target.id, target.index, n);
          return;
        }
        // Shift reaches below the root without the row having to change octave. `-0` is the tonic
        // either way, so shift on `0` is harmless rather than a special case.
        //
        // ❗Replaces the step rather than adding to it, chord or not: typing `5` at a step means
        // "this step is a 5". A chord is not built by overloading the digits — `C` below stacks one
        // on whatever the step already holds, which composes with this rather than competing: type
        // the root, press `C`.
        props.onDegrees(target.id, target.index, [e.shiftKey ? -n : n]);
        return;
      }
      // `C` stacks a triad on the hovered step, `shift+C` takes it back to one note. Its own key for
      // the same reason `T` has one: it is a pitched idea with no drum-row equivalent, and the two
      // chord gestures worth having from the keyboard are "make this a chord" and "undo that".
      if (row.pitched && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
        props.onChordStep(
          target.id,
          target.index,
          e.shiftKey ? { kind: 'unstack' } : { kind: 'stack', notes: 3 },
          // In an open roll the pointer is on a pitch, so a chord placed at a rest is rooted there
          // rather than on the tonic — the same answer right-clicking that lane gives.
          target.deg,
        );
        return;
      }
      // A tie is the one pitched idea with no equivalent on a drum row, so it gets its own key
      // rather than overloading one. `t` extends, `shift+T` shortens.
      //
      // ❗Two things it has to do that the first version did not. It aims at the **note**, not the
      // cell under the pointer: `T` over the tail of a held note used to call `setHold` on a covered
      // cell, which lights it — so the key that lengthens a note could cut it in two. And it counts
      // from the note's **resolved** length rather than its stored `hold`, so a press always moves
      // the bar on screen by one; from the request, a tie truncated to 2 by a note in the way would
      // silently climb 5, 6, 7 with nothing changing.
      if (row.pitched && (e.key === 't' || e.key === 'T')) {
        e.preventDefault();
        const { at, steps } = noteAt(row, target.index);
        props.onHold(target.id, at, Math.max(1, steps + (e.shiftKey ? -1 : 1)));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props, menu]);

  // The row a panel is open over — `null` for the two panels that name no track: the loop's own, and
  // the detached sound browser. `App` renders both, and every guard below therefore falls through.
  // Derived once because three places ask the question and a fourth is one panel away.
  const rowId = menu === null || menu.kind === 'loop' || menu.kind === 'browse' ? null : menu.id;
  const open = rowId === null ? undefined : props.loop.rows.find((r) => r.id === rowId);
  const close = () => setMenu(null);
  /**
   * The step column is the same width on every row — the longest row's — so the columns line up
   * vertically whatever else a row happens to be carrying.
   *
   * ❗**A drag in progress widens it to that row's whole runway**, and it has to: the anchor is
   * driven by `pointerenter` on the ghost boxes, so a ghost that is not drawn is a length the drag
   * cannot reach. Capping at the loop's current width would have made the widest row a ceiling on
   * every other row's growth — the one row you could never lengthen would be the longest one.
   */
  const runway = (() => {
    if (sizing === null) return 0;
    const row = props.loop.rows.find((r) => r.id === sizing.id);
    return row === undefined ? 0 : (lengthStops(row).at(-1) ?? 0);
  })();
  const widest = Math.max(props.loop.base, runway, ...props.loop.rows.map((r) => r.cells.length));

  return (
    <>
      <div
        /**
         * ❗**`grid--down` is on for exactly the downbeat and off for the rest of the cycle**, and
         * the asymmetry in `loop.css` is what turns that into a breath: the lit direction is 30ms,
         * the resting direction is a whole second. So the rig brightens the instant the loop comes
         * round and settles across the bar, and the settling costs nothing — a transition on the
         * resting rule runs by itself when the class goes.
         *
         * ❗**Driven by the step, not by a clock.** No animation to keep in sync with the audio and
         * nothing that drifts: `props.step` is already recomputed only when the head crosses a step,
         * so the breath lands on the same instant the playhead does, at whatever tempo, including
         * after a tempo change mid-loop. A CSS animation with a duration derived from `cps` would
         * have been the obvious build and it would drift, and re-syncing it means restarting an
         * animation from React every cycle — a frame-timed job on the thread the scheduler needs.
         */
        className={`grid ${props.step === 0 ? 'grid--down' : ''}`}
        inert={props.held === true}
        // `--base` is the cycle in steps, and it is what the strongest grid rule is drawn on — see
        // `loop.css`. The other two weights are fixed (every step, every four); only this one is a
        // property of the music rather than of the eye.
        style={{ '--steps': String(widest), '--base': String(props.loop.base) } as CSSProperties}
        onPointerUp={stop}
        onPointerLeave={stop}
      >
        {/* ❗The grid rules, as one element over the whole grid rather than a background per row —
            see `.grid__rules`. It is `pointer-events: none` and covers every cell there is, so if it
            ever stops being that, the entire grid stops taking clicks. */}
        <div className="grid__rules" aria-hidden="true" />
        {props.loop.rows.map((row, at) => (
          <RowView
            key={row.id}
            {...props}
            row={row}
            base={props.loop.base}
            widest={widest}
            sizing={sizing?.id === row.id ? sizing.to : null}
            onSizeStart={() => {
              sizingNow.current = { id: row.id, to: row.cells.length };
              setSizing(sizingNow.current);
            }}
            // ❗Snapped here, at the edge, so `sizing.to` is only ever a length the model will
            // accept — see `snapLength`. The guard rail is not a nicety: a free anchor is the only
            // door in the app to a 25-step track, and the `len` panel would open on one with no
            // button selected.
            onSizeTo={(columns) => {
              const s = sizingNow.current;
              if (s === null || s.id !== row.id) return;
              const to = snapLength(row, columns);
              if (to === s.to) return;
              sizingNow.current = { ...s, to };
              setSizing(sizingNow.current);
            }}
            // ❗The anchor's own release, and the **only** thing that commits a length. The grid's
            // shared `stop` deliberately does not — see it for the press that used to.
            onSizeEnd={() => {
              const size = sizingNow.current;
              if (size === null) return;
              // Cleared first: this release arrives more than once. See `sizingNow`.
              sizingNow.current = null;
              // ❗Nothing is asked. Growing loses nothing, and shrinking has had the steps it will
              // destroy struck through on screen for the length of the gesture — which is the fact
              // `wouldLose` has to *ask* about from a panel that covers them. See `growPlan`.
              applySize(size.id, size.to);
              setSizing(null);
            }}
            onSizeCancel={() => {
              sizingNow.current = null;
              setSizing(null);
            }}
            at={at}
            count={props.loop.rows.length}
            onRefocus={(el) => {
              refocus.current = el;
            }}
            dragging={live?.id === row.id}
            // ❗Asked of `dropMark`, not re-derived from the pointer here. Two views computing the
            // same fact is two views that eventually disagree, and this one has no artefact to
            // inspect afterwards: the line either promised the gap the release used, or it lied.
            mark={live === null ? null : dropMark(live, at)}
            onReorderStart={(grip, y) => startDrag(row.id, grip, y)}
            onReorderTo={dragTo}
            onReorderEnd={endDrag}
            onReorderCancel={() => setDrag(null)}
            painting={painting}
            hover={hover}
            rollDrag={rollDrag}
            resize={resize?.id === row.id ? resize : null}
            onResizeStart={(at, from) => setResize({ id: row.id, at, to: at, from, moved: false })}
            onResizeTo={(to) => setResize((r) => (r === null ? null : { ...r, to, moved: true }))}
            move={move?.id === row.id ? move : null}
            onMoveStart={(at, deg, click) =>
              setMove({ id: row.id, at, deg, to: deg, moved: false, click })
            }
            // ❗Only when the degree actually changes. Marking a move on *any* box entered would let
            // a two-pixel horizontal wiggle turn "click this note to delete it" into a silent no-op.
            onMoveTo={(deg) =>
              setMove((m) => (m === null || m.to === deg ? m : { ...m, to: deg, moved: true }))
            }
            open={expanded.has(row.id)}
            // ❗Which track the open panel belongs to, said in the grid rather than only in the
            // panel. A popover opens at the pointer and is then pushed back inside the viewport, so
            // where it lands stops being an answer; and `spread — 16 steps` is true of any track.
            // Naming the sound in the title is the other half, and cannot separate two `bd` tracks.
            panel={rowId === row.id}
            onToggleRoll={() => toggleRoll(row.id)}
            onOpen={setMenu}
          />
        ))}
      </div>

      {menu !== null && open !== undefined && menu.kind === 'cell' && (
        <CellMenu
          row={open}
          index={menu.index}
          loopKey={props.loop.key}
          anchor={menu.anchor}
          onClose={close}
          onPaint={(on) => props.onPaint(menu.id, menu.index, on)}
          onSub={(sub) => props.onSub(menu.id, menu.index, sub)}
          onHold={(hold) => props.onHold(menu.id, menu.index, hold)}
          onDegrees={(degs) => props.onDegrees(menu.id, menu.index, degs)}
          onTranspose={(by) => props.onTranspose(menu.id, menu.index, by)}
          root={menu.deg}
          onChord={(edit) => props.onChordStep(menu.id, menu.index, edit, menu.deg)}
          onSet={(patch) => props.onCell(menu.id, menu.index, patch)}
          onClearControl={(key) => props.onCellClear(menu.id, menu.index, key)}
          onClearCell={() => props.onCellReset(menu.id, menu.index)}
        />
      )}
      {menu !== null && open !== undefined && menu.kind === 'row' && (
        <RowMenu
          row={open}
          base={props.loop.base}
          loopKey={props.loop.key}
          anchor={menu.anchor}
          mix={
            props.mix === null
              ? null
              : {
                  fields: Object.keys(props.mix.of[menu.id] ?? {}),
                  section: props.section,
                  onSet: (field) => props.mix?.onOverride(menu.id, field),
                  onClear: (field) => props.mix?.onFollow(menu.id, field),
                }
          }
          onClose={close}
          onRow={(patch) => props.onRow(menu.id, patch)}
          onTranspose={(by) => props.onRowTranspose(menu.id, by)}
          onChord={(edit) => props.onChordRow(menu.id, edit)}
          onDice={() => props.onDice(menu.id)}
          onClear={() => props.onClear(menu.id)}
          onRemove={() => props.onRemove(menu.id)}
        />
      )}
      {menu !== null && open !== undefined && menu.kind === 'sound' && (
        <SoundMenu
          canEdit={props.held !== true}
          row={open}
          loopKey={props.loop.key}
          anchor={menu.anchor}
          hushed={props.hushed}
          onClose={close}
          onHush={props.onHush}
          // Attached: a click *is* the edit. There is no add button in this mode — making a track is
          // what the detached browser is for, and this one already has a track.
          onPick={(sound, variant) => props.onVoice(menu.id, sound, variant)}
        />
      )}
      {menu !== null && open !== undefined && menu.kind === 'length' && (
        <LengthMenu
          row={open}
          base={props.loop.base}
          anchor={menu.anchor}
          onClose={close}
          onLength={(n) => props.onLength(menu.id, n)}
          onRepeat={(times) => props.onRepeat(menu.id, times)}
        />
      )}
      {menu !== null && open !== undefined && menu.kind === 'spread' && (
        <SpreadMenu
          row={open}
          anchor={menu.anchor}
          onClose={close}
          onApply={(hits) => props.onSpread(menu.id, hits)}
        />
      )}
    </>
  );
}

function RowView({
  loop,
  row,
  base,
  widest,
  sizing,
  onSizeStart,
  onSizeTo,
  onSizeEnd,
  onSizeCancel,
  step,
  showText,
  painting,
  hover,
  rollDrag,
  resize,
  onResizeStart,
  onResizeTo,
  move,
  onMoveStart,
  onMoveTo,
  open,
  panel,
  at,
  count,
  dragging,
  mark,
  onRefocus,
  onReorderStart,
  onReorderTo,
  onReorderEnd,
  onReorderCancel,
  onMove,
  onToggleRoll,
  onOpen,
  onPaint,
  onRepeat,
  onSub,
  onDegrees,
  onToggleDegree,
  onTranspose,
  onHold,
  onRow,
  silent,
  onSilence,
  section,
  soloed,
  onSolo,
  bindMeter,
  remote,
}: GridProps & {
  row: Row;
  base: number;
  /** The longest row in the loop, which is how far this one's ghosts reach. See `.ghosts`. */
  widest: number;
  /** The length this row's anchor is currently being dragged to, or `null` if it is not. */
  sizing: number | null;
  onSizeStart: () => void;
  /** A column the drag has reached, 1-based. Snapped by the caller — see `snapLength`. */
  onSizeTo: (columns: number) => void;
  /** Commit whatever the drag is currently promising, and end it. */
  onSizeEnd: () => void;
  /** Abandon the promise without committing it — Escape, or focus leaving the anchor. */
  onSizeCancel: () => void;
  painting: RefObject<Painting | null>;
  hover: RefObject<Hover | null>;
  rollDrag: RefObject<RollDrag | null>;
  resize: Resize | null;
  onResizeStart: (at: number, from: number) => void;
  onResizeTo: (to: number) => void;
  move: Move | null;
  onMoveStart: (at: number, deg: number, click: MoveClick) => void;
  onMoveTo: (deg: number) => void;
  open: boolean;
  /** A panel is open over this track — see `.row--panel`. */
  panel: boolean;
  /** Where this row sits in the stack, and how tall the stack is — the grip's accessible name. */
  at: number;
  count: number;
  /** This is the track being dragged into place. */
  dragging: boolean;
  /** Which of this row's edges carries the insertion line, if either. */
  mark: DropMark;
  /** Keep this element focused across the reorder it is about to cause. See `refocus`. */
  onRefocus: (el: HTMLElement) => void;
  /** The grip was pressed. The element is what the row boxes are measured from; `y` is a **page**
   *  coordinate, so a window that scrolls mid-drag does not invalidate them. */
  onReorderStart: (grip: Element, y: number) => void;
  onReorderTo: (y: number) => void;
  onReorderEnd: () => void;
  onReorderCancel: () => void;
  onToggleRoll: () => void;
  /** Open a panel over this row. Narrower than `GridProps.onMenu`, which can also close one. */
  onOpen: (m: Menu) => void;
}): JSX.Element {
  const lit = litCells(row);
  /** How many steps of this row sound — the density readout, true of any paint. */
  const hits = lit.reduce((n, on) => (on ? n + 1 : n), 0);
  const variants = row.pitched ? melodicVariantCount(row.sound) : variantCount(row.sound);
  const file = sampleFile(row.sound, row.variant);
  const spread = matchedSpread(row);
  /**
   * The *resolved* ties — the same ones the emitter uses, and the same array the roll draws from.
   * Not `Cell.hold`, which is only what was asked for: a tie drawn from the request would keep
   * showing a long note after something was painted in front of it.
   */
  const ties = tieCells(row);
  /** How many steps the note starting at this cell covers. Only meaningful where one starts. */
  const span = (() => {
    const out = new Array<number>(row.cells.length).fill(0);
    for (const s of slotsOf(row)) out[s.at] = s.steps;
    return out;
  })();
  // Per-row playhead. A row shorter than the grid wraps early — that *is* the polymeter, and
  // watching two rows drift against each other is most of why per-row length is worth having.
  // A row on `every 2 cycles` advances at half speed, which is what dividing by `slow` says.
  const head = headCell(row, step);
  const len = row.cells.length;
  /**
   * Where step 1 starts and how wide a step is, measured at the press and read on every move — see
   * the anchor's `onPointerDown`. A ref because nothing draws it and re-measuring per move is a
   * forced layout on the scheduler's thread.
   */
  const rail = useRef<{ origin: number; pitch: number } | null>(null);
  /** Every length this row's anchor may stop at, ascending, this row's own length first. */
  const stops = lengthStops(row);
  /** As long as this track can get. Equal to its length when it has nowhere to go — then no anchor. */
  const most = stops.at(-1) ?? len;
  /**
   * ❗A row with exactly one stop has nowhere to go, and gets **no anchor** rather than one that can
   * only be dragged back to where it started — a control that declines is worse than an absent one,
   * because it is pressed twice before it is believed.
   */
  const canResize = stops.length > 1;
  /** What the drag is currently promising, which is the row's own length when there is no drag. */
  const to = sizing ?? len;
  /**
   * Columns past this row's own end that get a ghost — the region it has already looped into.
   *
   * ❗**As far as the loop is wide at rest, as far as the row could go while dragging.** The two are
   * different questions: at rest a ghost past the widest row would widen the scroller to show
   * nothing, and mid-drag a ghost that is not drawn is a length the anchor cannot reach, because the
   * gesture is `pointerenter` on these boxes.
   */
  const ghosts = Math.max(0, Math.min(sizing === null ? widest : most, most) - len);
  /** ❗**A tiled preview is only honest on a whole multiple** — off one the new space is rests. */
  const tiling = to > len && to % len === 0;
  const nudge = shiftSteps(row, base);
  const timed = row.slow > 1 || row.shift !== 0;
  const quiet = silent.has(row.id);
  const solo = soloed.has(row.id);
  /* Silent because something *else* is soloed. Drawn, because a row that has stopped sounding and
     shows no reason why is the same bug report as a control that silently declines. */
  const shadowed = soloed.size > 0 && !solo;
  const flash = remote.tracks[row.id];

  return (
    <div
      className={`row ${row.muted ? 'row--muted' : ''} ${row.pitched ? 'row--pitched' : ''} ${
        panel ? 'row--panel' : ''
      } ${quiet ? 'row--silent' : ''} ${shadowed ? 'row--shadowed' : ''} ${
        dragging ? 'row--dragging' : ''
      } ${sizing === null ? '' : 'row--sizing'} ${mark === null ? '' : `row--drop-${mark}`}`}
      /* ❗**This row's own length, which is what makes the card stop where the cells stop.** The
         grid's `--steps` is the longest row's and still sets the rules overlay and the deck's width;
         a row that is shorter than that used to be drawn out to the full strip with nothing in the
         tail but beat lines. See `.row`'s `--strip` for why this cannot be done by overriding
         `--strip` here. */
      style={{ '--steps': String(row.cells.length) } as CSSProperties}
    >
      {/**
       * ❗**Somebody else changed this track, and the remount is the whole mechanism.** `key` carries
       * the actor and the nonce, so a second remote edit to the same row unmounts this span and
       * mounts a fresh one — which starts the CSS animation again from nothing. The alternatives are
       * both worse on this thread: a timer means React state per flash, and
       * `classList.remove/offsetWidth/add` means a forced synchronous reflow. Neither is per-frame,
       * but the scheduler shares this thread and a remount of an empty span costs less than either.
       *
       * ❗Out of flow (`position: absolute`), because decoration spanning laid-out boxes must not be
       * laid out — the same rule the tie's `::before` bridge follows, and for the same reason: any
       * property that changes a row's footprint is an alignment bug in this grid.
       */}
      {flash !== undefined && (
        <span
          key={`${flash.actorId}:${flash.nonce}`}
          className="row__flash"
          style={{ '--actor-hue': actorHue(flash.actorId) } as CSSProperties}
          aria-hidden="true"
        />
      )}
      {/* ❗Two lines, in the height one line was being centred in. A cell is 2.6rem and the head's
          controls are 1.6rem, so the row was already committed to a height it was not using — while
          the same row's length, density and level lived in a 22rem tools column out past the music.
          The numbers moved under the name; the tools column kept the two buttons that destroy
          something, which are the ones that should not sit next to a readout you click to edit. */}
      <div className="row__head">
        <div className="row__id">
          {/**
           * ❗**The grip, and it is in the head because the cells are spoken for.** The left button on
           * a track is drag-to-paint — press-and-move is the whole instrument on this surface — so a
           * second meaning for it anywhere over the music would be ambiguous at every press. The head
           * is the one part of a row that has no drag of its own.
           *
           * ❗**Always drawn**, never revealed on hover. That has now been the wrong answer three
           * times in this editor: the subdivision `▲▼`, the roll's 6px resize grip, and the shift-wheel
           * that needed hardware the reporter did not have. An affordance is only real on the device
           * and in the view the player is in, so this one is a visible control with its own cursor.
           *
           * ❗**And a keyboard route, on the same element.** Tab to it and ↑/↓ move the track — which
           * is what the panel's two buttons used to be, minus the trip through a panel, and the
           * capability the drag would otherwise take away from anyone who cannot drag. It is also the
           * answer for a long move: nothing here auto-scrolls, so dragging across more tracks than
           * fit on screen is a gesture this does not offer.
           *
           * `touch-action: none` in the stylesheet is the other half of working on a trackpad and a
           * touchscreen — without it the browser claims the gesture as a scroll before the first
           * `pointermove` arrives.
           */}
          <button
            type="button"
            className="row__grip"
            // ❗Says **where in the stack**, not only which track. Two tracks can both be `bd` — the
            // problem `.row--panel` exists for — and here the position is not incidental colour, it
            // is the thing the control changes: without it ↑/↓ move something whose only feedback is
            // visual, which is no feedback at all for the player this route exists for.
            aria-label={`reorder ${row.sound}, track ${at + 1} of ${count}`}
            title="Drag to move this track up or down the grid — or tab here and use ↑/↓. Tracks are stacked, not chained, so the order changes nothing about the sound; it is what lets you put the drums together and find the kick without reading."
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              // `preventDefault` stops the press selecting text across the rows it sweeps; the focus
              // is then ours to give, and giving it is what makes ↑/↓ available from where the hand
              // already is.
              e.preventDefault();
              e.currentTarget.focus();
              e.currentTarget.setPointerCapture(e.pointerId);
              onReorderStart(e.currentTarget, e.pageY);
            }}
            // Capture means every move lands here whatever it is over, which is what lets the drag
            // leave the row, the grid and the window without the gesture falling apart. It is also
            // the test for *whether there is a drag*: without it this handler fires on plain hover
            // too, and asking the grid for a drop index sixty times a second while nothing is being
            // dragged is the shape of problem this gesture was arranged to avoid.
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) onReorderTo(e.pageY);
            }}
            onPointerUp={onReorderEnd}
            onPointerCancel={onReorderCancel}
            // ❗The backstop for a capture that goes away without a `pointerup` — the row removed
            // mid-drag, or a context menu opening over it. It also fires *after* a normal release,
            // where `endDrag` has already committed and cleared, so it is a second `null` and not a
            // second decision. Without it a drag can end with the insertion line still drawn.
            onLostPointerCapture={onReorderCancel}
            onKeyDown={(e) => {
              if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
              // Or the page scrolls under the track that just moved.
              e.preventDefault();
              // Held across the commit and re-focused after it — see `refocus`. React moves this
              // very node to reorder the list, and moving a node blurs it.
              onRefocus(e.currentTarget);
              onMove(row.id, e.key === 'ArrowUp' ? -1 : 1);
            }}
          >
            ⠿
          </button>
          {/**
           * Mute, and **ctrl-click for solo** — the gesture every sequencer has, on the button every
           * sequencer has it on.
           *
           * ❗Ctrl *or* meta *or* alt, because this is the one gesture whose modifier differs by
           * habit and by platform, and a modifier that does nothing is indistinguishable from a
           * broken button. The three are unclaimed here: the grid's own keys bail out on any
           * modifier, so nothing else can be listening.
           *
           * ❗**And right-click too, which is the same gesture said the other way.** Reported as
           * two gestures assumed to be interchangeable and not being: a cell answered right-click
           * and ignored ctrl-click, this button answered ctrl-click and ignored right-click, and
           * they sit an inch apart. Both now answer both — `modifiers.test.ts` is the guard.
           *
           * ❗It is also the only spelling that works on a **Mac**, where ctrl-click is the system
           * right-click: the browser dispatches `contextmenu` there and suppresses the `click`, so
           * the ctrl-click above — advertised in this button's own tooltip — reaches nothing. The
           * `preventDefault` is what stops the browser menu opening over the track.
           */}
          {/**
           * ❗**The level, immediately before the mute, because that is where a mixer puts it.**
           * Every channel strip ever built pairs a meter with the control that silences it, and the
           * pairing is not decoration: the question "is this the track I am hearing" and the action
           * "stop hearing it" are one thought, and a meter parked somewhere else makes you look in
           * two places to complete it.
           *
           * ❗**Not a control, and drawn so.** No border, no hover, no focus — it is the one thing in
           * this row that answers a question without being pressable, and giving it any of a
           * button's affordances would make it the fourth round thing in a line of three that all
           * do something. `aria-hidden` for the same reason: it is a continuous physical quantity
           * with no text form, it is announced by nothing, and a screen reader stopping on "group"
           * between the grip and the mute would be pure noise. What it says is available to
           * everybody through the sound itself.
           *
           * ❗**It is real, not an animation of the pattern.** The bar is RMS off an `AnalyserNode`
           * tapping this track's orbit, so it shows what is *audible* — a step whose sample failed
           * to load reads flat, a track drowned by its own low-pass reads quiet. Drawing it from the
           * steps instead would have been much easier and would have been a picture of the document
           * rather than of the music, which is the distinction P2 is built on.
           */}
          <span className="row__vu" ref={bindMeter(row.id)} aria-hidden="true">
            <i className="row__vu-fill" />
          </span>
          <button
            type="button"
            className={`row__mute ${row.muted ? 'row__mute--on' : ''} ${solo ? 'row__mute--solo' : ''}`}
            onClick={(e) =>
              e.ctrlKey || e.metaKey || e.altKey
                ? onSolo(row.id)
                : onRow(row.id, { muted: !row.muted })
            }
            onContextMenu={(e) => {
              e.preventDefault();
              onSolo(row.id);
            }}
            title={
              solo
                ? 'Soloed — only this track and any other soloed one is playing. Ctrl-click or right-click to hear everything again; the mutes you had set are still set.'
                : `${row.muted ? 'Unmute' : 'Mute'} this track, for the whole song. Ctrl-click or right-click to solo it instead${shadowed ? ' — ctrl-click the soloed track to hear everything again' : ''}.`
            }
          >
            {solo ? 'S' : row.muted ? 'M' : '●'}
          </button>
          {/* ❗**The panel's door in zen, and it is rendered always and shown only there.**
              `.row__stats` — the three readouts *and* the `⋯` that opens this panel — is hidden in
              zen, and hiding the readouts is the whole idea while hiding the `⋯` closed the only
              route a drum track had. The first fix kept the chip and it landed on a line of its
              own, a wide pill under the track name: correct, and ugly enough to be reported.

              So the route moves rather than surviving in place. Square, mute-sized, beside the mute
              — and CSS decides when it is drawn, because exactly one of the two is visible at a
              time and which one is a question about the *mode*, not about this component. */}
          <button
            type="button"
            className="row__gear"
            onClick={(e) => onOpen({ kind: 'row', id: row.id, anchor: anchorAt(e) })}
            aria-label="track settings"
            title="gain, span, nudge, speed, filter, reverse — and clear, delete"
          >
            {/* ❗**Two characters, and the second one is invisible.** U+FE0E after the gear asks for
                text presentation; without it a gear is a colour emoji on every platform that has
                one, sitting beside a 0.6rem monochrome dot. Nothing about the source shows it is
                there, so `css.test.ts` asserts the codepoints — an editor or a paste that drops a
                variation selector leaves a glyph that still renders and renders wrong. */}
            {'⚙︎'}
          </button>
          {/* ❗One button, not two `<select>`s. The pair cost the same width and could not do the one
              thing choosing a sample requires — let you hear it. `sn` has 52 samples with names like
              `ST3T7SA`; picking from that list blind was the complaint that produced `SoundMenu`. */}
          <button
            type="button"
            className="pick pick--voice"
            onClick={(e) => onOpen({ kind: 'sound', id: row.id, anchor: anchorAt(e) })}
            aria-label="sound"
            title={
              row.pitched
                ? `${melodicHint(row.sound)} — click to browse and hear them`
                : `${soundHint(row.sound)}${file === undefined ? '' : ` · :${row.variant} is ${file}`} — click to browse and hear them`
            }
          >
            <span className="pick__name">{row.sound}</span>
            {variants > 1 && <span className="pick__n">:{row.variant}</span>}
          </button>
          {/* The octave is the pitched row's identity as much as its sound is — a bass and a lead can
              be the same oscillator two octaves apart — so it sits in the head rather than three
              clicks deep in a panel. The key it is an octave *of* is the loop's, in the transport. */}
          {row.pitched && (
            <button
              type="button"
              className="pick pick--oct"
              onClick={(e) => onOpen({ kind: 'row', id: row.id, anchor: anchorAt(e) })}
              title={`Degree 0 of this track is ${loop.key.tonic}${row.octave}. The key is set for the whole loop, up in the transport.`}
            >
              {loop.key.tonic}
              {row.octave}
            </button>
          )}
          {/* Where a pitched row keeps those two, a drum row shows the sample's own filename — see
              `.row__file`. `cr` is a ride and `hh:1` is a crash, and the key never said so. */}
          {!row.pitched && file !== undefined && (
            <span className="row__file" title={`:${row.variant} is ${file} — a pack key is a folder name, not a description, so this is the only label that says what you are hearing.`}>
              {file}
            </span>
          )}
          {/**
           * The roll toggle. On the row rather than in a global "show rolls" switch, because which
           * part you are working on is the thing that changes minute to minute.
           *
           * ❗**Last in the head and pushed to its right edge**, so it sits against the gap the cells
           * begin after — because what it opens is a second reading of *those cells*, directly below
           * them. In the middle of the head, between the voice and the octave, it read as one more
           * property of the instrument; at the boundary it reads as the thing it is, a door onto the
           * music to its right. Nothing about the button changed, only where it is.
           */}
          {row.pitched && (
            <button
              type="button"
              className={`row__roll ${open ? 'row__roll--on' : ''}`}
              onClick={onToggleRoll}
              aria-expanded={open}
              // ❗The roll's three gestures, on the button that opens it — this is what replaced the
              // instruction line that used to sit under *every* open roll. A tooltip on the way in
              // costs no height, appears once, and is read at the moment it is needed; a paragraph
              // per track is the same sentence four times over, permanently.
              title={
                open
                  ? 'collapse to one line'
                  : 'open the piano roll — click to place a note, drag it to move it, drag its right end to hold it longer, right-click for a chord on that note'
              }
            >
              {open ? '▾' : '▸'}
            </button>
          )}
        </div>

        <div className="row__stats">
          {/**
           * ❗Per **section**, and it says *which* — because `here on` was reported as obscure and
           * the obscure word is `here`. A chip that reads `VERSE on` answers the question the label
           * has to answer, "here where?", without being read as prose; it also wears the section's
           * own colour, so the tie to the coloured chip in the strip above is made by looking rather
           * than by remembering. Same reasoning as naming the track in an open panel's title.
           *
           * It is drawn whether or not it is set: "this track is silent here" and "this track could
           * be silent here" are the same control, and hiding it until it is on makes turning it on
           * undiscoverable.
           */}
          <button
            type="button"
            className={`chip chip--sect ${quiet ? 'chip--off' : ''}`}
            style={{ '--hue': String(section.hue) } as CSSProperties}
            onClick={() => onSilence(row.id, !quiet)}
            title={
              quiet
                ? `This track is silent in ${section.name} — every other section is unaffected. Click to give it a part again, or just paint a step, which does the same thing.`
                : `This track plays in ${section.name}. Click to drop it from this section only — different from mute, which is the whole song.`
            }
          >
            <span className="chip__k">{section.name.slice(0, 6)}</span>
            <span className="chip__v">{quiet ? 'off' : 'on'}</span>
          </button>

          <button
            type="button"
            className="chip"
            onClick={(e) => onOpen({ kind: 'length', id: row.id, anchor: anchorAt(e) })}
            title={`${row.cells.length} steps. Shorter than the grid and the track wraps early — two tracks of different lengths drift against each other. Click for the lengths, and for ×2 and ×3.`}
          >
            <span className="chip__k">len</span>
            {/* ❗**The readout the drag writes to is the one length already lives in.** A number
                floating beside the anchor would be a second place to look for the same fact, and
                the eye is on the row's head anyway — that is where every other number about this
                track is. `--on` marks it as promised rather than true. */}
            <span className={`chip__v ${sizing === null ? '' : 'chip__v--on'}`}>{to}</span>
          </button>

          {/* The spread button, as the number it was already about. `spread` ↔ `3/8` said either what
              the control does or what the row is, never both; `hits 4/16` is true of any row and
              lights when that paint happens to *be* a Euclidean spread. */}
          <button
            type="button"
            className={`chip ${spread === null ? '' : 'chip--on'}`}
            onClick={(e) => onOpen({ kind: 'spread', id: row.id, anchor: anchorAt(e) })}
            title={
              `${hits} of ${row.cells.length} steps sound. ` +
              (spread === null
                ? 'Click to place n hits as evenly as the steps allow — a Euclidean rhythm.'
                : `This track is ${spread} of ${row.cells.length}, spread evenly.`) +
              (row.pitched ? ' A spread places the rhythm and leaves your notes where they are.' : '')
            }
          >
            <span className="chip__k">hits</span>
            <span className="chip__v">
              {hits}/{row.cells.length}
            </span>
          </button>

          {/* ❗The one number here that was not on the row *anywhere* — gain lived behind the `⋯`
              and could only be read by opening it. A mixer that will not say how loud a track is is
              not a mixer. The slider stays in the panel, where there is width to make it a control
              rather than a guess. */}
          <button
            type="button"
            className="chip"
            onClick={(e) => onOpen({ kind: 'row', id: row.id, anchor: anchorAt(e) })}
            title={`How loud this track is, before any step overrides it. Click for the slider — and for span, nudge, speed, filter and reverse.`}
          >
            <span className="chip__k">gain</span>
            <span className="chip__v">{row.gain.toFixed(2)}</span>
          </button>

          <button
            type="button"
            className={`chip chip--more ${timed ? 'chip--on' : ''}`}
            onClick={(e) => onOpen({ kind: 'row', id: row.id, anchor: anchorAt(e) })}
            // ❗Names `clear` and `delete` explicitly. They used to be two buttons parked past the
            // end of the track and are now only in this panel, so this tooltip is the one thing
            // standing between "it is one click away" and "it is gone". `order` was here too, and
            // has moved the other way: it is the grip at the head of the row now.
            title={
              timed
                ? `Read over ${row.slow} cycle${row.slow === 1 ? '' : 's'}${row.shift === 0 ? '' : `, nudged ${nudge > 0 ? 'late' : 'early'}`} — and gain, speed, filter, reverse, clear, delete`
                : 'span, nudge, speed, filter, reverse — and clear, delete'
            }
          >
            {timed
              ? `${row.slow > 1 ? `/${row.slow}` : ''}${row.shift === 0 ? '' : nudge > 0 ? '›' : '‹'}`
              : '⋯'}
          </button>
        </div>
      </div>

      {/* The nudge is *drawn*, not just stored: the strip slides by exactly the fraction of a cell
          it is shifted by, so a row sitting between the beats looks like it does. Capped at one
          step by `NUDGES`, which is what keeps the slide inside the row. */}
      <div className="cells" style={{ '--nudge': String(nudge) } as CSSProperties}>
        {row.cells.map((c, i) => {
          const on = lit[i] ?? false;
          const custom = isCustom(c);
          /**
           * ❗**This step is outside what the drag is promising, so it is about to be destroyed** —
           * asked for as *"trying to shorten should graphically warn what will be overwritten"*, and
           * it is why the anchor may shrink at all without a dialog. `wouldLose`'s question exists
           * because pressing `8` in a list of numbers says nothing about what is in steps 9 to 32; a
           * drag has those steps on screen, under the pointer, for as long as it is held. So this is
           * the same fact the panel asks about, delivered in the form this gesture can afford — and
           * `losing` separates "this box goes" from "this box goes and had something in it", which
           * is exactly `wouldLose`'s own `on || isCustom`.
           */
          const doomed = sizing !== null && i >= to;
          const losing = doomed && (on || custom);
          const degs = cellDegrees(c);
          const deg = cellRoot(c);
          // A cell that a tie reaches over. It keeps its box so the columns stay aligned across
          // rows; the CSS drops its right border so the run reads as one note.
          //
          // ❗`joins` is per *seam*, not per note — every cell of a run except its last one. Asking
          // instead whether a multi-step slot starts here bridged only the first seam, so a
          // three-step note broke after two. See `tieCells`.
          const covered = row.pitched && (ties[i]?.covered ?? false);
          const tied = row.pitched && (ties[i]?.joins ?? false);
          const held = span[i] ?? 1;
          return (
            <button
              key={i}
              type="button"
              className={`cell ${on ? 'cell--on' : ''} ${i === head ? 'cell--head' : ''} ${
                i % 4 === 0 ? 'cell--accent' : ''
              } ${custom ? 'cell--custom' : ''} ${covered ? 'cell--covered' : ''} ${
                tied ? 'cell--tied' : ''
              } ${doomed ? 'cell--doomed' : ''} ${losing ? 'cell--losing' : ''}`}
              // Where inside its own step the hit sits, drawn the same way the row's nudge is.
              style={{ '--in-step': String((c.nudge ?? 0) / NUDGE_DENOM) } as CSSProperties}
              aria-label={
                row.pitched
                  ? `step ${i + 1}${on ? `, degree${degs.length > 1 ? 's' : ''} ${degs.join(' ')}${held > 1 ? `, held ${held} steps` : ''}` : covered ? `, held from step ${(ties[i]?.start ?? 0) + 1}` : ''}`
                  : `step ${i + 1}${on ? `, ${c.sub} hit${c.sub === 1 ? '' : 's'}` : ''}`
              }
              aria-pressed={on}
              onPointerEnter={() => {
                hover.current = { id: row.id, index: i };
                const p = painting.current;
                if (p !== null) onPaint(row.id, i, p.on, p.degs);
              }}
              onPointerLeave={() => {
                if (hover.current?.id === row.id && hover.current.index === i) hover.current = null;
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                // ❗**Ctrl-click is the other spelling of right-click, and it used to paint.**
                // Reported as two gestures assumed to be the same and not being — see
                // `modifiers.test.ts`. On macOS ctrl-click *is* the system right-click, so this
                // branch is what a Mac already did through `onContextMenu` below and Windows did
                // not; without it the two platforms disagreed about what the same fingers mean.
                if (e.ctrlKey || e.metaKey) {
                  painting.current = null;
                  onOpen({ kind: 'cell', id: row.id, index: i, anchor: anchorAt(e) });
                  return;
                }
                // The notes travel with the drag — see `Painting`. Taken from this cell even when it
                // is dark, so a cleared note comes back at the pitch it had, and a chord repeats as
                // a chord.
                painting.current = { on: !on, degs };
                onPaint(row.id, i, !on, degs);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                painting.current = null;
                onOpen({ kind: 'cell', id: row.id, index: i, anchor: anchorAt(e) });
              }}
              onWheel={(e) => {
                if (!on) return;
                // Without this the page scrolls out from under the edit on a mouse.
                e.preventDefault();
                const up = e.deltaY < 0;
                if (!row.pitched) onSub(row.id, i, c.sub + (up ? 1 : -1));
                // From the resolved length, for the same reason `T` is — see the key handler.
                else if (e.shiftKey) onHold(row.id, i, Math.max(1, held + (up ? 1 : -1)));
                else onTranspose(row.id, i, up ? 1 : -1);
              }}
              title={
                row.pitched
                  ? on
                    ? // Keyboard first, then the roll, and the wheel last — it is the gesture most
                      // likely to be unavailable, and leading with it read as "there is no other
                      // way" on a laptop.
                      `${degs.length > 1 ? `chord ${degs.join(' · ')}` : `degree ${deg}`}${held > 1 ? `, held ${held} steps` : ''} — 0–9 sets the note (shift for below the root), T holds it a step longer, shift+T shorter. Open the roll (▸) for chords and a handle on each note's end. With a wheel: scroll to move it in the scale, shift-scroll to tie.`
                    : covered
                      ? // Stated before the click, because a covered step looks like part of the note
                        // rather than a place you can put one — and putting one here is what shortens it.
                        `Held from step ${(ties[i]?.start ?? 0) + 1}. Placing a note here starts a new one and shortens that note to ${i - (ties[i]?.start ?? 0)} step${i - (ties[i]?.start ?? 0) === 1 ? '' : 's'}.`
                      : 'click, or drag from a note to repeat it · right-click for more'
                  : on
                    ? `${c.sub} hit${c.sub === 1 ? '' : 's'} — 1–9 to change, 0 to clear, right-click for more`
                    : 'click, or drag across to paint · right-click for more'
              }
            >
              {on &&
                (row.pitched ? (
                  // The **root** only. A cell is 1.85rem and `0·2·4` does not fit in it at a
                  // readable size — the compact view is a summary and the roll is the full picture,
                  // which is most of what the roll is for. The stack mark says there is more.
                  <span className="cell__deg">{deg}</span>
                ) : c.sub <= 4 ? (
                  <span className="cell__hits">
                    {Array.from({ length: c.sub }, (_, k) => (
                      <i key={k} />
                    ))}
                  </span>
                ) : (
                  <span className="cell__count">{c.sub}</span>
                ))}
              {/* A sub-roll on a pitched row has no dots to show — the number is the note — so it
                  gets a corner tick instead, which is also how it is visible that scrolling changed
                  the pitch rather than the roll. */}
              {on && row.pitched && c.sub > 1 && <span className="cell__sub">×{c.sub}</span>}
              {/* Two stacked bars: "there are more notes here than the one number shown". A count
                  would be more precise and would compete with the degree for the same glance; the
                  point of the mark is only to say the compact view is not the whole story. */}
              {on && row.pitched && degs.length > 1 && <span className="cell__chord" aria-hidden="true" />}
            </button>
          );
        })}
        {canResize && (
          /**
           * ❗**The anchor at the track's end** — the same gesture the roll already has one level
           * down, where a grab handle on a note's last step sets how long it is held. "Drag the
           * right edge to say how long this thing is", applied to a track.
           *
           * ❗**It sits ON the last cell's right edge, not past it.** Anything in the flex line would
           * widen the card, and `.row`'s whole point is that a track ends where its music ends. The
           * roll's grip solves this the same way and for the same reason.
           *
           * ❗**Drawn always, never revealed on hover.** A handle you have to hover to discover is a
           * handle nobody discovers — `roll__grip`'s own note, and this one is a track's length,
           * which is a property worth advertising rather than hiding.
           *
           * ❗**It pulls one way.** Growing loses nothing, so it commits with no question; shrinking
           * is unbounded off-screen loss and keeps its question in the `len` panel, where the
           * numbers are visible and `wouldLose` can say what a press costs. Dragging back inside the
           * row cancels the pull rather than cutting into it — see `lengthStops`.
           */
          <button
            type="button"
            className={`row__size ${sizing === null ? '' : 'row__size--on'}`}
            aria-label={`This track is ${len} steps. Right arrow makes it ${stops[stops.indexOf(len) + 1] ?? len} steps.`}
            title={
              `${len} steps — drag right to lengthen this track. It stops at a whole repeat, where ` +
              `the notes come with it, and at the lengths the len panel offers, where the new space ` +
              `is empty. Nothing is lost either way, and ctrl+Z undoes it.`
            }
            onPointerDown={(e) => {
              if (e.button !== 0) return;
              e.preventDefault();
              // A press here is not a paint, and leaving the paint armed would let the release
              // toggle whatever cell it landed over.
              painting.current = null;
              /**
               * ❗**Captured, and the first build without this committed at column 14.** The runway
               * runs to 64 steps, which is far wider than the grid's visible box — so a drag heading
               * right crosses out of `.grid`, whose `onPointerLeave` calls `stop`, and the gesture
               * ended itself in the middle and committed whatever it had reached. Capture routes
               * every later move here regardless of what the pointer is over, and it also suppresses
               * the boundary events that were firing that leave.
               *
               * ❗**Measured once, here, and never again.** `pointermove` runs per input event on the
               * thread the scheduler wakes on, so a `getBoundingClientRect` inside it would put a
               * forced layout in that budget — the same rule `reorder.ts` follows for the row boxes.
               * The pitch comes from two cells rather than from the strip's width because the gap is
               * a token: reading it back out of the geometry is one fewer number to keep in step.
               */
              const cells = e.currentTarget.parentElement;
              const boxes = cells?.querySelectorAll('.cell');
              const first = boxes?.[0]?.getBoundingClientRect();
              if (first === undefined) return;
              const second = boxes?.[1]?.getBoundingClientRect();
              rail.current = {
                origin: first.left,
                pitch: second === undefined ? first.width : second.left - first.left,
              };
              e.currentTarget.setPointerCapture(e.pointerId);
              onSizeStart();
            }}
            onPointerMove={(e) => {
              const r = rail.current;
              if (r === null || sizing === null || r.pitch <= 0) return;
              // 1-based: a pointer anywhere inside the first cell means "one step long".
              onSizeTo(Math.floor((e.clientX - r.origin) / r.pitch) + 1);
            }}
            onPointerUp={onSizeEnd}
            // A capture lost to anything else — a browser gesture, the element unmounting — must not
            // leave the row drawing a length it never commits.
            onLostPointerCapture={onSizeEnd}
            /**
             * ❗**The keyboard is the drag, not a shortcut past it.** An arrow that committed on the
             * press would be the one route to this edit that shows nothing first — and now that the
             * anchor shrinks, "shows nothing first" is how a keystroke destroys twenty-eight steps.
             * So the arrows move the *promise*, the grid draws it exactly as it draws a drag, and
             * Enter is the release. Escape is letting go of the mouse button over the start.
             */
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                if (sizing === null) return;
                e.preventDefault();
                onSizeEnd();
                return;
              }
              if (e.key === 'Escape') {
                if (sizing === null) return;
                e.preventDefault();
                onSizeCancel();
                return;
              }
              const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
              if (step === 0) return;
              const next = stops[stops.indexOf(to) + step];
              if (next === undefined) return;
              e.preventDefault();
              if (sizing === null) onSizeStart();
              onSizeTo(next);
            }}
            // Focus leaving mid-promise abandons it. Committing would be the same silent edit the
            // arrows were just stopped from making.
            onBlur={() => {
              if (sizing !== null) onSizeCancel();
            }}
          />
        )}
        {ghosts > 0 && (
          /**
           * ❗**Where the track has already come round, drawn but not operable.**
           *
           * A row shorter than the loop is a *polymeter*, not a short recording: 16 steps against a
           * 32-step grid plays twice, and the second pass is sounding out there. `.row` stopped
           * drawing that region because drawing it as cells read as "cells that failed to load"
           * (`.row`'s `--strip`) — right about the resting state, and it left the gesture with
           * nowhere to land. Asked as *"what does it mean if a user clicks in a dead cell area?"*,
           * and the answer is: they want the track to be that long.
           *
           * ❗**These were buttons for one day, and that was the wrong answer.** Reported as *"REALLY
           * easy to click by mistake and hard to fix"*, which is exactly right and is not a case for
           * a confirmation: this is apparent empty space, so a press here carries no intent to
           * confirm, and doubling a track from a stray click costs two undos to find and reverse.
           * **A dialog mitigates an accident; not being a control prevents it.** So there is no
           * `onClick` here at all — the anchor above is the deliberate gesture, and these boxes are
           * what it draws. They keep pointer events only because `pointerenter` on them is how the
           * drag reads where it has got to, the same way `resize` and `move` do.
           *
           * ❗**They are the answer to "do we copy the notes?", shown instead of asked.** On a whole
           * multiple they carry the notes the repeat will put there; off one they are empty, because
           * a partial tile is a different musical claim from a repeat and guessing it is worse than
           * leaving the space free. See `growPlan`.
           *
           * ❗**Out of flow, like `.row__flash`**, and for the same reason: `.row` is
           * `min-width: max-content` over `grid-template-columns: var(--head-w) var(--strip)`, so a
           * ghost in the flex line would put back the empty box that "a track ends where its music
           * ends" removed.
           */
          <div className="ghosts" style={{ '--ghosts': String(ghosts) } as CSSProperties}>
            {Array.from({ length: ghosts }, (_, k) => {
              const i = len + k;
              // Inside what the drag is promising — these boxes become real on release.
              const taken = i < to;
              // The cell this column would hold, which exists only when the growth is a repeat.
              const from = tiling && taken ? row.cells[i % len] : undefined;
              const carries = from !== undefined && (lit[i % len] ?? false);
              return (
                <div
                  key={i}
                  className={`ghost ${taken ? 'ghost--in' : ''} ${carries ? 'ghost--on' : ''}`}
                  aria-hidden="true"
                >
                  {carries &&
                    (row.pitched ? (
                      <span className="cell__deg">{cellRoot(row.cells[i % len]!)}</span>
                    ) : (
                      <span className="cell__hits">
                        {Array.from({ length: Math.min(4, row.cells[i % len]!.sub) }, (_, j) => (
                          <i key={j} />
                        ))}
                      </span>
                    ))}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* ❗**Nothing follows the cells.** A `clr` and an `×` used to sit in a third column here, and
          they were the only thing in the editor that made a track wider than its music: the column
          was `minmax(max-content, 1fr)`, so a four-step loop got a block of chrome hanging past its
          last step and every row was as wide as the widest label beside it. Both verbs are
          irreversible, neither is used minute-to-minute, and one of them was a delete button one
          slip from the last cell — so they are in the `⋯` panel, at the foot, under `order`. */}

      {/* Under the row and inside it, so the roll inherits `--steps` and lines up with the compact
          cells above it — see `Roll`'s header on why that alignment is not cosmetic. */}
      {open && row.pitched && (
        <Roll
          row={row}
          base={base}
          step={step}
          drag={rollDrag}
          hover={hover}
          resize={resize}
          onResizeStart={onResizeStart}
          onResizeTo={onResizeTo}
          move={move}
          onMoveStart={onMoveStart}
          onMoveTo={onMoveTo}
          onToggleDegree={onToggleDegree}
          onHold={onHold}
          onMenu={(index, deg, e) =>
            onOpen({ kind: 'cell', id: row.id, index, deg, anchor: anchorAt(e) })
          }
        />
      )}

      {showText && <code className="row__text">{rowText(row, base, loop.key)}</code>}
    </div>
  );
}
