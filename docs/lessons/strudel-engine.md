# Strudel & superdough — engine facts

What the engine actually does, as measured against the installed packages rather than assumed. `apps/prototype/src/runtime.ts`, `audio.ts` -- both in the **parent**, not `loop/` -- and anything emitting a chain.

Moved verbatim out of `CLAUDE.md` on 2026-08-08, where they were costing ~38k tokens a turn.
**Nothing here is a preference.** Every entry is a failure that was observed, and most of them
were silent — read the whole file before working in the area it covers.

- **`@strudel/core@1.2.6` does not import in Node — and the reason matters. FIXED.**
  `@kabelsalat/web@0.4.1` *does* export `SalatRepl`, from `dist/index.mjs`. But it declares
  `"type": "module"` while pointing `main` at `dist/index.js`, an **IIFE bundle with no ESM
  exports**. Bundlers read `module` and work; Node reads `main` and dies, and `core/repl.mjs`
  imports `SalatRepl` unconditionally, so *every* Strudel import fails in Node and none fail in
  Vite. The fix is an alias to upstream's own ESM build plus `deps.inline` — both in
  `vitest.config.ts`, nothing patched or vendored. An `overrides` entry pointing at a local shim
  package does **not** work: npm resolves it and then drops the package from the tree.

- **Three Strudel API traps, all measured in Spike A, all silent:**
  `Fraction`'s `n`/`d`/`s` are **BigInt** and the sign lives in `s`, so `` `${n}/${d}` `` collides
  for ±; Strudel's `Fraction` wrapper **silently ignores a second argument**, so `Fraction(1, 96)`
  is `1`; and `queryArc` returns haps in **structural, not chronological, order**.

- **`note` values are strings, not numbers.** `note("c e g")` gives `{note: "c"}`,
  `.scale()` gives `{note: "C3"}`, `note(60)` gives `{note: 60}`. Three spellings of one pitch,
  three different hashable keys. `equiv`'s normaliser must convert note names to MIDI numbers or
  every level whose author spelled notes differently from the target scores zero.

- **An orbit owns ONE reverb node and ONE delay node, and a `gain(0)` layer still fights for
  them.** `getReverb` regenerates the shared impulse response whenever an event's
  `roomsize`/`roomfade`/`roomlp`/`roomdim` differ from the last one's; `getDelay` does
  `setValueAtTime` on the shared node. Nothing short-circuits a silent event — `doughTrigger`
  calls `superdough` unconditionally. **But the reverb block is gated on `room > 0` with no
  default, so a layer with no `.room()` is not connected to the bus at all.** Three drafts of
  Spike D tested "one layer with reverb, one without" and could not have discriminated; the third
  was written *as the fix* for the second and reproduced the identical defect. Consequence beyond
  the spike: **P9's orbit rewrite is not sound-preserving**, so a candidate filter is still
  needed — affected iff two layers share an orbit *and disagree* on an orbit-global parameter.
  And **`orbit` must never enter `vocab.ts`**, or a player can undo the isolation.

- **A control pattern is sampled, not intersected — so a `~` in one deletes a hit.** `.gain("1 .5")`
  is `pat.set(…)` → `appLeft`: the *sound's* haps survive and the control is sampled at their
  onsets. Good news, and the reason per-step controls work at all: `bd*3` under a 4-step gain
  pattern stays three haps, all taking their step's value — no fragmentation. Bad news: "no filter
  on **this** step" cannot be spelled `~`, because that hap lines up with nothing and is **dropped**
  — the step goes *mute*, not unfiltered. It is spelled `20000` (`LPF_OPEN`). Corollary: **`rev`
  must come after any per-step control pattern**, or every value lands on the wrong step. For a
  scalar control the order is irrelevant, which is exactly why `rowChain`'s old `rev`-first order
  was fine until it silently was not.

- **🛑 A cold sample's first hit is DISCARDED, not delayed — and how visible that is depends only
  on how often the sound plays.** The scheduler hands `superdough` an absolute time `latency` ahead
  (`cyclist.mjs`, default **0.1 s**, settable via `repl({latency})`); `onTriggerSample` then awaits
  the buffer and, if `ac.currentTime > t`, logs `loading sound "s:n" took too long` and drops the
  voice. A fetch of a WAV from raw.githubusercontent is far more than 100 ms, so **the first hit of
  every sample in a fresh session is lost, by construction**. A 16-hits-a-bar hat loses 1 of 16 and
  sounds fine; a once-a-bar crash loses the entire first bar, and several if the fetch outlasts one.
  That asymmetry is why it shipped unnoticed until `hh:1` went into `rock-driving`. Fix is
  `audio.ts`'s **`warm()`** — `getSampleBuffer(hapValue, getSound(s).data.samples)`, the load path
  the trigger itself uses minus the node and the scheduling, so it resolves the *same* URL including
  `getSoundIndex`'s modulo-wrap. Both apps warm at boot and on any change to the voice **set**.
  Note `samples()`' `prebake` option is metadata, not preloading; there is no upstream preload API
  for live playback (`renderPatternAudio`'s `[webaudio] preloading` is the offline renderer).
  **A cache warm is the one thing safe to compute from a stale render** — being wrong costs a
  redundant fetch, being late costs a dropped hit — which is why `start()` may pass the click's
  voices without a ref.

- **🛑 Strudel has been reporting these bugs all along, on a channel nothing listened to.**
  `@strudel/webaudio` calls `setLogger(logger)`, and `@strudel/core`'s `logger` dispatches
  `CustomEvent('strudel.log', {detail:{message,type}})` on `document` for everything it prints —
  `[getTrigger] error: sound rim not found! Is it loaded?` names the `rim`/`oh` bug on the first
  cycle. `audio.ts`'s `onStrudelLog` now feeds the error banner. Two traps: **filtering by
  severity drops nearly everything** (`errorLogger` passes no `type`; the cold-sample discard is
  `'highlight'`), and **admitting everything untyped paints a healthy boot red** (`[cyclist] start`
  is untyped too) — so it denies a list of tags *and* a list of message prefixes, both re-derived
  from `node_modules` by a test after the first version invented `'highlight-off'`. Not on the
  channel at all: `skip query: too late`, a bare `console.log` in `cyclist.mjs` — the one failure
  that literally is "the music stopped" still needs the console.

- **`superdough` modulo-wraps an out-of-range `:n` — it plays the WRONG sample, not silence.**
  `getSoundIndex` is `_mod(Math.round(n), count)`, so `bd:40` is `bd:16`. Every guard that
  described itself as preventing silence was preventing the harder-to-notice failure.
  `clampVariant` sits at the emit boundary in `model.ts` because the `Cell` and euclid paths reach
  the mini string without passing either editor. Related: a resolved `superdough()` is **not** a
  sample that played — a buffer arriving after its target is logged and silently skipped, and the
  call resolves normally, so lateness has to be read off the audio clock.

- **🛑 `.scale()` CONSUMES `n`, so `.s("moog:3")` applied before it is read as the DEGREE.**
  `@strudel/tonal`'s `scale` destructures `const { note, n, value, ...rest }` and rebuilds the hap
  as `{...rest, note}` — `n` never comes back. That is the good news and the whole reason scale
  *degrees* are safe as a grid axis: a degree can never be mistaken for a `:n` sample index. The
  bad news is the ordering. `n("0").s("moog:3").scale("C3:minor")` does **not** play degree 0 on
  `moog:3`; `s` sets `n:3`, `scale` resolves `note ?? n ?? value`, finds the *sample index*, and
  plays **degree 3 — F3 — on `moog:0`**. Two wrong things from one transposition, both silent, and
  the emitted text looks fine either way. `rowChain` emits `scale` then `s`, and
  `model.test.ts`'s "the negative control" builds the wrong order by hand and asserts the F3.
  Found by querying; no amount of reading the string would have shown it.

- **Samples are repitched from C3 by PLAYBACK RATE, not note-mapped.** `util.mjs`'s
  `getCommonSampleInfo`: `transpose = midi - 36`, `playbackRate = speed * 2^(transpose/12)`. Every
  dirt-samples bank is the array form, so one recording is stretched across the range — pitching up
  **shortens** the sample, and `speed` multiplies on top. Consequences: a melodic sample row's
  `octave` is not a transposition of the same sound, it is a different sound (which is why the
  browser previews at the row's own root, `PreviewVoice.note`); `moog:1` is `Mighty Moog C3` and so
  plays unstretched at octave 3; and a **drum** row must never acquire a `note`, or the kit
  repitches. The oscillators (`registerSynthSounds`, already called at boot) have none of this,
  which is the real argument for them being the default melodic voice.

- **🛑 A synth name has NO PACK to be checked against, and fails exactly like `rim` did.**
  `s("sawtoot")` is a well-formed hap and silence. `isRealSound('sawtooth')` is correctly `false` —
  an oscillator is not a pack entry — so `sample-pack.ts` cannot gate it and a gate loosened to let
  synths through stops checking names at all. The only authority is superdough's own
  `registerSynthSounds()`, so `samples.test.ts` **reads `node_modules/superdough/synth.mjs`** the
  same way the log deny-lists are checked. It earns its keep on a detail it was very reasonable to
  get wrong: the aliases (`saw`, `tri`, `sqr`, `sin`) are registered in a **separate pass at the
  foot of the function**, not in the loop, so skimming it concludes they do not exist. Generalise:
  **two kinds of name need two authorities**, and `isPlayableVoice = isRealSound || isSynth` is the
  shape — never one predicate widened until it stops rejecting anything.

- **A sample pack's key is a folder name, not a description — `cr` is a RIDE.** Its six files are
  `RIDED0`…`RIDEDA`. `hh`/`hh27`/`drumtraks`/`jazz`/`house` are whole *kits*: `hh:1` is a crash and
  `hh:5` a kick, only `hh:0` is the hat the name promises. `sn`'s 52 entries are ROM codes
  (`ST3T7SA`) describing nothing, and the pack has no brush under any snare name — the brushes are
  `gretsch:2`/`:3`. None of this is visible from the manifest's *keys*, which is all `samples.ts`
  kept, and the failure is silent in the strongest sense: real name, in-range variant, well-formed
  hap, audible sound, **wrong instrument**. It survived a full preset review that then "fixed" two
  jazz presets off `cr` on an invented premise ("the pack has no ride"). Filenames are now vendored
  (`sample-pack.ts`, generated by `tools/ingest/extract-samples.mjs`), asserted in
  `samples.test.ts`, and shown in the sound browser. **Reason about a sample from its filename,
  never from its key.**

- **The `main`/`module` packaging bug is endemic to this dependency tree.** `@strudel/soundfonts`
  is unusable in Node for the same reason as `@kabelsalat/web`, one layer down in `soundfont2` —
  except `soundfont2` ships no ESM build, so there is nothing to alias to. In plain Node (not
  vitest) the `@kabelsalat/web` fix is a `module.register` resolve hook:
  `tools/ingest/strudel-node-resolver.mjs`, used via `node --import`. Note it needs
  `--allow-worker` under `--permission`, because Node runs loader hooks on their own thread.

- **🛑 A melodic SAMPLE ignores the length of its note — `clip` is what makes a note last as long as
  the grid says.** `superdough/sampler.mjs:313`: with no `clip`, `loop` or `release`, the duration is
  replaced by `sliceDuration`, the sample's **own recorded length**. So a `moog` bass rings for
  seconds, the next note lands on top, and eight steps later the row is a chord — reported as
  "`moog-walk` quickly sounds like a massive chaotic moog chord". Two failures from that one line and
  **the unreported one is worse**: a tie is *inaudible* on a sample row, because a longer hap plays
  the identical sound, so every note-length gesture in the roll was editing a picture of the music.
  `rowChain` now emits `.clip(1)` on pitched **sample** rows; oscillators are exempt (`synth.mjs`
  already ends its envelope at the hap), which is exactly why this survived — synths are most of what
  a pitched row plays. Trap inside the trap: the sampler only tests `clip != null` and **ignores the
  value**, so `clip(0.5)` does not halve a sample the way `synth.mjs:131` halves an oscillator —
  never offer it as a proportion. Generalisation: **a control that is silent on one voice class and
  not another will be found by the voice you added last**, and "the emitted source looks right" says
  nothing about it — this is invisible in the text *and* in the haps.

- **🛑 A multi-word `.scale()` name is parsed as a mini SEQUENCE, and three of the eight modes had
  been playing the wrong scale.** `register` patternifies a string argument through mini-notation,
  and mini splits on whitespace — so `.scale("C3:minor pentatonic")` is not a scale name, it is a
  two-step sequence: the first half of every cycle played `C3:minor` and the second half played
  `pentatonic`, which tonal resolves as C **major** pentatonic. `harmonic minor` was worse — its
  first half threw (`Scale name C3 harmonic is incomplete`) and those haps were silently dropped, so
  half the notes vanished. `hirajoshi` was correct only because it is one word. The fix is the
  colon form, `C3:minor:pentatonic`, which is what superdough's own code expects: `scale` opens
  `if (Array.isArray(scale)) scale = scale.flat().join(' ')` under the comment "Supports ':' list
  syntax in mininotation". **How it was found is the transferable part** — a `SCALE_STEPS` table was
  added so the editor could *name* a chord, and rather than trusting it, `model.test.ts` plays every
  mode and reads the semitones off the haps. The table was right and the engine disagreed; that is
  the only way this was ever going to surface, because the emitted source read correctly, the grid
  drew correctly, and it simply sounded like a different scale. Generalisation: **any string
  argument containing a space is a mini sequence**, so a value that is conceptually one token must
  never be spelled with one.

- **A signal is sampled at the BEGINNING of its span, not the middle.** `@strudel/core`'s
  `signal.mjs:19` is `new Hap(undefined, state.span, func(state.span.begin, state.controls))`. So a
  hit reads a swept control at its own **onset**: the first hit of `sine.range(300, 4000)` on an
  8-step row is 2150 Hz, dead centre of the travel, not the value a quarter-step in. The midpoint is
  the plausible answer — `appLeft` queries the control over the sound hap's whole span — and the test
  asserting it was written that way and was corrected by the engine. Matters wherever a *drawing* of
  a signal sits beside the *sound* of it: the picture is the signal, the music is a set of samples
  taken off it, and where they are taken is the whole difference.

- **🛑 In superdough, NOT emitting is a meaning — "is this on" is derived from whether any parameter
  was mentioned at all.** Three instances now, all silent, all found by reading the engine rather
  than by testing the editor. `room > 0` gates the *entire* reverb block, so a dry track must stay
  unconnected and `.room(0)` is a different graph for the same silence. `delay` likewise, plus
  `delaytime > 0 && delayfeedback > 0`. And the sharpest: `createFilter` computes
  `hasEnvelope = [lpattack, lpdecay, lpsustain, lprelease, lpenv].some(v => v !== undefined)` and
  *then* `env = nanFallback(env, 1, true)` — so emitting `.lpattack(0.15)` beside `lpenv: 0` is not
  an attack shaping nothing, it is **a one-octave filter envelope conjured from a control about
  timing**, on a track whose panel says the envelope is off. The rule that falls out: **a neutral
  value and no value are different inputs**, so an emitter that "helpfully" writes defaults turns
  features on. `rowChain` emits the attack only inside the `lpenv` branch for exactly this.

- **🛑 A filter control's range is a MEASUREMENT, and the plausible reading of the source is off by
  an order of magnitude.** `resonance` looks like a 0–1 control: superdough's default `q` is 1, and
  `worklets.mjs:302` literally does `resonance = clamp(resonance, 0, 1)`. That clamp belongs to the
  **ladder** model; the default `ftype` is `12db`, a biquad whose `Q` is assigned straight through
  (`helpers.mjs`, `filter[key].value = q`), and the corpus's six uses are **8, 10, 10, 10, 12, 20**.
  A 0–1 slider would have offered the bottom 5% of the control and read as broken. Two more from the
  same census, both the opposite of the intuitive default: **six of seven `lpenv` uses are negative**
  (start bright, fall to the cutoff), and **all seven also set `lpattack`** to 0.1–0.2 s against a
  5 ms default, so the corpus's filter envelope is a swell where the naive one is a snap. And the
  precondition that governs all of them: **`superdough.mjs:659` wraps the entire filter block in
  `if (fx.cutoff !== undefined)`**, so `resonance`/`lpenv` on a track with no `lpf` reach the hap and
  are then discarded — emitted, plausible in the readout, doing nothing. Generalisation: **a control
  whose default is a *neutral* value tells you nothing about its useful range**, and the clamp you
  find first may belong to a code path you are not on.

- **`room` and `delay` are the only controls that reach a node the ORBIT owns, and `0` must emit
  nothing at all.** Everything else in the track panel is computed inside the voice; these two are
  sends into `Orbit.reverbNode`/`Orbit.delayNode` (`superdoughoutput.mjs:19`), one of each per orbit.
  Two consequences that are not preferences. **Absent ≠ zero:** `superdough.mjs:937` gates the whole
  reverb block on `room > 0` with no default, so a dry track must stay *unconnected* rather than
  connected and sending nothing — the same fact that made Spike D's first three drafts unable to
  discriminate anything. And **neither may ever join `CELL_CONTROLS`** (§4.2): a control pattern over
  an orbit-global parameter re-tunes a node the whole track is already playing through, once per
  event. What makes the amount safe at all is P9 — one orbit per track means the shared node is
  shared with nobody. `delay` additionally rides superdough's own defaults, and they are good ones:
  `delaysync` is 3/16 of a **cycle**, so the repeat is tempo-relative, and both it and
  `delayfeedback` are gates as well as defaults (`delay > 0 && delaytime > 0 && delayfeedback > 0`),
  which is why a bare amount is the whole control.

- **🛑 A RUNNING CONTEXT, AN ADVANCING SCHEDULER AND A LIVE MASTER NODE ARE ALL SATISFIED BY AN
  ENGINE THAT MAKES NO SOUND.** Measured as Spike E, 2026-08-26, twice. `renderPatternAudio` —
  `@strudel/webaudio`'s offline WAV renderer — begins `await audioContext.close()` on the **live**
  context and ends, in a `finally`, with `setAudioContext(null)` and `resetGlobalEffects()`. Straight
  afterwards the app reported: `getAudioContext().state === 'running'` (a fresh context, built on
  demand by `engine.ts`'s `getTime: () => getAudioContext().currentTime`, which is a live call rather
  than a captured reference), `scheduler.now()` advancing, `getSuperdoughAudioController().output
  .destinationGain` present and connectable. **Peak sample on that node: 0.** Every flag said
  healthy; the only reading that dissented was the level. Recovery is three calls — `initAudio()`,
  `registerSynthSounds()`, `setPattern()` — and it needs no reload, but *nothing asks for it*,
  because nothing in the state can tell that it is needed.
  The generalisation, and it is the same one `server-collab.md` reaches from the other end: **a
  health flag is a claim about a component, and silence is a property of the path.** When what you
  care about is end-to-end, measure end-to-end — an `AnalyserNode` on the last node before
  `destination` costs twenty lines and is the only reading in that list that could have been wrong
  in the direction that matters. The corollary for harnesses: **a probe whose control is also a flag
  has no control.** Spike E's first run failed its own control at `peak: 0` with everything else
  green, and the cause — `[getTrigger] error: not a note: "c3 e3 g3 b3"`, mini-notation being the
  transpiler's doing rather than the control's — was legible only on the `strudel.log` channel two
  entries above.
