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
 */
import type { CSSProperties, JSX, RefObject } from 'react';
import { useEffect, useRef, useState } from 'react';
import { type Anchor, anchorAt } from './Popover.tsx';
import { CellMenu, RowMenu, SpreadMenu } from './menus.tsx';
import {
  type Cell,
  type CellControl,
  LENGTHS,
  type Loop,
  NUDGE_DENOM,
  type Row,
  headCell,
  isCustom,
  litCells,
  matchedSpread,
  rowText,
  shiftSteps,
} from './model.ts';
import { SoundMenu } from './SoundMenu.tsx';
import { sampleFile, soundHint, variantCount } from './samples.ts';

export interface GridProps {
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
  onPaint: (id: string, index: number, on: boolean) => void;
  onSub: (id: string, index: number, sub: number) => void;
  onCell: (id: string, index: number, patch: Partial<Cell>) => void;
  onCellClear: (id: string, index: number, key: CellControl) => void;
  onCellReset: (id: string, index: number) => void;
  onRow: (id: string, patch: Partial<Row>) => void;
  /** Name and variant together — the sound browser never changes one without meaning the other. */
  onVoice: (id: string, sound: string, variant: number) => void;
  onLength: (id: string, length: number) => void;
  onSpread: (id: string, hits: number) => void;
  onClear: (id: string) => void;
  onRemove: (id: string) => void;
}

/** Which cell the pointer is over, so a number key knows what it is talking about. */
interface Hover {
  id: string;
  index: number;
}

type Menu =
  | { kind: 'cell'; id: string; index: number; anchor: Anchor }
  | { kind: 'row'; id: string; anchor: Anchor }
  | { kind: 'sound'; id: string; anchor: Anchor }
  | { kind: 'spread'; id: string; anchor: Anchor };

export function Grid(props: GridProps): JSX.Element {
  const painting = useRef<boolean | null>(null);
  const hover = useRef<Hover | null>(null);
  const [menu, setMenu] = useState<Menu | null>(null);

  const stop = () => {
    painting.current = null;
  };

  // 1–9 sets the number of hits in the hovered cell; 0 clears it. Listening on the window rather
  // than the cell keeps it working without the cell having to hold focus, which painting steals.
  // With the step panel open the keys aim at *its* cell instead — the panel covers the grid, so
  // there is no hover to read, and typing 3 at an open panel obviously means that step.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target =
        menu?.kind === 'cell' ? { id: menu.id, index: menu.index } : menu === null ? hover.current : null;
      if (target === null) return;
      if (e.key >= '1' && e.key <= '9') {
        e.preventDefault();
        props.onSub(target.id, target.index, Number(e.key));
      } else if (e.key === '0' || e.key === 'Backspace' || e.key === 'Delete') {
        e.preventDefault();
        props.onPaint(target.id, target.index, false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [props, menu]);

  const open = menu === null ? undefined : props.loop.rows.find((r) => r.id === menu.id);
  const close = () => setMenu(null);
  // The step column is the same width on every row — the longest row's — so the columns line up
  // vertically whatever else a row happens to be carrying.
  const widest = Math.max(props.loop.base, ...props.loop.rows.map((r) => r.cells.length));

  return (
    <>
      <div
        className="grid"
        style={{ '--steps': String(widest) } as CSSProperties}
        onPointerUp={stop}
        onPointerLeave={stop}
      >
        {props.loop.rows.map((row) => (
          <RowView
            key={row.id}
            {...props}
            row={row}
            base={props.loop.base}
            painting={painting}
            hover={hover}
            onMenu={setMenu}
          />
        ))}
      </div>

      {menu !== null && open !== undefined && menu.kind === 'cell' && (
        <CellMenu
          row={open}
          index={menu.index}
          anchor={menu.anchor}
          onClose={close}
          onPaint={(on) => props.onPaint(menu.id, menu.index, on)}
          onSub={(sub) => props.onSub(menu.id, menu.index, sub)}
          onSet={(patch) => props.onCell(menu.id, menu.index, patch)}
          onClearControl={(key) => props.onCellClear(menu.id, menu.index, key)}
          onClearCell={() => props.onCellReset(menu.id, menu.index)}
        />
      )}
      {menu !== null && open !== undefined && menu.kind === 'row' && (
        <RowMenu
          row={open}
          base={props.loop.base}
          anchor={menu.anchor}
          onClose={close}
          onRow={(patch) => props.onRow(menu.id, patch)}
        />
      )}
      {menu !== null && open !== undefined && menu.kind === 'sound' && (
        <SoundMenu
          row={open}
          anchor={menu.anchor}
          hushed={props.hushed}
          onClose={close}
          onHush={props.onHush}
          onPick={(sound, variant) => props.onVoice(menu.id, sound, variant)}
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
  row,
  base,
  step,
  showText,
  painting,
  hover,
  onMenu,
  onPaint,
  onSub,
  onRow,
  onLength,
  onClear,
  onRemove,
}: GridProps & {
  row: Row;
  base: number;
  painting: RefObject<boolean | null>;
  hover: RefObject<Hover | null>;
  onMenu: (m: Menu) => void;
}): JSX.Element {
  const lit = litCells(row);
  const variants = variantCount(row.sound);
  const file = sampleFile(row.sound, row.variant);
  const spread = matchedSpread(row);
  // Per-row playhead. A row shorter than the grid wraps early — that *is* the polymeter, and
  // watching two rows drift against each other is most of why per-row length is worth having.
  // A row on `every 2 cycles` advances at half speed, which is what dividing by `slow` says.
  const head = headCell(row, step);
  const nudge = shiftSteps(row, base);
  const timed = row.slow > 1 || row.shift !== 0;

  return (
    <div className={`row ${row.muted ? 'row--muted' : ''}`}>
      <div className="row__head">
        <button
          type="button"
          className={`row__mute ${row.muted ? 'row__mute--on' : ''}`}
          onClick={() => onRow(row.id, { muted: !row.muted })}
          title={row.muted ? 'unmute' : 'mute'}
        >
          {row.muted ? 'M' : '●'}
        </button>
        {/* ❗One button, not two `<select>`s. The pair cost the same width and could not do the one
            thing choosing a sample requires — let you hear it. `sn` has 52 samples with names like
            `ST3T7SA`; picking from that list blind was the complaint that produced `SoundMenu`. */}
        <button
          type="button"
          className="pick pick--voice"
          onClick={(e) => onMenu({ kind: 'sound', id: row.id, anchor: anchorAt(e) })}
          aria-label="sound"
          title={`${soundHint(row.sound)}${file === undefined ? '' : ` · :${row.variant} is ${file}`} — click to browse and hear them`}
        >
          <span className="pick__name">{row.sound}</span>
          {variants > 1 && <span className="pick__n">:{row.variant}</span>}
        </button>
      </div>

      {/* The nudge is *drawn*, not just stored: the strip slides by exactly the fraction of a cell
          it is shifted by, so a row sitting between the beats looks like it does. Capped at one
          step by `NUDGES`, which is what keeps the slide inside the row. */}
      <div className="cells" style={{ '--nudge': String(nudge) } as CSSProperties}>
        {row.cells.map((c, i) => {
          const on = lit[i] ?? false;
          const custom = isCustom(c);
          return (
            <button
              key={i}
              type="button"
              className={`cell ${on ? 'cell--on' : ''} ${i === head ? 'cell--head' : ''} ${
                i % 4 === 0 ? 'cell--accent' : ''
              } ${custom ? 'cell--custom' : ''}`}
              // Where inside its own step the hit sits, drawn the same way the row's nudge is.
              style={{ '--in-step': String((c.nudge ?? 0) / NUDGE_DENOM) } as CSSProperties}
              aria-label={`step ${i + 1}${on ? `, ${c.sub} hit${c.sub === 1 ? '' : 's'}` : ''}`}
              aria-pressed={on}
              onPointerEnter={() => {
                hover.current = { id: row.id, index: i };
                if (painting.current !== null) onPaint(row.id, i, painting.current);
              }}
              onPointerLeave={() => {
                if (hover.current?.id === row.id && hover.current.index === i) hover.current = null;
              }}
              onPointerDown={(e) => {
                if (e.button !== 0) return;
                e.preventDefault();
                painting.current = !on;
                onPaint(row.id, i, !on);
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                painting.current = null;
                onMenu({ kind: 'cell', id: row.id, index: i, anchor: anchorAt(e) });
              }}
              onWheel={(e) => {
                if (!on) return;
                // Without this the page scrolls out from under the edit on a mouse.
                e.preventDefault();
                onSub(row.id, i, c.sub + (e.deltaY < 0 ? 1 : -1));
              }}
              title={
                on
                  ? `${c.sub} hit${c.sub === 1 ? '' : 's'} — 1–9 to change, 0 to clear, right-click for more`
                  : 'click, or drag across to paint · right-click for more'
              }
            >
              {on &&
                (c.sub <= 4 ? (
                  <span className="cell__hits">
                    {Array.from({ length: c.sub }, (_, k) => (
                      <i key={k} />
                    ))}
                  </span>
                ) : (
                  <span className="cell__count">{c.sub}</span>
                ))}
            </button>
          );
        })}
      </div>

      <div className="row__tools">
        <label className="tool">
          <span className="tool__label">steps</span>
          <select
            className="pick pick--steps"
            value={row.cells.length}
            onChange={(e) => onLength(row.id, Number(e.target.value))}
            title="How many steps this row has. Fewer than the grid and it wraps early — two rows of different lengths drift against each other."
          >
            {LENGTHS.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </label>

        {/* Either `spread` or `3/8` — never `spread 3/8`, because the label and the reading are the
            same word's worth of width and the button is a fixed size for both. */}
        <button
          type="button"
          className={`toggle toggle--fixed ${spread === null ? '' : 'toggle--on'}`}
          onClick={(e) => onMenu({ kind: 'spread', id: row.id, anchor: anchorAt(e) })}
          title={
            spread === null
              ? 'Place n hits as evenly as the steps allow — a Euclidean rhythm.'
              : `This row is ${spread} of ${row.cells.length}, spread evenly.`
          }
        >
          {spread === null ? 'spread' : `${spread}/${row.cells.length}`}
        </button>

        <button
          type="button"
          className={`toggle toggle--fixed ${timed ? 'toggle--on' : ''}`}
          onClick={(e) => onMenu({ kind: 'row', id: row.id, anchor: anchorAt(e) })}
          title={`gain ${row.gain.toFixed(2)} — and span, nudge, speed, filter, reverse`}
        >
          {timed
            ? `${row.slow > 1 ? `/${row.slow}` : ''}${row.shift === 0 ? '' : nudge > 0 ? ' ›' : ' ‹'}`
            : '⋯'}
        </button>
        <button type="button" className="toggle" onClick={() => onClear(row.id)} title="clear row">
          clr
        </button>
        <button
          type="button"
          className="toggle toggle--danger"
          onClick={() => onRemove(row.id)}
          title="remove row"
        >
          ×
        </button>
      </div>

      {/* The grid and the text are the same object. This direction is free today — text back into
          the grid needs krill's parse tree mapped into MiniTree, which is Phase 1. */}
      {showText && <code className="row__text">{rowText(row, base)}</code>}
    </div>
  );
}
