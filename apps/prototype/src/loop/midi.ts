/**
 * The song as a Standard MIDI File — the one exit that lets work leave this app.
 *
 * ❗**Until this existed, a finished piece could not go anywhere.** `download.ts` writes text and
 * `bundle.ts` writes JSON; both are recovery formats for *this* app, readable by nothing else. So a
 * pupil's track existed only as a URL into our relay, and *"could someone make real music with
 * this"* had a hard ceiling that was not musical at all. A `.mid` opens in GarageBand, BandLab,
 * Reaper, MuseScore and every DAW anybody would continue the work in.
 *
 * ## 🛑 It is rendered from the haps, not from the model, and that is the whole design
 *
 * The obvious implementation walks `Song` — occurrences, sections, rows, cells — and converts
 * degrees to pitches. **It would need its own scale table**, because the model does not have one:
 * `partChain` emits `.scale("C4:minor")` and the actual notes are worked out inside `@strudel/tonal`
 * at play time. A table here would be a *second declaration of what a degree means*, and the two
 * would disagree the first time either changed — silently, because a MIDI file that plays the wrong
 * notes still opens perfectly. That is this repository's signature failure (`song-model.md`: a type
 * signature copied into a test fake is a second declaration, and it rots), and it would land in the
 * one artefact whose entire job is to be trusted somewhere else.
 *
 * So this evaluates the same `songDoc` the transport plays, queries it, and renders the hap list.
 * **P2 already says the hap list is the meaning of a pattern** — scoring, roundtrip verification and
 * level validation are all hap diffs — and an exporter is one more consumer of that relation. The
 * consequence worth stating plainly: *the file cannot disagree with what you heard*, because the
 * thing it is made of is the thing you heard.
 *
 * ❗**Three known consequences of that choice**, none of them accidental:
 *  - `queryArc` **swallows exceptions and returns `[]`** (`CLAUDE.md`, verified against Strudel).
 *    "Empty" and "threw" must not be confused, or a broken song exports a valid empty file and looks
 *    like a song with no notes. `renderMidi` refuses an empty query rather than writing one.
 *  - Only haps with an onset sound — `whole` may be absent for continuous signals, and a hap whose
 *    `whole.begin` is not its `part.begin` is a *fragment* of a note that began earlier. Both are
 *    dropped, which is exactly what superdough does.
 *  - Effects do not survive. A `.mid` carries notes; reverb, filter cutoff and sample choice are not
 *    notes. This is stated in the UI rather than left for somebody to discover — see `MIDI_CAVEAT`.
 *
 * ## What a track is
 *
 * ❗**One MIDI track per orbit, because orbit is the one stable per-`Track` key.** It is assigned at
 * creation and never derived from array position (P9, and `song.ts` says so), so a reordered song
 * still exports the same tracks in the same channels — which is what makes a re-export a diff rather
 * than a reshuffle. Names come from the song's tracks by orbit, so the DAW's track list reads like
 * the editor's.
 *
 * ❗**Drums land on channel 10 and everything else gets its own channel.** Channel 10 is percussion
 * in General MIDI, and a drum part sent anywhere else opens as a chromatic melody of unrelated
 * pitches — the single most common way an exported beat arrives sounding like nothing.
 */
import { noteToMidi } from '@strudel/core';
import { evalDoc } from '@cimbaloop/loopgraph/eval';
import { type Song, songDoc } from '@cimbaloop/sequencer-model/song';
import { FULL_VOCABULARY, makeRuntime } from '../runtime.ts';

/**
 * What a `.mid` cannot carry, said where somebody is about to press the button.
 *
 * ❗**Because the disappointment is otherwise discovered in the DAW**, several minutes later, and
 * reads as a broken export rather than as the format. A confirmation that fires when nothing is at
 * stake stops being information (`editor-ui.md`) — but this is not a confirmation, it is the one
 * sentence that makes the result legible.
 */
export const MIDI_CAVEAT =
  'A MIDI file carries notes and timing, not sound: your voices, filters and reverb stay here. Drums arrive on channel 10 so a drum kit picks them up.';

/** Ticks per quarter note. 480 is the DAW-friendly default and divides by 3, so triplets are exact. */
const PPQ = 480;

/**
 * Beats in a cycle.
 *
 * ❗**Four, and it is not arbitrary — it is the same four the transport already shows.** `menus.tsx`
 * draws the tempo as `cps × 60 × 4` and calls it bpm, and `chronicle.ts` narrates a tempo change
 * with the identical expression. A fifth spelling of that constant is how an exported file ends up a
 * third too fast while every readout in the app agrees with every other.
 */
const BEATS_PER_CYCLE = 4;

/**
 * Sample name → General MIDI percussion note.
 *
 * ❗**This is ours, and it is a product decision rather than a fact**, which is why it is a table
 * with a default rather than a formula. The names are the drum vocabulary in `samples.ts`; the notes
 * are the GM drum map. A name nobody mapped falls to `GM_DEFAULT` — an unmapped drum must still make
 * a sound, because a silent track in the DAW reads as a broken export, and a wrong-but-audible one
 * reads as the thing it is: a drum we did not have an opinion about.
 *
 * ❗**Keyed on the sample name, not on the group.** `samples.ts` groups `cr` under *metal* alongside
 * `cb` and `rs`, which is right for a picker and wrong here — a ride, a cowbell and a rimshot are
 * three different GM notes, and `strudel-engine.md` already records what it cost to treat a folder
 * name as a meaning ("a sample pack's key is a folder name, so `cr` is a ride").
 */
const GM_DRUM: Readonly<Record<string, number>> = {
  // kick
  bd: 36, '808bd': 36, hardkick: 36, clubkick: 36, popkick: 36, kicklinn: 36,
  // snare
  sd: 38, sn: 38, '808sd': 40, gretsch: 38, drumtraks: 38,
  // hats — closed, open, and the pack's own spellings
  hh: 42, hc: 42, linnhats: 42, hh27: 42, ho: 46, '808oh': 46,
  // clap
  cp: 39, realclaps: 39,
  // metal — each its own note, see above
  cr: 51, '808cy': 49, cb: 56, tink: 80, click: 37, rs: 37,
  // toms
  lt: 45, mt: 47, ht: 50, '808lt': 45, '808mt': 47,
  // percussion
  perc: 63, tabla: 62, east: 63, drum: 41, jazz: 39, house: 36, techno: 36, industrial: 41, stomp: 36,
};

/** An unmapped drum name. Audible and wrong beats silent and unexplained — see `GM_DRUM`. */
const GM_DEFAULT = 37;

/** A note, in the only terms a MIDI file has. */
interface Note {
  /** Ticks from the top of the song. */
  at: number;
  /** Ticks. Never zero — a zero-length note is inaudible in most DAWs. */
  ticks: number;
  key: number;
  velocity: number;
  /** Which `Track.orbit` this came from; `null` when a hap carried none. */
  orbit: number | null;
  drum: boolean;
}

/** Everything that can go wrong, as a value rather than an exception. See `renderMidi`. */
export type MidiResult =
  | { ok: true; bytes: Uint8Array; notes: number; tracks: number; bars: number }
  | { ok: false; why: string };

/**
 * How many cycles the arrangement lasts.
 *
 * ❗**Summed from the occurrences, because a repeat is a second occurrence** — never a `repeats: 2`
 * (`CLAUDE.md`). A section that appears three times contributes its bars three times, and reading
 * `song.sections` instead would export each section once and silently drop the arrangement, which is
 * the failure that looks most like success: every note is right, the piece is a third as long.
 */
/**
 * The whole arrangement, evaluated — the one place this app turns a `Song` into something playable
 * that is not the transport.
 *
 * ❗**Exported because `wav.ts` needs the same thing, and two spellings of "how a song becomes a
 * pattern" is the second declaration this file's own docblock argues against at length.** The MIDI
 * export renders the hap list of *this* pattern and the audio export renders the sound of *this*
 * pattern, so the two exits cannot disagree with each other or with what was heard.
 */
export function songPattern(song: Song): { pattern: unknown } | { why: string } {
  try {
    return { pattern: evalDoc(songDoc(song), makeRuntime(FULL_VOCABULARY)).pattern };
  } catch (e) {
    // ❗`evalDoc` throws rather than degrading, on purpose (D12), so this is the honest report of a
    // song the engine itself would refuse — not something to paper over with a partial file.
    return { why: `this song could not be evaluated: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export function songBars(song: Song): number {
  const bars = new Map(song.sections.map((s) => [s.id, Math.max(1, Math.floor(s.bars))]));
  let total = 0;
  for (const occ of song.song) total += bars.get(occ.sectionId) ?? 1;
  return total;
}

/**
 * Clamp to MIDI's 0–127, keeping the ends usable.
 *
 * ❗**A velocity of 0 is a NOTE OFF in MIDI**, not a quiet note — a muted-but-present hit exported at
 * gain 0 would silently delete itself in the DAW. The floor is 1.
 */
const velocityOf = (gain: unknown): number => {
  const g = typeof gain === 'number' && Number.isFinite(gain) ? gain : 0.8;
  return Math.max(1, Math.min(127, Math.round(g * 127)));
};

/** `note` may be a name (`"Eb2"`) or already a number. Strudel's own parser, never a second one. */
function keyOf(value: Record<string, unknown>): number | null {
  const note = value['note'];
  if (typeof note === 'number' && Number.isFinite(note)) return Math.round(note);
  if (typeof note === 'string') {
    try {
      const midi = noteToMidi(note);
      return typeof midi === 'number' && Number.isFinite(midi) ? Math.round(midi) : null;
    } catch {
      // A name Strudel cannot parse is a note we must not invent. Dropping it loses one note;
      // guessing loses the listener's trust in the whole file.
      return null;
    }
  }
  return null;
}

/**
 * The haps of a whole song, as notes.
 *
 * Exported so the conversion can be tested without a byte-level assertion — the thing worth pinning
 * is *which notes at which times*, and a hex diff of a MIDI header tests the encoder instead.
 */
export function songNotes(song: Song): { notes: Note[]; bars: number } | { why: string } {
  const bars = songBars(song);
  if (bars <= 0) return { why: 'this song has no sections in its arrangement yet' };

  const built = songPattern(song);
  if ('why' in built) return built;
  // ❗`EvalResult.pattern` is `unknown` on purpose — `loopgraph` links no engine, so it cannot name
  // a Strudel type. `queryArc` is the one method this file needs and it is named here rather than
  // widened to `any`, so a change to that signature is a compile error instead of a runtime one.
  const queried = (built.pattern as { queryArc(from: number, to: number): unknown[] }).queryArc(0, bars);

  /**
   * 🛑 **`queryArc` swallows exceptions and returns `[]`.** So an empty result is either a song with
   * no notes or a pattern that threw, and the two must not produce the same artefact — one is an
   * empty file somebody will send to a teacher, the other is a bug. Refusing both is the only
   * answer that is never wrong: a song with genuinely nothing in it has nothing to export either.
   */
  if (queried.length === 0) return { why: 'nothing sounds in this song, so there is nothing to export' };

  const notes: Note[] = [];
  for (const raw of queried) {
    const hap = raw as {
      whole?: { begin: { valueOf(): number }; end: { valueOf(): number } };
      part: { begin: { valueOf(): number } };
      value: Record<string, unknown>;
    };
    // Only onsets sound. `whole` is absent for a continuous signal, and `whole.begin !== part.begin`
    // is the tail of a note that started in an earlier query window — superdough drops both.
    if (hap.whole === undefined) continue;
    const begin = Number(hap.whole.begin.valueOf());
    if (begin !== Number(hap.part.begin.valueOf())) continue;

    const value = hap.value;
    const key = keyOf(value);
    const sound = typeof value['s'] === 'string' ? value['s'] : null;
    const drum = key === null;
    // A hap with neither a note nor a sound is not a thing that can be written down.
    if (drum && sound === null) continue;

    const end = Number(hap.whole.end.valueOf());
    const orbit = typeof value['orbit'] === 'number' ? value['orbit'] : null;
    notes.push({
      at: Math.round(begin * BEATS_PER_CYCLE * PPQ),
      // ❗At least one tick. A hit whose `whole` is degenerate would otherwise be a note on and a
      // note off at the same instant, which most DAWs draw and none play.
      ticks: Math.max(1, Math.round((end - begin) * BEATS_PER_CYCLE * PPQ)),
      key: drum ? (GM_DRUM[sound as string] ?? GM_DEFAULT) : (key as number),
      velocity: velocityOf(value['gain']),
      orbit,
      drum,
    });
  }

  if (notes.length === 0) return { why: 'nothing in this song has a pitch or a sound to write down' };
  return { notes, bars };
}

// ── the encoder ─────────────────────────────────────────────────────────────────────────────────

/**
 * MIDI's variable-length quantity: seven bits per byte, high bit set on all but the last.
 *
 * 🛑 **A negative delta throws rather than clamping to zero, and the clamp is what hid a real bug.**
 * This started as `Math.max(0, n)`, which is defensible-looking and was actively harmful: with the
 * note offs written in the wrong order the deltas ran backwards, every one of them became `0`, and
 * the file still *parsed* — so the test that walks the event stream passed over a file whose notes
 * all landed on tick zero. The negative control is what said so (`guards-and-tests.md`: run it), and
 * the lesson is the ordinary one in a new place — **a clamp is a silent correction, and a silent
 * correction of an impossible value is a bug detector switched off.** With `trackEvents` sorting, a
 * negative delta cannot happen; if it ever does, no file is the right answer.
 */
function vlq(n: number): number[] {
  const v = Math.round(n);
  if (v < 0) throw new Error(`midi: a delta of ${v} ticks means the events are out of order`);
  const out = [v & 0x7f];
  let rest = v >>> 7;
  while (rest > 0) {
    out.unshift((rest & 0x7f) | 0x80);
    rest >>>= 7;
  }
  return out;
}

const be32 = (n: number): number[] => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
const be16 = (n: number): number[] => [(n >>> 8) & 0xff, n & 0xff];

/** A chunk: four ASCII bytes, a big-endian length, the body. */
function chunk(id: string, body: number[]): number[] {
  return [...[...id].map((c) => c.charCodeAt(0)), ...be32(body.length), ...body];
}

/** A text meta event — `0x03` is the track name. */
function trackName(name: string): number[] {
  const bytes = [...new TextEncoder().encode(name.slice(0, 120))];
  return [0x00, 0xff, 0x03, ...vlq(bytes.length), ...bytes];
}

const END_OF_TRACK = [0x00, 0xff, 0x2f, 0x00];

/**
 * One track's events, in ticks-since-the-previous-event.
 *
 * ❗**Note offs are interleaved with note ons, not appended.** A MIDI track is a single time-ordered
 * stream: writing every on and then every off produces a file whose deltas run backwards, which most
 * readers either reject or render as one enormous chord. So both ends of every note go into one list
 * and the list is sorted — offs before ons at the same tick, so a repeated note retriggers instead
 * of being cut short by its predecessor's off.
 */
function trackEvents(notes: readonly Note[], channel: number): number[] {
  const events: { at: number; off: boolean; key: number; velocity: number }[] = [];
  for (const n of notes) {
    events.push({ at: n.at, off: false, key: n.key, velocity: n.velocity });
    events.push({ at: n.at + n.ticks, off: true, key: n.key, velocity: 0 });
  }
  events.sort((a, b) => a.at - b.at || (a.off === b.off ? 0 : a.off ? -1 : 1) || a.key - b.key);

  const out: number[] = [];
  let last = 0;
  for (const e of events) {
    // See `vlq`: this subtraction is the one place ordering can go wrong, and it now says so.
    out.push(...vlq(e.at - last));
    last = e.at;
    out.push((e.off ? 0x80 : 0x90) | (channel & 0x0f), e.key & 0x7f, e.velocity & 0x7f);
  }
  return out;
}

/**
 * The whole file.
 *
 * ❗**Format 1 with a conductor track**, because the tempo belongs to the piece rather than to any
 * one part: format 0 would flatten every track into one and lose the names the DAW puts in its
 * mixer, which is most of the value of exporting per track at all.
 */
export function renderMidi(song: Song): MidiResult {
  const got = songNotes(song);
  if ('why' in got) return { ok: false, why: got.why };

  /**
   * ❗**Grouped by orbit, and `null` is its own group rather than being folded into the first.** A
   * hap with no orbit is not a hap belonging to track one; quietly merging them is how an exported
   * file gains a track nobody wrote.
   */
  const byOrbit = new Map<number | null, Note[]>();
  for (const n of got.notes) {
    const list = byOrbit.get(n.orbit);
    if (list === undefined) byOrbit.set(n.orbit, [n]);
    else list.push(n);
  }

  const named = new Map(song.tracks.map((t) => [t.orbit, t.name ?? t.sound]));
  const groups = [...byOrbit.entries()].sort((a, b) => (a[0] ?? 1e9) - (b[0] ?? 1e9));

  /**
   * Channel allocation. Drums always 9 (channel 10, one-based); everything else takes the next free
   * channel, skipping 9 so a melodic part never lands on the drum channel and opens as noise.
   */
  let next = 0;
  const chunks: number[][] = [];
  for (const [orbit, notes] of groups) {
    const drums = notes.every((n) => n.drum);
    let channel: number;
    if (drums) channel = 9;
    else {
      if (next === 9) next += 1;
      channel = Math.min(15, next);
      next += 1;
    }
    const label = named.get(orbit ?? -1) ?? (orbit === null ? 'unassigned' : `orbit ${orbit}`);
    chunks.push(chunk('MTrk', [...trackName(label), ...trackEvents(notes, channel), ...END_OF_TRACK]));
  }

  // The conductor: tempo only. Microseconds per quarter note, which is what `0x51` carries.
  const usPerQuarter = Math.max(1, Math.round(1_000_000 / (song.cps * BEATS_PER_CYCLE)));
  const conductor = chunk('MTrk', [
    ...trackName(song.name ?? 'cimbaloop'),
    0x00, 0xff, 0x51, 0x03, (usPerQuarter >>> 16) & 0xff, (usPerQuarter >>> 8) & 0xff, usPerQuarter & 0xff,
    // 4/4, 24 clocks per beat, 8 demisemiquavers per quarter — the defaults every DAW expects.
    0x00, 0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08,
    ...END_OF_TRACK,
  ]);

  const header = chunk('MThd', [...be16(1), ...be16(chunks.length + 1), ...be16(PPQ)]);
  const bytes = Uint8Array.from([...header, ...conductor, ...chunks.flat()]);
  return { ok: true, bytes, notes: got.notes.length, tracks: chunks.length, bars: got.bars };
}
