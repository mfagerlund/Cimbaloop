# Threat Model and Execution Sandbox

Status: **Phase 0 deliverable, draft 1 — partially implemented, 2026-08-03.** Written 2026-08-02,
before any code existed.

> 🛑 **"Partially implemented" now means rendered, tested and *unreachable* — D34, 2026-08-28,
> `docs/LOOPGRAPH.md` §2.3.** D12 removed this document's premise (§1 says so at length) and
> therefore removed the sandbox, so `protocol.ts` is the parent side of a conversation with
> something that does not exist and is not planned: **it has no consumer anywhere in the tree.**
> It is kept as the rendering of §5.4/§5.5 rather than deleted, and this line is here because the
> sentence below otherwise lands on a reader auditing D12 as *there is a validated boundary
> between me and hostile data*. There is not. `filter.ts` and `signals.ts` are different — they
> have a live job that is not the sandbox's, which is corpus triage, and `filter.ts` says so
> about itself at length.

What is now code and tested:
[`packages/loopgraph/src/sandbox/protocol.ts`](../../packages/loopgraph/src/sandbox/protocol.ts)
(§5.4's message shapes, §5.5's parent-side validation, §7's limit table, the rate limiter) and
[`signals.ts`](../../packages/loopgraph/src/sandbox/signals.ts) (§8's name filter *and* the
behavioural double-query gate, with a test pinning the P8 distinction) and
[`filter.ts`](../../packages/loopgraph/src/sandbox/filter.ts) (the static source filter — §8's
*corpus triage* half, run over the vendored corpus in
[`spikes/c-parsing/04-corpus-filter.test.ts`](../../spikes/c-parsing/04-corpus-filter.test.ts):
491 allow, 1 flag, 37 deny, and **zero live-state findings in 529 official patterns**). The
filter's own header states at length that it is **not** the boundary and must never be read as
one — §4's argument against syntax-subset checks applies to it in full. What is **not**: the
Worker and iframe wiring. It was blocked on **[S1]** — whether a spinning sandboxed frame is
killable from a responsive parent — and **[S1] came back yes on 2026-08-03**
([`spikes/BROWSER-FINDINGS.md`](../../spikes/BROWSER-FINDINGS.md)): `sandbox="allow-scripts"`
without `allow-same-origin` got its own event loop, `iframe.remove()` stopped a 10-second tight
loop before it finished on its own, and the parent's worst stall was 34 ms. **Measured on one
browser on one platform** — whether a sandboxed frame gets its own process is not something the
page can request, so §7's kill story is conditional on re-running this per supported browser.

Requirement: [`PLAN.md`](../PLAN.md) §3.4 and Phase 0. Companion: [`DECISIONS.md`](../DECISIONS.md)
— everything under "Verified" there is a fact; everything here resting on an *unverified* Strudel
or browser detail is marked **[S*n*]** and listed in §10. Out of scope: authentication (there is
none — PLAN §5 excludes accounts), transport security, licensing (D6).

## 1. Doctrine

> ### ❗ Superseded in its premise by D12, 2026-08-03
>
> Everything below assumes we must execute untrusted JavaScript. **We no longer do.**
> [`eval.ts`](../../packages/loopgraph/src/eval.ts) builds a `Pattern` by calling whitelisted
> functions from the IR; source text never reaches `eval`, `new Function`, the transpiler or a
> `<script>`. Measured hap-identical to `evaluate()` across fourteen fixtures
> ([`spikes/a-headless/07-eval-differential.test.ts`](../../spikes/a-headless/07-eval-differential.test.ts)).
>
> **What survives, and is still binding:** §7's resource limits in full (a safely-built pattern
> can still cost anything — `.fast(1e9)` needs no JavaScript); the hermetic bundle and its hashes;
> the bundle-resolvable-samples constraint on the URL format; §8's live-state deny-list, now
> enforced by *absence from the vocabulary* rather than by filtering; and the development-time
> harness, which is the one place source is still evaluated.
>
> **What is downgraded to contingency:** §5's three tiers, §6's frame protocol, and the
> containment doctrine immediately below. Do not implement them without re-reading D12 — they are
> a large amount of machinery for a threat that has been removed at the source. §4 in particular
> argued *against* the approach D12 takes; that argument is addressed in place, below.

**Containment, not validation.** Evaluating a Strudel pattern is executing arbitrary JavaScript
(§3.4), and there is no point at which we hold the pattern as inert data we could vet — by the
time we know what it is, it has run. The boundary is an execution container with no reachable
side-effect surface. Three load-bearing rules follow:

1. **The container never paints.** All UI is parent-rendered from validated data; the frame is
   hidden and produces no pixels. This kills the defacement/phishing class outright, and stays
   cheap only while we never relax it (§9).
2. **The container never touches the network at play time.** Samples come from a hermetic,
   hash-keyed local bundle (§6).
3. **The container is killable by a thread that is not the container.** A tight loop cannot be
   interrupted cooperatively (§7).

## 2. Assets, ranked

Trust is a property of the *path*, not the *author*: a pattern from the official repo delivered
through a URL hash is untrusted, because the hash is attacker-controlled.

**Developer machine, Phase 4 ingest** — hundreds of unreviewed patterns executed unattended on a
machine holding SSH keys, git credentials, a `gh` token and every source tree under `C:\Dev`.

| # | Asset | What a same-origin attacker actually gets |
|---|---|---|
| 1 | **Corpus integrity** | Curation state, stored source and hashes, in origin storage and on disk via the ingest tool. Tampering here is a supply chain *into the shipped product*: poisoned material is re-executed on every later replay and, if it survives curation, in every player's browser. Easiest to overlook, highest leverage. |
| 2 | **Dev origin storage** | Full read/write of `localStorage`, `IndexedDB`, `Cache` — everything the studio has saved. |
| 3 | **Live sessions, indirectly** | SOP means our origin cannot *read* github.com cookies. It can issue credentialed cross-origin requests (`credentials:'include'`, form posts, beacons) riding those sessions — CSRF against anything weakly protected — and read any response with `Access-Control-Allow-Origin: *`. It also reaches `localhost` and the LAN: port scans, unauthenticated dev servers, Ollama, Jupyter, a Docker socket proxy. All removed by `connect-src 'none'`. |
| 4 | **Code loading** | `import()`, injected `<script>`, `new Function` — a second stage from anywhere, so "the pattern text looks harmless" is not evidence about what runs. |
| 5 | **DOM of the app** | Read the curation UI, synthesise clicks, mark bad candidates good. |
| 6 | **Host / availability** | Host machine only via a browser escape (§9). Frozen tab, exhausted RAM, filled disk — the most likely outcome in practice, no malice required (§7). |

**End user's browser, Phase 5+** — the asset list is deliberately thin, and staying thin is a
design choice: no accounts, no server, no PII.

| # | Asset | What a same-origin attacker actually gets |
|---|---|---|
| 1 | **The trusted app shell** | The big one, and not a data asset. A hostile pattern in a shared URL runs *inside a page the user believes is Cimbaloop*. Given pixels it renders a credential prompt ("sign in to save your loop"), a fake download, a fake payment step, arbitrary defamatory content — under our domain in the address bar. There is no data to steal, so the shell **is** the prize; hence rule 1 is absolute. |
| 2 | **Progress and saved loops** | Origin storage. Low individual value, trivially destroyed, no backup. |
| 3 | **Cross-origin reach and LAN** | As above, pointed at the user's mail, bank and router admin page. |
| 4 | **The audio path** | Startling or damaging output. Deliberately not fully mitigated (§9). |

## 3. Entry points

| Entry point | Phase | Trust | Notes |
|---|---|---|---|
| Paste a pattern | 2 | none | Text from anywhere, including a page the user was told to copy from. |
| Load-by-URL (fetch a remote pattern) | 2 | none | Also SSRF-adjacent on the *parent*, which does the fetch — allowlist, `credentials:'omit'`. |
| **Pattern-in-URL-hash** | 3 | none | Adopted from Strudel convention (D2). A delivery vector by construction: one link, no download prompt, no copy step, runs on open, our origin in the bar. Hardest to retrofit — the format ships in Phase 3 and constrains §6. |
| Bulk corpus ingest | 4 | none | Highest volume, highest-value target, unattended. |
| **Replay of stored patterns** | 4–6 | *inherited, not fresh* | The one people forget. A pattern that passed ingest is stored as **source text** and re-executed on every level load. It was never converted to inert data; the filters proved things about its *haps*, not its *code*. Benign under the ingest query schedule and hostile at a different wall-clock time or on the 40th cycle passes ingest and fires later, in a player's browser. Replay runs under the same containment, permanently. **There is no trusted-corpus tier.** |
| Our own emitted source | 3+ | trusted-ish | `emit(import(P))` still carries `Opaque` nodes holding the original text verbatim. Emission launders nothing. |

## 4. Why input validation is not the boundary

We will validate — for representability and corpus filtering. It is not the security mechanism:

- **Parsing is running.** O4 prefers post-transpiler: run Strudel's transpiler, read the resulting
  JS. Obtaining a `Pattern` at all means evaluating the module.
- ~~**`Opaque` exists to execute unrepresentable JS.** P7 and §3.4 are explicit: it holds raw
  source and plays *because it still executes*. "Reject anything containing an `Opaque` node"
  means rejecting most of the corpus and deleting the claim P7 is built on.~~
  **❗Overtaken by D9 + D12.** The premise was that we needed the corpus. D9 made levels
  *authored*, so rejecting unrepresentable patterns costs a slightly smaller validation set and
  nothing else — and D12 took the rejection, because "most of the corpus" was never the product.
- **JS allowlists leak — and this objection was right, which is why D12 does not build one.**
  Any surviving function value reaches `Function.prototype.constructor`, property access reaches
  getters, the prototype chain reaches everything. Subset-checking a language whose escape hatch
  is `.` is a position this project cannot hold, and
  [`filter.ts`](../../packages/loopgraph/src/sandbox/filter.ts) says so about itself.

  **D12 is not a subset check.** There is no JS scope, and the IR has no `.` operator: an
  `Op.fn` is a *string*, looked up in a `Map` supplied by the caller, and a name that is absent
  simply has no referent. Nothing about the source text is retained to escape from.

  That said, this bullet earned its keep. The first implementation leaked in precisely the way
  it predicts — a vocabulary written as an object literal resolves `VOCAB['constructor']` to
  `Object`, whose `.constructor` is `Function`, and the operator path reached
  `pattern['constructor']` through `Pattern.prototype`. Both were caught by `eval.ts`'s own
  tests and are now blocked twice over (`PROTOTYPE_TRAPS`, plus a `Map`-backed `vocabulary()`
  helper). **The lesson generalises: the danger is not the allowlist, it is any lookup that
  walks a prototype chain.**
- **Static analysis cannot bound runtime cost.** `stack(a,b,c).fast(1e6)` is entirely inside
  `vocab.ts`. §7's limits are needed regardless and require exactly the killable-container
  machinery a validator would supposedly replace — so the validator adds nothing on top. And
  replay (§3) bypasses any check not re-run on every load, a per-load cost on P1's hot path.

Validate for *representability*; contain for *safety*. Never present a subset check as a security
control, in the UI or in the docs.

## 5. The boundary

### 5.1 Origin

**A genuinely distinct origin, plus `sandbox="allow-scripts"` with `allow-same-origin` withheld.**
Both, not either.

The attribute without `allow-same-origin` already yields an opaque origin — no cookies, no storage
(access throws), no `parent.document`. That much is real isolation. The failure is the *pair*:
**`allow-scripts allow-same-origin` on a same-origin document defeats the sandbox entirely.** The
frame keeps the parent's origin, reads `parent.document`, storage and cookies directly, and — the
part that makes it unrecoverable — reaches `frameElement.sandbox`, rewrites the attribute and
reloads itself out of the sandbox. `allow-same-origin` is exactly the token a developer adds at
2 a.m. to make devtools cooperate.

A separate origin is still required, decisively because **the sandbox document must permit `eval`**
— that is its job — and a document permitting `eval` must not be servable from the origin holding
the app's storage, or navigating straight to it runs eval-permitting code *at the app origin*.
Secondarily: with separate origins a stray `allow-same-origin` downgrades the boundary from
"opaque" to "another origin"; with one origin it downgrades to nothing. Concretely, a second static
host in production and a second Vite port in development — noting that differing ports are
different *origins* but **not different cookie domains**, so `localhost:5174` shares cookies with
`:5173`. We set no cookies at either origin; invariant, not accident.

```html
<iframe src="https://sandbox.example/run.html" sandbox="allow-scripts" allow=""
        referrerpolicy="no-referrer" hidden aria-hidden="true" width="0" height="0"></iframe>
```

`allow=""` is an empty Permissions Policy: no MIDI, USB, camera, mic, geolocation, gamepad — Web
MIDI matters twice over, as a live-input channel and a determinism hazard (§8). Permanently
withheld: `allow-same-origin`, `allow-top-navigation[-by-user-activation]`, `allow-popups`,
`allow-popups-to-escape-sandbox`, `allow-modals`, `allow-forms`, `allow-downloads`,
`allow-pointer-lock`, `allow-presentation`, `allow-storage-access-by-user-activation`. The playback
frame additionally needs `allow="autoplay"` delegated **[S5]**.

### 5.2 CSP

**Sandbox document**, served as a header, not a meta tag:

```
default-src 'none'; script-src 'self' 'unsafe-eval';   /* or blob: — [S2] */
worker-src 'self' blob:;                               /* [S7] */
connect-src 'none'; img-src 'none'; media-src 'none'; font-src 'none';
style-src 'unsafe-inline'; frame-src 'none'; child-src 'none';
form-action 'none'; base-uri 'none'; frame-ancestors https://app.example;
```

`'unsafe-eval'` is not a lapse here, it is the point — this document exists to evaluate hostile
code, which is precisely why it must own nothing. **The sandbox's CSP is a network and subresource
fence, not a code-execution fence.** `connect-src 'none'` covers `fetch`, XHR, WebSocket,
EventSource and `sendBeacon`; the `'none'` subresource directives close the beacon channels. No
`report-uri` — reporting is a network request. **Parent document**, an invariant never to break:

```
default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none';
frame-src https://sandbox.example; connect-src 'self' <allowlist, ingest builds only>;
```

No `'unsafe-eval'` in the parent, ever. If the parent needs eval, the design has already failed.

### 5.3 Three execution tiers

| Tier | Purpose | Network | Audio | Killable unit |
|---|---|---|---|---|
| **N — analysis** | Import, `exact()` oracle, corpus filters, live scoring | none | none | Worker — `terminate()` |
| **B — bundle playback** | Studio and game playback | none; samples from the hermetic bundle by hash | yes | iframe — `remove()` |
| **R — recording** | Ingest only, dev machine, explicitly invoked per candidate | parent-mediated allowlist proxy | yes | iframe — `remove()` |

Tier N is the default for untrusted material and does most of the work: the Phase 1 oracle and
Phase 5's live scoring need hap data, which needs neither audio nor network. Note what makes it
safe — **not** that it avoids running the code (it runs it; that is what `Opaque` does) but that
the code has no reachable side-effect surface at all. It runs in a Worker so it is
*unconditionally* killable (§7), which assumes core/mini/transpiler evaluate without a DOM
**[S3]**; if not, Tier N falls back to the iframe main thread and all the weight moves to **[S1]**.

### 5.4 Message protocol

Plain structured-cloneable data only. No functions, no sandbox-created `MessagePort`s, no buffer
ever interpreted as code.

| Dir | Type | Payload |
|---|---|---|
| → | `init` | `{nonce, tier, limits, runtimeVersions, bundleManifest}` — once, first |
| → | `eval` | `{id, source, deadlineMs}` |
| → | `query` | `{id, patternId, begin:[n,d], end:[n,d], controls}` |
| → | `stop` / `sampleData` | `{id}` / `{reqId, ok, bytes}` — the latter tiers B/R only |
| ← | `ready` | `{nonce, runtimeVersions}` |
| ← | `haps` | `{id, haps:[{whole:[[n,d],[n,d]]\|null, part:[[n,d],[n,d]], value:{…scalars}}], truncated}` |
| ← | `error` | `{id, code, message}` — `code` a closed enum, `message` truncated to 512 chars |
| ← | `stats` / `sampleRequest` | `{id, hapCount, elapsedMs}` / `{reqId, url}` |

Times cross as **integer numerator/denominator pairs**, never floats and never `Fraction`
instances — §3.5 requires exact rational comparison and a float round-trip would quietly destroy
it. Hap `value` is a flat scalar map; the sandbox pre-filters to the `equiv.ts` whitelist for size,
and **the parent re-filters for trust**.

### 5.5 Parent-side validation

The sandbox is assumed compromised; every inbound message is hostile input.

- **Identity, not origin.** With `allow-scripts` and no `allow-same-origin`, `event.origin` is the
  string `"null"` and the check degenerates. Verify `event.source === iframeEl.contentWindow` plus
  a per-session `nonce` echoed from `init`. The parent must correspondingly post with
  `targetOrigin:'*'` — acceptable only because nothing secret travels inbound, the frame is never
  navigated, and top-navigation is withheld. All three are invariants.
- **Schema-validate everything**: closed `type` enum, reject unknown fields, cap array and string
  lengths *before* touching contents, reject non-integer or non-finite rationals and zero
  denominators. Never trust self-reported counts — `stats.hapCount` is telemetry; count what
  arrives.
- **Never re-enter the interpreter.** No sandbox string reaches `innerHTML`, `new Function`,
  `eval`, a `<script>`, a navigation URL, `document.write` or CSS `url()`. `textContent` and DOM
  construction only.
- **Rate-limit.** A sandbox flooding `postMessage` freezes the parent as effectively as an infinite
  loop. Drop and terminate above a per-second budget.
- **Node side.** `tools/ingest` has full filesystem access, and pattern metadata (`name`, `author`)
  becomes **filenames**. On Windows: reject `..`, separators, drive letters, NTFS ADS colons,
  trailing dots and spaces, and reserved device names (`CON`, `PRN`, `AUX`, `NUL`, `COM1`–`9`,
  `LPT1`–`9`). Slugify to a charset allowlist, cap length, key records by **content hash** with the
  human-readable name stored *inside* the record, never as its path.

## 6. The central tension: samples cross the network

Strudel patterns load samples over the network — `samples('github:…')`, remote sample maps, moving
default branches (§3.2, Phase 4). A no-network sandbox cannot play them. This is the one place the
security design and the product requirement genuinely collide, and it must be settled before Phase
3 fixes a URL format.

| Option | Mechanism | Cost |
|---|---|---|
| **A — parent-mediated fetch proxy** | Sandbox `fetch`/XHR overridden to `postMessage`; parent checks an allowlist, fetches with `credentials:'omit'`, returns bytes | A *host* allowlist does not stop exfiltration: `raw.githubusercontent.com/<attacker>/<repo>/<base64>` is a beacon to a host whose content the attacker controls. Only a **content-hash** allowlist closes it — which needs hashes in advance, i.e. option B. Also relies on the override intercepting everything superdough does **[S4]**. |
| **B — pre-resolve to a hermetic bundle** | Record every URL a pattern requests during one run; fetch, hash, store; thereafter serve locally | Recording is incomplete by construction — a pattern can request URLs conditionally, so a later run misses. The recording run still needs network: risk moved, not removed. Does nothing for paste or URL-hash, which have no ingest step. |
| **C — split analysis from playback** | No-network tier for import and hap-diffing; network only where audio is genuinely needed | Some patterns cannot be *heard* on first sight. |

**Recommendation: C as the architecture, B as the mechanism for corpus material, A confined to the
recording run** — i.e. exactly §5.3's three tiers.

The overwhelming majority of the work — Phase 1's roundtrip oracle, Phase 4's filters, Phase 5's
scoring on every edit — is hap comparison, needing neither audio nor samples: all Tier N, all
`connect-src 'none'`. Corpus patterns resolve samples **once**, in Tier R, at ingest, which is not
a new requirement: PLAN Phase 4 already demands a hermetic bundle with hashes for every sample map
and audio file, and already rejects candidates with unresolvable or mutable network dependencies.
**The reproducibility rule and the security rule turn out to be the same rule** — the strongest
argument for this shape. Play time (studio, game, replay) is Tier B: bundle only, a cache miss
being a silent layer and a visible banner, never a fetch. The base bundle is a pinned, hashed
snapshot of the default banks (fine as-is under D6) — finite, one-time.

**The decision that must land now, because Phase 3 is about to fix it:** our URL-hash format can
only express patterns whose sample references resolve within the bundle. `emit.ts` validates this
at share time; a hash carrying an unresolvable reference loads, renders and analyses, but plays
that layer silent with a banner. State the cost plainly rather than discovering it: **a
pattern-in-URL link does not just play arbitrary community material.** It does not violate P1 —
which is about never stopping audio mid-session, not instant playback of arbitrary pasted code —
but it is a visible limit on sharing, and the alternative is handing every shared link a network
channel.

Tier R hardening, since it is the one exposed moment and happens hundreds of times: a dedicated
browser profile with no other logins (ideally a container or VM), allowlist by host *and* path
prefix, `credentials:'omit'`, caps on total bytes and request count per candidate, every request
logged, and **fail the candidate on any off-list request** — a pattern beaconing somewhere
unexpected is exactly the signal we want, and rejecting it costs one candidate.

## 7. Resource limits

Two failure modes, one mitigation: hostile code that loops forever, and innocent code whose nested
`fast`/`stack`/replication explodes the hap count. Under Phase 5's live scoring, recomputed on
every edit, the second is a UI-freeze path with **no malice required** — which makes this the limit
set most likely to matter in practice. All values are guesses until **[S8]** measures the seed
corpus; they are set to be revised.

| Limit | Tier N / ingest | Tier B / interactive | Enforced by | Code |
|---|---|---|---|---|
| Transpile + evaluate wall clock | 2 000 ms | 500 ms | parent timer → kill | `E_TIMEOUT_EVAL` |
| Single `query` wall clock | 1 000 ms | 100 ms | parent timer → kill | `E_TIMEOUT_QUERY` |
| Total per pattern, all queries over the computed period | 10 000 ms | 250 ms | parent | `E_TIMEOUT_TOTAL` |
| Haps per cycle | 10 000 | 2 000 | counted in-sandbox, re-capped on the parent | `E_HAP_CEILING` |
| Haps per pattern (period ≤ cap, §3.5 — ❗cap value falsified, [`period.md`](period.md) §7.1) | 100 000 | 20 000 | as above | `E_HAP_CEILING` |
| Source length | 64 KiB | 16 KiB | parent, before send | `E_SOURCE_TOO_LONG` |
| URL-hash payload, compressed | — | 8 KiB | parent, before decompress | `E_HASH_TOO_LONG` |
| Decompression ratio | — | 100× | parent, streaming | `E_HASH_BOMB` |
| AST depth / node count | 64 / 20 000 | 64 / 20 000 | importer, post-parse | `E_AST_DEPTH`, `E_AST_SIZE` |
| Message size, each direction | 8 MiB | 1 MiB | both sides | drop + kill |
| Messages/sec, sandbox → parent | 200 | 200 | parent | drop + kill |
| Memory | **not enforceable** | **not enforceable** | — | — |

**Memory has no portable in-browser cap.** `performance.measureUserAgentSpecificMemory()` needs
cross-origin isolation, is coarse and asynchronous, and is a *measurement*, not a limit; there is
no `--max-old-space-size` for an iframe. So memory is bounded only indirectly, by the deadline and
the hap ceiling, and a pattern can OOM the tab before either fires. Accepted in the browser; a
Node-side ingest variant, if built, does get a child process with a heap cap and should use it.

**Termination.** A tight `while(true){}` never yields, so no cooperative deadline check inside the
sandbox ever runs, no `AbortSignal` is ever observed, and instrumenting the evaluated code is
pointless — the evaluated code is the adversary. The killer must be a different thread from the
victim.

- **Tier N:** the victim is a Worker; `terminate()` kills it unconditionally. This is why analysis
  is worth putting in a Worker despite the longer plumbing.
- **Tiers B/R:** the victim is the iframe main thread, because `AudioContext` lives there. The only
  kill is `iframe.remove()` from the parent, which requires the *parent* to still be responsive —
  i.e. the frame to be on a different event loop. A cross-origin frame usually is, under site
  isolation, but that is not something to assume: **[S1]** decides whether Tiers B/R have a working
  kill at all. If they do not, playback is restricted to material that has already survived Tier
  N's deadline.
- Kill is not recovery: the frame is destroyed and a fresh one created, with no resume. Under P1
  the live audio graph must therefore sit in a *separate, trusted* frame, or a killed pattern stops
  the music — a constraint on Phase 3's playback wiring worth recording now.

**Corpus rejection.** Phase 4's filters gain a `too-complex` reason carrying the code above plus the
observed figure, so the rejection is actionable rather than a tally. A candidate tripping any
ceiling is **rejected, not truncated**: a truncated hap list is a wrong answer that looks like a
right one, and §3.5 already insists "empty" and "threw" be distinguished. `truncated: true` is a
hard error at every consumer, never a partial result.

## 8. The signal deny-list

`mouseX`, `mouseY` and `keyDown` are signals reading live mutable state. §3.2 admits `Signal` as an
IR source, so without an explicit exclusion they enter the IR and Phase 1's harness goes
non-deterministically flaky — two queries of the same pattern differ because the mouse moved —
**in a way that reads exactly like an IR bug** and will be debugged as one for a day before anyone
suspects the pointer.

**Those three names were a placeholder. The confirmed list is much larger**, enumerated by reading
all 168 shipped `.mjs` sources on `main` (2026-08-02) — and every package below is loaded by the
official strudel.cc REPL, so corpus patterns legitimately use them:

| Package | Denied | |
|---|---|---|
| `core/signal.mjs` | `mouseX`, `mousex`, `mouseY`, `mousey` | **all four spellings**; module-level state written by a `mousemove` listener |
| `core/signal.mjs` | `keyDown`, **`whenKey`** | `whenKey` is an *operator*, not a source — a deny-list written over `Source = Signal(name)` misses it entirely |
| `core/pattern.mjs` | **`ref(accessor)`** | the generic hazard — `pure(1).withValue(() => reify(accessor())).innerJoin()`. Every other live-state pattern is built on this or on `signal(() => mutable)` |
| `core/impure.mjs` | `timeline` | the file's own header calls it *"File of shame for stateful, impure and otherwise illegal pattern methods"*. Its module-level map is **mutated during scheduler queries**, so results depend on query history |
| `gamepad` | `gamepad(i)` and all of `.x1 .y1 .x2 .y2`, bipolar `_2` variants, 16 button patterns, toggles, the sequence detector | polls `navigator.getGamepads()` *inside the query*, plus module-level toggle state: live **and** history-dependent |
| `motion` | `acceleration*`/`acc*`, `gravity*`/`grav*`, `orientation*`/`ori*`, `absoluteOrientation*`/`absOri*`, `rotation*`/`rot*`, `enableMotion()` | ~40 names |
| `midi` | `midin(device)` and the `cc(n, chan?)` it returns | JSDoc: *"When queried, the pattern will produce the most recently received midi value"* |
| `codemirror` | `slider(v,min,max)` / `sliderWithID` | `ref(() => sliderValues[id]) // use state at query time`. **Special hazard: transpiler-injected** — it appears in corpus source as a plain `slider(0.5)` and only becomes a `ref` after transpilation |

**Explicitly NOT denied**, because they are pure functions of `(t, controls.randSeed)` and belong
on O9's *ungradability* list, which is a different list for a different reason: `rand`, `rand2`,
`irand`, `brand`, `perlin`, `berlin`, `choose*`, `wchoose*`, `randcat`, `shuffle`, `scramble`,
`degradeBy`, `sometimesBy`. Also pure, also fine: `time`, `sine`, `saw`, `square`, `tri`, `isaw`,
`cyclesPer`, `per`, `perx`.

**The name list cannot be the gate, only the fast filter.** `ref()` is a public export of
`@strudel/core`, so any pattern — including a pasted one — builds its own live-state signal in one
line, and enumeration is defeated. **The gate is behavioural: query each candidate twice, at
different wall-clock times, with an identical `State`, and require identical haps.** That catches
`ref` closures, gamepads, MIDI, sliders and whatever upstream adds next, for the cost of one extra
query per candidate.

Note carefully that this is **not** the test P8 rejected. P8 dismissed "query twice and diff" as a
way of detecting *stochastic* patterns, and was right to — those are deterministic and pass. It is
exactly the right test for *live-state* patterns, which are not deterministic and fail it. Two
similar-sounding tests, opposite verdicts, and conflating them is how the deny-list ends up
trusted when it should not be.

**This is a determinism concern first and a security concern second.** The security framing (an
uncontrolled input channel, a timing side channel) is real but minor; the cost actually paid is a
corrupted correctness oracle, inherited by every consumer of `equiv.ts` — the Phase 1 gate, Phase
4's filters, Phase 5's score. The three named signals are **not claimed exhaustive** (**[S6]**);
the rule is categorical: any source whose value depends on pointer, keyboard, MIDI, gamepad,
wall-clock time, network state or unseeded randomness is denied.

Enforced in **four** places — the three below plus the behavioural double-query gate above, which
is the only one that is not an enumeration:

> **D12 collapses most of this table.** With no untrusted JavaScript executing, there is no
> `Opaque` interior for a signal to hide in — the "Misses" column below was almost entirely about
> that interior. The real enforcement is now **absence from the vocabulary**: `eval.ts` consults
> `vocab.ts` first and its verdict is final, so a denied name is not reachable rather than
> filtered. The rows survive as defence in depth and for the ingest-time corpus run, which is the
> one place JS is still evaluated.

| Where | Catches | Misses |
|---|---|---|
| **The vocabulary** (D12) — a name absent from `vocab.ts` cannot be called at all | Everything in the product, by construction | Nothing at runtime; the risk moves to *review of what enters the vocabulary* |
| **Importer** — a denied `Signal(name)` is a hard reject with reason `signal-denied` | Named signals anywhere in the pattern | ~~Anything inside `Opaque`~~ — no longer a category; import fails instead |
| **Corpus filter** (Phase 4) — a candidate using one anywhere is ineligible | Corpus material | Paste and URL-hash patterns, which never pass through ingest |
| **Sandbox stubs** (Tier N) — replace the underlying sources | The dev-time corpus run, the last place JS is evaluated | Nothing — but it is the least visible layer and the easiest to lose in a sandbox rewrite |

Tier N's stubs go further than signal names, and should: `Math.random`, `crypto.getRandomValues`,
`Date.now`, `new Date()` and `performance.now` (a coarsened monotonic counter) all become
deterministic, seeded from `controls.randSeed`. Strudel's `rand` is already a pure function of time
and seed (verified) — but arbitrary JS in an `Opaque` node called `Math.random()` directly, and a
deny-list over `Signal` names did nothing about it. *(D12 removes that hole in the product —
there is no `Opaque` node to hold arbitrary JS. The stubs still matter for the ingest-time corpus
run, where real JavaScript really is evaluated.)* Determinism by construction, not by
enumeration; the coarsened clock also shrinks the timing side-channel surface, a free secondary
benefit rather than the motivation. Tiers B/R do **not** stub the clock — playback needs a real
one — so the guarantee is precisely: *analysis is deterministic; playback is not; nothing feeding
the oracle comes from playback.*

## 9. What this does not protect against

- **Audio-channel harm.** Nothing stops `gain(10)`, a DC blast, a full-scale square wave, or a
  sudden onset on headphones. A hard limiter and master gain cap on the sandbox's output bus are
  cheap and should be built, but they sit *inside* the container, degrade quality when they engage,
  and do not prevent unpleasant or startling output. Hearing damage is a residual accepted risk.
- **Browser and platform bugs.** An escape via V8, WebAudio, an audio decoder or frame isolation
  defeats everything above. Mitigation is operational: a current browser, nothing valuable in the
  ingest profile.
- **Host resource exhaustion during ingest.** §7's limits are per pattern; hundreds in sequence can
  still fill the disk, exhaust RAM or peg the CPU for hours. Bound the *run*, not just the item.
- **Side channels** — timing, cache probing, Spectre-class. COOP/COEP would help; we are not
  enabling it, because COEP requires every cross-origin subresource to opt in via CORP/CORS, which
  conflicts with Tier R **[S9]**.
- **Supply chain** — Strudel, its npm tree, the sample hosts. Pinned versions and content hashes
  give *integrity* (the same bytes as last time), not *trust* in those bytes.
- **The decision to run ingest at all.** This design shrinks the blast radius of executing several
  hundred unreviewed programs; it does not make it zero, and no browser-level design can. That
  residual risk is accepted knowingly by whoever starts the run.
- **Correctness of the container.** One relaxed attribute, one `innerHTML`, one visible frame and
  the boundary is gone; §5's invariants need a test, not a comment. In particular, if
  `pianoroll`/`draw` output is ever rendered from inside the frame rather than redrawn by the
  parent from hap data, end-user asset #1 comes straight back. Phase 2's cycle view is
  parent-drawn, so we start compliant; the pressure to relax arrives with Phase 7's polish.

## 10. Decide in Phase 0

**Settled here** — change by amending this document, not in passing:

1. Containment, not validation, is the boundary; subset checks are for representability only.
2. Distinct origin **and** `sandbox="allow-scripts"`, `allow-same-origin` withheld; frame hidden,
   `allow=""`, never painting.
3. Three tiers (§5.3); Tier N is the default for untrusted material and covers the oracle, the
   filters and live scoring, and runs in a Worker so it is unconditionally killable.
4. No network at play time: hash-keyed hermetic bundle, Tier R the only fetch — ingest-only,
   allowlisted, logged, fail-closed.
5. **The URL-hash format can only express bundle-resolvable sample references.** The item that must
   land before Phase 3 ships, and the reason this document exists now.
6. Determinism stubs in Tier N; signal deny-list enforced at importer, corpus filter and sandbox.
7. Rejection is hard — truncated hap lists are errors, never partial results.
8. Browser memory is unenforceable; the deadline and hap ceiling are the accepted proxies.

**Needs a spike before it can be relied on:**

| # | Question | Blocks |
|---|---|---|
| S1 | Does `iframe.remove()` from the parent reclaim a cross-origin frame spinning in `while(true){}`, and does the parent stay responsive? Chrome and Firefox. | Whether Tiers B/R have a kill at all (§7) |
| S2 | How does Strudel's evaluator execute transpiled code — `new Function`, or dynamic import of a blob module? | Sandbox `script-src` (§5.2) |
| S3 | Do `@strudel/core`, `@strudel/mini` and the transpiler load and evaluate in a Worker with no DOM? | Whether Tier N can be a Worker (§5.3) |
| S4 | Does overriding `globalThis.fetch`/`XMLHttpRequest` intercept *all* of superdough's sample loading, or does it also use `Audio` elements, `importScripts`, or its own worker? | Whether the Tier R proxy is watertight (§6) |
| S5 | Does a cross-origin `allow-scripts` iframe inherit the parent's autoplay gesture with `allow="autoplay"`, or need its own? | Playback design; interacts with Spike B and Phase 5's entry gesture |
| S6 | The complete set of Strudel signals reading live mutable state, from `signal.mjs` and the input modules. | The deny table (§8) |
| S7 | AudioWorklet module loading under CSP — `script-src` or `worker-src`, and does superdough need `blob:`? | Sandbox CSP (§5.2) |
| S8 | Measured hap counts, evaluation times and source lengths across the seed corpus. | Every number in §7 |
| S9 | Is COOP/COEP worth it (process isolation, memory measurement) against the CORP burden on Tier R? | §9's side-channel position |
| S10 | Can `samples()` be stubbed to resolve without network so Tier N evaluation completes, and does missing sample data change `queryArc` output at all? Expected no; unverified. | Whether Tier N can analyse sample-loading patterns (§5.3) |

Deferred past Phase 0, deliberately: whether Tier R runs in a container or VM rather than a
dedicated browser profile. Worth doing; not worth blocking Phase 0 on.
