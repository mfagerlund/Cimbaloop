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

### 1. The favicon is a logo on a black square

**Observed** 2026-08-21, mid-signoff: *"the cimbaloop logo has a black background which isn't very
fetching as a favicon."*

The mark itself is a ring on a dark ground, and at 16px in a tab strip the ground is most of what
renders — a hard black rectangle sitting among other sites' transparent marks. It is worst in a light
browser theme, where every neighbouring tab has no box at all.

What is there today (`apps/prototype/public/`, all dated 2026-08-08, and `index.html` lines 6–9 link
four of them):

| File | Linked as | Note |
|---|---|---|
| `favicon.ico` | `rel="icon" sizes="any"` | 13 kB, multi-size |
| `favicon-32x32.png` | `32x32` | the one a desktop tab actually draws |
| `favicon-16x16.png` | `16x16` | |
| `apple-touch-icon.png` | `apple-touch-icon` | |
| `cimbaloop-header-icon.png` | — | the header's mark, not linked from `index.html` |

❗**`apple-touch-icon.png` must keep an opaque background.** iOS composites it onto its own tile and
renders transparency as black, so making all five consistent is the wrong move — it is four files
with transparency and one deliberately without, and that asymmetry needs a comment next to it or
somebody will "fix" it back.

❗The mark is also the thing the header draws, so whatever is decided about the ground should be
decided for both at once rather than leaving the tab and the header disagreeing about what the logo
is. Not obviously the same answer: the header sits on `--ground` already.

Nothing is measured here yet. The first question is whether the ring reads at all at 16px once the
disc behind it goes, which is a look, not an argument.

✅ **Answered 2026-08-28: show the options at 16px first, then decide.** Today's black square, a
transparent ring and a ring on `--ground`, rendered at real tab size against both a light and a dark
tab strip. The entry stays open until that render exists, because *"make it transparent"* is a
decision about something nobody has looked at.

### 2. An invitation cannot be made to last indefinitely

**Observed** 2026-08-21, minting an editor invitation mid-gate: *"note that there's no option of
making it editable forever?"*

The lifetime picker offers three answers — **a day**, **a week** (the default), **a month**
(`Access.tsx`, `LASTS`). The server allows up to 90 days (`MAX_TTL_MS`) so the panel is already
narrower than the relay, and neither offers *never*.

❗**Worth separating two things before deciding anything.** The **grant** already is permanent: a
signed-in redeemer is told *"It stays on your list because you are signed in"*, and nothing expires
it but a revocation. What expires is the **link** — how long the code may still be redeemed. So
"editable forever" is already true of everybody who has used the invitation; the question is only
whether the invitation itself should stay open indefinitely.

Arguments both ways, and they are not close to settled:

- **For.** A band or a class wants one standing join link. Re-minting every month is friction for the
  one person who has to do it, and the link ends up pasted somewhere permanent anyway.
- **Against.** The code travels in a URL, so it lives in whatever chat it was pasted into, for ever.
  A never-expiring invitation is a permanent credential in somebody else's message history, and the
  30-day ceiling is what stops a leaked link from being a leak with no end. `invites.ts` gives that
  reason for the *default*: "seven days, because a link in a chat is read that week."

A cheap middle exists and should be considered first: **a month is the current ceiling and a year is
not obviously worse**, whereas *never* removes the property that makes a leak survivable. Decide
before building; this is a policy question with a one-line implementation either way.

✅ **Answered 2026-08-28: add a year, and not *never*.** A class or a band gets one standing join
link, and the property that makes a leaked code survivable — that it ends — is kept. ❗**Not a
one-line change after all**: the relay's `MAX_TTL_MS` is 90 days, so a year offered by the panel is a
year the server refuses. The ceiling moves with the option or the picker offers a lie.

### 3. Two console warnings that are not ours, recorded so the next reader stops looking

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
