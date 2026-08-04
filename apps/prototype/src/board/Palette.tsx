/**
 * The palette, docked under the hole lane rather than parked in a sidebar — the tiles and the place
 * they go should be one glance apart.
 *
 * **What is shown here is not what P3 enforces.** The palette hides everything outside the level's
 * list, but the binding that matters happens in `paletteVocabulary`, at execution: a chain naming
 * an operator this level does not teach fails to *run*. A constraint that exists only in the UI is
 * a suggestion.
 */
import type { JSX } from 'react';
import type { Chain } from '@cimbaloop/loopgraph/ir';
import { type TileDef, appendOp, opDefs, paletteFor, setSource, sourceDefs } from '../tiles.ts';
import { setDrag } from './drag.ts';

export function Palette(props: {
  palette: readonly string[];
  chain: Chain | null;
  onChange: (next: Chain) => void;
  onClearDrop: () => void;
}): JSX.Element {
  const defs = paletteFor(props.palette);
  const sources = sourceDefs(defs);
  const ops = opDefs(defs);

  const tile = (d: TileDef, disabled: boolean) => (
    <button
      key={d.fn}
      type="button"
      className="ptile"
      disabled={disabled}
      draggable={!disabled}
      title={d.blurb}
      onDragStart={(e) => {
        setDrag({ kind: 'palette', fn: d.fn });
        e.dataTransfer.effectAllowed = 'copy';
        e.dataTransfer.setData('text/plain', d.fn);
      }}
      onDragEnd={() => {
        setDrag(null);
        props.onClearDrop();
      }}
      onClick={() => {
        if (d.kind === 'source') props.onChange(setSource(props.chain, d));
        else if (props.chain !== null) props.onChange(appendOp(props.chain, d));
      }}
    >
      <span>{d.label}</span>
      <span className="ptile__blurb">{d.blurb}</span>
    </button>
  );

  return (
    <div className="palette">
      <div className="palette__label" style={{ alignSelf: 'start', paddingTop: '0.35rem' }}>
        palette
      </div>
      <div className="palette__body">
        {sources.length > 0 && (
          <div className="palette__row">
            <span className="palette__label">sound</span>
            {sources.map((d) => tile(d, false))}
          </div>
        )}
        {ops.length > 0 && (
          <div className="palette__row">
            <span className="palette__label">shape</span>
            {/* An operator needs something to apply to. Placing one on an empty lane would have to
                invent a source, and inventing the player's source is the level's job, not ours. */}
            {ops.map((d) => tile(d, props.chain === null))}
          </div>
        )}
      </div>
    </div>
  );
}
