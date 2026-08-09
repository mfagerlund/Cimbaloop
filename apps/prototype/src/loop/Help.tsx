/**
 * The manual — every sentence the editor used to print across itself, in one file.
 *
 * Kept as components rather than strings so the keys stay `<kbd>` and the emphasis survives, and
 * kept together so that "what does the tool claim it does" is one file to read. `EditorHelp` is the
 * whole thing and includes the others, so a section that also has its own ⓘ somewhere in the app
 * cannot drift from the manual's copy of it.
 *
 * ❗`RollHelp` no longer has a button of its own, and that is the point: it was reached from a line
 * of prose under **every open roll**, which is the same sentence once per track. Explanation belongs
 * in one place you can go to, or on the control itself as a tooltip — never repeated per instance of
 * the thing it explains.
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
        Press <kbd>▸</kbd> on a pitched track to open its piano roll — the same cells, drawn with
        height instead of numbers. It is a rendering of the track, not a second copy of it: whatever
        you do in one shows in the other.
      </p>
      <p>
        <strong>Click to place a note</strong>; two in the same column is a <em>chord</em>.{' '}
        <strong>Drag a note up or down to move it</strong>, whatever its length. Which notes come
        with it depends on the one you grab: <strong>the bottom note of a chord takes the whole
        chord</strong>, intervals intact, because that is its bass and moving a bass is moving the
        chord — while dragging any note above it moves that note alone, which is how you voice one
        by hand. The track&rsquo;s <kbd>±</kbd> and the step panel always move the whole step.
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
        and the two inversions; the track&rsquo;s own menu has <strong>triads</strong> and{' '}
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
        the same way typing a digit puts a note where there was none — from the compact track that
        means the root, since a cell there is a step and nothing more. The other four need something
        to work on, so at a rest they are greyed out: there is nothing to invert, thin, or add a
        third to.
      </p>
      <p>
        {/* ❗Not "move row" — that meant the panel's row of buttons, and this file is about to be
            swept for the word. A sentence that is right and reads as the other thing is worse than
            one that is wrong. */}
        Already built one in the wrong place? The step panel&rsquo;s <strong>move</strong> buttons
        shift the whole chord up or down the scale together, keeping its intervals — and its quality
        changes to whatever the key says it is on the degree it lands on.
      </p>
      <p>
        The step panel names what you have built — <code>Cm</code>, <code>G7</code>,{' '}
        <code>Cm/Eb</code> — or shows the notes themselves when the stack is not a chord it can name.
        A highlighted button means the step already <em>is</em> that shape; a greyed one means the
        edit does not apply — usually no room left in the track&rsquo;s range, and it is declined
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

/**
 * The filter, and what the corpus actually does with one.
 *
 * ❗**Every number below is counted, not remembered** — 31 vendored tunes, the 13 that low-pass
 * anything, the 21 layers they filter between them, read one at a time. It is here rather than in a
 * tooltip because it is the kind of thing that only means something *together*: "cutoff 600" is a
 * number, and "eleven fixed cutoffs whose median is 600 and not one of them on a drum" is an answer
 * to what a filter is for. The per-control `title`s stay exactly as they were; they say what a
 * slider does, and this says what to do with it.
 *
 * ❗**And it contradicts the documentation on purpose.** The first filter anyone meets in the Strudel
 * workshop is a sweeping hi-hat, in six different snippets. No finished tune in the corpus has one.
 * Writing that down is the whole reason this section exists — a reader who follows the tutorial and
 * then wonders why their track does not sound like the tunes has met a real gap, not a mistake.
 */
export function FilterHelp(): JSX.Element {
  return (
    <>
      <p>
        A low-pass takes the top off a sound. That is nearly all of what turns a raw sawtooth into a{' '}
        <strong>bass</strong> — the oscillators here are deliberately bright, and darkening one is
        how it stops competing with everything above it.
      </p>
      <p>
        <strong>
          Thirteen of the thirty-one tunes measured for this editor use one. Between them they filter
          twenty-one layers, and not one of those twenty-one is a drum.
        </strong>{' '}
        Every one is a pitched layer — eighteen oscillators, two melodic samples and one csound
        instrument. The drums sit unfiltered in the same stack, in all eleven of those tunes where
        both are present.
      </p>
      <p>
        This is worth saying because <strong>the documentation teaches the opposite</strong>: a
        sweeping hi-hat is the first filter example a reader meets, in four workshop snippets.
        Nobody&rsquo;s finished tune has one. The filter is offered on drum tracks here too — it is a
        real sound and this is not a rulebook — but if you are reaching for it there and it is not
        working, that is why.
      </p>
      <p>
        <strong>Most tunes filter one track.</strong> Seven filter exactly one, four filter two, two
        filter three, and none filters everything. Where a tune does filter two or three,{' '}
        <strong>the settings are nearly always different</strong> — a dark bass and a bright swept
        lead, because a filter is a way of separating two things and putting the same one on both
        spends it on nothing. Five of those six do exactly that. The sixth is the exception that
        makes the point: it names a whole voice once and plays two parts through it, which is sharing
        an instrument rather than copying a number onto a second track.
      </p>
      <p>
        Of the twenty-one, <strong>eleven are fixed and ten are swept</strong>. The fixed ones are
        180, 200, 400, 500, 500, 600, 800, 1000, 1200, 1200 and 2000 Hz — a{' '}
        <strong>median of 600</strong>, which is much lower than it sounds like it should be. These
        are basses and pads being darkened once and left alone, not an effect.
      </p>
      <p>
        The sweeps go from a floor of 200–500 up to a ceiling of 2000–5000, and they are{' '}
        <strong>slow</strong>: nine of the ten take seven to sixteen cycles for one pass, and none
        takes a single bar. That is movement you notice across a section rather than a wobble you
        hear on every beat. The tenth sets no rate at all and lets <kbd>perlin</kbd> wander.{' '}
        <kbd>sine</kbd> is the commonest shape, then <kbd>perlin</kbd>, then <kbd>cosine</kbd> —{' '}
        <kbd>saw</kbd> appears in no tune at all, only in the workshop&rsquo;s hat.
      </p>
      <p>
        <strong>Resonance</strong> is what makes a sweep audible <em>as</em> a sweep — it emphasises
        the frequencies right at the cutoff, so the filter&rsquo;s travel starts to whistle. Only six
        of the twenty-one layers use it, and where they do the values are 8, 10, 10, 10, 12 and 20.
        It is not a 0–1 control, whatever it looks like.
      </p>
      <p>
        <strong>The envelope moves the cutoff on every note</strong>, and it almost always goes the
        way you would not guess: six of the seven uses are <em>negative</em> — the note starts bright
        and falls dark, rather than opening up. All seven have a slow <strong>attack</strong>
        underneath, 100–200 ms against a 5 ms default, so the corpus&rsquo;s filter envelope is a
        swell where the naive one is a snap.
      </p>
      <p className="modal__aside">
        Both of those need a cutoff to act on: with the low-pass <kbd>off</kbd>, the sound engine
        discards them entirely, which is why they grey out rather than doing something you cannot
        hear. Their values are kept and come back with the filter.
      </p>
      <h3>The high-pass</h3>
      <p>
        <kbd>hpf</kbd> is the other end: it removes everything <em>below</em> its cutoff. It is a{' '}
        <strong>separate filter, not a mode</strong> — it needs no low-pass and is unaffected by one,
        so a track can have both, and then it hears only what is between them.
      </p>
      <p>
        The tunes barely use it, but a wider sample of <strong>737 saved sets</strong> puts it in{' '}
        <strong>24%</strong> — more than use the resonance control above. The values split into two
        jobs. Low, around 100–400 Hz, it takes the rumble off something so it stops fighting the
        kick; that is the everyday use and you mostly notice it by the space it leaves. High, above
        6 kHz — and a fifth of real uses are up there — it throws away the body of a sound and keeps
        only the air, which is an effect rather than a tidy-up.
      </p>
      <p className="modal__aside">
        It carries no resonance or envelope of its own. The engine offers both, but across those 737
        sets a high-pass resonance appears <em>zero</em> times and its envelope once, against 180
        files setting the cutoff — so it is here as the one number people actually use.
      </p>
    </>
  );
}

export function SpreadHelp(): JSX.Element {
  return (
    <p>
      A spread places <em>n</em> hits as evenly as the track&rsquo;s steps allow. When the two do not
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
      <div className="modal__brand">
        <img
          className="modal__brand-mark"
          src="/cimbaloop-header-icon.png"
          width="256"
          height="256"
          alt=""
        />
        <span>cimbaloop</span>
      </div>
      {/* ❗The paragraph that used to be printed under the page title, verbatim, now that it is
          here instead. It was the last of three, kept out on the surface as the one thing a
          first-time player cannot do without — but a sentence printed permanently over an
          instrument is read once and occupies the page forever, and every gesture it names is also
          on the control that performs it, as a tooltip, at the moment it is wanted. */}
      <h3>In one paragraph</h3>
      <p>
        Click a cell; <strong>drag across cells to paint</strong>.{' '}
        <strong>Right-click a step</strong>, or <strong>click a track&rsquo;s name</strong>, for
        everything else — including <strong>chords</strong>, which stack out of the key so there is
        no wrong one. Every edit is live; there is no apply button.
      </p>

      <h3>The grid</h3>
      <p>
        Click a cell. <strong>Drag across cells to paint.</strong> Hover one and press <kbd>1</kbd>–
        <kbd>9</kbd> to turn it into a roll of that many hits inside its own step, <kbd>0</kbd> to
        clear it.
      </p>
      <p>
        <strong>Right-click a step</strong> for its own sample, accent, speed, filter and nudge — a
        step inherits everything it does not set, so one loud hit or one open hat is one click.{' '}
        <strong>Click a track&rsquo;s name</strong> to browse and hear every sample it has: the panel
        stays open, <kbd>←</kbd> <kbd>→</kbd> walk the samples and <kbd>↑</kbd> <kbd>↓</kbd> the
        sounds.
      </p>
      <p>
        <strong>
          <kbd>drums</kbd> and <kbd>pitched</kbd>
        </strong>{' '}
        in the transport open that same browser attached to nothing:{' '}
        <strong>listening costs the song nothing</strong>, so you can compare four snares without
        leaving anything behind. Press <kbd>+ track</kbd> when you hear one worth keeping, and the
        panel stays open on it — so setting a kit up is one sitting rather than one trip per track.
        Hush the loop, wander the pack, take what you want, and the switch inside moves between the
        drums and the pitched voices without closing. A new track starts on four evenly spread hits,
        which is what lets you hear it <em>in the loop</em> rather than only as a one-shot; the
        backspace icon in <kbd>⋯</kbd>&rsquo;s header empties it when you know what you want.
      </p>
      <p>
        Opened from a <strong>track&rsquo;s own name</strong> the browser is the other way round —
        there it is that track&rsquo;s voice, so clicking a sample changes what it plays,
        immediately, with no button to press. One panel, two jobs, and the title says which:{' '}
        <kbd>sound</kbd> when it belongs to a track, <kbd>browsing</kbd> when it belongs to nothing.
      </p>
      <p>
        Either way the list <strong>starts with a group called <kbd>common</kbd></strong> — the
        sounds that finished tunes actually use, counted over the 31 real Strudel patterns vendored
        with this editor rather than over the tutorials. For drums that is <kbd>bd</kbd>,{' '}
        <kbd>hh</kbd>, <kbd>sd</kbd>, <kbd>cp</kbd> and <kbd>sn</kbd>; for pitched voices it is three
        oscillators, because <strong>no tune in the corpus plays any of the melodic samples</strong>
        — they reach for a waveform, or for a file they fetch themselves. Those names are still in
        their own groups below, so nothing has moved; the shortcut is only a place to start when
        forty names all look equally plausible.
      </p>
      <p>
        The transport shows what is true of the whole loop — <kbd>bpm</kbd>, <kbd>grid</kbd>,{' '}
        <kbd>key</kbd> and which <kbd>preset</kbd> is loaded — as four readouts, and clicking any of
        them opens the panel that sets all of it, along with the source switch and when an edit
        reaches the audio. The <em>key</em> is a property of the loop rather than of a track: every
        pitched track is read in it, so changing it transposes the whole piece at once and cannot
        leave two tracks disagreeing.
      </p>
      <p>
        <kbd>strudel</kbd>, beside this button, shows{' '}
        <strong>the whole loop as Strudel source</strong> — what the grid you are looking at would be
        if it had been typed — and <strong>copies it</strong>, tempo line included, so it plays as
        you are hearing it wherever you paste it. It reads one way only: the text follows the grid,
        and editing it would not move a cell.
      </p>
      <h3>The filter</h3>
      <p>
        A track&rsquo;s <kbd>⋯</kbd> holds its <kbd>lpf</kbd> — a low-pass, which muffles everything
        above the pitch you set. It has three settings: <strong>off</strong>, a{' '}
        <strong>fixed</strong> cutoff, and a <strong>sweep</strong>, which moves the cutoff instead
        of pinning it — the difference between a pad that sits there and one that breathes.
      </p>
      <p>
        A sweep is a <em>shape</em>, two <em>ends</em>, and a <em>rate</em>, drawn under the
        controls so you can see it. Put the higher end first and the sweep falls rather than rises.
        The rate is in cycles per pass: <em>every cycle</em> is a wobble you feel as rhythm, and{' '}
        <em>over 8 cycles</em> is movement across a whole section. <em>Perlin</em> is the one shape
        with no picture, because it wanders and never repeats — so there is no line to draw.
      </p>
      <p>
        While a track sweeps, a step cannot set its own filter, and the step panel says so: one
        moving value and one fixed value cannot both be the same control. Set the track back to a
        fixed cutoff and the step overrides come back exactly as you left them.
      </p>

      <p>
        Under the filter are <kbd>resonance</kbd> and <kbd>envelope</kbd>, and both need a filter to
        work on — with the <kbd>lpf</kbd> off they are greyed out, because with no cutoff there is
        nothing for them to act on. <strong>Resonance</strong> emphasises the frequencies right at
        the cutoff; past about 8 it whistles, which is the point of it. It is <em>not</em> the sound
        of a resonant space — if what you want is the track played in a large room, that is{' '}
        <kbd>room</kbd> in the left column, which sends it to a reverb.{' '}
        <strong>Envelope</strong> moves the cutoff on every note, in octaves: positive opens the
        filter as the note starts, negative starts it bright and drops it. Resonance plus a negative
        envelope on a saw bass is the sound people mean by acid.
      </p>
      <p>
        <kbd>attack</kbd> is how long the envelope takes, and it only wakes up once the envelope has
        some depth — on its own it would have nothing to travel over. The default, <em>snap</em>, is
        5&nbsp;ms.
      </p>
      {/* ❗The measured half, and the *same component* the panel's own ⓘ renders. Two copies of a
          census is two things to update when the corpus is re-counted, and the one that would go
          stale is the one nobody is looking at. */}
      <FilterHelp />

      <h3>Room and delay</h3>
      <p>
        Beside the filter are two <strong>sends</strong>: <kbd>room</kbd> is reverb and{' '}
        <kbd>delay</kbd> is an echo. A send is not an effect you put the track through — the track is
        still heard exactly as it was, and the send is how much of it is <em>also</em> heard in the
        reverb or the echo. So turning one up adds, it does not replace, and at <em>dry</em> the
        track is not touching them at all.
      </p>
      <p>
        The echo&rsquo;s timing is not yours to set, on purpose: it repeats every{' '}
        <sup>3</sup>&frasl;<sub>16</sub> of a cycle, so it follows the tempo and stays in time when
        you change it. Both live on the <em>track</em> and there is no per-step version — reverb and
        echo are one each per track, shared by every step in it, so &ldquo;more reverb on this
        step&rdquo; is not a thing the sound engine can do.
      </p>

      <p>
        The two things that destroy something are <strong>in the track panel&rsquo;s header</strong>,
        just left of the <kbd>×</kbd>: a backspace icon <strong>empties every step</strong> and keeps
        the track, a bin icon <strong>deletes the track</strong>. Hover either one and it says which
        it is. Both are undoable, like everything else here — that is why they are somewhere you can
        reach rather than out of harm&rsquo;s way at the foot of the longest panel in the editor.
      </p>
      <p>
        <strong>
          To move a track up or down, drag it by the <kbd>⠿</kbd> at the far left of its name
        </strong>{' '}
        — a line shows the gap it will land in, and nothing happens until you let go. The same grip
        answers <kbd>↑</kbd> and <kbd>↓</kbd> once you have tabbed to it. It is the same grip the
        song strip uses to reorder passes. Tracks are stacked rather than chained, so moving one
        changes nothing at all about the sound; it is there so you can put the drums together and
        find the kick without reading.
      </p>
      <p>
        <strong>Every track carries its own numbers under its name</strong> — <kbd>len</kbd> how many
        steps it has, <kbd>hits</kbd> how many of them sound, <kbd>gain</kbd> how loud it is, and{' '}
        <kbd>⋯</kbd> for the rest. Each one is the value <em>and</em> the way to change it: click the
        number you are reading. A chip lights when it is saying something other than the default — a
        density that happens to be an even spread, a track read over two cycles, a track nudged off
        the grid.
      </p>
      <p>
        Whichever panel is open, <strong>the track it is editing is outlined in the grid</strong>,
        and the panel&rsquo;s own title ends with that track&rsquo;s name. A panel opens where you
        clicked and is then nudged back inside the window, so where it happens to sit is not an
        answer — and <em>spread — 16 steps</em> is true of any number of tracks at once.
      </p>
      <p>
        <kbd>len</kbd> also holds <strong>×2</strong> and <strong>×3</strong>, which give the track
        more bars: the copies start identical to the first, so nothing sounds different the moment
        you press it — the track simply takes that much longer to come round, and now there is
        somewhere to put the variation. That is the difference between editing a bar and typing one
        in again. <strong>×3</strong> is not just a bigger ×2: doubling can only ever give you two,
        four or eight bars, and a <em>three</em>-bar phrase is unreachable any other way.
      </p>
      <p className="modal__aside">
        A track&rsquo;s length is a <em>polymeter</em>, not a subdivision, so a longer track keeps
        the same step duration and wraps later rather than playing faster. It is also why tracks of
        different lengths drift against each other — a 3-step track against a 4-step grid comes back
        into line every twelve steps, which is a rhythm you did not have to write out. Picking a
        length from the list pads with rests instead of repeating, because 16 to 20 has no repeat to
        make.
      </p>
      <p>
        A drum track shows its <strong>sample&rsquo;s filename</strong> beside its name, where a
        pitched track keeps its roll toggle and octave. It is there because a pack key is a folder
        name and not a description: <code>cr</code> is a ride, <code>hh:1</code> is a crash, and{' '}
        <code>sn</code>&rsquo;s fifty-two entries are ROM codes. The filename is the only label that
        is always the truth about what you are hearing.
      </p>
      <p>
        The grid scrolls sideways when a track is longer than the window, and the track heads{' '}
        <strong>stay put</strong> while it does — so at step 30 you can still see which one is the
        kick.
      </p>
      <p>
        <kbd>zen</kbd> hides everything that is not the grid — the title, the readouts, the add
        buttons, each track&rsquo;s own numbers — for the stretch where you are writing the parts
        rather than setting the piece up. What goes is the readouts, not the ways in: each
        track&rsquo;s <kbd>⋯</kbd> is replaced by a <kbd>⚙</kbd> beside its mute, so everything the
        panel holds is still one click away. It only ever hides and tightens:
        nothing moves, so step 1 is in the same place either way and the toggle costs you no
        re-orientation.
      </p>
      <p>
        Everything is live. There is no apply button, and no point in the loop at which it stops to
        listen to you.
      </p>
      <p>
        The grid is ruled in three weights: a hairline between steps, a stronger line every four, and
        the strongest at the <strong>cycle</strong> — where the loop comes round. That last one is
        the only one that means something musical, and it is how a short track makes itself obvious:
        it wraps before the line, or after it.
      </p>

      <h3>Pitched tracks</h3>
      <p>
        A pitched track is the same grid with a different axis: a cell is a <em>scale degree</em>{' '}
        rather than a hit. Hover a cell and press <kbd>0</kbd>–<kbd>9</kbd> to set the note (hold{' '}
        <kbd>shift</kbd> to reach below the root), or scroll it through the scale if you have a
        wheel.
      </p>
      <p>
        Every degree is in the key, so there is no wrong note to land on — and the key itself is up
        in the transport, so changing it transposes the whole loop at once. A track&rsquo;s{' '}
        <em>octave</em> is on the track, because that is the one thing tracks are supposed to differ
        on.
      </p>

      <h3>Chords</h3>
      <ChordHelp />

      <h3>The piano roll</h3>
      <RollHelp />

      <h3>Sections, and the song</h3>
      <ArrangeHelp />
      <h3>Keeping your songs</h3>
      <LibraryHelp />
    </>
  );
}

/**
 * ❗Written to answer the two questions that decide whether somebody trusts the editor with an
 * evening's work: *where did it go*, and *what happens if I close this*. Neither is guessable, and
 * the second one has a real limit — clearing the browser's site data takes the library with it —
 * which is stated rather than glossed, because the person who finds that out for themselves does so
 * at the worst possible moment.
 */
export function LibraryHelp(): JSX.Element {
  return (
    <>
      <p>
        Everything saves itself, a second after you stop touching it — there is no save button, and
        closing the tab loses nothing. Reopening the editor brings back exactly the song you were
        working on, at the section you were editing.
      </p>
      <p>
        Beside the title at the top is <strong>the song you have open</strong> —{' '}
        <kbd>song first beat</kbd> — and it reads <kbd>of 3</kbd> when there are others. Click it for{' '}
        <strong>everything this browser is holding</strong>: click a song to open it, <kbd>✎</kbd> to
        rename, <kbd>✕</kbd> to delete, <kbd>+ new song</kbd> to start another. The one you were on
        is saved first, so switching costs nothing.{' '}
        <strong>Deleting is the one thing here that ctrl+Z does not undo</strong>, which is why it asks.
      </p>
      <p>
        <kbd>duplicate this one</kbd> copies the song you have open and switches to the copy, leaving
        the original untouched. That is how to try a different arrangement without risking the one
        that already works.
      </p>
      <p>
        Both of those <strong>ask for a name first</strong>, and will not proceed without one or with
        a name you have already used. It is two seconds now against a list of untitled songs later —
        the name is what you will be looking for, and nothing else in the list tells one song from
        another.
      </p>
      <p className="modal__aside">
        The library lives <em>in this browser, on this machine</em> — not in an account. Another
        browser, another computer or a cleared cache will not have it, and clearing the site data
        deletes it. <strong>Export</strong> writes the song to a file you own, which is the only copy
        that outlives the browser; import reads one back <em>as a new song</em>, so recovering an old
        file can never overwrite the version you have been working on.
      </p>
    </>
  );
}

/**
 * ❗Written around the one distinction that is not guessable — **the tracks are fixed and the parts
 * change**. Everything else about arranging is standard enough to be discovered, and this is not:
 * it is why `+ drum` in section B gives you a track in section A as well, and why muting is not the
 * same button as dropping a track for one section.
 */
export function ArrangeHelp(): JSX.Element {
  return (
    <>
      <p>
        A <strong>section</strong> is a named stretch of the piece — an intro, a verse, a drop. The
        tracks stay the same in all of them; what changes is <em>what each track plays</em>, which is
        how arranging actually works: the drums keep going while the bass drops out.
      </p>
      <p>
        The upper strip is <strong>every section that exists</strong>, each with its own colour —
        that colour is how you find its passes in the song below without reading anything. Click one
        to edit it; the grid is always showing exactly one section. <kbd>+</kbd> appends another pass of it to
        the song, <kbd>⧉</kbd> makes a copy <em>with copies of its parts</em>, so editing the copy
        will not change the original, and <kbd>4 bars</kbd> is <strong>how long the section is</strong>,
        not how many times it plays.
      </p>
      <p>
        The lower strip is <strong>the song</strong>: each block is one pass, in order, and{' '}
        <strong>one bar is always the same width</strong> — the faint lines inside a block are its
        bars, so you can count them, and an 8-bar chorus looks the same wherever it appears. A long
        song scrolls sideways, the way a long track does. <strong>Drag a block to move it</strong>{' '}
        (<kbd>←</kbd> <kbd>→</kbd> do it from the keyboard), <kbd>+</kbd> adds another pass of the
        same section right after it, and <kbd>×</kbd> removes it. <strong>Three of A is three
        blocks</strong> — there is no repeat count, because a repeat is a pass like any other, and
        each one can be moved or dropped on its own.
      </p>
      <p>
        <kbd>loop</kbd> plays the one section you are editing, over and over — what you want while
        writing a part. <kbd>song</kbd> plays the arrangement, and the marker sweeps the lower strip
        so you can see where it is. You can edit while it plays, in either mode; nothing stops.
      </p>
      <p>
        Every track&rsquo;s numbers start with a chip carrying <strong>the section&rsquo;s own name
        and colour</strong> — <kbd>A on</kbd>, <kbd>VERSE off</kbd> — and it is on or off{' '}
        <strong>for that section only</strong>. That is a different thing from the mute dot beside
        the track&rsquo;s name, which is the whole song: dropping the bass for the intro is the
        section chip, and silencing a track you are not sure about is mute. A section a track is off
        in still shows the track, dimmed — painting a step brings it straight back.
      </p>
      <p>
        <strong>Ctrl-click a mute dot to solo</strong> that track: everything without an{' '}
        <kbd>S</kbd> goes quiet, and those tracks are dimmed so it is obvious why. Ctrl-click
        another to hear both, and ctrl-click one again to drop it. Solo does not touch your mutes —
        when the last <kbd>S</kbd> goes off you get exactly the mix you had, muted tracks still
        muted. (Ctrl, ⌘ or alt all work.)
      </p>
      <p>
        <kbd>ctrl</kbd>+<kbd>Z</kbd> undoes anything: a painted step, a deleted section, a whole
        track. A drag counts as one step rather than sixteen. <kbd>ctrl</kbd>+<kbd>shift</kbd>+
        <kbd>Z</kbd> puts it back.
      </p>
      <p className="modal__aside">
        A section is a <em>clip</em>: it loops to its own length, so a part longer than the section is
        cut at the end and starts again from the top the next time round. That is what keeps a
        section sounding the same on every pass — a 5-step track in a 4-bar section would otherwise
        play a different figure each time — and it is the same behaviour every hardware sequencer
        has. The cost is that a polymeter is a texture <em>inside</em> a section rather than
        something that resolves across one. When a part is longer than the section it plays in, an
        amber <kbd>✂</kbd> appears on the section chip and says which tracks are cut and how much
        room they want; clicking it grows the section to fit. It is a warning rather than an error,
        because cutting is sometimes exactly what you mean — a two-bar fill over a one-bar section
        alternates for free.
      </p>
    </>
  );
}
