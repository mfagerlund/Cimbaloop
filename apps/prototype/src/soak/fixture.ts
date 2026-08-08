/**
 * The song the soak runs against — `ROADMAP.md` R0.
 *
 * ❗**Six sections is the number the claim is about.** `SONG-MODEL.md` §7.1's whole argument is that
 * `evalDoc` re-parses every part's mini string through krill on every swap, so a six-section song
 * with six tracks is 36 parses per keystroke on the thread the scheduler wakes on. `rebuild.test.ts`
 * proves the parse *count* stays flat; it cannot prove the scheduler keeps its tick, because it
 * never starts one. This fixture is that same document, built so the browser can play it.
 *
 * ❗**The sections are duplicates, and that is deliberate rather than lazy.** `duplicateSection`
 * copies the parts, so each section owns its own — which is what a real song looks like and, more
 * to the point, is the case the memo has to work for. Sections *sharing* a part would make every
 * edit invalidate one chain reached from six places, which is the easy case and would flatter the
 * measurement.
 */
import { paint, rowFrom, type Loop } from '@cimbaloop/sequencer-model/model';
import {
  MAX_OCCURRENCES,
  MAX_SECTIONS,
  MAX_TRACKS,
  type Song,
  applyEdit,
  duplicateSection,
  editRow,
  songFromLoop,
} from '@cimbaloop/sequencer-model/song';

export interface SoakShape {
  /** Tracks, i.e. layers and therefore orbits. */
  tracks: number;
  /** Named sections, each owning its own copy of every part. */
  sections: number;
  /** Entries in the arrangement. A repeat is another occurrence, never a count. */
  occurrences: number;
  /** Bars per section. */
  bars: number;
}

/**
 * The default shape. Six tracks × six sections is `rebuild.test.ts`'s pinned document; twelve
 * occurrences is a two-minute arrangement at `bars: 1`, cps 0.5 — the length `ROADMAP.md` R0's
 * playtest asks a person to build.
 */
export const SOAK_SHAPE: SoakShape = { tracks: 6, sections: 6, occurrences: 12, bars: 1 };

/**
 * Drum voices only. A pitched track would drag `scale` and `clip` in and measure a different thing.
 *
 * ❗**Every name here is a curated pack key, and it took a listener to find out that two were not.**
 * The first draft copied `rebuild.test.ts`'s voice list, which is fine there because that benchmark
 * counts parses and never triggers a sound — but `rim` and `oh` are not in `SOUND_GROUPS` and never
 * were. Under audio they are `[getTrigger] error: sound rim not found!` on the first cycle, which is
 * the exact `rim`/`oh` failure `CLAUDE.md` already records, arriving through a fixture rather than
 * through a preset. `rs` is the rim shot and `ho` the open hat. Gated by `soak.test.ts`, because a
 * name that is wrong is silent everywhere except in the room.
 */
const VOICES = ['bd', 'sd', 'hh', 'cp', 'ho', 'rs'] as const;

/** Patterns that differ per track, so no two rows emit the same mini string and share a parse. */
const PATTERNS = [
  'x.......x.......',
  '....x.......x...',
  'x.x.x.x.x.x.x.x.',
  '..............x.',
  '....x...........',
  'x..x..x...x..x..',
] as const;

/**
 * ❗Clamped rather than trusted. Every one of these has a cap that `songFits` enforces at the
 * `validate.ts` boundary, and a soak that refuses to build is a soak that reports nothing.
 */
export function soakSong(shape: SoakShape = SOAK_SHAPE): Song {
  const tracks = Math.max(1, Math.min(shape.tracks, MAX_TRACKS));
  const sections = Math.max(1, Math.min(shape.sections, MAX_SECTIONS));
  const occurrences = Math.max(1, Math.min(shape.occurrences, MAX_OCCURRENCES));

  const loop: Loop = {
    cps: 0.5,
    base: 16,
    key: { tonic: 'C', mode: 'minor' },
    rows: Array.from({ length: tracks }, (_, i) =>
      rowFrom(`r${i}`, VOICES[i % VOICES.length]!, PATTERNS[i % PATTERNS.length]!),
    ),
  };

  let song = songFromLoop(loop, 'soak');
  const first = song.sections[0]!.id;
  song = applyEdit(song, { kind: 'section.update', sectionId: first, patch: { bars: shape.bars, name: 'A' } });

  for (let i = 1; i < sections; i++) {
    const next = duplicateSection(song, first);
    if (next.sectionId === null) break;
    song = applyEdit(next.song, {
      kind: 'section.update',
      sectionId: next.sectionId,
      // A, B, C… — the soak's log names the section it was editing, and "copy of A (3)" does not read.
      patch: { name: String.fromCharCode(65 + i) },
    });
  }

  // Round-robin the arrangement over every section, so the transport crosses a seam regularly
  // rather than sitting inside one part for the whole run.
  for (let i = song.song.length; i < occurrences; i++) {
    song = applyEdit(song, {
      kind: 'song.insert',
      sectionId: song.sections[i % song.sections.length]!.id,
      at: song.song.length,
    });
  }

  // ❗Make each section's copy *differ*, through the editor's own verb. Six identical duplicates
  // would share nothing structurally but would emit six identical mini strings, and a parse count is
  // per string — so an implementation that deduplicated by text would look like a working memo.
  for (const [s, section] of song.sections.entries()) {
    for (const [t, track] of song.tracks.entries()) {
      song = editRow(song, section.id, track.id, (l, id) => paint(l, id, (s * 5 + t * 3) % 16, true));
    }
  }

  return song;
}
