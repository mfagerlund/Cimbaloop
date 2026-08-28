# Record your own sound

**The brief. No code written, deliberately — `SCHOOL.md` §3.1, answered 2026-08-28: brief it first.**

`SCHOOL.md` §2 lists this under *"are the tools playful and fun?"* and calls it the first thing
teenagers ask for: *"In an hour with teenagers, recording something into the track is the first
request, and it is the thing that makes the track theirs."* It is the last item on the classroom list
that is a build rather than a booking.

🛑 **That sentence is a design argument, not evidence.** No child has ever used this
(`SCHOOL.md`, the file's own most important line), and the one playtest's observations are declared
lost. Everything below is measured from the code; the claim that recording is *the* thing is not, and
must not harden into one.

---

## 1 · What exists today, measured

**Nothing.** Grepped across the whole tree: no `getUserMedia`, no `MediaRecorder`, no
`AudioWorklet` capture, no upload route, no blob column, no file input that takes audio. This is a
green field, which is unusual for this repo and is why the brief matters more than the build.

What *does* exist, and what it constrains:

| | Where | What it means for this |
|---|---|---|
| **Every sound is a name** | `sample-pack.ts`, `instruments.ts` | a row names a sound with a string, and `runtime.ts` emits `.s("bd")`. A recording has to become a **name** before anything in the model can refer to it |
| **`samples()` takes a map, and `loadBuffer` does `fetch(url)`** | `superdough/sampler.mjs:86,249` | measured in the installed package. `samples({ mine: [url] }, '')` registers a sound under any name, and the URL is fetched with `fetch` — so a `data:` or `blob:` URL works **with no engine change at all** |
| **The document is the only thing that travels** | `bundle.ts`, `httpStore.ts`, `db.ts`, the URL format | the relay, the bundle, the shelf, collaboration, `/api/export` and another machine all carry one thing: the song, as JSON. **Nothing in this system carries a blob**, and nothing is close to it |
| **`MAX_BODY` is 2 MiB** | `http.ts:63` | the ceiling on a whole-document `PUT`, and therefore on a song plus every sound inside it |
| **One IndexedDB store, keyed by `projectId`** | `idb.ts:68` | the offline copy is documents. A second store is possible and would be the first thing in this app that a song does not fully describe |
| **The WAV export closes the live `AudioContext`** | `wav.ts`, D30, `AUDIO-EXPORT.md` §5 | `bootAudio` re-registers *the pack*. A user sound registered on the old context is **not** on the new one — see §3.2 |
| **`.mid` carries notes** | `midi.ts`, D25 | a recording is not notes. MIDI cannot carry it and the button already says effects do not survive; this would be a second sentence |
| **The cold-sample discard** | `audio.ts`, `COLD_LEAD` | applies to *fetched* samples. A `data:` URI has no network, so a recorded sound is **warmer** than every sound that ships — one of the few places this is easier than what exists |

### 1.1 The finding that shapes everything below

❗**The engine needs no change, and the app needs one decision.** `samples({ name: [dataUri] })` is
the whole of the integration — the same shape as D30, where `@strudel/webaudio` already shipped the
offline renderer `SCHOOL.md` assumed we would have to build. So this is **not** an audio-engine
project. It is a **storage and travel** project, and the question is where the bytes live.

---

## 2 · The real question: does the sound live inside the song, or beside it?

Everything else follows from this, and the two answers are not close in cost.

### 2.1 Inside the document, as a `data:` URI

The recording becomes a field on the track (or a small `sounds` map on `Song`) holding
`data:audio/webm;base64,…`.

**What it buys, and it is nearly everything:**

- the relay carries it, because it carries the document;
- the bundle carries it, so `.cimbaloop.json` is still *"everything you can see, as one file"*;
- `/api/export` carries it, so the teacher's copy for marking has the sound in it;
- a resume slip on another machine carries it (B3), which is the whole point of B3;
- **collaboration carries it**, because a peer replaying the same events reaches the same document —
  no second channel, no "sound not available on this peer", no ordering question between a blob
  arriving and the command that references it;
- `runtime.ts` needs no notion of *where a sound came from*: a name is a name.

**What it costs, measured rather than guessed:**

| | |
|---|---|
| 10 s of `MediaRecorder` opus | ≈ 20–40 kB → **≈ 30–55 kB** as base64 |
| 10 s of raw 44.1 kHz mono PCM | ≈ 880 kB → **≈ 1.2 MB** as base64 — *one* recording nearly fills `MAX_BODY` |
| Songs per bundle | 200 (`MAX_BUNDLE`) |

So the format is not a detail: **compressed or this design does not work.** With opus, twenty
recordings is under a megabyte and the 2 MiB ceiling is a real bound rather than a trap. With PCM,
one recording is the ceiling.

❗**And the ceiling has to be enforced where the recording is made**, not at the `PUT`. A song that
grew past `MAX_BODY` would fail to save with a 413 *after* the work was done — the failure mode this
repo keeps meeting, where the refusal arrives at the moment it costs most.

### 2.2 Beside the document, in a blob store

A new table on the relay, a new IndexedDB store, a new upload route, a new fetch path, a garbage
collection story for orphans, and a second thing to keep in step with the document across every
surface above. **Every one of those is a first**, which is the argument against it: nothing in this
system currently has two things to keep in step, and the one place it nearly did — `project_head`
against `project_event` — is where the sharpest lessons in `server-collab.md` come from.

It buys exactly one thing: long recordings. Which is the next question.

---

## 3 · Three costs that are not obvious

### 3.1 P1 says the music never stops, and a microphone hears the speakers

**This is the design tension, and it has no clean answer.** Recording while the loop plays means the
mic records the loop — a copy of the music inside the music, one bar late, which then plays *with*
the music. On headphones it is fine and it is what a musician expects; on a classroom laptop's
built-in speakers it is a feedback smear.

The three ways out, none free:

- **Hush while recording.** Cleanest sound, and it is the one thing P1 forbids — *"no submit/preview
  button anywhere"*, and a control that stops the music to do a thing is exactly that shape wearing a
  different hat. Arguable: P1 is about the *edit* loop, and a recording is not an edit. That argument
  needs making deliberately, not assumed.
- **Record over the loop and accept the bleed.** Honest, matches how people actually overdub, and
  produces a bad first experience on the machines a school actually has.
- **Say it in words and let them choose.** *"Headphones make this sound much better"*, next to the
  button. Cheap, respects P1, and does not prevent the bad case.

### 3.2 The WAV export would silently lose the sound

`renderPatternAudio` closes the live `AudioContext`; `bootAudio` builds a new one and registers *the
pack*. A recording registered on the old context is not on the new one, so `wav.ts` would render the
song **with the recorded track silent** — and every state flag would read healthy, which is D30's
finding word for word. Whatever holds user sounds has to be re-registered by `bootAudio`, and
`smoke.mjs` step 10 is where that gets proved rather than believed.

### 3.3 Two exits cannot carry it, and one of them is the classroom's

`.mid` is notes; a recording is not notes. `midi.ts` already says effects do not survive, and this
would be a second such sentence — **a track whose sound is a recording exports as nothing at all**,
which is worse than an approximation and has to be said on the button rather than discovered.

---

## 4 · The question this cannot answer from the code

🛑 **A recording made by a child, stored on a server, listed on a shelf every classmate can open.**

Everything above is engineering. This is not:

- `privacy.html` promises what the relay keeps, and it currently keeps documents that contain
  nothing about a person. A recording is a person's **voice**. That is a different category of data
  in every regime that has categories, and the page's promises would need re-reading against it
  rather than merely extending.
- On a class relay the shelf lists every song (`PERIMETER.md` §3), so a recording is audible to the
  whole class by default. D33 narrows *editing*, not listening, and listening is the point of a
  shelf.
- `CIMBALOOP_ANONYMOUS_ONLY=1` means there is no account to attach consent to, and no way to delete
  "everything by this person" — D24's account deletion has nothing to act on for an anonymous pupil.
  A resume slip is a credential, not a data subject.

**This is the pilot organisation's call and not ours to make from here**, which is a reason to build
the mechanism in a shape that survives either answer:

- a **relay switch** — the shape used four times now (S9, D28, D32, D33) — so a deployment declares
  whether recordings may be stored at all, and a school that says no gets an app where the button is
  honestly absent rather than present and refused;
- and a **local-only** mode where the recording lives in IndexedDB and never leaves the machine,
  which is a genuine product for a single machine and a poor one for B3's whole promise.

---

## 5 · The decision to take

**Recommended: the sound lives in the document as compressed audio, with a byte budget enforced at
the moment of recording, and a relay switch that says whether this deployment stores voice at all.**

1. **`MediaRecorder`, compressed, never raw PCM.** §2.1's numbers make this structural rather than a
   preference: PCM makes one ten-second sound the size of the entire document ceiling.
2. **In the document.** Every path this app has — relay, bundle, export, resume, collaboration — is
   built to carry the document and none is built to carry a blob. §2.2's alternative is six firsts.
3. **A budget per song, checked before the recording is accepted**, and stated in the UI as time
   rather than bytes (*"about 40 seconds of sound left in this song"*). A refusal after the work is
   the failure this repo keeps writing lessons about.
4. **`bootAudio` re-registers user sounds**, or the WAV export silently drops them (§3.2).
5. **A relay switch for whether voice may be stored** (§4), because the answer belongs to the school
   and the code should not need changing when they give it.
6. **Words, not a hush, for the bleed** (§3.1) — until somebody has watched a class do it. That is
   the one item here that wants evidence rather than an argument, and the pilot is where it comes
   from.

**Open, and the reason this file stops here:**

- ⬜ **May a school store children's voices on our relay?** §4. Not answerable from the code, and it
  decides whether the switch above defaults on or off.
- ⬜ **Does the loop keep playing while you record?** §3.1. A question about how it *feels*, which
  means it wants a person and a laptop, not a paragraph.
- ⬜ **What is the budget?** A number, once somebody has recorded into it a few times. 2 MiB is the
  hard ceiling; the useful budget is smaller and is a product decision.
