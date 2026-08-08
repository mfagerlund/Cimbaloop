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
import {
  MAX_BARS,
  type Song,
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
