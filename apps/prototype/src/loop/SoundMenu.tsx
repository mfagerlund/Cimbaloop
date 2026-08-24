/**
 * The sound browser — **the thing that replaces a `<select>` of 52 numbers.**
 *
 * ## Why the dropdown had to go
 *
 * `sn` has 52 samples named `ST0T0S0` … `STATASA`. A native `<select>` shows them as `:0 … :51`,
 * collapses the moment one is chosen, and plays nothing until it has. So choosing a snare was:
 * open, scroll, guess, close, listen, repeat — one audition per four gestures, with no way to
 * compare two. That is not a picker, it is a lottery with a preview delay.
 *
 * Three things fix it, and all three are the point of this panel:
 *
 * - **It stays open.** Every click is a selection *and* an audition, and the next click is one
 *   gesture away. Arrow keys walk the list, so holding `→` plays every snare in the pack in order.
 * - **The samples are named.** `sample-file.ts`'s basenames are the pack's only self-description,
 *   and they are frequently the whole answer: `cr:0` is `RIDED0` — a *ride*, under a name everyone
 *   reads as crash — and `gretsch:2` is `brushsnare`, which is exactly what a jazz preset was
 *   looking for while it used a ROM snare instead.
 * - **Hush.** A kick auditioned against a running loop is a kick you cannot hear. The toggle mutes
 *   every row without stopping the transport, so the playhead keeps running and unhushing costs no
 *   cycle boundary. **Closing the panel always unhushes** — a hush that outlived its panel would
 *   look exactly like the bug where the music stops.
 *   ❗It silences the *pattern*, not the audio graph: hits already handed to the Web Audio clock,
 *   and any sample still decaying, play out. So hush is quiet within a tick or two rather than
 *   instantly, and a long cymbal can ring under the first audition. Stopping those would mean
 *   tracking every live voice, which is a bigger change than the isolation is worth here.
 *
 * The preview is a direct `superdough` call on its own orbit (`audio.ts`), not a pattern, so none
 * of this reaches the scheduler.
 */
import type { JSX } from 'react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { SynthHelp } from './Help.tsx';
import { Info } from './Info.tsx';
import { type Anchor, Popover } from './Popover.tsx';
import { type PreviewVoice, preview } from '../audio.ts';
import { coalesce } from '../engine.ts';
import {
  COMMON_HINT,
  COMMON_SOUNDS,
  SOUND_GROUPS,
  SOUND_LABELS,
  type SoundGroup,
  sampleFile,
  soundHint,
  variantCount,
} from '@cimbaloop/sequencer-model/samples';
import {
  COMMON_MELODIC,
  type Key,
  MELODIC_GROUPS,
  MELODIC_LABELS,
  isSynth,
  melodicHint,
  melodicVariantCount,
  rootMidi,
} from '@cimbaloop/sequencer-model/instruments';
import { type Row, cutoffNow } from '@cimbaloop/sequencer-model/model';
import { underAModal } from './modality.ts';

/**
 * Floor on the gap between two auditions.
 *
 * Holding an arrow key repeats at ~30 Hz. `coalesce` is **trailing**, which is the property that
 * matters: whichever variant the key stops on is always the one you hear.
 *
 * ❗It is *not* the same number as `IMMEDIATE_MIN_MS`, and the earlier version saying so was
 * reasoning from the wrong analogy. A slider drag's cost is CPU, so 60 ms is a throughput floor. An
 * audition's cost is **audible overlap**, and superdough plays a sample for its whole file length
 * regardless of the duration passed (`audio.ts`) — so at 60 ms a held arrow key stacks sixteen
 * full-length one-shots a second. `audio.ts` now cuts each preview off with the next, which fixes
 * the pile-up; this is separately raised to a tempo a human can actually distinguish one sample
 * from the next at.
 */
const AUDITION_MIN_MS = 140;

export function SoundMenu({
  canEdit,
  row,
  loopKey,
  anchor,
  hushed,
  onClose,
  onHush,
  onPick,
  browse,
}: {
  /** Whether editing the song is possible right now — see `Sections`s `held`. */
  canEdit: boolean;
  row: Row;
  /** Only to audition a pitched row at its own root rather than at superdough's default C3. */
  loopKey: Key;
  anchor: Anchor;
  hushed: boolean;
  onClose: () => void;
  onHush: (on: boolean) => void;
  onPick: (sound: string, variant: number) => void;
  /**
   * Present when the panel is **detached** — browsing rather than editing a track.
   *
   * ❗**Two modes, and the difference is only where a click goes.** Opened from a track's sound chip
   * the panel is attached: a click is the edit, live, no confirmation — the gesture this browser was
   * built for. Opened from the transport nothing is attached: a click only *sounds*, and `+ track`
   * is what commits. That separation is the whole correction over the first version, where the
   * transport's buttons made a track before you had heard anything and every audition was an edit to
   * it — so choosing between two snares left a track behind whichever way you went.
   *
   * The panel stays open and stays on the sound after an add, because the described session is one
   * sitting: hush the loop, wander the pack, and take a sound whenever one is worth keeping.
   */
  browse?: {
    /** Make a track from the sound on screen. Does not close, does not change the selection. */
    onAdd: () => void;
    /** Switch catalogue without leaving, so one sitting can produce drums *and* instruments. */
    onPitched: (pitched: boolean) => void;
    /** Tracks made this sitting. A `+` whose effect is behind the panel needs to say it landed. */
    added: number;
  };
}): JSX.Element {
  /**
   * ❗**Which catalogue this panel is browsing is decided by the row, not by a tab.**
   *
   * A pitched row offers oscillators and melodic samples; a drum row offers the kit. They are two
   * disjoint lists with two label maps, and the arrow-key ring, the variant strip and the hint all
   * have to agree about which one is in play — so it is derived once, here, rather than each of
   * them reaching for `SOUND_GROUPS` and one of them being forgotten.
   */
  /**
   * ❗**The catalogue leads with what tunes use**, and that group is a *shortcut into* the list
   * rather than a slice taken out of it. See `COMMON_SOUNDS` for the counts and for why `bass` is
   * not in it; the short version is that a shelf of forty names says nothing about which five are
   * worth trying, and the corpus does.
   *
   * A name therefore appears twice, and both chips light when it is selected — which is true, it is
   * one sound in two places, and the alternative was gutting `kick` of `bd` and `hat` of `hh`.
   */
  const base = row.pitched ? MELODIC_GROUPS : SOUND_GROUPS;
  const groups = useMemo(
    (): readonly SoundGroup[] => [
      { label: 'common', hint: COMMON_HINT, sounds: row.pitched ? COMMON_MELODIC : COMMON_SOUNDS },
      ...base,
    ],
    [base, row.pitched],
  );
  const labels = row.pitched ? MELODIC_LABELS : SOUND_LABELS;
  const hintFor = row.pitched ? melodicHint : soundHint;
  const countOf = row.pitched ? melodicVariantCount : variantCount;

  /**
   * The arrow-key ring — **deduplicated**, first occurrence winning.
   *
   * ❗Without this the shortcut group breaks the keys outright. `indexOf` finds the *first* copy of a
   * name, so ↓ from `bd` in the kick group would resolve to `bd` in `common` and jump back to `hh` —
   * the ring teleporting whenever it passed a promoted name, which is every few presses. A ring is
   * over sounds, not over chips, and there is exactly one of each sound.
   */
  const sounds = useMemo(() => [...new Set(groups.flatMap((g) => g.sounds))], [groups]);
  const variants = countOf(row.sound);
  const selected = useRef<HTMLButtonElement>(null);

  // The row is the selection — there is no separate picker state, because every click has already
  // been applied. That is what "no submit button" means here (P1), and it is why closing the panel
  // needs no confirmation and no revert.
  const [audible, setAudible] = useState(true);

  const [failed, setFailed] = useState<string | null>(null);

  const audition = useMemo(
    () =>
      coalesce<PreviewVoice>(AUDITION_MIN_MS, (v) => {
        void preview(v, setFailed).then((ok) => {
          if (ok) setFailed(null);
        });
      }),
    [],
  );
  useEffect(() => () => audition.cancel(), [audition]);

  /**
   * ❗Unhush on unmount, not only in `close()`.
   *
   * Every deliberate way out — the scrim, Escape, the `×` — routes through `close()`, but the panel
   * can also *vanish*: `Grid` renders it only while its row still exists, so removing the row
   * unmounts it with `close()` never called, leaving `hushed` true and no control on screen to undo
   * it. That is the "looks exactly like the music died" failure this file's header warns about,
   * reachable by a route the header did not consider. Tying the unhush to the component's lifetime
   * makes it structural rather than a property of one code path.
   */
  useEffect(() => () => onHush(false), []); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Apply and hear.
   *
   * The row's speed and filter come along so the sample is auditioned as the row will play it.
   * Its **gain does not** — comparing a hat at 0.22 against a kick at 1.0 tells you about the mix,
   * not about the samples, so `preview` uses a fixed level. (The comment here used to claim both.)
   */
  // ❗Clearing on *success*, not only on the next `pick`. The note used to be cleared in one place
  // — `pick`, after its no-op early return — so a sample that failed cold and then played perfectly
  // on Space, or on an arrow at the end of the list, kept saying it had not played. In the panel
  // whose whole job is telling "played" from "did not", a stale "did not" is the same lie inverted.
  const hear = (sound: string, variant: number): void => {
    if (!audible) return;
    audition.push({
      sound,
      variant,
      speed: row.speed,
      // A preview is one hit, and a sweep has no value at an instant. `cutoffNow` takes the middle
      // of the travel, which is the reading that answers "as the row will play it".
      lpf: cutoffNow(row.lpf),
      // A pitched row is auditioned at its own root. See `PreviewVoice.note`: for a sampled voice
      // the octave is not a transposition of the preview, it is a different preview.
      ...(row.pitched ? { note: rootMidi(loopKey, row.octave) } : {}),
    });
  };

  /**
   * What a **key** means. A no-op must stay a no-op here.
   *
   * ❗Holding → at the end of the list, or ↑↓ onto the current sound, used to call `onPick` at the
   * key-repeat rate: a new `Loop`, a rebuilt `Doc` and a full re-render, ~30 times a second, on the
   * thread the scheduler wakes on — which is `engine.ts`'s documented way of stopping the music,
   * arrived at by pressing a key that changes nothing. It must not re-*audition* either, or the same
   * held key machine-guns the last sample in the list.
   */
  const pick = (sound: string, variant: number): void => {
    if (sound === row.sound && variant === row.variant) return;
    onPick(sound, variant);
    hear(sound, variant);
  };

  /**
   * What a **click** means, and it is not the same thing.
   *
   * ❗**A second click on the chip you are already on is a deliberate "again", and swallowing it left
   * a failed audition with no way back.** The lateness report says *press again*; pressing again did
   * nothing, because `pick`'s no-op guard — written for key repeat, correctly — was also eating the
   * audition. The only routes that worked were <kbd>Space</kbd>, which bypasses `pick` for exactly
   * this reason, and clicking away and back, which is what it was reported as: *"I have to click off
   * them then back on them."*
   *
   * A click cannot repeat at 30 Hz, and `hear` is coalesced at 140 ms regardless, so there is
   * nothing here for the key-repeat guard to protect. The two gestures needed two functions.
   */
  const press = (sound: string, variant: number): void => {
    if (sound === row.sound && variant === row.variant) hear(sound, variant);
    else pick(sound, variant);
  };

  // Keeping the current sample on screen is the whole reason the arrow keys are usable: 52 chips do
  // not fit, and a selection that scrolls out of view is a selection you have to hunt for again.
  // ❗Deferred a frame, not called inline. `scrollIntoView` forces a synchronous layout of a
  // 52-item grid, and a held arrow key changes the selection ~30 times a second — on the thread
  // the scheduler wakes on, which is `engine.ts`'s documented way of losing a tick and stopping the
  // music. One frame coalesces the whole burst into one layout.
  useEffect(() => {
    const frame = requestAnimationFrame(() => selected.current?.scrollIntoView({ block: 'nearest' }));
    return () => cancelAnimationFrame(frame);
  }, [row.sound, row.variant]);

  /**
   * ← → walks the samples, ↑ ↓ walks the sounds — which is the direction each list runs on screen.
   *
   * On `window` rather than the panel because nothing here holds focus: clicking a chip focuses
   * that chip, and the next arrow press would otherwise be a button-to-button focus move.
   */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // A modal is on top of this panel; its keys are not ours. See `modality.ts`.
      if (underAModal()) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      // ❗Space and Enter belong to whatever is focused. Swallowing them on `window` made every
      // button in this panel keyboard-dead — pressing Space on the focused `hush` button
      // re-auditioned the current sample instead of hushing, because `preventDefault` on the
      // keydown suppresses the button's synthesised click. In a panel that advertises keyboard
      // navigation, that is a contradiction rather than an accessibility footnote.
      const onAControl = e.target instanceof HTMLElement && e.target.closest('.pop__bar') !== null;
      const at = sounds.indexOf(row.sound);
      const step = (d: number) => {
        e.preventDefault();
        pick(row.sound, Math.max(0, Math.min(variants - 1, row.variant + d)));
      };
      const jump = (d: number) => {
        e.preventDefault();
        // Wraps, so ↑ from the first sound lands on the last rather than doing nothing. The list is
        // a ring of forty names, not a document. `at === -1` means the row is on a real pack sound
        // that the picker does not offer — no chip is lit, so start from the top rather than from
        // whatever index the modulo happens to produce.
        const next = at === -1 ? sounds[0] : sounds[(at + d + sounds.length) % sounds.length];
        if (next !== undefined) pick(next, 0);
      };
      if (e.key === 'ArrowRight') step(1);
      else if (e.key === 'ArrowLeft') step(-1);
      else if (e.key === 'ArrowDown') jump(1);
      else if (e.key === 'ArrowUp') jump(-1);
      else if ((e.key === ' ' || e.key === 'Enter') && !onAControl) {
        // Replay the current one. `pick` would see no change and correctly do nothing, so this
        // goes straight to the audition.
        e.preventDefault();
        hear(row.sound, row.variant);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const close = () => {
    // ❗Unconditionally. See the header: a hush that survives its panel is indistinguishable from
    // the loop having died, and the player has no control left on screen to undo it.
    onHush(false);
    onClose();
  };

  return (
    <Popover
      anchor={anchor}
      width="wide"
      /* ❗The title is the only thing on screen that says which mode this is, and the two do
         different things with the same click. `sound` is a track's voice — clicking changes it.
         `browsing` is attached to nothing. Saying so beats letting the player find out by
         auditioning a snare and discovering their kick has become one. */
      title={
        <>
          {browse === undefined ? 'sound' : 'browsing'} — {row.sound}
          <span className="pop__of">:{row.variant}</span>
        </>
      }
      label={browse === undefined ? 'sound' : 'browsing sounds'}
      onClose={close}
    >
      <div className="pop__bar">
        <button
          type="button"
          className={`toggle ${hushed ? 'toggle--on' : ''}`}
          onClick={() => onHush(!hushed)}
          title="Mute every track so you can hear the sample by itself. The loop keeps running, and closing this panel always unmutes."
        >
          {hushed ? 'hushed' : 'hush the loop'}
        </button>
        <button
          type="button"
          className={`toggle ${audible ? 'toggle--on' : ''}`}
          onClick={() => setAudible(!audible)}
          title="Play each sample as you select it."
        >
          {audible ? 'audition' : 'silent picking'}
        </button>
        <span className="spacer" />
        {browse !== undefined && (
          <>
            {/* The catalogue, as a switch rather than as two entrances. The transport's two buttons
                decide which list you arrive at; changing your mind should not cost the panel. */}
            <button
              type="button"
              className={`toggle ${row.pitched ? '' : 'toggle--on'}`}
              onClick={() => browse.onPitched(false)}
              title="Browse the drum kit — one shot per step, no pitch."
            >
              drums
            </button>
            <button
              type="button"
              className={`toggle ${row.pitched ? 'toggle--on' : ''}`}
              onClick={() => browse.onPitched(true)}
              title="Browse the pitched voices — oscillators first, then the melodic samples."
            >
              pitched
            </button>
            {/* ❗Past the spacer and past the switch, away from the controls that are pressed
                constantly while browsing. This is the one button here that changes the song, and a
                listening control sharing a corner with a creating one is the drive-by shape this
                editor has been bitten by before. It is undoable, which is why it is only a corner
                and not a confirmation. */}
            <button
              type="button"
              className={`add__b ${row.pitched ? 'add__b--pitched' : 'add__b--drum'}`}
              onClick={browse.onAdd}
              disabled={canEdit === false}
              title="Make a track that plays this sound. The panel stays open and stays here, so the next one is one click away. It starts on four evenly spread hits, so it is audible in the loop straight away."
            >
              + track
            </button>
            {/* The track appears in the grid *behind* this panel, which may be covering it. Without
                a count, a `+` that worked and a `+` that did nothing look identical. */}
            {browse.added > 0 && (
              <span className="pop__note">
                {browse.added} added
              </span>
            )}
          </>
        )}
      </div>

      <div className="browse">
        <div className="browse__sounds">
          {groups.map((g) => (
            <div key={g.label} className="browse__group">
              <span className="browse__glabel" title={g.hint}>
                {g.label}
              </span>
              {g.sounds.map((s) => (
                <button
                  // ❗Prefixed, because a promoted sound is rendered twice and React keys have to be
                  // unique among siblings — `bd` in `common` and `bd` in `kick` are two elements.
                  key={`${g.label}/${s}`}
                  type="button"
                  className={`browse__sound ${s === row.sound ? 'browse__sound--sel' : ''}`}
                  onClick={() => press(s, 0)}
                  title={hintFor(s)}
                >
                  {s}
                  {/* An oscillator has no `:n` to count, and printing `1` next to it invites the
                      reading that there is a second one. */}
                  {!isSynth(s) && <span className="browse__count">{countOf(s)}</span>}
                </button>
              ))}
            </div>
          ))}
        </div>

        <div className="browse__variants">
          {isSynth(row.sound) ? (
            /* The column a sample's variants would fill, so it says why it is empty — but in one
               line, with the rest behind the ⓘ. */
            <p className="pop__note">
              Built in — nothing to pick, nothing to load.
              <Info title="Oscillators">
                <SynthHelp />
              </Info>
            </p>
          ) : (
            Array.from({ length: variants }, (_, i) => {
              const file = sampleFile(row.sound, i);
              const on = i === row.variant;
              return (
                <button
                  key={i}
                  type="button"
                  ref={on ? selected : null}
                  className={`browse__v ${on ? 'browse__v--sel' : ''}`}
                  onClick={() => press(row.sound, i)}
                  // No `.wav` — the pack is not consistent about it (`bd/BT0A0A7.wav` but
                  // `808bd/BD0000.WAV`) and `sample-pack.ts` strips the extension, so appending one
                  // would be inventing a filename that does not exist half the time.
                  title={file === undefined ? `${row.sound}:${i}` : `${row.sound}:${i} — ${file}`}
                >
                  <span className="browse__n">:{i}</span>
                  <span className="browse__file">{file ?? ''}</span>
                </button>
              );
            })
          )}
        </div>
      </div>

      {/* ❗A failed audition says so. It used to be silence, which in a panel whose entire job is
          to make samples audible is the one message that cannot be distinguished from a working
          sample you happen not to like. `preview` hands over superdough's own sentence — including
          "sound X not found! Is it loaded?", the `rim`/`oh` bug naming itself. */}
      {failed !== null && <p className="pop__note pop__note--bad">{failed}</p>}

      {/* The keyboard hint moved down here to make room in the bar. It is a footnote about how to
          drive the panel, not a control, and the foot line is where the panel already says what you
          are looking at. */}
      <div className="pop__foot">
        <span className="pop__note">{labels[row.sound] ?? row.sound}</span>
        <span className="pop__note">← → sample · ↑ ↓ sound</span>
      </div>
    </Popover>
  );
}
