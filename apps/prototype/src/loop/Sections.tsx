/**
 * The arranging surface — two strips above the grid, and they are **not** the same thing.
 *
 * | | what it is | what changes it |
 * |---|---|---|
 * | **sections** | the palette. Every section that exists, once each. | add · duplicate · rename · length · delete |
 * | **the song** | the arrangement. Each *occurrence*, in order, drawn to its own length. | drop a section in · move · remove |
 *
 * ❗**Two strips because they answer two questions**, and one strip answering both is the version
 * that was tried in the plan's first draft and rejected: a section is a thing you *edit*, an
 * occurrence is a thing you *place*, and `intro ×2` is two chips because it is two passes (§4.3).
 * A single row of chips with a `×2` badge would put a repeat count in the model, and a repeat count
 * is a second fact about "which pass are we in" that the transport would then have to agree with.
 *
 * ❗**That decision costs the chip its bare numbers.** A section chip reading `intro 4` beside a
 * strip of blocks was read as *four passes of intro* on first sight — the one meaning the model
 * deliberately does not have. So every number on this surface is spelled with its unit (`4 bars`),
 * and the gesture that does make three passes lives on the block it repeats, not only in the
 * palette. Rejecting a repeat count in the model obliges the surface to say what it counts instead.
 *
 * ❗**A bar is a fixed width, not a share of the container** — `--bar`, the same discipline as the
 * grid's `--cell`, and for the same reason. Proportional-to-the-container was the first version and
 * it could not be read: a bar was a different distance in every song and a *different distance after
 * every edit*, so the one question the strip exists to answer — how long is this, next to that —
 * needed counting rather than looking. Fixed, the ticks inside a block are countable, an 8-bar
 * chorus is the same object wherever it appears, and a long song scrolls, which is what the grid
 * does with a long row. The playhead is a position within it, and both come from `placeSong`, so
 * they cannot disagree about where a section starts.
 */
import type { CSSProperties, JSX, PointerEvent as ReactPointerEvent } from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  type Clipped,
  MAX_BARS,
  MAX_OCCURRENCES,
  MAX_SECTIONS,
  type OccurrenceId,
  SECTION_BARS,
  type Section,
  MAX_SECTION_NAME,
  type SectionId,
  type Song,
  type SongEdit,
  barsNeeded,
  clippedIn,
  placeSong,
  songLength,
} from '@cimbaloop/sequencer-model/song';

export interface SectionsProps {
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
  song: Song;
  /** The section the grid is editing. Not necessarily the one sounding — see `playing`. */
  current: SectionId;
  onCurrent: (id: SectionId) => void;
  /** Index into `song.song` of the occurrence being heard, or `null` when stopped or looping one. */
  playing: number | null;
  /** How far into that occurrence, in cycles — what draws the sweep. */
  offset: number;
  onEdit: (edit: SongEdit) => void;
  /** Add / duplicate return the new id so the surface can follow it, which is what you meant. */
  onAdd: () => void;
  onDuplicate: (id: SectionId) => void;
}

/**
 * A reorder in progress.
 *
 * ❗**`mids` is a snapshot taken before anything moves**, and that is what makes the gesture
 * predictable. The preview reorders the blocks under the pointer, so measuring live would mean
 * measuring a layout the drag itself is changing — the block you are holding jumps out from under
 * you and back, once per frame. Frozen, "where you point" means one thing for the whole drag.
 */
interface Drag {
  id: OccurrenceId;
  from: number;
  to: number;
  /** Horizontal centre of every block, in client coordinates, as the strip was when the drag began. */
  mids: number[];
  /**
   * 🛑 **The arrangement as it was when the block was picked up.**
   *
   * `from`, `to` and `mids` are all indices into *that* list, and nothing was watching whether it
   * was still the list. Press ctrl+Z mid-drag — a window listener, live through pointer capture,
   * which is the exact scenario the track grid was hardened for — or let a peer insert a pass, and
   * the preview lifts the wrong block, the frozen mids point at slots that no longer exist, and the
   * release commits `by: to − from`, a distance measured in the old list and applied to the new
   * one. It is not refused anywhere: the occurrence id still resolves, so the pass simply lands
   * somewhere nobody asked for. `reorder.ts`'s `stillTheSame` is the same guard for the track grid,
   * and its note applies here too — a length check is not enough, because undo can produce the same
   * blocks in a different order.
   */
  was: readonly OccurrenceId[];
}

/** Whether the arrangement is still the one a drag was measured against — ids, in order. */
const stillTheSame = (was: readonly OccurrenceId[], now: readonly OccurrenceId[]): boolean =>
  was.length === now.length && was.every((id, i) => id === now[i]);

/** Where an insertion at `x` lands, expressed as the index the held block would end up at. */
function slotAt(mids: number[], from: number, x: number): number {
  let p = 0;
  while (p < mids.length && x > mids[p]!) p++;
  const to = p > from ? p - 1 : p;
  return Math.max(0, Math.min(mids.length - 1, to));
}

const reordered = <T,>(list: T[], from: number, to: number): T[] => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};

export function Sections(props: SectionsProps): JSX.Element {
  const { song, current } = props;
  const placed = placeSong(song);
  const total = songLength(song);
  const strip = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);

  /* Compared by id rather than by index, because during a drag the drawn order is the *preview* and
     the index of the sounding pass is a fact about the real one. */
  const playingId = props.playing === null ? null : (placed[props.playing]?.occurrence.id ?? null);
  const live = drag !== null && stillTheSame(drag.was, placed.map((b) => b.occurrence.id));
  // ❗A drag whose list changed underneath draws **nothing** rather than a stale preview: the
  // insertion line would be pointing at a position that no longer means what it meant.
  const order = live && drag.to !== drag.from ? reordered(placed, drag.from, drag.to) : placed;

  /**
   * ❗**Picking up a block selects it immediately, and only the reorder waits for the release.**
   * The roll's move-or-click needed a `moved` flag because its two meanings were both destructive;
   * here the click's meaning — edit this section — is harmless and wanted either way, so a drag can
   * simply do both and there is no gesture to disambiguate.
   */
  const grab = (e: ReactPointerEvent<HTMLDivElement>, i: number, p: (typeof placed)[number]) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest('button')) return;
    props.onCurrent(p.occurrence.sectionId);
    const blocks = strip.current?.children;
    if (!blocks || blocks.length < 2) return;
    const mids = Array.from(blocks, (b) => {
      const r = b.getBoundingClientRect();
      return (r.left + r.right) / 2;
    });
    e.currentTarget.setPointerCapture(e.pointerId);
    setDrag({ id: p.occurrence.id, from: i, to: i, mids, was: placed.map((b) => b.occurrence.id) });
  };

  const over = (e: ReactPointerEvent<HTMLDivElement>) => {
    const x = e.clientX;
    setDrag((d) => {
      if (!d) return d;
      const to = slotAt(d.mids, d.from, x);
      return to === d.to ? d : { ...d, to };
    });
  };

  /* Read from the closure, not from a `setDrag` updater — an updater may run more than once, and
     committing the reorder twice would move the block twice. */
  const drop = () => {
    // ❗Re-checked at the release rather than trusted from the press — the whole point is that the
    // document can change between the two. Commits nothing when it has.
    if (drag && drag.to !== drag.from && stillTheSame(drag.was, placed.map((b) => b.occurrence.id))) {
      props.onEdit({ kind: 'song.reorder', occurrenceId: drag.id, by: drag.to - drag.from });
    }
    setDrag(null);
  };

  return (
    <div className="arr" inert={props.held === true}>
      <div className="arr__line">
        <span className="arr__label" title="Every section that exists. Click one to edit it; the grid below shows the section that is lit.">
          sections
        </span>
        <div className="arr__chips">
          {song.sections.map((s) => (
            <SectionChip
              key={s.id}
              section={s}
              // Computed here rather than in the chip: the chip is handed a `Section`, and a section
              // does not know which parts play in it — that is the song's fact.
              clipped={clippedIn(song, s.id)}
              needs={barsNeeded(song, s.id)}
              nameOf={(id) => song.tracks.find((t) => t.id === id)?.sound ?? '?'}
              selected={s.id === current}
              // Sounding *right now*, which is a different fact from selected and has to look it:
              // in song mode you are usually editing one section and hearing another.
              sounding={props.playing !== null && placed[props.playing]?.occurrence.sectionId === s.id}
              onSelect={() => props.onCurrent(s.id)}
              onEdit={props.onEdit}
              onDuplicate={() => props.onDuplicate(s.id)}
              canRemove={song.sections.length > 1}
              // A section already in the arrangement can still be added again — that is a repeat,
              // and repeats are why occurrences have ids.
              onPlace={() => props.onEdit({ kind: 'song.insert', sectionId: s.id, at: song.song.length })}
              full={song.song.length >= MAX_OCCURRENCES}
            />
          ))}
          <button
            type="button"
            className="arr__add"
            onClick={props.onAdd}
            disabled={song.sections.length >= MAX_SECTIONS}
            title="A new, empty section — every track silent until you paint one. It is appended to the song as well, so you can hear where it lands."
          >
            + section
          </button>
        </div>
      </div>

      <div className="arr__line">
        <span
          className="arr__label"
          title="The arrangement, in order and drawn to length. Each block is one pass; the same section twice is two blocks, because it is two passes."
        >
          song
        </span>
        <div className="strip" ref={strip} role="list" aria-label="the arrangement">
          {order.map((p, i) => (
            /* ❗The whole block is the drag handle, so it is a `div` with a keyboard route rather
               than a `button` — a button that also swallows pointermove is a control fighting its
               own semantics, and the grip glyph is drawn rather than revealed because a hover-only
               affordance is not a route. */
            <div
              key={p.occurrence.id}
              className={[
                'strip__b',
                p.occurrence.sectionId === current ? 'strip__b--sel' : '',
                p.occurrence.id === playingId ? 'strip__b--on' : '',
                p.occurrence.id === drag?.id ? 'strip__b--drag' : '',
              ]
                .filter(Boolean)
                .join(' ')}
              style={
                { '--bars': String(p.bars), '--hue': String(p.section?.hue ?? 0) } as CSSProperties
              }
              tabIndex={0}
              role="listitem"
              aria-label={`pass ${i + 1}, ${p.section?.name ?? '?'}, ${p.bars} bars`}
              title={`${p.section?.name ?? '?'} — ${p.bars} ${p.bars === 1 ? 'bar' : 'bars'}, from bar ${p.start + 1}.\nClick to edit this section, drag to move this pass. ← → move it too.`}
              onPointerDown={(e) => grab(e, i, p)}
              onPointerMove={drag ? over : undefined}
              onPointerUp={drag ? drop : undefined}
              onPointerCancel={() => setDrag(null)}
              onKeyDown={(e) => {
                /* The keyboard route the arrows used to be. Plain ←/→ do nothing on a focused block
                   otherwise, and reordering by drag alone would leave the surface with exactly one
                   route — which is the failure this editor has already shipped twice. */
                const by = e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : 0;
                if (by === 0) return;
                e.preventDefault();
                props.onEdit({ kind: 'song.reorder', occurrenceId: p.occurrence.id, by });
              }}
            >
              {/* ❗**Two lines, so the block's minimum is the width of its tools and nothing else.**
                  Side by side, a block could not be narrower than grip + name + two buttons — about
                  four bars — so one, two and three bars all drew identically and the scale started
                  lying exactly where sections are shortest. Stacked, the floor drops to the tools
                  alone and every length from one bar up is drawn to scale. It costs a line of
                  height, which is the cheaper thing to spend. */}
              <span className="strip__top">
                <span className="strip__grip" aria-hidden="true">
                  ⠿
                </span>
                <span className="strip__name">{p.section?.name ?? '?'}</span>
              </span>
              <span className="strip__tools">
                {/* ❗**The repeat gesture, where the repeat is.** Appending from the palette works and
                    nobody found it: "three of A" is a statement about *this block*, so the button for
                    it belongs on this block and inserts the new pass immediately after — which is
                    what makes A A A B B A A four clicks rather than a hunt. Same glyph as the
                    palette's `+`, and it means the same thing there: one more pass. */}
                <button
                  type="button"
                  className="strip__t"
                  onClick={() =>
                    props.onEdit({ kind: 'song.insert', sectionId: p.occurrence.sectionId, at: i + 1 })
                  }
                  disabled={song.song.length >= MAX_OCCURRENCES}
                  aria-label="repeat this pass"
                  title="Another pass of this section, right after this one."
                >
                  +
                </button>
                <button
                  type="button"
                  className="strip__t strip__t--kill"
                  onClick={() => props.onEdit({ kind: 'song.remove', occurrenceId: p.occurrence.id })}
                  disabled={placed.length <= 1}
                  aria-label="remove this pass"
                  title="remove this pass from the song — the section itself stays"
                >
                  ×
                </button>
              </span>
              {p.occurrence.id === playingId && (
                /* The sweep. `--at` is the fraction of *this block* that has elapsed, so the same
                   number works whatever the block's width is. */
                <span
                  className="strip__head"
                  aria-hidden="true"
                  style={{ '--at': String(Math.max(0, Math.min(1, props.offset / p.bars))) } as CSSProperties}
                />
              )}
            </div>
          ))}
        </div>
        {/* Spelled with its unit. Every other bare number on this line is a length too, and a lone
            digit beside a section's name reads as a count — which is exactly how it was read. */}
        <span className="arr__len" title="How long the arrangement is, in bars.">
          {total} {total === 1 ? 'bar' : 'bars'}
        </span>
      </div>
    </div>
  );
}

/**
 * One section, as a chip that is also its own little panel.
 *
 * ❗The name is an `<input>` rather than a label plus an edit button. Renaming a section is the
 * second thing anybody does and a two-step gesture for it reads as a feature that is missing; an
 * input that is styled as text costs nothing until it is used.
 */
function SectionChip({
  section,
  clipped,
  needs,
  nameOf,
  selected,
  sounding,
  onSelect,
  onEdit,
  onDuplicate,
  onPlace,
  canRemove,
  full,
}: {
  section: Section;
  clipped: Clipped[];
  needs: number;
  nameOf: (id: string) => string;
  selected: boolean;
  sounding: boolean;
  onSelect: () => void;
  onEdit: (e: SongEdit) => void;
  onDuplicate: () => void;
  onPlace: () => void;
  canRemove: boolean;
  full: boolean;
}): JSX.Element {
  /**
   * ❗**A controlled input whose value is the model would fight the caret.** Typing into a name
   * commits on every keystroke, and the round trip through `applyEdit` re-renders — which is fine
   * for the value and not for the selection. Keeping the draft locally and pushing it up on change
   * is what keeps a rename feeling like typing; the `useEffect` re-syncs when the *model* changes
   * under it, which happens when another section is duplicated from this one.
   */
  const [draft, setDraft] = useState(section.name);
  const known = useRef(section.name);
  useEffect(() => {
    if (known.current !== section.name) {
      known.current = section.name;
      setDraft(section.name);
    }
  }, [section.name]);

  const rename = (name: string) => {
    setDraft(name);
    known.current = name;
    onEdit({ kind: 'section.update', sectionId: section.id, patch: { name } });
  };

  return (
    <div
      className={`sec ${selected ? 'sec--sel' : ''} ${sounding ? 'sec--on' : ''}`}
      style={{ '--hue': String(section.hue) } as CSSProperties}
      onPointerDown={onSelect}
    >
      <input
        className="sec__name"
        value={draft}
        onChange={(e) => rename(e.target.value)}
        onFocus={onSelect}
        size={Math.max(1, draft.length)}
        // ❗The limit the store keeps, shown before it is applied rather than after. Without it the
        // input accepted any length, `section.update` clamped to a different number, and the next
        // autosave cut the name the owner had just typed — with no edit and no event to explain it.
        maxLength={MAX_SECTION_NAME}
        aria-label="section name"
        title="What this section is called. Two sections may share a name — it is a label, not an identity."
      />
      <select
        className="sec__bars"
        value={String(section.bars)}
        onChange={(e) => onEdit({ kind: 'section.update', sectionId: section.id, patch: { bars: Number(e.target.value) } })}
        aria-label="section length in bars"
        title="How long this section is, in cycles. A part longer than the section is cut at the end and starts again — a section is a clip."
      >
        {barsOptions(section.bars).map((n) => (
          <option key={n} value={String(n)}>
            {n} {n === 1 ? 'bar' : 'bars'}
          </option>
        ))}
      </select>
      {/* ❗**A warning, and it hands you the remedy rather than nagging.** A part longer than its
          section is legal and sometimes deliberate — a two-bar fill over a one-bar section is a free
          A/B alternation — so this is never an error and `checkSong` never sees it. But it is
          otherwise *silent*: the material simply never plays, which reads as a broken editor rather
          than as a number in the `<select>` beside it. Pressing it grows the section to fit, which
          is the only thing anybody wants when the warning was a surprise. */}
      {clipped.length > 0 && (
        <button
          type="button"
          className="sec__clip"
          onClick={() => onEdit({ kind: 'section.update', sectionId: section.id, patch: { bars: needs } })}
          aria-label={`${clipped.length} ${clipped.length === 1 ? 'track is' : 'tracks are'} cut short — grow this section to ${needs} bars`}
          title={`Cut short at ${section.bars} ${section.bars === 1 ? 'bar' : 'bars'}: ${clipped
            .map((c) => `${nameOf(c.trackId)} needs ${round(c.needs)}`)
            .join(', ')}.\nThe rest never plays. Click to grow this section to ${needs} ${
            needs === 1 ? 'bar' : 'bars'
          } — or leave it, if cutting is what you meant.`}
        >
          ✂
        </button>
      )}
      <span className="sec__tools">
        <button
          type="button"
          className="sec__t"
          onClick={onPlace}
          disabled={full}
          aria-label="add a pass of this section to the song"
          title="Append another pass of this section to the arrangement."
        >
          +
        </button>
        <button
          type="button"
          className="sec__t"
          onClick={onDuplicate}
          aria-label="duplicate"
          title="A copy of this section, with copies of its parts — editing the copy will not affect this one."
        >
          ⧉
        </button>
        <button
          type="button"
          className="sec__t sec__t--kill"
          onClick={() => onEdit({ kind: 'section.remove', sectionId: section.id })}
          disabled={!canRemove}
          aria-label="delete section"
          title="Delete this section, its parts and every pass of it in the song."
        >
          ×
        </button>
      </span>
    </div>
  );
}

/**
 * ❗The current value is always offered. Same trap as `lengthOptions` and `tieLengths`: a `<select>`
 * whose `value` is not among its options renders **blank**, and a song loaded from a file may carry
 * any legal length.
 */
/** `1.25 bars`, not `1.25 bar` and not `1.2500000000000002`. Spelled with its unit, per the header. */
function round(cycles: number): string {
  const n = Math.round(cycles * 100) / 100;
  return `${n} ${n === 1 ? 'bar' : 'bars'}`;
}

const barsOptions = (current: number): number[] =>
  [...new Set([...SECTION_BARS, Math.max(1, Math.min(MAX_BARS, current))])].sort((a, b) => a - b);
