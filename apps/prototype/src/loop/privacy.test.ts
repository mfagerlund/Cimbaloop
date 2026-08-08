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
import { readFileSync } from 'node:fs';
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

  it('no column name suggests a person, as a second and independent read', () => {
    // Belt and braces, and cheap: the allow-list above could be updated carelessly along with the
    // schema, where this fires on the *kind* of thing being added regardless of the list.
    const personal = /(email|password|phone|avatar|picture|given_name|family_name|full_name|display_name|real_name|address)/i;
    expect(columns().filter((c) => personal.test(c))).toEqual([]);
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
   * ❗**The one guard that protects the future rather than the present.** The policy describes
   * Google sign-in in the future tense because it does not exist. The dangerous moment is the day it
   * does and nobody revisits this page — the site would then be collecting something under a policy
   * that says it is "not available yet", which is worse than having said nothing.
   *
   * So: the marker is required *while* no sign-in code exists, and forbidden once any does. There is
   * no state in which somebody has to remember.
   */
  const SIGN_IN = /(accounts\.google\.com|VITE_GOOGLE_CLIENT_ID|google\.accounts\.id|GOOGLE_CLIENT_ID)/;

  const clientSources = (): string =>
    ['./App.tsx', './session.ts', './identity.ts', './config.ts', './httpStore.ts']
      .map((f) => read(f))
      .join('\n');

  it('says so plainly while it is not built', () => {
    const built = SIGN_IN.test(clientSources()) || SIGN_IN.test(read('../../../server/src/actor.ts'));
    if (built) {
      expect(POLICY, 'sign-in exists — remove the "Not available yet" flag').not.toMatch(
        /Not available yet/i,
      );
    } else {
      expect(POLICY, 'sign-in does not exist — the section must say so').toMatch(
        /Not available yet/i,
      );
    }
  });

  it('the About modal stops claiming there are no accounts, on the same trigger', () => {
    // ❗**Its own test, deliberately, rather than a second assertion inside the one above.** Behind
    // the same `if` it could never fail while the first assertion held, and a guard that cannot be
    // reached reads as coverage without being any. About.tsx is the surface people actually read —
    // "There are no accounts, and nothing here asks who you are" is true today and false the day
    // sign-in ships, and nothing about shipping sign-in would draw an eye to it.
    const built = SIGN_IN.test(clientSources()) || SIGN_IN.test(read('../../../server/src/actor.ts'));
    if (built) {
      expect(ABOUT, 'sign-in exists — About.tsx still says there are no accounts').not.toMatch(
        /There are no accounts/i,
      );
    } else {
      expect(ABOUT).toMatch(/There are no accounts/i);
    }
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
    // No names." is true today and false the day sign-in ships, and nothing about shipping sign-in
    // would draw anyone's eye to a paragraph three sections earlier. Scoped, it stays true in both
    // states — so this asserts the qualifier, not the claim.
    expect(POLICY).toMatch(/While there is no way to sign in/i);
    expect(POLICY).toMatch(/While there are no accounts/i);
  });
});

describe('the deployment posture', () => {
  it('robots.txt disallows everything', () => {
    const robots = read('../../public/robots.txt');
    expect(robots).toMatch(/User-agent:\s*\*/);
    expect(robots).toMatch(/Disallow:\s*\//);
  });

  it('states that a link is permission, on the page as well as in the app', () => {
    // The single most important sentence for somebody deciding what to put in this thing, and it is
    // already asserted of `About.tsx` by `about.test.ts`. Here for the page.
    expect(POLICY).toMatch(/a link to a song is permission to open and edit it/i);
  });
});
