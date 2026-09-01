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

❗**Three findings were added on 2026-08-28 after the first draft, and two of them moved §5's
recommendation.** §2.1.1 — `MAX_BODY` is the wrong ceiling, and an event carrying a whole `Track`
writes the audio again on every gesture into a table whose bound is a **row count** and not a byte
budget (`KEEP_EVENTS`, 2 048 per project since 2026-09-01), so 2 048 copies of a recording is the
ceiling rather than infinity — which is not the reassurance it sounds like. §3.4 — the relay does not limit
writes, deliberately and correctly, for a reason a recording removes. 🛑 §4.1 — **a microphone is a
messaging feature**, and `About.tsx` already promises every visitor there is none. Read §5 rather
than any earlier summary of it.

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

### 2.1.1 ❗Correction — `MAX_BODY` is the wrong ceiling, and the table above costs the wrong thing

**Written 2026-08-28, after the brief, and it changes the arithmetic rather than the shape.**
`MAX_BODY` bounds one document *once*. It says nothing about how many times that document is
written, and this repo writes it constantly. Two multipliers, both measured, neither in the table
above.

**The event tail carries the whole track, and is never trimmed.** `events.ts:124` is a
reference-identity diff:

```
for (const t of after.tracks) if (wasTrack.get(t.id) !== t) out.push({ kind: 'track.set', track: t });
```

So *any* change to a track — gain, pan, lpf, mute, rename, sound — emits a `track.set` carrying the
entire `Track`, which is `events.ts`'s own documented design (*"why an event carries a whole
entity"*). Put the recording on the track and every one of those gestures writes the full base64
into `project_event.events`. **Nothing deletes a `project_event` row**: `prune` drops the in-memory
`seen` map (`authority.ts`), and the only `DELETE` that reaches events is the `project_head` cascade
when a song is deleted outright. ✅ **Measured 2026-08-28, `npm run bench`, the `tail` phase** — a mix event is **257 B and flat in
the size of the song**, at every shape, because it is priced by the `Track` it carries rather than by
the change or by the document. `LOAD.md` §6 has the table and the baseline for the whole row
(*"~0.6 kB per command, so ~4 MB per editor-hour"*). A 40 kB recording takes that 257 B payload to
~40 kB: **about 160× on the payload and ~68× on the row**, on the one table that only grows.
❗**A mix event is currently smaller than a paint event** (257 B against 309 B), which is why nobody
has had cause to notice that one of them is priced by an entity that can grow. `DRAG_MS = 100`, so a
slider drag is ten commands a second: **~400 kB/s into an append-only table**, and a five-second
gain nudge writes the same sound fifty times, permanently.

**The head row is the whole document, rewritten once a second.** `Room.checkpoint` materialises
`project_head.document` on a one-second timer while the room is dirty (`LOAD.md` §4):

| | today, medium song | + 8 recordings | + 20 |
|---|---|---|---|
| document | 31.4 kB | ~350 kB | ~830 kB |
| head write, per room | 31 kB/s | **~350 kB/s** | **~830 kB/s** |

🛑 `LOAD.md` §2 already flags its 115.6 kB row as *"I/O, not CPU, and the least trustworthy number
here"* — it went 2.42 → 4.51 ms while both CPU phases got **faster**, because a whole-document write
of 115 kB per command is a measurement of the disk. Eight recordings is **3×** that row and twenty
is **7×**. `LOAD.md` §5 prices *"~600 concurrent editors"* at 0.5 ms per command on a 31.4 kB
document, and that figure does not survive. A class of thirty, each in their own room, each with a
few sounds, is order **10 MB/s of sustained whole-document rewrites** through a single-threaded
`DatabaseSync` at `synchronous = NORMAL`. On a VPS with network-attached storage that is what falls
over, and SSD wear is the second bill.

### 2.1.2 Half of it is cheap, and half of it is §2.2 after all

**Do not put the recording on `Track`.** A `sounds` map on `Song`, diffed as its own entity with its
own event kind — `sound.set`, written once when the recording is made and never again — keeps every
travel property §2.1 buys and removes the unbounded multiplier entirely, because the diff then emits
`track.set` without the audio. That is the whole of the first fix and it is a small one.

The second does not go away. A `sounds` map still lives inside `project_head.document`, so the
checkpoint still rewrites the whole thing every second while anybody is editing. Fixing *that* means
either the blob beside the document — §2.2, the option this brief dismissed as *"every one of those
is a first"* — or a checkpoint that is no longer "write the document".

❗**So §2.2 was rejected on the wrong axis.** It was weighed as novelty against convenience. The real
trade is novelty against a per-room write amplification of ~10×, landing on exactly the deployment
shape a classroom uses. That does not on its own overturn §5 — the travel properties are real and
only §2.1 has them — but the choice has a number on both sides now, and the number was missing when
the recommendation was written.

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

### 3.4 An unlimited write becomes an unlimited upload

🛑 **`mint.ts` deliberately does not limit writes, and its reasoning is correct today for a reason
recordings remove.** In its own words:

> ❗**Creation only.** `PUT /api/projects/:id` is both "make this song" and "save this song", and the
> second happens on a timer while somebody is working. Limiting writes would throttle the autosave of
> the person the app is for, in order to inconvenience somebody running a script.
> ❗**Reads, joins, commands, deletes and grants are untouched.**

That holds because a document today is *text somebody typed*. It is self-limiting: no gesture in this
app adds a hundred kilobytes to a song, so `MAX_BODY` is a ceiling nothing approaches and the rate
does not need bounding. **A recording removes the premise** — a write can now carry arbitrary bytes a
script generates rather than a person types — and both paths in are open:

- **`PUT /api/projects/:id`** — 2 MiB per request at whatever rate the network allows, with no
  per-actor and no per-relay storage bound anywhere in `db.ts`. `MAX_BUNDLE` caps a *bundle* at 200
  songs; nothing caps a relay.
- **The socket** — `io.ts:168` sets `maxHttpBufferSize: 256 * 1024` under a comment reading *"a few
  kilobytes; a quarter of a megabyte is generous and is still a bound"*. A 40 kB recording command is
  ten times that premise and passes silently — and commands are the path with **no rate limit at
  all**, feeding the table that is **never trimmed**.

❗**The attacker does not have to be malicious for this to bite.** Thirty pupils recording
enthusiastically for an hour is the same arithmetic with a friendlier name, and it is the *expected*
use of the feature. That is the useful framing: **§5's per-song budget is not an anti-abuse measure,
it is the capacity plan** — and it has to be enforced on the relay as well as in the recorder, because
a budget only the client checks is held by the one party with an incentive to exceed it.

❗A budget alone still does not bound the *tail*: §2.1.1's amplification means a song at its budget
can write that budget again on every gesture. **The entity separation in §2.1.2 is what bounds it**,
and the two fixes are not alternatives.

---

## 4 · The questions this cannot answer from the code

### 4.1 🛑 A microphone is a messaging feature, and this app closed that door on purpose

**This is the largest thing in this brief and it was not in the first draft.** Everything above is
engineering; this is not, and it is not the pilot organisation's call either — it is a promise the
app already makes.

`About.tsx` tells every visitor, in the running app, today:

> **There is no chat, and that is deliberate.** No messages, no comments, no nicknames to type — the
> only thing you can send another person here is music. It keeps the tool usable by a class without
> becoming somewhere children can be contacted, and it keeps everyone's attention on the song.

`CLAUDE.md` carries the same sentence as a *design decision* rather than an omission: **the absence
of any messaging is what makes the school case safe rather than merely unaddressed.**

❗**A microphone plus a shared shelf is user-to-user audio delivery.** The recording travels in the
document, the document travels to the relay, the shelf lists it to the whole class
(`PERIMETER.md` §3), and D33 narrows *editing* and not *listening* — so a sound one pupil records is
audible to every other pupil by construction. That is a channel carrying anything a child can say out
loud, delivered to classmates. It is not adjacent to chat. It is chat with a worse audit trail,
because the anonymity that makes the classroom deployment safe at all (B6/S9, `Keep.tsx`) is exactly
what makes an offensive recording untraceable.

🛑 **So the sentence in `About.tsx` becomes false the day this ships**, and that is the test every
design here has to pass: either the feature keeps that sentence true, or the sentence is withdrawn
from a page whose entire job is to be true. This repo has met that shape twice — `privacy.html`
promising a *published* visibility that does not exist (`ROADMAP.md` §7 item 3) and the same page
promising deletion with nothing behind it (D24) — and both times the finding was that **a published
promise is a constraint on what may be built**, not a description to be corrected afterwards. Doing
it in that order is the difference between a decision and a defect.

❗**This is a known shape here, widened.** `editor-ui.md` records *"a literal sentence beside a
control that changes what the sentence is about"*, found three times in one sitting, and its own
generalisation was that **the control need not be adjacent**. This widens it once more: the thing
that falsifies the sentence need not be a control at all — it can be a *feature*, in another file,
that changes what the app is. The grep-able smell (a sentence near a toggle) cannot see it, which is
why it has to be caught in a brief rather than in a review.

❗**Moderation is not an answer available to us, and must not be assumed into the design.** There is
no account for an anonymous pupil to suspend (S9), no report button — that would itself be a
messaging surface — and nobody watching: a pilot whose operator is not in the room is `TEACHER.md`
§9's finding restated. The teacher can freeze the whole relay and has nothing narrower. Say this to
the pilot organisation *before* they assume a moderation layer exists.

### 4.2 A child's voice, on a relay, on a shelf the class can open

The narrower question, which stands even where §4.1 is answered:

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

**§4.2 is the pilot organisation's call and not ours to make from here.** §4.1 is not: it is ours,
because we wrote the promise. Both are reasons to build the mechanism in a shape that survives either
answer.

### 4.3 The three shapes, and only two of them keep the promise

- **Local only.** The recording lives in IndexedDB and never leaves the machine. `About.tsx` stays
  true, the §3.4 abuse surface is empty, the §2.1.1 amplification never reaches the relay — and B3's
  promise, *your work is yours on any machine*, is broken for the one thing a pupil most wants to
  keep. Honest, cheap, and disappointing.
- **In the document, but the document does not travel to strangers.** A recording reaches only people
  the owner invited (S4), never a shelf listing. This keeps both promises and it costs the thing D33
  just established: on a class relay every pupil holds every link, so *"only the people I invited"*
  is a rule the shelf currently **cannot** keep. It would need the shelf to stop listing songs that
  contain voice — a real design, not a one-liner, and the honest middle.
- **In the document, on the shelf.** What §5 recommended before these findings. Nothing technical
  prevents it; it is a decision to become a different kind of product, and it ends the no-chat
  guarantee.

And in every shape, a **relay switch** — the form used four times now (S9, D28, D32, D33) — so a
deployment declares whether recordings may be stored at all, and a school that says no gets an app
where the button is honestly **absent** rather than present and refused. ❗It defaults **off**: §4.1
means the safe default is the one that keeps the sentence we already published true.

---

## 5 · The decision to take

❗**Revised 2026-08-28, same day, by §2.1.1, §3.4 and §4.1.** The first draft recommended *in the
document, on the shelf, budget enforced in the recorder*. Two of those three moved. What follows
replaces it; the original is not preserved, because a brief that shows its own superseded
recommendation invites somebody to build from the wrong line.

**Recommended: `MediaRecorder`, compressed, in the document but as its own entity, with a budget the
relay enforces, a shelf that does not hand voice to strangers, and a relay switch that defaults
off.**

1. **`MediaRecorder`, compressed, never raw PCM.** §2.1's numbers make this structural rather than a
   preference: PCM makes one ten-second sound the size of the entire document ceiling.
2. **In the document — but in a `sounds` map on `Song`, never on `Track`.** §2.1.2. The travel
   properties are why the document wins, and the entity separation is what stops a gain drag from
   rewriting the audio ten times a second into a table nothing ever trims. **These are one item, not
   two:** in-the-document *without* the separation is the shape that blows up the relay.
3. **A budget per song, enforced on the relay and stated in the UI as time** (*"about 40 seconds of
   sound left in this song"*). §3.4: this is the capacity plan and not a hardening pass, because the
   ordinary classroom case reaches the same numbers as the malicious one. Client-side too, so the
   refusal arrives before the work — but the relay is where it is *true*.
4. **`bootAudio` re-registers user sounds**, or the WAV export silently drops them (§3.2), and
   `smoke.mjs` step 10 is where that is proved rather than believed.
5. **A relay switch for whether voice may be stored at all (§4.3), defaulting off**, so a deployment
   declares it and a school that says no gets a button that is honestly absent.
6. **Voice does not go on the shelf** (§4.1, §4.3 shape two), or `About.tsx`'s no-chat sentence is
   withdrawn first and deliberately. **Not both, and not neither.**
7. **Words, not a hush, for the bleed** (§3.1) — until somebody has watched a class do it. The one
   item here that wants evidence rather than an argument, and the pilot is where it comes from.

🛑 **The order matters.** Items 2, 3 and 6 are preconditions rather than polish: each one is
cheap to build first and expensive to retrofit, and item 6 is a promise already published to every
visitor. This is `mint.ts`'s own precedent — a limit that was *"a precondition on shipping `/new`
rather than a hardening pass to be done later"*.

**Open, and the reason this file stops here:**

- ⬜ **Do we withdraw the no-chat sentence, or keep voice off the shelf?** §4.1. **Ours to answer,
  not the school's**, and it is the first question because items 2–6 are cheap only while nothing is
  built.
- ⬜ **May a school store children's voices on our relay?** §4.2. Not answerable from the code, and it
  decides whether item 5's switch is ever turned on.
- ⬜ **Does the loop keep playing while you record?** §3.1. A question about how it *feels*, which
  means it wants a person and a laptop, not a paragraph.
- ⬜ **What is the budget?** A number, once somebody has recorded into it a few times. 2 MiB is the
  hard ceiling; the useful budget is smaller, is a product decision, and §2.1.1 means it prices the
  relay's disk rather than only the song.
