# Backlog — small things found by using it

Not a plan and not a phase. `ROADMAP.md` carries the build order and `GATES.md` the human signoffs;
this is where a defect too small to be either goes when it is spotted mid-something-else, so that
noticing it does not mean either derailing the run or losing it.

**Two rules.** An entry says what was *observed*, in the words of whoever saw it — the symptom is the
part that cannot be rederived, exactly as in `docs/lessons/`. And an entry leaves when it is fixed or
when it is decided against, with the decision written down; a list nothing ever leaves is a list
nobody reads.

Anything with a mechanism worth remembering graduates to `docs/lessons/` instead. Anything that turns
out to need a human to judge it graduates to `GATES.md`.

---

## Open

### 1. Two console warnings that are not ours, recorded so the next reader stops looking

**Observed** 2026-08-21, same session. Neither is a defect and neither should be chased again.

- `Cross-Origin-Opener-Policy policy would block the window.postMessage call.` — emitted by Google's
  own `gsi/client` during the popup flow. **We set no COOP header anywhere** (grepped: nothing in
  `apps/`, `scripts/`, the Vite config or the deploy). Google's documented recommendation for a page
  hosting GIS is an explicit `Cross-Origin-Opener-Policy: same-origin-allow-popups`, which would
  silence it — that is a change to the production nginx config plus a dev-server header, so it is a
  decision about deployment rather than a bug fix. Sign-in demonstrably works without it.
- `WebSocket connection to 'ws://localhost:5190/?token=…' failed: Page entered Back-Forward Cache.`
  — **Vite's HMR client**, and only in development. The production build has no HMR socket. It means
  the tab was restored from the back/forward cache, which is a browser optimisation working.

### 2. `transport.ts:116`'s docblock describes an escape that U4 removed

**Observed** 2026-08-31, while adversarially reviewing the client wire work. The `onUnreachable`
docblock says the way out of an unreachable relay is gated on `failed`/`removed` at `Room.tsx:214`.
**There is no `work offline` any more** — U4 cut it (`Room.tsx:245` is where it was), and the
download in the bpm panel replaced it. The comment asserts a *present* gate that is gone, which is
the same class as the CORS docblock corrected the same day: prose that reads as current and is
history. Small, and nobody is blocked; it is here so that the next reader of that file does not
trust it.

### 3. `docs/specs/period.md` §5 demands a completeness test that does not exist, and names a file that never did

**Observed** 2026-08-31 by a sweep for open items. `period.md` §5 ends *"A test must assert that
every `vocab.ts` row has a rule."* No such test exists — and **`vocab.ts` never existed**, which
D34 states in as many words: the vocabulary is `eval.ts`'s `vocabulary()`, a `Map` with no prototype
chain to walk into. So the obligation cannot be discharged as written; it needs a judgement about
what the spec *meant* by a row before any code is worth writing. Deliberately not guessed at.

❗Noted while filing this: the heading above first read *"§159"*, which is the **line number** of
that sentence, not a section — the identical error this session corrected in `CLAIM.md`. It was
caught by `scripts/check-doc-sections.py` within a minute of being written, which is the argument
for the guard existing.

---

## Closed

An entry leaves `Open` when it is fixed or decided against, and the decision is written where the
thing lives rather than here — this section is only the pointer, so that "it is not in the list any
more" and "somebody dealt with it" are the same fact.

- **`board.html` and `soak.html` ship to production** — ✅ **fixed 2026-08-28.** Dropped from
  `rollupOptions.input`; the build now emits three html files. `DEPLOY.md` §9.2 carries what was
  done and why the dev server is deliberately unaffected, and `pages.test.ts` is the guard that a
  page cannot be silently unshipped from now on.
- **`google.accounts.id.initialize()` is called every time the panel opens** — ✅ **decided against
  2026-08-28.** The warning is accurate and harmless: `SignIn.tsx`'s effect is keyed on the
  popover's anchor because the node Google renders into is created and destroyed with the popover,
  and *"only the last initialized instance will be used"* names exactly the instance whose button is
  on screen. The remedy — initialise once, read the callback's `signIn`/`setBusy`/`setAt`/`setWhy`
  from a ref — trades a console line nobody outside this repo reads for a stale-closure hazard in
  the one flow whose failure mode is **"signed in, and the app does not know"**. Left alone
  deliberately; if the warning is met again, this is the answer rather than a fresh investigation.
- **An invitation cannot be made to last indefinitely** — ✅ **answered and built 2026-08-28: a
  year, and not *never*.** A class or a band gets one standing join link, and the property that
  makes a leaked code survivable — that it ends — is kept: the code travels in a URL, so it lives in
  whatever chat it was pasted into for as long as that chat does. ❗**Not the one-line change this
  entry predicted.** The relay's `MAX_TTL_MS` was 90 days and the panel stopped at a month, so the
  pair was *already* mismatched and nothing checked it — a picker offering a lifetime the server
  refuses is a control that looks like a choice and answers 400. `MAX_TTL_MS` is now 365 days,
  `LASTS` offers a year, and `access.test.ts` reads both files and asserts every option is one the
  relay accepts, with the control that a longer one is recognised as longer. The **default** is
  untouched at seven days: the ceiling moved, not what anybody gets by pressing mint.
- **The favicon is a logo on a black square** — ✅ **fixed 2026-08-28, candidate C.** Four candidates
  were rendered at real 16 and 32 px in a mock light tab strip and a dark one
  (`docs/artifacts/favicon-options.html`, made by `scripts/favicon-options.py`) and **C was chosen**:
  the square goes *and* the mark fills the frame. ❗**The render found a second question the entry
  had not asked** — a radial max-luminance profile puts the mark's outer edge at **r ≈ 0.79** of the
  half-width, so a fifth of a 16 px tab icon was empty black whatever colour it was. 🛑 **The
  asymmetry the entry warned about is written at both sites**: `apple-touch-icon.png` keeps its
  opaque ground **and its original framing** (iOS renders transparency as black *and* masks the tile
  to a squircle, which would clip a full-bleed mark), and the header gets candidate **B** —
  transparency, same framing — because it sits on `--ground` already, so nothing visible changes and
  C's crop would have made the header mark a fifth larger. ❗**The generator nearly ate its own
  source**: `--install` overwrites `cimbaloop-header-icon.png`, which was the script's input, so a
  second run would have cropped an already-cropped mark. The master now lives in `assets/` and the
  script asserts its corner is opaque before deriving anything.
