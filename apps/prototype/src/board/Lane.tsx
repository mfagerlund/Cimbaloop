/**
 * A lane is a layer, and a layer owns an orbit (P9). Reference lanes are read-only; exactly one
 * lane — the hole — is editable, and the palette docks directly under it.
 *
 * The chain runs left to right through operators. **No ruler, no bars, no playhead**: P5 says the
 * grid is a signal path and the fastest way to break that reading is to draw a timeline over it.
 */
import type { JSX } from 'react';
import type { Chain } from '@cimbaloop/loopgraph/ir';
import {
  REST,
  TILES,
  addStep,
  appendOp,
  argValues,
  cycleArg,
  cycleStep,
  dropStep,
  moveOp,
  removeOp,
  setSource,
  stepsOf,
  tilesOf,
} from '../tiles.ts';
import { type DragPayload, getDrag, setDrag } from './drag.ts';

const fmt = (n: number): string => (Number.isFinite(n) ? String(n) : '?');

// ── read-only lanes ─────────────────────────────────────────────────────────────────────────

export function Lane(props: {
  name: string;
  orbit: number;
  chain: Chain;
  /** The ghost fades out as `match%` rises (P4). Left undefined for a normal reference lane. */
  opacity?: number;
  modifier?: string;
}): JSX.Element {
  const tiles = tilesOf(props.chain);
  return (
    <div
      className={`lane ${props.modifier ?? ''}`}
      style={props.opacity === undefined ? undefined : { opacity: props.opacity }}
    >
      <div className="lane__id">
        <span className="lane__orbit" title={`orbit ${props.orbit}`}>
          {props.orbit}
        </span>
        <span className="lane__name">{props.name}</span>
      </div>
      <div className="lane__chain">
        {tiles.map((t, i) => (
          <span key={`${t.fn}-${i}`} style={{ display: 'contents' }}>
            {i > 0 && <span className="arrow">-&gt;</span>}
            <span className={`tile tile--read ${t.kind === 'source' ? 'tile--source' : ''}`}>
              <span className="tile__fn">{t.fn}</span>
              {t.args.length > 0 && <span className="tile__args">{t.args.join(' ')}</span>}
            </span>
          </span>
        ))}
      </div>
    </div>
  );
}

// ── the hole ────────────────────────────────────────────────────────────────────────────────

export function PlayerLane(props: {
  name: string;
  orbit: number;
  chain: Chain | null;
  maxSteps: number;
  onChange: (next: Chain | null) => void;
  /**
   * Insertion index the pointer is over, or `null`. Held by the parent so the palette and the lane
   * agree on one marker instead of each drawing its own.
   */
  dropIndex: number | null;
  setDropIndex: (i: number | null) => void;
}): JSX.Element {
  const { chain, onChange } = props;
  const steps = chain === null ? null : stepsOf(chain);

  /** Both drop sources land here: a palette tile becomes a new node, a board tile only moves. */
  const drop = (payload: DragPayload | null, at: number) => {
    props.setDropIndex(null);
    setDrag(null);
    if (!payload) return;
    if (payload.kind === 'move') {
      if (chain === null) return;
      // Splicing out before splicing in shifts every later index down by one.
      onChange(moveOp(chain, payload.index, at > payload.index ? at - 1 : at));
      return;
    }
    const def = TILES.get(payload.fn);
    if (!def) return;
    if (def.kind === 'source') onChange(setSource(chain, def));
    else if (chain !== null) onChange(appendOp(chain, def, at));
  };

  const gap = (index: number) => (
    <span
      key={`gap-${index}`}
      className={`gap ${props.dropIndex === index ? 'gap--active' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        props.setDropIndex(index);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        drop(getDrag(), index);
      }}
    />
  );

  return (
    <div className="lane lane--player">
      <div className="lane__id">
        <span className="lane__orbit" title={`orbit ${props.orbit}`}>
          {props.orbit}
        </span>
        <span className="lane__name">{props.name}</span>
      </div>
      <div
        className="lane__chain"
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          drop(getDrag(), chain?.ops.length ?? 0);
        }}
      >
        {chain === null || steps === null ? (
          <span className="lane__hint">drag a sound here, or click one below</span>
        ) : (
          <>
            <span className="tile tile--source">
              <span className="tile__fn">
                {chain.source.kind === 'call' ? chain.source.fn : '?'}
              </span>
              {/* The step view — the one place P5 permits a time-ordered grid, inside mini-notation. */}
              <span className="steps">
                {steps.map((v, i) => (
                  <button
                    key={i}
                    type="button"
                    className={`step ${v === REST ? 'step--rest' : ''}`}
                    title="click for the next sound, right-click for the previous"
                    onClick={() => onChange(cycleStep(chain, i, 1))}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      onChange(cycleStep(chain, i, -1));
                    }}
                  >
                    {v}
                  </button>
                ))}
              </span>
              <button
                type="button"
                className="steps__count"
                onClick={() => onChange(dropStep(chain))}
                disabled={steps.length <= 1}
                aria-label="fewer steps"
              >
                &minus;
              </button>
              <button
                type="button"
                className="steps__count"
                onClick={() => onChange(addStep(chain, props.maxSteps))}
                disabled={steps.length >= props.maxSteps}
                aria-label="more steps"
                // The cap is a P6 guard, not a layout limit — see `Level.maxSteps`.
                title={
                  steps.length >= props.maxSteps
                    ? `this level's step view stops at ${props.maxSteps} — past that is what the operators are for`
                    : 'more steps'
                }
              >
                +
              </button>
            </span>

            {chain.ops.map((o, i) => {
              const def = TILES.get(o.fn);
              const values = argValues(o);
              return (
                <span key={`${o.fn}-${i}`} style={{ display: 'contents' }}>
                  {gap(i)}
                  <span className="arrow">-&gt;</span>
                  <span
                    className="tile tile--live"
                    draggable
                    onDragStart={(e) => {
                      setDrag({ kind: 'move', index: i });
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', o.fn);
                    }}
                    onDragEnd={() => {
                      setDrag(null);
                      props.setDropIndex(null);
                    }}
                  >
                    <span className="tile__fn">{o.fn}</span>
                    {(def?.slots ?? []).map((slot, j) => (
                      <span className="slot" key={slot.label}>
                        <button
                          type="button"
                          className="slot__step"
                          onClick={() => onChange(cycleArg(chain, i, j, -1))}
                          aria-label={`${o.fn} ${slot.label} down`}
                        >
                          &lsaquo;
                        </button>
                        <span className="slot__val" title={slot.label}>
                          {fmt(values[j] ?? Number.NaN)}
                        </span>
                        <button
                          type="button"
                          className="slot__step"
                          onClick={() => onChange(cycleArg(chain, i, j, 1))}
                          aria-label={`${o.fn} ${slot.label} up`}
                        >
                          &rsaquo;
                        </button>
                      </span>
                    ))}
                    <button
                      type="button"
                      className="tile__x"
                      onClick={() => onChange(removeOp(chain, i))}
                      aria-label={`remove ${o.fn}`}
                    >
                      &times;
                    </button>
                  </span>
                </span>
              );
            })}
            {gap(chain.ops.length)}
          </>
        )}
      </div>
    </div>
  );
}
