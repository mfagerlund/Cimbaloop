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
 * ❗**The song strip is proportional.** A 2-bar intro next to an 8-bar chorus is a quarter of the
 * width, because that is the one thing a strip can show that a list cannot — the *shape* of an
 * arrangement, read at a glance. The playhead is a position within it, and both come from
 * `placeSong`, so they cannot disagree about where a section starts.
 */
import type { CSSProperties, JSX } from 'react';
import { useEffect, useRef, useState } from 'react';
import {
  MAX_BARS,
  MAX_OCCURRENCES,
  MAX_SECTIONS,
  SECTION_BARS,
  type Section,
  type SectionId,
  type Song,
  type SongEdit,
  placeSong,
  songLength,
} from './song.ts';

export interface SectionsProps {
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

export function Sections(props: SectionsProps): JSX.Element {
  const { song, current } = props;
  const placed = placeSong(song);
  const total = songLength(song);

  return (
    <div className="arr">
      <div className="arr__line">
        <span className="arr__label" title="Every section that exists. Click one to edit it; the grid below shows the section that is lit.">
          sections
        </span>
        <div className="arr__chips">
          {song.sections.map((s) => (
            <SectionChip
              key={s.id}
              section={s}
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
        {/* ❗`--total` is the strip's own scale, so every block is `bars / total` of the width and
            the playhead is a fraction of the same number. Written from here because it is a property
            of the arrangement, not of the stylesheet. */}
        <div className="strip" style={{ '--total': String(Math.max(1, total)) } as CSSProperties}>
          {placed.map((p, i) => (
            <div
              key={p.occurrence.id}
              className={`strip__b ${p.occurrence.sectionId === current ? 'strip__b--sel' : ''} ${
                props.playing === i ? 'strip__b--on' : ''
              }`}
              style={{ '--bars': String(p.bars) } as CSSProperties}
            >
              <button
                type="button"
                className="strip__name"
                onClick={() => props.onCurrent(p.occurrence.sectionId)}
                title={`${p.section?.name ?? '?'} — ${p.bars} ${p.bars === 1 ? 'bar' : 'bars'}, from bar ${p.start + 1}. Click to edit this section.`}
              >
                {p.section?.name ?? '?'}
              </button>
              <span className="strip__tools">
                <button
                  type="button"
                  className="strip__t"
                  onClick={() => props.onEdit({ kind: 'song.reorder', occurrenceId: p.occurrence.id, by: -1 })}
                  disabled={i === 0}
                  aria-label="move earlier"
                  title="move this pass earlier"
                >
                  ◂
                </button>
                <button
                  type="button"
                  className="strip__t"
                  onClick={() => props.onEdit({ kind: 'song.reorder', occurrenceId: p.occurrence.id, by: 1 })}
                  disabled={i === placed.length - 1}
                  aria-label="move later"
                  title="move this pass later"
                >
                  ▸
                </button>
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
              {props.playing === i && (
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
      onPointerDown={onSelect}
    >
      <input
        className="sec__name"
        value={draft}
        onChange={(e) => rename(e.target.value)}
        onFocus={onSelect}
        size={Math.max(1, draft.length)}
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
const barsOptions = (current: number): number[] =>
  [...new Set([...SECTION_BARS, Math.max(1, Math.min(MAX_BARS, current))])].sort((a, b) => a - b);
