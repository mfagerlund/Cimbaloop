/**
 * What this is, where the work goes, and who made the parts — the page a person opens before they
 * trust the tool with something.
 *
 * ❗**It exists because the app was telling people something untrue.** `Library.tsx` promised *"Saved
 * in **this browser**, on this machine — not to an account, and not anywhere you could reach from
 * another computer"*, which was exactly right when it was written and has been **false since R4**
 * whenever a server is configured: the shelf is then the *server's*, the song leaves the machine, and
 * anybody holding its link can open and edit it. Same family as `config.ts` documenting a
 * room-sharing claim that did not exist and `Room.tsx` offering to *"send them this page's
 * address"* — **prose written before a feature and read afterwards as a description of it**.
 *
 * ## Why `WhereWorkLives` is a component and not two paragraphs
 *
 * ❗The posture is stated on **two** surfaces — here, and at the top of the library where somebody is
 * about to delete something. This codebase's recurring defect is *a fact derived twice by two
 * surfaces that then disagree* (`tieCells`, the chip and the banner, the shelf and the room), and a
 * privacy claim is the worst possible place for that: the two copies would drift, and the one that
 * drifted would still read as a promise. So there is one component, it takes the server as an
 * argument, and **neither caller can state the posture without it**.
 *
 * ## What the page is *about*, which was wrong in a quieter way
 *
 * ❗**It led with the sequencer and then spent three of its five sections on identity**, so a person
 * reading it came away thinking the subject was anonymity. It is not. The subject is making songs
 * with other people; anonymity is a *mechanism* underneath it — the thing that lets a class
 * collaborate without anybody filing a consent form — and no-messaging is a **design decision**
 * rather than a feature that has not been built yet. Both were being reported as if they were the
 * product's pitch, which undersells the tool and, worse, reads as skittishness about something.
 *
 * The order now is what it is for, how you do it with somebody, where the work lives, then who you
 * are. Identity is answered where it belongs — third, briefly, pointing at the policy.
 *
 * ❗**Not a marketing page**, and that is the scope guardrail rather than taste: the studio must not
 * be shown to the Strudel community during the PoC, because outside contributions are the one
 * irreversible act. Crediting Strudel is required and correct — it is AGPL and this app runs on it.
 * Advertising to its community is the thing being avoided, so there is nothing here that invites
 * anybody to share, follow or tell a friend.
 *
 * ❗**~~The PoC is closed-source~~ — it is AGPL-3.0-or-later as of D26, 2026-08-25**, and this panel
 * is where that is said. The guardrail above is unchanged by it: its reason is *contributions*, not
 * visibility, and the licence obliges an offer of source rather than the acceptance of a patch. So
 * the *Built on* section names Cimbaloop's own licence and links `/source.html` — crediting an
 * upstream licence is not the same act as declaring your own, and only the second is owed to
 * somebody who was handed a copy.
 */
import type { JSX } from 'react';

/**
 * The build, so a bug report can name one.
 *
 * ❗Injected by `vite.config.ts` at config time, with a fallback, because a version that has to be
 * remembered is a version that is wrong. `0.0.0` from `package.json` would be worse than nothing —
 * it never changes, so it would look like a build identifier and identify nothing.
 */
/**
 * ❗**Read through a `try` and an optional chain, the same shape `config.ts` uses.** `import.meta` is
 * a syntax error outside a module and `import.meta.env` is simply absent under vitest, so the
 * fallback is what every test sees — which is also the check that the guard works.
 *
 * ❗**The keys are written out rather than reached through a variable**, because `define` is a
 * textual substitution: `env[name]` is never replaced, and the value would be `undefined` in the one
 * place it is supposed to exist.
 */
function stamped(which: 'build' | 'builtAt'): string {
  try {
    const v =
      which === 'build'
        ? (import.meta.env?.VITE_CIMBALOOP_BUILD as string | undefined)
        : (import.meta.env?.VITE_CIMBALOOP_BUILT_AT as string | undefined);
    return typeof v === 'string' && v !== '' ? v : 'dev';
  } catch {
    return 'dev';
  }
}

export const BUILD: string = stamped('build');
/**
 * The day this bundle was built — a different fact from the commit it was built at, and the one
 * that answers "is what I am looking at what we last shipped".
 */
export const BUILT_AT: string = stamped('builtAt');

/**
 * Where a person's songs actually are, said truthfully for the configuration they are in.
 *
 * `server` is the origin the editor is talking to, or `null` for a purely local session.
 *
 * ❗**The online arm says the link is the permission**, which is the single most important sentence
 * in this app for somebody deciding what to put in it. A project id is 64 bits and unguessable, so
 * the song is not *exposed* — but it is not private either, and `access.ts` is explicit that a link
 * project has "the posture of an unlisted URL: anyone you send it to can open and edit it". A person
 * who has not been told that will find out by being surprised.
 */
/**
 * The same fact as `WhereWorkLives`, in one line, for the foot of `/songs`.
 *
 * ❗**Here rather than in `Library.tsx`, and that is the standing rule of this file rather than
 * tidiness.** The collection used to render two paragraphs of this at the *top* of the list, and
 * before that a literal that claimed the songs were in this browser alone — true when written, false
 * since R4, in the panel where somebody is deciding whether it is safe to delete something. The rule
 * that came out of it is that the collection states the posture only by delegating, so the two
 * surfaces cannot drift into two different promises. §6.5 cut the paragraphs; it did not cut the
 * rule, so the line they were replaced by lives beside them.
 *
 * ❗A `string`, not a `JSX.Element`, and that is the whole difference between the two: this one is a
 * footnote at the bottom of a page somebody came to for their songs. The full argument — the link is
 * the permission — belongs where somebody is reading about the app, and repeating it under every
 * list is how it stops being read at all.
 */
export function whereTheseAre(server: string | null): string {
  if (server === null) return 'These songs are in this browser only.';
  try {
    return `These songs are on ${new URL(server).host}.`;
  } catch {
    // A server string that will not parse is still a server, and naming it verbatim beats claiming
    // there is not one.
    return `These songs are on ${server}.`;
  }
}

/**
 * 🛑 **Rewritten for D22 — the sentence this used to lead with is the one the pivot reverses.**
 *
 * It said your songs were *saved in this browser* and that the server was where they also went. The
 * order is the other way round now: the server is the library, and this browser keeps a copy so the
 * app is quick and so an unreachable server costs you reading rather than listening. `UI-PLAN.md` §2
 * is the argument; `cachedStore.ts` is the mechanism.
 *
 * ❗**The no-server build keeps its own paragraph, and it is honest about being a different thing.**
 * It is S9's classroom switch and the local development build — a real mode, not a fallback — and
 * the one place in the app where "this browser, on this machine" is still the whole truth. Saying so
 * plainly is better than a paragraph that reads as a limitation of the product.
 *
 * ❗**And the eviction hedge is gone with the persistence button** (§8 item 1). It said "a copy that
 * outlives the browser's storage", which was the right thing to promise when the browser's storage
 * *was* the library. Exporting is still worth doing and now for the honest reason: it does not depend
 * on that server still being there.
 */
export function WhereWorkLives({ server }: { server: string | null }): JSX.Element {
  if (server === null) {
    return (
      <p className="lib__where">
        This build has <strong>no server</strong>, so your songs are saved in{' '}
        <strong>this browser, on this machine</strong> — not to an account, and not anywhere you
        could reach from another computer. That is a way of running Cimbaloop for a classroom or for
        development rather than how it usually runs. Save them all to a file to move them anywhere
        else.
      </p>
    );
  }
  return (
    <p className="lib__where">
      Your songs are saved on <strong>{server}</strong>. This browser keeps a copy of what you have
      opened, so the app is quick and so you can still listen to and read a song when the server
      cannot be reached — but <strong>editing needs the server</strong>, and where the two disagree
      the server is right. <strong>A link to a song is permission to open and edit it</strong> —
      anyone you send one to can change the music, and there is no password on it. Save them all to a
      file to keep a copy that does not depend on that server still being there.
    </p>
  );
}

/**
 * The whole page. `App` puts it behind an `Info` button, so the heading and the dismissal are the
 * modal's.
 *
 * ❗**The wordmark that used to open this is gone, and the reason is that this stopped being a lid.**
 * It was a `.modal__brand` band — the mark at `--t-2xl`, centred, above the prose — and it earned
 * that when About was a modal *over* the editor, covering the header: it was then the only thing on
 * screen saying whose app this was. `/about` is a route now and renders **under** `.top__bar`, so
 * the same mark was already drawn 100px higher and a hundred pixels to the left, at a different
 * size. Two wordmarks, one screen, disagreeing about where the page begins. The title bar names the
 * page and the header carries the identity, which is one job each.
 */
export function About({ server }: { server: string | null }): JSX.Element {
  return (
    <>
      <p>
        <strong>Cimbaloop is for making songs, and for making them with other people.</strong> You
        build loops on a grid — drums as hits, melodies on the same grid or on a piano roll — and
        arrange those loops into sections that play in order. A loop is where you start; a song is
        what you end up with.
      </p>
      <p>
        The music never stops while you edit it. There is no play-to-hear step and no submit button
        anywhere, because every change is meant to be a thing you <em>hear</em> rather than a thing
        you commit — which is also what makes two people editing at once feel like playing together
        rather than taking turns.
      </p>

      <h3>Working on something together</h3>
      <p>
        Send somebody the song’s link and they are in it — no install, no account, no waiting to be
        approved. Two, three, four people can edit one song at the same time, each seeing the others’
        changes land as they happen and hearing the result immediately. You can also make an{' '}
        <strong>invitation</strong> instead of handing out the song’s own address: a separate link
        you can name, limit and withdraw later, for when you want to let a group in without giving
        away something you cannot take back.
      </p>
      {/* 🛑 **This paragraph is a constraint on what may be built, not a description to be updated
          afterwards.** It is the promise `CLAUDE.md` names as the thing that makes the school case
          safe rather than merely unaddressed. ❗A feature that lets one person put arbitrary audio
          in front of another falsifies it: a microphone plus a shelf the whole class can open is
          user-to-user audio delivery, and D33 narrowed *editing* rather than listening. Moderation
          cannot rescue it either — no account to suspend under S9, no slip to revoke (D27), and a
          report button would itself be a messaging surface (`TEACHER.md` §9.1). So either the
          feature keeps this sentence true, or this sentence goes FIRST and deliberately. The order
          is the difference between a decision and a defect, and this repo has met the other order
          twice: D24's deletion, and `privacy.html` promising a published visibility that did not
          exist. `docs/RECORD.md` §4.1 is the worked case. */}
      <p>
        <strong>There is no chat, and that is deliberate.</strong> No messages, no comments, no
        nicknames to type — the only thing you can send another person here is music. It keeps the
        tool usable by a class without becoming somewhere children can be contacted, and it keeps
        everyone’s attention on the song. Finding people to work with is meant to happen elsewhere;
        this is the room, not the noticeboard.
      </p>

      <h3>Where your work lives</h3>
      <WhereWorkLives server={server} />

      <h3>Who you are</h3>
      {/* ❗This paragraph opened with "There are no accounts, and nothing here asks who you are" —
          false since S3 shipped sign-in, on the page whose entire job is to be true. The anonymous
          half is still exactly right and is still the default, so it is kept as the default rather
          than rewritten away. */}
      <p>
        <strong>You do not need an account, and nothing here asks who you are until you say so.</strong>{' '}
        When you join a song, this tab makes up a random identity for itself and the server turns
        that into an anonymous id. It is kept for <em>this tab only</em> and it is gone when you
        close it. The name other people see you under — <em>zesty otter</em>, <em>brave heron</em> —
        is generated from that id, not chosen, and neither is your colour.
      </p>
      <p>
        You <em>can</em> sign in with Google, and the only thing it buys you is ownership: a song
        made while signed in is yours, so you can decide who else may open it. A song made
        anonymously has no owner and cannot be given one afterwards. Some servers are set up with no
        sign-in at all, and there the header says so.
      </p>
      {/* ❗Scoped to the signed-out reader, and it must stay that way. This read "Nothing is
          collected: no email" — flatly, one paragraph after the page offers Google sign-in, which
          stores exactly an email. Same defect as the lede this file was created to fix, and the same
          shape as every other one here: prose written for one configuration and left standing when
          a second one shipped. `privacy.test.ts` forbids the unconditional form on the policy page;
          the honest version of it is a condition on the *reader*, which does not expire. */}
      <p className="modal__aside">
        If you have not signed in, nothing is collected: no email, no profile, no nickname you could
        type. Two visits by the same person are two strangers. What the server keeps either way is
        the music itself, the times it was saved, and a log of which id made which edit — which is
        what lets the history panel say what happened and what lets undo know whose edit was whose.
        The full account, including what an account holds if you make one, is on the{' '}
        <a href="/privacy.html" target="_blank" rel="noreferrer noopener">
          privacy page
        </a>
        .
      </p>

      <h3>Built on</h3>
      <p>
        The sound and the pattern language are <strong>Strudel</strong> — a live-coding music system
        for the browser, licensed <strong>AGPL-3.0-or-later</strong>.{' '}
        <a href="https://strudel.cc" target="_blank" rel="noreferrer noopener">
          strudel.cc
        </a>
        . Everything you build here is a Strudel pattern underneath, and the{' '}
        <strong>strudel</strong> button shows you the source for the song you have open.
      </p>
      <p>
        The drum and instrument samples are <strong>Dirt-Samples</strong>, collected for the Tidal
        Cycles project, whose individual sounds carry their own licences from their own contributors.
      </p>
      {/*
        🛑 **The AGPL's offer of Corresponding Source, and it is owed to every person reading this.**
        The paragraph above has named Strudel's licence since this panel was written; it never named
        Cimbaloop's own, which is the same licence for the reason `docs/LICENCE.md` sets out — the
        bundle your browser was handed contains Strudel, so what was conveyed is covered.

        ❗**A link, not an email address.** §13 asks for the source to be *offered*, and an offer
        somebody has to write a letter to collect is the shape this repo already caught once, on the
        privacy page: a promise with a mechanism nobody built reads exactly like a promise with one.
        `/source` is a real page and `/source.tar.gz` is a real file, both checked by the deploy.

        ❗**`/source.html`, not `/source`, and that is the same choice the privacy link above makes.**
        Caddy serves the page at both (`try_files {path} {path}.html`), but **Vite's dev server serves
        only the file** — so the clean URL is a 404 for anybody running `npm run prototype`, which is
        everybody who would notice. `deploy.sh` verifies the clean address in production; the link a
        human clicks is the one that works in both.
      */}
      <p>
        Cimbaloop itself is licensed <strong>AGPL-3.0-or-later</strong> — the same licence, because
        this app hands your browser a copy of Strudel along with its own code. That means you can
        have the source of what you are running, and do what you like with it:{' '}
        <a href="/source.html" target="_blank" rel="noreferrer noopener">
          the source
        </a>
        .
      </p>

      <h3>This build</h3>
      <p className="modal__aside">
        <code>{BUILD}</code> — worth quoting if you report something odd, because it says which
        version was on screen when it happened.
      </p>
    </>
  );
}
