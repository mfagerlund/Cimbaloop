/**
 * The MIDI exporter — the first artefact this app produces that is meant to be opened somewhere else.
 *
 * ❗**What is worth pinning is *which notes at which times*, not the bytes.** A hex assertion over a
 * header tests the encoder against itself and would pass just as happily on a file whose notes are a
 * fifth flat. So most of this file asserts on `songNotes`, which is exported for exactly that reason,
 * and the byte-level tests below are confined to the two claims a note list cannot make: that the
 * container is a Standard MIDI File, and that a note's off comes after its on in one time-ordered
 * stream.
 *
 * ❗**The pitches are compared against the audio's own answer, never against a table written here.**
 * A scale table in this file would be the second declaration `midi.ts` exists to avoid, and a test
 * carrying it would make the two agree by construction while both drifted from Strudel. So where a
 * pitch matters, the expected value is read out of the same query the exporter renders.
 */
import { describe, expect, test } from 'vitest';
// ❗Strudel's own note parser, imported here for the same reason `midi.ts` imports it: the claim
// under test is that nothing between the hap and the file reinterprets a note, and a second parser
// written for the test would make the two agree with each other while both drifted from the engine.
import { noteToMidi } from '@strudel/core';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { type Song, songDoc, songFromLoop, starterSong } from '@cimbaloop/sequencer-model/song';
import { FULL_VOCABULARY, makeRuntime } from '../runtime.ts';
import { renderMidi, songBars, songNotes } from './midi.ts';
import { PRESETS } from './presets.ts';

const notesOf = (song: Song) => {
  const got = songNotes(song);
  if ('why' in got) throw new Error(`expected notes, got a refusal: ${got.why}`);
  return got;
};

/** A preset with a pitched row, so the pitch path is exercised by real music rather than a fixture. */
const pitchedSong = (): Song => {
  const preset = PRESETS.find((p) => p.loop.rows.some((r) => r.pitched));
  if (preset === undefined) throw new Error('no pitched preset — this test has lost its subject');
  return songFromLoop(preset.loop, preset.name);
};

describe('the notes come from the haps the transport plays', () => {
  test('a starter song exports the hits you can hear', () => {
    const { notes, bars } = notesOf(starterSong());
    expect(bars).toBeGreaterThan(0);
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.every((n) => n.velocity >= 1 && n.velocity <= 127)).toBe(true);
    expect(notes.every((n) => n.key >= 0 && n.key <= 127)).toBe(true);
    expect(notes.every((n) => n.ticks >= 1)).toBe(true);
  });

  /**
   * 🛑 **The claim the whole design rests on**: the exported pitch is the pitch Strudel resolved, not
   * one this repo worked out a second time. The expectation is lifted from the same `queryArc` the
   * exporter used, so a scale table introduced here later would fail this rather than satisfy it.
   */
  test('every pitched note is exactly what the engine resolved', () => {
    const song = pitchedSong();
    const { pattern } = evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY));
    const query = pattern as { queryArc(from: number, to: number): unknown[] };
    const heard = (query.queryArc(0, songBars(song)) as { whole?: { begin: unknown }; part: { begin: unknown }; value: Record<string, unknown> }[])
      .filter((h) => h.whole !== undefined && String(h.whole.begin) === String(h.part.begin))
      .filter((h) => typeof h.value['note'] === 'string')
      .map((h) => h.value['note'] as string);
    expect(heard.length).toBeGreaterThan(0);

    const exported = notesOf(song).notes.filter((n) => !n.drum);
    expect(exported.length).toBe(heard.length);
    expect(exported.map((n) => n.key).sort((a, b) => a - b)).toEqual(
      heard.map((n) => Math.round(noteToMidi(n))).sort((a, b) => a - b),
    );
  });

  test('drums are drums and pitches are not, and they do not mix', () => {
    const { notes } = notesOf(pitchedSong());
    expect(notes.some((n) => n.drum)).toBe(true);
    expect(notes.some((n) => !n.drum)).toBe(true);
    // A drum's key comes from the GM table; a pitch's does not. What matters is that no note is both.
    expect(notes.every((n) => (n.drum ? n.key >= 27 && n.key <= 87 : true))).toBe(true);
  });
});

describe('the arrangement is the thing exported, not the section list', () => {
  /**
   * 🛑 **A repeat is a second occurrence, never a `repeats: 2`.** Reading `song.sections` instead of
   * `song.song` exports each section once: every note correct, the piece a fraction of its length —
   * the failure that looks most like success. The control is a song whose arrangement names the same
   * section twice.
   */
  test('a section used twice lasts twice as long', () => {
    const one = starterSong();
    const first = one.song[0];
    if (first === undefined) throw new Error('the starter song has no arrangement');
    const twice: Song = { ...one, song: [first, { ...first, id: `${first.id}-again` }] };

    expect(songBars(twice)).toBe(songBars(one) * 2);
    const short = notesOf(one);
    const long = notesOf(twice);
    expect(long.notes.length).toBe(short.notes.length * 2);
    // And the second pass is *later*, rather than a duplicate stacked on the first.
    const end = Math.max(...short.notes.map((n) => n.at));
    expect(long.notes.some((n) => n.at > end)).toBe(true);
  });
});

describe('refusals, because an empty file is worse than an error', () => {
  /**
   * 🛑 **`queryArc` swallows exceptions and returns `[]`**, so "nothing sounds" and "the pattern
   * threw" arrive identically. Writing a valid empty `.mid` for either is the bad outcome: somebody
   * sends it to a teacher and it opens, silent, with nothing to diagnose.
   */
  test('a song with nothing in it is refused, not exported empty', () => {
    const silent: Song = { ...starterSong(), tracks: [], parts: {} };
    const got = songNotes(silent);
    expect('why' in got).toBe(true);
    const rendered = renderMidi(silent);
    expect(rendered.ok).toBe(false);
  });

  test('a song with no arrangement is refused by name', () => {
    const unarranged: Song = { ...starterSong(), song: [] };
    expect(songBars(unarranged)).toBe(0);
    const got = renderMidi(unarranged);
    expect(got.ok).toBe(false);
    if (!got.ok) expect(got.why).toMatch(/arrangement/);
  });
});

/**
 * 🛑 **The absolute anchor, and it was missing.** Every other timing assertion here is *relative*:
 * the decoded ticks are compared against `songNotes`, and both sides go through the same
 * `BEATS_PER_CYCLE`. So a negative control setting it to 3 produced a perfectly self-consistent file
 * at three-quarter speed and the whole suite passed — a wrong-tempo export with no test able to see
 * it, which is the exact shape of the failures `guards-and-tests.md` collects.
 *
 * The two numbers below are the **contract**, deliberately written out rather than imported: a cycle
 * is four beats, and that is the same four the transport already shows as bpm (`menus.tsx` and
 * `chronicle.ts` both spell it `cps × 60 × 4`). Importing the constant would make this test agree
 * with the code by construction, which is the one thing it must not do.
 */
describe('a cycle is four beats, and the file says so in absolute terms', () => {
  const BEATS = 4;
  const TICKS_PER_QUARTER = 480;

  test('the tempo event is the bpm the transport displays', () => {
    const song = pitchedSong();
    const got = renderMidi(song);
    if (!got.ok) throw new Error(got.why);

    const b = got.bytes;
    // FF 51 03, in the conductor track — the first one after the header.
    let found: number | null = null;
    for (let i = 14; i < b.length - 5; i++) {
      if (b[i] === 0xff && b[i + 1] === 0x51 && b[i + 2] === 0x03) {
        found = (b[i + 3]! << 16) | (b[i + 4]! << 8) | b[i + 5]!;
        break;
      }
    }
    expect(found).not.toBeNull();
    const bpm = song.cps * 60 * BEATS;
    expect(found).toBe(Math.round(60_000_000 / bpm));
  });

  test('a hap half a cycle in lands two beats in', () => {
    const song = pitchedSong();
    const { pattern } = evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY));
    const query = pattern as { queryArc(from: number, to: number): unknown[] };
    const heard = (query.queryArc(0, songBars(song)) as { whole?: { begin: { valueOf(): number } }; part: { begin: { valueOf(): number } }; value: Record<string, unknown> }[])
      .filter((h) => h.whole !== undefined && Number(h.whole.begin.valueOf()) === Number(h.part.begin.valueOf()));
    expect(heard.length).toBeGreaterThan(0);

    const exported = notesOf(song).notes;
    // Take the cycle positions the engine reported and require the exporter to have put each of them
    // at `cycle × 4 × 480` ticks. One shared position is enough to pin the scale; all of them is the
    // assertion, because a rounding rule that only works at zero is not a scale.
    const want = new Set(heard.map((h) => Math.round(Number(h.whole!.begin.valueOf()) * BEATS * TICKS_PER_QUARTER)));
    const have = new Set(exported.map((n) => n.at));
    expect([...have].sort((a, b) => a - b)).toEqual([...want].sort((a, b) => a - b));
  });
});

describe('the container is a Standard MIDI File', () => {
  test('it starts MThd, is format 1, and declares the tracks it wrote', () => {
    const got = renderMidi(pitchedSong());
    expect(got.ok).toBe(true);
    if (!got.ok) return;

    const b = got.bytes;
    expect(String.fromCharCode(b[0]!, b[1]!, b[2]!, b[3]!)).toBe('MThd');
    // header length 6, then format, track count, division
    expect([b[4], b[5], b[6], b[7]]).toEqual([0, 0, 0, 6]);
    expect((b[8]! << 8) | b[9]!).toBe(1);
    // ❗**+1 for the conductor.** The count in the header must match the chunks actually written, or
    // a reader either stops early or runs off the end — and the off-by-one here is the conductor
    // track, which is exactly the kind of thing a note-level test cannot see.
    expect((b[10]! << 8) | b[11]!).toBe(got.tracks + 1);
    expect((b[12]! << 8) | b[13]!).toBe(480);
  });

  test('every chunk after the header is an MTrk with an honest length', () => {
    const got = renderMidi(pitchedSong());
    if (!got.ok) throw new Error(got.why);
    const b = got.bytes;
    let at = 14;
    let seen = 0;
    while (at < b.length) {
      expect(String.fromCharCode(b[at]!, b[at + 1]!, b[at + 2]!, b[at + 3]!)).toBe('MTrk');
      const len = (b[at + 4]! << 24) | (b[at + 5]! << 16) | (b[at + 6]! << 8) | b[at + 7]!;
      at += 8 + len;
      seen += 1;
    }
    // 🛑 Landing exactly on the end is the assertion: a length that lied would leave `at` past the
    // buffer or short of it, and either way this loop is the only thing in the suite that would say so.
    expect(at).toBe(b.length);
    expect(seen).toBe(got.tracks + 1);
  });

  /**
   * ❗**Note offs are interleaved, not appended.** A MIDI track is one time-ordered stream, so
   * writing every on and then every off produces deltas that run backwards, which readers render as
   * one enormous chord if they accept it at all.
   *
   * 🛑 **The first version of this test walked the stream and only checked that it *parsed*, and the
   * negative control walked straight through it.** With the offs appended, every backwards delta was
   * clamped to `0` by the encoder, so the file parsed perfectly and described a song in which all the
   * notes happen at tick zero. Parsing is not the claim — **the times are the claim** — so this now
   * reconstructs absolute ticks from the deltas and compares them against `songNotes`. The clamp is
   * gone too (`vlq` throws), which is the other half of the same defect: a silent correction of an
   * impossible value is a bug detector switched off.
   */
  test('the decoded times are the exported times', () => {
    const song = pitchedSong();
    const expected = notesOf(song).notes;
    const got = renderMidi(song);
    if (!got.ok) throw new Error(got.why);

    const b = got.bytes;
    const ons: { at: number; key: number; velocity: number }[] = [];
    const offs: { at: number; key: number }[] = [];
    let at = 14;
    while (at < b.length) {
      const len = (b[at + 4]! << 24) | (b[at + 5]! << 16) | (b[at + 6]! << 8) | b[at + 7]!;
      let p = at + 8;
      const end = p + len;
      let now = 0;
      while (p < end) {
        let delta = 0;
        while ((b[p]! & 0x80) !== 0) {
          delta = (delta << 7) | (b[p]! & 0x7f);
          p += 1;
        }
        delta = (delta << 7) | (b[p]! & 0x7f);
        p += 1;
        now += delta;
        const status = b[p]!;
        if (status === 0xff) {
          p += 2;
          let mlen = 0;
          while ((b[p]! & 0x80) !== 0) {
            mlen = (mlen << 7) | (b[p]! & 0x7f);
            p += 1;
          }
          mlen = (mlen << 7) | (b[p]! & 0x7f);
          p += 1 + mlen;
        } else if ((status & 0xf0) === 0x90) {
          ons.push({ at: now, key: b[p + 1]!, velocity: b[p + 2]! });
          p += 3;
        } else if ((status & 0xf0) === 0x80) {
          offs.push({ at: now, key: b[p + 1]! });
          p += 3;
        } else {
          throw new Error(`unparsable status 0x${status.toString(16)} at ${p}`);
        }
      }
      at += 8 + len;
    }

    const stamp = (x: { at: number; key: number }) => `${x.at}@${x.key}`;
    // 🛑 The times, not the count. This is what the appended-offs control has to fail on.
    expect(ons.map(stamp).sort()).toEqual(expected.map((n) => stamp({ at: n.at, key: n.key })).sort());
    expect(offs.map(stamp).sort()).toEqual(
      expected.map((n) => stamp({ at: n.at + n.ticks, key: n.key })).sort(),
    );
    // Velocities survive too, or every dynamic in the piece is lost with nothing on screen to say so.
    expect(ons.map((o) => o.velocity).sort()).toEqual(expected.map((n) => n.velocity).sort());
    // ❗Not every note starts at zero — the assertion that the reconstruction is a *timeline*. Without
    // it a decoder bug that reset `now` per event would satisfy everything above on a one-bar song.
    expect(new Set(ons.map((o) => o.at)).size).toBeGreaterThan(1);
  });

  test('the events of a track run forwards in time', () => {
    const got = renderMidi(pitchedSong());
    if (!got.ok) throw new Error(got.why);
    const b = got.bytes;
    let at = 14;
    let ons = 0;
    let offs = 0;
    while (at < b.length) {
      const len = (b[at + 4]! << 24) | (b[at + 5]! << 16) | (b[at + 6]! << 8) | b[at + 7]!;
      let p = at + 8;
      const end = p + len;
      while (p < end) {
        // a variable-length delta, which is never negative by construction — the test is that the
        // stream parses at all, since a backwards delta desynchronises it immediately
        let guard = 0;
        while ((b[p]! & 0x80) !== 0) {
          p += 1;
          guard += 1;
          expect(guard).toBeLessThan(5);
        }
        p += 1;
        const status = b[p]!;
        if (status === 0xff) {
          p += 1;
          const type = b[p]!;
          p += 1;
          let mlen = 0;
          while ((b[p]! & 0x80) !== 0) {
            mlen = (mlen << 7) | (b[p]! & 0x7f);
            p += 1;
          }
          mlen = (mlen << 7) | (b[p]! & 0x7f);
          p += 1 + mlen;
          if (type === 0x2f) break;
        } else if ((status & 0xf0) === 0x90) {
          ons += 1;
          p += 3;
        } else if ((status & 0xf0) === 0x80) {
          offs += 1;
          p += 3;
        } else {
          throw new Error(`unparsable status 0x${status.toString(16)} at ${p}`);
        }
      }
      at += 8 + len;
    }
    expect(ons).toBe(got.notes);
    // 🛑 Every note is switched off. A missing off is a note that sustains to the end of the file —
    // audible only when somebody opens it, which is after this is anybody's problem to fix.
    expect(offs).toBe(ons);
  });
});

describe('drums land on channel 10, because General MIDI says so', () => {
  /**
   * 🛑 **A drum part on any other channel opens as a chromatic melody of unrelated pitches** — the
   * single most common way an exported beat arrives sounding like nothing. Channel 10 is 9
   * zero-based, and it is the one number in this file that is a fact rather than a decision.
   */
  test('a drums-only track is written on channel 9, and a pitched one is not', () => {
    const got = renderMidi(pitchedSong());
    if (!got.ok) throw new Error(got.why);
    const b = got.bytes;
    const channels = new Set<number>();
    for (let i = 14; i < b.length - 2; i++) {
      if ((b[i]! & 0xf0) === 0x90 && b[i + 2]! > 0) channels.add(b[i]! & 0x0f);
    }
    expect(channels.has(9)).toBe(true);
    expect([...channels].some((c) => c !== 9)).toBe(true);
  });
});
