# Audio export — the other half of "it can leave"

`SCHOOL.md` §2 listed this as **Undecided**, and it was the last thing between a pupil and a file
their friends can play. This is the brief that closed it. Measured 2026-08-26 against the installed packages
(`superdough` and `@strudel/webaudio` in `node_modules`, read with PowerShell per `CLAUDE.md`),
not against the upstream repository.

✅ **Decided and BUILT 2026-08-26.** §5 is the decision and §7 is what was built.

---

## 1 · What exists today

| | |
|---|---|
| **MIDI export** | ✅ `midi.ts`, D25. Notes and timing. **Effects do not survive** and the button says so |
| **Audio export** | ❌ *At the time of writing*: nothing. `getUserMedia`, `MediaRecorder`, `MediaStreamAudioDestinationNode` and `OfflineAudioContext` appeared **nowhere** in `apps/` or `packages/` — verified by grep, not assumed. §6 is what exists now |
| **A tap point** | ✅ `orbitOutput(webaudio, orbit)` in `audio.ts` already reaches into superdough's mixer for the level meters, so the precedent for touching the graph exists and is documented |
| **A hand-over** | ✅ `download.ts`'s `downloadBlob`, with the revoke-on-a-timeout that the two typed wrappers exist to share |

So the work is *producing the bytes*. Handing them over is solved.

## 2 · ❗The premise in `SCHOOL.md` §2 is false

It says:

> a `.wav` is not a hap list, so capturing sound means the engine's output, and the honest version
> is a realtime capture through a `MediaStreamDestination` rather than an offline render.

The first clause is right and is D25's boundary holding. **The second is wrong**:
`@strudel/webaudio` already ships an offline renderer that already writes a `.wav`, and it is
exported from the entry point this app imports.

```js
// node_modules/@strudel/webaudio/webaudio.mjs:38
export async function renderPatternAudio(pattern, cps, begin, end, sampleRate,
                                         maxPolyphony, multiChannelOrbits, downloadName) {
  let audioContext = getAudioContext();
  await audioContext.close();                                  // ← §3
  audioContext = new OfflineAudioContext(2, ((end - begin) / cps) * sampleRate, sampleRate);
  setAudioContext(audioContext);
  setSuperdoughAudioController(new SuperdoughAudioController(audioContext));
  await initAudio({ maxPolyphony, multiChannelOrbits });
  // …queryArc(begin, end), sort by onset, await superdough(…) for each hap…
  return audioContext.startRendering().then((renderedBuffer) => {
    const wavBuffer = audioBufferToWav(renderedBuffer);        // ← private to this file
    /* Blob('audio/wav') → anchor → click → revokeObjectURL */
  }).finally(async () => {
    setAudioContext(null); setSuperdoughAudioController(null); resetGlobalEffects();
  });
}
```

`dist/index.mjs:444` re-exports it (`qe as renderPatternAudio`), so it is reachable from the one
declared dependency — the same rule `orbitOutput` follows.

Two things fall out immediately, and both are good:

- **It is faster than realtime.** An `OfflineAudioContext` renders as fast as the CPU allows, so a
  four-minute song is seconds, not four minutes. Every realtime scheme costs the length of the song
  with the machine unusable for anything that touches the main thread.
- **It cannot drop a cold sample.** The loop `await`s `superdough(…)` for every hap *before*
  `startRendering()`, and an offline context's `currentTime` is `0` until then — so
  `onTriggerSample`'s `ac.currentTime > t` discard, which `strudel-engine.md` calls out as losing
  the first hit of every sample in a fresh session **by construction**, cannot fire. A realtime
  capture records that loss into the file.

The repo already knew this function existed; `strudel-engine.md` names it, but only as the source of
a `[webaudio] preloading` log line. Nobody had read what it does.

## 3 · 🛑 What it costs: it closes the live `AudioContext`

`await audioContext.close()` on line 40 is on the **live** context — the one the cyclist is
scheduling into. The `.finally` then nulls the context and the controller and calls
`resetGlobalEffects()`, which runs `SuperdoughOutput.disconnect()`:

```js
// node_modules/superdough/superdoughoutput.mjs:155
disconnect() {
  this.channelMerger.disconnect();
  this.destinationGain.disconnect();
  this.destinationGain = null;
  this.channelMerger = null;
}
```

So calling the shipped function **stops the music**, which is P1's one promise, and leaves the
engine holding a closed context.

❗**Whether the app recovers on its own was the open question here, and §5 answers it: it does not,
and the code reads as though it might** — which is exactly why it had to be measured rather than
reasoned about.
`engine.ts:139` passes `getTime: () => webaudio.getAudioContext().currentTime` — a live call, not a
captured reference — so after `setAudioContext(null)` the next tick would build a *fresh* context
and read `currentTime` from it. That is not obviously recovery: the clock jumps backwards to ~0
under a running cyclist, and a context created outside a user gesture starts suspended. `audio.ts`'s
`ensureAudio()` memoises a resolved promise, so nothing in this app would notice it should re-warm
the samples. **This was the question any option built on §2 had to answer, and it could only be
answered in a browser.** It was — Spike E, §5.

## 4 · The three options

### A · Call `renderPatternAudio` as shipped, then rebuild the engine

`songDoc(song) → evalDoc → Pattern`, then hand it `song.cps`, `0`, `songLength(song)`. Our own path
end to end — no untrusted source, D12 untouched.

- ✅ Smallest surface by a wide margin: a button, a filename, and whatever §3's recovery turns out
  to need.
- ✅ The WAV encoder is theirs and is already correct.
- ❌ **The music stops**, and the recovery in §3 is the whole risk. If it needs a page reload, the
  export costs the undo stack — which for a pupil mid-piece is not a small thing.

### B · Our own offline render, swapping the globals and putting them back

Everything A does except `close()`: save the live context and controller, `setAudioContext(offline)`,
render, restore. The transport is hushed for the render rather than destroyed.

- ✅ P1 survives as "silent for two seconds on purpose" rather than "the engine is gone".
- ❌ **`audioBufferToWav` is private to `webaudio.mjs`** (`:120`, not exported), so this option owes
  its own — an interleave and a 44-byte header, ~60 lines, and a fourth thing that has to be right.
  Copying theirs is *legally* free now that D26 settled AGPL-3.0-or-later, but `CLAUDE.md`'s rule
  stands on its other leg: copying from the engine is an irreversible act, and this is 60 lines we
  can write from the format spec instead of inheriting.
- ❌ The globals are shared with the live scheduler. Anything the cyclist emits during the render
  lands **in the file**, so the hush is load-bearing rather than polite — and `initAudio()` on the
  offline context re-registers worklets, which may or may not be keyed per context. More unmeasured
  engine behaviour than A, not less.

### C · Realtime capture off the master node

`getSuperdoughAudioController().output.destinationGain` is the sum of every orbit, post-reverb and
post-delay, one node before `audioContext.destination` — a second `connect()` taps it without
disturbing the first. Feed an `AudioWorkletNode` that posts Float32 chunks; encode at the end.

- ✅ **P1 exactly**: the music never stops, and what you get is what you heard.
- ✅ A worklet runs on the audio thread, so it adds nothing to the scheduler's main-thread budget —
  which a `ScriptProcessorNode` would, and that rules the deprecated-but-simpler route out on
  `CLAUDE.md`'s "per-frame work is a scheduler problem", not on it being deprecated.
- ❌ Costs the length of the song, every time, and a mistake is discovered four minutes in.
- ❌ Records the cold-sample discard (§2) into the file. The first export of a session would be the
  one with a missing crash in bar 1.
- ❌ 🛑 **The tap is silently severed by `resetGlobalEffects()`**, because `disconnect()` above drops
  every connection `destinationGain` has and then nulls it. The capture would end early with no
  error and a short file — the exact shape of failure this repo keeps paying for.
- ❌ Needs a separate worklet module in the Vite build, plus our own WAV encoder anyway.

## 5 · Decision — **A**, and §3 is now measured rather than feared

**Spike E, 2026-08-26** (`spikes/e-render/`, `node spikes/e-render/probe.mjs`, run twice with
identical numbers; write-up in `spikes/BROWSER-FINDINGS.md`). It is not a listening test: every
phase taps an `AnalyserNode` onto `destinationGain` and reports the loudest sample over 1.2 s, so
the answer is a number.

| Phase | Peak on master | Context | Scheduler |
|---|---|---|---|
| 1 · playing, before any render | **0.3410** | `running` | advancing |
| 2 · straight after `renderPatternAudio` | **0** | `running`, a new object | advancing |
| 3 · after `initAudio` + `registerSynthSounds` + `setPattern` | **0.2407** | `running`, same object as 2 | advancing |

Three things settle it:

- **The file is real and exactly right.** 1 536 044 bytes for 8 s at 48 kHz — `8 × 48000 × 2 × 2 + 44`
  — with a `RIFF`/`WAVE` header. 16-bit stereo PCM of the requested length, not a header over silence.
- **It is ~100× faster than realtime**: 8 000 ms of audio in 87 ms and 63 ms. That alone ends C.
- **Phase 2 confirms §3 and phase 3 answers it.** The render does leave the app silent, and three
  calls bring it back with **no reload**, so the export does not cost the undo stack. The context in
  phase 3 is the *same object* as in phase 2 — the new one was already there and already `running`,
  so recovery is about re-registering the sounds and re-handing the pattern.

❗**Phase 2 is a lesson in its own right and it goes in `strudel-engine.md`**: a fresh
`AudioContext` reading `running`, a cyclist advancing, and a master node that exists are *all*
satisfied by an engine that makes no sound. Every state flag reported health. Only the level did not.

So **A**, with three obligations the spike named:

1. **Hush the transport before rendering.** The live cyclist keeps ticking during the render, and
   while it does, `getAudioContext()` is the *offline* context — so a hap scheduled in that ~70 ms
   window lands in the file. Cheap to remove, impossible to notice once shipped.
2. **Recover afterwards, and treat the recovery as part of the export** rather than as something the
   next user gesture will sort out. Phase 2 is what "sort itself out" looks like.
3. **Re-warm the samples.** The spike used a synth voice on purpose, so it never asked whether
   buffers decoded against the closed context survive. `audio.ts` already owns `warm()` for exactly
   this, and the export path should call it on the way back up.

**B is withdrawn** — its only advantage was avoiding the teardown, and the teardown costs three
calls. **C is withdrawn** for the reasons in §4 plus the 100× measurement.

**C is not the fallback**, despite being what `SCHOOL.md` guessed at. Its two content defects — it
records the cold-sample loss, and its tap can be cut mid-capture without saying so — are about the
bytes rather than about the plumbing, and a broken export that plays is worse than one that fails.

❗**Whichever is built, it cannot be tested by vitest.** No vitest file renders `App`, and none has
an `AudioContext`; `scripts/smoke.mjs` is the only thing in this repo that runs the real engine, and
headless Chrome will need `--autoplay-policy=no-user-gesture-required` before it can start audio at
all. The honest gate is a smoke step that exports a file and asserts its **header and length** —
`RIFF`, `WAVE`, and a byte count consistent with `songLength(song) / cps` — because "a file
downloaded" is satisfied by 44 bytes of header and silence.

## 6 · What was built

`apps/prototype/src/loop/wav.ts`, the `wav` button beside `midi` in the song panel, and
`audio.ts`'s `bootAudio` — which existed inside `ensureAudio` and was lifted out because the
recovery is a **second caller, and not a retry**.

| | |
|---|---|
| `wav.ts` | `wavPlan` (pure: bars, seconds, and every refusal), `wavNameFor`, `fmt`, and `exportWav`, which owns nothing but the order |
| `WavDeps` | hush · sampleRate · render · recover, injected — the only way the *order* is testable at all |
| `midi.ts` | gained `songPattern`, and `songNotes` now calls it. **One declaration of how a song becomes a pattern**, so the two exits cannot disagree with each other or with what was heard |
| `audio.ts` | `bootAudio` (not memoised, on purpose), `renderPatternAudio` and `DEFAULT_MAX_POLYPHONY` on the `WebAudio` interface |
| `Editor.tsx` | `frames(2)` — a hush is a state change delivered by an effect, so `setHushed(true)` has silenced nothing by the next statement |
| `wav.test.ts` | 14, all about **order**, with a call-log fake. Both controls run red first: drop the recovery and three fail; move the hush after the render and the same three fail |
| `smoke.mjs` step 10 | the button, in real Chrome. **384 044 bytes — 2 ch, 16-bit, 48 kHz, 2.00 s**, which is `2 × 48000 × 2 × 2 + 44` exactly. Its own control — `onClick={() => {}}` — reports *"the export says what it wrote"* red |

❗**The cap is real**: `MAX_WAV_SECONDS = 600`. The model permits an arrangement over two hours long,
which is several gigabytes of float before it is encoded and a tab that dies with no message.

❗**Recovery is not asserted by the smoke step, deliberately.** Whether the engine comes back is a
*level* measurement — every state flag reads healthy either way — and that is Spike E's job. A step
that watched the button re-enable and called it recovery would be the confident wrong answer the
lesson in `strudel-engine.md` is about.

## 7 · Not in scope

- **Stems.** One file per track is the same machinery with the orbit filter changed, and it is what
  a teacher wants rather than what a pupil wants. After.
- **MP3 / opus.** A WAV is what a DAW opens. Compression is a second dependency for a file that is
  about to be imported anyway.
- **Recording *into* the app.** That is `SCHOOL.md`'s "record your own sound", a different feature
  with a different risk (it is the first one that puts a child's voice in a document), and it shares
  no code with this beyond `downloadBlob`.
