# The multiuser test — ONE gate, PAUSED

🛑 **Everything in this file is a single gate: the multiuser test. It is PAUSED, indefinitely, by
the owner's decision on 2026-08-31.** It is not a backlog, not a to-do list, and not "what is left".

🛑 **Do not surface it.** It must not appear in a status answer, a "what is open" list, a roadmap
summary, a handover, or a commit message, and no session may propose scheduling it. Eleven separate
asks, each needing people the owner would have to find and brief, were being reported as open work —
which places the work on **him**, every time they are named. They are one gate now, and the gate is
shut. It reopens when the owner says the words, and not before.

**A phase blocked only on this is DONE for every purpose a session cares about.** Do not mark it
"awaiting", do not caveat it, do not offer to help arrange it.

---

## What the gate covers, for the day it is unpaused

Kept because the scripts are the expensive part — the 2026-08-04 playtest's observations were never
written down and are **declared lost**, so a ticked box ended up pointing at a memory. *A playtest's
write-up is part of the playtest*, and this is where the write-up goes. **This file ticks nothing;**
the boxes live in `ROADMAP.md`.

Three entries are not signoff boxes at all — §2, §3 and §4 are owed *first renders*: code that was
built, tested, and never opened in a browser, where the browser is the only thing that can see it.

| Covered by the gate | Needs | Scripted here |
|---|---|---|
| **R4** box 4 — two accounts share a private project asynchronously | two Google accounts, two browsers, one person, ~30 min | ✅ §1 |
| **R4.5** box 2 — a remote edit is *noticed* | a second person who was not told to expect one | `ROADMAP.md` R4.5 |
| **R4.5** box 3 — the peer-fed soak | `npm run soak` in a browser plus `npm run soak:peer` | `ROADMAP.md` R4.5 |
| **R4.5** box 4 — two *machines* synced to a stated tolerance | two real machines on a network | `ROADMAP.md` R4.5 |
| **R4.5** the two-people sync check | two people on a call | `ROADMAP.md` R4.5 |
| **R1** the library check | 6–8 people, two sessions a week apart | `ROADMAP.md` R1 |
| **R3** collaboration felt | **two people**, not two browsers, twenty minutes | `ROADMAP.md` R3 |
| **R5** — the three-browser experiment | three people | `ROADMAP.md` R5 |
| **D24** account deletion — an owed first render | one throwaway Google account, ~10 min | ✅ §2 |
| **S1** owner half · **S2.5** eviction — an owed first render | two Google accounts, two browsers, ~20 min | ✅ §3 |
| **B4** the teacher on a real relay — an owed first run | one person, one relay, two browsers, ~20 min | ✅ §4 |

❗**`SCHOOL.md` §4 is the intended discharge**: a pilot supplies every person these need at once, so
the gate is run *as* the pilot rather than beside it. That is a reason to leave it shut until there
is a pilot, not a reason to raise it.

---

## 1. R4 box 4 — two accounts share a private project asynchronously without either losing work

**Status of the blocker:** gone. The box has read *"blocked on accounts"* since 2026-08-08; S3
shipped, and was exercised against **real Google** on 2026-08-15 both locally and on production. S4's
invitations shipped 2026-08-10 and met their gate in four real browsers. Nothing further is owed by
the code.

**Why it is one person's job and not two.** The word in the box is **asynchronously**. This gate is
not about two people in a room — that is R3's countersign, and it needs two humans. This one is about
a grant, a credential and a document surviving *the gaps in between*: browsers closed, sessions
ended, edits arriving into a document the other person has not looked at since. One person with two
accounts can falsify all of it, which is exactly why it should not keep waiting for a diary.

### What you need

- **Two Google accounts.** Any two; the second can be a throwaway.
- **Two different browsers** — Chrome and Firefox, say. 🛑 **Not two tabs and not two windows of the
  same browser.** They share `localStorage`, which is the thing under test; R4's relay was once
  "verified in two browsers" that were two tabs of one Chrome profile and it proved nothing. Two
  Chrome *profiles* are genuinely separate storage and are acceptable; two tabs never are.
- **Production**, `https://cimbaloop.com`. It is the deployment where sign-in is configured and
  verified. Running it locally works too (`pwsh scripts/dev-relay.ps1`, then `npm run prototype` on
  **5190** — the port is Google's registered origin and any other one fails `origin_mismatch`), but
  production is the honest rig: real Google, real network, real latency.

Call them **A** and **B** throughout. Keep a note open; the write-up is part of the gate.

### The run

**1 · A owns something private.**

1. In browser A, sign in with account A (the picture in the top-right corner is the button).
2. `+ New song`. Give it a name you will recognise, then edit it: paint a few steps on two different
   tracks, and change something structural — add a section, or rename a track.
3. Press **access** in the room strip, beside the song's name. Confirm it says you are the **owner**.
4. Press **only people I have named**. ❗**That button is "private"** — the panel deliberately names
   both states rather than offering a checkbox, so the word *private* appears nowhere on it. This
   step used to say "set the song to private" and sent the first person to run it looking for a
   control that does not exist. If the button is **disabled**, you are not signed in: ownership is
   claimed at creation and never afterwards, so start again from step 1.
   ❗The *other* button, **anyone with the link**, is disabled because it is what the song already
   is. Both of them decline while you are on them; that is the current state, not a refusal.

**2 · B cannot reach it.**

5. Copy the song's address, `/s/<id>`.
6. Open it in browser B, **signed out**. Expected: nothing. A private song answers a stranger with
   **404**, deliberately — a 403 would confirm the song exists. ❗If B can open it, stop: the gate has
   failed at the first assertion and everything after it is meaningless.

**3 · The invitation.**

7. In browser A, **access** → mint an invitation, role **editor**, and copy the link. It is shown
   **once**.
8. In browser B, sign in with account B, then open the invitation link.
9. ❗**Where to look:** the sentence is a one-line banner at the **top of the song page, over the
   transport** — not in the access panel, and not on the `/i/` page, which only says *"Opening the
   song…"*. It is drawn once on arrival, it carries a `dismiss` button, and leaving the song clears
   it: **if you dismiss it, it does not come back**, and the only way to see it again is a fresh
   invitation. The first run of this gate went looking for it in the access panel.

   ❗**If you missed it, the assertion is still checkable and the better evidence anyway.** Read the
   grant off the relay: an actor id beginning `u` is a named account and the grant is durable by
   construction; one beginning `a` is anonymous and dies with the tab.

   ```
   cd apps/server && node -e "const {DatabaseSync}=require('node:sqlite');
   console.log(new DatabaseSync('cimbaloop.sqlite',{readOnly:true})
     .prepare('select * from project_grant').all())"
   ```

   Step 14 is the behavioural proof of the same fact, so a missed banner does not cost the gate.

   Expected: B lands in the song and reads the **durable** sentence — *"It stays on your list
   because you are signed in"* — and **not** *"You are in for this session … close this tab and the
   access ends"*, which is what an anonymous redeemer is told. Note which one you got. ❗The
   session-scoped wording here means the grant dies with the tab, and step 14 is then guaranteed to
   fail.

**4 · Asynchronously — the actual subject of this gate.**

10. B edits: paint on a track A did **not** touch, and change something A can recognise later.
11. **Close browser B completely.** Not the tab — the application.
12. In browser A, reload. Expected: B's edits are there, and every one of A's own from step 2 is
    still there.
13. A edits again, on a track B did not touch. **Close browser A completely.**
14. Reopen browser B. Expected: still signed in as B, the song still opens — this is the half a
    `sessionStorage` identity would fail — and A's newest edits are present.

**5 · The credential is what carries it.**

15. In browser B, sign out and reload. Expected: the song is now **404** for B. The grant is to the
    account, not to the browser.
16. Sign back in as B. Expected: it opens again, with everything intact.
17. Optional, and the sharpest version if you have a second machine: sign in as **A** on it and
    confirm the song is listed as yours there. That is S3's own gate re-run against a real document
    rather than a fixture.

**6 · Count what was lost.** Reopen both. Every edit from steps 2, 10 and 13 must be present. Name
them individually in the write-up; *"looks right"* is what this repo's gates exist to refuse.

### What counts as a failure

- Any edit from any step missing at the end, or a document that differs between A and B once both
  have reloaded.
- B reaching the song at step 6, or **not** reaching it at step 14 or 16.
- The durable/session sentence at step 9 being the wrong one for a signed-in redeemer.
- A no longer being the owner, or the access panel disagreeing with itself about who anybody is.
- 🛑 **A silent middle** — anything that *looks* durable and is not. That is the failure
  `SONG-MANAGEMENT.md` §10.1 exists to prevent, and it is the one worth watching for most.

### Writing it up

In `ROADMAP.md`, under R4's fourth box: the date, which browsers, which of the six sections passed,
and **verbatim** anything that surprised you. A box that says only ✅ is the state this file exists
to stop returning to.

---

## 2. D24's account deletion, once, in a browser

Not a signoff box — an owed **first render**. `DELETE /api/me` and the panel that asks the songs
question were built on 2026-08-19 against twelve route tests, four client tests and a guard tying
`privacy.html` to the mechanism in both directions. ❗**None of that opens a browser**, and this repo
has a standing entry on exactly that: round 6 found two affordances that render, look right and do
nothing, invisible to two thousand passing tests. `scripts/smoke.mjs` cannot reach this one, because
reaching it needs a real Google sign-in.

**Not on production.** It is committed and not deployed; run it locally.

1. `pwsh scripts/dev-relay.ps1`, then `npm run prototype` (port **5190**, non-negotiable).
2. Sign in with a **throwaway** Google account. Make two songs, so the count has something to say.
3. Press your picture in the corner → **delete account**. The panel becomes a question.
4. Read it. It should say what goes, and *"You own 2 songs."* — the number is the whole reason
   `/api/me` carries `owns`.
5. Press **keep my account**. Nothing should have happened: the account is still there, the panel is
   back to `sign out` and `delete account`.
6. Press **delete account** again → **leave them — anybody with the link can then change them**.
   Expected: signed out, and both songs still on the shelf with no owner.
7. Sign in again with the same account. Expected: a *new* account row with the same identifier, and
   the two songs are **not** yours again — the grant is gone with the old row, and the songs are a
   commons now.
8. Make one more song and repeat with **delete my songs too**. Expected: it is gone from the shelf,
   and nobody else's is.

Anything surprising goes in `docs/lessons/server-collab.md`, symptom first.
---

## 3. S1's owner half and S2.5's eviction — the part `smoke.mjs` cannot reach

Not a signoff box either — the **rest of an owed first render**. `smoke.mjs` step 6 now opens the
access panel and the shelf's role groups in a real browser (2026-08-25), which discharged the
*visitor* path: the panel draws, names the caller's role, and states what a link means in words.
❗**Everything an owner does is still unrendered**, because reaching it needs an account, and an
account needs a real Google credential no headless run can mint.

S2.5 is here rather than in its own section because it cannot be reached without S1's owner path:
revoking somebody requires an owner to revoke them, and observing the eviction requires the
somebody. `eviction.test.ts` proves both halves in node, with three controls; what is untested is
whether a person *notices*.

**Not on production.** Run it locally, and read `docs/lessons/server-collab.md` first — the entry on
the quiet demotion is what this script is trying to see.

**You need:** two Google accounts, **two genuinely separate browsers** (Firefox and Chrome — 🛑 two
tabs of one profile share `localStorage`, which is the thing under test; this repo's oldest recorded
failure), and about twenty minutes.

1. `pwsh scripts/dev-relay.ps1`, then `npm run prototype` (port **5190**, non-negotiable — Google
   checks the origin and an origin includes the port).
2. **A** signs in in Firefox and makes a song. **B** signs in in Chrome with the other account.
3. **A** opens **access**. Expected: the panel names A as owner, and the `link`/`private` toggle is
   *enabled* — S0.5 means ownership is claimed at creation, so this is the one case where it can be.
4. **A** sets it **private**. **B** opens the song's URL. Expected: refused, and the refusal says
   which pair failed — *this address and this credential*, not a bare 404.
5. **A** grants **B** `editor`. **B** reloads. Expected: in, and able to change cells. Both should be
   playing; the music must not stop for either.
6. 🛑 **The quiet case, and the one this gate exists for.** **A** demotes **B** to `viewer` *while B
   is in the room and playing*. Expected: **B**'s editing controls go held **without a reload** —
   `reappraise` pushes `role` to everyone still in the room, unconditionally. Watch B's face rather
   than B's console: the failure mode is finding out one refused command at a time.
7. **A** revokes **B** entirely. Expected: **B** is *evicted* — the loud case — and told so.
8. **A** presses **copy link** while private. Expected: the panel does not offer a link as though it
   worked, because a private project reachable by link is the thing `private` means it is not.

Write it up in `docs/R4-FINDINGS.md` under a dated heading, and put anything surprising in
`docs/lessons/server-collab.md`, symptom first. **Decide before you start where the write-up goes** —
the 2026-08-04 precedent is at the top of this file.

---

## 4. B4's teacher on a real relay, once — `docs/TEACHER.md`

**Not a signoff box.** It is an owed **first run**, exactly as §2 and §3 are: every rule is tested at
both real doors (`teacher.test.ts`, 22 tests, both mechanisms falsified before being believed), and
nobody has ever set `CIMBALOOP_TEACHER` on a box and watched a classroom behave.

❗**What a test cannot reach here is the environment file.** The parse is a pure function and is
covered; what is not is the loop of *take a slip → read the derived id off the app → put it in a file
→ restart → be the teacher*. That loop crosses a human, a browser and a service manager, and its
failure mode is the one this repo keeps meeting: a teacher whose id was mistyped is a teacher with no
power, and the only thing that says so is a line on a boot banner nobody was watching.

### The run — one person, one relay, twenty minutes

1. Start a relay with `CIMBALOOP_ANONYMOUS_ONLY=1` and **no** `CIMBALOOP_TEACHER`. Open the app,
   take a resume code (*keep my work*), and note the `r…` the history panel shows.
2. Make a song. Make it **private**. In a second browser with no code, confirm it is a `404` and not
   a `403` — the app must not confirm the song exists.
3. Stop the relay. Set `CIMBALOOP_TEACHER=<that r…>` and start it again. **Read the banner**: it
   should print the id back. Mistype one on purpose first and check the warning names it and the
   relay still starts.
4. In the second browser, enter the teacher's code. Expected: the private song is now reachable, the
   access panel says **teacher**, and the sentence under it is the one `whatYouAre` gives.
5. Set it back to `link` from the teacher's side — that is the `grant` cell, and the reason the row
   has it.
6. Delete a song somebody else made and edited. Expected: it goes. (`custodian.delete` refuses this
   to everybody else, which is the point.)
7. Stop the relay, set `CIMBALOOP_FROZEN=1`, start it. Expected: **the read-only banner is on screen
   before the first gesture**, the pupil's edits are refused, `/api/export` still answers, and the
   *teacher* is refused too.
8. Open `/roster`, print it to PDF, and check a slip actually works: type one into a fresh browser
   and confirm the actor comes back as `r…`.

**What counts as a failure.** Any of: the banner not naming the accepted id; a mistyped id refusing
the boot instead of warning; the read-only notice absent or arriving after the first refused edit; a
printed slip that will not redeem.

Write it up in `docs/TEACHER.md` under a dated heading. **Decide before you start where the write-up
goes** — the 2026-08-04 precedent is at the top of this file.
