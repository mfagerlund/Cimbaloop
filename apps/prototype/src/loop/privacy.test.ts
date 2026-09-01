/**
 * The privacy page's claims, checked against the code that has to make them true.
 *
 * ❗**This file exists because `privacy.html` is a deliberate duplicate.** The policy states things
 * the About modal also states, and this codebase's recurring defect is *a fact stated twice by two
 * surfaces that then disagree* — `tieCells`, the room chip and the error banner, the shelf and the
 * room. Sharing the prose between them was rejected for a reason given at the top of `privacy.html`:
 * a React-rendered policy is a policy that 404s when the bundle breaks, which is exactly when
 * somebody is looking for it.
 *
 * So the mitigation is not shared code, it is a **failing test**. Every load-bearing sentence on
 * that page is a claim about something in this repo, and each one is checked here against its
 * source. A claim the code stops honouring is then a red suite rather than a lie on a public page —
 * which is the one category of stale prose that is worse than a stale docblock, because somebody
 * else relies on it.
 *
 * ❗**Scanned on a comment-stripped copy.** The docblock at the top of `privacy.html` names most of
 * the tokens this file looks for, so a scan of the raw text would match the *explanation of the
 * rule* instead of the rule — the third time this repo has hit that shape (`css.test.ts` matched a
 * comment describing `.hits__b:disabled`; `library.test.ts` matched the prose above the effect it
 * was policing). Every assertion below reads `POLICY`, never `RAW`.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(resolve(here, rel), 'utf8');

const RAW = read('../../privacy.html');
/** The page as a reader meets it: no HTML comments, so no rule is proved by its own rationale. */
const POLICY = RAW.replace(/<!--[\s\S]*?-->/g, '');

const ABOUT = read('./About.tsx');
const IDENTITY = read('./identity.ts');
const AUDIO = read('../audio.ts');
const VITE = read('../../vite.config.ts');
const DB = read('../../../server/src/db.ts');
const RESUME = read('./resume.ts');
const ACTOR = read('../../../server/src/actor.ts');

describe('the privacy page exists and is reachable', () => {
  it('is a build input, or it is absent from the deployed site', () => {
    // Left out of `rollupOptions.input` the page still renders under `npm run prototype` and simply
    // does not exist in `dist/` — which is the configuration Google is pointed at.
    expect(VITE).toMatch(/privacy:\s*resolve\(here, 'privacy\.html'\)/);
  });

  it('is linked from the About modal', () => {
    // Google requires the policy reachable *from the app's home page*, and the About modal is the
    // only surface in this app that is. A policy nothing links to fails the console review.
    expect(ABOUT.replace(/\/\*[\s\S]*?\*\//g, '')).toContain('/privacy.html');
  });

  it('was actually read — all six sources, non-empty', () => {
    // ❗A source scan goes green when its inputs vanish. `library.test.ts`'s door scan passed while
    // covering nothing, because the files it policed had moved and `readdirSync` found none of
    // them. Every scan in this repo now asserts what it looked at.
    for (const [name, text] of [
      ['privacy.html', POLICY],
      ['About.tsx', ABOUT],
      ['identity.ts', IDENTITY],
      ['audio.ts', AUDIO],
      ['vite.config.ts', VITE],
      ['db.ts', DB],
    ] as const) {
      expect(text.length, name).toBeGreaterThan(400);
    }
    // And that stripping did not eat the document: the comment is large, the page is larger.
    expect(POLICY).toContain('<h1>Privacy</h1>');
    expect(POLICY.length).toBeGreaterThan(4000);
  });

  it('carries no script, so it renders when the app does not', () => {
    expect(POLICY).not.toMatch(/<script/i);
    expect(POLICY).not.toMatch(/<link[^>]+stylesheet/i);
  });
});

describe('what it claims about identity is what identity.ts does', () => {
  it('the secret dies with the tab, because it is sessionStorage', () => {
    // The page says "gone when you close the tab ... not after thirty days". That sentence is only
    // true while `identity.ts` uses sessionStorage; switching to localStorage to make the identity
    // survive a reload across days would silently turn it into a false statement on a public page.
    expect(POLICY).toContain('sessionStorage');
    expect(IDENTITY).toContain('globalThis.sessionStorage');
    expect(IDENTITY).not.toContain('globalThis.localStorage');
  });

  it('the secret is 128 bits, as the page says in words', () => {
    expect(POLICY).toMatch(/128-bit/);
    expect(IDENTITY).toMatch(/SECRET_BYTES = 16/);
  });

  it('the id is a hash, which is what makes "cannot be turned back" true', () => {
    expect(POLICY).toMatch(/hash/i);
    expect(read('../../../server/src/actor.ts')).toMatch(/sha-?256/i);
  });
});

describe('what it claims about the resume code is what resume.ts does', () => {
  /**
   * ❗**B3 added four promises to a public page, and each is a claim about code in this repo.** The
   * page is read by somebody who by construction cannot check it — the whole reason `privacy.test.ts`
   * exists — and a code that keeps a child's work is exactly the kind of thing whose description
   * drifts from its implementation without anybody noticing.
   */
  it('sixteen characters, and the page says sixteen', () => {
    expect(POLICY).toMatch(/sixteen letters and\s+numbers/);
    expect(RESUME).toMatch(/CODE_CHARS = 16/);
  });

  it('minted by the browser from its own CSPRNG, as the page says', () => {
    // "generated at random by your own browser" is false the moment a mint route exists, and it
    // would be false *quietly* — the code would still work, and still look random.
    expect(POLICY).toMatch(/generated at random by your own browser/);
    expect(RESUME).toContain('getRandomValues');
  });

  it('🛑 nothing about it is stored on the server, which is a claim about the schema', () => {
    // The page says so outright. `actor.ts` derives the id from the code with no lookup, so there is
    // no row to hold — and if a table ever appears, this is the sentence that becomes untrue.
    expect(POLICY).toMatch(/Nothing about it is stored on the server/);
    expect(ACTOR).toMatch(/export function deriveResumed/);
    const sql = DB.replace(/\/\*[\s\S]*?\*\//g, '');
    expect(sql).not.toMatch(/CREATE TABLE[^;]*\bresume\b/i);
  });

  it('it dies with the tab, because it is sessionStorage', () => {
    // The same guard the anonymous secret gets, for the same reason: moving this to `localStorage`
    // would make a sentence on a public page false, and would silently sign the next pupil at a
    // shared lab machine in as the previous one.
    expect(POLICY).toMatch(/Both die with the tab/);
    expect(RESUME).toContain('globalThis.sessionStorage');
    expect(RESUME).not.toContain('globalThis.localStorage');
  });

  it('a lost code cannot be recovered, which is the hash being one-way', () => {
    expect(POLICY).toMatch(/we cannot give it back to you/);
    expect(ACTOR).toMatch(/sha-?256/i);
  });

  it('and it says when a song gets its owner, because the panel does too', () => {
    // 🛑 The one sentence whose absence would cost somebody their work: a code taken at the end of
    // the lesson protects nothing. `Keep.tsx` says it in the panel; the page says it here.
    expect(POLICY).toMatch(/decided at the moment it is made/);
    expect(read('./Keep.tsx')).toMatch(/keep__warn/);
  });
});

describe('what it claims about the database is what the schema holds', () => {
  /**
   * Every column, extracted from `db.ts`'s `SCHEMA`.
   *
   * ❗**Comments stripped first.** The schema template literal contains docblocks full of
   * parentheses and back-quoted identifiers, so a regex run over the raw text mis-reads prose as
   * SQL — the fourth time a preprocessing step in this repo has consumed more than it meant to.
   */
  const columns = (): string[] => {
    const sql = DB.replace(/\/\*[\s\S]*?\*\//g, '');
    const found: string[] = [];
    for (const match of sql.matchAll(
      /CREATE TABLE IF NOT EXISTS (\w+)\s*\(([\s\S]*?)\n\s*\);/g,
    )) {
      const table = match[1];
      const body = match[2];
      if (table === undefined || body === undefined) continue;
      for (const line of body.split('\n')) {
        const m = /^\s*(\w+)\s+(TEXT|INTEGER)\b/.exec(line);
        if (m !== null) found.push(`${table}.${m[1]}`);
      }
    }
    return found;
  };

  /**
   * ❗**An allow-list, not a deny-list of scary words.** "No `email` column" is a rule that passes
   * for `contact_address`, `google_sub` and `real_name` alike; a deny-list of guessed stems is the
   * shape `signals.ts` already had to abandon after it denied hydra's `.rotate` and a motion export
   * that does not exist. Enumerating instead means **a column added later fails by name**, and
   * whoever adds it has to decide whether the policy still reads true — which is the whole point.
   */
  const KNOWN = new Set([
    'project_head.project_id',
    'project_head.sequence',
    'project_head.schema_version',
    'project_head.name',
    'project_head.created_at',
    'project_head.updated_at',
    'project_head.bytes',
    'project_head.document',
    'project_head.owner_id',
    'project_head.visibility',
    'project_grant.project_id',
    'project_grant.actor_id',
    'project_grant.role',
    'project_grant.granted_at',
    'project_event.project_id',
    'project_event.sequence',
    'project_event.command_id',
    'project_event.actor_id',
    'project_event.events',
    'project_event.command',
    'project_event.committed_at',
    'server_lock.id',
    'server_lock.holder',
    'server_lock.acquired_at',
    'server_lock.beat_at',
    // S3. ❗These six are the *only* personal columns in the schema, and the policy's "Signing in"
    // section is where each is accounted for. Adding them was a governed act: the page previously
    // said "there is no table of people", which this made false, and the sentence was rewritten
    // before the columns were allowed through here rather than afterwards.
    'account.actor_id',
    'account.email',
    'account.name',
    // ❗**Added 2026-08-11, and this gate is what made it a decision rather than a commit.** The
    // owner asked for their real Google avatar; `DEPLOY.md` §7.1 had settled that an account keeps
    // an id, a name and an email, so the column went in, the suite went red *here*, and the policy
    // was rewritten before this line was added — including the sentence that used to promise "no
    // profile picture", which had become false. This is the guard doing the only job it has.
    'account.picture',
    'account.created_at',
    'account.seen_at',
    // S3, the session half. ❗**Nothing here is personal and it still had to be declared**, which is
    // the allow-list working as intended rather than an inconvenience: the policy's sentence is
    // "that is the whole database", so a fourth table makes it false whatever the table contains.
    // `session.key` is a hash of a random number the browser holds — the number itself is never
    // sent to this table, so a stolen copy of the file is a set of records rather than a set of
    // working credentials.
    'session.key',
    'session.actor_id',
    'session.created_at',
    'session.expires_at',
    /**
     * S4, invitations. ❗**Nothing here is taken from the person invited**, and the one field with
     * any of a person in it is `label` — what the *inviter* typed to tell their own links apart
     * ("group B"). `created_by` is an actor id, the same kind of id `project_event` already holds.
     *
     * 🛑 **`code` is a digest and the policy says so**, because the difference matters to somebody
     * reading it: the live link is never written down, so a copy of this file is a set of records
     * rather than a stack of working invitations. Same treatment as `session.key`, same sentence.
     *
     * The row this table added to the page was written **before** these names were allowed through
     * here, which is the order this guard exists to force.
     */
    'project_invite.code',
    'project_invite.project_id',
    'project_invite.role',
    'project_invite.created_by',
    'project_invite.created_at',
    'project_invite.expires_at',
    'project_invite.max_uses',
    'project_invite.uses',
    'project_invite.revoked_at',
    'project_invite.label',
    /**
     * 2026-09-01, the deletion window. ❗**Nothing here is about a person and it still had to be
     * declared**, which is the point of the allow-list rather than a formality: the page's sentence
     * is *"that is the whole database"*, so a sixth table makes it false whatever the table holds.
     * A row is a song id and a clock reading, written when the song is deleted and dropped an hour
     * later — the window in which a `PUT` already in flight could otherwise re-create what somebody
     * had just removed. The policy row was written **before** these two names were allowed through
     * here, which is the order this guard exists to force.
     */
    'project_grave.project_id',
    'project_grave.at_ms',
  ]);

  it('parsed a real schema, not an empty match', () => {
    const found = columns();
    expect(found.length).toBeGreaterThanOrEqual(24);
    expect(found).toContain('project_head.document');
    expect(found).toContain('project_event.actor_id');
  });

  it('stores nothing about a person — every column is one the policy accounts for', () => {
    // The page says "There is no table of people ... only songs, edits and ids". This is that
    // sentence, enforced. A new column is not a failure of the schema; it is a prompt to re-read
    // the policy before shipping it.
    expect(columns().filter((c) => !KNOWN.has(c))).toEqual([]);
  });

  it('personal columns exist only in the one table the policy accounts for', () => {
    // ❗**This used to read "no column name suggests a person" and could not survive S3**, because
    // the product now has accounts on purpose. Deleting it would have been the wrong repair — the
    // guard's value was never "no personal data", it was "personal data cannot appear somewhere
    // nobody looked". So it is narrowed rather than dropped: the *kind* check still fires on the
    // kind, and `account` is the single table permitted to answer it. A `project_head.email` or an
    // `account`-shaped column smuggled into `project_event` still fails, regardless of whether
    // somebody remembered to update the allow-list above in the same commit.
    const personal =
      /(email|password|phone|avatar|picture|given_name|family_name|full_name|display_name|real_name|address)/i;
    const offenders = columns().filter((c) => personal.test(c) && !c.startsWith('account.'));
    expect(offenders).toEqual([]);
  });

  it('the control: the kind check still recognises a personal column', () => {
    // ❗Or the narrowing above could have been a regex that matches nothing, which passes just as
    // quietly. This asserts the predicate itself, since the real schema is now expected to contain
    // matches and "found none" is no longer evidence that it works.
    const personal =
      /(email|password|phone|avatar|picture|given_name|family_name|full_name|display_name|real_name|address)/i;
    expect(personal.test('project_head.email')).toBe(true);
    expect(personal.test('project_event.display_name')).toBe(true);
    expect(columns().filter((c) => personal.test(c))).toContain('account.email');
  });
});

describe('what it discloses about other services is what the browser actually contacts', () => {
  it('names GitHub, because the sample pack is fetched from it at play time', () => {
    // Easy to omit and genuinely material: a cold sample is a request to raw.githubusercontent,
    // which necessarily discloses the visitor's IP to a third party. A policy claiming "nothing
    // else is contacted" while the audio engine fetches from GitHub would be false in the one
    // direction that matters.
    expect(AUDIO).toMatch(/SAMPLE_REPO = 'tidalcycles\/dirt-samples'/);
    expect(AUDIO).toMatch(/github:/);
    expect(POLICY).toContain('raw.githubusercontent.com');
    expect(POLICY).toMatch(/GitHub/);
  });

  it('claims no analytics, and there is no analytics', () => {
    const suspects = /(google-analytics|googletagmanager|gtag\(|plausible|posthog|mixpanel|segment\.com|sentry)/i;
    expect(suspects.test(ABOUT + AUDIO + read('./App.tsx'))).toBe(false);
    expect(POLICY).toMatch(/no analytics/i);
  });
});

describe('the sign-in section is marked unbuilt, and must stop being so when it is built', () => {
  /**
   * ❗**The one guard that protects the future rather than the present.** The policy described
   * Google sign-in in the future tense because it did not exist. The dangerous moment is the day it
   * does and nobody revisits this page — the site would then be collecting something under a policy
   * that says it is "not available yet", which is worse than having said nothing.
   *
   * So: the marker is required *while* no sign-in code exists, and forbidden once any does. There is
   * no state in which somebody has to remember.
   *
   * 🛑 **AND IT WENT GREEN WHILE THE PAGE WAS WRONG, WHICH IS THE POINT OF THIS PARAGRAPH.**
   * Sign-in shipped 2026-08-12. The page still carried a flag reading *"Being rolled out — the
   * sign-in button is not on the page yet, so nothing described here has happened to anybody so
   * far"*, and the lede still said Cimbaloop *"does not have accounts"*. The suite was green
   * throughout, because this guard was keyed to the **literal string** `Not available yet` and the
   * flag had been reworded at some point to `Being rolled out`. The forbidden phrase was gone; the
   * forbidden *claim* was still on a public policy page.
   *
   * Same family as the source scan that went green when the files moved out from under it, and as
   * the enumeration below that named `actor.ts` and missed `google.ts`: **a guard keyed to one
   * spelling of a thing is defeated by respelling the thing, and nothing about its output
   * distinguishes that from a clean pass.** The fix is to key it to the *claims*, plural, with the
   * phrasings collected in one place — and to hold a control that proves the matcher can still see
   * one, so that "no forbidden claim found" is a finding rather than a broken regex.
   */
  /**
   * Every way the page has said, or could plausibly say, that sign-in has not arrived. A claim, not
   * a phrase: each of these is false the day sign-in ships, whichever words carry it.
   */
  const NOT_YET = [
    /Not available yet/i,
    /Being rolled out/i,
    /not on the page yet/i,
    /does not have accounts/i,
    /there are no accounts/i,
    /coming soon/i,
    /nothing described here has happened/i,
    /when this ships/i,
  ];
  const SIGN_IN = /(accounts\.google\.com|VITE_GOOGLE_CLIENT_ID|google\.accounts\.id|GOOGLE_CLIENT_ID)/;

  /**
   * ❗**The server half is enumerated, not named — and the first version of this named it.** It read
   * `['../../../server/src/actor.ts']`, chosen because that was where identity lived when the guard
   * was written. S3 then put the entire Google verification in a *new* file, `google.ts`, and the
   * scan looked straight past the one module that is unambiguously sign-in. That is the same shape
   * as `euclid.ts` hiding two hops beneath a walk that named seven files, and as the door scan that
   * went green when the files moved out from under it: **a list of inputs is a thing you can leave
   * one off**, so the directory is the input and the listing is what gets read.
   */
  const serverSources = (): { text: string; files: string[] } => {
    const dir = resolve(here, '../../../server/src');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
    return { text: files.map((f) => readFileSync(resolve(dir, f), 'utf8')).join('\n'), files };
  };

  const clientSources = (): string =>
    ['./App.tsx', './session.ts', './identity.ts', './config.ts', './httpStore.ts']
      .map((f) => read(f))
      .join('\n');

  it('the scan reads the whole server, including files added after it was written', () => {
    // ❗A scan must assert what it looked at. An enumeration that silently shrinks is a guard that
    // silently retires, and nothing about its output distinguishes that from a clean pass.
    const { files } = serverSources();
    expect(files.length).toBeGreaterThan(8);
    expect(files).toContain('actor.ts');
    expect(files).toContain('google.ts');
  });

  it('says so plainly while it is not built', () => {
    const built = SIGN_IN.test(clientSources()) || SIGN_IN.test(serverSources().text);
    if (built) {
      for (const claim of NOT_YET) {
        expect(
          POLICY,
          `sign-in exists — the policy still carries a "not yet" claim matching ${String(claim)}`,
        ).not.toMatch(claim);
      }
    } else {
      expect(
        NOT_YET.some((c) => c.test(POLICY)),
        'sign-in does not exist — the section must say so, in one of the NOT_YET phrasings',
      ).toBe(true);
    }
  });

  it('the control: the matcher can still recognise a "not yet" claim when one is present', () => {
    // ❗**Without this the assertion above is unfalsifiable.** Every branch of it is a `not.toMatch`,
    // and a `not.toMatch` passes just as happily against a regex that has stopped matching anything
    // — which is precisely how the previous version of this guard sat green over a page that said
    // sign-in had not shipped. So: prove the list bites, on text that is not the policy.
    const wrong = 'Being rolled out. The sign-in button is not on the page yet.';
    expect(NOT_YET.some((c) => c.test(wrong))).toBe(true);
    // ...and prove it is not simply matching everything, which would make the guard above impossible
    // to satisfy rather than trivial to satisfy. Both failure modes are silent; both are covered.
    expect(NOT_YET.some((c) => c.test('Signing in with Google lets you own what you make.'))).toBe(
      false,
    );
  });

  it('the About modal stops claiming there are no accounts, on the same trigger', () => {
    // ❗**Its own test, deliberately, rather than a second assertion inside the one above.** Behind
    // the same `if` it could never fail while the first assertion held, and a guard that cannot be
    // reached reads as coverage without being any. About.tsx is the surface people actually read —
    // "There are no accounts, and nothing here asks who you are" is true today and false the day
    // sign-in ships, and nothing about shipping sign-in would draw an eye to it.
    /**
     * 🛑 **This read `actor.ts` alone, and so it answered `false` while the test above answered
     * `true` — two tests in one file disagreeing about whether sign-in shipped.** It is the *same*
     * mistake the docblock above `serverSources` records and claims to have fixed: naming the file
     * identity lived in when the guard was written, while S3 put the whole of Google verification in
     * `google.ts`. The fix reached the policy test and not this one. So this guard took the `else`
     * branch for thirteen days, demanding that About.tsx still say *"there are no accounts"* — and
     * passing, because the sentence survives in a **comment** explaining that it is false. A guard
     * asserting the opposite of what it exists for, satisfied by its own subject's apology for it.
     */
    const built = SIGN_IN.test(clientSources()) || SIGN_IN.test(serverSources().text);
    // ❗The same list as the policy, deliberately. This assertion used to carry its own private
    // phrase, which is how the two surfaces drifted: the policy's spelling was updated and this
    // one's was not, so each guard was watching for a sentence the other page no longer used.
    /**
     * ❗**And the page is read comment-stripped, for the reason the test below already gives**: the
     * paragraph that used to make the claim is still quoted, in a docblock, to explain that it is
     * false. A scan that counts an apology as the offence is one that can only be satisfied by
     * deleting the explanation — which is the other half of what kept this green.
     */
    const said = ABOUT.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');
    if (built) {
      for (const claim of NOT_YET) {
        expect(said, `sign-in exists — About.tsx still claims ${String(claim)}`).not.toMatch(claim);
      }
    } else {
      expect(NOT_YET.some((c) => c.test(said))).toBe(true);
    }
  });

  /**
   * ❗**The control on the branch, which is what was missing.** Both branches above are satisfiable
   * by a `built` computed from the wrong files — `false` sends the guard into an `else` that asserts
   * a claim the app has outgrown, and nothing in the output distinguishes that from a clean pass.
   * So the branch itself is asserted: sign-in **is** built today, and the scan can see it.
   */
  it('the control: the scan can see that sign-in shipped', () => {
    expect(
      SIGN_IN.test(clientSources()) || SIGN_IN.test(serverSources().text),
      'sign-in is built (S3, 2026-08-15) and this scan cannot find it — every branch above is guessing',
    ).toBe(true);
    // …and it is not a matcher that matches anything, which would make the branch above unfalsifiable.
    expect(SIGN_IN.test('a module about nothing in particular')).toBe(false);
  });

  it('and About does not state the "nothing is collected" claim unconditionally either', () => {
    // ❗**The defect this caught.** About.tsx carried "Nothing is collected: no email, no profile"
    // as a flat sentence, one paragraph below the one offering Google sign-in — which stores an
    // email. The policy has been held to this rule since S3 (see the two tests below); the page
    // people actually read was not, so the rule was enforced on the document nobody opens.
    // ❗Comments stripped first, because the docblock and the inline note both *quote* the wrong
    // sentence in order to explain it. A guard that reads its own explanation as a violation is one
    // somebody deletes.
    const stripped = ABOUT.replace(/\/\*[\s\S]*?\*\//g, '');
    // ❗**Case-sensitive, and that is the whole assertion.** `Nothing` capitalised is the sentence
    // opening — the unconditional claim. `nothing` lower-case is the same words as the tail of a
    // clause that has already named its condition. The distinction between the lie and the truth
    // here is one letter, so the matcher has to be able to see one letter.
    expect(stripped, 'the flat claim is back — scope it to a signed-out reader').not.toMatch(
      /Nothing is collected/,
    );
    expect(stripped, 'the scoped claim must actually be present, not merely the flat one absent').
      toMatch(/If you have not signed in, nothing is collected/);
  });

  it('🛑 offers exactly the visibilities the server has, and does not offer publishing', () => {
    // ❗**Found 2026-08-28 by sweeping `COLLABORATIVE-SEQUENCER.md` §14, and it is D24's shape
    // again: a published page promising a feature with nothing behind it.** The page said you
    // *"decide whether each one is private, shared by link or published"* and that *"published
    // songs can carry your name and a licence you choose"*, and the account-fields test below
    // still carries the reasoning that kept `name` on the strength of it. There is no third
    // visibility, there is no licence field anywhere in this repo, and §5.6's public state is not
    // built. The name is kept for a reason that IS real — `io.ts` sends a signed-in actor's
    // account name to everybody in the room — and that is now what the row says.
    //
    // The union is READ from the server rather than listed here, so building publishing makes this
    // red and sends whoever builds it to the page. That is the whole point: a promise gets made
    // here first (`DEPLOY.md` §7.6) or it gets made falsely.
    const ACCESS = read('../../../server/src/access.ts');
    const decl = /visibility:\s*((?:'[a-z]+'\s*\|\s*)*'[a-z]+');/.exec(ACCESS);
    expect(decl, 'access.ts no longer declares the visibility union in the shape this reads').not.toBeNull();
    const states = [...(decl?.[1] ?? '').matchAll(/'([a-z]+)'/g)].map((m) => m[1]).sort();
    expect(states).toEqual(['link', 'private']);
    expect(POLICY, 'the page offers a visibility the server does not have').not.toMatch(/publish/i);
  });

  it('names every thing an account will store, so adding a fourth is a visible edit', () => {
    // ❗**Settled 2026-08-08, and the previous answer was mine rather than the owner's.** An
    // earlier version of this page committed to hashing the Google `sub` and discarding the name
    // and email — which quietly ruled out attribution on a published song and invitation by
    // address, i.e. most of what a publishing platform is. It was written as a recommendation
    // needing a decision and then shipped as though decided. The decision, taken properly, is
    // name + email.
    for (const claim of [/account identifier/i, /Your name, as Google gives it/i, /Your email address/i]) {
      expect(POLICY).toMatch(claim);
    }
    // The negative half: no password ever reaches this server, and nothing else is taken.
    expect(POLICY).toMatch(/never sees one/i);
  });

  it('states the classroom answer, because it is what makes anonymous a mode and not a compromise', () => {
    // The school case used to be the *foundation* — anonymous-first was chosen to avoid the
    // under-13 question, and that hardened into a constraint on the whole product. It is a
    // deployment switch now, and saying so on the page is what stops it drifting back.
    expect(POLICY).toMatch(/switched off at the server/i);
  });

  it('scopes the "nothing is stored" claims to the signed-out world', () => {
    // ❗**The sentence that would become a lie without anybody editing it.** "No email addresses.
    // No names." is false the moment one person signs in, and nothing about shipping sign-in would
    // draw anyone's eye to a paragraph three sections earlier. So it must never be stated flat.
    //
    // ❗**The qualifier used to be temporal and is now conditional**, which is the S3 lesson in one
    // line. "While there is no way to sign in — which is the case today" was true when written and
    // decays on its own: it describes a moment, so somebody has to notice the moment passing. "If
    // you have not signed in" describes a *reader*, and stays exactly as true after sign-in ships
    // as before it. Same family as the history panel resolving a name from the present and applying
    // it to the past — prose keyed to "now" is prose with an expiry date nobody diarised.
    expect(POLICY).toMatch(/If you\s+have not signed in, there is no email address and no name/i);
    expect(POLICY).toMatch(/If you have not signed in<\/strong>, there is no "delete my data"/i);
  });

  it('and never states them unconditionally', () => {
    // ❗The control for the rule above: the scoping is only worth anything if the *unscoped* claim
    // is absent. A page can carry both, and the flat one is the one a reader quotes back.
    const flat = /(There are no email addresses|no names here at all|There is no table of people)/i;
    expect(POLICY).not.toMatch(flat);
  });
});

describe('the deployment posture', () => {
  /** The file as a crawler meets it: no comments, so no rule is proved by its own rationale. */
  const ROBOTS = read('../../public/robots.txt')
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('#'))
    .join('\n');

  it('robots.txt disallows everything', () => {
    expect(ROBOTS).toMatch(/User-agent:\s*\*/);
    expect(ROBOTS).toMatch(/^Disallow:\s*\/\s*$/m);
  });

  it('except the privacy policy, which is the one page somebody must be able to find', () => {
    // ❗The carve-out added 2026-08-21. `Allow: /privacy` is a *prefix*, so it covers `/privacy` and
    // `/privacy.html` both — Caddy's `try_files {path} {path}.html` serves the same file at each,
    // and a rule naming only the clean URL would leave the other one blocked.
    //
    // The reasoning is in the file, and the reason it is a rule here is that a blanket disallow is
    // exactly what a well-meaning tidy-up would restore: it reads as the consistent version.
    expect(ROBOTS).toMatch(/^Allow:\s*\/privacy\s*$/m);
  });

  it('and does not carve out anything else', () => {
    // The control. The whole point of the disallow is that the studio stays unadvertised, so an
    // `Allow` naming a path outside the policy is the failure this pair exists to catch — including
    // a bare `Allow: /`, which grants everything while still reading as an exception.
    const allows = [...ROBOTS.matchAll(/^Allow:\s*(\S+)\s*$/gm)].map((m) => m[1]);
    expect(allows).toEqual(['/privacy']);
  });

  it('states that a link is permission, on the page as well as in the app', () => {
    // The single most important sentence for somebody deciding what to put in this thing, and it is
    // already asserted of `About.tsx` by `about.test.ts`. Here for the page.
    expect(POLICY).toMatch(/a link to a song is permission to open and edit it/i);
  });
});

/**
 * 🛑 **The page promised a deletion nothing implemented, from 2026-08-12 until this block was
 * written.** `privacy.html` says *"deleting it removes the fields the table above lists, and you
 * will be asked what should happen to songs you own"*, and points somebody who cannot reach *"the
 * control"* at an email address — while `/api/me` was the only account route on the server and no
 * file under `apps/server/src/` contained a `DELETE FROM account`.
 *
 * That is the worst shape this file exists to catch and the one it did not have a rule for: every
 * other claim here is about something the code *does*, and this one was about something a person is
 * *owed*. A promise with no mechanism reads exactly like a promise with one, and the person relying
 * on it is by construction not the person who could check.
 *
 * ❗**Both directions, as with the sign-in section.** The page may not carry the promise without the
 * mechanism, and — the half that would otherwise rot — the mechanism may not be removed while the
 * page still promises it.
 */
describe('deleting an account is promised and built', () => {
  const serverDir = resolve(here, '../../../server/src');
  const serverFiles = readdirSync(serverDir).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'));
  const SERVER = serverFiles
    .map((f) => readFileSync(resolve(serverDir, f), 'utf8'))
    .join('\n');
  const SIGNIN_TSX = read('./SignIn.tsx');

  /** The promise, in the page's own words. */
  // ❗`\s+` between every word, because the page is hand-wrapped HTML and the promise straddles a
  // line break — the first spelling of this matched nothing and would have gone in as a guard that
  // could only ever fail, which is the mirror image of one that can only ever pass.
  const PROMISE = /deleting it\s+removes\s+the\s+fields\s+the\s+table\s+above\s+lists/i;
  const ASKED = /you\s+will\s+be\s+asked\s+what\s+should\s+happen\s+to\s+songs\s+you\s+own/i;
  /** The mechanism: a statement that erases the row, and a door that reaches it. */
  const ERASES = /DELETE FROM account WHERE actor_id/;
  const DOOR = /req\.method === 'DELETE'\) return forgetMeRoute/;

  it('the scan read the whole server, including files added after it was written', () => {
    // ❗A scan asserts what it looked at — the rule that has already retired six guards in this repo
    // by being skipped. `db.ts` and `http.ts` are named because they are the two this block is about.
    expect(serverFiles.length).toBeGreaterThan(8);
    expect(serverFiles).toContain('db.ts');
    expect(serverFiles).toContain('http.ts');
  });

  it('the page promises it', () => {
    expect(POLICY).toMatch(PROMISE);
    expect(POLICY).toMatch(ASKED);
  });

  it('and the server can actually do it', () => {
    expect(SERVER, 'the policy promises account deletion and no statement deletes one').toMatch(ERASES);
    expect(SERVER, 'nothing on the outside of the server reaches that statement').toMatch(DOOR);
  });

  it('and a person can reach it without writing an email', () => {
    // *"If you would rather have it done for you, or cannot get to the control"* — the sentence
    // presumes a control. This is the assertion that there is one.
    expect(SIGNIN_TSX).toMatch(/deleteAccount/);
    expect(SIGNIN_TSX).toMatch(/delete account/i);
  });

  it('and the question about songs is asked rather than answered for you', () => {
    // ❗**The promise is about the *flow*, so the guard has to be too.** A route with a default would
    // satisfy every assertion above while quietly choosing — and the two answers differ by every
    // song the person ever made. The refusal is what makes "you will be asked" true.
    expect(SERVER).toMatch(/songs !== 'delete' && songs !== 'keep'/);
    expect(SIGNIN_TSX).toMatch(/erase\('delete'\)/);
    expect(SIGNIN_TSX).toMatch(/erase\('keep'\)/);
  });

  it('the control: each matcher can fail', () => {
    // Six patterns, and a guard is only worth what its negative control is. Each is run against text
    // that is plausibly close to the real thing and is missing exactly the part that matters.
    expect(PROMISE.test('deleting it removes some things')).toBe(false);
    expect(ASKED.test('your songs are deleted with it')).toBe(false);
    expect(ERASES.test('DELETE FROM session WHERE actor_id = ?')).toBe(false);
    expect(DOOR.test("if (req.method === 'DELETE') return removeProjectRoute(res, url, asker);")).toBe(false);
    expect(/deleteAccount/.test('const signOut = () => post("/api/signout");')).toBe(false);
    expect(/songs !== 'delete' && songs !== 'keep'/.test("const songs = url.searchParams.get('songs') ?? 'keep';")).toBe(false);
  });
});
