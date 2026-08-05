/**
 * The manual — every sentence the editor used to print across itself, in one file.
 *
 * Kept as components rather than strings so the keys stay `<kbd>` and the emphasis survives, and
 * kept together so that "what does the tool claim it does" is one file to read. Each export is the
 * body of one ⓘ; `EditorHelp` is the whole thing and includes the others, so the roll's own button
 * and the manual's roll section cannot drift apart.
 *
 * House rule for anything added here: a sentence earns its place by answering something a player
 * actually asked. Three of the paragraphs below exist because a playtester said the gesture did not
 * work — and in each case they were right, so the text is the *second* half of the fix, never the
 * first. If a sentence is load-bearing enough that the surface breaks without it, it belongs on the
 * surface.
 */
import type { JSX } from 'react';

export function RollHelp(): JSX.Element {
  return (
    <>
      <p>
        Press <kbd>▸</kbd> on a pitched row to open its piano roll — the same cells, drawn with
        height instead of numbers. It is a rendering of the row, not a second copy of it: whatever
        you do in one shows in the other.
      </p>
      <p>
        <strong>Click to place a note</strong>; two in the same column is a <em>chord</em>.{' '}
        <strong>Drag a note up or down to move it</strong>, whatever its length — one note of a
        chord moves on its own, while the row&rsquo;s <kbd>±</kbd> and the step panel move the whole
        chord together and keep its intervals.
      </p>
      <p>
        Every note carries a <strong>handle on its right end</strong>.{' '}
        <strong>Click it to hold the note one step longer</strong>, or drag it to set the length in
        one go. Notes in the way are <strong>cleared</strong> — the roll strikes them through while
        you drag, and nothing is committed until you let go. Click anywhere along a held note to end
        it there, or click the note itself to remove it.
      </p>
      <p>
        Away from the roll, hover a note and press <kbd>T</kbd> to hold it (<kbd>shift</kbd>+
        <kbd>T</kbd> to shorten); the step panel (right-click) has the same thing as a list. Nothing
        here needs a mouse wheel.
      </p>
      <p>
        <strong>Right-click any box for the step&rsquo;s panel</strong>, opened knowing which lane
        you aimed at — so <strong>triad</strong> and <strong>7th</strong> build on that note.
      </p>
      <p className="modal__aside">
        A tie belongs to the <em>step</em>, not to the note, so a column is an attack or a
        continuation for every note in it at once. Adding a note at a held note&rsquo;s own step
        joins its chord and inherits its length; adding one part-way through starts a new step and
        shortens what came before. Sustaining one note while another is struck would need a second
        chain, and a chain costs an orbit.
      </p>
    </>
  );
}

export function ChordHelp(): JSX.Element {
  return (
    <>
      <p>
        A chord is <strong>alternate degrees of the scale</strong> stacked on one step — and because
        they are degrees rather than notes, the <em>quality</em> comes out of the key with nobody
        choosing it. A triad on the first degree of a minor scale is minor, one on the second is
        diminished, one on the third is major. <strong>There is no wrong chord</strong> for the same
        reason there is no wrong note.
      </p>
      <p>
        <strong>The step&rsquo;s lowest note is the chord&rsquo;s root</strong>, so you pick the root
        by placing the note — hover a step, type its degree, press <kbd>C</kbd>. The panel says which
        note it will build on: <em>chord on 4</em>.
      </p>
      <p>
        Right-click a step for <strong>triad</strong>, <strong>7th</strong>, another third on top,
        and the two inversions; the row&rsquo;s own menu has <strong>triads</strong> and{' '}
        <strong>7ths</strong> for every lit step at once, which turns a bass line into a progression
        in one click. <kbd>shift</kbd>+<kbd>C</kbd> takes a step back to one note.
      </p>
      <p>
        <strong>In the piano roll, right-click an empty box</strong> — that lane is a pitch, so the
        chord is rooted <em>there</em>, and it is the one place you can pick the root and build on it
        in a single gesture. <kbd>C</kbd> does the same thing wherever the pointer is in the roll.
        Clicking a second note into a column builds one by hand.
      </p>
      <p>
        <strong>Triad</strong> and <strong>7th</strong> work on an empty step and place one there,
        the same way typing a digit puts a note where there was none — from the compact row that
        means the root, since a cell there is a step and nothing more. The other four need something
        to work on, so at a rest they are greyed out: there is nothing to invert, thin, or add a
        third to.
      </p>
      <p>
        Already built one in the wrong place? The step panel&rsquo;s <strong>move</strong> row shifts
        the whole chord up or down the scale together, keeping its intervals — and its quality
        changes to whatever the key says it is on the degree it lands on.
      </p>
      <p>
        The step panel names what you have built — <code>Cm</code>, <code>G7</code>,{' '}
        <code>Cm/Eb</code> — or shows the notes themselves when the stack is not a chord it can name.
        A highlighted button means the step already <em>is</em> that shape; a greyed one means the
        edit does not apply — usually no room left in the row&rsquo;s range, and it is declined
        rather than squashed into something with the wrong intervals.
      </p>
      <p className="modal__aside">
        Stacking is spelled &ldquo;every other degree&rdquo;, which is a third only in a seven-note
        mode. In a pentatonic the same gesture stacks fourths — still in the key, still deliberate,
        and not a triad. The readout will tell you what it actually is.
      </p>
    </>
  );
}

export function SpreadHelp(): JSX.Element {
  return (
    <p>
      A spread places <em>n</em> hits as evenly as the row&rsquo;s steps allow. When the two do not
      divide, the leftovers have to fall somewhere, and where they fall is a rhythm rather than a
      compromise — Godfried Toussaint found the results are a catalogue of traditional world
      rhythms, so most of them have a name.
    </p>
  );
}

export function SynthHelp(): JSX.Element {
  return (
    <p>
      Built in — superdough makes this waveform on the spot, so there is nothing to pick between and
      nothing to load. It holds a pitch exactly and sustains for as long as the note does, which is
      what the sampled voices cannot do: a sample is one recording stretched across the range by
      playback rate, so its pitch and its length are the same knob.
    </p>
  );
}

export function EditorHelp(): JSX.Element {
  return (
    <>
      <h3>The grid</h3>
      <p>
        Click a cell. <strong>Drag across cells to paint.</strong> Hover one and press <kbd>1</kbd>–
        <kbd>9</kbd> to turn it into a roll of that many hits inside its own step, <kbd>0</kbd> to
        clear it.
      </p>
      <p>
        <strong>Right-click a step</strong> for its own sample, accent, speed, filter and nudge — a
        step inherits everything it does not set, so one loud hit or one open hat is one click.{' '}
        <strong>Click a row&rsquo;s name</strong> to browse and hear every sample it has: the panel
        stays open, <kbd>←</kbd> <kbd>→</kbd> walk the samples and <kbd>↑</kbd> <kbd>↓</kbd> the
        sounds.
      </p>
      <p>
        <strong>
          <kbd>+ drum</kbd> and <kbd>+ pitched</kbd>
        </strong>{' '}
        add a track and open that same browser on it, so the whole kit is in reach at the moment you
        are choosing — not eight names now and the rest later. The new track starts on four evenly
        spread hits, which is what lets you hear the sound <em>in the loop</em> rather than only as a
        one-shot; <kbd>clr</kbd> empties it in one click when you know what you want.
      </p>
      <p>
        <strong>
          <kbd>×2</kbd> gives a row a second bar
        </strong>{' '}
        — twice the steps, with the second half starting as a copy of the first. Nothing sounds
        different the moment you press it; the row simply takes twice as long to come round, and now
        there is somewhere to put the variation. That is the difference between editing a bar and
        typing one in again.
      </p>
      <p className="modal__aside">
        A row&rsquo;s length is a <em>polymeter</em>, not a subdivision, so a longer row keeps the
        same step duration and wraps later rather than playing faster. It is also why rows of
        different lengths drift against each other — a 3-step row against a 4-step grid comes back
        into line every twelve steps, which is a rhythm you did not have to write out. Growing a row
        through the <strong>steps</strong> picker pads it with rests instead, because 16 to 20 has no
        repeat to make.
      </p>
      <p>
        Everything is live. There is no apply button, and no point in the loop at which it stops to
        listen to you.
      </p>
      <p>
        The grid is ruled in three weights: a hairline between steps, a stronger line every four, and
        the strongest at the <strong>cycle</strong> — where the loop comes round. That last one is
        the only one that means something musical, and it is how a short row makes itself obvious: it
        wraps before the line, or after it.
      </p>

      <h3>Pitched rows</h3>
      <p>
        A pitched row is the same grid with a different axis: a cell is a <em>scale degree</em>{' '}
        rather than a hit. Hover a cell and press <kbd>0</kbd>–<kbd>9</kbd> to set the note (hold{' '}
        <kbd>shift</kbd> to reach below the root), or scroll it through the scale if you have a
        wheel.
      </p>
      <p>
        Every degree is in the key, so there is no wrong note to land on — and the key itself is up
        in the transport, so changing it transposes the whole loop at once. A row&rsquo;s{' '}
        <em>octave</em> is on the row, because that is the one thing rows are supposed to differ on.
      </p>

      <h3>Chords</h3>
      <ChordHelp />

      <h3>The piano roll</h3>
      <RollHelp />
    </>
  );
}
