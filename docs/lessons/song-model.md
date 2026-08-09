# The song model — rows, tracks, commands, storage

What a song is and what an edit means. `packages/sequencer-model/src/`.

Moved verbatim out of `CLAUDE.md` on 2026-08-08, where they were costing ~38k tokens a turn.
**Nothing here is a preference.** Every entry is a failure that was observed, and most of them
were silent — read the whole file before working in the area it covers.

- **Per-step microtiming is a nested slot, not an operator and not a second layer.** A hit placed
  part-way into its own step is `[~ bd@2]` — `Cell.nudge`, counted in **24ths** (the smallest
  number divisible by 8 and 3, so flams and swing are both exact integers). Why not the obvious
  alternatives: a control pattern cannot move an onset (it is *sampled* at the onset), and
  splitting the row into two stacked chains costs an orbit and re-seeds any `?` in the string.
  Nesting keeps the row **one chain with the same slot count**, which is what lets the per-step
  gain/lpf patterns keep lining up. Later only — a hit that must arrive *before* its step is the
  row's `shift`.

- **🛑 A COMMAND IS UNTRUSTED INPUT, AND CHECKING ITS TARGETS IS NOT CHECKING ITS RESULT.** R3's
  `decide` verified that the section, track and occurrence a command named still existed, and never
  that the document it produced was a song. Six ways through, all found by adversarial review *after*
  1 400 tests were green, all verified by running them: a forged `undo` (its `inverse` is
  client-supplied events that `evolve` applies wholesale, bypassing every verb and clamp at once),
  `section.setPart` assigning a part belonging to another track or to nothing, `track.update` writing
  `sound` or `pitched` because `Partial<TrackMix>` is erased before the wire, and unclamped
  `row.length` (`5000` → 5 000 cells; `0` → the row destroyed) and `song.setBase` (`4096`, latent
  until the next paint into a silent slot mints a 4 096-cell part). **`checkSong` on the result**
  closes four in one line and generalises to commands nobody has written; the two numbers needed
  clamps, and that split is the lesson — *a validator answers "is this a song"; it cannot answer "is
  this a number anybody meant".* This is D12 one layer out: we do not execute untrusted JavaScript,
  and we must not apply untrusted **events** either. Sharpest case: a forged track id outside
  `validate.ts`'s IDENTIFIER charset is a deterministic `InvalidDocError` on every peer's next
  `evalDoc` — it converges perfectly, and everyone in the room is equally dead.
  ❗**Property tests were structurally unable to find any of these**, because each is a *valid*
  command sequence producing an *invalid* document, which is a question they were not asking. That
  is the argument for adversarial review as a separate act, not a nicer version of more tests.
  ❗**A second review, of the fixes, found six more, and the fix rate is the real finding.** The
  worst: `MIX_FIELDS` was put on `track.update`, which has **no non-test call site**, while
  `row.update` — the door `onRow` actually sends — stayed unguarded and writes the same track fields
  through `splitRow`. *A guard belongs on the path traffic takes, and which of two commands anything
  reaches is a `grep`, not a judgement.* Also: `checkSong(next).length > 0` was a **lock-out**, since
  a document with ≥2 pre-existing problems refuses every one-command repair (compare against the
  base and reject only what the command *introduced* — `checkSong` is a *growing* validator, so
  rooms opened under a looser one must not be sealed by a tighter one). And **shape first, then
  check**: `key` was the one field `shapeSong` passed through untouched, so tightening `checkSong`
  to reject an off-list mode made saved songs *unopenable* — via `loadSong`, i.e. the autosave, i.e.
  the starter beat replacing somebody's work. **Two rounds, fourteen defects: writing a guard is
  about as error-prone as writing the thing it guards.** One of the fixes' own compile-time
  completeness checks was *inert* — `readonly (keyof T)[]` widens `(typeof X)[number]` straight back
  to `keyof T`, so `Exclude<…>` is always `never`; `as const satisfies` is the form that works — and
  only its negative control said so.

- **🛑 STRUDEL IS AGPL-3.0-OR-LATER, AND A SERVER LINKING IT IS A DIFFERENT QUESTION FROM A BROWSER
  LOADING IT.** `@strudel/core`, `/mini`, `/tonal`, `/webaudio` and `superdough` all are — checked
  against the installed `package.json` files, not assumed. D6 parks *licensing* for the PoC and that
  covers what the browser already ships; it does not cover **AGPL §13**, the network clause, which
  did not exist as a question until R4 put a server in the plan. The edge that mattered was invisible
  and two hops long: `model.ts → euclid.ts → ../runtime.ts → @strudel/*`, so `song.ts`,
  `commands.ts` and therefore `decide` all linked it. Removed in R3 (see below) and now asserted by a
  **transitive** import walk from the protocol roots — the first version of that test named seven
  files and would have proved nothing about the eighth, which is exactly how `euclid.ts` hid.
  Corollary: copying from the engine is not a workaround, it is the same exposure plus the
  irreversible act the scope guardrail exists to prevent.
  ▸ **D21 (2026-08-08) made that closure a package, `packages/sequencer-model`** — so the walk
  **enumerates** a directory instead of traversing from four roots, which is what `euclid.ts` had
  hidden two hops beneath. ❗**And a `package.json` does not enforce any of it.** `packages/loopgraph`
  declares exactly `acorn` and `fraction.js`, and `require.resolve('@strudel/core')` from inside it
  returns the **root** `node_modules` copy: npm hoists, Node's resolution walks up, and a dependency
  list nothing consults constrains nothing. Measured before the claim went into the decision, which
  is the only reason D21 does not assert the opposite.

- **🛑 A PURE FUNCTION THAT MINTS AN ID IS NOT DETERMINISTIC, AND ANYTHING TWO PEERS BOTH RUN MUST
  BE.** Nine sites in `song.ts` mint: painting into a section where a track has no part *creates*
  one, `addTrack` creates one per section, `duplicateSection` copies every part it can see. Two
  replicas applying the same gesture produced two different documents, while every structural
  comparison in the repo reported them equal. Fixed with `Ids`/`seededIds` — a **seed carried in the
  command**, threaded through every minting verb — not with an authority-minted id returned in the
  event, and the reason is identity rather than tidiness: an authority-minted id changes what you
  just painted into the moment the acknowledgement lands, taking any selection, open panel or undo
  entry pointing at it. Guard: per command, every id in the result that was not in the base must
  contain the seed. ❗Threading it, three of the nine sites were missed on the first pass
  (`removeSection`, `unsilenceTrack`, `unsharePart`) — the same "a list of inputs to keep complete is
  a thing you can leave one off" shape, caught by the property rather than by re-reading the list.

- **A chord is a mini STACK, which is why it costs the timing nothing — and why the roll is honest.**
  `Cell.degs` is a list; several degrees emit as `[0,2,4]`, **one slot and one onset with N haps**.
  Ties, per-step controls and the polymeter all count *slots*, so a chord that had been spelled as a
  second stacked chain would have cost an orbit (P9), re-seeded any `?` (P8) and desynchronised
  every control pattern — for something that is not even polyrhythmic. The UI consequence is the
  real one: a piano roll's grammar says a column can hold several notes, so with a single `deg` per
  cell the roll would have *moved* notes rather than added them — a view that looks polyphonic and
  is not. **The model change and the view are the same feature**; shipping the roll over a
  monophonic cell would have meant rewriting its click handling later.

- **Clamp a chord as a whole, never note by note.** `[12,14]` transposed up with a per-note clamp
  becomes `[14,14]` — one note, and nothing brings the interval back on the way down. Same failure
  one level up: a per-cell clamp flattens a rising row into a held note at the ceiling,
  irreversibly. `transposeCell`/`transposeRow` compute the available room across the whole
  chord/row *before* anything moves. Generalisation: **a clamp applied inside a structure destroys
  the structure**; apply it to the transform, not to the elements.

- **A tie changes the slot count, so the per-step control patterns have to change with it.**
  `.gain("1 .5 1 1")` lines up with the sound by *position* (`appLeft`), so emitting the sound from
  merged slots (`n("0@2 ~ 3")`) and the controls from raw cells (`gain("0.2 0.5 0.9 0.4")`) moves
  every value after the first tie by one step. Audible only as the accents being subtly wrong, and
  invisible on screen. `slotsOf` is the single structure **both** trees are built from, and the
  control tree carries the same `@` weights (`gain("0.2@2 0.9 0.4")`). Same family as the
  `rev`-after-controls rule: anything that reorders or reshapes one of the two patterns is a claim
  about the other.

- **A `Row.hold` is a REQUEST; `slotsOf` resolves it.** A tie is truncated at the next lit step and
  at the row's end, recomputed every render — so painting a note into the middle of a tie cannot
  leave a stored value disagreeing with the grid, and clearing it again gives the tie back. Same
  choice `matchedSpread` makes and for the same reason: there is no stored value to go stale.

- **`argText` wrote string literals unquoted, and nothing noticed for the whole drum era.**
  `rowText`'s promise is "the source a player could have typed". Every drum op takes a number or a
  mini string, so the first string-valued op the editor ever emitted — `.scale("C3:minor")` — came
  out as `.scale(C3:minor)`, which is not valid JavaScript. Generalisation: **a formatter is only
  tested by the argument kinds that have actually occurred**, and adding a kind is where it breaks.
  ❗**It happened again from the other side, exactly as `ROADMAP.md` §4.6.1 predicted it would.** The
  filter sweep is the first argument that is a *pattern* — `.lpf(sine.range(300, 4000).slow(8))` —
  and the two wrong answers are both plausible: quote it and krill reads a step name, fall through
  the `switch` and it renders `…`, which is a readout that has quietly stopped being source. Emission
  is now `chainText`/`sourceText`/`argText`, mutually recursive, with `rowText` one call into it, so
  a chain in argument position is rendered by the same code as a chain at top level.

- **Chords are an action on `Cell.degs`, and that is why nothing downstream needed a case.**
  `chordDegrees` writes a list of degrees and is then done — the roll, `slotsOf`, `transposeCell`,
  the per-step controls and `emitMini` all carry on working, because a chord was only ever a mini
  stack (`[0,2,4]`: one slot, one onset, several haps). A "chord mode" on a row would have been a
  second description of the music to keep in sync; the panel instead *recomputes* what the step is
  (`stackedShape`) and highlights it, the same discipline as `matchedSpread`. Two rules it inherits
  and one it adds: an edit out of range **declines rather than clamps** (a clamp inside a structure
  destroys the structure — a triad squashed at the ceiling is `[12,14,14]`), an inversion that would
  land on a note already in the chord declines too (`[0,7]` rotated up is one note, i.e. a silent
  deletion), and because both are declines the buttons are **disabled**, since a gesture that
  silently does nothing is indistinguishable from a broken one. The payoff of degrees over note
  names is the whole feature: stacking `+2` is diatonic by construction, so the quality falls out of
  the key and **there is no wrong chord for the same reason there is no wrong note** — P3 in the
  model rather than in the UI.

- **`×2` is a length control the steps picker cannot express, and it is only sound because a row is
  a POLYMETER.** Asked for as "I might want to double a row — a doubling button or a copy method".
  `doubleRow` appends a copy of the cells and doubles the length; because `{…}%base` keeps the step
  duration, the row then takes twice as long to come round rather than playing twice as fast. Were
  the length a *subdivision*, the identical cell array would have made `×2` a tempo control wearing
  the wrong label — invisible in the model and audible immediately, which is why the test asserts
  cycle 1's onsets against the engine rather than the cells. Two smaller traps it carried:
  `lengthOptions(current)` exists because `×2` reaches 40 and 48, which are not in `LENGTHS`, and a
  `<select>` whose value is missing from its options renders **blank** (the `tieLengths` trap again);
  and `MAX_LENGTH` exists because a doubling button with no ceiling is 256 slots in four presses.
  Growing through the picker still pads with rests — 16→20 has no repeat to make, and **doubling is
  the one resize where "what goes in the new space" has an answer.**
  ❗The `:disabled` guard added the day before **paid for itself on this commit**: `.toggle` had no
  disabled style, and `×2` at the ceiling is the app's first disabled toggle.

- **🛑 A cache the code was written *for* can still hit zero, and only a COUNT will say so.**
  `SONG-MODEL.md` §7.1 prescribed two mechanisms — memoise `partChain` so an unedited track's
  subtree is the same object, and a `Chain → Pattern` cache in `eval.ts` — and both were built and
  both were correct. There was a third thing: **`evalLayer` minted a fresh wrapper chain on every
  call** to append the orbit op, so the evaluator's cache missed *unconditionally at every layer
  root*. In `songDoc` that is invisible, because the memoised chain is reached one level down
  through an `arrange` arg and hits fine; in `sectionDoc` the layer root **is** the part chain, so
  the document you actually edit against re-parsed everything, for ever, while the benchmark's other
  numbers looked perfect. The fix is a `WeakMap<Chain, Map<orbit, Chain>>` — it memoises **IR, not a
  compiled `Pattern`**, so it is not the D12 surface the other cache is. Generalisations, both
  transferable: **the last hop before the cache is where identity is lost**, and a performance claim
  is only a claim if the primary number is deterministic and integer-valued (`rebuild.test.ts`
  counts `rt.mini` calls; a wall-clock mean would have reported success either way, and its
  **uncached control run** is what distinguishes a working cache from a gentle workload).

- **A verb whose whole job is copying can drop the copies, and the spread is where it happens.**
  `duplicateSection` built `parts = {...song.parts}`, filled in every copied part, and then returned
  `{...song, sections, song: […]}` — **without `parts`**. Every copied part existed for the duration
  of the function. Four tests failed four unrelated-looking ways (a missing `.cells`, a silent
  section, a "references missing part" from the validator), and the shape is worth naming: a
  builder that accumulates into several locals and returns one object literal has as many chances to
  forget a field as it has locals, and every symptom is downstream. `checkSong` is what turned it
  into one sentence.

- **🛑 `JSON.stringify` emits keys in INSERTION order, so two spellings of the same song produce
  different bytes — and R1's acceptance test was a byte comparison.** `songFromLoop` declares
  `createdAt` last, `shapeSong` writes it third, and `{...song, name}` moves whichever key it
  touches; so a song that had merely been read back once no longer matched itself. The comparison
  was reporting the *construction history of the object* rather than the music in it, which is the
  opposite of what a persistence test is for. `serialiseSong` now sorts keys at every level (arrays
  untouched — order is meaning there), which also stops a `Record` like `parts` rewriting its whole
  entry because an edit happened to enumerate it differently. Generalisation: **before comparing
  serialised forms, make the serialisation a function of the value alone**, or the test passes and
  fails on facts about the program. Found by the test failing, not by review.

- **The library is two writes per save, and the ORDER is the whole design.** `localStorage` keeps
  *which song is open* — so the boot is still `useState(loadSong)`, a synchronous read in the
  initialiser, which is the rule that stops the starter beat flashing over your work and stops the
  load landing in the undo stack. IndexedDB keeps the shelf. Mirror first: a full disk or a private
  window then costs the *list*, never the song on screen. ❗And `useLibrary`'s `mirror` is the
  `ReadResult` the session already read, **not a fresh `loadSong()`** — `readSong` mints a new
  `projectId` for a v1 payload on *every* read, so re-reading would file the migration under an id
  the open document does not have and the next autosave would file it again under the id it does.
  One upgrade, two library entries, and the copy you then open is the one that stops being updated.

- **🛑 The day a memoised field stops being a scalar, every key and every equality derived from it
  breaks — and only one of the two directions is loud.** `Track.lpf` became `number | Sweep | null`
  for R2's filter sweep, and `song.ts` compares a track in two places. `chainKey` joins the fields
  with `|` into `partChain`'s memo key, where an object stringifies to **`[object Object]`**: two
  different sweeps on one track hash identically and the memo hands back the chain built for the
  *other* one — not a slow cache, the **wrong music**, playing a filter the panel is not showing, with
  no error. `sameTrack`'s `===` fails the opposite way: two structurally equal sweeps are never the
  same object, so the track reports itself changed on every render and re-parses its mini string on
  the scheduler's thread. `filterKey` is now the single reading of "the same filter" and both call
  it. Generalisation: **widening a field's type is a change to every derived comparison, and a
  stringified key is where a type change goes silent** — `chainKey` still compiled, still ran, and
  still returned a string.

- **🛑 Adding a field to `Track` means editing FIVE enumerations of its fields, and the compiler can
  only see three.** `Track`, `rowOf`, `splitRow` and `shapeTrack` are typed, so a new field is a type
  error in each and TypeScript walks you to them — it found both track constructors on the first
  `room`/`delay` build. `chainKey` joins fields into a **string** and `sameTrack` `&&`s comparisons;
  both compile perfectly with a field left out, and the two failure modes are the ones D15 already
  recorded from the other direction — a field missing from `chainKey` is a memo handing back the
  chain built for a *different value of it* (wrong music, silent), a field missing from `sameTrack`
  is an edit the document discards while reporting success. This is the same "a list of inputs to
  keep complete is a thing you can leave one off" shape that cost four review rounds over the engine
  refs. Guard: `song.test.ts`'s **"every field of the mix is accounted for"**, whose probe table is
  checked against `Object.keys` of a real track at runtime, so **a future field with no probe fails
  by name** rather than being silently uncovered. Both negative controls were run — deleting
  `track.room` from `chainKey` fails the memo test, deleting it from `sameTrack` fails the edit test,
  each naming `room`. Generalisation: **where the type system cannot enumerate for you, enumerate
  from the type at runtime** — a hand-written list of fields to test rots exactly as fast as the
  hand-written lists it is testing.
