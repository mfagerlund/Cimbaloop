# UI-PLAN — the collection is a place, the session is not a page

**Status: ~~planning only~~ BUILT — U0–U7 completed 2026-08-10, deployed 2026-08-12.** Every claim
about current behaviour was read from source on 2026-08-10 and is cited `file:line`. Numbers are
marked **measured** or **provisional**; nothing here quietly adjusts a target to match a result.

🛑 **Every `file:line` below is a PRE-U0 line number and most of them no longer resolve.** This plan
was carried out by `a627cbe` (2026-08-11, *"The whole UI plan"*), which split `loop/App.tsx` from
**1 970 lines to 550** — so `App.tsx:1699`, `:1521`, `:1314` and the rest point past the end of a
file a third their size. They are kept as **evidence of where each defect sat when it was found**,
which is what a plan's inventory is for; re-resolving them would be guesswork about a structure that
no longer exists. Read them as history, not as directions. `scripts/check-doc-paths.py` is told this
once, in `HISTORICAL_LINES`, and still requires every *path* here to resolve.

This plan answers the owner's verdict — *"it seems like it was evolved rather than planned from
scratch… it still feels bolted together from found parts"* — and the four concrete complaints under
it. It is built on the collection-first design, with the link-first design's sharing model and the
workshop design's fault-routing rule grafted in, and with the fatal problems the review found either
fixed here or written down in §10 as things a human has to decide.

---

## 1. What is wrong today, in one page

**The symptom.** With `VITE_CIMBALOOP_SERVER` set and the relay stopped, `https://cimbaloop.com/`
says four things at once:

> *Nothing saved yet. The song you are working on lands here a second after you touch it.*
> *joining…* · *saved 14:32* · *Your songs are saved on **cimbaloop.com**…*

Three of those are false and the one true sentence — the error banner — is **behind** the false ones.

**The mechanism, in five steps.**

1. `httpStore.list()` rejects → `{ok:false, fault:'unavailable'}` (`httpStore.ts:58,118,331`).
2. `useLibrary` calls `report(listed)` on failure and then `setReady(true)` **unconditionally, with
   `rows` still `[]`** (`useLibrary.ts:230-234`). A failed read and an empty shelf are the same state.
3. `Library.tsx:401` renders the empty-shelf sentence. There is no failed-read branch in the component.
4. `App` copies `library.error` into the banner (`App.tsx:399`), but `.error` sits in normal flow
   inside `.shell` while `.modal__scrim--page` is `position:fixed; inset:0; z-index:20;
   background: var(--ground)` — fully opaque. Only `.top__bar` escapes, at `z-index:21`
   (`loop.css:158`). At `/` the accurate message is occluded by the inaccurate one.
5. The socket never fires `connect`, so `rejoin()` never runs and `status` stays at its initial
   `'connecting'` (`session.ts:169,220`). There is **no `connect_error` handler** —
   `transport.ts:171` is the only `socket.on` call site. `work offline` is gated on `failed` or
   `removed` (`Room.tsx:214`), so the one escape is never offered, and the shell stays held at
   `opacity:.45; cursor:progress` (`loop.css:3679`) for ever.

**The generalisation.** None of that is a styling bug. It is what happens when a *page* is dressed as
a *modal* over a *session*: `route.ts:26` gives `/` the route `{kind:'shelf'}` and `App.tsx:1699`
draws it as an opaque full-bleed overlay on top of an editor that is already playing somebody's
music. Every surface added after R0 was added *inside* the surface that existed when it was built,
so the library inherited the editor's chrome, the editor's z-order, and the editor's assumption that
there is always exactly one open song. `duplicate this one` (`Library.tsx:341-348`) is the tell: it
names `nameOf(rows, openId)` from a page whose job is to be a list, and on a first visit it offers to
copy a starter beat nobody has seen.

### The dead-or-wrong control list

| # | Control / string | Where | What is wrong |
|---|---|---|---|
| 1 | *"Nothing saved yet…"* | `Library.tsx:401` ← `useLibrary.ts:230-234` | Rendered on a **failed** read. In a server-first app this sentence tells a person their work is gone. |
| 2 | Error banner | `App.tsx:1521`, `loop.css:158` | Invisible at `/`, occluded by the shelf's opaque page scrim. Write-only in practice: nothing clears it but a `dismiss` press. |
| 3 | `<SignIn>` | `SignIn.tsx:126` | Returns `null` when `clientId === null` — no button, no explanation — in exactly the two cases that need one: server unreachable, and `CIMBALOOP_GOOGLE_CLIENT_ID` unset (S9's classroom mode, a **real** mode per `DEPLOY.md` §7.6). |
| 4 | *"There are no accounts, and nothing here asks who you are."* | `About.tsx:104` | False since S3 shipped, on the page whose entire job is to be true. |
| 5 | `saved HH:MM` | `Library.tsx:350` ← `App.tsx:684-692` | Reports the **`localStorage` mirror** write, not the server. Says `saved 14:32` beside a list saying nothing is saved. |
| 6 | `storageLine(...)` — *"the browser may clear them if it runs short of disk — using 177.2 MB of about 10.0 GB"* | `quota.ts:133`, rendered unconditionally at `Library.tsx:322` | Describes IndexedDB. `httpStore.ts:12` states that **with a server configured the server *is* the library and IndexedDB is not consulted**. The warning describes a store the songs are not in. |
| 7 | `ask it to keep them` | `Library.tsx:326` | Asks the browser to protect the same unconsulted store. |
| 8 | `work offline` | `Room.tsx:214` | Gated on `failed`/`removed`; the reported failure sticks at `connecting` for ever, so the escape is unreachable. |
| 9 | `go online` / `work offline` | `App.tsx:1314`, `Room.tsx:228` | Both call `globalThis.location?.reload()`. **These are the only two in-app buttons that destroy the AudioContext** — a P1 hole nobody had named. |
| 10 | privacy link | `App.tsx:1328` | A plain `<a href>` full page load in a persistent nav bar: the third P1 hole. |
| 11 | `duplicate this one` | `Library.tsx:341-348` | "This one" has no referent on a list page, and is offered before any song exists. |
| 12 | *"Your songs are saved on {server}…"* | `About.tsx:62`, rendered at the top of the shelf | Printed beside a list saying there are none. |
| 13 | Naming step + clash check | `Library.tsx:352-395` | A form between a person and a song, and the *second* creation ceremony (`/` has one, nothing else does). |

---

## 2. The pivot: server-first with a local read cache

### What it says

**Songs live on the server. The browser holds a cache so reads do not cost a round trip. Offline is a
degraded state, not the design centre.** Where the two disagree, **the server wins, silently.**

### What in the tree says the opposite, by name

- **`config.ts:4`** — *"The editor is local-first and goes online only when told to."* That sentence
  is the ancestor of the eviction warning, the persistence button, the two-write framing and the
  `work offline` affordance. It was already half-dead eleven lines later (`config.ts:11`: every build
  since 2026-08-09 carries a server). It is a rationale, not a numbered decision — rewrite it.
- **`httpStore.ts:12-22`** states its own non-goal: the local database is *not* a write-through
  cache, *because reconciling needs a rule for disagreement*, and the only honest rules are "the
  server always" (making the local copy decoration) or a player-resolved conflict. **The pivot picks
  the first.** That paragraph changes from a caveat to a decision and must be edited, not contradicted.
- **`docs/DECISIONS.md` D14** — *"the library is an interface with two implementations"* — **survives
  unchanged.** The five-method `ProjectStore` contract is fine. What changes is which implementation
  is *authoritative*, and that was never part of D14.
- **`docs/SONG-MANAGEMENT.md` §6** decided About would be a modal rather than a route. Already
  overtaken by `/about`; record it rather than pretend.

**New, append-only, at the bottom of `DECISIONS.md` — Settled:**

> **D22 — The server is the library; the browser holds a read cache.** With a server configured it is
> authoritative for both the listing and every document. IndexedDB is demoted from *the shelf* to *a
> cache*: it may be stale, it may be evicted, it is never the source. `localStorage` keeps two jobs —
> which song is open (so `useState(loadSong)` still paints without a flash) and a **summary index**
> of the listing (so `/songs` paints without a flash). Disagreement rule: the server wins, silently.
> Supersedes `config.ts`'s local-first framing; leaves D14 intact. A build with **no** server is a
> development / classroom mode, not a product mode, and carries its own sentence.

### What the pivot costs, stated plainly

1. **The read cache does not exist and is not a demotion — it is the largest new client subsystem in
   this plan.** `useLibrary` holds exactly one store (`injected ?? idbStore()`), and `httpStore.ts:12`
   says IndexedDB is not consulted when a server is configured. "Instant listing", "offline listen",
   "cached rows" are all net-new. §3.7 designs it; §9 budgets it as its own step.
2. **IndexedDB cannot paint synchronously.** The repo's flash-free standard comes from
   `useState(loadSong)` reading `localStorage` in the initialiser (`App.tsx:141`), and its docblock
   records why an effect-based read was wrong. So the *listing* index goes in `localStorage` (ids,
   names, times, role note — **provisional** ~120 bytes/row, ~24 KB at 200 rows) and the *documents*
   go in IndexedDB.
3. **Every cold read becomes a network read.** Today `/s/:id` for a song you already hold costs 0 ms;
   after the pivot a cache miss costs a join. The audience is schools; twenty-five fresh machines is
   twenty-five cold reads at a relay `LOAD.md` measured for a different traffic shape. **Measure this
   with `LOAD.md`'s rig before calling the pivot done**, not after.
4. **Offline editing goes.** This is the largest real regression, and §10 Q4 asks whether it is
   acceptable. Offline becomes *read and listen, not edit* — which is already what `session.ts` does
   while reconnecting, and its stated reason ("rebasing an hour of guesses onto other people's work
   is not something this can honestly do") is unchanged by the pivot.
5. **The residual risk the persistence button used to hedge — the server going away — is not
   answered by `navigator.storage.persist()`.** It is answered by `download all songs`, which is
   kept, and by whoever runs the box. Say that in About instead of dressing a permission prompt as
   insurance.

---

## 3. The design

### 3.1 The one rule

**The route decides what is *rendered*. It never decides what is *playing*.**

Everything that determines what comes out of the speakers is *session* state and lives above the
router; everything that is about *looking* is page state and may unmount. §5 specifies the line
exactly, because the review found the obvious split line to be in the wrong place.

### 3.2 Pages and URLs

`route.ts` keeps its shape: `Map` lookups rather than object literals (so `/s/x/constructor` cannot
resolve — `route.ts:67,73`), interior empty segments stay `unknown` (`route.ts:90`), `PROJECT_ID`
unchanged (`route.ts:53`), `?server=` carried by `hrefFor` (`route.ts:121`), `?song=` upgraded once
at boot (`route.ts:267`).

`/` **replaces** to `/songs`. The collection gets a name you can mail, and `/` stays free.

| URL | Route | For | Empty / degraded |
|---|---|---|---|
| `/` | — | `replace` → `/songs`. Legacy `?song=` upgrade stays here. | n/a |
| `/songs` | `{kind:'songs'}` | **The collection.** Default view: *On this device* — songs this browser made or opened, from the local index, reconciled against the server. Second view, one click: *Everything on this server*. Search, sort, groups, per-row `⋯`, one primary `+ New song`. | **Genuinely empty:** the first-run card (§4.1) — `Start a song`, three starting points from `presets.ts`, `Open an example`. **Server unreachable, cache has rows:** *"Can't reach cimbaloop.com. These are the N songs this browser has open recently — you can listen to them; editing is paused until the connection is back."* **Unreachable and nothing cached:** *"Can't reach cimbaloop.com, and this browser hasn't got a copy of anything yet. Nothing is lost; try again in a moment."* **Three different empties, because they are three different facts.** |
| `/s/:id` | `{kind:'song'}` | **The editor.** Unchanged as an editing surface. | **Server says no:** *"There is no song at this address on cimbaloop.com. It may have been deleted, or made private since the link was sent."* — one refusal for missing-and-forbidden, keeping `hidden()`'s existence-oracle rule (`access.ts:203`). **Offline, no cached copy:** *"You are offline and this browser has no copy of that song."* **Document in flight:** a skeleton grid plus `opening…` in the strip — never a starter beat, never a spinner over silence if something is already playing. |
| `/s/:id/share` | `{kind:'song', panel:'share'}` | **Share.** Two links with one sentence each, visibility, roles, the going-private warning. A dialog over whatever page is beneath. | `asking the server…` / the server's own refusal, as today. |
| `/s/:id/history` | `{kind:'song', panel:'history'}` | **What happened.** Same treatment. | As today. |
| `/new` | `{kind:'new'}` | **The mailable "make a song" link.** Mints, writes, `replaceState` → `/s/<id>`. No login, no form, no naming step. | Write refused: *"Couldn't start a song on cimbaloop.com."* + retry + `Your songs`. It does **not** drop you into a document that is nowhere. |
| `/s/:id/copy` | `{kind:'copy', projectId}` | **The mailable "here, have this song" link.** A landing card — song name, `Put a copy in my songs` — then `replace` → `/s/<newId>`. **It does not copy on load.** | Source unreadable: *"That song isn't available to copy."* |
| `/i/:code` | `{kind:'invite', code}` | **Invitation redemption.** Reserved now, built in S4. Without it, `private` is a door with no key. | One refusal for invalid/revoked/expired/exhausted (§A1's rule). |
| `/about` | `{kind:'page'}` | What this is, where work lives, who you are, credits, build. A real page. | n/a |
| `/how` | `{kind:'page'}` | The manual. A real page; the editor's `?` deep-links into it. | n/a |
| `/privacy` | outside the SPA | Google's prerequisite, no script, separate Vite input (`vite.config.ts:77`). **Now linked `target="_blank" rel="noopener"`.** | n/a |
| anything else | `{kind:'unknown'}` | A real 404 page with `Go to your songs`. | n/a |

**Deploy consequence.** `DEPLOY.md` §4.2's scoped SPA fallback currently excepts `/s/*` only. It must
also except `/songs`, `/new`, `/i/*`. It must **not** become a blanket fallback — "a typo 404s" is
worth keeping, and the erosion is exactly three prefixes, recorded here rather than absorbed.
❗Do **not** write the matcher as `/s*`: that swallows `/songs` into the song branch.

**Deliberately not routes:** the sound browser, the cell/row/length/spread menus, the song settings
popover, the Strudel source panel, the `Info` ⓘ modals. `route.ts`'s existing judgement holds — these
are gestures inside an edit, and an address puts a history entry between a person and the back button
they meant to press. The rule that settles the next such argument: **a surface gets a URL when a
second person is a plausible audience for it.** Share and history pass (you link somebody to "who can
reach this"); a filter popover does not; `/how` passes as a page and does not need a per-panel URL.

### 3.3 The collection, and the two views

The default view is **On this device**, and the label is the honest one. Its membership comes from a
local index of every project this browser created or opened. That index lives in `localStorage`,
which the pivot calls a cache — so the copy says exactly that and never pretends otherwise:

> On this device. Sign in and your songs follow you to any browser.

The second view is **Everything on this server**, which is `GET /api/shelf` unfiltered — the server's
own answer, with `Yours` / `Shared with you` / `Everyone's` grouping intact (`http.ts:614`).

**Why both, rather than the client filtering the server's answer away.** `access.ts:114` argues, and
tested, that `visitor.list` is `true` **on purpose**: a song somebody mailed you must appear on a
shelf, or closing the tab loses it. The shelf is an *inbox*. A collection page is *what you made*.
Those are different products, and filtering the server's answer in the client would re-litigate a
tested server decision from the losing side — clearing storage would hide a song a friend sent you
while the song sits there fine. Keeping both views keeps the inbox reachable, keeps the server rule
untouched, and puts the honest label on each. **The device view is a view, never a permission**, and
the page says so.

**Row actions are enabled from the server's `can`, exactly as `Access.tsx` does today** — there is no
second copy of the permission matrix, and the collection does not invent one. Which rows are *shown
by default* is the only thing the device view changes.

❗**One hazard this design surfaces rather than creates.** `MATRIX.custodian` is
`{read, edit, write, delete: true, grant: false}` (`access.ts:140`) and every anonymous song is
unowned (`http.ts:824` claims only for `isNamedActor`), so on `cimbaloop.com` any visitor past the
token can list **and delete** every unowned song. That is true today, buried behind an overlay. This
plan promotes a list to a destination, which makes it visible; it does not make it worse, and it does
not fix it either, because that is a server access decision with tests behind it. §10 Q3.

**Scale.** `/api/shelf` is unpaginated and `db.allAccess()` runs per request. The device view needs
no server call to paint, which is what keeps the landing page off that query. The server view is
capped at the first 200 rows with a stated "showing the first 200" line until the endpoint is paged —
**provisional**, and to be measured with `LOAD.md`'s rig (§9 U6).

### 3.4 The editor

Unchanged as an editing surface. Grid, roll, sections, cell/row/length/spread menus, the ⓘ modals:
kept, untouched. What changes around it is the chrome — §6.

### 3.5 The persistent transport strip

Rendered by the session, never by a page. Two densities:

- **mini** (every page but the editor): ▶/■, the playing song's name as a link back to `/s/<id>`, one
  connection word, presence count.
- **full** (`/s/:id`): the above plus loop|song, the four setting chips, undo/redo, `+ add track`, zen.

This is the element that makes P1 legible rather than asserted: you leave the editor and the music is
still there with its name on it. It is also where the fault rule lands (§6, chrome).

### 3.6 The fault rule

Adopted verbatim from the workshop design, because it settles arguments not yet had:

> **A fault that is a *state* belongs to the connection indicator. A fault that is an *event* belongs
> to a transient notice attached to the surface that caused it.**

That retires the single write-only banner on principle. `connecting` / `reconnecting` / `offline` /
`no server` are states. A failed rename, a failed delete, a refused clipboard write are events, and
they get a retry rather than a `dismiss`.

### 3.7 The read cache, specified

A `ProjectStore` **decorator**, not a fifth implementation:

```
cachedStore(httpStore, idbStore, index)
  list()  → server; on ok: write rows to idb + localStorage index, return {fresh}
            on fail: return index rows, {stale, reason}
  read()  → server; on ok: write doc to idb, return
            on fail: return idb doc if present, marked read-only
  write() → server only. On failure the edit is REFUSED with the reason.
            Nothing is queued. (session.ts's argument, unchanged.)
  delete()/rename() → server only, then invalidate the cached row.
```

- **Freshness is a value, not a vibe.** `list()` returns `{rows, fresh: boolean, at}` and the page
  renders the stale banner from it. `useLibrary` gains an explicit status — `loading | ok | stale |
  failed` — and **stops collapsing a failed read into `rows: []`** (`useLibrary.ts:230-234`).
- **The disagreement rule is "server wins", and it is the whole rule.** No merge, no conflict UI.
- **Eviction costs a round trip and nothing else**, which is what lets §8 cut `quota.ts`'s two call
  sites. `quota.ts` itself survives and is called in exactly one place: when a *cache write* fails,
  to explain why.

---

## 4. The flows

### 4.1 First visit — `https://cimbaloop.com/`

1. Shell mounts. `replace` → `/songs`. **No song is minted, no room is joined, no socket opens.**
   (Today a starter beat is minted at `App.tsx:148`, written to the server through the `missing`-join
   adopt dance at `App.tsx:443`, and lands as a phantom row in `Everyone's`. That is cut.)
2. The local index is empty and `GET /api/shelf` returns nothing this browser made. The **first-run
   card** renders: one large `Start a song`, three starting points from `presets.ts`, and
   `Open an example`.
3. `Start a song` is a **user gesture**, so it can do all of this at once: mint (`starterSong()` at
   `song.ts:942` already mints the id), `PUT` it, `pushState` to `/s/<id>`, mount the editor, boot the
   engine, warm the samples, **and start playback**. The gesture that created the song is the gesture
   the `AudioContext` needs, so nothing has to be pressed twice.
4. The editor's title field is focused holding `Untitled`. Typing renames. Not typing is fine.
   **There is no naming dialog and no clash check.**
5. No sign-in prompt appears at any point.

❗**`Open an example` is a bundled preset in `presets.ts`, not a seeded song on the server.** A
read-only server song was not buildable when this was written: `visitor.edit` is deliberately `true`,
so a seeded demo would ship as a globally editable song on the front door. A preset costs nothing,
needs no server change, and cannot be vandalised.

❗**A read-only-for-link-holders row does now exist — `listener`, 2026-08-28 — and the conclusion is
unchanged.** It is a *classroom's* declaration (`CIMBALOOP_LINK=listen`, `SCHOOL.md` §3.1), and this
card is drawn on the public site, where a link still edits. The reason to keep the example a preset
was never only the missing row: a preset needs no server at all.

### 4.2 Return visit

1. `/songs` paints **synchronously** from the `localStorage` index — rows, names, times, no
   `looking…` for anyone who has been here before — then reconciles when the fetch lands.
2. Sorted by *when you last opened it*, which is a fact about you and is what "the one I was in
   yesterday" means once songs have several people in them. Each row also carries `edited 2h ago`.
3. One click opens it. That is **one more click than today** for the commonest intent, and it is the
   price of the list being a destination. §8.

### 4.3 Open a mailed link

| Link | What happens |
|---|---|
| `/s/:id` | Join the room, editor renders. A link is permission to open and edit — the model already in production (`visitor.edit: true`), untouched. The song joins this browser's device index, so closing the tab no longer loses it. |
| `/s/:id/copy` | A landing card: song name, `Put a copy in my songs`. On the press: `read` the source, `duplicateProject` (`library.ts:102`), `PUT` under a new id, `replace` → `/s/<newId>`. |
| `/new` | A song appears and you are in it. Nothing to read first. |
| `/i/:code` | S4. Redeem, then land in the project with a role. |

❗**`/s/:id/copy` requires a click, and that is not fussiness.** Chrome's omnibox prerender runs JS,
and a GET that mutates will fire uninvited. The click also fixes the double-mint: a back-press from
the fresh copy returns to the card, not to a second copy.

### 4.4 Make a song

`+ New song` on `/songs`, `⋯ → Duplicate` on any row, `New song` in the editor's song menu, or
`/new`. **One ceremony, and it is none.** Names stop being unique; ids already are. What replaces
uniqueness as a way to tell two rows apart is `edited 4 min ago`, the search field, and the fact that
you name a thing once you have a reason to look for it later.

### 4.5 Share a song

Three acts, deliberately not collapsed. The share sheet is links-first, permissions-second:

> **Work on it together**
> `https://cimbaloop.com/s/g8f3a1…`  `[copy]`
> Anyone with this link can open this song and change the music.
>
> **Send them a copy**
> `https://cimbaloop.com/s/g8f3a1…/copy`  `[copy]`
> They get their own song. Yours is untouched, and you won't see what they do with it.
>
> **Who can reach it** ( • ) Anyone with the link  ( ) Only people I have named
> **People** you (owner) · Kim (can edit) · 2 here now · `+ Invite` *(S4)*

The difference between the two links **is** the permission model, stated where the links are. That is
what lets `whatYouAre`'s six arms and `whyNot`'s two long refusals collapse into one role chip and one
sentence: *"Sign in to make a song private. A song has to belong to someone before it can be limited
to someone."* The live going-private warning — *"N people have this song open right now…"* — is
**kept verbatim in substance**; it is the best sentence in the app.

❗**Two links is one more than one, and people will send the wrong one.** Nothing enforces the
difference: `/s/:id/copy` is `/s/:id` plus six characters, and a recipient who strips the suffix is in
your live room with edit rights. A weaker capability really wants its own opaque token (`/c/<token>`)
rather than a suffix on the stronger one, and that is a server feature this plan does not build. It
is the thinnest part of the sharing model and it is written down as such.

### 4.6 Find an old song

`/songs` → substring search on name (client-side over the loaded rows), sort by recent / name, the
two views of §3.3, role groups inside the server view. No folders, no tags, no starring, no trash, no
dashboard — every one of those is how the current UI got here.

### 4.7 Work with someone in real time

Unchanged mechanically (R3/R4). Relocated: `Room.tsx`'s cluster dissolves into the strip (status,
presence, name badge, `copy link` → the share sheet, `sync`), and `access` / `log` become links to
`/s/:id/share` and `/s/:id/history`. The two states `work offline` was the only escape from get real
answers:

- **`removed`** — bounced to `/songs` with: *"That song is no longer shared with you. What is on your
  screen is still yours."* + `Save a copy to a file` **and** `Make my own copy`. ❗The second only
  works while you can still `read` the source; once the grant is gone it cannot, so the honest offer
  when the read 403s is the file, and the button says so rather than 403ing in your face.
- **`connecting` that never resolves** — a `connect_error` handler is added (`transport.ts` has none),
  and a connection that has failed says `offline`, promptly, once.

### 4.8 Sign in

The account cluster sits at the right of the header on every page. Three fixes to what exists:

1. **It must render something when `clientId === null`** — `sign-in unavailable` when the server was
   asked and did not answer, nothing at all only in classroom mode where there genuinely is no
   sign-in. Today it renders nothing in both cases (`SignIn.tsx:126`).
2. After sign-in the server view regroups; the device view is unchanged, because it was never about
   the server's opinion.
3. **About stops saying "There are no accounts."**

**What an anonymous person owns, and what changes when they sign in:** §7.

---

## 5. How P1 survives navigation

This is the design most at risk from P1, so the mechanism is specified rather than asserted. Three
claims in the reviewed drafts were checked against source and two were wrong; the corrections are
here.

### 5.1 The split line, drawn where the code actually is

The naive split ("session owns audio and the socket, the page owns the editor") **does not hold**.
`doc` is

```ts
const doc = useMemo(
  () => (transport === 'song' ? songDoc(song, hushed, origin) : sectionDoc(song, live, hushed)),
  [song, live, transport, hushed, origin],
);                                                     // App.tsx:540-542
```

and `live` derives from `sectionId`. So the session is not "audio + socket". **The session is the
playing song and everything that determines what it sounds like:**

`engine` · `song` (via `useSong`/`useHistory`/`replica`) · `sectionId` · `transport` · `hushed` ·
`origin` · `swapMode` · `head` · `warm` · the rAF playhead · `roomId` · `collab` · `account` ·
`store` · `server` · the route subscription · the connection state.

The **page** keeps only what is about looking: `zen`, `menu`, `preset` picker, `showText`,
`transfer`, `relisted`, and `Grid.tsx:279`'s `expanded` (which pitched rows are open as rolls).

❗**Per-song view state must be lifted, or a round trip destroys it.** `expanded`, `zen` and the
section selection are exactly what today's overlay preserves for free. Unmounting the editor to visit
`/songs` and coming back would collapse every roll and reset zen — a regression the collection-first
draft did not notice. Fix: the session holds one small `view: Record<ProjectId, {expanded, zen}>`
record. **Scroll position is deliberately not preserved**, and that is a stated cost.

*(The alternative — keep `Editor` mounted and `display:none` — preserves scroll and focus for free
and was rejected: a hidden subtree still re-renders on every session state change, and anything that
renders per input event while the cyclist shares the main thread is a scheduler problem, not a
performance nicety.)*

So: `Shell.tsx` owns the session and the chrome and never unmounts; `Collection`, `Editor`,
`AboutPage`, `HowPage`, `NotFound`, `NewSong`, `CopySong` are route outlets. `Editor` unmounting is
not the engine unmounting, because the engine was never inside it.

### 5.2 Switching songs is a remount of the document, not a hold

The reviewed draft's rule — *"hold the last delivered document until the incoming one lands"* — was
rejected: it puts two things in charge of one fact, which `useSong.ts`'s own docblock names as this
codebase's recurring bug, and the divergence is unbounded (if B's join never lands, the URL says B
and the speakers play A for ever).

Instead: **`useSong` keeps its non-optional `initial: Song` (`useSong.ts:84`) and lives inside a
`<SongSession key={playingId}>` mounted by the shell.**

- `playingId` is session state and is **not** the route. Navigating to `/songs` does not change it, so
  `SongSession` stays mounted and A keeps playing.
- Opening B sets an `openRequest`. The document is fetched (cache hit: same tick; miss: one round
  trip). **Only when B's document is in hand does `playingId` become B**, which remounts
  `SongSession` with `initial: B`.
- The remount is what makes `switchTo`'s side effects structural instead of remembered. Today
  `App.tsx:1031-1063` has to do them by hand, under a 🛑 block:
  *"A DIFFERENT SONG STARTS AT ITS OWN BAR 1"* — `origin` is an absolute cycle count, so a swap that
  keeps the old origin starts the new song at `(now − oldOrigin) mod newTotal`, mid-chorus, off no
  gesture, with the strip agreeing so it reads as deliberate. A fresh mount starts at bar 1 **by
  construction**, with a fresh `sectionId`, a fresh undo stack, and no stale `preset`/`menu`.
- **There is no nullable `Song`.** Before the first song, `SongSession` is simply not mounted — which
  is also why `/songs` is structurally incapable of changing what is playing. Widening `Song` to
  `Song | null` would break every key derived from it, silently; that is a recorded lesson and this
  plan does not spend it.
- Cold boot of `/s/:id`: the `localStorage` mirror still restores the last-open song synchronously
  (`App.tsx:141`, unchanged), so that case has no flash. A song you have never opened renders the
  skeleton for one read. That is strictly better than today's alternative — the docblock's
  *"renders the starter beat first, flashes somebody else's music over yours, and lands the load in
  the undo stack"*.

❗**The sample warm follows `playingId`, not the route.** `warm(songVoices(song))` is per open song
(`App.tsx:625-630`), and a cold sample's first hit is **discarded, not delayed** (`audio.ts:355-425`).
So the swap must warm B's voices *before* `playingId` flips, in the same wait as the document fetch,
or B's first bar is missing a hit of every new sound. This is the exact wrong-audio-no-error class
this subsystem keeps shipping, and it is why "audition from the list" is **not** in this plan: it
would need a second document, a second warm and a second engine input, and P1 is about edits being
audible, which an auditioned song with no room and no editor cannot deliver.

### 5.3 The three navigations that stop the audio today, and their fixes

| Where | Why it kills the AudioContext | Fix |
|---|---|---|
| `App.tsx:1314` `go online` | `globalThis.location?.reload()` | `serverConfig()` stops being read-once (`App.tsx:155`); the store and socket rebuild live, exactly as they already do when `account.actor` changes. |
| `Room.tsx:228` `work offline` | same | Cut with the offline mode (§8). |
| `App.tsx:1328` privacy link | a genuine document load | `target="_blank" rel="noopener"`. One attribute. |

After those three, **the set of in-app navigations that can stop audio is empty**, and it is empty by
construction rather than by care: every other navigation is `pushState` through `route.ts:168`, and
`Link.tsx`'s `isPlainClick` (`route.ts:242`) still lets modifier and middle clicks through as real
anchors, which opens a second tab with a second session while the first keeps playing.

**Forbidden, and written into the router's docblock:** a `key` on the session that varies with the
route; a `Suspense` boundary or lazy chunk anywhere above the session; a router that remounts its
children on a param change. `main.tsx` continues **not** to use `StrictMode`, for the recorded reason.

### 5.4 The gate, and its negative control

The reviewed drafts proposed asserting `engine.now()` from the page. **That cannot be read**: `engine`
is React state inside `App` and nothing exposes it, and after navigating to `/songs` there is no grid
to read a playhead off. A substitute built on `AudioContext.currentTime` passes on the broken build
too, because `currentTime` advances whether or not the cyclist is ticking. A gate its own negative
control cannot fail is the failure mode this repo names six times.

So the gate is built deliberately:

1. The session publishes a **test-only probe** on `window` behind the same flag `smoke.mjs` already
   relies on: `{ cycle: engine.now(), contexts: <constructed count>, ticks: <cyclist ticks>,
   drops: <'skip query: too late' count> }`. A probe is a thing on the traffic path, which is where a
   guard belongs.
2. `scripts/smoke.mjs` presses ▶ on `/s/A`, then walks `/songs → /s/B → /about → /s/A`, asserting
   (a) `cycle` strictly increased across every leg, (b) `ticks` increased on every leg, (c) `contexts
   === 1` throughout, (d) zero `skip query: too late`.
3. **The negative control is a build that unmounts the session on route change**, and it must fail
   (a), (b) and (c). It is run on day one, before the split is believed.
4. `apps/prototype/src/soak/` grows one case: navigate `/s/:id ↔ /songs` on a loop for ten minutes and
   count dropped ticks. Without it, "the music keeps playing" is an intention rather than a
   measurement.

❗`scripts/smoke.mjs:233-330` currently drives the naming dialog (finds `+ new song`, types a name,
presses Enter, presses Escape). Cutting the naming step **breaks the only thing in this repo that
renders `App`**. It is repaired in the same step that cuts it (§9 U2), not afterwards.

### 5.5 The collection page is a scheduler surface

The list renders on the same main thread the cyclist wakes on, at the exact moment the user is
listening but not editing. Two rules, which are the standing rule applied to a page that did not
exist before: dates are formatted **once per list build**, never per render; the list virtualises
above ~150 rows (**provisional**, to be set from the soak).

---

## 6. Every surface today: kept / moved / merged / cut

### 6.1 Routes

| Today | Verdict | Becomes |
|---|---|---|
| `/` = shelf over the editor (`route.ts:26`, `App.tsx:1699`) | **Moved** | `/` replaces to `/songs`; the collection is a page with no editor beneath and no scrim |
| `/s/:id` | **Kept** | `Editor` is now a route outlet |
| `/s/:id/share` | **Kept**, retargeted | Dialog over whatever page is beneath; §6.6 |
| `/s/:id/history` | **Kept**, retargeted | Same |
| `/about`, `/how` (modals over the editor) | **Moved** | Real pages |
| unknown → modal | **Moved** | A real 404 page |
| `?song=` upgrade, `?server=` carried | **Kept** | Unchanged |
| `/privacy` static | **Kept** | `target="_blank"` |
| — | **New** | `/songs`, `/new`, `/s/:id/copy`, `/i/:code` (S4) |

### 6.2 Addressed surfaces

| Today | Verdict |
|---|---|
| Library modal "Your songs" | **Moved** → `/songs`. Loses its `×`, its scrim, its z-index fight with the banner, and its dependency on an open song |
| Song editor | **Kept** |
| Access panel | **Kept**, now reachable from a collection row without opening the song (§6.6) |
| History panel | **Kept**, same |
| About | **Moved** to a page; `WhereWorkLives` **cut and rewritten**; "Who you are" **rewritten** |
| How the loop editor works | **Kept** as a page; `LibraryHelp` **cut** |
| "No such page" | **Kept**, as a page |
| "That song is not on this device" | **Cut and replaced** by two arms — the server says no / you are offline and have no cached copy. They are different facts |
| Privacy | **Kept** |

### 6.3 Unaddressed overlays

| Today | Verdict |
|---|---|
| Strudel source modal, opened from the transport | **Kept as a dialog, moved** into the song menu (`Show Strudel source`). Deliberately no URL — a link to "the source of a song you cannot open" is a link to a refusal |
| Sound browser, detached, + the `drums`/`pitched` transport pair | **Merged** into one `+ Add track` button; the drums/pitched choice moves inside the browser |
| Song panel popover (name·tempo·grid·key·preset·source·swap·export/import) | **Split.** Four chips that all open the same panel is the clearest small instance of the complaint. After: each chip opens its own popover for its own setting; `name` → the editable title; `source` → song menu; single-song export/import → the row `⋯`; `swap` → §8 item 7 |
| Cell, row, attached sound, length, spread menus | **Kept, untouched.** These name their target and are the part of this UI that was designed |
| Five `Info` ⓘ modals | **Kept, untouched**, including the portal-to-body nesting. (Folding them into `/how` anchors was proposed and rejected: a 200-word definition where you are looking beats a page that scrolls) |

### 6.4 Chrome

| Today | Verdict |
|---|---|
| Header bar, `z-index:21` over the page scrim | **Kept, restructured**: brand · transport strip · account. The z-index hack dissolves — pages are pages |
| Brand mark → `/` | **Kept**, → `/songs`; now the only way home |
| Song chip `song <name>` · `of N` | **Cut.** It is the drawer model in one control, and `of N` counted a server-wide directory |
| `<SignIn>` cluster | **Kept**, moved right, **fixed** for `clientId === null` |
| `<Room>` cluster | **Merged** into the strip; `access`/`log` become links; `copy link` moves into the share sheet |
| `go online` | **Cut** with the offline mode; the connection indicator carries `retry` and does not reload |
| `work offline` | **Cut** (§8) |
| about / how / privacy nav in the header | **Moved** to the `/songs` footer and the account menu; the editor gets a `?` |
| Error banner | **Cut and replaced** by the fault rule (§3.6) |
| Transport bar (12 controls) | **Rebuilt** as the persistent strip, two densities (§3.5) |
| Sections + song strips, Grid, Roll | **Kept, untouched** |

### 6.5 The library, control by control

| # | Today | Verdict |
|---|---|---|
| 1 | `WhereWorkLives` prose at the top | **Cut** from the page. One quiet footer line, plus §7's About paragraph |
| 2 | `save all to a file` | **Moved** into a `Move songs in or out` disclosure at the bottom of `/songs`, renamed `Download all songs`, reframed as portability |
| 3 | `open a file…` | **Moved**, same place |
| 4 | Transfer outcome line | **Kept**, verbatim in substance — `Put back N · M could not be read · K would not fit` is good, specific reporting |
| 5 | `storageLine(storage)` | **Cut** |
| 6 | `ask it to keep them` | **Cut** |
| 7 | `+ new song` | **Kept and promoted** to the page's primary action; creates immediately |
| 8 | `duplicate this one` | **Cut from the page**, reappears as `Duplicate` in the row `⋯`, where "this one" has a referent |
| 9 | `saved HH:MM` | **Cut.** It reported the mirror write. Replaced by per-row `edited N ago` and, in the editor, the strip's connection state — online, the commit *is* the save |
| — | Naming step (label, input, clash reason, create/cancel) | **Cut entirely**, with name uniqueness. `smoke.mjs` repaired in the same step |
| — | Group headings `Yours` / `Shared with you` / `Everyone's` | **Kept**, inside the server view; plus search, sort, and the device/server view switch |
| — | Row: link, name, `when`, `size`, role note, `open` badge | **Kept**, restructured: name · edited · presence dot · role note · `⋯`. `size` cut — nobody browsing music wants bytes. `open` becomes `playing`, because what is sounding and what is shown are now different facts |
| — | Row `✎` rename | **Kept**, inside `⋯`, still inline with Enter/Escape |
| — | Row `✕` delete + confirm | **Kept**, confirm kept — it is the one thing ctrl+Z does not undo. **Split by role**: `Delete` where `can.delete`, `Remove from this device` otherwise (drops the local index entry only, touches nobody else). The open-song special case ("the editor keeps what is on screen, so it would come back the next time it autosaves") is **cut with the behaviour it describes** — deleting the open song closes the editor and returns to `/songs` |

### 6.6 Share and history, opened from a row

❗**The reviewed draft retargeted only `useAccess`, and that is a correctness bug.** `App` renders
`<AccessPanel name={song.name} peers={collab.peers} actorId={collab.actorId}>` and
`<History names={namesOf(song)}>` — all four from the **joined room**. Opening share on row B while
playing A would show B's matrix under A's title and compute the irreversible going-private warning
(*"N people have this song open right now"*) from A.

Fix, in three parts:

1. Both panels take `projectId` and derive everything from it.
2. `name` and `namesOf` come from `store.read(projectId)` through the cache — no room join, no engine
   involvement, and a cache hit costs nothing. A read failure renders the panel's own error state.
3. `peers` cannot come from a room you are not in. `GET /api/projects/:id/access` gains one field,
   `here: number`, from the room registry — a small honest server change, and the warning is
   pointless without it.

**What shipped, U3 + U6.** Parts 1 and 2 were answered by the *route* rather than by a prop: U3 made
the song page addressable per panel (`/s/:id/share`, `/s/:id/history`) and keyed the session on the
document, so a row's `share` is a **link** and by the time either panel renders the joined room, the
title, the names and the engine are all already B's. That is why `Library.tsx` opens these with
`<Link>` and not a panel over the list: navigating is also what makes the panel a place somebody can
be *sent* to, which a modal over a list is not.

Part 3 shipped in U6 exactly as written, and it is the half the route could not fix: `AccessState.here`
comes from the room registry for the project the request names, `AccessPanel` no longer takes `peers`
at all, and `presence.test.ts` proves the count is per project rather than "some room" — two people in
another song's room leave this panel reading 1. The count is deliberately **not** gated on `grant`
(see U6's write-up in §9).

---

## 7. The mailable new-song link

### 7.1 `/new` — "here, make a song"

Mail `https://cimbaloop.com/new`. On arrival:

1. The shell boots. `/new` renders the shell and nothing else.
2. `starterSong()` mints an id client-side (`song.ts:942`) — **no new server endpoint is needed.**
   `PUT /api/projects/:id` creates on first write for any actor past the perimeter (`http.ts:824`),
   and `library.duplicate` already exists for the copy case. `POST /api/projects` and S6's copy
   endpoint are inventions; the existing doors already do this.
3. `replaceState` → `/s/<id>`. **A reload lands on the song, not on `/new`, so refresh cannot mint a
   second song.** A crawler that does not run JS mints nothing.
4. Re-*visiting* the mailed link deliberately makes another song. That is what "here, make a song"
   means.

### 7.2 `/s/:id/copy` — "here, have this song"

A landing card with the song's name and one button, `Put a copy in my songs`. On the press:
`store.read(src)` → `duplicateProject(...)` (`library.ts:102`) → `PUT` under a fresh id →
`replace` → `/s/<newId>`. Requires `read` on the source, which a link-visible song grants.

For the first minute the editor carries one line: *"A copy of **Kim's tune**. Open the original
instead."* — because the one thing this flow can get wrong is that you wanted to join, not fork, and
a link back is cheaper than a confirmation dialog.

**Not built:** copying a *private* song as a template. That needs a capability the matrix cannot
express (`roleOf` has no input for "arrived via the copy link", because the copy link *is* the project
id), so it would be a project flag plus a new route rather than a matrix row. Deferred, named.

### 7.3 What an anonymous arrival owns

**Nothing, in the server's sense, and the UI must say so rather than imply otherwise.**

- The anonymous secret is 128 bits in `sessionStorage`, per tab, per origin (`identity.ts:30-43`) —
  deliberately, as an anti-tracking decision: *"two visits by one person are two actors and nothing
  links them."*
- `http.ts:824` claims ownership only for `isNamedActor`, because ownership must belong to a
  credential that can come back. The 🛑 defect that rule was written against is on the line above it:
  an anonymous owner could flip a song private and close the tab, leaving a permanent 404 with no
  owner alive to undo it.
- So an anonymous song is unowned, everyone reaching it is a `custodian` (`access.ts:172`), and it
  cannot be made private.

What the anonymous arrival *does* get is: the song, the link, edit rights, and a row in **this
browser's device index** so closing the tab does not lose it. The collection page's label is exactly
that — *On this device* — and About says the same. **This is the honest resolution of the
collection-first premise**: the server cannot answer "which of these are yours" for a signed-out
person without a durable identity this repo refused on purpose, so the client answers a narrower
question truthfully instead of a broader one falsely.

### 7.4 What happens when they sign in later

Google sign-in (S3, built; verified against real Google 2026-08-15). On success `account.actor` changes, the
socket reopens and the store is rebuilt (`App.tsx:345`, `useLibrary.ts:130`).

The server view regroups: songs created while signed in land under `Yours`. Songs created anonymously
stay unowned, because ownership is claimed at creation.

**The honest offer on those rows is `Make this mine`, and it is mechanically already available.**
`db.claim` is `UPDATE … WHERE owner_id IS NULL` (`db.ts:821`, and the docblock explains why the check
is in the `WHERE`), and `http.ts:824` simply never calls it except at create. Letting a *named* actor
claim an unowned project they can already read takes the song out of the commons, gives it a
deletable owner, and unlocks `private` — all of which are strictly better than the status quo, and
none of which requires reversing "ownership belongs to a credential that can come back".

❗**The hazard is a shared box**: whoever signs in first can claim a stranger's unowned song, and the
only thing narrowing that is the client offering the button on device-index rows — a view rule, not a
permission. It is **§10 Q2**, and it is not shipped until answered. Until then the fallback is
`Duplicate` → a copy you own, which produces duplicates and is honest about it.

---

## 8. What we cut, and what it costs

1. **The persistence button and the quota line.** *Lost:* the only warning to a browser about to
   evict. *Acceptable because* eviction now costs a round trip. *Retained:* `quota.ts`, called in one
   place — when a cache write fails, where it explains why. The 2026-08-06 storage measurement in
   `DECISIONS.md` stays true; it stops driving a UI.
2. **Local-first, `cimbaloop.offline`, `work offline`, `go online`.** *Lost:* **offline editing**,
   which works today (`canEdit: true` against IndexedDB) and after this does not. This is the largest
   regression in the plan; §10 Q4. *Replacement:* offline is a condition, not a choice — listen and
   read from the cache, edits refused with `session.ts`'s existing reason. There is no mode to switch
   into because there is no longer a mode. ❗Note this also deletes the `Take a copy to work on here`
   escape some drafts proposed: an unreplicated local draft in a store we just declared disposable,
   with the eviction warning removed, is a silent work-loss path. If offline editing comes back, the
   persistence button comes back with it.
3. **The auto-minted starter song at boot.** *Lost:* landing in music, which for a music app is worth
   a lot, and it is the most arguable cut here. *Gained:* the phantom row in `Everyone's`, the
   `missing`-join adopt dance, and "zero songs is a state that heals itself without explanation" all
   go. *Mitigation:* the first-run card, one gesture from a beat — so the brand promise is delivered
   one click later than it used to be.
4. **Name-before-create, and name uniqueness.** *Lost:* a collection where every row has a distinct
   deliberate name, and the good sentence that justified it. *Cost:* two `Untitled`s made the same
   afternoon are told apart only by a timestamp. Also breaks `smoke.mjs` until repaired.
5. **The song chip that goes home, and `of N`.** *Lost:* one-click list access from the editor.
   *Replacement:* the brand mark, which already did this.
6. **`duplicate this one` on the library page.** *Lost:* nothing.
7. **The `swap` mode selector, out of the transport — moved, not deleted.** `PLAN.md` P1 records
   immediate-vs-cycle-aligned as a **live question about feel**, and both modes exist to answer it.
   It moves to a labelled preferences corner. Cutting it outright would answer an open question by
   tidying.
8. **The single write-only error banner.** *Lost:* one place every failure ends up. *Gained:*
   failures that are visible at `/songs`, that distinguish a condition from an event, and that offer
   a retry instead of a `dismiss`.
9. **`size` on a row, `saved HH:MM`, `LibraryHelp`, `WhereWorkLives`, the autosave hint at
   `menus.tsx:1481`, `whatYouAre`'s six arms, `whyNot`'s two.** *Lost:* accumulated explanation. Most
   of it is careful and well argued, and it exists because the model it describes is hard to hold in
   your head. Cutting the model is what lets the prose go.
10. **A read-only example song on the server.** Replaced by a bundled preset (§4.1), because
    `visitor.edit: true` makes a seeded demo globally editable and a read-only role is a new column in
    the most carefully tested security surface in the repo.
11. **Auditioning a song from the collection without opening it.** Two documents, two warms, two
    engine inputs, and a sounding song with no room and no editor — P1 is about *edits* being
    audible, and an audition cannot deliver that. What survives is the strip: what is playing keeps
    playing while you browse.

**And what this design refuses to add:** folders, tags, starring, trash, a dashboard, a second copy of
the permission matrix, and a client-side rule that contradicts a server-side one.

---

## 9. Build order

Each step ships on its own and leaves the app working — the discipline `SONG-MANAGEMENT.md` §9 uses.

**Built so far: U0 – U7** — 2026-08-10. What each actually did, where it differed from the row
below it, and what it left:

- **U0 · done.** Verified in a browser with the relay stopped: the page now says *"Could not reach the
  server (websocket error). Your songs are on the server, so they are not lost."* The root cause was
  that no event existed for "the server is not there" — socket.io emits `disconnect` only for a
  connection that *was* established — so `connecting` had no exit. `onUnreachable` is that exit.
  Q3's `custodian.delete` narrowing landed in the same pass (server-side, `access.ts`).
- **U1 · done, and smaller than written, per Q5.** `Chrome.tsx` (the frame every page renders),
  `Editor.tsx` (the song page), `Collection.tsx` (the `/songs` outlet), `App.tsx` (the shell). The
  editor unmounts when you leave it and **stops the scheduler on its way out** — one effect cleanup,
  which is also what the ■ button now does, so there is one owner of the engine's life. The per-song
  `view` record was **not** built: with the music stopping there is no session to preserve it in, and
  `zen`/`expanded` dying with the page is recorded as a stated cost rather than half-built.
  Gate: `scripts/smoke.mjs` step 4 walks `/songs → /s/:id → ▶ → /songs → /about → /how → /typo`, and
  its **negative control** (delete the teardown) fails exactly one check. That control initially
  *passed*, because `boot` counts an engine before `warm` resolves and the harness navigated inside
  that window, where a different correct path stops it; the step now waits for the button to read
  `stop`. A gate whose control cannot fail it is the failure this repo has recorded six times.
- **U2 · done.** `/songs` is a real address (`/` is an alias that replaces to it) and a real page —
  `.page` in the shell's flow, no scrim, no `×`, no z-index fight. Cut: the naming step and name
  uniqueness with it, `duplicate this one`, `storageLine`, `ask it to keep them`, `WhereWorkLives`'s
  paragraphs, `saved HH:MM`, the `open` badge, per-row byte size on the row, and the header's song
  chip. Added: a row `⋯` that expands the row with rename · duplicate · share · history · delete, and
  a `Move songs in or out` disclosure at the foot. A new song is created immediately and named
  `new song`/`new song 2` from the list rather than `first beat` forty times over. `smoke.mjs` steps
  2 and 3 were rewritten onto what replaced the naming field: the row rename, which is the same
  keyboard claim on the surface that still has one. `DEPLOY.md` §4.2's matcher gained `/songs` —
  spelled exactly, never `/s*`.
- **U3 · done, and Q5 moved the gate.** `Editor.tsx` is two components: the page owns the engine,
  which document is under it (`handOver`) and the person-level `transport`/`swapMode`; `SongSession`
  is keyed on `playing.projectId` and everything per-song restarts with it. `switchTo`, `adoptSong`
  and the offline route effect — 150 lines whose job was to make one document look like another,
  plus a second effect that noticed the address disagreeing *one render late* — are gone. `origin`
  survives only as a **seed**, `useState(() => Math.ceil(engine?.now() ?? 0))`: a fresh mount's zero
  is the same mid-chorus start by another route. The document and the address now change in one
  commit, inside `handOver`, so the disagreement the deleted effect existed to repair is unreachable
  rather than repaired.
  ❗**The acquire effect runs online too, which it did not before.** Online the join *was* the load,
  so the document arrived after the room and there was nothing to warm from. It costs one `GET` the
  join is about to repeat (§5.2 accepts it by name) and buys the warm plus one shape instead of two.
  Two consequences, both handled: the session is **not mounted at all** until the document for the
  address is in hand (mounting the mirror's song under somebody's link would join *that* room and ask
  the server to create it), and "That song is not on this device" — true only while the effect was
  offline-gated — became a lie on a server, so it is now two sentences.
  ❗**One thing crosses the remount on purpose:** `Resume`, the preset picker's anchor and chip.
  Auditioning is a run of switches and every other swap wants the opposite.
  Gate: **`smoke.mjs` step 5**, the preset audition — the only path left that swaps a document
  without leaving the page, since Q5 routes "open B from the collection" through `/songs`. Four
  checks, each the control for another, and **both negative controls were run**: delete the `key` and
  the address moves while the chip still reads the old song; key the shell's `<Editor>` on the route
  instead and the census reports `live: 0`, which is the gap. The audible half of the plan's gate —
  *the first bar has every hit* — is **not** automated: `engine-swap.test.ts` holds the ordering
  (`await warm` before `setPlaying`, with its own control), and hearing it is still a person's job.
  Verified in a browser in **both modes** — which took finding out that `.env.development` had made
  five earlier "offline" runs online (`docs/lessons/guards-and-tests.md`).
- **U4 · done, and D22 is appended.** `cachedStore.ts` is the decorator; `listIndex.ts` is the
  `localStorage` summary index that lets `/songs` paint in its first frame, seeded in a `useState`
  initialiser for the same reason `useState(loadSong)` is. `useLibrary.listing` gained **`stale`** —
  not a kind of failure: the rows are real, they were true at `freshness.at`, and the server is what
  could not be reached. Three empties now, each with its own sentence and a **retry** rather than a
  `dismiss`.
  ❗**Freshness went on the decorator, not on `ProjectStore.list()` where §3.7 drew it.**
  `ProjectStore` is implemented four times and one of those is the **server's own store**, where "did
  this come from a cache" has no meaning and `http.ts` would unwrap a field it can never read. D14's
  five methods are a commitment the server keeps; growing them for a browser-cache concern is the
  wrong direction. `isCached()` is the one narrowing the one caller does.
  ❗**Cut at both ends:** `cimbaloop.offline`, `work offline`, `go online`, `ServerConfig.offline`,
  `askToPersist`, `storageLine` and the storage sentence. `quota.ts` survives with exactly one caller
  — the cache, when a **cache write** fails — and a test asserts it stays exactly one. Nine correct
  `askToPersist`/`storageLine` tests were **deleted** rather than left passing against unwired code:
  a suite asserting the careful behaviour of code with no callers is how a cut gets quietly undone.
  ❗`work offline` was the only escape from `removed` (a withdrawn permission, which never
  self-heals). Its replacement is `download`, beside the tempo, and `roomState` now says so — a file
  on disk is a durable claim and a copy in IndexedDB is not.
  Gate: `cachedStore.test.ts` — 17 behavioural tests over two `memoryStore`s, **four negative controls
  run**, each failing exactly one check: fall back on a *deleted* song, queue a refused write, answer
  a first visit with an empty shelf, ignore whose index it is. And a browser pass with the relay
  **killed under a loaded page**: 13/13 — the rows stay, the line says *"Showing the list as it was
  just now — the server is not answering"*, the song opens from the cache, the editor is held, and a
  first visit with no index reports a failure rather than an empty shelf. `smoke.mjs` 20/20 in both
  modes.
  ❗**§2 cost 3 is NOT discharged.** Every cold read is now a network read, and `LOAD.md`'s rig has
  not been re-run for it. D22 records the design, not that measurement.
- **U5 · done, with Q6's rate limit in the same step.** `Arrive.tsx` holds both landings; `route.ts`
  gained `{kind:'new'}` and `{kind:'copy'}`, each its own kind — `copy` is deliberately **not** a
  `Panel`, because filed there it would have opened the live room behind a card offering a copy of it.
  The share sheet is links-first: two links, each with the sentence that *is* its permission.
  `Library`'s empty state became the first-run card, its three starting points derived from
  `PRESETS`'s genres rather than a hand-written list of ids that rots into buttons that start nothing.
  🛑 **A real defect, found in a browser and not by any of 2 006 tests:** `/new` used the shell's
  existing `push`, so `/new` stayed in the back stack — open it, reload, press **Back**, and you are
  handed a *second song* by the button that means "go back". §7.1 wrote `replaceState` for exactly
  this; the reload half was guarded and the back-button half was not. `startSong` now takes
  `push | replace` and both arrivals pass `replace`. The check that found it is a **count**, not a
  path: after Back the address is `/s/<something>` either way, so the path-only check passes on the
  broken build — which the negative control demonstrates.
  ❗**Q6 is answered in code, not deferred.** `mint.ts` limits **creations** per source per hour
  (`CIMBALOOP_MINTS_PER_HOUR`, default 120) at the one place that can tell creation from saving —
  `db.access(projectId) === null`. Saving an existing song is never limited, and half of
  `mint.test.ts` is about that, because a limiter that throttles the autosave arrives as *"it stopped
  saving my work"* with no gesture to connect it to. The limit runs **after** the permission check, so
  it cannot tell an unauthorised caller whether an id exists. `CIMBALOOP_TRUST_PROXY` is off by
  default: a header a client can set is not an identity.
  Gate: 15/15 in a browser against a real relay — `/new` lands in a song, a reload does not mint a
  second, **Back** does not mint one either, `/s/:id/copy` asks before forking and offers the original
  beside the button, the copy lands exactly once, the source is untouched, and the editor says whose
  copy it is. Plus `mint.test.ts` (11) and `route.test.ts`'s new parse/round-trip cases.
  ❗**`every Route kind is answered by something` was a hand-written list of four and stayed green**
  when `new` and `copy` were added — it would have stayed green if neither outlet had been written.
  It is derived from `route.ts`'s union now, with the count asserted.
  ❗**Not built, and named:** §4.5's own caveat stands — `/s/:id/copy` is `/s/:id` plus six
  characters, and a recipient who strips the suffix is in the live room with edit rights. A weaker
  capability wants its own opaque token (`/c/<token>`), which is a server feature this does not build.
- **U6 · done.** `shownRows(rows, view, seen, query, sort)` is **one pure function** — the view, the
  search and the sort compose, and composing them at two call sites would let two of them run in two
  orders. That order is not cosmetic: searching a list you are *not looking at* and then drawing what
  was found is a search box that appears to work and quietly returns songs from the other view.
  `seen.ts` (`cimbaloop.seen`, 500 ids, bounded like every other `localStorage` writer here) is what
  the device view is made of.
  ❗**Two views rather than one filtered server answer, and that is a decision about `visitor.list`.**
  `access.ts` decides — and is tested on — that a link-holder may list, so `GET /api/shelf` is an
  **inbox**: everything on this server you are allowed to see, which on `cimbaloop.com` is every song
  anybody has ever made. A collection is *what you made*. Filtering the server's answer down to that
  in the client would re-litigate a tested server decision from the losing side; keeping both and
  letting the person say which they mean does not.
  🛑 **Ids and timestamps, never names.** The names on screen come from the server's listing, which is
  already filtered by whoever is asking, so a signed-out browser on a shared machine can only draw
  rows the server was willing to hand it. `listIndex.ts` avoids the same leak by keying on the actor;
  `seen.ts` avoids it by not holding the data at all, which is the stronger of the two.
  ❗**An empty `seen` list shows everything rather than nothing.** A brand-new browser opening a
  mailed link has no recorded ids and a full server listing; an empty device view there reads as
  *"your songs are gone"* — the exact sentence §3.3's three empties exist to prevent, arriving through
  the **default view** instead of through a failed read. A device view that *has* ids and matches none
  of them stays empty, because that is a true statement about a filter.
  ❗**`here: number` moved the peer count to the server**, and `AccessPanel` no longer takes `peers`.
  `peers` is the count for *the room this browser joined*, which is the same song only for as long as
  the panel cannot be opened for another one — and §6.6 is precisely about it being opened for another
  one. The number sits under the one irreversible sentence in the app (*"Making it private removes
  everybody here…"*), so a count about the wrong project is a wrong reason to press a button that
  cannot be unpressed. It is **not** gated on `grant`: it is a count with no names in it, anyone who
  may read can learn it by joining, and withholding it would leave the non-owner's panel silent where
  the owner's warns. Still a count and never a roster (invariant 10).
  Gate: **21/21 in a browser over a 201-song relay** — the shelf renders whole; a search finds the one
  needle and says *"No song here is called “wombat”"* rather than showing an empty shelf; A–Z and
  recent are different lists; a browser that has opened nothing is shown everything and a browser that
  has opened one song is shown that one; **share opened from row B lands on B, draws B's name and
  offers B's two links** while a different song is the one this browser last played; and with two
  other tabs in *that other* song's room, B's panel is told **1** and the other song **2** — the
  per-project split the field exists for. Plus `shelf.test.ts` (13) and `presence.test.ts` (4), whose
  own control asserts the count is not merely "some room".
  ❗**Zero dropped scheduler ticks across that run, and the counter was proven able to see one.**
  The plan's gate says "in the soak"; under Q5 the collection page is **silent**, so a 200-row shelf
  cannot drop a tick by rendering — the window that can is the *transition*, opening a song out of a
  long list and coming back, which is what was measured. The negative control emits one
  `skip query: too late` from the page and watches the count go to 1; without it "zero" is
  indistinguishable from a listener that was never wired.
  ❗**Found while building the fixture, and it is not a defect:** a seeded `updatedAt` does not
  survive a `PUT`. The server stamps the **row** at save time (`room.ts`'s note on why the row rather
  than the document carries it), so "recent" is genuinely when the server was last written to. A
  separate check confirmed the other half: **opening a song does not bump it** — `checkpoint()` runs
  only when the room is dirty, so looking at somebody's song does not reorder everyone's shelf.
- **U7 · done, and the plan is complete.** The invitation half is built; `Make this mine` is **not**,
  because §10 Q2 was put to the owner on 2026-08-10 and came back **no** — the shared-machine outcome
  is irreversible and `Duplicate` already answers the need. §10's Q2 section has the argument.
  `project_invite`, four routes, `/i/:code`, and the panel's second list. `private` has a key now.
  🛑 **A redeemable capability, not a bearer token.** The code is exchanged **once** for a per-actor
  grant; it is not re-presented on every request. That is what makes an individual revocation mean
  anything — a re-presented code pasted into a class chat is a permanent editor seat for everybody
  who scrolls back, and "disinvite one person" becomes impossible without cutting everybody.
  🛑 **128 bits from a CSPRNG, and the table stores only the SHA-256.** The width is pre-registered
  because the hashing is worthless without it: a digest of a six-character invite is a rainbow table,
  and it would *read* as protection. The consequence people see is that a code is **shown once** —
  re-sending means minting a new one, which is also correct: one you cannot re-read is one you cannot
  leak twice.
  ❗**The rule bent knowingly:** `http.ts` says a secret belongs in a header, never a path — and an
  invitation *is* a link somebody pastes into a chat, so a header-only one cannot be sent. What
  follows from bending it is the defaults: **one use, seven days**, so a leaked log line is a spent
  capability.
  🛑 **Check-use-and-grant is one transaction with every condition in the `UPDATE ... WHERE`.** A
  check above the write is a `max_uses` that two simultaneous redemptions both pass. Same shape as
  `claim` and `takeLock`, and for the same reason.
  🛑 **One refusal for invalid, revoked, expired, exhausted and deleted** — asserted byte for byte
  across all five, because distinguishing them tells a stranger which codes are real. The *listing*
  distinguishes them, and only there: its reader is the person who minted them.
  ❗**Two lists in the panel, not one — §A2.** *People* is who is in; *invitations* is what will let
  somebody else in. Revoking one does not revoke the other, and the panel says so where the button
  is. Collapsing them is what makes *"I revoked the link and they are still editing"* inevitable.
  🛑 **§10.1's sentence is said, in the song, in the first frame.** An anonymous redeemer's grant is
  real and **ends with the tab**; the editor draws *"You are in for this session… sign in to keep
  it"* beside the line a copy gets. The failure this exists to prevent is **silence**, which reads as
  durable — the one thing §10.1 says must not be built.
  ❗**`/i/:code` replaces rather than pushes**, for `/new`'s reason with teeth: a redemption *spends
  a use*, so Back would be a second redemption and, on a single-use code, a refusal for a link that
  worked a minute ago. Measured — the check is the **use count**, not the address.
  ❗**The privacy page gained a row and the guard is what asked for it.** `privacy.test.ts` enumerates
  the schema's columns and fails on any the policy does not account for; `project_invite`'s ten
  landed there before they were allowed through the allow-list. 🛑 **`cimbaloop.com/privacy` is now
  behind the repo** — it must be redeployed with this, and `DEPLOY.md` §7.6 puts the policy *before*
  the feature it describes.
  Gate: **22/22 across four real browsers** (`identity.ts`'s own lesson: two tabs share `localStorage`,
  so a one-browser test would have the invitee holding the inviter's account). A signed-in owner makes
  a song private; a second browser is refused; the invitation lets it in and says the seat is
  session-scoped; Back spends no second use; withdrawing a *live* invitation stops a fourth browser
  while leaving the person who already used one in place; and a **named** redeemer still has the song
  after its browser is killed and replaced — with the control that a fresh anonymous browser is still
  refused. Plus `invites.test.ts` (21) with **five negative controls run**, each failing exactly the
  checks it should: one refusal, project-scoped revoke, the use counter, the hashing, and the
  identity requirement.
  ❗**A liveness rule now exists in two languages** — the `UPDATE`'s `WHERE` and `inviteState` — because
  only the first can be atomic and only the second can be drawn. They are compared directly over
  eight fixtures, with a control asserting the fixtures land in more than two different states.
  ❗**Not built, and named:** a spent single-use invitation cannot be withdrawn — there is nothing
  left to withdraw, and the panel correctly offers no button. That is right, and it means "stop that
  link" is only ever about people who have **not** arrived yet.

| | Work | Gate |
|---|---|---|
| **U0** | **Fix the lies, no restructuring.** `useLibrary` status (`failed ≠ empty`); the banner out from under the page scrim; `SignIn` rendering when `clientId === null`; About's "there are no accounts"; a `connect_error` handler so `connecting` cannot stick; the privacy link `target="_blank"`. | Kill the relay, load `/`, and read a **true** sentence. `connect_error` proven by a run against a dead port. |
| **U1** | **Split `App` into `Shell` (session, §5.1) + route outlets.** No new pages, no new behaviour: `/` still renders the shelf, as an outlet. Lift the per-song `view` record. | `smoke.mjs` navigation walk **with its negative control** (§5.4) — the control build must fail (a), (b), (c). |
| **U2** | **`/` → `/songs` as a real page.** Row `⋯` absorbs duplicate / rename / delete / share / history. Cut the naming step, the storage line, the persist button, `WhereWorkLives`, `duplicate this one`, the song chip. **Repair `scripts/smoke.mjs:233-330` in this step.** | The four complaints in the brief are each demonstrably answered in a browser. `smoke.mjs` green. |
| **U3** | **`SongSession` keyed on the playing document** (§5.2), with the warm-before-swap wait. `switchTo`, `adoptSong` and the offline route effect deleted as redundant. | Swap a document without leaving the page: no gap, it starts at **its own bar 1**, first bar has every hit. Controls: drop the `key` (the address moves, the document does not) and key the shell's `<Editor>` on the route (the engine dies). |
| **U4** | **The pivot.** `cachedStore` decorator + the `localStorage` listing index; `config.ts` doctrine rewritten; D22 appended; `httpStore.ts`'s caveat edited to a decision; cut `cimbaloop.offline` / `work offline` / `go online`; the three empties; the About paragraph. **The prose lands with the mechanism it describes, not before it.** | Relay down: playback continues, the listing paints from cache and is marked stale, editing is refused with a reason, and every sentence on screen is true. |
| **U5** | **`/new` and `/s/:id/copy`** (client-side, no new server endpoint), the first-run card, the bundled example preset, the share sheet's two links. | A mailed `/new` puts a stranger in their own song, and a reload does not mint a second. A mailed `/s/:id/copy` needs a click and leaves the source untouched. |
| **U6** | **Search, sort, the device/server views**, `here: number` on the access response, share/history from a row (§6.6). | A 200-row collection is navigable with **zero** dropped ticks in the soak. Share opened from row B shows B's name and B's peer count. |
| **U7** | **S4 invitations** (`/i/:code`), and `Make this mine` **if and only if** §10 Q2 is answered yes. | ▸ **BUILT 2026-08-10.** `private` stops being a door with no key: 22/22 across four real browsers, both tiers. `Make this mine` is **not** built — Q2 came back **no**, so `Duplicate` stays the answer. |

---

## 10. Open questions for the owner — **ANSWERED 2026-08-10**

The six below were put to the owner on 2026-08-10. All are now decided; the answers are recorded
here with what each one supersedes, because two of them change sections written above.

| | Question | Answer |
|---|---|---|
| 1 | Signed-out collection | **A labelled device view** — "songs this browser made or opened". As planned (§3.3). |
| 2 | `Make this mine` on an unowned song | **No — `Duplicate` stays the answer.** Asked and decided 2026-08-10. See below. |
| 3 | `custodian.delete` | **Restricted to never-edited songs.** See below. |
| 4 | Offline *editing* | **Not required.** The owner's own framing is the pivot's source ("we mainly need to support the case where you're online"), so §2 stands. |
| 5 | Music on leaving a song | **It stops.** ❗This *reverses* §3.5 and §5. |
| 6 | `/new` minting | **Rate limit before the link is mailed to anybody** (§7.1). ✅ **Built in U5** — `mint.ts`, creations only, `CIMBALOOP_MINTS_PER_HOUR`. |

### Q5 supersedes §3.5 and §5 — the music stops when you leave a song

The plan assumed audio survives navigation and built a persistent transport strip to say what was
making the noise. The owner chose the other reading: **P1 is about edits never needing a submit, not
about audio outliving the song it belongs to.** Silence on leaving is kinder, and a person browsing a
list is not editing anything.

What this changes, concretely:

- **§3.5, the persistent transport strip: cut.** Nothing plays outside a song, so nothing outside a
  song needs a stop button.
- **§5 becomes much smaller.** P1 has to survive *edits* and *section switches*, which is where it
  always bit; it no longer has to survive a route change. The editor may unmount when you leave.
- **§5.2's `SongSession key={playingId}` remount still stands, and for its other reason**: switching
  from song A to song B *within* the editor must not carry A's `origin` into B (`App.tsx:1049`).
- **§5.3's three navigations that kill the `AudioContext` still matter** — they kill it *while you are
  in a song*, which is still a P1 hole. The privacy link is fixed (U0); `go online` / `work offline`
  are cut with the offline machinery in U4.
- **The hoist in §5.1 is still worth doing**, but now for routing clarity rather than to keep a
  scheduler alive across pages. U1 shrinks accordingly.

### Q2 — no `Make this mine`, and the reason is the shared machine

The mechanism exists and is safe in itself: `db.claim` refuses in its `WHERE` when there is already
an owner, in one statement, so two people racing cannot both win. What the owner rejected is not the
race — it is the **outcome of the winner**.

Ownership is claimed at creation and **never afterwards**, deliberately (`access.ts`), so a claim is
irreversible by construction: there is no un-claim, and after it everybody else on that song drops
from `custodian` to `visitor`. On a shared machine — the classroom this project is aimed at — that
makes *whoever signs in first* the permanent owner of a song somebody else made, with no undo and no
person able to grant it back. `7239d8e` is the same shape already measured from the other side: a
song owned by a tab that closed, undeletable by every human alive.

So the answer to *"I want a song that is mine"* stays **duplicate it while signed in** — §7.4's
route, which `whyNot` already names in the panel rather than sending people to a sign-in button that
cannot help them. It costs a copy, and a copy is a thing you can throw away.

❗**`db.claim` therefore has no caller among the routes and keeps its tests.** That is deliberate and
worth stating, because an unused method reads as an oversight: it is the mechanism S0.5's migration
needs and the one a future *transfer* would build on. What is not built is a **door** to it.

### Q3 — `custodian.delete` restricted to songs with no events

❗**The naive form of this is a known, measured regression and was rejected.** "Only the browser that
made it may delete it" cannot be built: `identity.ts` keeps the anonymous secret in `sessionStorage`
**per tab, deliberately**, so the maker is unidentifiable once the tab closes. Commit `7239d8e` — *"A
song nobody could delete, because the tab that owned it closed"* — is exactly that failure, measured
on the dev database, and the `custodian` row is the fix for it (`access.ts:120-133`).

So the restriction is on the *song*, not on the actor: **a custodian may delete an unowned project
only while it has no events** — never edited, i.e. the boot litter of task #11 and nothing anybody
made. The costs are stated rather than discovered:

- An **edited, unowned** song becomes undeletable by anyone, for ever. That is the `7239d8e` failure
  narrowed to songs somebody actually worked on, and it is accepted deliberately: undeletable is a
  better failure than a stranger destroying work.
- The row's job **shrinks over time** rather than growing, because task #11 stops the litter being
  created at all. If #11 lands first this row protects almost nothing — which is the point.
- Signing in remains the way to get a song you can delete, which is what §7.4 already says.

---

### The original questions, as asked

1. **Is a signed-out person's collection "songs this browser made or opened" (a labelled device
   view), or must you sign in to have a collection at all?** This plan assumes the first, because
   anonymous is first-class and the anonymous secret dies with the tab by design (`identity.ts:30`).
2. **May a signed-in person claim an unowned song they can already read (`Make this mine`)?**
   `db.claim` already expresses it safely; the hazard is a shared box, where whoever signs in first
   can claim a stranger's song. Yes/no decides whether U7 ships it or whether the answer stays
   `Duplicate`. ▸ **Answered no, 2026-08-10.**
3. **Should `custodian.delete` survive now that a listing is a destination?** Today any visitor can
   delete any unowned song on `cimbaloop.com` (`access.ts:140`). That is a server access decision with
   tests behind it, and it is the one hazard this plan makes *visible* without fixing.
4. **Is offline *editing* required?** Schools with bad wifi is the case. If yes, the pivot is wrong at
   its centre, the local-first machinery must stay, and this plan reduces to the routing changes plus
   U0.
5. **Does leaving a song keep the music playing?** This plan says yes and puts the transport strip on
   every page to say what is making the noise. There is a real argument that P1 was only ever about
   edits and that stopping on exit is kinder.
6. **May an anonymous stranger mint unlimited songs on `cimbaloop.com` via `/new`?** If no, `/new`
   needs a rate limit or a perimeter token before the link is mailed to anybody, and the "no login"
   promise narrows.

---

## Files worth reading before building any of this

`apps/prototype/src/loop/App.tsx` (`:141` the flash-free initialiser, `:540` the `doc` memo,
`:1031-1063` `switchTo` and the 🛑 origin block, `:1314` the reload) ·
`apps/prototype/src/loop/useSong.ts` (`:84` the non-optional `initial`) ·
`apps/prototype/src/loop/useLibrary.ts` (`:230-234` the failed-read defect, and the two-write
rationale at the top) · `apps/prototype/src/loop/httpStore.ts` (`:12-22` the caveat this pivot turns
into a decision) · `apps/prototype/src/loop/config.ts` (`:4` the doctrine being rewritten) ·
`apps/prototype/src/loop/identity.ts` (`:30-43` why the anonymous secret is per tab) ·
`apps/prototype/src/loop/transport.ts` (`:171` the only `socket.on`, and the missing `connect_error`) ·
`apps/prototype/src/loop/Grid.tsx` (`:279` `expanded`) · `apps/prototype/src/engine.ts` (`:137-143` —
cps **is** carried by the hot swap; a reviewed draft claimed otherwise) ·
`apps/server/src/access.ts` (`:111-124` the arguments this plan declines to reverse, `:140` the
commons row) · `apps/server/src/http.ts` (`:592-630` the two listing doors, `:824` the ownership
claim) · `apps/server/src/db.ts` (`:821` `claim`) · `scripts/smoke.mjs` (`:233-330` the naming dialog
this plan breaks and must repair).
