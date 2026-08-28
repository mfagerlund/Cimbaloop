# The editor — React, DOM, CSS, gestures

Everything that only fails in a browser. `apps/prototype/src/loop/*.tsx`, `loop.css`, the hooks, `apps/prototype/src/soak/`.

Moved verbatim out of `CLAUDE.md` on 2026-08-08, where they were costing ~38k tokens a turn.
**Nothing here is a preference.** Every entry is a failure that was observed, and most of them
were silent — read the whole file before working in the area it covers.

- **🛑 The scheduler shares the main thread with React, and losing that race stops the music.**
  Symptom: `skip query: too late 32` in the console and the loop going silent, intermittently.
  Strudel's cyclist wakes on an interval, queries the next span and hands events to the audio
  clock; if the main thread is busy when it wakes, the query lands late and the tick is **dropped**.
  Three separate things were eating the thread, and all three looked innocent:
  - a `requestAnimationFrame` playhead calling `setState` with a **float**, re-rendering every row
    of every cell 60×/s to move an indicator four times a second. Report the **step**
    (`Math.floor(pos * base)`) and return `prev` unchanged when it has not moved — React bails.
  - `rowText` (i.e. the real `emitMini`) recomputed per row on every one of those renders, to fill
    a `<details>` that is usually shut. `useMemo`.
  - **`setDoc` on every input event.** A gain-slider drag is one full `evalDoc` per pixel, and
    `evalDoc` re-parses every row's mini string through krill. `immediate` swap mode now coalesces
    to one commit per 60 ms, **trailing edge** — leading-edge-only throttling silently drops the
    last position of a drag, leaving the loop sounding like something the grid is not showing.
    `coalesce()` is exported from `engine.ts` and tested on a fake clock, since the bug it fixes
    only manifests with audio running.
  **Anything that runs per animation frame or per input event is a scheduler problem, not a
  performance nicety.** P1 ("the music never stops") is what is at stake.

- **A hover-revealed control cannot survive the click that reveals it.** The grid's `▲▼` did
  nothing: `click` needs `pointerdown` and `pointerup` on the same node, `pointerdown` painted the
  cell, the re-render replaced the button, and `pointerup` landed on a different node. Nothing
  headless can see this — the model function it would have called is correct and tested. Controls
  that appear on hover over something editable are the pattern to avoid; a popover that stays open
  is the fix.

- **🛑 `el.value = x` DOES NOT DRIVE A REACT INPUT — the event is dispatched and then discarded, and
  the harness reports a hit.** The R0 soak's drag, the one gesture the whole soak exists to apply,
  did `slider.value = v; dispatchEvent(new Event('input'))` sixty times a cycle for two minutes and
  React heard none of it. `initInput` calls `track(element)` on **every** input it mounts, and
  `trackValueOnNode` replaces the node's own `value` property with a setter that records
  `currentValue` *as well as* forwarding to the prototype's — so after an assignment
  `updateValueIfChanged` finds `node.value === currentValue`, `getInstIfValueChanged` returns
  `undefined`, and no `onChange` is produced. The fix is to call the **prototype's** setter, which
  the node's own property shadows: `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,
  'value').set.call(el, v)`, leaving the tracker stale so React fires. Three details that decide
  whether it applies: `range` is in `supportedInputTypes`, so a slider takes the tracked path; a
  **`<select>` does not** — `change` on a select goes through `getTargetInstForChangeEvent`, which
  never consults the tracker, so a plain assignment is correct there and looks like an inconsistency
  unless it says why; and `updateValueIfChanged` *passes* an untracked node (`if (!tracker) return
  true`), which is exactly the assumption that would have made this workaround cargo, so `initInput`
  is the link to check rather than assume. All five links are pinned against the installed
  `react-dom-client.development.js` in `soak.test.ts` — the dev bundle deliberately, since
  `npm run soak` is a Vite dev server. **Generalisation: a synthetic event is only a gesture if the
  framework agrees it happened**, so anything driving a real app from outside has to be checked
  against that framework's dispatch rules — "the element was there and the event was sent" is not
  evidence, and it is what `found: true` measures. Corollary already recorded from the CSS side and
  now hit again from this one: the scan added to forbid the bad line matched the **comment
  explaining it**, so a guard against a mistake must run on a comment-stripped copy.

- **🛑 REORDERING A KEYED LIST BLURS THE CONTROL THAT DID IT — and only in one direction, which is
  the hardest possible shape to report.** React reconciles by key, so a reorder *moves* the existing
  DOM node with `insertBefore`, whose spec'd remove-then-insert steps reset the focused area to the
  body (this is the whole reason `Node.moveBefore()` exists). Which node moves is decided by React's
  `lastPlacedIndex` and it is **asymmetric**: moving a track *down* re-inserts the dragged row and
  blurs its grip, moving it *up* re-inserts the row it passed and focus survives. So the grid's ↑/↓
  reorder route worked upwards, and downwards it worked exactly once and then scrolled the page,
  because the second press went to the body and no `preventDefault` ran. The fix is to hold the
  element across the commit and re-focus it in an effect with **no dependency list** — the thing
  being waited for is *the commit*, not any value. Generalisation: **any keyboard route that
  reorders the list it lives in has to put its own focus back**, and testing it upwards proves
  nothing about downwards. `Sections.tsx`'s ←/→ on the arrangement strip is the same family.

- **🛑 A drag holds INDICES, and undo is a window listener — so the document can change under a
  gesture that pointer capture makes look exclusive.** `setPointerCapture` routes pointer events;
  it does nothing about `keydown` on `window`, so ctrl+Z is live for the whole drag. Press a track's
  grip, drag to the top, undo an earlier edit that removed a track: the measured spans still
  describe the old stack, `from` still points at the old position, the insertion line is still
  drawn — and the release computes a delta the model declines, so the line promised a move and
  nothing happened. `reorder.ts`'s `stillTheSame` ends a drag whose stack has changed, so it draws
  nothing and commits nothing. **A length check is not enough**: the case undo actually produces is
  the *same* tracks in a different order, where every stale index still points at a row and at the
  wrong one.

- **🛑 The engine lives in `useState`, not a ref — and the four rounds it took to learn that are
  the lesson.** `boot()` fetches the whole sample pack; both apps stay live throughout, and
  `boot(...).then(e => …)` resumes holding the render from the click. Held in a **ref**, the
  engine's arrival is invisible to React: the effects that push state into it bail out on `null`,
  and assigning a ref does not re-run them. So every input had to be mirrored into its own ref and
  read back in the callback — and **a list of inputs to keep complete is a thing you can leave one
  off**. It was, four times: `loopDoc(loop)` dropped the hush, then `doc` was stale, then
  `swapMode` was stale, then `board/App.tsx` turned out to have all three untouched. Each review
  round found exactly the address the previous round's fix had moved the bug to, which reads like
  a hard problem and is one mistake with four spellings. As **state**, the engine's arrival is a
  render; every effect keyed on `engine` re-runs with what is current then, and there is no list.
  Guard: `engine-swap.test.ts`, "the engine is held in state" — a source scan, because reproducing
  it needs a DOM plus a suspended boot and would then be asserting React's own semantics. It also
  deletes the `running` state in both apps: `engine !== null` was the same fact stored twice.
  **Generalisation: anything read after an `await` must be read from a live source — a ref you
  update every render, or, better, a dependency that makes the resumption a render.** A directed
  sweep of every `await`/`.then`/`setTimeout`/`requestAnimationFrame`/`addEventListener` in
  `apps/prototype/src` is ~30 sites and takes minutes; it found all four at once after four review
  rounds had found three one at a time. Enumerate the suspension points, do not wait to be told.

- **🛑 A negative margin does not "reach across" a flex `gap` — it CANCELS it, and the damage is
  downstream of the element that has it.** A tie was drawn as `margin-right: calc(-1 *
  var(--cell-gap))`, which reads as the cell extending over the gap to join the next one. Flex adds
  gap and margin, so the sum was zero: **every step after a tie sat one gap left of its column**,
  compounding per tie, on rows that happened to hold one. Precisely the failure the whole
  fixed-`--cell` layout exists to prevent, arriving through the one property that looked cosmetic.
  Worse in the roll, where lanes tie at different steps and so fell out of register with *each
  other*. The fix is an **out-of-flow** bridge — an absolutely positioned `::before` spanning the
  gap — so a tie costs the layout nothing. Note its containing block is the **padding** box, so the
  offsets must step over the 1px border too (`right: calc(-1 * var(--cell-gap) - 1px)`) or a
  hairline of row background shows through the join. Generalisation: **decoration that spans the
  space between two laid-out boxes must not be laid out**, and in this grid any property that
  changes a cell's footprint is an alignment bug, not a style.

- **🛑 Two views derived the same fact from `slotsOf` and disagreed — and a three-step note is the
  smallest thing that shows it.** The compact row asked "does a slot longer than one step *start*
  here", which is true at a run's first cell and nowhere else, so a three-step tie bridged one seam
  of its two and drew as a two-step bar plus a loose cell; the roll asked "am I in a run and not at
  its end" and drew it correctly. Neither question is the harder one — **deriving one fact twice is
  what made a disagreement possible**, and every two-step fixture in `model.test.ts` passed
  throughout, because with two steps the two questions coincide. `tieCells(row)` is now the single
  per-cell array (`start` / `covered` / `joins`) that both views render, so it is testable
  headlessly; a predicate living in a `.tsx` render is one that can only be checked by looking.
  Generalisation: **a fact about layout that two components each compute is a fact that will
  eventually differ**, and ties are where it surfaces because the compact row and the roll are the
  same array drawn two ways.

- **🛑 Three ways to do a thing, none of them available: the note length shipped with a wheel
  gesture, a key that listened in the wrong place, and a 6px hover-revealed handle.** Reported as
  "I still don't understand how to extend or shorten a note — none of those seem to work, and
  scrolling doesn't work on a laptop", which is three separate defects with one cause: **each route
  was added next to the code that needed it, and none was checked against a device or a place the
  player actually is.** (a) shift+scroll needs hardware the target machine does not have; (b) `T`
  read `hover.current`, which **only the compact cells ever wrote** — so the documented tie key did
  nothing while the pointer was over the roll, which is exactly where the hint sends you; (c) the
  resize grip was 6px wide and drawn only on `:hover`, i.e. findable only by someone who knew. Now:
  the handle is always drawn and **answers a click as well as a drag** (`RollDrag.moved`
  distinguishes them — a press that never reached another step is a click and adds one step),
  clicking along a held note ends it there, the roll writes `hover.current`, and the wheel is
  mentioned last everywhere. Generalisation: **an affordance is only real on the device and in the
  view the player is in** — count the routes *per surface*, not per feature, and a control revealed
  on hover is not a route.

- **One press on a note, two meanings, decided on release — and that is what lets a 28×16px box hold
  both.** The roll's note body takes a *move-or-click*: dragged up or down it transposes, released
  without moving it does what clicking that box meant (remove the note, or end it there). Same shape
  as the resize handle's click-vs-drag, and the same `moved` flag. Two details that are not
  incidental: only the entered box's **degree** is read, never its step, so a diagonal drag still
  just transposes; and `moved` is set only when the degree actually *changes*, or a two-pixel
  horizontal wiggle turns "click to delete this note" into a silent no-op. What it displaced —
  dragging from a lit box used to start an **erase** sweep — was worth less than moving a note, and
  erasing one at a time is a click each. Note `moveDegree` moves **one** note of a step where
  `transposeCell` moves the whole step (clamped across the chord, per the clamp-the-structure rule):
  offering only the latter would make a chord impossible to voice by hand.

- **A gesture that silently declines is indistinguishable from a broken one.** Dragging a note's end
  over a neighbour *looked* like it was working — the pointer moved, `hold` climbed — while the bar
  stopped dead, because `slotsOf` truncates a tie at the next lit step. Reported as "dragging looks
  like it's going to work when there's a blocking note but it doesn't". The fix is `holdOverRow`,
  which **clears the way**: the edit and the resolution answer opposite directions and are not in
  conflict — dragging a note's end over a neighbour is a statement about *this note's length*, so
  the neighbour goes; painting a note into an existing tie is a statement about *that step*, so the
  tie gives way. Both are "the last thing you said wins". Because it deletes, the drag is **state,
  not a ref**: the roll previews the result and strikes through the notes it would clear, and only
  commits on release, so dragging out and back costs nothing. Coupled unit trap it introduced —
  `setHold` took *extra* steps and `holdOver` takes the **total**, which is five call sites that all
  compile either way; `GridProps.onHold` names the unit for that reason.

- **An incremental tie edit must aim at the NOTE and count from the RESOLVED length.** `setHold`
  lights the cell it is handed, so `T` aimed at the hovered index **split** a held note whenever the
  pointer was over its tail — the key whose only job is holding a note longer, cutting it in two.
  And counting `hold + 1` from the stored request lets a tie truncated to 2 climb 5, 6, 7 with
  nothing moving on screen, so the gesture reports itself as broken. `noteAt(row, index)` returns
  both halves and is what every incremental caller uses; the step panel's select stays absolute and
  still shows request-vs-resolution, which is the one place that difference is worth seeing.

- **A tie belongs to the STEP, not to the note — so a roll that hides that looks broken.** `hold` is
  a field on `Cell`, so a column is an attack or a continuation for *every* degree in it at once.
  Consequences the player meets immediately: adding a note at a held note's own step joins its chord
  and inherits its length, while adding one part-way through starts a new step and shortens it. Both
  are correct and neither is guessable, and in the roll it was invisible — the click lands in a lane
  that *looks* empty, and the note it shortens is two lanes away. Fixed by drawing `covered` across
  the whole column (`.roll__cell--under`) rather than only where a note happens to be, plus the
  consequence stated in the step's tooltip before the click. The limitation itself stands: sustaining
  one degree while attacking another is two parts, hence a second chain, which costs an orbit (P9)
  and re-seeds any `?` (P8). **When a model constraint is real, make it visible — do not let a view
  imply a freedom the model does not have.**

- **The row head is a shared column, so adding a control to one kind of row misaligns every row.**
  `.row`'s head was a literal `10.5rem` and a pitched row's head grew to 14.6rem (mute + voice +
  roll toggle + octave), overflowing under `.cells` — the reported symptom being the octave chip
  half-hidden behind the step slots. **Three literals were derived from that one width** — the grid
  column, `.roll__deg`'s gutter, and the `padding-left` on `.row__text` and `.roll__hint` — each
  pre-computed by hand (`10.8`, `11.2`) and each silently wrong once the head changed. Now one
  `--head-w`/`--head-gap` pair on `.grid`, with the roll's lane gap set *to* `--head-gap` so its
  gutter **is** the head column rather than a number that adds up to it. The column is sized for the
  widest head there is and a drum row leaves the remainder empty on purpose: heads that size to
  their own content put step 1 in a different place on every row.
  ❗**It then happened again, to the person who had just written that paragraph.** The song model's
  `here` chip joined `.row__stats` without `--head-w` moving, so five chips (~306px) sat in a 256px
  column and the `⋯` was drawn *on top of step 1* — reported from a screenshot, invisible to 889
  green tests. The number is now derived from the chips' worst case and that arithmetic is in the
  docblock, but the transferable fix is the other one: **`.row__stats` wraps.** The width is a
  *prediction* about a mono font's advance that nothing headless can check, so a layout that depends
  on one should fail by growing, not by overlapping — being wrong now costs a head one line of height
  instead of putting a control on top of the music.

- **🛑 That fix's variable was called `--head`, and `--head` was already the playhead's colour.**
  Custom properties are untyped *and* dynamically scoped, so `--head: 14.8rem` on `.grid` shadowed
  `:root`'s `#6fb2d8` for **everything inside the grid**: `.cell--head`, `.roll__cell--head`, the
  custom-step marker and the grip's hover all resolved to `box-shadow: … 14.8rem`, which is invalid
  at computed-value time and therefore **drops the whole declaration**. The playhead stopped being
  drawn — from a change that was purely about column widths, with no error, no warning and CSS that
  still parses. Renamed to `--head-w`; the guard is `apps/prototype/src/loop/css.test.ts`, which
  fails on any property declared as both a colour and a length (and on any `var()` with no
  declaration anywhere). Generalisation: **a custom property is a name in a namespace shared by
  every scope**, and the collision is silent in both directions — the shadowing rule never errors,
  and an invalid substitution deletes a declaration rather than falling back to it.

- **🛑 `disabled` was doing all that declining, and `.hits__b` had NO `:disabled` STYLE — so the
  panel that declines correctly and the panel that is broken were the same pixels.** Reported one
  session after the entry above as "clicking triad, 7th etc doesn't seem to do anything, and there's
  an add dropdown that can't be changed", which is precisely what the step panel does at an **unlit**
  step: every pitched control is gated on `c.on`, and the starter loop's melody row is half rests.
  `:hover` still matches a disabled element, so it even lit up under the pointer. Three things were
  wrong and only the third is cosmetic:
  - **The step verb was the row verb.** `chordStep` called `chordCell`, which `chordRow` also calls
    — and a row-wide "triads" must not fill every rest, so it declines at a dark cell. But the panel
    is opened at a rest exactly when there is something to *add*. `stackCell` is the step's own verb:
    a **stack** places a chord and lights the step, the way a digit key does; the other four stay
    declines, because there is nothing to invert, thin or add a third to. It builds from
    `cellRoot` only — a cleared cell keeps its `degs`, and stacking from notes the grid is not
    drawing is building on a secret.
  - **The panel re-derived the rule** (`c.on && chordDegrees(...) !== null`) instead of asking the
    model. It now reads `stackCell(c, edit) !== c`, so button and behaviour cannot disagree — the
    `tieCells` lesson, one surface later. Same for the row menu, whose buttons were never disabled at
    all.
  - **Add `:disabled` styling, and guard it.** `css.test.ts` now fails on any element carrying
    `disabled=` whose classes have no `:disabled` rule. ❗Its first negative control **passed** — the
    scan was reading a *comment* mentioning `.hits__b:disabled` as the rule, so every scan in that
    file now runs on a comment-stripped copy. Generalisation: **"declines visibly" is a claim about
    the stylesheet, not about the model**, and a decline nobody drew is a bug report waiting.

- **The roll is the only surface where pointing at a place names a PITCH, and a chord needs one.**
  The follow-up question was "I assumed I was supposed to pick the root note and create a chord
  there" — and the design's answer had been *yes, by placing the note first*, which is true, unsaid,
  and one gesture longer than it looks. The compact grid cannot do better: a cell there is a step and
  nothing more, so a chord placed at a rest could only be rooted on the tonic. **A roll cell is a
  step and a degree**, so right-clicking one opens the step panel *told which lane it came from*
  (`Menu.deg` → `CellMenu.root` → `stackCell(c, edit, root)`), and `triad` means a triad on that
  note. `Hover` carries `deg` too, so `C` over a lane agrees with right-clicking it — a route that
  works on one surface and not the neighbouring one is the failure mode this editor has already had
  twice (`T` reading a `hover` only the compact cells wrote). A **lit** step ignores the lane: the
  notes you can see win over the lane the pointer was in, or right-clicking empty space would
  silently replace a chord. The panel's label is now `chord on 4` rather than `chord`, which is the
  cheap half of the fix and the half that would have prevented the question.

- **The manual moved behind an ⓘ, and the modal has to swallow keys to be safe.** Reported as "a
  ton of text dumped right in the UI". `Help.tsx` holds every sentence, `Info.tsx` the button and
  its modal; what stays on the surface is only what a gesture needs to be *discoverable* (that
  distinction is the earlier "an affordance is only real on the device and in the view the player
  is in" lesson — prose can move, an affordance cannot). Two things the modal must do, both
  invisible until they bite: it is **portalled to `document.body`**, or an ⓘ inside a popover is
  trapped under it — note React portals bubble events through the *React* tree, so the popover's
  click-away scrim (a sibling, not an ancestor) correctly never sees a click inside the modal; and
  its `keydown` listener is **capture-phase on `window` and stops propagation on every key**,
  because `Grid` and `Popover` both listen bubble-phase on the same node — otherwise Escape closes
  the modal *and* the panel under it, and a digit typed while reading paints the hovered cell.

- **🛑 Restore state in the INITIALISER, never in an effect — an effect makes the load an edit.**
  Reading the autosave in a `useEffect` renders the starter beat first and replaces it a frame
  later, which is a visible flash of somebody else's music over the player's work *and*, worse, is
  one `setSong` — so it lands in the undo stack and **ctrl+Z takes them back to the starter loop**.
  `useState(loadSong)` makes it simply what the session started as. Same family one door along:
  importing a file uses `reset`, not `set`, because undo crossing between two different pieces of
  music lands every later redo in whichever one the pointer happened to be in.

- **The playhead problem has a third answer: report the step, and let CSS interpolate.** The song
  strip's sweep glides at 60fps while React commits four to eight times a second, because the
  marker's position is a custom property with `transition: left 110ms linear`. This is the same
  scheduler constraint that killed the float-per-frame playhead, and the reflex fix (smooth = state
  per frame) would have reintroduced it for a visual nicety. `linear`, not `ease` — a marker that
  accelerates between beats lies about where the beat is.

- **🛑 An effect cleanup is NOT a teardown, and Fast Refresh is where that difference bites.**
  Reported as "I often get *the library is closed*", within a day of the library shipping.
  `useLibrary` had `useEffect(() => () => store.close(), [store])`, which reads as "release the
  connection when this component goes away" and is not what it does: **a cleanup runs whenever the
  effect re-runs**, and React Fast Refresh re-runs every effect on a hot update while `useState`
  *preserves* what it is holding. So every file saved during a dev session closed the store, and the
  same preserved instance came back permanently dead — `ProjectStore.close()` is deliberately a
  one-way latch, because a store that silently reopened after an explicit close would be hiding a
  lifecycle bug. The autosave's *mirror-first* ordering is what stopped this costing anyone work: the
  song on screen kept reaching `localStorage`, only the shelf went stale. Deleted rather than
  repaired, and that is the transferable half — `App` mounts once and never unmounts, so the cleanup
  could only ever fire spuriously, and `openDb`'s `onversionchange` is what actually releases the
  connection at the one moment it matters. **A teardown that never runs on a real teardown is not a
  safety net; it is an extra way to fail.** Guarded by a source scan (`library.test.ts`, "nothing
  closes the store as a React cleanup"), because reproducing it needs a DOM *plus* a hot update and
  would then be asserting React's own semantics.

- **🛑 A REF OR FLAG THAT IS SET AND NEVER CLEARED IS WRITE-ONLY MEMORY, AND IT FAILS LATER THAN THE
  BUG IT WAS ADDED FOR.** The offline route→document effect used `asked` to dedupe a read and never
  reset it, so one *cancelled* read poisoned that address for the session: press Back while the read
  resolves, click the same song again, and nothing loads and nothing is said — the exact defect the
  effect existed to remove, reintroduced by its own memory. Its sibling `missing` was never cleared on
  success, so after a backup restore the song loaded and played *underneath* a modal saying it was not
  on this device, whose close button then navigated away from it. Both were written the same hour as
  the fix they broke. A marker means "in flight", and only the closure that set it may clear it.
- **`pushState` does not fire `popstate`, and only a real browser can tell you the rest.** The router
  was tested against an injected `Nav`, which proves intent and cannot prove wiring. A per-file jsdom
  environment settled three things argument could not: a push really does not fire `popstate` (so the
  listener list is not a double-notify), the back button really does, and `history.back()` lands where
  the mark in `history.state` says. It also refuted a review claim of mine — pushing the address you
  are already at is *not* a second history entry, because `goTo` returns early when the URL matches.
- **Whoever owns the gesture owns the navigation; a completion is not a gesture.** A shelf row is a
  `Link`, so a click both navigates and starts an asynchronous read. Having the completion navigate
  too meant a Back press during the read was undone by the read landing. And the reverse rule: a
  gesture that changes the document must navigate — `onPreset` changed it without, so the address
  named the old song and the route effect dutifully reloaded it, reverting every preset.

- **🛑 A CAPTURE-PHASE `stopPropagation()` ON `window` KILLS EVERY REACT HANDLER IN THE APPLICATION,
  INCLUDING THE ONES INSIDE THE COMPONENT THAT ADDED IT.** `Modal` swallowed every key on `window`
  in the capture phase so that `Grid`'s digit painting and `Popover`'s Escape could not act under it.
  Window is the *first* node in the capture path, so the stop flag also suppressed dispatch to
  `document.body`, to the React root container — where React attaches all of its listeners — and to
  the focused input itself. Observed: on the shelf, typing a name and pressing Enter did nothing, and
  Escape ran the modal's own handler and closed the whole list, discarding the draft. The rename
  field's comment said its handlers existed *because* the modal swallows keys; they had been
  unreachable since the day they were written, and nothing about the panel looked broken — text still
  typed (a default action, not a listener) and every button still clicked. The relationship being
  expressed was never "no key may travel", it was "*these* listeners must not act while something is
  on top of them", and it is stated now (`modality.ts`) instead of achieved as a side effect of
  propagation order. The modal's own Escape moved to the **bubble** phase, which is what lets a child
  preempt it with `stopPropagation()` in its own handler — under capture-on-window no child could
  ever get in first.
- **A one-shot `useState` initialiser is not a subscription, and a prop that can change is one.**
  `useLibrary` took its store as `const [store] = useState(() => injected ?? idbStore())`. `App`
  rebuilds that store whenever the credential changes — exactly as the sign-in comments demand — and
  every rebuild after the first was created, passed and dropped. Signed in, a new song was created by
  the anonymous actor and the account's private songs stayed off the shelf; signed **out**, the
  browser went on sending the ended session's secret on every list, read and write. The hook's
  docblock reasons carefully about state-versus-ref and never about *replacement*, which is the axis
  that broke. Same family as the engine-in-a-ref lesson: the value's change was invisible to React
  because the hook deliberately stopped watching it.
- **A flag set before an `await` must be cleared before the staleness guard, not after it.** The
  access panel's `change` did `setBusy(true)`, then `.then(out => { if (stale) return; setBusy(false)
  … })`. A change that completed after the panel had moved to another song returned early and left
  `busy` true for ever — and every control there, *including the refresh button*, is
  `disabled={busy}`, so no gesture could reach a reset. The guard's job is to stop a stale answer
  landing in a new panel; it is not a reason to keep a flag set. `.finally` is where a release
  belongs. `Room.tsx` had this right first, which is what made the difference visible.
- **A gesture that owns a navigation must navigate before it changes the model, not after.**
  `openSong` adopted the document and then pushed — but online, adopting calls `useSong.replace`,
  which reports the switch through `onSwitch`, which is a `goTo(…, 'replace')`. By the time the push
  ran the address was already there and `goTo`'s identical-URL early return fired: **new song** at
  the shelf replaced `/` instead of pushing over it, and Back then skipped the shelf entirely. Only
  the online path was wrong, because offline `onSwitch` is not called — so no headless test could see
  it. Pushing first makes the model's replace a no-op against the URL it wanted anyway.
- **A drag holds indices into a list that can change under it, and only one of two surfaces was
  guarded.** The track grid has `stillTheSame`; the arrangement strip snapshotted `from`, `to` and
  the block midpoints at the press and never re-checked them. Press ctrl+Z mid-drag — a *window*
  listener, live through pointer capture — or let a peer insert a pass, and the release commits a
  delta measured in the old list and applied to the new one. Nothing declines: the occurrence id
  still resolves, so the block simply lands somewhere nobody asked for. A length check is not enough;
  undo produces the same blocks in a different order.
- **Switching the document did not reset the transport's origin, so a new song started mid-chorus.**
  `origin` is which absolute cycle the arrangement's bar 1 sits on, and only the **song** button ever
  set it. Opening another song while the arrangement played kept the previous song's origin, and two
  songs almost never share a length — so the new one was heard from an arbitrary number of cycles in,
  off no gesture, with the strip's sweep agreeing. `origin`'s own docblock names that outcome as the
  semantics it exists to prevent.
- **A completion is not a render, so it must read the document from a live ref.** The offline route
  effect starts an IndexedDB read and adopts the result; `switchTo` saves the *outgoing* song on the
  way out, from the render closure the effect ran in. The grid goes on showing the outgoing song for
  the length of the read with somebody's hands on it, so anything painted in that window was written
  nowhere: the shelf and the mirror both got the pre-read copy, and the pending autosave was
  cancelled by the document changing. `switchTo`'s docblock says it saves immediately *because*
  switching makes the debounce lossy — saving a stale copy reopens the loss it exists to close.
- **An IndexedDB request's `success` is not a commit.** `promise(req)` resolved on `req.onsuccess`,
  which fires before the containing transaction commits — and the transaction can still abort
  afterwards, most plausibly on quota at commit time. So `write` returned `{ok:true}`, the shelf said
  the song was saved, and the row was absent after a reload: the one failure the store exists to
  report, reported as a success. The file's own comment already noted that quota failures arrive on
  the *transaction*, and then read that only from the request's error path. Writers await
  `transaction.oncomplete`; readers do not, because a `readonly` transaction has nothing to lose.
- **A boolean that suppresses a duplicate also discards the only notification a retry will get.**
  `session.rejoin` returned early while `joining`, which is correct for two overlapping joins and
  wrong for a *reconnection*: lose the socket after `join` was emitted, reconnect inside the join
  timeout, and `onOpen` fired into the early return; when the obsolete join finally timed out,
  `connected` was already true, so it read as a refusal and the session went `failed`. A healthy
  socket, a permanently uneditable room, and nothing that would ever try again. The suppression has
  to *remember* what it suppressed.
- **A record indexed by an untrusted string is never a safe read — and the second lookup in the file
  is the one that forgets.** `chronicle`'s `named` resolved control labels with `CONTROLS[k]`, so a
  patch key of `constructor` returned `Object`'s constructor rather than `undefined`, the `?? k`
  fallback never ran, and the history line read "set the volume and function Object() { [native code]
  }". `SAY` in the same file uses `Object.hasOwn` at the identical boundary.
- **A cached failure needs the same reset as a cached error.** `loadGis` cleared its promise cache on
  `onerror` and not on the load-that-exposed-nothing path, so a script that loaded without defining
  `google.accounts.id` left a permanent cached `null`: the button said sign-in could not load until a
  full page reload, through sign-outs and account changes alike. Same one-way latch as the access
  panel's `busy`, one size smaller.
- **A defensive branch whose only output is overwritten two lines later protects nothing.** The
  session's "catch-up for a document this session never had" set `this.error` and returned normally —
  and `rejoin` then ran `status = 'live'; error = null`, so the session reported live with no
  document, permanently uneditable, with a green chip and nothing said. The sibling case four lines
  up throws, precisely so the catch reports it.
- **A list of things to reset when the document changes is a thing you can leave one off; a `key` is
  the same list, and it cannot be.** `switchTo` reset the section, the origin, the preset chip, the
  open panel and the undo stack by hand, under a comment explaining that a swap keeping the previous
  `origin` starts the new song at `(now − origin) mod newTotal` — mid-chorus, off no gesture, with
  the strip's sweep agreeing so it reads as deliberate. Every one of those lines was added after
  somebody hit it. U3 replaced them with `<SongSession key={playing.projectId}>`; the only reset that
  survives as code is `origin`, and it survives *as a seed* — `useState(() => Math.ceil(engine.now()))`
  rather than `useState(0)`, because a fresh mount's zero is the same mid-chorus start by another
  route. ❗The engine has to be **above** the key for this to be affordable: inside it, every song
  swap is an `AudioContext` teardown, a sample-pack refetch and an audible gap.
- **Copy that is true because of where it is reachable from becomes a lie the moment the gate above
  it moves.** "That song is not on this device — songs live on the machine that made them until a
  server is connected" was correct while the effect that raised it was gated on `!collab.enabled`.
  U3 made that effect mode-agnostic (one shape for opening a song, not two), and the sentence
  immediately started explaining local-first storage to somebody looking at a dead link *on a
  server*, where it is both false and unactionable. Nothing failed; the modal renders the same either
  way. The gate was the only thing holding the sentence true, and gates are what get refactored.
- **An address that is a *verb* must `replace`, and the reload guard does not cover the back button.**
  `/new` mints a song on arrival. The plan said `replaceState` and the build reused the shell's
  existing `push`, which guards the reload — `/new` is no longer the address — and leaves `/new` in
  the back stack, so pressing **Back** re-enters it and mints a *second* song. Handed to somebody by
  the one button that means "undo what I just did". Nothing in 2 006 tests could see it: the check
  that found it is a **count of songs on the server**, because after Back the address is
  `/s/<something>` on the broken build too, so a path-only assertion passes. Generalises to any route
  whose rendering has an effect: guard the *stack*, not just the current address, and assert the
  effect rather than the URL.

- **Three filters over one list must be one function, or two call sites will apply them in two
  orders.** `/songs` grew a search box, a device/server toggle and a sort in the same step. Written as
  three `useMemo`s in render order they compose by accident: search the *rows*, then narrow to the
  device view, and the box returns songs that are not in the view it is drawn over — a search that
  looks like it works and hands back a stranger's song under a heading saying these are yours.
  `shownRows(rows, view, seen, query, sort)` is one exported pure function with the order **asserted**
  (`shelf.test.ts`: searching the device view for a song this browser has never opened finds nothing;
  the same search in the server view finds it). Two more that only a test would catch: `Array.sort`
  mutates, and the array here is React state, so sorting it in place reorders the caller's list with no
  re-render to show it; and an **empty** device index must show *everything*, because a brand-new
  browser opening a mailed link has no recorded ids and an empty page there reads as "your songs are
  gone" — while a device index that has ids and matches none of them must stay empty, since that is a
  true statement about a filter rather than an absence of information.

- **A page load is a gesture nobody made, and mounting the editor on every one of them published a
  song per visitor.** Symptom: **43 songs on the production box that nobody had made** — unowned,
  never edited, all named `first beat`, visibility `link`, growing at about the rate of first visits;
  73 more on the dev relay from smoke runs. Nothing looked wrong on screen and nothing was red; they
  were found by looking at the database. `App` *was* the editor, so every boot mounted one; an editor
  mounts a session that joins the room named by the document it holds; on a first-ever boot that
  document is `starterSong()`, a `projectId` nobody has ever written, so the join returned
  `fault: 'missing'` and the adopt effect in `Editor.tsx` did exactly what it exists for — created
  the project and rejoined. **Every part of that chain is correct**, which is why no test object
  to it: the defect is only that the chain starts at a page load. U1/U2 fixed it as a *side effect*
  of making `/` a real page, and a fix nothing records is a fix the next change undoes — so the
  editor's **absence** from the shelf is now asserted (`route.test.ts`, "the editor mounts on the
  song route and nowhere else", derived from the branch order rather than listed) and measured in a
  browser against a server count with the create-button as its control. Generalises: **anything that
  writes on mount turns arriving into authoring.** Ask what a fresh profile leaves behind, and ask it
  of the database rather than of the screen — the screen is where this one was invisible.

- **🛑 A class name is a claim about what a thing *is*, and the wrong one makes the page's subject
  look like chrome.** Symptom, filed by the owner as a verdict on the whole app: *"THIS LOOKS NOTHING
  LIKE PROPER APP DESIGN"*. The name of the song being edited was rendered as
  `<span class="chip chip--song">` — and `.chip` is this editor's spelling for *a small number about
  a track*: `len 8`, `hits 2/8`, `gain 0.80`. So the one piece of text answering "which song am I in"
  was drawn at the smallest rung, in `--ink-dim`, inside a `--panel-lift` pill, in a header that also
  held a room readout, a display name and four verb buttons wearing boxes the same size. Six
  neighbours, one weight, no hierarchy. **Nothing was broken and every rule was individually
  reasonable**, which is why it survived a rewrite of that header and five review rounds: reading the
  markup, `chip--song` looks like a considered variant. **Removing the box was the fix; the size was
  secondary** — a bordered pill is a claim that its contents are a control, and this one was not
  clickable, so two rungs of type would only have made a bigger button that did nothing.
  Generalisation: before styling, ask what the element *is* in the page's hierarchy, not what it
  resembles among its neighbours. Reusing a neighbour's class is how a subject becomes a readout.

- **❗A hover that lifts an inner control highlights less than the object being pointed at.** The
  library's rows put `:hover` on the `<a>` that opens the song, not on the row — but the `⋯` menu
  button and the role note live in the row *outside* that anchor, so pointing at a song drew a
  highlight that stopped halfway across it and left the menu button floating on the page background.
  Combined with rows that had no resting border at all, a shelf holding one song was a line of text
  adrift in a dark page. The fix is two statements the stylesheet had never made: a song is an object
  (it gets a background, a border and a radius) and the object is what responds to the pointer.

- **❗A flexible spacer between two groups makes the relationship between them a property of the
  monitor.** Symptom: the transport bar's ▶/tempo cluster sat at the far left of the screen and
  `undo`/`+ track`/`zen` at the far right, with nothing in between — measured, **537px of nothing**
  on a 1440px window, and it would have been 1650 on a 2560 one. The cause is one line,
  `<span className="spacer" />` with `flex: 1`, which is the standard way to push a group to the
  right and is right only when the container's width means something. Here it did not: the bar was
  stretched to the window while its contents wanted 823px, so the two ends of the toolbar were a
  screen apart and neither aligned with anything. Two separate fixes, and both were needed — the
  bar stopped being window-width (`.deck`), and the spacer became a 1px rule (`.transport__seam`),
  because what is actually between those groups is a **boundary**, not a gap: left of it things
  play and report, right of it things edit and show. Generalises: `flex: 1` on an empty element is
  a claim that the distance is the point. If the distance is not the point, say what is.

- **❗An `overflow: auto` box still widens a `fit-content` ancestor — the scrollbar buys you
  nothing.** Found while making the editor one column as wide as its widest block. The arrangement
  strip is a horizontal scroller by design (`overflow-x: auto`, one fixed `--bar-w` per bar), so it
  looked incapable of affecting anyone's width — but max-content contribution is computed from the
  *content*, scrollbars notwithstanding, and a 40-bar song would therefore have opened the whole
  editor to the full window: every other block stretched to a width nothing on screen had asked for,
  for a song that is long rather than wide. `contain: inline-size` is the tool — the element's
  intrinsic width becomes zero to its parent while its children lay out and scroll unchanged.
  **Controlled by planting forty bars**: contained, the column held at 837px; with `contain: none`
  the same forty bars took it to 1360. Note the asymmetry, which is the design and not an oversight:
  `.grid` is also a scroller and is deliberately *not* contained, because the instrument should set
  the column and the timeline should not.

- **❗Drawing a container to the widest sibling's size is a claim about what is inside it.** Symptom,
  reported by the owner: *"the expanded grid shows grid cells where the track has looped — they look
  like they're empty, when they in fact don't exist. The empty note cells that separate them from
  actual note cells are very faint."* Every row's step column was `--strip`, derived from `--steps`,
  which is the **longest** row's length — so an 8-step track in a loop whose longest track was 32
  was drawn as a card spanning all 32 columns, with cells in the first eight and the beat-rule
  overlay carrying on across the remaining three quarters. Rules crossing panel look like column
  separators, so the tail read as two dozen empty cells; the only thing distinguishing a real empty
  cell from an absent one was a border two shades apart, at 1× invisible. **The choice worth noting
  is what got fixed**: raising the contrast of the empty cells was the obvious move and would have
  made the falsehood easier to read rather than removing it. The row now derives `--strip` from its
  own length and stops there — an absent cell has no panel under it, which no amount of shading can
  imitate. Vertical register survives because it never depended on equal widths: every row starts at
  `--rules-x` and a cell is `--pitch` wide, so column *n* is at the same x on every row that has one.
  **The trap in the fix**: a custom property inherits its *computed* value, so `--strip`'s
  `var(--steps)` resolves in `.grid`, where it is declared — writing `--steps` on a row changes
  nothing unless the row also re-declares `--strip`. Guarded, with the control run: deleting that
  one line fails `css.test.ts` and is otherwise completely silent.

- **🛑 A click activated from the keyboard carries `clientX = clientY = 0`, so every panel in this
  editor opened in the top-left corner of the window for anyone pressing Enter.** `anchorAt(e)`
  returned the pointer position verbatim, and fifteen call sites used it: bpm, grid, key and preset,
  both sound browsers, and a row's length, density, sound, cell and `⋯`. Nothing errors — the panel
  opens, it is populated, every control works. It is simply a screen away from the thing that opened
  it, which reads as the app having lost its place. **`SignIn` found this in a real browser and fixed
  it for its own button**, which is the part worth remembering: a defect in a shared helper was
  patched at one call site, the docblock recorded it beautifully, and the other fifteen callers kept
  the bug for as long as nobody pressed Enter on them. When a fix has to explain the helper's
  behaviour, the fix belongs in the helper. Found by a survey script that opens every panel with
  `.click()` — which produces exactly the coordinates a keyboard does, so the probe was the reproduction.
  **The near-miss in the fix**: `detail === 0` is the obvious test for "no pointer" and is wrong here,
  because a `contextmenu` event also reports `detail === 0` while carrying real coordinates — and
  right-click *is* this popover's primary gesture, so that test would have moved every right-click
  panel onto the element it was opened from. The test is on the coordinates.

- **❗A wrap that fires in the common case is not a backstop, it is the layout — and nobody chose
  it.** `.pop__control` is a flex row with `flex-wrap: wrap`, documented as the last resort for
  anything that legitimately cannot shrink. Measured in the track panel: **five of its six two-part
  fields were wrapping**, because `flex: 1 1 auto` on a range input asks for the browser's natural
  width (~129px in Chrome, a number this stylesheet never chose) and that plus a 61px readout does
  not fit a 172px cell. So `room`, `delay`, `resonance`, `envelope` and `attack` drew as slider-then-
  value-below while `gain`, in the full-width row, drew as label-slider-value — the same field in two
  shapes in one panel, and `align-items: center` then hung each wrapped label *between* its own two
  lines, aligned with neither. `flex: 1 1 0` makes the slider ask for nothing and take what is left,
  which is what `gain` was already doing; a `min-width` floor keeps the wrap available for the case
  it was written for. **Then the fix uncovered the next fault**: with the control back on the label's
  line, `resonance` (70px) and `envelope` (62px) were shown to be overflowing a 51px label track and
  colliding with it — invisible for as long as those two rows wrapped, because the control had been
  on the line below. A layout fault can hide behind another one, so re-measure after fixing the first.

- **❗A select cannot give up width the way a slider can, because in a select the words *are* the
  value.** The last field wrapping in the track panel after the `flex: 1 1 0` fix above was `nudge`,
  and the same remedy would have made it worse: its `<select>` needs ~150px for `on the grid`, the
  readout floors at 61, and the control cell is 153 — so basis-`0` would have clipped the option text
  to `on the gr…`, which is not a narrower control but an unreadable one. Nor is it a wrap that can
  be argued for: **flex decides wrapping from the items' hypothetical sizes, before shrinking is ever
  attempted**, so `flex: 1 1 auto` on a control whose natural width is already the whole cell drops
  the second box to a new line without either box getting narrower. What actually did not fit was the
  *information*: the readout said `+0.0833` — `row.shift` in cycles — beside a select that already
  said `1/3 step`, and `offered` is built to always contain the current value with a 2-decimal
  fallback, so the select can never be blank and never rounds silently. The second box was the same
  fact in a unit nothing else in the panel uses. **Before making a two-part control fit, check that
  it is two parts**; here the cheapest 39px came from deleting the redundant one.

- **❗The same measure with the opposite anchor, because a layout policy lived in two selectors.**
  `/songs` and `/about` were both `min(72rem, 100%)` wide, and one was `margin: 0` and the other
  `margin: 0 auto` — so on a 1440px window the shelf's content began at x=32 with the brand and the
  about page's began at x=136, and walking between two pages of one app moved every left edge by a
  hundred pixels. The shelf's own docblock had already argued this out (*"Left, not centred, and it
  is the same left as the brand… one margin for every surface is most of what 'one design' means"*)
  and the fix could not reach About, because About is a `Modal` and the two containers share no
  selector — the rule was a *comment* in one place and an unrelated declaration in the other. A
  distance that must be identical on every surface is a **named token** (`--gutter`), not an
  expression copied into whichever rules happen to need it; the copy is what makes the second
  surface's disagreement invisible to the person fixing the first.

- **❗A border is drawn on the padding edge, so indenting with padding moves the text and leaves the
  rule behind.** First spelling of that fix was `width: min(calc(72rem + 2 * var(--gutter)), 100%)`
  with `padding-inline: var(--gutter)`, which put the text at exactly x=32 as intended — and ran
  `.modal__title`'s `border-bottom` from **x=0**, so the page's own heading rule started at the window
  edge while the words it underlined started 32px in. The box has to *be* the content box for its
  border to agree with its text: `width: min(72rem, calc(100% - 2 * var(--gutter)))` with
  `margin-inline: var(--gutter) auto`. Same left edge either way, and only one of them draws the same
  page. Measuring `getBoundingClientRect().left` cannot tell these apart — it reported 0 and 32 for
  two layouts that render the text identically — so the check is a screenshot, not a number.

- **❗A lid that becomes a page brings its own identity with it, and then there are two.** About and
  How each opened with a `.modal__brand` band: the mark and `cimbaloop` at `--t-2xl`, centred. That
  was right while they were modals *over* the editor, covering the header — the band was then the
  only thing on screen saying whose app this was. Once they became routes drawn **under** `.top__bar`
  the header's own wordmark was already there, 100px higher, at a smaller size, on a different left
  edge: one screen, two wordmarks, disagreeing about where the page starts. Nothing in the CSS or the
  markup changed on the day this became wrong — **the surrounding chrome did**, which is why a
  component's self-identification is worth re-reading every time its container changes. The rung it
  was the only user of (`--t-2xl`) went with it: a type scale keeps a size nothing is set in only if
  nobody minds the ladder being decorative.

- **❗A mark is only information once its absence is also information.** Reported as *"there's no
  indication what page you're on when you're on about or how it works"* — the nav drew three
  identical links on every route and marked none, so on the two pages where it is the *only*
  navigation, the word you had just pressed looked exactly like the two you had not. Marking those
  two fixed the complaint and immediately produced the follow-up: *"once we have that, we should have
  one for the loop editor, otherwise that becomes confusing too."* **A nav where some surfaces light
  up and some never do does not read as "this one isn't listed", it reads as *nowhere***, so the
  half-fix was worse on the editor and the shelf than no fix had been. The nav stopped being a list
  of site pages (`about · how it works · privacy`) and became the list of *places*
  (`songs · loop editor · about · how it works · privacy`), which is a different component with the
  same markup. Two rules fell out: `loop editor` is **absent** rather than disabled when no song is
  open, because there is no such address and a dead entry in a nav whose whole job is saying where
  you are would be its one lie; and the entry links with `replace`, since it is only ever drawn on
  the page it points at and a push would stack a duplicate history entry.

- **❗The visible mark and the announced one are one statement to two audiences, and they drift.**
  `.top__link--here` is what a sighted person reads; `aria-current="page"` is what a screen reader
  announces. Neither substitutes for the other and nothing makes them agree — so they are set by one
  expression that returns both, and the smoke asserts **they are on the same entry**, not merely that
  each exists. The control proves it matters: deleting `aria-current` from `Link` alone left every
  screenshot identical and every one of the four route checks failed. The other half of that gate is
  `a typo`, which is not a place and where **nothing** may be marked — without it, a nav that lit
  `songs` unconditionally would pass every other line.

- **❗Ctrl-click and right-click are one gesture, and this app disagreed with itself about that on
  three neighbouring controls.** Reported as *"is there a reason to distinguish between ctrl-click
  and right click? some thing I assumed would work the same didn't"*, and there was no reason —
  only three handlers written at different times. Measured before the fix: a **grid cell** answered
  right-click (the step panel) and ignored ctrl-click (it painted); a track's **mute** answered
  ctrl-click (solo) and ignored right-click (the browser's own menu); a **roll lane** answered
  right-click (the chord menu) and ignored ctrl-click (it placed a note). The two gestures diverged
  in *opposite directions* on controls an inch apart, which is worse than either being unimplemented:
  whatever you learn on one control is wrong on the next, so there is nothing to learn. **The
  generalisation is that a modifier is not a feature of a control, it is a habit of a hand** — it has
  to mean the same thing everywhere it means anything, and the place to decide that is once, not per
  handler. The platform half cannot be tried locally and is the reason this is not merely tidiness:
  **on macOS ctrl-click *is* the system right-click**, so the browser dispatches `contextmenu` and
  suppresses the `click` — the mute button's ctrl-click-to-solo, advertised in that button's own
  tooltip, reached nothing at all on a Mac, while the cell's ctrl-click already opened the panel
  there and did nothing of the sort on Windows. Answering both events on all three is the only
  spelling that means one thing on both platforms. `modifiers.test.ts` is the guard, and because
  nothing under vitest renders the editor it is a source scan — so every assertion names the anchor
  it read, asserts the anchor was found, and asserts the ctrl branch sits **before** the branch it
  would otherwise be shadowed by. Its negative control (strip the three gestures) fails exactly three
  of seven.

- **❗A confirmation that fires when nothing is at stake stops being information** — the same rule as
  the nav mark two entries up, arriving from the other side. This app's standing position is that
  there are no confirmations (`Library.tsx`): everything is undoable, so a dialog for a reversible
  act is an interruption pretending to be a safeguard, and the one exception is a delete, which has
  nothing behind it. Shrinking a track was asked to become the second, and it is undoable — so what
  earns it is not the verb but the *loss*: it is the only edit in the grid whose damage is **unbounded
  and off-screen**, since 32 → 4 destroys twenty-eight steps in one press and the steps it destroys
  are the ones you can no longer look at. The consequence is that the question is asked from the
  **content**, never from the gesture: `wouldLose` counts the steps past the new end that are lit *or*
  carry an override, and 16 → 8 on a row whose second half is rests applies in silence. It counts
  against the **clamped** length that `setLength` will really use, not the number that was pressed, or
  a `0` would promise "drops 12" and perform "drops 15". And it is inline rather than a
  `window.confirm` for the reason the delete is: a native dialog blocks the thread the scheduler
  wakes on, so agreeing to it would drop ticks and stop the music.

- **❗Removing a thing from the screen removed the only place a gesture had to land, and the gesture
  was one somebody wanted.** A row shorter than the loop used to be drawn as a card stretching across
  every column of the widest row, with beat rules running over the empty three quarters — reported as
  *"grid cells where the track has looped: they look like they're empty, when they in fact don't
  exist"*, and the fix was to end each card where its music ends. Right about the resting state, and
  it left a second question underneath: *"what does it mean if a user clicks in a dead cell area?
  What do they want to happen?"* The area is not dead. A short row is a **polymeter**, so it has come
  round and is sounding out there; the reason it looked like nothing is that it *is* nothing to
  React, not that nothing is happening. **So the click means "make the track that long", and the edit
  that grants it is a tiling, not a resize** — `repeatRow` to `ceil((i + 1) / len)` copies leaves the
  pass you are listening to bit-identical, where `setLength` would pad with rests and silence the
  very thing you clicked on. The shape that lets both answers be true at once is **hover**: the
  ghosts are `opacity: 0` and out of flow, absolute against `.cells`, so at rest the card is still
  exactly its own music and no footprint changed — the rule `.row__flash` follows, for the same
  reason. Two further consequences worth having in advance. **A control offered for an edit the model
  will decline is a button that does nothing**, so the ghost count is bounded by the largest whole
  tiling under `MAX_LENGTH` rather than by the grid (a 40-step row offers *none*, because ×2 is 80),
  and `tileReach`/`tileTimes` are one arithmetic that `model.test.ts` holds together — the grid counts
  with one and labels with the other, and nothing else in this repo would notice them drifting.
  **And a per-column affordance is a per-column tab stop**: a four-step row inside a 32-step loop
  would have added twenty-eight of them between two tracks, so the ghosts are `tabIndex={-1}` and the
  `len` panel, which already has ×2 and ×3, stays the keyboard route to the same edit.

- **❗A column is a promise that what is in it is a peer of what is beside it**, and the track panel
  drew three columns of which the last held **one control**. It got there by over-correcting a real
  report. The low-pass and the high-pass have a `shape`, a `range` and a `rate` each, spelled
  identically, and the low-pass additionally owns `resonance`, `envelope` and `attack` — so a flat
  list reads `lpf … resonance envelope attack hpf …` and puts three of the low-pass's controls
  *between* the two filters, where they look like they might belong to either. The fix was to give
  the high-pass its own column, which does say whose `shape` is whose, and also says that the
  high-pass is a third of this panel. It is a fifteenth of it: six fields, four fields, **one** — so
  the reader's question moved from *"whose resonance is this"* to *"what is missing from that
  column"*, and 85% of the panel's bottom-right corner was empty air answering it. **The report
  needed a boundary and was given a container.** `.pop__group` — a word, added later, for the case
  where `auto-fit` stacks the columns and position stops meaning anything — was already the
  right-sized answer, so both filters now share one column with `high-pass` written between them.
  Measured: the two columns went 231px wide and 187 vs 53 tall, to **354px wide and 187 vs 202** —
  balanced, and every slider inside them grew by half. The corollary is small and worth having:
  **a heading that follows a field needs more room above it than a field does**, or an evenly-spaced
  column makes the heading read as one more row in the list rather than as the start of the next
  group; `.pop__col > * + .pop__group` and not `.pop__group`, because the first heading in a column
  sits against the column's top edge and an indent there is the panel's padding stated twice.

- **❗A dialog mitigates an accident; not being a control prevents it.** The columns past a short
  row's end were made clickable — click one and the track tiled to cover it — and that lasted a day.
  Reported as *"REALLY easy to click by mistake and hard to fix"*, which is exactly right and is not
  an argument for a confirmation: the region **looks like empty space**, so a press there carries no
  intent for a dialog to confirm, and the dialog would be answered by the same reflex that produced
  the stray click. Doubling a track also costs two undos to reverse and is easy not to notice. The
  answer was to take the pointer away entirely — `pointer-events: none`, no `onClick` — and move the
  gesture onto a **deliberate** target: a grab handle on the row's last cell, which is the same
  gesture `roll__grip` already provides one level down for a note's length. **A gesture's safety is a
  property of how hard it is to start, not of what it asks once started.** What the ghosts became is
  the drag's *preview*: on a whole multiple they carry the notes the repeat will place, off one they
  are empty — so "do we copy the notes?" is answered on screen instead of asked on release, which
  matters because growing loses nothing and a question with nothing at stake is the one that trains
  the hand to dismiss `wouldLose`'s question, which is about real loss.

- **❗The drag shows what the panel has to ask, and that is why the same edit can owe a confirmation
  in one control and none in another.** The anchor was floored at the row's own length on the
  argument that shrinking is unbounded off-screen loss and owes `wouldLose`'s question. Asked for as
  *"trying to shorten should graphically warn what will be overwritten"*, and the request exposed
  what the floor had missed: the panel owes a question because **pressing `8` in a list of numbers
  tells you nothing about what is in steps 9 to 32** — and it covers those steps while asking. A drag
  has them under the pointer for as long as it is held. So the doomed steps are struck through live
  (`cell--doomed`, and `cell--losing` where `on || isCustom` — `wouldLose`'s own test, so the boxes
  marked and the number counted are one set), and release commits with nothing further asked. Two
  things this got wrong first. **The warning must be louder than its neighbours**: the losing cells
  were dimmed along with the empty ones, which made the one box carrying the warning the quietest
  thing in the row. And **the rules lost the cascade in silence** — `.cell--losing` is a single-class
  selector like `.cell--on`, so source order alone decided, and written above `.cell` it rendered as
  an ordinary lit cell with a hairline over it. Both rules present, both matching, declarations
  overruled, nothing to see.

- **❗A promise nothing released must be abandoned, not applied — and the keyboard is what proves
  which.** The length anchor commits on `pointerup`, and that was wired into the grid's shared `stop`
  handler, which runs on *any* release anywhere in the grid. Invisible while the only way to hold a
  pending length was to keep the mouse button down. Then the arrow keys became a real analogue of the
  drag — moving the promise rather than committing it, so a keystroke could not destroy steps without
  showing them first — and a pending length could outlive the press that made it. **A click on an
  unrelated cell then committed it**, and the anchor never even blurred, because a cell's
  `pointerdown` calls `preventDefault`. Two rules fell out. A shared release handler should **cancel**
  what it did not start; the control that owns a gesture is the only thing entitled to commit it. And
  a release arrives **more than once** — `pointerup` at the captured target, the same event bubbling
  to the grid, then `lostpointercapture` — all in one batch reading the same stale state, which
  committed `×2` twice and turned an 8-step row released at 16 into 32. The commit reads and clears a
  ref, so it is idempotent however many routes call it. Related: **capture is not optional here.**
  Driving the drag off `pointerenter` on the boxes it passes over — the pattern the note resize uses —
  ended the gesture at column 14, because the runway is wider than the grid's visible box and
  crossing out of it fired the grid's `onPointerLeave`.

- **❗The shelf heading said songs nobody owns can be "opened, changed and deleted", and the
  matrix refuses two thirds of that.** `Library.tsx`'s *Everyone's* hint had carried the sentence
  since the headings shipped, and it is wrong in both directions of the group it labels:
  `visitor.delete` is `false`, and a `custodian` may delete only while the song is still *unedited*.
  Nothing behavioural could see it — the buttons were always drawn from the server's `can`, so the
  app refused correctly while the heading above it promised otherwise. The mechanism is that the
  heading covers **more than one role** (`custodian`, `visitor`, and any row whose role has not
  arrived yet), so *no* sentence stating what those rows may do can be true of all of them. The
  generalisation: **copy is a second copy of the permission matrix, and it rots exactly like the
  first one.** `Access.tsx` has a source scan forbidding a client matrix; the surface that had no
  scan is where the second copy actually was. Prose about permissions must either name the one role
  it is talking about or send the reader to the thing that asks the server.

- **❗A fixed sentence next to a control that varies is a lie for every value but one.** The
  invitation panel offers one, five or thirty seats, and the note under the freshly minted link read
  *"Whoever opens it gets the role you chose, and then the link is used up"* — a string constant, so
  the classroom option that the select's own comment calls *the whole point* was described as
  single-use. The code is shown **once**, so that sentence is read at the only moment it can be, by
  the person who has to decide whether to send one link or thirty. The invitation itself was correct
  throughout; `invites.ts` took `max_uses` up to 200 and the roster counted uses properly. The
  generalisation is a smell worth grepping for: **a `note`/`title`/`hint` that is a literal, sitting
  beside a `<select>` or a prop that changes it, is a defect until shown otherwise.** The fix is also
  the test strategy — the sentence became an exported pure function (`freshNote`), because every
  vitest file here runs with no DOM and a sentence built inside a `return` is one nothing can check.
  `groupShelf` is exported for the same reason and after the same class of defect.

- **❗"I don't see where to rename the song" — and the rename had shipped, worked, and was covered
  by tests.** `song.update` carries a `name`, the song panel's first field *is* that name, and
  `song.test.ts` pinned both the command and the 60-character cap. The only thing on screen pointing
  at any of it was a `title` attribute on the name itself: *"The song you are editing. Rename it in
  the bpm panel."* Two failures in one sentence. **A tooltip is not an affordance** — it is a reward
  for hovering over something that gives no reason to hover, and the element it sat on was a `<span>`
  deliberately stripped of its box so it would stop looking like a button. And **the panel is not
  called the bpm panel**: `bpm` is the label on one of the four chips that open it, so the tooltip
  named the door by the sticker on it. Reported by the owner mid-signoff, having been told to click
  `bpm` to name a song, which he called bizarre. The generalisation is round 6's lesson one layer up:
  round 6 found controls that render, look right and *do nothing*; **this is a control that renders,
  works, and cannot be found — which for the person using it is the same outcome**, and it is worse
  to diagnose because every test is green and the feature genuinely exists. The smell: a verb that
  exists in the model, has a field in some panel, and has **no element anywhere whose visible
  appearance is that verb**. The fix is a pen beside the title opening the same panel — a *second
  door, not a second panel*, which is what keeps `download` behind it reachable when the pen
  declines. ❗Two smaller things fell out of the same look: the stylesheet had claimed *"the full
  name is in the `title`"* since `.top__song` was written, and it was not — the attribute held that
  sentence instead, so a name past 18rem was truncated with no way to read the rest; and the panel's
  name field had no `disabled` state, so a held session could be typed into and the command silently
  refused.

- **🛑 A popover opened from the header rendered behind the room strip, and no z-index was wrong.**
  `.pop` was `11`; `.top__bar` was `21`, `.roombar` `20`, `.error` `22`. Every one of those was
  chosen correctly **against the one neighbour that prompted it** — the error banner needed to beat
  the top bar, which needed to beat a page scrim — and `.pop`'s `11` was picked years earlier against
  a grid whose top rung is `3`. The two groups had never been compared with each other, and did not
  need to be: every control that opened a popover lived *below* the header, so the panel dropped away
  from the chrome and the ordering never showed. **The bug was latent until a trigger appeared in the
  header**, which the rename pen is, and it was equally latent under any popover the room strip might
  ever grow. The generalisation is the `--s-*` rule in a third dimension: **a value that several
  surfaces must agree about is a named rung, never a number chosen per rule** — because a number
  chosen per rule encodes a comparison against *one* neighbour, and stacking is a total order over
  all of them. Now `--z-chrome` / `--z-pop` / `--z-modal` / `--z-error`, declared together with the
  order argued once, ten apart so a rule may sit one above its rung (`.top__bar` over `.roombar`,
  `.pop` over `.pop__scrim`) without entering the next. `css.test.ts` pins the order, pins that no
  offset reaches the rung above, and pins that **no rule above the grid writes its own number**. ❗The
  giveaway that this was a documentation problem too: `.error`'s docblock described the stack from
  the inside — *"scrim 20, top bar 21, the thing that says what went wrong 22"* — a three-element
  stack that had four elements in it.

- **❗"Where should it say I'm the owner? It doesn't say I'm not."** The access panel's whole purpose
  is answering *what am I on this song*, the server had the answer right (`owner_id` was the caller's
  named account), and `whatYouAre(state.role)` was rendering it. Two things hid it. It was drawn as
  `--t-sm` full-width prose immediately below `.lib__where`, which is `--t-sm` full-width prose one
  ink shade dimmer — **the caveat came first and the answer read as its second paragraph**. And none
  of the sentences **contains the name of the role it is about**: an owner is told *"You own this
  song"*, a visitor *"You are here because you have the link"*. Somebody checking a permission is
  scanning for a **word**, not reading prose, so the scan finds nothing. The generalisation, and it
  is the sharp half of what was reported: **an answer nobody can find is indistinguishable from a
  missing answer** — he could not tell the panel from one that had failed to load. Related to *a
  readout that is the only copy of a fact is legible*, but not the same rule: that one is about ink
  and size, this one is about the fact having **no token to scan for at all**. The fix is the role
  in the server's own word (`owner`, `custodian`, `visitor` — the vocabulary `access.ts` uses and
  `GLOSSARY.md` defines; translating it here would be the panel's second copy of the matrix),
  lit, set as a label beside the sentence rather than inside it. The guard that matters is the
  control: it asserts that **no sentence names its own role**, so if one ever starts to, the label
  becomes a decision to re-take rather than a silent duplicate.

- **❗A segmented control drew the option you are already on as if it were refused, and a gate script
  named a button that does not exist.** Two findings from one press, both about the same thing: a
  word or a pixel standing for two different facts. (1) `GATES.md` §1 said *"set the song to
  private"*; the panel's buttons are **anyone with the link** and **only people I have named**, and
  the word *private* is deliberately on neither — naming both states rather than offering a checkbox
  is the decision, and a document that paraphrases them undoes it. Same defect as the rename tooltip
  citing *"the bpm panel"*, in a procedure instead of a `title`: **a script that names a control by a
  word not on the screen is a script nobody can follow**, and it had sat unrun for eleven days.
  (2) Both arms take `disabled` for two unrelated reasons — *this is already what the song is*, and
  *you may not change this at all* — and `.toggle:disabled` drew both at 35% opacity, so the lit,
  selected option came out faded. Reported as *"'anyone with the link' (disabled)"* by somebody
  hunting for the control that was already pressed. The generalisation: **`disabled` is a
  mechanism, not a meaning**; when one attribute carries "already so" and "not for you", the drawing
  has to split even though the behaviour does not. ❗The tempting fix, `.toggle--on:disabled`, is
  wrong and the test says why: a `visitor` on a link song sees `--on` on a button they genuinely may
  not use, and *that* one must keep looking declined. The class goes on only when the decline is
  "already so" (`toggle--settled`, gated on `why === null`).

- **🛑 The share panel promised "there is no password on it" about a song that had just been made
  private.** `ShareLinks` rendered two fixed sentences — *"Anyone with this link can open this song
  and change the music. There is no password on it."* and *"They get their own song."* — and took
  only a `projectId`. It had never been told what it was describing, so on a `private` song the first
  one states the exact opposite of what the button two rows below it does. Found by the owner opening
  the panel on the **invited** account and asking whether those links should be there at all. They
  should: the address is not a permission, it is in the location bar of everybody already in the
  room, and hiding it from an editor protects nothing while removing the ordinary way to say "open
  this with me". What was wrong was the promise. Third instance of one shape in a single sitting
  (shelf heading, invitation note, this): **a literal sentence beside a control that changes what the
  sentence is about** — and what this one adds is that *the control need not be adjacent*. The
  invitation note sat next to its `<select>`; this one is two rows and one component away from the
  toggle that falsifies it, which is why the existing grep-able smell did not find it. Widen it: **a
  `note`/`hint`/`title` that is a literal is a defect whenever anything on the same panel can change
  what it asserts.**

- **🛑 I took a class name that was already taken, and both surfaces silently changed.** Adding a lit
  badge for the caller's role, `.acc__role` was the obvious name — and it already existed, as the
  styling for the invite panel's four `<select>`s, of which exactly one is a role (the other three
  copied the class from it, which is the ordinary way a name stops describing what wears it). The new
  block landed *above* the old one, so the dropdowns picked up `text-transform: uppercase` and
  `letter-spacing`, which only the new rule sets, while the badge lost its colour and mono font to
  the old rule, which is later and wins. Two surfaces wrong, nothing thrown, and the whole suite
  green — the class-exists scan asks only whether a name is *present*. Same failure as `--head`
  meaning both a colour and a column width, one layer up: **a name that means two things, resolved by
  source order**. ❗The guard is a **pinned list of the sixteen classes deliberately declared twice**,
  not a ban — a base rule plus a later refinement is normal and readable here. What is worth catching
  is the seventeenth, and specifically the case above: a name somebody believed they were inventing.
  ❗The other half of the fix is that the four pickers are `.acc__pick` now, because three of them
  were never roles.

- **🛑 "There is no song here" stayed on screen after the sign-in that would have opened it.** Running
  R4's gate: signed out on a song you have an editor grant to, the page correctly says the song does
  not exist — a private song answers a stranger with 404 rather than 403, on purpose, because a 403
  would confirm it exists. Sign back in, and the refusal is still there until you reload. The read
  that answers the question was keyed on `[route, playing]`, and a credential is neither, so **the
  one gesture whose entire purpose is to change the answer could not cause the question to be asked
  again.** `account.actor` — the counter `useAccount` ticks exactly when the credential changes, and
  already the dependency of `useAccess`, `useInvites` and `useChronicle` — makes it a fourth reader
  of the same fact; it was the only one not watching. The generalisation is not about React:
  **an answer from an authorising server is about a *pair*, this address and this credential, and it
  has to be re-earned whenever either half moves.** What makes this class dangerous is that the
  refusal is *designed* to be indistinguishable from a deleted song, so a stale one cannot be
  recognised as stale by the person reading it — it is `GATES.md`'s "silent middle", arriving in the
  page whose job is to report the middle. The owner hit it mid-gate and asked *"maybe that's to be
  expected?"*, which is the shape of the failure: it teaches the reader to doubt the app rather than
  the message. ❗Deliberately *not* symmetrical — the effect still returns early when the song is
  already open, so signing out does not snatch away a document you are holding.

- **🛑 A CHILD'S EFFECTS RUN BEFORE ITS PARENT'S, so a store the parent swaps in an effect is one
  commit late for the whole tree below it.** Immediately after fixing the entry above — making
  `account.actor` a dependency of the acquire effect so signing in re-asks whether the song is there
  — the refusal *still* did not clear, and the console showed why: a second `GET
  /api/projects/…` was made, and answered **404 again**. `App` rebuilds the HTTP store on
  `account.actor`, correctly; `useLibrary` adopted the new one in a `useEffect`. React commits
  bottom-up, so on the very render where identity changes, every effect below `App` fires against the
  store that is *being replaced* — including the one whose entire reason for firing is that identity
  changed. It sent the ended session's secret, the server refused it exactly as designed, and nothing
  re-ran it afterwards because by the time the new store landed no dependency had moved. ❗The fix is
  to adopt the prop **during render** — `if (injected !== undefined && store !== injected)
  setStore(injected)` — which is React's documented way to derive state from a prop and re-renders
  before the children are committed, so the stale store is never visible to anybody. ❗**What makes
  this worth a full entry is that it is invisible to every tool in this repo.** The suite passed
  before and after; the code is the same shape either way, and only the *commit it runs in* differs.
  A source scan can see that `setStore` is called and can never see when. It is the second bug in
  this file's history where a correct-looking fix moved the failure one layer down rather than
  removing it — and the pattern to carry forward is: **when a fix does not work, check whether the
  thing it depends on is itself delivered late.** `adopt.dom.test.ts` is the first hook in this repo
  mounted with `createRoot` for real, and it exists because that ordering is a fact about React, not
  about us — its control puts the `useEffect` back and reads `['before', 'before']`.

- **🛑 A claim held in state can be earned and never un-earned.** Third failure in one sitting behind
  the same sentence: *"there is no song here"* stayed on screen after signing in, while the socket
  re-authenticated and the grid took edits again. `missing` is set by the acquire effect and cleared
  by it — and the effect returns early, *before* the clear, whenever the routed song is already in
  hand. So every path that skipped the read also skipped the retraction. Reported as *"logging in
  doesn't help — message still shows, though it becomes editable, so that part is working"*, which
  is the worst reading position an app can put somebody in: two surfaces disagreeing about the same
  fact, with nothing to say which one is stale. ❗The fix is not another `setMissing(null)` at each
  early return — that is a list of places to remember, which this file already has a standing rule
  against. **The state records that a read once came back empty; the *claim* is derived**, and
  `playing` holding this address contradicts it directly. A derived claim cannot fall out of step
  with the thing it is derived from.

- **🛑 `page` is not a style, and using it for a refusal left a live editor clickable underneath.**
  `Modal`'s `page` prop means *a place, not an interruption*, and it turns off three things at once:
  click-away, `aria-modal`, and — since the rung split below — a scrim above the chrome. All three
  are right for the shelf, which is somewhere you navigated to. All three are wrong for "there is no
  song here" drawn over a session, where the transport, the sections and the grid went on taking
  clicks through a message saying the song they belong to does not exist. ❗And the stakes are not
  cosmetic: the editor behind is playing and **autosaving song A while the address names the missing
  song B**, which is the exact disagreement the page was built to *notice*. An edit made through the
  gap is written down. `page={playing === null}` — a place when there is nothing behind it, an
  interruption when there is. Reported as *"the sections and the upper play button bar appear
  editable — they should be locked down too."*

- **🛑 THE RUNG A SURFACE SITS ON IS DECIDED BY ITS MODIFIER, NOT BY THE CLASS IT SHARES — and I
  broke this with the ladder that exists to prevent it.** `.modal__scrim` and `.modal__scrim--page`
  are one base class and two entirely different surfaces: a dialog that interrupts, and a full-bleed
  route that does not. Naming the rungs replaced the page variant's old `z-index: 20` with the
  dialog's `--z-modal` at 40, so a navigated-to page began painting its opaque `--ground` over the
  header at 21 — while the rule immediately below went on explaining, in prose, that `.top__bar` is
  lifted *above* this scrim. That sentence had quietly stopped being true. ❗Nothing failed, and
  nothing could: it is one surface covering another, and the ladder's tests compared rungs to each
  other rather than surfaces to rungs. There are five rungs now, `--z-page` below `--z-chrome`, and
  the test asserts the **relationship** — a page under the chrome, a dialog over it — rather than
  only that the numbers ascend. The generalisation is the uncomfortable one: **a refactor that gives
  a shared thing a name will hand that name to every user of the shared thing, including the ones
  that were only sharing an implementation.**

- **🛑 "YOU MAY NOT EDIT THIS" WAS NEVER EXPRESSED ONCE, so most of the editor never heard it.** The
  symptom took four rounds to pin down and the owner's summary of it is the entry: *"what the heck
  is so hard about this seemingly simple thing?"* Nothing, once the mechanism is visible — and the
  mechanism was that there was **no gate**, only a habit. `canEdit` reached exactly three things: a
  CSS class on the shell, one `disabled` on one input in the song panel, and the rename pen. The
  refusal itself was a **descendant selector**, `.shell--held .grid, .shell--held .sections`, so
  every control's participation depended on where it happened to sit in the DOM and on somebody
  having remembered it. Ten writing controls had not been: `+ section`, `duplicate`, `repeat this
  pass`, the section name, the bar count, the tempo slider, the grid size, both halves of the key,
  the preset picker, and `+ track` one panel deeper. ❗The general shape is the one this file keeps
  recording in other dimensions — **a rule that must hold across many surfaces has to be a named
  thing those surfaces ask for, never a property of where they are drawn.** It is `--s-*` for
  spacing and the `--z-*` ladder for stacking, arriving a third time for *permission*, which is the
  one of the three where being wrong is not cosmetic.

- **🛑 A gate written as a descendant selector named a class the markup does not have, and the
  editor still looked refused.** `.shell--held .sections` — the section strip's root is `.arr`;
  `sections` is what the *model* calls the list (`song.sections`), so the rule had been written from
  the field name. The grid greyed and stopped taking clicks exactly as designed, and that is what hid
  it: the screen plainly looked held. ❗**`css.test.ts` runs markup → stylesheet and this is the
  other direction.** Every class the TSX renders must have a rule; a *rule* naming a class nothing
  renders was invisible. Usually that direction is only dead weight — but when the rule is a gate,
  dead means **ungated**, and the scan for it now covers exactly the rules that set
  `pointer-events: none`, with the original selector as its executed control. ❗Found by measuring,
  not reading: a script that adds `shell--held` in a real browser and asks `elementFromPoint` which
  controls are still hit-testable. It named twenty-two, and reading the stylesheet had named none.

- **🛑 `pointer-events: none` is not a lock — it is a lock for the mouse only.** The tab order is
  untouched, so every "held" control was still reachable with Tab and still fired on Enter. Same
  family as *a keyboard click has no coordinates*, from the other side: there, a gesture the code did
  not expect; here, a gesture the *refusal* did not cover. `inert` on the region is the primitive
  that means what the stylesheet was trying to say — out of hit testing, out of the tab order, out of
  the accessibility tree — and it is one attribute rather than a `disabled` per control, which
  matters because the per-control list is exactly the thing that had already rotted.

- **🛑 There was no error boundary anywhere, so a crash reported a component name and nothing else.**
  The whole of what a real failure produced was *"An error occurred in the `<SongSession>`
  component. Consider adding an error boundary…"* — React telling us, correctly, what was missing.
  Without one it unmounts the tree, so the screen goes blank or freezes on the last painted frame and
  the actual exception is a `console.error` several lines above whatever anybody thought to copy,
  interleaved with Vite's client and Google's. `Boundary.tsx` is a **diagnostic, not a recovery**: it
  does not retry, because a component that threw mid-render has left the tree in a state nothing here
  should guess at and P1 is already lost. What it owes is that the failure be legible — the message,
  the component stack, on screen and re-logged under one grep-able `[cimbaloop] crash` prefix.

- **🛑 The one control that could replace the whole song stayed live while editing was refused, and
  it survived two audits *by reading the file*.** Held mode declines every step, every section
  control, the tempo, the grid, the key, the preset and the rename — and then offers `import`, whose
  own title says *"It replaces what is open, and ctrl+Z does not reach past it."* It was missed twice
  because it is shaped differently from everything else that writes: not a `<button>` and not a
  `<select>`, but a `<label>` wrapping a hidden `<input type="file">`. A `<label>` **has no
  `disabled`**, so styling it down leaves a control that looks and tabs exactly like a live one —
  this file's oldest recurring defect — and the honest decline is to render a real
  `<button disabled>` in its place. The generalisation: **the set of controls that change the
  document is not the set of controls that look like fields**, so a permission audit keyed on shape
  will always miss the one that is shaped differently. Key it on the handler.

- **❗Faking the held state proves only that the stylesheet works.** The rig that found the
  twenty-two dead-gated controls added `shell--held` to `.shell` by hand — which exercises CSS and
  leaves every `disabled={!canEdit}` in the markup exactly as it was, so it could not have seen the
  entry above. Reaching the state React actually renders from means taking the network away and
  **waiting for the app to say it is held**, then enumerating what is still neither `disabled` nor
  inside an `[inert]` subtree. `canEdit` is `status === 'live'` (`session.ts`), so CDP's
  `Network.emulateNetworkConditions offline` plus a block on `*socket.io*` gets there in about
  twenty seconds — the socket.io ping timeout — and that wait is the whole trick. 2 251 tests were
  green across all of it.

- **🛑 "WE HAVE NOT ASKED YET" IS ABOUT A SERVER, NOT ABOUT A CREDENTIAL — AND THE DIFFERENCE
  UNMOUNTS A PANEL MID-GESTURE.** `useAccount` held `ready`, documented as *"whether the first
  `/api/me` has answered"*, and reset it with `setReady(false)` at the top of an effect whose
  dependencies are `[address, generation]`. `generation` is the credential counter — it moves on
  every sign-in, sign-out, and (since B3) every resume code taken. `SignIn` returns `null` while
  `!ready`, so **the entire account corner of the header unmounted and remounted around each
  request**, and a popover's open state belongs to the component that draws it, so anything open in
  there closed.
  The symptom was B3's *keep my work* panel: press **give me a code**, and no code appears. The code
  was minted, stored and correct; the panel showing it was gone.
  ❗**It raced, and that is the part worth remembering.** The credential lands in the commit *before*
  the effect runs, so on a fast answer the panel flickered and survived and on a slow one it closed —
  the same build passed the same check against the same relay one code path over, and failed it on
  the next. A feature that works on one machine and not the next, with nothing failing anywhere.
  ❗**No source scan can see this**, because the code is right in shape and wrong in *when*: the
  guard is `keep.dom.test.ts`, which mounts the hook for real and asserts that no committed render
  between the credential changing and the answer landing reports `ready: false`. Same reason
  `adopt.dom.test.ts` exists.
  The generalisation: **a "have we asked yet" flag is a property of the thing being asked**, and its
  reset belongs on the identity of that thing — here, the server's URL — never on every dependency
  that happens to re-trigger the request. Re-asking with a new credential is a *refresh*; a refresh
  that blanks the screen is the flash the flag was invented to prevent, arriving from inside.

- **A PANEL DRAWN BESIDE THE THING THAT IS `inert` IS NOT INSIDE IT.** Found 2026-08-28 while
  auditing what a refused editor can still reach. `Grid` puts `inert` on its **root** rather than a
  `disabled` on each control, deliberately — the list of controls is the thing that rots, and the
  file says so. But the five popovers are rendered as *siblings* of that root, because they are
  positioned against the viewport, so nothing about the grid's subtree reaches them: `SoundMenu` took
  a `canEdit`, and `CellMenu`, `RowMenu`, `LengthMenu` and `SpreadMenu` took nothing at all. A step
  panel or a row panel — `dice`, `clear`, **remove a track**, the per-section mix chips — open at the
  moment the socket drops, the role is pushed down or the bell rings kept every control it had. The
  cheap reading is *"the grid is inert, so they cannot be opened"*, and it is true and irrelevant: the
  case is a panel that was **already open**. Nothing closes it, and `hover.current` is a ref cleared
  by a `pointerleave` that an element which has just become inert will never fire.
  The fix is not thirty `disabled` attributes — that is the enumeration `GridProps.held` refuses to
  make. It is a rule with two sides: **a panel either answers the question or does not outlive it.**
  `sound`, `browse` and `loop` take a `canEdit` and are deliberately live while held (auditioning is
  not an edit; `download` and `export` are not edits); everything else is in `HOLD_CLOSES` and
  `Editor` closes it. Guard: `held.test.ts`'s *a panel outside the grid is gated or gone*, which
  reads the render blocks out of `Grid.tsx` and requires each kind to be in exactly one of the two
  sets — so a sixth panel is gated or gone by construction, and its control is the source as it
  shipped, with the one `canEdit` taken away.

- **🛑 A HARNESS THAT MOUNTS THE APP IS A CONSUMER OF THE ROUTER, AND THE ROUTER CHANGED UNDER IT.**
  Measured 2026-08-28, and the symptom is the worst one this repo has: `npm run soak` — R0's
  instrument, and the one `ROADMAP.md` R4.5 box 3 is waiting on — reported **PASS — no tick was
  dropped** while rendering no editor at all. `Soak.tsx` mounts the real `<App/>` on purpose, U0 made
  the app render **by route**, and `/soak.html` parses as `unknown`: what mounted was the chrome and
  *"No such page"*, `.btn--play` never appeared, and `start()` gave up after sixty seconds with a
  note nobody was reading. **The soak was written 2026-08-08 and routing landed on the 10th**, so the
  instrument was dismantled by an unrelated feature two days after it was built, and nothing has run
  it since — which is why the box it serves is also the reason nobody noticed.
  Three things worth keeping apart:
  - **The fix is not to render `Editor` directly.** Driving the real app is the whole argument of the
    file; what was missing was an address. The fixture is now written through the app's own store
    (`cachedStore`/`idbStore`, chosen by `serverConfig` exactly as `App` chooses it) and reached at
    `/s/<id>` via `replaceState` before the mount — which, with a relay configured, is also what
    makes the *room* real, and the room is what `soak:peer` discovers off the shelf.
  - **A page that is not a route is not a bug in the router.** `parseRoute` answering `unknown` for
    `/soak.html` is correct — the harness page is served by Vite and the app is mounted inside it.
    What was wrong was a harness assuming the app renders whatever is on screen.
  - **And the workload had gone quiet a second time, three weeks later.** `field()` matched
    `.pop__label`'s whole `textContent` against a word, and D31 put the per-section `here` chip
    *inside* that label on 2026-08-26 — so `lpf` became `lpf` plus the chip's text, `filter` and
    `slide` found nothing, and the filter drag R2's signoff is about drove air. Both guards stayed
    green: one checks that every class in `SELECTORS` is rendered *somewhere*, the other that the
    panel still labels a field `lpf`. **A guard keyed on a control's shape cannot see the control
    changing shape around it** — `soak.test.ts` now pins the relationship (`.pop__word` inside
    `.pop__label`, with a sibling allowed) rather than the parts.
