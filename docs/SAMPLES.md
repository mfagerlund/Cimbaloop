# The sample mirror

**B2 of `SCHOOL.md`.** Written 2026-08-26. ✅ **Settled the same day: option A — do not mirror, and
check the network instead.** §4 is what was built for it. D29.

`SCHOOL.md` B2 is half done: `VITE_CIMBALOOP_SAMPLES` lets a build point at a self-hosted
`strudel.json` (`DEPLOY.md` §9.4). The mirror it points at does not exist, and `LICENCE.md` §1.5
found the reason it cannot simply be a copy of what we load today: **`tidalcycles/Dirt-Samples`
reports no licence at all**, so hosting it makes us the party redistributing audio of unknown
provenance, to a school, from our own domain.

This file is what a mirror would have to carry, measured; which packs we may actually serve,
measured; what each option costs the app; and which one was taken.

🛑 **I am not a lawyer and none of this is legal advice.** §1 and §2 are measurements and can be
re-checked from the named addresses. §3 weighs options. Where I am reasoning rather than measuring,
the sentence says so.

---

## 1 · What we serve today, measured

`audio.ts` registers `github:tidalcycles/dirt-samples/main` — 218 names, 2 030 files in the
checked-in `sample-pack.ts`. **The app does not offer all of them.** `samples.ts`'s `SOUND_GROUPS`
is the curated half, and it is much smaller:

| Group | Names | Files |
|---|---|---|
| kick | `bd` `808bd` `hardkick` `clubkick` `popkick` `kicklinn` | 71 |
| snare | `sd` `sn` `808sd` `gretsch` `drumtraks` | 116 |
| hat | `hc` `ho` `linnhats` `808oh` `hh` `hh27` | 49 |
| clap | `cp` `realclaps` | 6 |
| metal | `cr` `808cy` `cb` `tink` `click` `rs` | 42 |
| tom | `lt` `mt` `ht` `808lt` `808mt` | 58 |
| perc | `perc` `tabla` `east` `drum` `jazz` `house` `techno` `industrial` `stomp` | 112 |
| bass | `jvbass` `bass` `bass1` | 47 |
| | **42 names** | **501 files** |

**A mirror is 501 files, not 2 038.** That is the first useful number here: the hosting problem was
never the size, and at ~7 MB per drum-machine pack the whole thing fits in a directory Caddy already
serves. The problem is entirely which of those 501 files we are allowed to put there.

❗**Pitched rows are not in this table and do not need a mirror.** They play superdough's built-in
waveforms, registered by `registerSynthSounds()` — code in the bundle, AGPL, already covered by D26.
The only pitched names that reach a *file* are `moog` and `jvbass`, and both come out of the same
unlicensed repo as everything else.

---

## 2 · What we may actually serve, measured 2026-08-26

Re-checked today rather than trusted from the 2026-08-04 note, because a repository can acquire a
`LICENSE` at any time and this one is the whole argument.

| Address | Licence | How it was checked |
|---|---|---|
| `tidalcycles/Dirt-Samples` | **none** | `GET /repos/tidalcycles/Dirt-Samples/license` → **404**. Top level holds `README.md` and `Dirt-Samples.quark` and no `LICENSE`. The README says nothing about licence, copyright or redistribution |
| `ritchse/tidal-drum-machines` | **none** | `license: null`, as recorded 2026-08-04 |
| `felixroos/dough-samples` — Strudel's own default host | **`license: null` at the repo**, mixed per pack | Its README licenses `piano` CC-BY 3.0 (Alexander Holm), `VCSL` CC0, `mridangam` CC-BY-SA 4.0 (Arthur Carabott) — and states **nothing** for `Dirt-Samples`, `tidal-drum-machines` or `EmuSP12` |
| `tidalcycles/sounds-tr808-fischer` | ✅ **CC0-1.0** | `GET /repos/.../license` → `spdx_id: CC0-1.0`. Per-pack `_soundmeta/*.json` in the `clean-0.1` format carry `"license": "cc0"` and `"copyright": "(c) Michael Fischer / Technopolis"` |
| `sgossner/VCSL` | ✅ **CC0-1.0** | `spdx_id: CC0-1.0`, description *"Open CC0 sample library"* |
| `tidalcycles/sounds-Dirty` — *"Cleaned up samples from the Dirt-Samples repo"* | ⚠️ **CC-BY-SA-NC**, and the maintainer says so with a shrug | No top-level `LICENSE`. `_soundmeta/bd.json` reads `"license": "CC-by-sa-nc"`, `"copyright": "(c) 1995 Jason Baker"`, and its `provenance` field says *"License info is here, which I've interpreted as compatible with cc-by-nc-sa, **but ymmv**"* |

### 2.1 ❗The Tidal maintainer has answered this question in public, and the answer is no

Asked in *Re-distribute tidalcycles/Dirt-Samples* on the Tidal forum by somebody wanting to bundle
the pack into their own free-software project — the same act B2 proposes. **Alex McLean (yaxu),
Tidal's maintainer:**

> the provenance of the contents of Dirt-Samples is largely unknown, it would be great to someday
> finish coming up with a properly sourced default sample pack

and, in the same thread:

> The dirt-samples as I understand are potentially of somewhat unknown/dubious origin

This is the strongest fact in this file, and it is the one that closes the easy option. It is not
that we failed to *find* a licence for Dirt-Samples; it is that the people who assembled it say
there is not one to find. **Mirroring it is off the table**, and no amount of attribution or
takedown-on-request changes what the act is.

The same thread names the intended remedy: **`tidalcycles/Clean-Samples`** — *"Like Dirt-Samples,
but cleaned up"*, whose README asks contributors to *"only contribute samples if you are happy to
share them under a permissive license such as CC0 or a similar creative commons license"*, and which
records a licence per pack in a `.cleanmeta` file naming the copyright holder and a maintainer.

❗**Clean-Samples is a manifest, not a pack.** Its whole content is a `LICENSE`, a `README`, a `bin/`
and a `.quark` naming eight separate repositories — cello bowed, cello plucked, flbass, wavestab,
ukulele, `sounds-Dirty`, `sounds-repetition`, `sounds-tr808-fischer`. So "use Clean-Samples" is not
a drop-in address; it is a shopping list, and §2's table is the result of shopping it.

### 2.2 The one pack that maps onto what we already offer

`tidalcycles/sounds-tr808-fischer` is 7.3 MB and sixteen folders: `bd8 cb8 ch8 cl8 cp8 cy8 hc8 ht8
lc8 lt8 ma8 mc8 mt8 oh8 rs8 sd8`.

**Those are the same recordings the app already plays under its `808*` names.** Measured by comparing
filenames: `sample-pack.ts`'s `808bd` is `BD0000 … BD7575`, 25 files, and `_soundmeta/bd8.json` lists
`bd8/BD0000.WAV … bd8/BD7575.WAV`, 25 files. `808cy` = `cy8` (25), `808oh` = `oh8` (5),
`808lt`/`808mt`/`808hc`/`808ht`/`808lc`/`808mc` = the matching folders (5 each), and dirt's `808`
— `CB CH CL CP MA RS` — is the six single-file folders `cb8 ch8 cl8 cp8 ma8 rs8`.

So the position is better than `LICENCE.md` §1.5 assumed: **part of what we serve already has a
documented CC0 source with a named copyright holder.** A TR-808 is a complete drum machine — kick,
snare, two hats, clap, cowbell, claves, maracas, rimshot, cymbal, three toms — and every one of it
is redistributable.

What CC0 does **not** cover, of the 42:

- every acoustic drum: `bd` `sd` `sn` `gretsch` `drumtraks` `hh` `hh27` `hc` `ho` `linnhats` `cp`
  `realclaps` `cr` `lt` `mt` `ht` `cb` `tink` `click` `rs`
- every other machine: `hardkick` `clubkick` `popkick` `kicklinn`
- the whole `perc` group: `perc` `tabla` `east` `drum` `jazz` `house` `techno` `industrial` `stomp`
- the whole `bass` group: `jvbass` `bass` `bass1`

VCSL (CC0) could supply acoustic percussion and a plucked bass for the last two groups, but it is
classified by Hornbostel–Sachs — `Aerophones`, `Chordophones`, `Electrophones`, `Idiophones`,
`Membranophones` — so nothing in it is named `tabla` or `jvbass`, and using it means **choosing and
naming** sounds rather than mirroring a folder. That is authoring work, not mirroring work.

### 2.3 What this costs the app, measured

`presets.ts` — the 18 named real grooves that `SCHOOL.md` §2 calls *"a syllabus that nobody wrote as
one"* — names these pack keys:

```
bd cb cp cr gretsch hc hh ho house industrial jazz jvbass moog perc rs sd tabla world
```

**Not one of them is an `808*` name.** Every preset in the app is written against the acoustic and
world sounds, which are exactly the ones with no licence. A mirror carrying only the CC0 808 pack
does not degrade the presets; it silences all eighteen of them.

❗And `COMMON_SOUNDS` — `bd hh sd cp sn`, the browser's first group — is the census result over the
31 vendored tunes and the 498 docs snippets, the one place where two populations agreed. All five
are unlicensed. **The vocabulary this app measured its way to is the vocabulary we may not
redistribute**, which is an uncomfortable finding and is why this is a decision rather than a task.

---

## 3 · The options

| | Option | What it costs | Verdict |
|---|---|---|---|
| **A** | ✅ **CHOSEN 2026-08-26.** **Do not mirror. Keep linking to GitHub, and make the network a pre-flight check.** Tell the school to allow-list `raw.githubusercontent.com`, and verify it from a pupil machine before the session | Zero legal exposure and zero rebuild. Leaves the failure mode: a filtered network, and twenty-five cold caches in one minute. ❗The boot canary already catches a *blocked* GitHub loudly — `samples()` fetches the manifest, and `getSound('bd')` failing throws with the address in it — so what is left is *throttling*, which arrives as `could not load` per row and already reaches the error banner via `onStrudelLog` | ✅ **CHOSEN 2026-08-26** |
| **B** | **Mirror the CC0 808 pack only**, regenerate `sample-pack.ts` from it, and re-cut `samples.ts` and `presets.ts` to a TR-808 vocabulary | Nothing leaves the building, and everything we serve has a named copyright holder. Costs all 18 presets, the census-backed `COMMON_SOUNDS` group, and the entire `perc` and `bass` groups. A day or two of work and a real loss of range | ❌ Not taken — see §3.1 |
| **C** | **Mirror the CC0 808 pack, and keep GitHub as the fallback for everything else.** Two addresses: ours for what we may serve, GitHub for the rest | Halves the classroom's dependence on GitHub without redistributing anything unlicensed, and keeps every preset working. ❗**superdough takes one pack address**, so this is not a config change — it needs a merged `strudel.json` whose entries carry absolute URLs, which the format does support. Presets keep working and a filtered network still silences the acoustic half | ⬜ The shape to take when a pilot is booked |
| **D** | **Author a CC0 pack.** Pick and name sounds out of VCSL and the Clean-Samples repos, rewrite the presets against them | The only route to a school-safe app with a full vocabulary. Weeks, and it is instrument design, not deployment | ⬜ Only if this outlives the pilot |
| **E** | **Mirror Dirt-Samples with attribution and a takedown promise** | — | ❌ Ruled out by §2.1. The maintainers say the provenance is unknown; we would be asserting a permission nobody has |

### 3.1 Recommendation

**A now, C when a pilot is actually booked, and D only if the app outlives the pilot.**

The reasoning, and it is reasoning rather than measurement: B2 was written as *"every sound is a
file on GitHub"*, and the thing that makes that frightening is silence with no explanation. Two of
the three pieces of that are already built — the boot canary names the address, and superdough's
per-sample failure reaches the error banner with the sound's name in it. What is not built is
**anybody having checked the school's network before twenty-five pupils sit down**, and that is a
line in a pre-flight checklist, not a mirror.

C is the right shape once there is a real school with a real network, because it makes the 808 kit
— a complete drum machine on its own — survive a GitHub outage or a filter, while nothing we host
is unlicensed. It is genuinely more build than it sounds, because of the merged-manifest point.

❗**What I am not recommending is B**, and it is worth saying why, because B looks like the
principled answer. B trades the app's entire measured vocabulary for a property — *"everything we
serve is CC0"* — that A achieves by serving nothing. Redistribution is the act that carries the
risk; linking is not that act, and B pays a real price to avoid a risk A does not take either.

---

## 4 · A was chosen 2026-08-26. This is what was built

**`scripts/preflight.mjs`, and `npm run preflight`.** Option A's whole obligation is *check the
network before a class sits down*, and this repo's own rule is that **a bound which is only stated is
not a bound** (`docs/lessons/server-collab.md`). A line in a checklist saying *"make sure GitHub
works"* is that kind of bound. A script that fetches every sound and times it is not.

What it does, in order:

1. 🛑 **The control, first, and everything else is refused if it passes.** It fetches a path that
   *cannot* exist. A captive portal, a filtering proxy or a hijacked DNS answers everything with a
   200, and a probe that only ever asks for things that exist cannot tell that apart from a working
   network. If the bogus URL resolves, the script reports nothing and says why.
2. The manifest — the one fetch `samples()` makes at boot, and the one the app's canary already
   covers.
3. `"bd"` is in it. The same canary `audio.ts` asserts, for the same reason: `samples()` resolves
   happily on a manifest that is valid JSON and not a sample pack.
4. The 42 names the picker offers, **read out of `samples.ts` rather than listed** — so it also
   reports upstream drift, a name the app offers that the pack no longer has.
5. The **first variant of every one of them**, timed against `COLD_LEAD`.

❗**The threshold is not a nicety, and it is read out of `audio.ts` rather than restated.** A sample
that has never been played is scheduled 350 ms out; `onTriggerSample` awaits the buffer and then
checks `currentTime > t`, so a fetch that misses the lead is **discarded** — the hit does not play,
the console says `took too long`, and the first click on every unheard sample is silent. So *"can
this network fetch the sounds"* is the wrong question and *"can it fetch them inside 350 ms"* is the
right one, and only the second has a verdict.

`scripts/preflight.test.ts` is the guard on the three regexes that read those numbers, **each with
its negative control, and all three were run red first**: breaking the `COLD_LEAD` reader, the
`SAMPLE_REPO` reader and the `SOUND_GROUPS` reader each turns the matching test red. A reader that
silently stops matching returns *nothing*, which reads exactly like *"the network is fine"* — that is
the failure this file exists to prevent, and it is the shape of all six guards in
`docs/lessons/guards-and-tests.md` that passed while covering nothing.

### 4.0 One reading, so the numbers are not only a shape — 2026-08-28

Run on a developer machine in Sweden, ordinary domestic fibre, cold cache:

```
  1  control · a URL that must not resolve … 404, good — this probe can see a failure
  2  manifest · 218 names, 47 KB, 46 ms
  4  vocabulary · the picker offers 42 names, all present in the manifest
  5  audio · 42 files, 6 at a time — ok 42, median 222 ms, slowest 471 ms, 2.6 MB in 1.6 s
     ⚠ 808lt 471 ms · east 427 ms · gretsch 405 ms · tabla 398 ms — over the 350 ms lead
```

❗**Four of forty-two miss the lead on a good connection**, and the script's own verdict is the honest
one: *usable, and it will feel broken on the first pass through a new kit* — the first hit of those
rows is discarded and plays nothing, the second is fine. Worth writing down because it sets the
expectation for a school's network rather than leaving *"all green"* as the imagined baseline: the
question on the day is not whether anything is over, it is **how many** and by how much.

### 4.1 What it deliberately does not do

- ❗**One machine is not twenty-five.** B2 has two halves and this measures the first. Twenty-five
  cold caches inside the same minute needs twenty-five machines, and no script on one laptop stands
  in for it. The output says so rather than letting a green run read as a green classroom.
- **The first run is the honest one.** A second is fast because the CDN edge is now warm — which is
  real good news for machines 2–25 and tells you nothing about machine 1. Also printed.
- **It does not fix anything.** When it fails, the remedy is a conversation with whoever runs the
  school's network, and the output names the host to allow-list.

### 4.2 When option C is taken instead

Not now, and the trigger is a booked pilot on a network this script fails. The work then:

- `tools/ingest/build-mirror.mjs` — fetch the chosen packs, emit a merged `strudel.json` with
  absolute URLs, write the audio into a directory the deploy serves. ❗The Fischer repo has **no
  `strudel.json`** of its own; the manifest is ours to generate, and `extract-samples.mjs --check`
  is the pattern for keeping it honest against drift.
- `deploy.sh` serves the directory and sets `VITE_CIMBALOOP_SAMPLES`, per `DEPLOY.md` §9.4.
- A test in the family of `audio.test.ts` that the mirrored manifest registers the canary, with the
  control — an empty manifest — run first.
- ❗**`npm run preflight <the mirror's address>` is then the acceptance test for it**, unchanged. It
  takes a pack address as its argument for exactly this.
