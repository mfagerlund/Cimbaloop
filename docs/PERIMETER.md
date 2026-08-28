# The perimeter, at classroom scale

**B5 of `SCHOOL.md`.** Written 2026-08-26. B5 asks one question — *`VITE_CIMBALOOP_TOKEN` ships
inside the client bundle; does that matter when the perimeter is a school?* — and the answer is
**no, and the question is pointing at the wrong thing.** What matters at a school is not the token.
It is that `/api/shelf` is a property of the **relay**, and a class sharing a relay with the public
site shares a shelf with it.

---

## 1 · What the token is, measured

`DEPLOY.md` §9.1 measured this by building with a marker and grepping `dist`: Vite replaces
`import.meta.env` wholesale, so `VITE_CIMBALOOP_TOKEN` lands in `assets/loop-*.js` **as a string
literal, in clear, once.** Anyone who loads the page can read it out.

`access.ts` states what it is for:

> **The perimeter** — `CIMBALOOP_TOKEN`. It answers *may you talk to this server at all*

and `main.ts` warns at boot when it is unset: *"every song on this server is readable and
writable"*. `http.ts` checks it **before** any project or listing route.

**So the token is checked first and known to everybody who has ever loaded the page.** That is not a
contradiction, it is what a perimeter is: it filters crawlers, scanners and anything that never
executes the page, which is a real and useful thing and is not what "shared secret" sounds like.

---

## 2 · Why school scale does not change the answer

The thing that would make a bundled token dangerous is if extracting it granted authority that
loading the page does not. It does not, and the reason is that the token is nobody's *identity*.
Every control with weight is downstream of it:

| Control | Where | Holds with the token public? |
|---|---|---|
| A project id is a 64-bit capability from `getRandomValues` | `access.ts` §visibility | Yes — unguessable, and `private` makes holding it insufficient anyway |
| The permission matrix, one literal table read by both doors | `access.ts` `MATRIX` | Yes — it keys on the actor's role, never on the token |
| Identity is derived on the **server** from a per-tab secret, never asserted by the client | `actor.ts`, `identity.ts` | Yes |
| An unowned song is deletable only while **unedited** | `may()`'s custodian narrowing | Yes |
| Ownership by a credential that can come back | D27, `resume.ts` | Yes |

**Every pupil in the room holds the token legitimately.** Against the population that will actually
be sitting at the machines, the token was never a control at all, and nothing about a school changes
what it does against everyone else. §9.1 already reached this conclusion — *"once the site is public,
the entire weight of access control falls on the project id being a 64-bit capability and on
`access.ts`'s matrix"* — and it added one caveat, that `private` does not mean much until S3 lands.
**S3 landed 2026-08-15 and B3 landed 2026-08-25**, so that caveat is discharged: a song can be
owned, by an account or by a slip of paper, and `private` means what it says.

### 2.1 ❗The rotation that is worth doing anyway

A bundled token cannot be kept, but it can be made **narrow in time and scope**. It is one line in
`/etc/cimbaloop.env` and a redeploy (`deploy.sh` reads it and passes it to the build), so a
classroom deployment should get its **own** token rather than the public site's — not because the
token protects the pupils, but because a token shared between two deployments makes a leak from
either a leak of both, for no benefit.

---

## 3 · 🛑 What actually bites at classroom scale, and it is not B5

`/api/shelf` and `/api/projects` list **everything on the relay** the caller may `list`, and there is
no scoping parameter — no class, no room, no group. `roleOf` makes an unowned link-visible project a
`custodian` for every caller, and `custodian.list` is true; an owned link project makes them a
`visitor`, and `visitor.list` is true as well, deliberately and for a reason the matrix argues out.

Inside one class that is exactly right — it is *"listen to what everyone made"*, which `SCHOOL.md` §2
lists as a missing feature and which the shelf half-provides already.

**Across two populations it is wrong.** Put a school on `cimbaloop.com` and:

- every pupil's shelf lists every link-visible song any stranger has left on the public site, with
  no filter for what a stranger might have named one;
- every stranger's shelf lists the class's work, and `visitor.edit` and `visitor.write` are true, so
  they can change it. Ownership via a resume code stops deletion, not editing.

Neither follows from the token being readable. Both follow from one relay meaning one shelf.

✅ **The second bullet's second half is closed — D33, 2026-08-28, `TEACHER.md` §10.** A relay may now
declare that a link *listens*, so on a class relay a song a pupil owns is theirs to change and
everyone else's to hear. ❗**It does not close the first bullet or the sentence below it**: what a
link buys is not who sees the shelf, and `/api/shelf` still takes no scoping parameter. The mitigation
below stands unchanged, and D33 is what makes ownership on that relay worth having.

**The mitigation is a deployment shape, not code: a classroom gets its own relay** — its own process,
its own SQLite file, its own `CIMBALOOP_TOKEN`, `CIMBALOOP_ANONYMOUS_ONLY=1`, and now
`CIMBALOOP_LINK=listen`. That is already how
the server is built (*one process, one SQLite file*), so it costs a second unit and a second address
and nothing else.

❗**Stated rather than discovered:** with `CIMBALOOP_ANONYMOUS_ONLY=1` and no resume codes handed
out, every song on that relay is unowned, so every pupil is a `custodian` of every song — they may
edit anything and delete anything nobody has edited yet. That is the commons the matrix documents,
and in a classroom it is probably what you want; it is written here because a teacher should be told
it rather than find it out.

---

❗**A second consequence, found 2026-08-28 while briefing recordings** (`RECORD.md` §4.1). This
section reads as a *capacity and privacy* finding — one relay is one shelf, so a class shares a
listing with the public site. It is also a **delivery** finding: whatever a song can contain, the
shelf hands to everybody on that relay. That costs nothing while a song contains only notes, which
is why it has never been written down. It stops being free the moment a song can contain a
recording of somebody's voice, because the shelf then makes every recording a broadcast to the whole
class by construction — and `About.tsx` promises every visitor that the only thing you can send
another person here is music. The mitigation named below (a second relay) does not touch this one:
the class shelf is still a class-wide channel.

## 4 · The answer

**B5 is answerable *yes, acceptable*, on two conditions, and neither is a build:**

1. **A classroom runs its own relay** — own process, own database, own token, `CIMBALOOP_ANONYMOUS_ONLY=1`.
   §3 is why, and it is a bigger deal than B5 as written.
2. **That relay's token is its own**, generated for it and not shared with `cimbaloop.com`.

What would change the answer is a school wanting the class's work *private from the class* — marking,
say, or a pupil who does not want to be edited. That is not a token problem either; it is `private`
visibility plus grants, which exists, plus somebody to administer it, which is **B4, the teacher**.
