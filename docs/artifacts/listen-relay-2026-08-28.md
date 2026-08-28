# A `listen` relay, in a browser — 2026-08-28

D33 shipped on 2026-08-28 with `commons.test.ts` (13 tests, every case against its control on an
ordinary relay) and `access.test.ts`. **Neither of them is a browser**, and D33's own finding was
that the client had been drawing an editor the server refused — so the half worth seeing is the half
a test cannot: what a pupil holding the link actually gets on screen.

This is that first render. It also exercises the shelf's row-level `can`, which shipped the same day.

## The rig

```bash
# a classroom relay: a link to a song somebody OWNS opens and plays it
PORT=8812 CIMBALOOP_DB=/tmp/listen.sqlite CIMBALOOP_LINK=listen npm start --prefix apps/server
VITE_CIMBALOOP_SERVER=http://127.0.0.1:8812 npm run prototype -- --port 5197

# a song owned by a pupil's resume slip — the only kind D33 narrows, since an unowned song
# has nobody to belong to (`7239d8e`) and stays everybody's
curl -X PUT http://127.0.0.1:8812/api/projects/<id> \
  -H 'content-type: application/json' -H 'x-cimbaloop-actor: cr1.0123456789abcdef0123' \
  --data @song.json
```

Then open `http://localhost:5197/s/<id>` in a browser that has presented no credential — which is
every pupil in the class who was sent the link.

The boot banner is the first thing that says so:

```
  link      CIMBALOOP_LINK=listen — a link to a song somebody owns opens and plays it
            and does not change it. Editing together is an invitation the owner mints;
            a song nobody owns is still everybody's, because nobody is there to own it.
```

## What the relay says

| Caller | Role | `can` |
|---|---|---|
| the slip that made it | `owner` | read · edit · write · delete · grant · list |
| anybody else with the link | `listener` | read · list |

## What the browser does with that — headless Chrome, 6/6

```
  ok   the song opens for somebody holding the link
       state: {"held":"shell shell--held","gridInert":true,"arrInert":true,"lit":37}
  ok   the shell is drawn as held, because the relay said listen
  ok   the grid is inert
  ok   and so is the arrangement strip
  ok   keys painted nothing (37 lit before and after)
       menu: {"del":true,"ren":true,"note":"listen only",
              "title":"You cannot delete this song. Open it and its share panel says what you may
                       do with it, and why."}
  ok   the shelf refuses delete and rename, before the press
```

Three separate claims, and each was a defect at some point this month:

- **`shell--held` and both `inert` roots** — D33's fix, which is that `canEdit` asks the *server*
  (`mayEdit` on the join ack) rather than deriving "socket up and document present". The arrangement
  strip is checked separately because `held.test.ts` exists for the day it was the one thing not
  held, under a stylesheet rule naming a class the markup does not have.
- **Real keys paint nothing.** `inert` is what makes that true for the mouse *and* the tab order;
  `CollabSession.send` refusing when `mayEdit` is false is what makes it true for a path with no
  control on it at all.
- **The shelf row refuses before the press.** The row carries the server's `can` as of this morning;
  before that, `delete` and `rename` were drawn on every row for every role, and a listener pressing
  delete got the app's only confirmation and then a `403`.

## What this does not show

- One browser, headless, on loopback. The *sentence* a pupil reads in the access panel is checked by
  `smoke.mjs` step 6 on an ordinary relay; that it reads correctly **on a listen relay** is still
  unseen, because the panel's wording for `listener` has only ever been asserted as a string.
- Nothing here is a classroom. `SCHOOL.md` §4's pilot is the gate, and this is one machine.
