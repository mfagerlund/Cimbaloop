/**
 * The library over HTTP — the five `ProjectStore` methods with URLs on them.
 *
 * ❗**This is the half that matters even with nobody else in the room.** The reason to have a server
 * at all is not collaboration first: a song that exists only in one browser's IndexedDB is one
 * cleared cache, one profile reset or one dead laptop from being gone, and no amount of protocol
 * fixes that. Collaboration is what the *rooms* are for; this is what stops the work being local.
 *
 * The local store does not go away and is not demoted to a formality — it is the offline cache the
 * `localStorage` mirror already proved the value of. `useLibrary`'s two-write ordering is the model:
 * whatever is on screen reaches the nearest durable thing first, and the further one catches up.
 *
 * ## The trust boundary
 *
 * ❗**A `PUT` body is a file from a stranger, and `readSong` is the same door a file goes through.**
 * §10: the trust boundary does not weaken because the bytes came from us. Every route that accepts a
 * document reads it with `readSong` — shape, then `checkSong` — and every route that emits one emits
 * what came back out, never the bytes that came in.
 *
 * ❗**The URL is the address, so the URL's id wins.** A body claiming a different `projectId` from
 * the path would otherwise let one write land under another project's key, which is the whole of the
 * authorisation model when a project id *is* the capability.
 */
import { type IncomingMessage, type ServerResponse } from 'node:http';
import {
  type Action,
  type Grant,
  OPEN_ACCESS,
  OPEN_RELAY,
  type ProjectAccess,
  type Relay,
  type Role,
  canMap,
  hidden,
  may,
  roleOf,
} from './access.ts';
import { isActorId, isDurableActor, isNamedActor, sameSecret } from './actor.ts';
import { MINT_LIMITED, mintLimit, sourceOf } from './mint.ts';
import {
  INVITE_CODE,
  MAX_INVITES_KEPT,
  MAX_LIVE_INVITES,
  NO_SUCH_INVITE,
  inviteKey,
  inviteState,
  newInviteCode,
  shapeMint,
} from './invites.ts';
import { type ProjectId, MAX_BUNDLE, bundleNameFor, readSong, serialiseBundle } from './core.ts';
import type { Db } from './db.ts';
import { type JwkSet, cachedJwks, deriveNamedActor, verifyGoogleToken } from './google.ts';
import {
  SESSION_MS,
  actorFrom,
  isSessionSecret,
  mintSessionSecret,
  sessionKey,
} from './session.ts';
import type { ServerStore } from './store.ts';
import { isProjectId } from './wire.ts';

/** Generous for a song (a few kilobytes) and small enough that a body cannot be a denial of service. */
export const MAX_BODY = 2 * 1024 * 1024;

/** What `/history` returns when nobody says. `MAX_HISTORY` in `store.ts` is the ceiling. */
export const DEFAULT_HISTORY = 100;

/**
 * How many grants one request may change.
 *
 * ❗A bound on the *count* rather than only on the bytes, because `MAX_BODY` is two megabytes and a
 * grant is about forty characters — tens of thousands of writes from one request. Sized for a class,
 * not for a platform: a room this server can carry is a handful of people.
 */
export const MAX_GRANTS = 64;

/**
 * How many people one song may name at once, across every request that ever touched it.
 *
 * 🛑 **`MAX_GRANTS` bounds a request and the table grows across requests**, which is the shape an
 * external review named on 2026-09-01 and the same one `mint.ts` opens with: an owner posting
 * batches of sixty-four invented actor ids grows `project_grant` without limit, and every row is
 * serialised whole into the access response that the panel — and `allAccess` — read.
 *
 * ❗**Two hundred and fifty-six, sized for the school this is for.** A class is thirty and a year
 * group is a couple of hundred; a song with more names on it than that is not a song being shared,
 * and the honest answer to "share it wider" is the link, which is what `visibility` is.
 *
 * ❗**A patch that only revokes is never refused**, whatever the count is. A ceiling that could
 * block the way back down is a ceiling that turns a full list into a permanent one.
 */
export const MAX_PROJECT_GRANTS = 256;

export interface HttpOptions {
  store: ServerStore;
  /**
   * Where access lives — `access.ts`. Separate from `store` because a `ProjectStore` is R1's
   * five-method contract that four implementations keep, and permissions are not one of the five.
   */
  db: Db;
  /** `null` disables the check — development only, and `main.ts` says so out loud at boot. */
  token: string | null;
  /** Exact origins allowed to call this API, or `'*'`. */
  origins: readonly string[] | '*';
  now?: () => string;
  /**
   * Our Google OAuth client id — `VITE_GOOGLE_CLIENT_ID`, and the `aud` every real token carries.
   *
   * ❗**`null` switches sign-in off, and that is a supported configuration rather than a broken one.**
   * `DEPLOY.md` §8's S9 is the classroom switch: a copy of this server where nothing personal exists
   * rather than existing under a promise. With no client id, `/api/signin` refuses and everybody is
   * anonymous — which is also what a development server does before anyone has configured a project.
   */
  googleClientId?: string | null;
  /**
   * S9's classroom switch — `CIMBALOOP_ANONYMOUS_ONLY`. **`true` says the operator meant it.**
   *
   * ❗**This exists because `googleClientId: null` cannot say who chose it.** A relay restarted from a
   * bare shell loses the client id and switches sign-in off, and every layer below reports that
   * correctly — the route 501s, the header says *"no sign-in here"* — so the accident is indis-
   * tinguishable from the classroom deployment it imitates (`docs/lessons/server-collab.md`, and it
   * cost hours on 2026-08-14). A mode has to be *declared* to be a mode; inferring it from an
   * absence means the one configuration nobody chose is the one that reads as deliberate.
   *
   * ❗**It also enforces, rather than merely announcing.** When this is set the client id is collapsed
   * to `null` at the top of `httpApi`, so a stray `CIMBALOOP_GOOGLE_CLIENT_ID` in the environment
   * cannot re-open sign-in on a server whose operator has said there are no accounts here. A switch
   * that only changes a banner is a switch that a second environment variable overrules.
   */
  anonymousOnly?: boolean;
  /**
   * Google's current signing keys. Injected for the reason `google.ts` gives: a module that reaches
   * for the network directly is one whose tests either hit the internet or prove nothing.
   */
  fetchJwks?: (force?: boolean) => Promise<JwkSet>;
  /** Epoch milliseconds. Separate from `now` because session expiry is arithmetic, not a record. */
  nowMs?: () => number;
  /**
   * How many **new** projects one source may create per hour — `UI-PLAN.md` §10 Q6, and `mint.ts`
   * has the whole argument.
   *
   * ❗**A precondition on `/new`, not a hardening pass.** `/new` is a link that mints a song with no
   * login and no gesture; the owner's answer to "may an anonymous stranger mint unlimited songs" was
   * *rate limit before the link is mailed to anybody*. Saves are untouched — only the first write to
   * an id nobody has seen.
   */
  mintsPerHour?: number;
  /**
   * Whether `x-forwarded-for` may be believed. **Off by default**: a header a client can set is not
   * an identity, and on a directly-reachable port it lets anybody choose their own bucket. On behind
   * a reverse proxy, where every request otherwise shares the proxy's address. See `mint.ts`.
   */
  trustProxy?: boolean;
  /**
   * **What is true of this whole relay — B4, `access.ts`'s `Relay`.** Who this deployment honours as
   * a teacher, and whether the lesson is over.
   *
   * ❗**Optional here and required at every decision**, which is the same split S9's `anonymousOnly`
   * makes: a server that says nothing about it gets `OPEN_RELAY`, and `OPEN_RELAY` is what every
   * relay in existence today is. The decision sites cannot default, because a default there is a
   * permission answered without being asked.
   */
  relay?: Relay;
  /**
   * 🛑 **What to do about the people already in the room when access changes — `SONG-MANAGEMENT.md`
   * §A2.** Access is written here and subscriptions live in `io.ts`, and until S2.5 nothing joined
   * them: a revoked reader, or everybody at the moment a song went private, kept receiving every
   * batch until they happened to disconnect. Checking outgoing commands revokes *writing*; reading is
   * what "make this private" is about.
   *
   * ❗**Optional, and its default is a no-op rather than a throw**, because `httpApi` is built for
   * tests that have no socket layer at all — the export drill, the CORS probe, the permission matrix.
   * A required callback would make every one of them wire a server they are not testing.
   */
  onAccessChanged?: (projectId: string) => void;
  /**
   * Every session this actor held has just been ended — close their live connections.
   *
   * ❗Separate from `onAccessChanged` because it is a different question about a different subject:
   * that one asks *who may still be in this room*, this one says *this credential is no longer
   * anybody*. Folding them together would mean walking every project to end one sign-in. Default is
   * a no-op for the same reason as above — most tests here have no socket layer.
   */
  onSessionsEnded?: (actorId: string) => void;
  /**
   * How many sockets are in this project's room right now — `io.ts`'s `here`, §6.6.
   *
   * ❗**Optional with a `0` default**, for the same reason `onAccessChanged` is a no-op by default:
   * `httpApi` is built by tests that have no socket layer at all. `0` is also the honest answer for a
   * server with no rooms, and the panel draws no warning for it rather than a wrong one.
   */
  peersHere?: (projectId: string) => number;
}

/**
 * The header a caller identifies itself with — the same secret the socket handshake takes.
 *
 * ❗**A header, never a query parameter.** `config.ts` refuses to read the shared token from the URL
 * for the reason that a token in a query string ends up in history, in referrers and in screen
 * shares; an actor secret is the same kind of thing and gets the same treatment.
 *
 * ❗**Optional, and that is not an oversight.** The token is the perimeter, and reading an unlisted
 * link needs nothing beyond it — so an unidentified caller past the token is a `visitor`, which is
 * exactly what R4 shipped. What identity buys here is *ownership*: only an identified writer can
 * become an owner, and only an owner can make anything private.
 */
export const ACTOR_HEADER = 'x-cimbaloop-actor';

const send = (res: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  res.end(text);
};

/**
 * Text that is already JSON, with a filename on it.
 *
 * ❗Separate from `send` because a bundle is **serialised by the model**, and re-encoding it through
 * `JSON.stringify` would drop the sorted-key ordering `serialiseBundle` exists to guarantee — so the
 * same library would export to different bytes depending on which door it left by.
 *
 * `content-disposition` is what makes a browser's own "save as" name the file rather than calling it
 * `export`. The name is built here from a timestamp and never from user input, so there is nothing to
 * escape — which is worth stating, since a filename from a song title is exactly where a header
 * injection would live.
 */
const sendText = (res: ServerResponse, status: number, text: string, filename: string): void => {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-disposition': `attachment; filename="${filename}"`,
  });
  res.end(text);
};

/**
 * Every request header this API can be sent, so a browser's preflight allows all of them.
 *
 * ❗**Built from `ACTOR_HEADER` rather than spelled out, and the literal it replaces was a live
 * defect.** The list read `'authorization, content-type'` — correct when it was written, and never
 * updated when R4 added the actor header. A custom header makes a cross-origin request
 * **preflighted**, and a preflight that does not allow it is refused by the browser *before the
 * request is sent*: `fetch` rejects with a bare `TypeError`, which `httpStore` classifies as
 * `OFFLINE`, so the editor reported **"the server is not answering"** against a server that was
 * answering fine.
 *
 * ❗**Nothing in the suite could see it**, and that is the transferable part. Every server test drives
 * the API with Node's `fetch`, which does not implement CORS at all — it sends the header and gets a
 * 200 — so the mechanism under test is one that only exists in a browser. It is invisible to a
 * same-origin deployment too, which is why it survived: the dev setup (page on `:5173`, relay on
 * another port) is the *only* configuration that exercises it, and the sockets keep working
 * throughout because WebSockets are not subject to CORS. Half the app alive is what made it look
 * like an environment problem.
 */
const ALLOWED_HEADERS = ['authorization', 'content-type', ACTOR_HEADER].join(', ');

/**
 * Every method `handle` routes, and the only place the preflight's answer comes from.
 *
 * ❗**This list had already drifted once and was put back by hand, which is the reason it is derived
 * now.** It was born a bare literal reading `GET, PUT, DELETE, OPTIONS` in `10c2cd8`, when `handle`
 * compared `req.method` against exactly those four and routed no `POST` at all. It stayed that way
 * for six commits, and `SONG-MANAGEMENT.md` §10.2a predicted the mismatch in review while it still
 * read that way. `8ebf144` then added the first two `POST` routes and `POST` to the literal **in the
 * same commit**, so no commit in this repo's history ever routed a `POST` this list withheld —
 * `/api/projects/:id/invites` and `/api/invites/:code` arrived later against a list that already said
 * `POST`. What is removed here is the second source of truth, not an outage: the literal was right
 * because somebody remembered a prediction, and remembering is not a mechanism.
 *
 * ❗**Had the hand slipped, nothing would have said so.** A browser refuses a preflighted request
 * whose method is not on this list *before sending it*, so `fetch` rejects with a bare `TypeError`
 * that `httpStore` classifies as `OFFLINE` — the server reads as down while answering every one of
 * those calls with a 200 to anything that is not a browser. Every server test drives the API with
 * Node's `fetch`, which implements no CORS, so the suite is green whatever this list says.
 *
 * ❗**Advertising more than is routed is the other direction of the same drift** and is not harmless:
 * it is this file telling a browser that a method will work, so the refusal moves from the preflight
 * (where it is one clear failure) to a `405` per call site. `cors.test.ts` reads the methods `handle`
 * actually compares `req.method` against, out of this file's source, and requires the two sets to be
 * **equal** — so a route added with a new verb, or a verb deleted, fails there by name.
 */
export const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'] as const;

export function corsHeaders(origin: string | undefined, allowed: readonly string[] | '*'): Record<string, string> {
  const ok = allowed === '*' ? origin !== undefined : origin !== undefined && allowed.includes(origin);
  if (!ok || origin === undefined) return {};
  return {
    // ❗The echoed origin rather than `*`, because `*` is incompatible with credentialed requests and
    // this API takes an `Authorization` header. `Vary` so a cache cannot serve one origin's
    // allowance to another.
    'access-control-allow-origin': origin,
    'access-control-allow-headers': ALLOWED_HEADERS,
    'access-control-allow-methods': ALLOWED_METHODS.join(', '),
    'access-control-max-age': '600',
    vary: 'Origin',
  };
}

async function readBody(req: IncomingMessage): Promise<string | null> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    // ❗Counted as it arrives and abandoned on overflow, not measured after buffering the whole
    // thing — the point of a limit is that the memory is never allocated.
    if (size > MAX_BODY) return null;
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function httpApi(opts: HttpOptions) {
  const { store, db, token, origins } = opts;
  const now = opts.now ?? (() => new Date().toISOString());
  const nowMs = opts.nowMs ?? (() => Date.now());
  /**
   * ❗**Collapsed once, here, so no route downstream has to remember the switch.** `anonymousOnly`
   * wins over a configured client id rather than conflicting with it — see `HttpOptions`. Every
   * `googleClientId === null` check already in this file is therefore also S9's enforcement, which
   * is the only version of this that cannot be got past by adding a route.
   */
  const anonymousOnly = opts.anonymousOnly === true;
  const googleClientId = anonymousOnly ? null : (opts.googleClientId ?? null);
  const fetchJwks = opts.fetchJwks ?? cachedJwks();
  const onAccessChanged = opts.onAccessChanged ?? ((): void => {});
  const onSessionsEnded = opts.onSessionsEnded ?? ((): void => {});
  /**
   * ❗Built once per server, not per request — a limiter rebuilt on each call is a limiter with no
   * memory, which is the shape this kind of thing fails in without failing any test that only checks
   * one request. `mint.test.ts` drives it across a window for that reason.
   */
  const mints = mintLimit({
    perWindow: opts.mintsPerHour ?? 120,
    ...(opts.nowMs === undefined ? {} : { nowMs: opts.nowMs }),
  });
  const trustProxy = opts.trustProxy ?? false;
  const peersHere = opts.peersHere ?? ((): number => 0);
  // ❗**Resolved once**, for the same reason `anonymousOnly` is: a route that reaches for
  // `opts.relay ?? OPEN_RELAY` is a route that can forget the second half.
  const relay = opts.relay ?? OPEN_RELAY;

  const authorised = (req: IncomingMessage): boolean => {
    if (token === null) return true;
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
    return sameSecret(header.slice(7), token);
  };

  /**
   * Who is asking, or `null` — see `ACTOR_HEADER`. A malformed secret is nobody, not an error.
   *
   * ❗**Two credential formats, one slot, dispatched by shape** — `session.ts`'s `actorFrom`. Both
   * doors read it through that one function so the anonymous and named tiers cannot be told apart
   * differently here and in `io.ts`.
   */
  const whoIs = (req: IncomingMessage): string | null =>
    actorFrom(db, req.headers[ACTOR_HEADER], nowMs());

  /**
   * Spend a Google ID token for a session of ours — `DEPLOY.md` §7.5, and `session.ts` for why the
   * exchange exists at all rather than the token being presented on every request.
   *
   * ❗**The refusal is one word to the caller and the specific reason only to the log.** `google.ts`'s
   * `Refusal` distinguishes "the key set had no such kid" from "the audience was somebody else's
   * client id", and those are completely different incidents — one of them is an attack in progress.
   * Telling the caller which is telling an attacker which check they have got past.
   *
   * ❗**No `authorised` bypass.** This route sits behind the perimeter token like everything else: the
   * token answers *may you talk to this server* and a Google credential does not answer that
   * question. A server with `CIMBALOOP_TOKEN` set is one where sign-in still needs the token first.
   */
  async function signinRoute(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    if (req.method !== 'POST') {
      send(res, 405, { error: 'sign in with POST' });
      return true;
    }
    if (googleClientId === null) {
      // ❗501 rather than 403: nothing the caller does differently gets them in. It is a statement
      // about this deployment, and the client draws no sign-in button when it hears it.
      send(res, 501, { error: 'this server has no sign-in' });
      return true;
    }
    const text = await readBody(req);
    if (text === null) {
      send(res, 413, { error: 'that is not a credential' });
      return true;
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      send(res, 400, { error: 'a sign-in must be JSON' });
      return true;
    }
    const credential = (body as { credential?: unknown } | null)?.credential;

    const checked = await verifyGoogleToken(credential, { clientId: googleClientId, fetchJwks });
    if (!checked.ok) {
      console.warn(`⚠ sign-in refused: ${checked.why}`);
      send(res, 401, { error: 'that sign-in was not accepted' });
      return true;
    }

    const actorId = deriveNamedActor(checked.identity.sub);
    const at = now();
    db.rememberAccount(actorId, checked.identity.email, checked.identity.name, at, checked.identity.picture);

    // ❗Swept here because sign-in is a bounded moment at which sessions certainly exist — it is the
    // cheapest possible time to do it, and it is kept.
    //
    // 🛑 **It is no longer the only place, and as the only place it was wrong.** The argument used to
    // end "and a timer is a second lifetime to keep in step", which was already false: the sweep in
    // `io.ts` has run `forgetGraves` on a retention deadline all along, so there was one lifetime to
    // *join*. What broke it is **S9** — `CIMBALOOP_ANONYMOUS_ONLY=1` is a relay on which a sign-in
    // cannot happen, so "certain to happen while sessions exist" is false for exactly the deployment
    // the school case is built on, and every row written before the switch was thrown stayed for ever.
    db.pruneSessions(nowMs());

    const secret = mintSessionSecret();
    const expiresAt = nowMs() + SESSION_MS;
    db.openSession(sessionKey(secret), actorId, at, expiresAt);

    // ❗**The secret is in the body and never in a `Set-Cookie`.** A cookie would be sent
    // automatically on every cross-site request to this API, which is what CSRF *is*; this API is
    // deliberately driven by an explicit header the browser will not attach on anybody else's
    // behalf. It is also the same slot the anonymous secret already uses, so nothing downstream
    // learns that there are two tiers.
    send(res, 200, {
      actorId,
      secret,
      expiresAt,
      name: checked.identity.name,
      email: checked.identity.email,
      picture: checked.identity.picture,
    });
    return true;
  }

  /**
   * End a session.
   *
   * ❗**Authorised by holding the secret, not by being the account.** Signing out is the one action
   * whose whole point is to work from the device that has the credential, so the credential is the
   * authorisation. `?everywhere` widens it to every session the actor holds — which needs the same
   * secret, so it is not a way to sign anybody else out.
   *
   * ❗**Idempotent, and it does not say whether anything was there.** Reporting "no such session"
   * would make this an oracle for whether a secret is live, which is exactly the question an attacker
   * holding a guess wants answered.
   */
  function signoutRoute(req: IncomingMessage, res: ServerResponse, url: URL): boolean {
    if (req.method !== 'POST') {
      send(res, 405, { error: 'sign out with POST' });
      return true;
    }
    const offered = req.headers[ACTOR_HEADER];
    if (isSessionSecret(offered)) {
      const key = sessionKey(offered);
      if (url.searchParams.has('everywhere')) {
        const actorId = db.sessionActor(key, nowMs());
        if (actorId !== null) {
          db.endSessions(actorId);
          // 🛑 **And the connections, because a row is not a session that is already open.** The
          // socket middleware reads `sessionActor` once, at the handshake, and pins the identity for
          // the connection's life — so deleting the rows left a connected tab editing as the named
          // actor until it happened to drop. That is precisely the case this action exists for: the
          // device is gone and its tab is still open. See `Attached.dropActor`.
          onSessionsEnded(actorId);
        }
      }
      db.endSession(key);
    }
    send(res, 200, { ok: true });
    return true;
  }

  /**
   * What this server knows about the caller — the client's first question at boot.
   *
   * ❗**It answers for an anonymous caller too**, with `account: null`, rather than 401ing. The client
   * needs one round trip that tells it both *whether sign-in exists here* and *whether this
   * credential is still live*, and a session that has expired has to read as "you are signed out"
   * rather than as an error somebody has to interpret.
   *
   * ❗**`anonymous` is a third answer, not a restatement of `signIn === null`.** Both mean nobody can
   * sign in; only one of them means somebody decided that. The client draws different words for the
   * two, because *"this server has no accounts"* and *"this server has lost its sign-in
   * configuration"* are advice to different people — the first is for a pupil, the second is for
   * whoever restarted the relay.
   *
   * ❗**`frozen` and `teacher` are here for the same reason `anonymous` is — B4, `TEACHER.md`.** A
   * frozen relay refuses every writing action at both doors, and a client that is not told simply
   * watches its edits not happen: the exact "renders, looks right, does nothing" shape `smoke.mjs`
   * exists because of. This is the one round trip the client already makes at boot, so the answer
   * arrives before the first gesture rather than after it.
   *
   * ❗**`teacher` is a boolean about *you*, not the list.** Who else this relay honours is nobody's
   * business but the operator's, and the client only ever needs to know whether to say so.
   */
  function meRoute(res: ServerResponse, asker: string | null): boolean {
    const account = asker === null ? null : db.account(asker);
    send(res, 200, {
      actorId: asker,
      signIn: googleClientId,
      anonymous: anonymousOnly,
      frozen: relay.frozen,
      /**
       * ❗**What a link buys here, for the same reason `frozen` is sent**: the client has a sentence
       * to write and no way to derive it. The shelf's *Everyone's* heading tells a person what they
       * may do with the songs under it, and on a `listen` relay the old sentence — *"anybody with
       * the link can open and change them"* — is false for every song in the group that somebody
       * owns. A heading that is wrong about permission is worse than one that is vague.
       */
      link: relay.linkEdits ? 'edit' : 'listen',
      teacher: asker !== null && relay.teachers.has(asker),
      account:
        account === null
          ? null
          : {
              actorId: account.actorId,
              name: account.name,
              email: account.email,
              picture: account.picture,
              // ❗**Counted only for somebody who has an account to delete**, because it exists for
              // one sentence — *"you own N songs"* — on the panel that asks the question
              // `privacy.html` promises. An anonymous caller owns nothing by construction (S0.5), so
              // the count would be a `0` computed on every boot to say what the tier already says.
              owns: db.ownedBy(account.actorId).length,
            },
    });
    return true;
  }

  /**
   * Delete an account — `privacy.html`'s *"deleting it removes the fields the table above lists, and
   * you will be asked what should happen to songs you own"*.
   *
   * 🛑 **The published page is the specification, and it shipped 2026-08-12 with nothing behind it.**
   * That is the defect this route closes: a promise made to the people who signed in, in the text
   * Google's consent screen links to, with no route, no control and no `DELETE FROM account`
   * anywhere in this directory. `privacy.test.ts` now reads the page and requires the promise and
   * the mechanism to move together.
   *
   * ❗**`songs` has no default, and refusing without it is the feature.** *"You will be asked"* is a
   * commitment about the *flow*, not about the storage — a default would let a client honour the
   * letter of it while quietly choosing on somebody's behalf, and the two answers are not close: one
   * of them destroys every song they made. So the parameter is required, it is named rather than
   * boolean, and a request that omits it is refused with both words in the error.
   *
   * ❗**Songs first, account last, and the account is not touched if a single song failed.** The two
   * halves cannot be one transaction — deleting a song is `store.remove`, which discards a live room
   * and broadcasts, and neither of those rolls back. So the order is chosen for what a half-finished
   * run leaves: an account whose songs are partly gone can be retried by the person who asked, and
   * they can still see what is left. The other order leaves songs nobody can reach owned by nobody,
   * and no way to ask again.
   */
  async function forgetMeRoute(
    res: ServerResponse,
    url: URL,
    asker: string | null,
  ): Promise<boolean> {
    // ❗`isNamedActor`, not `asker !== null` — the same distinction that was a live defect at the
    // ownership claim (line ~1121). An anonymous caller has no account, and telling them a deletion
    // succeeded would be a confident answer about a thing that never existed.
    //
    // 🛑 **And it stays `isNamedActor` after B3, where the claim site became `isDurableActor`.** The
    // two are different questions and the difference is this route: *durable* is whether a
    // credential can come back, *named* is whether there is an account behind it. A resumed actor is
    // durable and has no account, so widening this would answer "your account is deleted" to
    // somebody who never had one — the exact shape of the mistake the paragraph above records.
    if (!isNamedActor(asker)) {
      send(res, 401, { error: 'sign in to delete an account' });
      return true;
    }
    const songs = url.searchParams.get('songs');
    if (songs !== 'delete' && songs !== 'keep') {
      send(res, 400, { error: 'say what happens to your songs: ?songs=delete or ?songs=keep' });
      return true;
    }

    const owned = db.ownedBy(asker);
    const touched: string[] = [];
    for (const projectId of owned) {
      if (songs === 'delete') {
        const out = await store.remove(projectId);
        if (!out.ok) {
          // Nothing below has run, so the account is intact and the person can ask again.
          send(res, 500, { error: out.error, deleted: touched.length, of: owned.length });
          return true;
        }
      } else {
        db.disown(projectId);
      }
      touched.push(projectId);
      // 🛑 **Both answers change who may reach the room**, and this is S2.5's rule taken to the case
      // it did not have: a deletion leaves readers subscribed to a project that is gone, and a
      // release turns a private song into a link one whose former owner is about to stop existing.
      onAccessChanged(projectId);
    }

    const gone = db.forgetAccount(asker, now());
    // 🛑 **And the connections.** `signoutRoute`'s `everywhere` learned this: the socket pins the
    // identity at the handshake, so deleting the session rows leaves the tab that asked still
    // editing as an actor with no account behind it.
    onSessionsEnded(asker);
    send(res, 200, { ok: true, songs: touched.length, kept: songs === 'keep', ...gone });
    return true;
  }

  /**
   * Reading and changing who may do what.
   *
   * ❗**Two different permissions on one URL, and that is the point rather than a shortcut.** `GET`
   * needs only `read`, because the question it answers is *what am I here* — which the editor has to
   * know to draw an honest control, and which tells a caller nothing it could not infer by trying.
   * `PUT` needs `grant`. What `GET` withholds from a non-owner is the **grant list**, since that is a
   * roster of actor ids for a project they merely hold a link to.
   *
   * Returns whether it answered.
   */
  async function accessRoute(
    req: IncomingMessage,
    res: ServerResponse,
    projectId: ProjectId,
    access: ProjectAccess | null,
    role: Role,
    refuse: (action: Action) => boolean,
    /** Who asked, as decided *before* the body — re-derived below, and that is the whole point. */
    asker: string | null,
  ): Promise<boolean> {
    if (access === null) {
      send(res, 404, { error: 'no such project' });
      return true;
    }
    if (req.method === 'GET') {
      if (refuse('read')) return true;
      send(res, 200, {
        role,
        visibility: access.visibility,
        owned: access.ownerId !== null,
        /**
         * ❗**The caller's whole row of the matrix, evaluated here.** The editor has to draw an
         * honest control — a toggle it may not use is disabled, and one it may is not — and the two
         * ways to get there are for the client to *re-derive* the matrix from `role`, or to be told.
         *
         * Told, and the reason is a defect this codebase has already paid for at a smaller scale:
         * the step panel re-derived its own enabling condition instead of asking the model, so the
         * button and the behaviour could disagree, and they did. A second copy of the matrix in the
         * client is that failure with authorisation underneath it — and the copy would be the one
         * nobody re-runs `access.test.ts` against.
         *
         * ❗It is not a permission *grant*: every value here is already discoverable by trying the
         * action and reading the status. What it buys is that the refusal is drawn before the press
         * rather than after.
         */
        can: canMap(role, access, relay),
        /**
         * 🛑 **How many people have *this* song open, from the server rather than from the room this
         * browser happens to be in** — §6.6.
         *
         * The going-private warning is the one irreversible act in this panel, and its number used
         * to be `collab.peers`: the count for the joined room. Correct while the panel could only be
         * opened from inside the song; wrong by construction the moment it can be opened from a list
         * or with the socket down. A number about a different song, under a sentence about this one,
         * on the screen where somebody decides whether to lock four people out.
         *
         * ❗Not gated on `grant`. It is a count with no names in it, and the caller can already learn
         * it by joining the room — which reading this panel does not require them to do.
         */
        here: peersHere(projectId),
        ...(may(role, 'grant', access, relay) ? { grants: access.grants } : {}),
      });
      return true;
    }
    if (req.method !== 'PUT') {
      send(res, 405, { error: 'access takes GET and PUT' });
      return true;
    }
    if (refuse('grant')) return true;

    const text = await readBody(req);
    if (text === null) {
      send(res, 413, { error: 'that is not an access change' });
      return true;
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      send(res, 400, { error: 'an access change must be JSON' });
      return true;
    }
    if (typeof body !== 'object' || body === null || Array.isArray(body)) {
      send(res, 400, { error: 'an access change must be an object' });
      return true;
    }

    /**
     * 🛑 **The same window as `PUT /api/projects/:id`, and this door had no re-check at all.**
     * `asker`, `access` and `role` were decided before `readBody`, so signing out everywhere during
     * a slow body left the ended credential able to make somebody's song private — the *one* action
     * whose whole point is that the device is no longer yours. A deletion in the same window is
     * refused rather than written back onto a project that no longer exists.
     */
    const nowAsker = whoIs(req);
    if (nowAsker !== asker) {
      send(res, 401, { error: 'that sign-in ended while the request was in flight' });
      return true;
    }
    const stillThere = db.access(projectId);
    if (stillThere === null) {
      send(res, 404, { error: 'no such project' });
      return true;
    }
    if (!may(roleOf(nowAsker, stillThere, relay), 'grant', stillThere, relay)) {
      send(res, 403, { error: 'this song is not yours to share' });
      return true;
    }
    const patch = body as { visibility?: unknown; grants?: unknown };

    /**
     * 🛑 **Every check before every write, across both halves of the patch — not per half.**
     *
     * The grants block already validated all of its entries before writing any of them. Visibility
     * did not join that discipline: it was written the moment it parsed, and the grants block below
     * can still answer `400`. So `{"visibility":"private","grants":{"bad":"viewer"}}` returned a
     * failure that had *already made the project private*, and because the failure returns early,
     * `onAccessChanged` never ran and nobody was evicted — the request reported "nothing happened"
     * while leaving a changed policy that was not being enforced. Measured: the visitor kept
     * receiving the owner's subsequent private edits.
     *
     * A partial commit is worse here than either outcome it sits between, because the caller's only
     * signal says to retry — and the retry is what people do after a `400`.
     */
    if (patch.visibility !== undefined && patch.visibility !== 'link' && patch.visibility !== 'private') {
      send(res, 400, { error: "visibility is 'link' or 'private'" });
      return true;
    }
    // Narrowed here rather than at the write: a narrowing does not survive into a closure, and the
    // writes below now happen inside one.
    const visibility: 'link' | 'private' | undefined = patch.visibility;

    let grants: [string, unknown][] = [];
    if (patch.grants !== undefined) {
      if (typeof patch.grants !== 'object' || patch.grants === null || Array.isArray(patch.grants)) {
        send(res, 400, { error: 'grants must be an object of actor id to role' });
        return true;
      }
      grants = Object.entries(patch.grants as Record<string, unknown>);
      // ❗A bound on the *count*, not only on the bytes. `MAX_BODY` is two megabytes, which is tens of
      // thousands of grants — each one a write — from a single request.
      if (grants.length > MAX_GRANTS) {
        send(res, 400, { error: `at most ${MAX_GRANTS} grants in one change` });
        return true;
      }
      for (const [actorId, role_] of grants) {
        // ❗**Checked at the authority, not at the renderer.** An actor id reaches the history panel,
        // the presence flash and the room chip; a value that is not one would be drawn by all three.
        if (!isActorId(actorId)) {
          send(res, 400, { error: `${JSON.stringify(actorId)} is not an actor id` });
          return true;
        }
        if (role_ !== null && role_ !== 'editor' && role_ !== 'viewer') {
          send(res, 400, { error: "a grant is 'editor', 'viewer' or null to revoke" });
          return true;
        }
      }
      /**
       * 🛑 **The bound on the table, as opposed to the bound on this request** — `MAX_PROJECT_GRANTS`.
       *
       * ❗**Computed as the set this patch would leave behind**, not as `existing + added`. A patch
       * that revokes six and adds six is not growth, and a patch that only revokes must go through
       * at any size — see the constant. Counting the request instead would refuse the way back down
       * from a list that is already full, which is the one direction that must always work.
       */
      const after = new Set(Object.keys(stillThere.grants));
      for (const [actorId, role_] of grants) {
        if (role_ === null) after.delete(actorId);
        else after.add(actorId);
      }
      if (after.size > MAX_PROJECT_GRANTS) {
        send(res, 400, {
          error: `a song may name at most ${MAX_PROJECT_GRANTS} people — remove somebody first, or share it by link`,
        });
        return true;
      }
    }

    // ── from here nothing can answer 400, so the writes commit together ──────────────────────
    //
    // ❗**"Nothing can answer 400" is not "nothing can fail".** Validation is complete above, which
    // closes the door bad input came through; a disk error part-way down the grant loop would still
    // leave a committed visibility change, some committed grants, a 500, and `onAccessChanged`
    // unreached. One transaction is the difference between a policy that half-exists and one that
    // does not exist yet.
    db.transact(() => {
      if (visibility !== undefined) {
        // ❗**An unowned project can never reach here, and that is the matrix's doing rather than a
        // check of its own.** `custodian` — the role everybody holds over an unowned link project —
        // has `grant: false`, so `refuse('grant')` above has already answered `403`. A second guard
        // here would be a second place the rule lives, and the first version of this file had one:
        // it read well, it was unreachable, and a reader would have concluded the matrix did not
        // cover the case. What it prevents is real — private with no owner is a one-way door with a
        // song behind it, since `roleOf` then returns `stranger` for everybody and nobody can undo it.
        db.setVisibility(projectId, visibility);
      }
      for (const [actorId, role_] of grants) {
        db.setGrant(projectId, actorId, role_ as Grant | null, now());
      }
    });

    const after = db.access(projectId);
    send(res, 200, { visibility: after?.visibility ?? access.visibility, grants: after?.grants ?? {} });

    /**
     * 🛑 **After the answer, and unconditionally after any accepted change** — see
     * `HttpOptions.onAccessChanged`.
     *
     * ❗**Both branches, not only `private`.** A revoked *grant* on a private project is the same
     * loss as the whole project going private, one person at a time, and it is the case §A2 names as
     * the one people actually hit — "I revoked the link and they are still editing". Asking who may
     * still read is one question that covers both, which is why this is not two calls under two
     * conditions.
     *
     * ❗**After `send`, and that is deliberate.** The change is already committed; a failure to
     * remove somebody must not turn a successful `PUT` into a 500, and the caller is by definition
     * not the person being removed, so nothing here is waiting on it.
     */
    onAccessChanged(projectId);
    return true;
  }

  /**
   * Minting, listing and revoking invitations — §A1, S4.
   *
   * ❗**Owner-only, and the permission is `grant`** — the very cell that gates `PUT /access`, so there
   * is no second authorisation rule to keep in step with the first. An invitation *is* a grant with a
   * delay on it; gating it on anything else would be a way to hand out access that the access panel
   * does not govern.
   */
  async function invitesRoute(
    req: IncomingMessage,
    res: ServerResponse,
    projectId: ProjectId,
    access: ProjectAccess | null,
    refuse: (action: Action) => boolean,
    asker: string | null,
    /** The tail after `/invites`, i.e. `''` or `/<key>`. */
    rest: string,
  ): Promise<boolean> {
    if (access === null) {
      send(res, 404, { error: 'no such project' });
      return true;
    }
    if (refuse('grant')) return true;

    if (rest !== '') {
      if (req.method !== 'DELETE') {
        send(res, 405, { error: 'an invitation is revoked with DELETE' });
        return true;
      }
      const key = rest.slice(1);
      // ❗Scoped by project in the statement, so the digest the listing hands out is not a handle on
      // somebody else's invitation. See `db.revokeInvite`.
      const changed = db.revokeInvite(projectId, key, now());
      // ❗**Not an oracle, and not a lie either.** `revoked: false` says "there is no live invitation
      // of yours by that id here" — which is a true statement to a caller who may already read the
      // whole list, and says nothing to anybody else, because nobody else reaches this line.
      send(res, 200, { revoked: changed });
      return true;
    }

    if (req.method === 'GET') {
      const nowAt = nowMs();
      send(res, 200, {
        invites: db.invites(projectId).map((row) => ({
          // 🛑 **The key, never the code.** The code is not in this database at all — only its digest
          // — so there is nothing here that could be sent even by mistake. That is the point of
          // hashing it rather than a consequence of it.
          id: row.key,
          role: row.role,
          createdAt: row.createdAt,
          expiresAt: row.expiresAt,
          maxUses: row.maxUses,
          uses: row.uses,
          label: row.label,
          // ❗The four reasons **are** told apart here, and only here: the reader is the person who
          // minted it, for whom "expired" and "revoked" are different facts about their own act.
          // `NO_SUCH_INVITE` is the other door, where the reader is a stranger holding a code.
          state: inviteState(row, nowAt),
        })),
      });
      return true;
    }

    if (req.method !== 'POST') {
      send(res, 405, { error: 'invitations take GET, POST and DELETE' });
      return true;
    }

    const text = await readBody(req);
    if (text === null) {
      send(res, 413, { error: 'that is not an invitation' });
      return true;
    }
    let body: unknown;
    try {
      body = text.trim() === '' ? {} : JSON.parse(text);
    } catch {
      send(res, 400, { error: 'an invitation must be JSON' });
      return true;
    }

    /**
     * 🛑 **Re-derived after the body, exactly like `PUT /access`.** `asker` and the role were decided
     * before `readBody`; signing out everywhere during a slow body must not leave the ended
     * credential able to mint a live capability into somebody's song — which is the one act that
     * outlives the session that performed it.
     */
    const nowAsker = whoIs(req);
    if (nowAsker !== asker) {
      send(res, 401, { error: 'that sign-in ended while the request was in flight' });
      return true;
    }
    const stillThere = db.access(projectId);
    if (stillThere === null) {
      send(res, 404, { error: 'no such project' });
      return true;
    }
    if (!may(roleOf(nowAsker, stillThere, relay), 'grant', stillThere, relay)) {
      send(res, 403, { error: 'this song is not yours to share' });
      return true;
    }
    /**
     * ❗**`created_by` is `NOT NULL` and this is why it can be.** Only an owner may reach here, and
     * after §A5 an owner is by definition a named actor — so the narrowing is a fact about the matrix
     * rather than a check of its own. It is written anyway, because the type says `string | null` and
     * a `!` here would be a place where the schema's guarantee lives in an assertion.
     */
    if (nowAsker === null) {
      send(res, 403, { error: 'this song is not yours to share' });
      return true;
    }

    const shaped = shapeMint(body, nowMs());
    if (!shaped.ok) {
      send(res, 400, { error: shaped.error });
      return true;
    }

    // ❗**A bound that is enforced rather than stated**, and counted from the same `inviteState` the
    // listing draws — not from a second `WHERE` that could disagree with it about what "live" means.
    const held = db.invites(projectId);
    const live = held.filter((row) => inviteState(row, nowMs()) === 'live').length;
    if (live >= MAX_LIVE_INVITES) {
      send(res, 409, {
        error: `this song already has ${MAX_LIVE_INVITES} live invitations — revoke one first`,
      });
      return true;
    }
    /**
     * 🛑 **The bound on the rows, which the one above is not** — `MAX_INVITES_KEPT`. Minting and
     * revoking in a loop left twenty live and a table with no ceiling on it.
     *
     * ❗**The keys are chosen from `held`, the same rows the listing draws**, and by the same
     * `inviteState` — so "live" cannot mean one thing to the panel and another to the ceiling. That
     * is why this is not a `DELETE ... WHERE revoked_at IS NOT NULL OR …`; see `db.dropInvites`.
     */
    const spare = held.length + 1 - MAX_INVITES_KEPT;
    if (spare > 0) {
      const dead = held
        .filter((row) => inviteState(row, nowMs()) !== 'live')
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0))
        .slice(0, spare)
        .map((row) => row.key);
      db.dropInvites(projectId, dead);
    }

    const code = newInviteCode();
    const at = now();
    db.mintInvite({
      key: inviteKey(code),
      projectId,
      role: shaped.value.role,
      createdBy: nowAsker,
      createdAt: at,
      expiresAt: shaped.value.expiresAt,
      maxUses: shaped.value.maxUses,
      uses: 0,
      revokedAt: null,
      label: shaped.value.label,
    });

    // 🛑 **The only response that ever carries the code.** Re-sending an invitation means minting a
    // new one — §A1 — which is also the correct behaviour rather than a limitation.
    send(res, 200, {
      code,
      invite: {
        id: inviteKey(code),
        role: shaped.value.role,
        createdAt: at,
        expiresAt: shaped.value.expiresAt,
        maxUses: shaped.value.maxUses,
        uses: 0,
        label: shaped.value.label,
        state: 'live',
      },
    });
    return true;
  }

  /**
   * Redeeming one — `POST /api/invites/:code`, the act the **invitee's** browser performs.
   *
   * 🛑 **Refused without an identity.** `asker` may be `null` past the perimeter, and
   * `setGrant(projectId, null, …)` would write a grant nobody can ever hold: access granted to no
   * one, revocable by no name. §A1 names this as one of the four things the route owes.
   *
   * 🛑 **One refusal for invalid, revoked, expired, exhausted and deleted.** Distinguishing them
   * tells a stranger which codes are real.
   *
   * ❗**`durable` is the sentence, not a permission.** A grant to a *named* actor lasts because the
   * credential does; a grant to an anonymous one is honest and session-scoped, because
   * `identity.ts` keeps the anonymous secret per tab **deliberately**. §10.1 settled that the flow
   * must **say which one you are getting** at the moment of redeeming — the one thing that must not
   * be built is an anonymous grant that *looks* durable.
   */
  async function redeemRoute(req: IncomingMessage, res: ServerResponse, raw: string, asker: string | null): Promise<boolean> {
    if (req.method !== 'POST') {
      send(res, 405, { error: 'redeem an invitation with POST' });
      return true;
    }
    if (asker === null) {
      send(res, 401, { error: 'this server needs an identity to give access to' });
      return true;
    }
    let code: string;
    try {
      code = decodeURIComponent(raw);
    } catch {
      send(res, 404, { error: NO_SUCH_INVITE });
      return true;
    }
    // ❗A shape check *before* the digest, so a code of the wrong width never becomes a lookup — and
    // so the refusal for junk is the same one the refusal for a spent code is.
    if (!INVITE_CODE.test(code)) {
      send(res, 404, { error: NO_SUCH_INVITE });
      return true;
    }
    const taken = db.redeemInvite(inviteKey(code), asker, now(), nowMs());
    if (taken === null) {
      send(res, 404, { error: NO_SUCH_INVITE });
      return true;
    }
    // ❗`durable`, and since B3 it is asked with `isDurableActor` — the field's *name* was always the
    // question, and answering it with `isNamedActor` would now tell a pupil holding a resume code
    // that their new grant dies with the tab, which is the one thing it does not do.
    send(res, 200, { projectId: taken.projectId, role: taken.role, durable: isDurableActor(asker) });
    /**
     * ❗**After the answer, and for the same reason `PUT /access` calls it there.** A redemption
     * changes who may read a project, and `reappraise` is what makes that true for sockets already
     * connected — including this browser's own, which may be sitting in the room having been refused.
     */
    onAccessChanged(taken.projectId);
    return true;
  }

  /** Returns true when it handled the request. Anything else is left to the caller (Socket.IO). */
  return async function handle(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const url = new URL(req.url ?? '/', 'http://localhost');
    if (!url.pathname.startsWith('/api/')) return false;

    for (const [k, v] of Object.entries(corsHeaders(req.headers.origin, origins))) res.setHeader(k, v);
    if (req.method === 'OPTIONS') {
      res.writeHead(204).end();
      return true;
    }

    if (url.pathname === '/api/health') {
      send(res, 200, { ok: true, protectedApi: token !== null });
      return true;
    }

    if (!authorised(req)) {
      send(res, 401, { error: 'this server needs a token' });
      return true;
    }

    const asker = whoIs(req);

    if (url.pathname === '/api/signin') return signinRoute(req, res);
    if (url.pathname === '/api/signout') return signoutRoute(req, res, url);
    if (url.pathname === '/api/me') {
      if (req.method === 'GET') return meRoute(res, asker);
      if (req.method === 'DELETE') return forgetMeRoute(res, url, asker);
      send(res, 405, { error: 'method not allowed' });
      return true;
    }

    if (url.pathname === '/api/projects' && req.method === 'GET') {
      const out = await store.list();
      if (!out.ok) {
        send(res, 500, { error: out.error });
        return true;
      }
      // ❗**Filtered here rather than in the store**, because `list` is one of R1's five contract
      // methods and four implementations keep it — three of which have no notion of an actor. A
      // `ProjectStore` answers "what is on this shelf"; who may see a shelf entry is this door's
      // question.
      //
      // ❗A project with no access row is not listable to anybody. That cannot happen — `allAccess`
      // reads the same table `heads` does — and defaulting it to visible would make the one thing
      // this filter exists to prevent the thing it does when confused.
      const access = db.allAccess();
      const songs = out.value.filter((s) => {
        const a = access.get(s.projectId);
        return a !== undefined && may(roleOf(asker, a, relay), 'list', a, relay);
      });
      send(res, 200, { songs });
      return true;
    }

    /**
     * The same shelf, with what this caller **is** on each row — `SONG-MANAGEMENT.md` §B2.
     *
     * ❗**Its own route rather than a widening of `/api/projects`, and that is R1's boundary rather
     * than fussiness.** `ProjectStore` is a five-method contract kept by four implementations, three
     * of which have no notion of an actor; putting a role on `SongSummary` would oblige a map and
     * IndexedDB to invent one. So the relay answers its own richer row on its own surface, exactly as
     * `serverHistory` and `serverAccess` are the relay's surfaces rather than contract methods — and
     * a browser with no server simply has no groups, which is a true description of that shelf.
     *
     * ❗**`roleOf` per row, not `list` re-derived.** The filter above answers *may you see this*; this
     * answers *what are you here*, and they are different questions off the same read. The rows are
     * the ones that passed the same filter, so the two surfaces cannot disagree about membership.
     */
    if (url.pathname === '/api/shelf' && req.method === 'GET') {
      const out = await store.list();
      if (!out.ok) {
        send(res, 500, { error: out.error });
        return true;
      }
      const access = db.allAccess();
      const songs = out.value.flatMap((s) => {
        const a = access.get(s.projectId);
        if (a === undefined) return [];
        const role = roleOf(asker, a, relay);
        if (!may(role, 'list', a, relay)) return [];
        /**
         * ❗**`can` per row, from the same `canMap` the access panel is drawn from.** Without it the
         * shelf had `role` and nothing else, and re-deriving the rest from a role in `Library.tsx`
         * is the second copy of the matrix this file exists to prevent — the one nobody re-runs
         * `access.test.ts` against. `custodian.delete` is the reason it cannot be a role lookup at
         * all: it is narrowed by `access.edited`, which is a fact about the project and is known
         * here and nowhere else.
         */
        return [{ ...s, role, visibility: a.visibility, owned: a.ownerId !== null, can: canMap(role, a, relay) }];
      });
      send(res, 200, { songs });
      return true;
    }

    /**
     * Everything you can see, as one file.
     *
     * ❗**It grants nothing that `N` single reads do not.** Every song here is one the caller may
     * already `GET` one at a time — the filter is the same matrix, re-read per request — so this is a
     * convenience over an existing permission and not a new one. Worth saying out loud, because
     * "export everything" *reads* like it ought to need more than reading one thing does, and the
     * temptation is to invent a permission for the feeling rather than for the access.
     *
     * ❗**Through `store.read`, never `db.heads()`.** The head row is a checkpoint and can be a second
     * of edits behind; the restore drill found exactly that defect in the shelf. An export that
     * silently dropped the last gesture of every open song would be the same bug wearing a worse
     * consequence, because the file is what somebody keeps.
     */
    if (url.pathname === '/api/export' && req.method === 'GET') {
      const listed = await store.list();
      if (!listed.ok) {
        send(res, 500, { error: listed.error });
        return true;
      }
      const access = db.allAccess();
      const mine = listed.value.filter((s) => {
        const a = access.get(s.projectId);
        return a !== undefined && may(roleOf(asker, a, relay), 'read', a, relay);
      });
      const songs = [];
      for (const summary of mine.slice(0, MAX_BUNDLE)) {
        const found = await store.read(summary.projectId);
        // ❗A song that vanished between the listing and the read is **skipped, not fatal**. An export
        // is a rescue operation and one missing entry is not a reason to hand back nothing — the same
        // distinction `readBundle` draws on the way back in.
        if (found.ok && found.value !== null) songs.push(found.value);
      }
      // ❗`mine.length`, not `songs.length`, so `truncated` counts what the *caller could have had* —
      // a cap that reported itself relative to what it already dropped would always report none.
      const at = now();
      sendText(res, 200, serialiseBundle(songs, at, mine.length), bundleNameFor(at));
      return true;
    }

    // ❗Before the project routes and not folded into them: the code is not a project id, and the
    // whole point of an invitation is that the holder does not know which song it is for.
    const redeeming = /^\/api\/invites\/([^/]+)$/.exec(url.pathname);
    if (redeeming !== null) return redeemRoute(req, res, redeeming[1]!, asker);

    const match = /^\/api\/projects\/([^/]+)(\/history|\/access|\/invites(?:\/[^/]+)?)?$/.exec(url.pathname);
    if (match === null) {
      send(res, 404, { error: 'no such route' });
      return true;
    }
    // ❗**`decodeURIComponent` throws, and a throw here is not a 400 — it is the process.** `%` is a
    // percent-escape with nothing after it, so `GET /api/projects/%` raised `URIError` out of the
    // handler, and `app.ts` dispatched that handler with a `.then` and no rejection branch: the
    // request never received a response *and* Node's default for an unhandled rejection is to
    // terminate. One malformed URL, from anybody past the perimeter, ends the relay for the room.
    // The general guard is in `app.ts`; this is the specific one, because a bad escape has an
    // obvious right answer and 500 is not it.
    let raw: string;
    try {
      raw = decodeURIComponent(match[1]!);
    } catch {
      send(res, 400, { error: 'that is not a project id' });
      return true;
    }
    if (!isProjectId(raw)) {
      send(res, 400, { error: 'that is not a project id' });
      return true;
    }
    const projectId = raw as ProjectId;

    /**
     * The project's access, and **`null` means it does not exist yet** — which is a real state here,
     * because `PUT` is how a project is created.
     */
    const access: ProjectAccess | null = db.access(projectId);
    const role = roleOf(asker, access ?? OPEN_ACCESS, relay);

    /**
     * ❗**A refusal on a private project is `404`, with the same body a missing project gets.** A
     * `403` here is an oracle: ask it about ids until one answers differently and the different ones
     * are real. Nothing else in this system makes an existence check cheaper than guessing 64 bits,
     * and this would — for every project on the server, to anybody past the token.
     *
     * ❗**`401` when nothing was presented and the perimeter is on**, because "you have no
     * credential" is actionable where "no such project" is not. That branch is unreachable today —
     * `authorised` has already answered above and an actor secret is optional — and it is written
     * anyway, because the day HTTP identity becomes mandatory is the day the wrong answer here would
     * tell every unidentified caller their project had been deleted.
     */
    const refuse = (action: Action): boolean => {
      // ❗The same `access ?? OPEN_ACCESS` the `role` above was derived from, spelled the same way:
      // deciding the role from one value and the narrowing from another is how the two drift.
      const on = access ?? OPEN_ACCESS;
      if (may(role, action, on, relay)) return false;
      if (hidden(role, on, relay)) send(res, 404, { error: 'no such project' });
      else send(res, 403, { error: `a ${role} may not ${action} this song` });
      return true;
    };

    if (match[2] === '/access') {
      const done = await accessRoute(req, res, projectId, access, role, refuse, asker);
      if (done) return true;
    } else if (match[2] !== undefined && match[2].startsWith('/invites')) {
      return invitesRoute(req, res, projectId, access, refuse, asker, match[2].slice('/invites'.length));
    } else if (match[2] === '/history') {
      /**
       * ❗**Read-only, and there is deliberately no route that takes one back.** A stored command has
       * already passed `decide`; handing it out is a rendering question, and offering a way to POST
       * one in would be a second door into the authority that skipped every check the first one
       * makes.
       */
      if (req.method !== 'GET') {
        send(res, 405, { error: 'history is read-only' });
        return true;
      }
      // ❗The log is `read`, not a weaker action of its own. It names actors and describes every
      // edit, so anybody who may not open the song may not read what has been done to it either.
      if (refuse('read')) return true;
      const asked = Number(url.searchParams.get('limit') ?? DEFAULT_HISTORY);
      // ❗`Number('')` is 0 and `Number('abc')` is NaN, and both would otherwise reach the clamp as a
      // silent "no entries". A limit nobody can parse is a limit nobody set.
      const limit = Number.isFinite(asked) && asked > 0 ? Math.floor(asked) : DEFAULT_HISTORY;
      const out = await store.history(projectId, limit);
      if (!out.ok) send(res, 500, { error: out.error });
      else send(res, 200, { entries: out.value });
      return true;
    }

    if (req.method === 'GET') {
      if (refuse('read')) return true;
      const out = await store.read(projectId);
      if (!out.ok) send(res, 500, { error: out.error });
      else if (out.value === null) send(res, 404, { error: 'no such project' });
      else send(res, 200, { song: out.value });
      return true;
    }

    if (req.method === 'PUT') {
      if (refuse('write')) return true;
      // ❗**Stamped before the body is read**, because it is the start of the window every check
      // below is about. See the grave check further down.
      const startedMs = nowMs();
      const text = await readBody(req);
      if (text === null) {
        send(res, 413, { error: `a song may not exceed ${MAX_BODY} bytes` });
        return true;
      }
      const found = readSong(text);
      if (!found.ok) {
        send(res, 400, { error: found.error });
        return true;
      }
      /**
       * 🛑 **Asked again — all three questions, because the answers were given before the upload
       * began.** `asker`, `access` and `role` are all read at the top of the handler; `readBody` is
       * the one `await` on this path and a body is seconds wide on a slow connection.
       *
       * The first version of this re-check re-read the *access* and kept the *actor*, which closed
       * one door and left two open:
       *
       *  - **The credential.** Signing out everywhere during the upload deletes the session, and the
       *    stale `asker` still evaluated as the owner — so the ended credential wrote the song. The
       *    socket learned this lesson at `dropActor`; the HTTP door had not.
       *  - **The deletion.** `nowAccess ?? OPEN_ACCESS` reads a *deleted* project as an open one, so
       *    a delayed body was authorised as a **creation** and resurrected the song somebody had
       *    just removed. That is the `?? OPEN_ACCESS` collapse from `reappraise`, reappearing in the
       *    fix for a different bug — "not created yet" and "deleted" are still two facts.
       */
      const nowAsker = whoIs(req);
      if (nowAsker !== asker) {
        send(res, 401, { error: 'that sign-in ended while the upload was in flight' });
        return true;
      }
      const nowAccess = db.access(projectId);
      if (access !== null && nowAccess === null) {
        send(res, 409, { error: 'this song was deleted while your upload was in flight' });
        return true;
      }
      /**
       * 🛑 **The half the line above cannot see: *never existed, then created and deleted*.**
       *
       * That recheck distinguishes *existed and is now gone* by comparing two reads — and both of
       * them answer `null` when the id was created and deleted **inside** this request. So a body
       * that started against a project that did not exist could land at an id somebody had
       * deliberately removed while it was uploading, and be treated as an ordinary creation:
       * claimed, mint-limited and answered `200`. Reproduced by an external review against a real
       * server on 2026-09-01.
       *
       * ❗**A window, not a history.** `buriedSince` asks whether the deletion happened at or after
       * `startedMs`, which is the only case the caller could not have observed for itself.
       * Re-creating a long-dead id stays ordinary — a project id is a capability, and refusing for
       * ever would turn one deletion into a permanently poisoned address.
       *
       * ❗**The same sentence as the sibling case above**, deliberately: from the caller's side the
       * two are the same event, and telling them apart would only describe a race they cannot act
       * on differently.
       */
      if (nowAccess === null && db.buriedSince(projectId, startedMs)) {
        send(res, 409, { error: 'this song was deleted while your upload was in flight' });
        return true;
      }
      // ❗Bound once and used for both the role and the narrowing, so the two cannot be answered from
      // different reads of the same row — `db.access` is a fresh query each time it is called.
      const writeAccess = nowAccess ?? OPEN_ACCESS;
      if (!may(roleOf(nowAsker, writeAccess, relay), 'write', writeAccess, relay)) {
        send(res, 403, { error: 'this song is not yours to change' });
        return true;
      }
      /**
       * 🛑 **The rate limit, and it is on *creation* alone — `mint.ts`, §10 Q6.**
       *
       * `nowAccess === null` is the whole test for "this project does not exist yet", read from the
       * same fresh query the permission above used. An autosave writing an existing song is not
       * limited and must not be: throttling it would slow down the person the app is for in order to
       * inconvenience somebody running a script.
       *
       * ❗**Last, after the permission check.** A refusal must not tell an unauthorised caller
       * whether an id exists, and a limit that ran first would answer 429 where 403 is correct —
       * spending a token on a request that was never going to write anything, which is also how the
       * limit would be exhausted by traffic it does not govern.
       */
      if (nowAccess === null && !mints.take(sourceOf(req, trustProxy))) {
        send(res, MINT_LIMITED, {
          error: 'too many new songs from here in the last hour — open one you already have, or try later',
        });
        return true;
      }
      // ❗**Ownership is claimed at creation and only then**, which is why the argument below is
      // guarded on the project not having existed. `claim` refuses a project that already has an
      // owner, so the guard is belt and braces — but the *reason* it is not on every write is that a
      // later writer taking ownership would let anybody holding a link lock out everybody else
      // holding the same link. See `access.ts`.
      //
      // 🛑 **A tier predicate, not `!== null`, and this was a live defect rather than a precaution.**
      // An anonymous secret derives a perfectly good asker, so every song created by an ordinary
      // browser was claimed by a `sessionStorage` identity that dies with the tab. Because
      // `ownerId !== null`, `roleOf` then stopped returning `custodian` and returned `visitor` —
      // whose `delete` and `grant` are both false — so the song became **permanently undeletable and
      // ungrantable by every human alive**. Measured on the dev database: `first beat`, owner
      // `aec92cf0ef3e586e5`, a tab closed hours earlier.
      //
      // The sharper half is what it would have cost next: an anonymous owner *can* still reach the
      // private toggle, so flipping it and closing the tab would have made the song a 404 for
      // everybody, for ever, with no owner left to undo it. Ownership therefore belongs only to a
      // credential that can come back.
      // ❗`nowAccess`, not `access` — the same staleness as the permission above, and the store
      // narrows it further by re-asking inside the transaction. Two named creators racing on one id
      // both saw `null` at the top of the handler; `claim`'s statement is conditional so the
      // database stays correct either way, and the loser's `false` is dropped deliberately: the 200
      // asserts only that the document was written, which is true for both.
      //
      // ❗**`isDurableActor` since B3, and the widening is the rule finally written as itself.** The
      // paragraph above says ownership belongs to *a credential that can come back*; `isNamedActor`
      // was that rule's only available spelling while Google was the only thing that could return.
      // A resume code comes back because a person kept it (`actor.ts`), so a classroom gets
      // ownership without accounts — and the anonymous tier this defect was about is refused by
      // exactly the same line it always was.
      const out = await store.writeUnlessLive(
        { ...found.song, projectId },
        now(),
        // ❗**Handed to the write rather than done after it**, so creating a project and owning it
        // commit together — see `store.ts`'s `put`, which also re-asks *inside the transaction*
        // whether this call is the one that created the row. `nowAccess === null` stays here
        // because it is the *permission* question this handler already answered; the store's
        // `existing === null` is the *atomicity* question, and they are checked in different
        // places on purpose.
        nowAccess === null && isDurableActor(asker) ? asker : undefined,
      );
      if ('live' in out) {
        // ❗Not a lock and not a conflict to retry — a statement that this project is being edited
        // through the other door. See `store.ts`: a whole-document write and a live room are
        // mutually exclusive ways to change a song.
        send(res, 409, { error: 'somebody is editing this song — send commands, not documents' });
      } else if (!out.ok) {
        send(res, 500, { error: out.error });
      } else {
        send(res, 200, { song: out.value });
      }
      return true;
    }

    if (req.method === 'DELETE') {
      if (refuse('delete')) return true;
      const out = await store.remove(projectId);
      if (!out.ok) send(res, 500, { error: out.error });
      else send(res, 200, { ok: true });
      // 🛑 **Deleting a song is losing a room, and this was the one door that did not say so.**
      // `PUT /access` learned it in S2.5 — §A2's "I revoked the link and they are still editing" —
      // and `DELETE` is the same loss taken to its limit: the readers were left subscribed to a
      // project that no longer exists, their next command answered `no such project` with no reason
      // anybody could act on. After the answer and only on success, exactly as the access change is.
      if (out.ok) onAccessChanged(projectId);
      return true;
    }

    send(res, 405, { error: 'method not allowed' });
    return true;
  };
}
