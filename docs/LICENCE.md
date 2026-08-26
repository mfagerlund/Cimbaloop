# The licence

**B1 of `SCHOOL.md`, the blocker that gates every other one.** Written 2026-08-25.

D6 parked licensing on the ground that *"AGPL obligations attach to distribution or network
interaction, so a private PoC is unaffected"*. That ground has moved three times since: R4 put a
server in the plan (D20 answered that half), the app was deployed to a public address on 2026-08-12,
and the goal recorded 2026-08-24 is to hand a hosted copy to somebody else's pupils. This file is the
facts, the argument, the options, and what each option costs.

✅ **Settled 2026-08-25: option A.** Cimbaloop is **AGPL-3.0-or-later**, the repository stays private
and unadvertised, and the Corresponding Source is offered at `/source` by the deployment itself. §4
is what was built; **`SCHOOL.md` B1 is closed**. The one thing that changed about the *plan* is §1.5:
**B2 is not independent of this**, because hosting the sample mirror makes us the redistributor of
audio whose licence reads `null`.

🛑 **I am not a lawyer and none of this is legal advice.** Everything in §1 is *measured* and can be
re-checked from the named files. §2 is a reading of a licence text; §3 weighs options. Where I am
reasoning rather than measuring, the sentence says so.

---

## 1 · What is actually true, measured

### 1.1 What is AGPL, read from the installed packages

Read 2026-08-25 from `node_modules/*/package.json` (via PowerShell — the Bash tool cannot see
`node_modules`, and an empty result there means *"I did not look"*):

| Package | Version | Licence |
|---|---|---|
| `@strudel/core` | 1.2.6 | **AGPL-3.0-or-later** |
| `@strudel/mini` | 1.2.6 | **AGPL-3.0-or-later** |
| `@strudel/tonal` | 1.2.6 | **AGPL-3.0-or-later** |
| `@strudel/webaudio` | 1.3.0 | **AGPL-3.0-or-later** |
| `superdough` | 1.3.0 | **AGPL-3.0-or-later** |
| `react` · `react-dom` | 19.2.8 | MIT |
| `socket.io` · `socket.io-client` | 4.8.3 | MIT |
| `acorn` | 8.18.0 | MIT |
| `fraction.js` | 5.3.4 | MIT |

**Five AGPL packages, and nothing else in the tree is copyleft at all.** That is the whole exposure,
and it is smaller than the roadmap's prose implies.

### 1.2 The relay does not contain the Program

`apps/server/package.json` declares exactly `socket.io`. Its only route into our own code is
`core.ts`, which names `@cimbaloop/sequencer-model`, and that package links `@cimbaloop/loopgraph`
and nothing else — **asserted by a transitive import walk plus a real `node` process**, in
`packages/sequencer-model/src/boundary.test.ts`, on every `npm test`. This is D20/D21, and it was
built for exactly this question.

So **§13's network clause has nothing to attach to on the server side.** §13 speaks about *"your
modified version"* of the Program; the relay is not a version of Strudel, modified or otherwise. It
never loads a line of it. That was the expensive architectural decision and it has already been paid
for.

### 1.3 The browser bundle *does* contain the Program, and we serve it

`vite build` (`apps/prototype/vite.config.ts`) bundles `@strudel/core`, `/mini`, `/tonal`,
`/webaudio` and their `superdough` dependency into the client JavaScript, together with our own
sources. `runtime.ts` is the file that imports them and it is the app's vocabulary — it is not
severable.

**Serving that bundle to a browser hands the recipient a copy.** Under GPL/AGPL §0 that is
*conveying*. It is not the "aggregate on a volume of storage" carve-out and it is not "mere
interaction over a network" — the bytes arrive on the user's machine.

❗**This is already happening.** `cimbaloop.com` has been live since 2026-08-12. It is unadvertised
and `robots.txt` disallows everything (`DEPLOY.md` §9.2), but neither of those is access control, and
the app's own posture — *reachable by address, not advertised* — is stated there as explicitly not
being security. A school pilot does not create the conveyance. It creates **recipients with a
relationship to us**, who could ask, and to whom the answer currently would have to be *no*.

### 1.4 What is owed and does not exist

- ❌ **No `LICENSE` file** anywhere in the repo. Checked: `ls LICENSE*` at the root finds nothing.
- ❌ **No offer of Corresponding Source.** Nothing in the app, on `/privacy`, or in any header says
  where a recipient could get the source of what they were served.
- ✅ **Attribution exists and is good.** `About.tsx` §*Built on* names Strudel, names
  **AGPL-3.0-or-later**, links `strudel.cc`, and separately credits Dirt-Samples. That is §4's
  notice obligation substantially met already, and it is the part usually skipped.
- ✅ **The corpus does not ship.** `ROADMAP.md` §7 item 4 requires this. Verified 2026-08-25: no file
  under `apps/prototype/src`, `packages/*/src` or `apps/server/src` imports or reads anything under
  `corpus/` outside a test. Vite's `root` is `apps/prototype`, so it could not be picked up as a
  static asset either. **Nothing to do here — it is already true.**

### 1.5 ❗The samples are a second licence question, and B2 makes it worse

`DECISIONS.md` (Verified, 2026-08-04) records that `tidalcycles/Dirt-Samples` and
`ritchse/tidal-drum-machines` both report **`license: null`** on the GitHub API. Today the app
*links* to them: `samples()` registers `raw.githubusercontent.com` URLs and each browser fetches
directly from GitHub. We distribute nothing.

🛑 **B2's mirror changes who the distributor is.** Hosting `strudel.json` and 2 038 audio files on our
box, and pointing `VITE_CIMBALOOP_SAMPLES` at it, makes us the party redistributing audio whose
licence is `null` — to a school, at our own domain. That is a *stronger* act than the AGPL question,
because with AGPL we at least know what the terms are.

This is a genuine finding of this pass and it changes the order in `SCHOOL.md` §3: **B2 is not
independent of B1.** Either the mirror carries a pack we have the right to redistribute, or B2 is
blocked on the same conversation.

✅ **Followed up 2026-08-26 in `docs/SAMPLES.md`, and it is worse and better than this paragraph
says.** Worse: Tidal's own maintainer has answered the redistribution question in public —
*"the provenance of the contents of Dirt-Samples is largely unknown"* — so this is not a licence we
have failed to find, it is one that does not exist, and mirroring is off the table rather than
merely risky. Better: the app's entire `808*` family is bit-for-bit `tidalcycles/sounds-tr808-fischer`,
which is **CC0-1.0** with a named copyright holder and per-pack `clean-0.1` metadata. So part of what
we serve already has a documented source. `SAMPLES.md` §2 is the measurement and §3 the options.

---

## 2 · The argument, in one paragraph

We bundle five AGPL-3.0-or-later libraries into a client we serve to third parties. Under §5 that
makes the served bundle a work based on the Program, conveyable only under AGPL-3.0-or-later and only
with an offer of the Corresponding Source — which for a minified bundle means the preferred form for
modification: our TypeScript, the build configuration, and the scripts. The relay is out of scope
because it does not contain the Program (§1.2). **The choice is therefore not "AGPL or not" — that
was decided the day `runtime.ts` imported `@strudel/webaudio`. The choice is whether to comply, stop
serving, or replace the engine.**

### 2.1 The guardrail is not what stands in the way, and this is the important correction

`CLAUDE.md` and `DEPLOY.md` §9.2 both say: *do not show the studio to the Strudel community during
the PoC.* §9.2 also states the reason, precisely: **outside contributions** would create a set of
copyright holders whose unanimous consent any relicensing would then need. That is the irreversible
act.

**AGPL compliance does not require accepting a single contribution.** It requires giving recipients
the source of what they were served. Those are different acts, and this repo has been treating them
as one:

- Nothing in the AGPL obliges a public repository, an issue tracker, a pull-request queue, or an
  announcement. A tarball served from the app satisfies it.
- We hold 100 % of the copyright in our own code. Releasing it under AGPL does not stop us
  relicensing *our* code later — it only means copies already released stay released, and that the
  *combined* work with Strudel can never be proprietary.
- The moment that stops being true is the first merged outside patch. That is still forbidden, still
  irreversible, and is untouched by anything below.

So the honest statement of B1 is much narrower than *"the licence blocks the pilot"*: it is
**"we owe our users a source offer, and we have not built one"**.

---

## 3 · The options

| | Option | What it costs | Verdict |
|---|---|---|---|
| **A** | **Comply at the deployment.** Licence the combined work AGPL-3.0-or-later, add a `LICENSE`, serve the Corresponding Source from the app, keep the git repo private and unadvertised | A day of work. No repo goes public, no announcement, no contributions accepted | ✅ **CHOSEN 2026-08-25** |
| **B** | **Comply by opening the repo.** As A, plus `mfagerlund/Cimbaloop` goes public | Same work, plus it puts the studio in front of the Strudel community — the thing the guardrail exists to prevent — and invites the one irreversible act | ❌ Strictly worse than A for this goal. Available later; not needed now |
| **C** | **Replace the engine.** Own scheduler, own synth, own sampler, own effects | `superdough` is the entire audio path and `runtime.ts` is the vocabulary. Months, and it re-opens every measured behaviour in `docs/lessons/strudel-engine.md` | ❌ Not credible before a pilot |
| **D** | **Don't hand it to anyone.** Take the site down or keep it to us | Abandons the goal recorded 2026-08-24 | ❌ Only if A is refused |
| **E** | **Ship and say nothing** | — | ❌ Not on the table. The pilot is with children, at a named institution, under our own domain |

### 3.1 Why A rather than B

B is the reflex — *AGPL means open source, so open the repo* — and it is a category error here. The
AGPL's obligation runs **to the recipients of the work**, not to the public. §13 says *"all users
interacting with it remotely"*; a school's pupils are those users, and an offer inside the app
reaches every one of them. Nobody else is owed anything, because nobody else has received a copy.

A keeps every property the guardrail was protecting: no discovery by the Strudel community, no
contributions, no set of outside copyright holders, and the vendored `corpus/` stays out (§1.4, and
it already does). It gives up exactly one thing — the pretence that this is a closed-source
product — and that pretence was already false the moment the bundle went on the wire.

---

## 4 · A was chosen 2026-08-25. This is what was built

Small, and mostly already in place. None of it was design work.

- [x] **`LICENSE` at the repo root** — the AGPL-3.0-or-later text, **verbatim**, and copied from
      `node_modules/@strudel/core/LICENSE` rather than retyped. `source.test.ts` asserts the two are
      byte-identical, which is a check against a copy we did not write and cannot edit.
      ❗**The copyright line is *not* prepended to it.** The document says on its own second page
      that changing it is not allowed, so the `Copyright (C) 2026 Mattias Fagerlund` notice and the
      FSF's no-warranty paragraph live in `README.md` under *Licence* instead.
- [x] **A Corresponding Source offer, served by the app.** `apps/prototype/source.html` at `/source`,
      and `scripts/deploy.sh` writes `dist/source.tar.gz` with
      `git archive --prefix=cimbaloop-<sha>/ "$at"` — **from the commit, not from the working tree**,
      inside `build()` so `emptyOutDir` cannot wipe it, and taking the same `$at` the build does so
      the rollback path produces the previous commit's source without anybody remembering to.
      ❗**No Caddyfile change was needed**, which matters because a Caddy change is a separate
      deliberate act (`DEPLOY.md` §10): the existing `try_files {path} {path}.html` block serves
      `source.html` at `/source`, and `source.tar.gz` as itself.
      ❗Exclusions: `corpus/`, by `.gitattributes` `export-ignore` — a rule spelled in the tree
      travels with the commit, where one spelled in the script does not. Not excluded:
      `VITE_CIMBALOOP_TOKEN`, which is already readable out of the bundle in about fifteen seconds
      (`DEPLOY.md` §9.1, B5), so hiding it would protect nothing and make the tarball not-the-source.
- [x] **`verify()` checks both halves**, because they fail separately: the page is a build input and
      dies when `vite.config.ts` changes, the archive is written by `build()` and dies when something
      else rebuilds `dist/`. Either alone still reads as fine from the other's check.
- [x] **A line in `About.tsx`, under *Built on*.** The section had named *Strudel's* licence since it
      was written and never named its own — and crediting an upstream licence is not the same act as
      declaring yours. Now says the app is AGPL-3.0-or-later and links `/source`.
- [x] **The server is in the tarball.** §1.2 says the relay does not contain the Program and that is
      right; including it costs nothing and turns an argument into an answer.
- [x] **`source.test.ts`** — 16 checks in `privacy.test.ts`'s shape: every claim the page makes about
      the archive, checked against the thing that has to make it true, comment-stripped so no rule is
      proved by its own rationale, **with the control** that nothing but `corpus/` is `export-ignore`d.
      Both controls were run red before being accepted.
- [x] **`deploy-drill.sh` drills the archive**, including that its prefix names the deployed commit —
      which is also what proves it came from the commit rather than the tree.
- [x] **`DECISIONS.md` D26**, appended. D6 is superseded in part, said where the next session reads it.
- [x] **`SCHOOL.md` B1 → resolved**, and B2 carries §1.5's finding.

🛑 **The drill was already red and had been for four days.** `deploy.sh`'s deploy-counter ratchet was
added after `deploy-drill.sh` was written; the fake repo had no `version.json`, so both reads fell
back to `0` and **every** run died at the ratchet before reaching anything it was drilling — ten of
sixteen checks failing for one reason that had nothing to do with the rollback. Found by running it,
not by reading it. Fixed, plus a case 4 that drills the ratchet itself, and the generalisation is
worth its line in `guards-and-tests`: **a harness that fails for the wrong reason is not a red test,
it is a blind one** — and the rollback branch is the only thing that exercises it, so for four days
nothing did. 21/21 now.

### 4.1 What is deliberately *not* on that list

- **Per-file `SPDX-License-Identifier` headers.** Considered and rejected as *not owed*. §4 asks that
  notices be kept intact and §5(a) that **modified** files carry notices — and the files being
  modified there are the Program's, which is Strudel, which we do not modify. Per-file notices are an
  FSF recommendation, not a condition of conveying. Against that: several hundred source files, each
  already carrying a docblock that is the most valuable prose in this repo, and a mechanical churn
  through all of them buys nothing a `LICENSE`, a README notice, the About panel and `/source` do not
  already say. Available later; not a gap.
- **Publishing the repo**, announcing anything, a contribution policy, a `CONTRIBUTING.md`, or a
  public issue tracker. Each is the irreversible act wearing a compliance costume.
- **A `robots.txt` carve-out for `/source`.** `Allow: /privacy` is the only one, and
  `privacy.test.ts` holds a control that nothing else is carved out. Crawlers are not recipients:
  the offer is reached from inside the app by the people who were served the code, which is exactly
  who §13 names. Leaving robots alone keeps the studio unadvertised and that control green.

---

## 5 · What this file does not settle

- **The samples (§1.5).** A licence for the audio we would mirror is a separate question with a
  separate answer, and it is owed before B2 rather than after. Candidates exist — packs with explicit
  CC0/CC-BY terms — but choosing one changes which sounds the presets name, so it is a product
  decision as much as a legal one.
- **Whether a pupil's *song* has a licence.** `SONG-MANAGEMENT.md` §10.7 designed this and refused to
  build it, for the `custodian` reason. Unchanged by anything here.
- **Trademark.** "Strudel" is somebody's project name. Crediting it is required; implying endorsement
  is a different thing, and `About.tsx`'s wording does not.
