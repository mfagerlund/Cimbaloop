# Browser spikes — B, D, S1

First run: **2026-08-03**, on `asus2024` (Windows 11), by the project owner.

> **Not the vertical prototype.** These are instrument readings taken by us. Phase 0's exit
> criterion still requires a playtester who is not us, and that item is untouched.

Status: **S1 answered ✅ · B answered qualitatively ✅ · D answered ✅.** *Every* O8 comparison on
the first D page was built so that it could not discriminate, including the pair written to
replace the first one that failed that way. Rebuilt against the mechanism in superdough's source
and re-run, giving all three results: **O8 confirmed** in its strongest form (a `gain(0)` layer
audibly changed a layer that was not muted), **P9 confirmed as the fix** (distinct orbits
isolate), and **the ghost needs its own orbit** (P4).

---

## S1 — is a spinning sandboxed frame killable from a responsive parent? ✅ **Yes**

`specs/security.md` §7 called this the load-bearing unknown for Tiers B and R: a tight
`while(true){}` never yields, so no cooperative deadline inside the frame can fire and the killer
must be on another event loop. Tier N is safe by construction (`Worker.terminate()`); Tiers B/R
cannot use a Worker because `AudioContext` lives on the frame's main thread, leaving
`iframe.remove()` from the parent as the only kill — which requires the parent to still be
running while the frame spins.

Victim: byte-identical source in both cases, spinning 10 s, killed at 2 s. Parent runs a 20 ms
heartbeat and records the longest gap between ticks.

| Case | Parent kept running | Kill worked | Longest parent stall |
|---|---|---|---|
| Tier B/R — sandboxed iframe + `remove()` | yes | yes | 34 ms |
| Tier B/R — sandboxed iframe + `remove()` | yes | yes | 34 ms |
| Tier N — Worker + `terminate()` | yes | yes | 34 ms |
| Tier N — Worker + `terminate()` | yes | yes | 31 ms |
| Tier N — Worker + `terminate()` | yes | yes | 31 ms |

Session heartbeat across everything: **2291 ticks, longest stall 49 ms.**

**`sandbox="allow-scripts"` without `allow-same-origin` gets its own event loop here, and the
kill is real.** The parent stayed responsive through a 10-second tight loop and `remove()` stopped
the victim before it finished on its own — the distinction the spike was built to catch, since a
"kill" that merely outlasts the victim is not a kill.

Three caveats that travel with the result.

- **One browser, one platform.** Whether a sandboxed frame gets its own process is a browser and
  OS decision the page cannot request — the spike says so in a comment and it is not rhetorical.
  This must be re-run on every browser the game claims to support before §7 stops being
  conditional. The page now prints its user-agent next to the table for exactly this reason.
- **34 ms is not zero.** Two audio frames at 60 Hz. It does not threaten P1, and the reason is
  structural rather than lucky: in Tier B the `AudioContext` is inside the frame, so a parent
  stall cannot glitch playback — the parent is a supervisor, not the audio thread. That is an
  argument *for* the frame design, and it should be recorded as one rather than assumed.
- **A sixth row was discarded, and it was our bug.** The first run produced
  `NO — parent froze` beside a `3 ms` stall — not a possible pair of measurements. Cause:
  `longestStall`, `last` and the heartbeat are module-level, so clicking a second case before the
  first reported let the second's `resetStall()` zero the counter the first was accumulating. The
  row was two runs' numbers spliced together. Fixed by a re-entrancy guard that refuses
  overlapping clicks, plus an on-page warning that a backgrounded tab throttles `setInterval` to
  ~1 Hz and makes a healthy parent look frozen. **A test whose failure mode is an incoherent
  result rather than a wrong one is worse than no test**, because incoherence reads as a finding.

**Consequence:** the sandbox's Worker and frame wiring is no longer blocked. `specs/security.md`
§7's kill story holds as written, for this browser.

---

## Spike B — hot-swap (P1) ✅ **No audible click**

The single most important feel requirement in the project, and it passes the listening test: a
pattern swapped at a cycle boundary produced no audible gap or click.

**Outstanding:** the numeric half. The page measures *onset error* against Strudel's own clock
plus `AudioContext.outputLatency`, and Phase 2's budget is p50 ≤ 1 frame, p95 ≤ 2 frames, drift
≤ 1 frame over 5 minutes, over ≥ 100 onsets. Those figures were not captured in this run. Also
still open from the plan's own list: the edit-to-audible latency at the default `cps = 0.5`
(2 s/cycle), which decides whether the studio needs a faster default, and the autoplay-gesture
requirement that P1's "playing from the instant the level opens" currently ignores.

---

## Spike D — orbit isolation (O8) and the ghost's orbit (P4) 🟡 **rebuilt, not yet re-run**

Reported from the first run: everything played and sounded correct; **D3 and D4 were
indistinguishable**. The player also said they did not understand what D1-vs-D1-muted and the
rebuilt D6/D7 were asking. That was the correct reaction — **none of the cases could have
answered the question**, and the whole page has been rebuilt.

### ❗ Every O8 case was constructed so the answer was "no difference" regardless

Read the mechanism first, from `superdough/superdoughoutput.mjs`:

> An `Orbit` owns exactly **one** `reverbNode` and **one** `delayNode`. Every event on that orbit
> writes its own parameters into them — `getReverb(roomsize, roomfade, roomlp, roomdim)`
> **regenerates the shared impulse response** whenever they differ from the last event's, and
> `getDelay(delaytime, feedback)` calls `setValueAtTime` on the shared node. Last writer wins.
> Upstream knows: the comment beside the `hasChanged` guard names
> `stack(s("a"), s("b").rsize(8)).room(.5)` as the case it exists to stop thrashing.

So **O8 is layers fighting over shared effect parameters** — not reverb bleeding onto a
neighbour that has none. And `superdough.mjs:938` gates the entire reverb block behind
`if (room > 0)`, with **no default for `room`**. A layer without `.room()` never calls
`getReverb`, never connects to the reverb node, and cannot be coloured by anything on the bus.

That single fact invalidates every case that was on the page:

| case | the "victim" layer | why it could not move |
|---|---|---|
| D1 / D1-muted | `s("bd*2")` — no `.room()` | dry, no reverb send; muting the `cp` cannot reach it |
| D2 / D2-muted | same | same, and it was the *control* for a test that never ran |
| D3 / D4 | ghost at `gain(.3)` behind a 500 Hz lowpass | masked by the loud layer it is a copy of — diagnosed correctly the first time |
| **D6 / D7** | `s("hh*8")` — no `.room()` | **the rebuild reproduced the defect it was built to fix** |

The last row is the one worth keeping. D6/D7 was written *as the fix* for D3/D4, correctly
diagnosing masking, and then chose "a drenched pad against **dry** hats" — reintroducing the same
impossibility by a different route. Diagnosing why a test failed is not the same as checking that
its replacement can succeed, and the replacement shipped with a confident write-up saying it
would settle O8.

### What replaced them

Four A/Bs in which **both** layers send to the contested effect and the *only* difference is the
`orbit` number. Two changes make the result readable:

- **A and B hot-swap into a running stream.** The change arrives at the next cycle boundary, so
  it happens *in* the music. No comparing two memories across two button clicks — which is what
  "play D1, then D1-muted, and listen to the bd" was actually asking for.
- **The reverb bus is instrumented.** `generate` is wrapped on each shared IR, and the page
  prints one line per bus with its regeneration count and the distinct `roomsize` values it has
  been rebuilt to. **One IR showing two sizes is the clobbering, observed** — the ear is then
  only judging whether it matters, not whether it happened.

The headline case is O8's actual gate, now able to fire: a kick wanting `roomsize(.3)` against a
`gain(0)` — completely inaudible — clap wanting `roomsize(14)`, on one orbit. Identical audible
content in both variants. If the kick moves into a cathedral, a muted layer changed a layer the
player can hear. `delay` gets its own case, because a fix aimed only at reverb would look like it
worked. The ghost case now models the realistic hazard — the player mid-edit, whose own layer has
a different room from the target they are matching.

### ✅ O8 is confirmed — a silent layer changed an audible one

Re-run **2026-08-03** on the rebuilt page. Headline case, the two variants differing only by the
presence of a `gain(0)` layer:

```
A: $: s("bd*2").room(.6).roomsize(.3).orbit(1)

B: $: s("bd*2").room(.6).roomsize(.3).orbit(1)
   $: s("~ cp").room(.6).roomsize(14).gain(0).orbit(1)     ← contributes no audible sound
```

**Reported: the kick's tail grew from a small room into a large hall in B.** The two variants
contain identical audible notes; the only difference is a layer that makes no sound. It still
reaches `getReverb` and still regenerates the shared impulse response to 14 s, and the layer the
player *can* hear is what changes.

This is the strongest form the result could take, and it closes the question the spike was built
for. **`full − layer` is not the same as subtracting that layer's haps**, so level generation
cannot assume it, and **P9 — one orbit per layer — is load-bearing rather than tidy.** Muting is
not acoustic subtraction; only orbit separation is.

Two supporting facts were established from source rather than by ear, and they are why the ear
test was worth trusting this time:

- `@strudel/webaudio`'s `doughTrigger` calls `superdough` unconditionally — **nothing
  short-circuits a silent event**, so a muted layer's effect parameters always reach the bus.
- `reverbGen` does not clamp duration, so `roomsize(14)` is a genuine 14-second IR rather than a
  value quietly floored into inaudibility.

### ✅ The control passes — distinct orbits isolate

Case 2 is byte-identical except `orbit(2)`. **Reported: no change.** The silent layer regenerates
its own reverb node and cannot reach the kick's.

The two results only mean something together. Confirming interference on a shared orbit says the
hazard is real; confirming *isolation* on distinct orbits says **P9 is a sufficient fix**, not
merely a well-motivated one. Either half alone would have left Phase 4's strategy unsettled.

### ✅ The ghost needs its own orbit (P4)

Case 4, ghost on the player's orbit versus its own. **Reported: in the shared variant the
player's own layer was dragged into the ghost's hall.** The scaffold colours the thing being
scored — the player hears their layer change because the *hint* is playing, which is P4
sabotaging the mechanic it exists to support.

So the ghost is a layer for orbit-allocation purposes: **a level with N layers needs N+1
orbits.** Consequence to carry into Phase 5: each orbit builds its own reverb node, and IR
generation is not free, so orbit count is a resource budget and not just a routing detail.

### ❗ P9's rewrite is not sound-preserving, and that is new

The measurement proves orbit topology is *audible*. It follows immediately that **rewriting it is
audible too**: a community pattern whose layers deliberately share an orbit — two parts washing
into one reverb with a size only one of them declared — will not sound the same after P9 gives
every layer its own bus. The level's reference is then a rendition, not the original tune.

This is what the "candidate filter" in O8's resolution was gesturing at, and it can now be
specified exactly rather than gestured at. **A candidate is affected iff two of its layers share
an orbit and disagree on any orbit-global parameter:** `roomsize` / `roomfade` / `roomlp` /
`roomdim` (and `ir`/`irspeed`/`irbegin`), `delaytime` / `delayfeedback`, `djf`, `duckorbit`.
Those are precisely the values `Orbit` holds one copy of. Layers sharing an orbit while agreeing
on all of them are unaffected and need no filtering.

### Not run

Case 3 (`delay`) — confirmation of a mechanism already read from source. Useful, not blocking:
the shared `delayNode` is the same singleton pattern as the reverb, so a fix aimed only at reverb
would be incomplete, and P9 covers both by construction.
