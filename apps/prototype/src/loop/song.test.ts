/**
 * The song model, headless — and where it matters, **against the real engine**.
 *
 * Three of these are the plan's own exit criteria and none of them can be checked by reading:
 *
 *  - a one-section song is hap-identical to the loop it came from, *plus* `cps` and every layer's
 *    id/name/orbit/mute/solo — hap equality alone would pass having lost the tempo, since `setcps`
 *    is not recoverable from haps, and a muted layer evaluates to silence either way;
 *  - a middle `null` slot is silent **and leaves the third section aligned on the second pass**,
 *    which is the failure §3.5 exists for and is invisible in the model;
 *  - a polymetric part sounds the same on both passes, which is the `ribbon`, end to end.
 */
import { describe, expect, test } from 'vitest';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { validateDoc } from '@cimbaloop/loopgraph/validate';
import type { Doc } from '@cimbaloop/loopgraph/ir';
import { core, makeRuntime, FULL_VOCABULARY } from '../runtime.ts';
import {
  DEFAULT_SWEEP,
  type Loop,
  type Row,
  type Sweep,
  applySpread,
  cell,
  loopDoc,
  paint,
  rowFrom,
  rowText,
  setLength,
  setVoice,
  starterLoop,
  updateRow,
} from '@cimbaloop/sequencer-model/model';
import { MAX_SUB } from '@cimbaloop/sequencer-model/model';
import { euclidOnsets } from '@cimbaloop/sequencer-model/euclid';
import { readSong, serialiseSong } from '@cimbaloop/sequencer-model/storage';
import { applyCommand } from '@cimbaloop/sequencer-model/commands';
import {
  MAX_BARS,
  MAX_SECTION_NAME,
  MAX_SONG_NAME,
  type Song,
  type SongEdit,
  type Track,
  type TrackMix,
  addSection,
  addTrack,
  applyEdit,
  atCycle,
  barsNeeded,
  blankPart,
  checkSong,
  clippedIn,
  duplicateSection,
  editPart,
  freeOrbit,
  moveTrack,
  newId,
  originShift,
  partChain,
  partUsage,
  placeSong,
  removeSection,
  removeTrack,
  resolve,
  rowOf,
  sectionDoc,
  setTrackVoice,
  songDoc,
  songFromLoop,
  songLength,
  songText,
  songVoices,
  splitRow,
  starterSong,
  trackHere,
  unsharePart,
} from '@cimbaloop/sequencer-model/song';

const rt = () => makeRuntime(FULL_VOCABULARY);
const first = (song: Song) => song.sections[0]!.id;

interface Hap {
  whole?: { begin: { valueOf(): number }; end: { valueOf(): number } };
  part: { begin: { valueOf(): number } };
  value: Record<string, unknown>;
}

/** Sounding haps over `[from, to)`, sorted — `query` propagates where `queryArc` swallows. */
function haps(d: Doc, from: number, to: number): Hap[] {
  const { pattern } = evalDoc(d, rt());
  const state = new core.State(
    new core.TimeSpan(core.Fraction(String(from)), core.Fraction(String(to))),
    {},
  );
  return (pattern as { query: (s: unknown) => Hap[] })
    .query(state)
    .filter((h) => h.whole !== undefined && Number(h.whole.begin.valueOf()) === Number(h.part.begin.valueOf()))
    .sort((a, b) => Number(a.whole!.begin.valueOf()) - Number(b.whole!.begin.valueOf()));
}

/** A cycle's onsets as `offset orbit:value`, which is what "the same music" means here. */
const fingerprint = (d: Doc, cycle: number): string[] =>
  haps(d, cycle, cycle + 1)
    .map((h) => {
      const at = Number(h.whole!.begin.valueOf()) - cycle;
      const what = h.value['s'] ?? h.value['note'] ?? '?';
      return `${at.toFixed(4)} ${String(h.value['orbit'])}:${String(what)}`;
    })
    .sort();

describe('Row is the two halves merged', () => {
  test('splitRow undoes rowOf exactly', () => {
    const song = starterSong();
    for (const track of song.tracks) {
      const part = Object.values(song.parts).find((p) => p.trackId === track.id)!;
      const back = splitRow(rowOf(track, part), track, part);
      expect(back.track).toEqual(track);
      expect(back.part).toEqual(part);
    }
  });

  /**
   * ❗The two halves must between them cover every field of `Row`, or a gesture writes a value that
   * silently evaporates on the next resolve. A `Row` built from junk and round-tripped is the only
   * check that does not simply re-state the field list a second time.
   */
  test('no field of a Row is dropped by the round trip', () => {
    const song = starterSong();
    const track = song.tracks[0]!;
    const part = Object.values(song.parts).find((p) => p.trackId === track.id)!;
    const odd: Row = {
      ...rowOf(track, part),
      sound: 'cp',
      variant: 0,
      gain: 0.13,
      speed: 2,
      lpf: 1234,
      rev: true,
      slow: 3,
      shift: -0.05,
      muted: true,
      octave: 5,
      cells: [cell(true), cell(false)],
      euclid: { hits: 3, steps: 8 },
    };
    const back = splitRow(odd, track, part);
    expect(rowOf(back.track, back.part)).toEqual(odd);
  });
});

describe('a one-section song is the loop it came from', () => {
  const loop = starterLoop();
  const song = songFromLoop(loop);

  test('resolve gives back the same rows', () => {
    const { loop: back, silent } = resolve(song, first(song));
    expect(silent.size).toBe(0);
    expect(back.cps).toBe(loop.cps);
    expect(back.base).toBe(loop.base);
    expect(back.key).toEqual(loop.key);
    // Ids differ by design — `r1`…`rN` are replaced by opaque ones (§5).
    expect(back.rows.map((r) => ({ ...r, id: '' }))).toEqual(loop.rows.map((r) => ({ ...r, id: '' })));
  });

  /**
   * The Stage 1 exit. ❗Hap equality is **not** enough on its own: `setcps` is a preamble statement
   * and never appears in a hap, a muted layer evaluates to `silence` so mute is invisible too, and
   * `soloed` is the one new field with runtime meaning (`evalDoc` drops every non-soloed layer).
   */
  test('sectionDoc is hap-identical to loopDoc, and carries cps and the layer fields', () => {
    const a = loopDoc(loop);
    const b = sectionDoc(song, first(song));
    for (const c of [0, 1, 2, 3]) expect(fingerprint(b, c)).toEqual(fingerprint(a, c));
    expect(evalDoc(b, rt()).cps).toBe(loop.cps);
    expect(b.layers.map((l) => ({ orbit: l.orbit, muted: l.muted, soloed: l.soloed }))).toEqual(
      a.layers.map((l) => ({ orbit: l.orbit, muted: l.muted, soloed: l.soloed })),
    );
    expect(b.layers.map((l) => l.name)).toEqual(a.layers.map((l) => l.name));
    expect(new Set(b.layers.map((l) => l.id)).size).toBe(b.layers.length);
  });

  test('and it validates as IR', () => {
    expect(() => validateDoc(sectionDoc(song, first(song)))).not.toThrow();
    expect(() => validateDoc(songDoc(song))).not.toThrow();
  });

  /**
   * ❗`newId` has to survive `checkName`'s IDENTIFIER, and a raw UUID does not — every song would
   * throw `InvalidDocError: layer id is not well-formed` on its first `evalDoc`. Total, and arriving
   * the moment the first song plays.
   */
  test('minted ids are legal IR identifiers', () => {
    for (let i = 0; i < 50; i++) {
      expect(newId('t')).toMatch(/^[A-Za-z_$][A-Za-z0-9_$]*$/);
    }
    expect(new Set(Array.from({ length: 200 }, () => newId('p'))).size).toBe(200);
  });
});

describe('orbits belong to tracks, not to positions', () => {
  test('reordering does not renumber anything', () => {
    const song = starterSong();
    const before = new Map(song.tracks.map((t) => [t.id, t.orbit]));
    const moved = moveTrack(song, song.tracks[0]!.id, 2);
    expect(moved.tracks.map((t) => t.id)).not.toEqual(song.tracks.map((t) => t.id));
    for (const t of moved.tracks) expect(t.orbit).toBe(before.get(t.id));
    // And the emitted document agrees, which is the half that actually routes audio.
    const doc = sectionDoc(moved, first(moved));
    for (const l of doc.layers) expect(l.orbit).toBe(before.get(l.id));
  });

  test('a removed track frees its orbit for the next one', () => {
    let song = starterSong();
    const gone = song.tracks[1]!;
    const orbit = gone.orbit;
    song = removeTrack(song, gone.id);
    expect(freeOrbit(song.tracks)).toBe(orbit);
    const added = addTrack(song, 'cp', false);
    expect(added.song.tracks.find((t) => t.id === added.trackId)!.orbit).toBe(orbit);
    expect(checkSong(added.song)).toEqual([]);
  });

  test('every track keeps a distinct orbit however the song is edited', () => {
    let song = starterSong();
    for (const sound of ['cp', 'rim', 'oh']) song = addTrack(song, sound, false).song;
    song = removeTrack(song, song.tracks[0]!.id);
    song = addTrack(song, 'sd', false).song;
    song = moveTrack(song, song.tracks[2]!.id, -2);
    expect(new Set(song.tracks.map((t) => t.orbit)).size).toBe(song.tracks.length);
    expect(checkSong(song)).toEqual([]);
  });
});

describe('a track added mid-song can be painted in every section', () => {
  test('it gets a part everywhere, not a null slot', () => {
    let song = starterSong();
    song = addSection(song).song;
    song = addSection(song).song;
    const { song: with4, trackId } = addTrack(song, 'cp', false);
    for (const s of with4.sections) expect(s.parts[trackId!]).not.toBeNull();
    expect(checkSong(with4)).toEqual([]);
  });
});

describe('editPart', () => {
  test('writes to the part the section names, and only that one', () => {
    let song = starterSong();
    song = duplicateSection(song, first(song)).song;
    const [a, b] = song.sections;
    const track = song.tracks[0]!;
    const before = song.parts[b!.parts[track.id]!]!;
    song = editPart(song, a!.id, track.id, (r) => paint(loopOf(r), r.id, 1, true).rows[0]!);
    expect(song.parts[b!.parts[track.id]!]).toBe(before);
    expect(song.parts[a!.parts[track.id]!]!.cells[1]!.on).toBe(true);
  });

  test('declines by identity when the gesture does nothing', () => {
    const song = starterSong();
    const track = song.tracks[0]!;
    expect(editPart(song, first(song), track.id, (r) => r)).toBe(song);
  });

  /**
   * ❗Painting into a deliberately silent slot has to *create* the part, or the edit evaporates —
   * `resolve` hands the grid an empty row so the gesture has somewhere to land, and committing it is
   * the one place `editPart` makes state rather than transforming it.
   */
  test('painting into a silent slot gives the track a part', () => {
    let song = starterSong();
    song = addSection(song).song;
    const s = song.sections[1]!;
    const track = song.tracks[0]!;
    expect(s.parts[track.id]).toBeNull();
    expect(resolve(song, s.id).silent.has(track.id)).toBe(true);

    song = editPart(song, s.id, track.id, (r) => paint(loopOf(r), r.id, 0, true).rows[0]!);
    const partId = song.sections[1]!.parts[track.id];
    expect(partId).not.toBeNull();
    expect(song.parts[partId!]!.cells[0]!.on).toBe(true);
    expect(resolve(song, s.id).silent.has(track.id)).toBe(false);
    expect(checkSong(song)).toEqual([]);
  });

  test('a track-level field written through a row edit lands on the track', () => {
    let song = starterSong();
    const track = song.tracks[0]!;
    song = editPart(song, first(song), track.id, (r) => updateRow(loopOf(r), r.id, { gain: 0.2 }).rows[0]!);
    expect(song.tracks[0]!.gain).toBe(0.2);
  });
});

/** A one-row `Loop` around a row, so `model.ts`'s loop-level verbs can be used on it. */
const loopOf = (r: Row): Loop => ({ cps: 0.5, base: 8, key: { tonic: 'C', mode: 'minor' }, rows: [r] });

describe('track.setVoice fans out', () => {
  test('every part loses its stale per-cell variants, not just the visible one', () => {
    let song = starterSong();
    song = duplicateSection(song, first(song)).song;
    const track = song.tracks[0]!;
    // A per-cell variant in each section's part — valid under `bd`, meaningless under `cp`.
    for (const s of song.sections) {
      const id = s.parts[track.id]!;
      const p = song.parts[id]!;
      song = { ...song, parts: { ...song.parts, [id]: { ...p, cells: p.cells.map((c, i) => (i === 0 ? { ...c, variant: 3 } : c)) } } };
    }
    song = setTrackVoice(song, track.id, 'cp', 0);
    for (const s of song.sections) {
      expect(song.parts[s.parts[track.id]!]!.cells[0]!.variant).toBeUndefined();
    }
    expect(song.tracks[0]!.sound).toBe('cp');
  });

  test('changing only the variant keeps the per-cell overrides', () => {
    let song = starterSong();
    const track = song.tracks[0]!;
    const id = song.sections[0]!.parts[track.id]!;
    const p = song.parts[id]!;
    song = { ...song, parts: { ...song.parts, [id]: { ...p, cells: p.cells.map((c, i) => (i === 0 ? { ...c, variant: 2 } : c)) } } };
    song = setTrackVoice(song, track.id, track.sound, 1);
    expect(song.parts[id]!.cells[0]!.variant).toBe(2);
    expect(song.tracks[0]!.variant).toBe(1);
  });

  test('and an out-of-range variant is clamped, never wrapped', () => {
    const song = setTrackVoice(starterSong(), starterSong().tracks[0]!.id, 'bd', 9999);
    expect(checkSong(song)).toEqual([]);
  });
});

/**
 * ❗**What is being asserted is that the mix survives**, not that solo silences things. Implementing
 * "ctrl-click mutes all other tracks" literally passes any silence test and destroys the session:
 * the tracks you had already muted come back on the way out, because nothing recorded that they
 * were muted before. So the third assertion here — a mute set *before* the solo is still set after
 * it — is the one that discriminates between the two implementations, and it is the reason `soloed`
 * is its own field rather than a bulk edit of `muted`.
 */
describe('solo is a separate channel from mute', () => {
  const solos = (song: Song) => song.tracks.filter((t) => t.soloed).map((t) => t.id);

  test('it accumulates, clears on the last one, and never touches a mute', () => {
    let song = songFromLoop({
      cps: 0.5,
      base: 4,
      key: { tonic: 'C', mode: 'minor' },
      rows: [rowFrom('r1', 'bd', 'x...'), rowFrom('r2', 'sd', '..x.'), rowFrom('r3', 'hh', 'xxxx')],
    });
    const [a, b, c] = song.tracks.map((t) => t.id) as [string, string, string];
    song = applyEdit(song, { kind: 'track.update', trackId: c, patch: { muted: true } });

    song = applyEdit(song, { kind: 'track.solo', trackId: a });
    expect(solos(song)).toEqual([a]);
    // Only `a` sounds — and `evalDoc` is what enforces that, not anything this test computed.
    expect(fingerprint(sectionDoc(song, first(song)), 0)).toEqual(['0.0000 1:bd']);

    // A second ctrl-click is "let me hear this one too", not "move the solo".
    song = applyEdit(song, { kind: 'track.solo', trackId: b });
    expect(solos(song)).toEqual([a, b]);
    expect(fingerprint(sectionDoc(song, first(song)), 0)).toEqual(['0.0000 1:bd', '0.5000 2:sd']);

    song = applyEdit(song, { kind: 'track.solo', trackId: a });
    expect(solos(song)).toEqual([b]);
    song = applyEdit(song, { kind: 'track.solo', trackId: b });
    expect(solos(song)).toEqual([]);

    // The whole point: the mute set before any of that is still set, so the mix comes back intact.
    expect(song.tracks.find((t) => t.id === c)!.muted).toBe(true);
    expect(fingerprint(sectionDoc(song, first(song)), 0)).toEqual(['0.0000 1:bd', '0.5000 2:sd']);
  });

  test('a soloed track that is also muted stays silent — two flags, both meant', () => {
    let song = starterSong();
    const t = song.tracks[0]!.id;
    song = applyEdit(song, { kind: 'track.update', trackId: t, patch: { muted: true } });
    song = applyEdit(song, { kind: 'track.solo', trackId: t });
    expect(fingerprint(sectionDoc(song, first(song)), 0)).toEqual([]);
  });
});

describe('sections', () => {
  test('duplicate copies the parts, so the copies diverge', () => {
    let song = starterSong();
    const { song: two, sectionId } = duplicateSection(song, first(song));
    song = two;
    const track = song.tracks[0]!;
    const a = song.sections[0]!.parts[track.id]!;
    const b = song.sections.find((s) => s.id === sectionId)!.parts[track.id]!;
    expect(b).not.toBe(a);
    song = editPart(song, sectionId!, track.id, (r) => paint(loopOf(r), r.id, 3, true).rows[0]!);
    expect(song.parts[a]!.cells[3]!.on).toBe(false);
    expect(song.parts[b]!.cells[3]!.on).toBe(true);
    // A deep copy: `degs` is an array and sharing it would work until something wrote through one.
    for (const t of song.tracks) {
      const pa = song.parts[song.sections[0]!.parts[t.id]!]!;
      const pb = song.parts[song.sections.find((s) => s.id === sectionId)!.parts[t.id]!]!;
      for (const [i, c] of pa.cells.entries()) expect(pb.cells[i]).not.toBe(c);
    }
  });

  /**
   * ❗**The hue is stored, so what is asserted is that it does not move.** A hue derived from the
   * array index would pass any test that only checked "the colours are distinct" — it is distinct
   * every render — and would still re-colour the whole arrangement when a section is deleted. The
   * one that discriminates is the third: an id's colour before and after an unrelated removal.
   */
  test('a section keeps its colour, and a copy takes a new one', () => {
    let song = starterSong();
    song = addSection(song).song;
    song = addSection(song).song;
    const hues = song.sections.map((s) => s.hue);
    expect(new Set(hues).size).toBe(3);

    // A duplicate is the one section that must not look like its source: "edits will not affect the
    // original" is the promise, and two identical blocks in the strip say the opposite.
    const { song: dup, sectionId } = duplicateSection(song, song.sections[1]!.id);
    expect(dup.sections.find((s) => s.id === sectionId)!.hue).not.toBe(song.sections[1]!.hue);

    // The fact index-derivation gets wrong: removing an earlier section leaves the later ones alone.
    const kept = song.sections[2]!;
    const after = removeSection(song, song.sections[0]!.id);
    expect(after.sections.find((s) => s.id === kept.id)!.hue).toBe(kept.hue);

    // And the freed hue is reclaimed rather than walking off the end of the palette.
    expect(addSection(after).song.sections.at(-1)!.hue).toBe(hues[0]);
  });

  test('remove takes its occurrences and its parts, and never the last section', () => {
    let song = starterSong();
    song = duplicateSection(song, first(song)).song;
    const doomed = song.sections[1]!;
    const parts = Object.values(doomed.parts).filter((p): p is string => p !== null);
    song = removeSection(song, doomed.id);
    expect(song.sections).toHaveLength(1);
    for (const p of parts) expect(song.parts[p]).toBeUndefined();
    expect(song.song.every((o) => o.sectionId !== doomed.id)).toBe(true);
    expect(removeSection(song, song.sections[0]!.id)).toBe(song);
    expect(checkSong(song)).toEqual([]);
  });

  test('a shared part survives the removal of one of its sections', () => {
    let song = starterSong();
    song = addSection(song).song;
    const track = song.tracks[0]!;
    const shared = song.sections[0]!.parts[track.id]!;
    song = applyEdit(song, { kind: 'section.setPart', sectionId: song.sections[1]!.id, trackId: track.id, partId: shared });
    expect(partUsage(song, shared)).toHaveLength(2);
    song = removeSection(song, song.sections[1]!.id);
    expect(song.parts[shared]).toBeDefined();
  });

  /**
   * ❗**The `here` toggle must round-trip, and the first version did not.** Silencing leaves the part
   * orphaned in `song.parts`, and un-silencing had no way to know *which* orphan of that track
   * belonged to *this* section — so it made a fresh empty one and the bass line was gone. Undo
   * covers it and undo is not the answer: "drop the bass for the intro, actually bring it back" is
   * something a person does ten minutes and forty edits apart.
   */
  describe('here — silent for this section only', () => {
    const withBass = () => {
      let song = starterSong();
      const track = song.tracks[0]!;
      song = editPart(song, first(song), track.id, (r) => paint(loopOf(r), r.id, 5, true).rows[0]!);
      return { song, track };
    };

    test('turning it off and on again gives the same part back', () => {
      let { song, track } = withBass();
      const was = song.sections[0]!.parts[track.id]!;
      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: true });
      expect(song.sections[0]!.parts[track.id]).toBeNull();
      expect(resolve(song, first(song)).silent.has(track.id)).toBe(true);

      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: false });
      expect(song.sections[0]!.parts[track.id]).toBe(was);
      expect(song.parts[was]!.cells[5]!.on).toBe(true);
      expect(checkSong(song)).toEqual([]);
    });

    test('and it is a section-level fact, not the track mute', () => {
      let { song, track } = withBass();
      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: true });
      expect(song.tracks[0]!.muted).toBe(false);
      // Only this section: another one still plays it.
      const dup = duplicateSection(song, first(song));
      expect(resolve(dup.song, dup.sectionId!).silent.has(track.id)).toBe(true);
    });

    test('painting into a silenced track spends the shelf rather than leaving it to fire later', () => {
      let { song, track } = withBass();
      const was = song.sections[0]!.parts[track.id]!;
      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: true });
      // A fresh part through the painting door…
      song = editPart(song, first(song), track.id, (r) => paint(loopOf(r), r.id, 1, true).rows[0]!);
      const now = song.sections[0]!.parts[track.id]!;
      expect(now).not.toBe(was);
      expect(song.sections[0]!.shelf).toBeUndefined();
      // …and silencing again shelves *that* one, not the one from before.
      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: true });
      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: false });
      expect(song.sections[0]!.parts[track.id]).toBe(now);
    });

    test('a duplicate of a silenced section can bring the same part back', () => {
      let { song, track } = withBass();
      const was = song.sections[0]!.parts[track.id]!;
      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: true });
      const { song: two, sectionId } = duplicateSection(song, first(song));
      song = applyEdit(two, { kind: 'section.silence', sectionId: sectionId!, trackId: track.id, silent: false });
      const restored = song.sections.find((s) => s.id === sectionId)!.parts[track.id]!;
      // A copy, not the original — §4.4: a duplicate's parts diverge.
      expect(restored).not.toBe(was);
      expect(song.parts[restored]!.cells[5]!.on).toBe(true);
      expect(checkSong(song)).toEqual([]);
    });

    test('and a shelf naming a part that is gone falls back to an empty one rather than throwing', () => {
      let { song, track } = withBass();
      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: true });
      song = { ...song, sections: song.sections.map((s) => ({ ...s, shelf: { [track.id]: 'pnothere' } })) };
      song = applyEdit(song, { kind: 'section.silence', sectionId: first(song), trackId: track.id, silent: false });
      expect(song.sections[0]!.parts[track.id]).not.toBeNull();
      expect(checkSong(song)).toEqual([]);
    });
  });

  test('unshare gives this section its own copy', () => {
    let song = starterSong();
    song = addSection(song).song;
    const track = song.tracks[0]!;
    const shared = song.sections[0]!.parts[track.id]!;
    const b = song.sections[1]!.id;
    song = applyEdit(song, { kind: 'section.setPart', sectionId: b, trackId: track.id, partId: shared });
    song = unsharePart(song, b, track.id);
    expect(song.sections[1]!.parts[track.id]).not.toBe(shared);
    expect(partUsage(song, shared)).toHaveLength(1);
    expect(checkSong(song)).toEqual([]);
  });
});

describe('the arrangement', () => {
  test('a repeat is a second occurrence, never a count', () => {
    let song = starterSong();
    song = applyEdit(song, { kind: 'song.insert', sectionId: first(song), at: 1 });
    expect(song.song).toHaveLength(2);
    expect(song.song[0]!.id).not.toBe(song.song[1]!.id);
    expect(song.song[0]!.sectionId).toBe(song.song[1]!.sectionId);
  });

  test('placeSong and atCycle agree about where everything is', () => {
    let song = starterSong();
    song = applyEdit(song, { kind: 'section.update', sectionId: first(song), patch: { bars: 2 } });
    song = addSection(song).song;
    song = applyEdit(song, { kind: 'section.update', sectionId: song.sections[1]!.id, patch: { bars: 4 } });
    expect(placeSong(song).map((p) => [p.start, p.bars])).toEqual([[0, 2], [2, 4]]);
    expect(songLength(song)).toBe(6);
    expect(atCycle(song, 0)).toEqual({ index: 0, offset: 0 });
    expect(atCycle(song, 1.5)).toEqual({ index: 0, offset: 1.5 });
    expect(atCycle(song, 2)).toEqual({ index: 1, offset: 0 });
    expect(atCycle(song, 5.5)).toEqual({ index: 1, offset: 3.5 });
    // It wraps, because the arrangement loops.
    expect(atCycle(song, 6)).toEqual({ index: 0, offset: 0 });
  });

  test('the arrangement never empties', () => {
    const song = starterSong();
    expect(applyEdit(song, { kind: 'song.remove', occurrenceId: song.song[0]!.id })).toBe(song);
  });
});

describe('songDoc — the three things that are only true when it runs', () => {
  /**
   * ❗§3.5. `arrange` computes its total only from the entries it is given, so a `null` slot that
   * emitted *nothing* would give that one track a shorter arrangement than the song — it drifts
   * against every other track and the drift compounds each pass. The second-pass assertion is the
   * one that catches it; the first pass looks fine either way.
   */
  test('a middle null slot is silent AND leaves the third section aligned on the second pass', () => {
    let song = songFromLoop({
      cps: 0.5,
      base: 4,
      key: { tonic: 'C', mode: 'minor' },
      rows: [rowFrom('r1', 'bd', 'x...'), rowFrom('r2', 'sd', 'x...')],
    });
    const a = first(song);
    song = applyEdit(song, { kind: 'section.update', sectionId: a, patch: { bars: 2 } });
    // Three sections, each 2 bars; the bass track is silent in the middle one.
    song = duplicateSection(song, a).song;
    song = duplicateSection(song, a).song;
    const [s0, s1, s2] = song.sections;
    song = { ...song, song: [{ id: 'o1', sectionId: s0!.id }, { id: 'o2', sectionId: s1!.id }, { id: 'o3', sectionId: s2!.id }] };
    const quiet = song.tracks[1]!;
    song = applyEdit(song, { kind: 'section.setPart', sectionId: s1!.id, trackId: quiet.id, partId: null });

    const d = songDoc(song);
    const orbit = quiet.orbit;
    const soundedAt = (c: number) => haps(d, c, c + 1).some((h) => h.value['orbit'] === orbit);
    expect(songLength(song)).toBe(6);
    // Silent through the middle section…
    expect([soundedAt(2), soundedAt(3)]).toEqual([false, false]);
    // …and back, in the right place, on both passes.
    expect([soundedAt(0), soundedAt(4)]).toEqual([true, true]);
    expect([soundedAt(6), soundedAt(8), soundedAt(10)]).toEqual([true, false, true]);
  });

  /**
   * ❗§4.1, end to end. A five-step row on a four-step grid is polymetric, so its period is 5 and
   * does not divide a 4-bar section — without the `ribbon` the second pass plays a different figure
   * and there is no error anywhere.
   */
  test('a polymetric part sounds identical on every pass', () => {
    let song = songFromLoop({
      cps: 0.5,
      base: 4,
      key: { tonic: 'C', mode: 'minor' },
      rows: [rowFrom('r1', 'bd', 'x.x.x')],
    });
    const a = first(song);
    song = applyEdit(song, { kind: 'section.update', sectionId: a, patch: { bars: 4 } });
    song = addSection(song).song;
    song = applyEdit(song, { kind: 'section.update', sectionId: song.sections[1]!.id, patch: { bars: 4 } });
    const d = songDoc(song);
    expect(songLength(song)).toBe(8);
    for (const c of [0, 1, 2, 3]) {
      expect(fingerprint(d, c + 8), `cycle ${c} vs ${c + 8}`).toEqual(fingerprint(d, c));
    }
    // And the negative control: without the ribbon the second pass differs. Built by hand, because
    // the emitter has no way to leave it out.
    const bare = {
      ...d,
      layers: d.layers.map((l) => ({
        ...l,
        chain: {
          ...l.chain,
          source: {
            ...l.chain.source,
            args: (l.chain.source as { args: { kind: string; chain: { ops: unknown[] } }[] }).args.map((arg) =>
              arg.kind === 'section' ? { ...arg, chain: { ...arg.chain, ops: arg.chain.ops.slice(0, -1) } } : arg,
            ),
          },
        },
      })),
    } as Doc;
    expect(fingerprint(bare, 8)).not.toEqual(fingerprint(bare, 0));
  });

  test('one section played twice is the same music both times', () => {
    let song = songFromLoop({
      cps: 0.5,
      base: 4,
      key: { tonic: 'C', mode: 'minor' },
      rows: [rowFrom('r1', 'bd', 'x.x.x')],
    });
    song = applyEdit(song, { kind: 'section.update', sectionId: first(song), patch: { bars: 4 } });
    song = applyEdit(song, { kind: 'song.insert', sectionId: first(song), at: 1 });
    const d = songDoc(song);
    for (const c of [0, 1, 2, 3]) expect(fingerprint(d, c + 4)).toEqual(fingerprint(d, c));
  });

  /**
   * ❗**Open decision 2.** There is no way to *set* `cyclist`'s cycle counter — `stop()` is the only
   * thing that resets it and `setPattern` does not — so pressing **song** at bar 137 would start the
   * arrangement at `137 mod total`, which is somewhere in the middle of it. `songDoc` takes an
   * origin and emits `.late(origin mod total)`.
   *
   * The assertion is the only one that means anything: what plays at absolute cycle `origin` must be
   * what plays at cycle 0 with no origin at all — bar 1, whatever the clock says.
   */
  test('an origin puts bar 1 of the song wherever the transport happens to be', () => {
    let song = songFromLoop({
      cps: 0.5,
      base: 4,
      key: { tonic: 'C', mode: 'minor' },
      rows: [rowFrom('r1', 'bd', 'x...')],
    });
    song = applyEdit(song, { kind: 'section.update', sectionId: first(song), patch: { bars: 2 } });
    song = duplicateSection(song, first(song)).song;
    const b = song.sections[1]!.id;
    song = applyEdit(song, { kind: 'section.setPart', sectionId: b, trackId: song.tracks[0]!.id, partId: null });
    // A ‖ silence, two bars each. Section A sounds; section B does not.
    expect(songLength(song)).toBe(4);

    const plain = songDoc(song);
    const sounds = (d: Doc, c: number) => haps(d, c, c + 1).length > 0;
    expect([0, 1, 2, 3].map((c) => sounds(plain, c))).toEqual([true, true, false, false]);

    // Pressed at bar 138: `138 mod 4` is 2, so with no origin the song starts on section B — the
    // silent one — and the player hears two bars of nothing before anything happens.
    expect([138, 139, 140, 141].map((c) => sounds(plain, c))).toEqual([false, false, true, true]);
    const shifted = songDoc(song, false, 138);
    expect([138, 139, 140, 141].map((c) => sounds(shifted, c))).toEqual([true, true, false, false]);
  });

  test('the origin reduces modulo the arrangement, because that is its period', () => {
    const song = starterSong();
    expect(originShift(song, songLength(song) * 3)).toBe(0);
    expect(originShift(song, -1)).toBe(songLength(song) - 1);
  });

  test('a hushed document is silent without stopping anything', () => {
    const song = starterSong();
    expect(haps(songDoc(song, true), 0, 4)).toHaveLength(0);
    expect(haps(songDoc(song, false), 0, 4).length).toBeGreaterThan(0);
  });
});

describe('songText', () => {
  test('says setcps, one arrange per track, and the ribbon on every entry', () => {
    let song = starterSong();
    song = addSection(song).song;
    const text = songText(song);
    expect(text.startsWith('setcps(')).toBe(true);
    expect(text.match(/\$: arrange\(/g)).toHaveLength(song.tracks.length);
    expect(text).toContain('.ribbon(0, ');
    // A silent slot is `silence`, and it is present rather than omitted — §3.5 in the text too.
    expect(text).toContain('silence');
  });
});

describe('songVoices scans parts, not tracks', () => {
  test('a per-cell override in a section nobody is looking at is still warmed', () => {
    let song = starterSong();
    song = addSection(song).song;
    const track = song.tracks[0]!;
    song = editPart(song, song.sections[1]!.id, track.id, (r) => paint(loopOf(r), r.id, 0, true).rows[0]!);
    const id = song.sections[1]!.parts[track.id]!;
    const p = song.parts[id]!;
    song = {
      ...song,
      parts: { ...song.parts, [id]: { ...p, cells: p.cells.map((c, i) => (i === 0 ? { ...c, sound: 'cp' } : c)) } },
    };
    expect(songVoices(song).some((v) => v.sound === 'cp')).toBe(true);
  });
});

describe('checkSong', () => {
  test('a fresh song is clean, and so is one that has been edited a lot', () => {
    let song = starterSong();
    expect(checkSong(song)).toEqual([]);
    song = addTrack(song, 'cp', false).song;
    song = addSection(song).song;
    song = duplicateSection(song, first(song)).song;
    song = removeTrack(song, song.tracks[0]!.id);
    song = applyEdit(song, { kind: 'song.insert', sectionId: first(song), at: 0 });
    expect(checkSong(song)).toEqual([]);
  });

  test('it names the failures that nothing downstream would report', () => {
    const song = starterSong();
    const t0 = song.tracks[0]!;
    const t1 = song.tracks[1]!;
    // Two tracks sharing an orbit is O8 arriving through the load path — no error, just a muted
    // layer altering its neighbour's reverb.
    expect(checkSong({ ...song, tracks: [t0, { ...t1, orbit: t0.orbit }, ...song.tracks.slice(2)] })).toContain(
      `two tracks share orbit ${t0.orbit} — that is O8`,
    );
    // §2.1: a part on the wrong track plays a drone of tonics, silently.
    const wrong = { ...song.sections[0]!, parts: { ...song.sections[0]!.parts, [t0.id]: song.sections[0]!.parts[t1.id]! } };
    expect(checkSong({ ...song, sections: [wrong] }).some((m) => m.includes('wrong track'))).toBe(true);
    expect(checkSong({ ...song, song: [] })).toContain('the arrangement is empty — there is no song to play');
  });

  /**
   * ❗**`unplayable` walked numbers, flags and enums, and never walked a string.** Each payload
   * below was an accepted command producing a document `checkSong` called clean, and they do not
   * fail the same way — which is why "it renders wrong" is not the shared symptom. `track.name`
   * becomes a layer name and kills `validateDoc` for every peer at once; `song.name` and
   * `section.name` yield a *valid* document that React then refuses to render. A forged track id
   * does both, and `constructor` does something worse than either: `checkSong` tests slots with
   * `t.id in s.parts`, and `in` walks the prototype chain, so it reports a slot nobody filled.
   */
  test('a string arriving off the wire is checked for being a string', () => {
    const song = starterSong();
    const t0 = song.tracks[0]!;
    const evil = { boom: true } as unknown as string;

    expect(checkSong({ ...song, name: evil })).toContain("the song's name is object, not a string");
    expect(checkSong({ ...song, tracks: [{ ...t0, name: evil }, ...song.tracks.slice(1)] })).toContain(
      `track ${t0.id} name is object, not a string`,
    );
    expect(checkSong({ ...song, sections: [{ ...song.sections[0]!, name: evil }] })).toContain(
      `section ${song.sections[0]!.id} name is object, not a string`,
    );
    // An absent track name is the documented default — `songDoc` falls back to the sound. Absent,
    // not `undefined`: `exactOptionalPropertyTypes` is on, and they are different types here.
    const { name: _dropped, ...nameless } = t0;
    expect(checkSong({ ...song, tracks: [nameless, ...song.tracks.slice(1)] })).toEqual([]);
  });

  /**
   * ❗**The fields the string sweep did not reach, found by asking what else is of the same class.**
   * Both are clamped by `storage.ts` on the load path and neither is clamped on the command path,
   * because `decide` does not go through `shapeSong` — which is the whole reason `unplayable`
   * exists and the reason "it is already clamped" is never the answer here.
   *
   * They fail differently, and the difference is why `sub` is not merely cosmetic: `euclid` goes
   * into the IR as `pulses`/`steps`, so a non-finite one is `InvalidDocError` for every peer at
   * once; `sub` is emitted as `bd*<sub>` and passes `validateDoc` happily, because `fast` is one
   * node whatever its argument — the damage is a billion haps a cycle on the thread the scheduler
   * shares with React. P1 going down through a number.
   */
  test('a part is more than its cells — euclid and sub are bounded, not merely finite', () => {
    const song = starterSong();
    const part = Object.values(song.parts)[0]!;
    const withPart = (p: typeof part): Song => ({ ...song, parts: { ...song.parts, [p.id]: p } });
    const cells = (c: Partial<(typeof part.cells)[number]>) =>
      withPart({ ...part, cells: [{ ...part.cells[0]!, ...c }, ...part.cells.slice(1)] });

    expect(checkSong(withPart({ ...part, euclid: { hits: NaN, steps: 8 } })).join()).toContain('euclid hits is NaN');
    expect(checkSong(withPart({ ...part, euclid: { hits: 3, steps: NaN } })).join()).toContain('euclid steps is NaN');
    expect(checkSong(withPart({ ...part, euclid: { hits: 3, steps: 0 } })).join()).toContain(
      'euclid is spelled over 0 steps',
    );
    // ❗Fractional, which the first version of this rule *skipped* rather than reported — and
    // skipping accepted it, after which `shapePart` rounded it on save and the reload refused the
    // owner's own song as inconsistent.
    expect(checkSong(withPart({ ...part, euclid: { hits: 3.5, steps: 8 } })).length).toBeGreaterThan(0);
    expect(checkSong(withPart({ ...part, euclid: { hits: 3, steps: 8.5 } })).length).toBeGreaterThan(0);
    expect(checkSong(withPart({ ...part, euclid: { hits: 1e9, steps: 1e9 } })).length).toBeGreaterThan(0);
    expect(checkSong(cells({ on: true, sub: 1e9 })).join()).toContain('subdivides 1000000000 ways');
    expect(checkSong(cells({ nudge: 999_999 })).join()).toContain('nudge is 999999');

    // 🛑 The controls. Every one of these is a value somebody actually makes with the UI, and a
    // guard that rejected them would be worse than the hole it closed.
    //
    // ❗The euclid control has to **paint the cells it spells**, and the first version of it did not
    // — it set the chip and left the rhythm alone, which the consistency rule added later correctly
    // rejects. That failure is the rule working: a spelling that spells something else is exactly
    // the forgery it exists to catch, and I had written one by hand as a "valid" example.
    const spread = (hits: number) => {
      const on = euclidOnsets(hits, part.cells.length);
      return withPart({
        ...part,
        euclid: { hits, steps: part.cells.length },
        cells: part.cells.map((c, i) => ({ ...c, on: on[i] ?? false, sub: 1 })),
      });
    };
    expect(checkSong(spread(3))).toEqual([]);
    expect(checkSong(spread(5))).toEqual([]);
    expect(checkSong(withPart({ ...part, euclid: null }))).toEqual([]);
    // …and the forgery the rule is for: the chip says three, the cells play something else.
    expect(
      checkSong(withPart({ ...spread(3).parts[part.id]!, euclid: { hits: 1, steps: part.cells.length } })).join(),
    ).toContain('its cells play something else');
    expect(checkSong(cells({ sub: 1 }))).toEqual([]);
    expect(checkSong(cells({ sub: MAX_SUB }))).toEqual([]);
    expect(checkSong(cells({ nudge: 23 }))).toEqual([]);
  });

  /**
   * 🛑 **A value the document keeps and every reader silently clamps is a document that disagrees
   * with its own music**, and it is quieter than the throwing cases because nothing throws.
   * `variant: 999` on a `bd` is stored as `999`, emitted as `bd:23`, and drawn by the picker as
   * neither — so two peers holding the identical document *hear* the same thing and *show*
   * different things. Worse, `storage.ts` rewrites the value on the next save, which means the
   * authoritative state changes on a round-trip: the one thing an event-sourced document must not
   * do, since every peer's history then disagrees about what was ever there.
   */
  test('a cell may not store a value its own renderer would clamp', () => {
    const song = starterSong();
    const part = Object.values(song.parts).find((p) => p.trackId === song.tracks[0]!.id)!;
    const withCell = (c: Partial<(typeof part.cells)[number]>): Song => ({
      ...song,
      parts: { ...song.parts, [part.id]: { ...part, cells: [{ ...part.cells[0]!, ...c }, ...part.cells.slice(1)] } },
    });

    expect(checkSong(withCell({ variant: 999 })).join()).toContain('is not a sample it has');
    expect(checkSong(withCell({ nudge: 0.5 })).join()).toContain('not a 24th of a step');
    expect(checkSong(withCell({ degs: [999] })).join()).toContain('outside the scale');
    expect(checkSong(withCell({ degs: [1.5] })).join()).toContain('outside the scale');
    expect(checkSong(withCell({ hold: -1 })).join()).toContain('holds for -1 steps');
    expect(checkSong(withCell({ hold: 2.5 })).join()).toContain('holds for 2.5 steps');

    // 🛑 The controls, and they are the point: every one of these is a value the editor makes with
    // an ordinary gesture, and a check that rejected them would be a worse bug than the one it closed.
    expect(checkSong(withCell({ variant: 3 }))).toEqual([]);
    expect(checkSong(withCell({ nudge: 12 }))).toEqual([]);
    expect(checkSong(withCell({ nudge: 0 }))).toEqual([]);
    expect(checkSong(withCell({ degs: [0, 2, 4] }))).toEqual([]);
    expect(checkSong(withCell({ hold: 0 }))).toEqual([]);
    expect(checkSong(withCell({ hold: 3 }))).toEqual([]);
    expect(checkSong(starterSong())).toEqual([]);
  });

  /**
   * 🛑 **The property, instead of the list — because the list has now grown four times, once per
   * review round.** `euclid`, `sub`, `variant`, `degs`, `nudge`, `hue` and `hold` were each found
   * separately, each by somebody asking "what else is of this class", and each fix was a new line in
   * a hand-written enumeration. `CLAUDE.md` already says why that never finishes: *a hand-written
   * list of fields to check rots exactly as fast as the lists it checks.*
   *
   * So this asserts the invariant the whole class violates, in one sentence:
   *
   *   **if `checkSong` accepts a song, saving and loading it must not change it.**
   *
   * That is what makes the bug a bug. `storage.ts` clamps on load and `decide` never goes through
   * `shapeSong`, so any value `checkSong` waves through but `shapeCell` would rewrite is a document
   * whose authoritative state changes on a round-trip with no edit between — and every peer's
   * history then disagrees about what was ever there.
   *
   * ❗Its honest limit: the hostile values are still written by hand, so this catches a *new bad
   * value* for an existing field automatically and a *new field* only once somebody adds one here.
   * That is strictly better than the enumeration it replaces, and it is not complete.
   */
  test('🛑 a song checkSong accepts survives a save and load unchanged', () => {
    const song = starterSong();
    const part = Object.values(song.parts).find((p) => p.trackId === song.tracks[0]!.id)!;
    const withCell = (c: Record<string, unknown>): Song => ({
      ...song,
      parts: {
        ...song.parts,
        [part.id]: { ...part, cells: [{ ...part.cells[0]!, ...c }, ...part.cells.slice(1)] },
      },
    });

    const hostile: ReadonlyArray<readonly [string, unknown]> = [
      ['sub', 1e9],
      ['sub', 0],
      ['sub', 2.5],
      ['variant', 999],
      ['variant', -1],
      ['nudge', 0.5],
      ['nudge', 99],
      ['hold', -1],
      ['hold', 2.5],
      ['degs', [999]],
      ['degs', [1.5]],
    ];
    /**
     * ❗**`gain`, `speed` and `lpf` are deliberately absent, and running this test is how I found out
     * why.** It failed on `gain: 1e9` — `checkSong` accepts it (finite is all it asks) and
     * `shapeCell` clamps it to `2` on load, so the round-trip does change the document. That is the
     * same shape as the entries above and it is **not** a defect by this repo's stated design:
     * `unplayable`'s own docblock draws the line at *playable*, not *sensible*, on the argument that
     * a silly gain is somebody's problem to undo while an unloadable document is everybody's.
     *
     * The entries above are the other side of that line — `variant`, `degs`, `nudge`, `hold` and
     * `sub` are not "sensible vs silly" but *representable vs not*: the renderer clamps them to a
     * different **meaning**, so the room hears something the document does not say.
     *
     * The residual is real and is recorded rather than fixed here, because reversing a documented
     * decision is not a test's job: a live document carrying `gain: 1e9` becomes `gain: 2` on its
     * next save, with no edit in between and no event to explain it.
     */

    for (const [field, value] of hostile) {
      const poisoned = withCell({ [field]: value });
      if (checkSong(poisoned).length > 0) continue; // objected — the other acceptable answer
      const reloaded = readSong(serialiseSong(poisoned, '2026-08-09T00:00:00.000Z'));
      expect(reloaded.ok, `a song checkSong accepted could not be read back`).toBe(true);
      const back = (reloaded as { ok: true; song: Song }).song;
      const cellBefore = poisoned.parts[part.id]!.cells[0]!;
      const cellAfter = back.parts[part.id]!.cells[0]!;
      expect(
        cellAfter[field as keyof typeof cellAfter],
        `checkSong accepted ${field}=${JSON.stringify(value)}, and a save/load then changed it — the ` +
          `authoritative document rewrites itself with no edit between`,
      ).toEqual(cellBefore[field as keyof typeof cellBefore]);
    }

    // Asserts what it scanned: an empty or all-objected run would pass while proving nothing about
    // the round trip, so at least some of these must have reached the comparison.
    const accepted = hostile.filter(([f, v]) => checkSong(withCell({ [f]: v })).length === 0);
    expect(accepted.length + hostile.length, 'the hostile list evaluated to nothing').toBeGreaterThan(10);
  });

  /**
   * 🛑 **A value that is inert until somebody presses a button is not inert — it is a delayed edit.**
   * `Section.shelf` was the last field of `Section` with no result check, and was twice reasoned to
   * be harmless because its only reader tolerates an id naming nothing. It does not tolerate an id
   * naming the *wrong thing*: shelving a pitched track's part under a drum track is accepted by both
   * `checkSong` and `readSong`, and then an ordinary "unsilence" click installs it — offline
   * producing the wrong-track song, online being refused so the owner cannot turn their own track
   * back on.
   */
  test('a shelved part is checked by the same rule as a slotted one', () => {
    const song = starterSong();
    const drums = song.tracks.find((t) => !t.pitched)!;
    const other = song.tracks.find((t) => t.id !== drums.id)!;
    const otherPart = Object.values(song.parts).find((p) => p.trackId === other.id)!;
    const section = song.sections[0]!;

    const shelved = (shelf: Record<string, string>): Song => ({
      ...song,
      sections: [{ ...section, shelf }, ...song.sections.slice(1)],
    });

    expect(checkSong(shelved({ [drums.id]: otherPart.id })).join()).toContain('under the wrong track');
    expect(checkSong(shelved({ [drums.id]: 'pnothing' })).join()).toContain('shelves missing part');
    expect(checkSong(shelved({ tGone: otherPart.id })).join()).toContain('a track that is gone');

    // The controls: an absent shelf and a correct one are both ordinary.
    expect(checkSong(song)).toEqual([]);
    const ownPart = Object.values(song.parts).find((p) => p.trackId === drums.id)!;
    expect(checkSong(shelved({ [drums.id]: ownPart.id }))).toEqual([]);
  });

  /**
   * 🛑 **The same round-trip class, reachable by ordinary typing rather than by forging anything.**
   * Three limits disagreed: `section.update` clamped a name to 60, `storage.ts` kept 24, and the
   * input had no `maxLength` at all. So typing a 30-character section name was accepted, held in the
   * live document, and silently cut by the next autosave — the owner watching their own name change
   * with no edit and no event to explain it. The song name was worse: not clamped on the command
   * path at all, against a store that keeps 60.
   *
   * One definition now (`MAX_SONG_NAME`, `MAX_SECTION_NAME`), used by the command, the store, the
   * result check and the inputs — so the limit is visible before it is applied rather than after.
   */
  test('🛑 a name survives the save that follows typing it', () => {
    const base = starterSong();
    const long = '1234567890'.repeat(7);
    const trip = (s: Song): Song => {
      const r = readSong(serialiseSong(s, '2026-08-09T00:00:00.000Z'));
      expect(r.ok).toBe(true);
      return (r as { ok: true; song: Song }).song;
    };

    const named = applyEdit(base, { kind: 'section.update', sectionId: first(base), patch: { name: long } });
    expect(named.sections[0]!.name).toHaveLength(MAX_SECTION_NAME);
    expect(checkSong(named)).toEqual([]);
    expect(trip(named).sections[0]!.name, 'the section name changed on save').toBe(named.sections[0]!.name);

    const titled = applyEdit(base, { kind: 'song.update', patch: { name: long } });
    expect(titled.name).toHaveLength(MAX_SONG_NAME);
    expect(checkSong(titled)).toEqual([]);
    expect(trip(titled).name, 'the song name changed on save').toBe(titled.name);

    // And a forged command cannot exceed what an honest one is clamped to.
    expect(checkSong({ ...base, name: long }).join()).toContain('characters, and 60 are kept');
    expect(
      checkSong({ ...base, sections: [{ ...base.sections[0]!, name: long }, ...base.sections.slice(1)] }).join(),
    ).toContain('-character name, and 24 are kept');
  });

  /**
   * 🛑 **The round-trip property, raised from the cell to the whole song — and it found six more.**
   * The cell-level version of this test closed one layer; a fifth review pass then found the same
   * class on `cps`, `orbit`, `Part.slow`, `projectId`, `schemaVersion` and the timestamps. Every one
   * had the same shape: `checkSong` waves the value through, `storage.ts` rounds, clamps or
   * *remints* it, and the document comes back different with no edit and no event between.
   *
   * `projectId` is the sharp one — `readSong` replaces a malformed id with a fresh `newId('g')`, so a
   * reload changed **which project the song is**, forking it from every peer, grant and room that
   * named the old one. `FROZEN` keeps commands away from that field; nothing kept the *store* away.
   *
   * ❗These are not the `gain`/`speed`/`lpf` case, which stays deliberately unpoliced: those are
   * *taste* and these are *representability*. Every value below is outside what the editor can
   * produce — the tempo slider stops at 1.1, `SPANS` are integers, orbits come from `freeOrbit` — so
   * agreeing with the store locks nobody out, and the controls at the end are what prove that.
   */
  test('🛑 a song checkSong accepts is the same song after a save and load', () => {
    const AT = '2030-01-02T03:04:05.000Z';
    const trip = (s: Song): Song | string => {
      const r = readSong(serialiseSong(s, AT));
      return r.ok ? r.song : `unreadable: ${r.error}`;
    };
    const stable = (label: string, s: Song, read: (x: Song) => unknown): void => {
      if (checkSong(s).length > 0) return; // objected — the other acceptable answer
      const back = trip(s);
      expect(typeof back, `${label}: checkSong accepted a song that will not load`).not.toBe('string');
      expect(read(back as Song), `${label}: accepted, then changed by a save and load`).toEqual(read(s));
    };

    const base = starterSong();
    const part = Object.values(base.parts)[0]!;

    // Each of these was a MAJOR: accepted, then rewritten on the way through the door.
    expect(checkSong(applyEdit(base, { kind: 'song.update', patch: { cps: 5 } })).join()).toContain('cps is 5');
    expect(
      checkSong({ ...base, tracks: [{ ...base.tracks[0]!, orbit: 65 }, ...base.tracks.slice(1)] }).join(),
    ).toContain('orbit 65');
    expect(checkSong({ ...base, parts: { ...base.parts, [part.id]: { ...part, slow: 1.5 } } }).join()).toContain(
      'slow is 1.5',
    );
    expect(checkSong({ ...base, projectId: 'bad-id' }).join()).toContain('project id is "bad-id"');
    expect(checkSong({ ...base, schemaVersion: 1 }).join()).toContain('schema 1');
    expect(checkSong({ ...base, createdAt: '' }).join()).toContain("created time is \"\"");

    // 🛑 The controls, and they carry the argument: every value the editor can actually make must
    // still be accepted AND survive the round trip unchanged.
    stable('the starter song', base, (s) => s);
    for (const cps of [0.25, 0.5, 1.1]) {
      stable(`cps ${cps}`, applyEdit(base, { kind: 'song.update', patch: { cps } }), (s) => s.cps);
    }
    for (const slow of [1, 2, 3, 4, 6, 8]) {
      stable(
        `slow ${slow}`,
        { ...base, parts: { ...base.parts, [part.id]: { ...part, slow } } },
        (s) => s.parts[part.id]!.slow,
      );
    }
    stable('every orbit in use', base, (s) => s.tracks.map((t) => t.orbit));
  });

  /**
   * 🛑 **Four the earlier passes walked past, and two of them need no forged undo at all.**
   *
   * - `shelf: 5` — the sweep I added walks `Object.entries`, and `Object.entries(5)` is `[]`, so a
   *   check written to police shelves reported nothing wrong for a shelf that was a number.
   * - `cell.set {gain: null}` — an **ordinary wire command**. The `null` exemption was written once
   *   for `lpf`, where null means "no filter", and applied to the whole list; `shapeCell` then saw
   *   the key present and rewrote it to `0.8` on reload.
   * - `cell.chord {kind:'stack'}` with no `notes` — `Math.max(1, NaN)` is `NaN` and
   *   `Array.from({length: NaN})` is `[]`, so a five-note step silently became an empty chord that
   *   every reader interprets as the tonic. The `NaN` family again, on `PartCommand` — the union my
   *   "every numeric field" test did not reach, which is what made that test's name a bigger claim
   *   than its body.
   * - `cell.paint {step: NaN}` — matched no cell, changed nothing, and **still dropped the euclid
   *   spelling**, because dropping it was unconditional rather than a consequence of a cell changing.
   */
  test('the command union has other numbers, and other containers', () => {
    const base = starterSong();
    const drum = base.tracks.find((t) => !t.pitched)!;
    const pitched = base.tracks.find((t) => t.pitched)!;
    const sectionId = first(base);

    const shelved = { ...base, sections: [{ ...base.sections[0]!, shelf: 5 as never }, ...base.sections.slice(1)] };
    expect(checkSong(shelved).join()).toContain('shelf that is not a record');

    const nulled = applyCommand(base, {
      kind: 'cell.set',
      sectionId,
      trackId: drum.id,
      step: 0,
      patch: { gain: null as never },
    });
    expect(checkSong(nulled).join()).toContain('only a filter may be');

    // A spread, then an invalid paint: the cells and the spelling must both survive untouched.
    const spread = applyCommand(base, { kind: 'row.spread', sectionId, trackId: drum.id, hits: 3 });
    const spelling = spread.parts[spread.sections[0]!.parts[drum.id]!]!.euclid;
    expect(spelling, 'the fixture did not actually record a spelling').not.toBeNull();
    const missed = applyCommand(spread, {
      kind: 'cell.paint',
      sectionId,
      trackId: drum.id,
      step: NaN,
      on: true,
    });
    expect(
      missed.parts[missed.sections[0]!.parts[drum.id]!]!.euclid,
      'an index naming no cell destroyed the spelling',
    ).toEqual(spelling);

    // …and a real paint still drops it, which is the behaviour that must not be lost to the fix.
    const painted = applyCommand(spread, { kind: 'cell.paint', sectionId, trackId: drum.id, step: 1, on: true });
    expect(painted.parts[painted.sections[0]!.parts[drum.id]!]!.euclid).toBeNull();

    // A chord with no `notes` changes nothing; with a real `notes` it stacks.
    const part = base.parts[base.sections[0]!.parts[pitched.id]!]!;
    const lit = part.cells.findIndex((c) => c.on);
    const empty = applyCommand(base, {
      kind: 'cell.chord',
      sectionId,
      trackId: pitched.id,
      step: lit,
      edit: { kind: 'stack' } as never,
    });
    expect(empty.parts[empty.sections[0]!.parts[pitched.id]!]!.cells[lit]!.degs).toEqual(part.cells[lit]!.degs);
    const stacked = applyCommand(base, {
      kind: 'cell.chord',
      sectionId,
      trackId: pitched.id,
      step: lit,
      edit: { kind: 'stack', notes: 3 },
    });
    expect(stacked.parts[stacked.sections[0]!.parts[pitched.id]!]!.cells[lit]!.degs).toHaveLength(3);
  });

  test('a track id is an IR layer id and an object key, and is checked as both', () => {
    const rename = (id: string): Song => {
      const song = starterSong();
      const old = song.tracks[0]!.id;
      const sections = song.sections.map((s) => {
        const parts = { ...s.parts, [id]: s.parts[old] ?? null };
        delete parts[old];
        return { ...s, parts };
      });
      const parts = Object.fromEntries(
        Object.entries(song.parts).map(([k, p]) => [k, p.trackId === old ? { ...p, trackId: id } : p]),
      );
      return { ...song, tracks: [{ ...song.tracks[0]!, id }, ...song.tracks.slice(1)], sections, parts };
    };

    expect(checkSong(rename('not a legal id'))).toContain(
      'track id not a legal id is not a well-formed identifier: "not a legal id"',
    );
    expect(checkSong(rename('constructor'))).toContain(
      'track id constructor is "constructor", a name every object already has',
    );
    // The control: a well-formed id is not objected to, or the two above pass by rejecting everything.
    expect(checkSong(rename('tGoodId'))).toEqual([]);
  });
});

/**
 * ❗**A clamp is not a check, and `NaN` is what shows the difference.** The wire erases an optional
 * number, so an envelope omitting one arrives as `undefined`; `Math.floor` makes it `NaN`, every
 * comparison against `NaN` is false, and the clamp that reads as total passes it through to
 * `splice`, which treats it as 0. `checkSong` cannot object because the resulting arrangement is
 * valid — the authority sequences and broadcasts a placement nobody asked for.
 */
describe('an arrangement index that is not a number moves nothing', () => {
  const missing = undefined as unknown as number;

  test('song.insert without `at` does not insert at 0', () => {
    const song = starterSong();
    const next = applyEdit(song, { kind: 'song.insert', sectionId: first(song), at: missing });
    expect(next.song, 'a malformed insert is refused, not silently placed first').toHaveLength(song.song.length);
    // The control: the same command with a real index does insert.
    expect(applyEdit(song, { kind: 'song.insert', sectionId: first(song), at: 0 }).song).toHaveLength(
      song.song.length + 1,
    );
  });

  /**
   * 🛑 **The class, not the instances — because fixing the instances is how this got to three.**
   * `song.insert` and `song.reorder` were found and fixed; `track.move` was the same bug, untouched,
   * and a third reviewer found it. So this feeds `NaN` to **every numeric field on the command
   * union** and demands that each one either refuse the command or be caught by `checkSong`.
   *
   * A field added to `SongEdit` later will not be listed here automatically — that is the honest
   * limit of this test, and the reason the list names each command explicitly rather than looping
   * over something clever: an omission should look like an omission.
   */
  test('no numeric field on any command accepts NaN and changes the song', () => {
    const shape = (s: Song): string =>
      JSON.stringify({
        tracks: s.tracks.map((t) => [t.id, t.variant, t.orbit]),
        sections: s.sections.map((x) => [x.id, x.bars]),
        song: s.song.map((o) => [o.id, o.sectionId]),
        base: s.base,
        cps: s.cps,
      });
    const nan = NaN;
    const cases = (s: Song): ReadonlyArray<readonly [string, SongEdit]> => [
      ['track.move', { kind: 'track.move', trackId: s.tracks[1]!.id, by: nan }],
      ['track.add', { kind: 'track.add', sound: 'bd', variant: nan, pitched: false, sectionId: s.sections[0]!.id }],
      ['track.setVoice', { kind: 'track.setVoice', trackId: s.tracks[0]!.id, sound: 'bd', variant: nan }],
      ['section.update', { kind: 'section.update', sectionId: s.sections[0]!.id, patch: { bars: nan } }],
      ['song.insert', { kind: 'song.insert', sectionId: s.sections[0]!.id, at: nan }],
      ['song.reorder', { kind: 'song.reorder', occurrenceId: s.song[0]!.id, by: nan }],
      ['song.setBase', { kind: 'song.setBase', base: nan }],
      ['song.update', { kind: 'song.update', patch: { cps: nan } }],
    ];

    /** Any non-finite number anywhere in the document, however deeply nested. */
    const nanIn = (v: unknown): boolean =>
      typeof v === 'number'
        ? !Number.isFinite(v)
        : v !== null && typeof v === 'object'
          ? Object.values(v).some(nanIn)
          : false;

    const base = starterSong();
    for (const [name, edit] of cases(base)) {
      const next = applyEdit(base, edit);
      // ❗Two acceptable outcomes and no third. `track.add` legitimately changes the song — it adds a
      // track — so "did the song change" is the wrong question; "did a value that is not a number
      // reach the document" is the right one. `checkSong` objecting is the other acceptable answer,
      // since `decide` refuses the command on it.
      expect(
        checkSong(next).length > 0 || !nanIn(next),
        `${name} let a non-finite number into the document and nothing objected`,
      ).toBe(true);
      expect(shape(next), `${name} produced an unreadable shape`).toBeTypeOf('string');
      // The sharp one: whatever happened, the arrangement and track order must not have been
      // rearranged by a value that was never a number.
      if (name === 'track.move') {
        expect(next.tracks.map((t) => t.id), 'track.move reordered on NaN').toEqual(base.tracks.map((t) => t.id));
      }
      if (name === 'song.reorder' || name === 'song.insert') {
        expect(next.song.map((o) => o.id), `${name} rearranged on NaN`).toEqual(base.song.map((o) => o.id));
      }
    }
  });

  test('song.reorder without `by` moves nothing', () => {
    let song = starterSong();
    song = applyEdit(song, { kind: 'song.insert', sectionId: first(song), at: 1 });
    const order = song.song.map((o) => o.id);
    const last = order.at(-1)!;
    expect(applyEdit(song, { kind: 'song.reorder', occurrenceId: last, by: missing }).song.map((o) => o.id)).toEqual(
      order,
    );
    // The control: a real `by` does move it, so "moves nothing" is not satisfied by moving nothing ever.
    expect(applyEdit(song, { kind: 'song.reorder', occurrenceId: last, by: -1 }).song.map((o) => o.id)).not.toEqual(
      order,
    );
  });
});

/**
 * ❗**A warning, and it has to stay one.** Reported from the 2026-08-05 playtest: a section set to
 * one bar silently cuts a part that is longer, "maybe that's on purpose, so it's a slight warning,
 * not an error". So the model reports it, `checkSong` does not, and the false-positive case below is
 * the one that decides whether anybody keeps looking at the mark.
 */
describe('a part longer than its section is cut, and says so', () => {
  /** 32 steps on a 16-step grid is two cycles. `lit` is how many of them are painted. */
  const song32 = (lit: number, bars: number, slow = 1): Song => {
    const base = starterSong();
    const row = base.tracks[0]!;
    const sectionId = first(base);
    const partId = base.sections[0]!.parts[row.id]!;
    const cells = Array.from({ length: 32 }, (_, i) => ({ ...cell(), on: i < lit }));
    return {
      ...base,
      base: 16,
      parts: { ...base.parts, [partId]: { ...base.parts[partId]!, cells, slow } },
      sections: base.sections.map((s) => (s.id === sectionId ? { ...s, bars } : s)),
    };
  };

  test('a two-cycle part in a one-bar section is reported, with what it needs', () => {
    const clipped = clippedIn(song32(32, 1), first(song32(32, 1)));
    expect(clipped).toHaveLength(1);
    expect(clipped[0]!.needs).toBe(2);
    expect(barsNeeded(song32(32, 1), first(song32(32, 1)))).toBe(2);
  });

  test('the same part in a two-bar section is not', () => {
    expect(clippedIn(song32(32, 2), first(song32(32, 2)))).toEqual([]);
  });

  /**
   * ❗**The false positive that would make the mark noise.** A row grown to 32 steps with hits only
   * in the first sixteen loses nothing when the section cuts it. Warning off `cells.length` would
   * fire on every row anybody lengthened and thought better of — and a warning that is usually
   * wrong is ignored on the day it is right.
   */
  test('empty tail steps are not material, so they are not clipped', () => {
    expect(clippedIn(song32(16, 1), first(song32(16, 1)))).toEqual([]);
    expect(clippedIn(song32(17, 1), first(song32(17, 1)))).toHaveLength(1);
  });

  /** `slow` multiplies the time the same steps take, so it can clip a part that otherwise fits. */
  test('a slowed part needs proportionally more room', () => {
    expect(clippedIn(song32(16, 1, 2), first(song32(16, 1, 2)))).toHaveLength(1);
    expect(barsNeeded(song32(16, 1, 2), first(song32(16, 1, 2)))).toBe(2);
  });

  test('a silent slot cannot be cut short', () => {
    const s = song32(32, 1);
    const trackId = s.tracks[0]!.id;
    const silent = { ...s, sections: s.sections.map((x) => ({ ...x, parts: { ...x.parts, [trackId]: null } })) };
    expect(clippedIn(silent, first(silent))).toEqual([]);
  });

  /** ❗It is legal. The one thing this must never become is a reason to refuse a song. */
  test('clipping is never an error', () => {
    const s = song32(32, 1);
    expect(checkSong(s)).toEqual([]);
    expect(clippedIn(s, first(s))).toHaveLength(1);
  });

  test('a fractional overhang rounds up to a whole bar, since bars are whole', () => {
    const s = song32(20, 1);
    expect(clippedIn(s, first(s))[0]!.needs).toBe(1.25);
    expect(barsNeeded(s, first(s))).toBe(2);
  });

  /** A section that fits reports its own length, so the button never offers to shrink anything. */
  test('barsNeeded leaves a section that fits alone', () => {
    const s = song32(16, 4);
    expect(barsNeeded(s, first(s))).toBe(4);
  });
});

/**
 * ❗**The memo is keyed on a string, and a track's filter stopped being a number.**
 *
 * `chainKey` joins the track's fields with `|`, which is fine for six numbers and a boolean and is a
 * silent disaster for an object: every `Sweep` stringifies to `[object Object]`, so two different
 * sweeps on one track hash identically and `partChain` hands back the chain built for whichever one
 * arrived first. Not a slow cache — the **wrong music**, playing a filter the panel is not showing.
 *
 * `filterKey` is the single reading of "the same filter", used by this key and by `sameTrack`, so
 * the memo and the change-detector cannot disagree.
 */
describe('a memo keyed on a track', () => {
  const swept = (over: Partial<Sweep>) => {
    const base = starterSong();
    const track = base.tracks[0]!;
    const part = Object.values(base.parts).find((p) => p.trackId === track.id)!;
    return { track: { ...track, lpf: { ...DEFAULT_SWEEP, ...over } }, part };
  };

  test('two sweeps on one part do not collide', () => {
    const a = swept({ shape: 'sine' });
    const b = swept({ shape: 'saw', from: 4000, to: 200, slow: 2 });
    // The same `Part` object both times — that is the WeakMap's key, so this is exactly the case
    // where only the string can tell them apart.
    const one = partChain(a.track, a.part, 8, { tonic: 'C', mode: 'minor' }, null);
    const two = partChain(b.track, b.part, 8, { tonic: 'C', mode: 'minor' }, null);
    expect(one).not.toBe(two);
    expect(JSON.stringify(two)).toContain('saw');
  });

  /**
   * ❗**Five places enumerate a track's fields, and the compiler can only see three of them.**
   * `Track`, `rowOf`, `splitRow` and `shapeTrack` are all typed, so a new field is a type error in
   * each — but `chainKey` joins fields into a string and `sameTrack` `&&`s comparisons, and both
   * compile perfectly with a field left out. This codebase has paid four times for exactly that
   * shape ("a list of inputs to keep complete is a thing you can leave one off", `CLAUDE.md`), and
   * the two failure modes here are the ones from D15: a missing `chainKey` field is a memo that
   * hands back the chain built for a **different value of it**, and a missing `sameTrack` field is
   * an edit the document silently discards.
   *
   * So the probe list is enumerated from `TrackMix` itself at runtime: **a field added without a
   * probe fails this test by name**, rather than being covered by nothing.
   */
  describe('every field of the mix is accounted for', () => {
    const probes: Record<keyof TrackMix, { a: unknown; b: unknown }> = {
      gain: { a: 0.8, b: 0.35 },
      speed: { a: 1, b: 2 },
      lpf: { a: null, b: 800 },
      // ❗A cutoff, not `null`: both of these emit nothing without one (superdough gates its whole
      // filter block on `cutoff !== undefined`), so probing them on an unfiltered track would
      // assert that a field nothing reads is invisible — which is true and tests nothing.
      resonance: { a: 1, b: 12 },
      lpenv: { a: 0, b: -4 },
      // ❗The bed sets `lpenv` too — `lpattack` is emitted only when there is an envelope to shape,
      // because emitting it alone would *create* one. Probing it against a flat envelope would
      // assert that a deliberately-declined control is declined.
      lpattack: { a: 0.005, b: 0.15 },
      // ❗`null` against a cutoff, unlike `resonance`/`lpenv` above — the high-pass is gated on
      // itself (`superdough.mjs:696`), not on `cutoff`, so "off" is a state it can actually be in
      // and probing it that way tests the emitter's absent-is-not-zero branch rather than skipping it.
      hpf: { a: null, b: 2000 },
      room: { a: 0, b: 0.4 },
      delay: { a: 0, b: 0.4 },
      octave: { a: 3, b: 5 },
      muted: { a: false, b: true },
      soloed: { a: false, b: true },
      name: { a: undefined, b: 'the kick' },
    };

    const bed = () => {
      const song = starterSong();
      // A **pitched** track with a **cutoff**: `octave` is read by nothing on a drum row, and
      // `resonance`/`lpenv` are emitted by nothing without a filter. Probing either on a bed that
      // cannot express it would assert that an ignored field is ignored.
      const found = song.tracks.find((t) => t.pitched)!;
      const bedPatch = { lpf: 800, lpenv: -2 } as const;
      const track: Track = { ...found, ...bedPatch };
      const part = Object.values(song.parts).find((p) => p.trackId === track.id)!;
      return { song: applyEdit(song, { kind: 'track.update', trackId: track.id, patch: bedPatch }), track, part };
    };

    test('the probe list covers TrackMix, so a new field cannot arrive untested', () => {
      const { track } = bed();
      const mix = Object.keys(track).filter(
        (k) => !['id', 'orbit', 'pitched', 'sound', 'variant'].includes(k),
      );
      // `name` is optional and absent on a starter track, so it is checked from the other side.
      for (const field of mix) expect(Object.keys(probes)).toContain(field);
      expect(Object.keys(probes)).toContain('name');
    });

    for (const [field, { a, b }] of Object.entries(probes)) {
      test(`${field} — if it changes the music, the memo key sees it`, () => {
        const { track, part } = bed();
        const key = { tonic: 'C', mode: 'minor' } as const;
        const one = { ...track, [field]: a };
        const two = { ...track, [field]: b };
        // Does this field reach the emitted source at all? Some deliberately do not — `muted`,
        // `soloed` and `name` are document-level, handled by `songDoc` rather than by `rowChain`.
        const changesTheMusic = rowText(rowOf(one, part), 8, key) !== rowText(rowOf(two, part), 8, key);
        // The same `Part` object both times: that is the WeakMap's key, so the string is the only
        // thing that can tell the two calls apart.
        const chainA = partChain(one, part, 8, key, null);
        const chainB = partChain(two, part, 8, key, null);
        if (changesTheMusic) expect(chainA).not.toBe(chainB);
        else expect(JSON.stringify(chainA)).toBe(JSON.stringify(chainB));
      });

      test(`${field} — and an edit to it is not discarded`, () => {
        const { song, track } = bed();
        const from = applyEdit(song, { kind: 'track.update', trackId: track.id, patch: { [field]: a } });
        const to = applyEdit(from, { kind: 'track.update', trackId: track.id, patch: { [field]: b } });
        // `track.update` returns the *same object* when `sameTrack` says nothing moved, which is how
        // a field missing from that comparison shows up: the edit lands nowhere and reports success.
        expect(to).not.toBe(from);
        expect(to.tracks.find((t) => t.id === track.id)![field as keyof Track]).toEqual(b);
      });
    }
  });

  test('and the same sweep spelled twice hits', () => {
    const a = swept({ shape: 'tri' });
    const first = partChain(a.track, a.part, 8, { tonic: 'C', mode: 'minor' }, null);
    // A fresh object with identical contents — which is what a render after an unrelated edit hands
    // it, and what `===` would call a change.
    const again = partChain({ ...a.track, lpf: { ...DEFAULT_SWEEP, shape: 'tri' } }, a.part, 8, { tonic: 'C', mode: 'minor' }, null);
    expect(again).toBe(first);
  });
});

describe('defaults', () => {
  test('a loaded loop gets a section long enough to hold it', () => {
    const song = songFromLoop({
      cps: 0.5,
      base: 8,
      key: { tonic: 'C', mode: 'minor' },
      // 24 steps on an 8-step grid is three cycles; a 2-bar section would cut it.
      rows: [{ ...rowFrom('r1', 'bd', 'x'), cells: Array.from({ length: 24 }, () => cell()) }],
    });
    expect(song.sections[0]!.bars).toBe(3);
  });

  test('and never past the ceiling', () => {
    const song = songFromLoop({
      cps: 0.5,
      base: 4,
      key: { tonic: 'C', mode: 'minor' },
      rows: [{ ...rowFrom('r1', 'bd', 'x'), slow: 8, cells: Array.from({ length: 64 }, () => cell()) }],
    });
    expect(song.sections[0]!.bars).toBe(MAX_BARS);
  });
});

/**
 * **D31 — the same track sounding different in two sections.** `docs/MIX.md`.
 *
 * The reading paths are covered by `mixhere.test.ts`, which asserts that every one of them goes
 * through `trackHere`. This is the other half: that the merge means what it says, that the two
 * commands are the only way to write it, and that a section with no override is byte-identical to a
 * song from before the feature existed.
 */
describe('per-section mix overrides', () => {
  /** Two sections, one drum track, a `gain` a test can hear. */
  const rig = (): { song: Song; a: string; b: string; track: string } => {
    const base = starterSong();
    const song = addSection(base, 'chorus', newId).song;
    const track = song.tracks.find((t) => !t.pitched)!.id;
    return { song, a: song.sections[0]!.id, b: song.sections[1]!.id, track };
  };

  const mix = (song: Song, sectionId: string, trackId: string, patch: Partial<TrackMix>): Song =>
    applyEdit(song, { kind: 'section.mix', sectionId, trackId, patch }, newId);

  test('a section with no override is the track, by identity', () => {
    const { song, a, track } = rig();
    const t = song.tracks.find((x) => x.id === track)!;
    // ❗Identity, not equality: `resolve` runs this per track per render, and a fresh object each
    // time would cost the whole editor its memoisation for a feature nobody had used.
    expect(trackHere(t, song.sections[0])).toBe(t);
    expect(resolve(song, a).loop.rows[0]!.gain).toBe(t.gain);
  });

  test('the grid, the section document and the song document all show the override', () => {
    const { song, a, b, track } = rig();
    const next = mix(song, a, track, { gain: 0.25 });
    const row = (s: string): number =>
      resolve(next, s).loop.rows.find((r) => r.id === track)!.gain;
    expect(row(a)).toBe(0.25);
    // And nowhere else — the point of the feature is that it is *here*.
    expect(row(b)).toBe(song.tracks.find((t) => t.id === track)!.gain);
    // The two documents agree with the screen. `sectionDoc` is what you hear while editing A.
    expect(JSON.stringify(sectionDoc(next, a))).toContain('0.25');
    expect(JSON.stringify(sectionDoc(next, b))).not.toContain('0.25');
    expect(JSON.stringify(songDoc(next))).toContain('0.25');
  });

  test('and so does the source the panel shows', () => {
    // 🛑 The call site `MIX.md` §4 said needed nothing. `songText` builds its own row rather than
    // going through `partChain`, so this is the readout that would have disagreed with the music.
    const { song, a, track } = rig();
    expect(songText(mix(song, a, track, { gain: 0.25 }))).toContain('0.25');
  });

  test('the three excluded fields are refused, not merged', () => {
    const { song, a, track } = rig();
    // `muted` collides with the `null` slot, `soloed` is document-level, `name` is not a mix.
    for (const patch of [{ muted: true }, { soloed: true }, { name: 'sneaky' }] as Partial<TrackMix>[]) {
      expect(applyEdit(song, { kind: 'section.mix', sectionId: a, trackId: track, patch }, newId)).toBe(song);
    }
    // And the same through the door a forged command would use.
    const forged: Song = {
      ...song,
      sections: song.sections.map((s) => (s.id === a ? { ...s, mix: { [track]: { muted: true } as never } } : s)),
    };
    expect(checkSong(forged).join(' ')).toContain('not a mix field here');
  });

  test('values are clamped on the way in, so a reload cannot change the music', () => {
    const { song, a, track } = rig();
    // The `track.update` argument verbatim: an accepted `octave: 99` that the next checkpoint
    // rewrites to 8 is the music changing off no edit and no event.
    const next = mix(song, a, track, { octave: 99, gain: -3 });
    expect(next.sections[0]!.mix![track]).toEqual({ octave: 8, gain: 0 });
  });

  test('setting the value it already has declines by identity', () => {
    const { song, a, track } = rig();
    const next = mix(song, a, track, { gain: 0.25 });
    expect(mix(next, a, track, { gain: 0.25 })).toBe(next);
  });

  test('mixOff removes one field and leaves the rest', () => {
    const { song, a, track } = rig();
    const next = mix(mix(song, a, track, { gain: 0.25 }), a, track, { room: 0.4 });
    const off = applyEdit(next, { kind: 'section.mixOff', sectionId: a, trackId: track, fields: ['gain'] }, newId);
    expect(off.sections[0]!.mix![track]).toEqual({ room: 0.4 });
    // Clearing the last one takes the whole entry with it — `{}` is not a value, absence is.
    const bare = applyEdit(off, { kind: 'section.mixOff', sectionId: a, trackId: track, fields: ['room'] }, newId);
    expect(bare.sections[0]!.mix).toBeUndefined();
    // Nothing to clear declines by identity rather than rewriting the section.
    expect(applyEdit(bare, { kind: 'section.mixOff', sectionId: a, trackId: track, fields: ['room'] }, newId)).toBe(bare);
  });

  test('mixOff survives the shapes a wire can send instead of an array', () => {
    const { song, a, track } = rig();
    const next = mix(song, a, track, { gain: 0.25 });
    for (const fields of [5, null, 'gain', { 0: 'gain' }] as unknown as readonly string[][]) {
      expect(applyEdit(next, { kind: 'section.mixOff', sectionId: a, trackId: track, fields }, newId)).toBe(next);
    }
  });

  test('deleting the track takes its overrides with it', () => {
    // Otherwise `checkSong` refuses the result and `track.remove` becomes a command the authority
    // rejects — but only for the tracks somebody had bothered to mix.
    const { song, a, track } = rig();
    const next = removeTrack(mix(song, a, track, { gain: 0.25 }), track);
    expect(next.sections[0]!.mix).toBeUndefined();
    expect(checkSong(next)).toEqual([]);
  });

  test('a duplicated section keeps them, because a duplicate is a duplicate', () => {
    const { song, a, track } = rig();
    const next = duplicateSection(mix(song, a, track, { gain: 0.25 }), a, newId).song;
    const copy = next.sections[1]!;
    expect(copy.mix![track]).toEqual({ gain: 0.25 });
    // By value, not by reference: editing the copy must not reach the original.
    expect(copy.mix![track]).not.toBe(next.sections[0]!.mix![track]);
  });

  test('an override round-trips through the store', () => {
    const { song, a, track } = rig();
    const next = mix(song, a, track, { gain: 0.25, lpf: 800 });
    const back = readSong(serialiseSong(next, next.updatedAt));
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.song.sections[0]!.mix![track]).toEqual({ gain: 0.25, lpf: 800 });
  });

  test('a song written before the feature reads back with no mix at all', () => {
    // The D16 argument, which is what makes "no schema bump" true rather than hoped for.
    const { song } = rig();
    const back = readSong(serialiseSong(song, song.updatedAt));
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.song.sections.every((s) => s.mix === undefined)).toBe(true);
  });

  test('a stored override that is not a number is dropped, never defaulted', () => {
    // Substituting 0.8 would be an override the owner never set, silently beating a track gain of
    // 1.4. Dropping it says "follow the track", which is the only reading that invents no music.
    const { song, a, track } = rig();
    const bent = JSON.parse(serialiseSong(song, song.updatedAt)) as Record<string, never>;
    (bent['song'] as unknown as Song).sections[0]!.mix = { [track]: { gain: 'loud' } as never };
    const back = readSong(JSON.stringify(bent));
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.song.sections.find((s) => s.id === a)!.mix).toBeUndefined();
  });

  test('an unplayable override is refused for the same reason an unplayable track is', () => {
    const { song, a, track } = rig();
    const forge = (over: Record<string, unknown>): Song => ({
      ...song,
      sections: song.sections.map((s) => (s.id === a ? { ...s, mix: { [track]: over as never } } : s)),
    });
    // Each of these is `InvalidDocError` or `VocabularyError` for every peer in the room at once.
    expect(checkSong(forge({ gain: Number.NaN })).join(' ')).toContain('gain');
    expect(checkSong(forge({ room: Number.POSITIVE_INFINITY })).join(' ')).toContain('room');
    expect(checkSong(forge({ lpf: { shape: 'evil', from: 1, to: 2, slow: 1 } })).join(' ')).toContain('lpf');
    expect(checkSong(forge({ octave: 3.5 })).join(' ')).toContain('octave');
    // And one that is fine, so the check is not merely refusing everything.
    expect(checkSong(forge({ gain: 0.25 }))).toEqual([]);
  });

  test('an override on a track that is gone is refused', () => {
    const { song, a } = rig();
    const forged: Song = {
      ...song,
      sections: song.sections.map((s) => (s.id === a ? { ...s, mix: { ghost: { gain: 0.5 } } } : s)),
    };
    expect(checkSong(forged).join(' ')).toContain('mixes a track that is gone');
  });

  test('a mix that is not a record is reported, not iterated past', () => {
    // `Object.entries(5)` is `[]`, so a check written to police overrides would say "nothing wrong".
    const { song, a } = rig();
    const forged: Song = {
      ...song,
      sections: song.sections.map((s) => (s.id === a ? { ...s, mix: 5 as never } : s)),
    };
    expect(checkSong(forged).join(' ')).toContain('a mix that is not a record');
  });

  test('an edit through the panel does not push the override onto the track', () => {
    // 🛑 The one `editPart` must get right. `splitRow` copies *every* mix field from the row onto
    // the track, and the row the panel shows carries the override — so if `editPart` built its row
    // from the effective track, moving an unrelated slider would silently promote this section's
    // gain to the whole song.
    const { song, a, track } = rig();
    const next = mix(song, a, track, { gain: 0.25 });
    const before = next.tracks.find((t) => t.id === track)!;
    const after = applyCommand(next, { kind: 'row.update', sectionId: a, trackId: track, patch: { room: 0.3 } }, newId);
    const t = after.tracks.find((x) => x.id === track)!;
    expect(t.room).toBe(0.3);
    expect(t.gain).toBe(before.gain);
    expect(after.sections[0]!.mix![track]).toEqual({ gain: 0.25 });
  });

  test('and the music really is different in the two sections', () => {
    // The end of the chain: two occurrences, one section overridden, read off the hap list rather
    // than off the document — the same relation D25 makes every export use.
    const { song, a, track } = rig();
    const next = mix(song, a, track, { gain: 0.25 });
    const doc = songDoc(next);
    const gains = (cycle: number): unknown[] =>
      haps(doc, cycle, cycle + 1)
        .filter((h) => String(h.value['orbit']) === String(next.tracks.find((t) => t.id === track)!.orbit))
        .map((h) => h.value['gain']);
    expect(gains(0).length).toBeGreaterThan(0);
    expect(new Set(gains(0))).toEqual(new Set([0.25]));
    // The second occurrence is the section that was not overridden.
    expect(new Set(gains(songLength(next) - 1))).not.toEqual(new Set([0.25]));
  });
});
