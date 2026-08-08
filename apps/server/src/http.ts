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
  ACTIONS,
  type Grant,
  OPEN_ACCESS,
  type ProjectAccess,
  type Role,
  hidden,
  may,
  roleOf,
} from './access.ts';
import { deriveActor, isActorId, isNamedActor } from './actor.ts';
import { type ProjectId, MAX_BUNDLE, bundleNameFor, readSong, serialiseBundle } from './core.ts';
import type { Db } from './db.ts';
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
 * ❗**Timing-safe, because the token is the whole authorisation model.** A `===` on a secret leaks
 * its prefix to anyone willing to measure, and there is no second factor behind this one.
 */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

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

export function corsHeaders(origin: string | undefined, allowed: readonly string[] | '*'): Record<string, string> {
  const ok = allowed === '*' ? origin !== undefined : origin !== undefined && allowed.includes(origin);
  if (!ok || origin === undefined) return {};
  return {
    // ❗The echoed origin rather than `*`, because `*` is incompatible with credentialed requests and
    // this API takes an `Authorization` header. `Vary` so a cache cannot serve one origin's
    // allowance to another.
    'access-control-allow-origin': origin,
    'access-control-allow-headers': ALLOWED_HEADERS,
    'access-control-allow-methods': 'GET, PUT, DELETE, OPTIONS',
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

  const authorised = (req: IncomingMessage): boolean => {
    if (token === null) return true;
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
    return sameSecret(header.slice(7), token);
  };

  /** Who is asking, or `null` — see `ACTOR_HEADER`. A malformed secret is nobody, not an error. */
  const whoIs = (req: IncomingMessage): string | null => deriveActor(req.headers[ACTOR_HEADER]);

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
        can: Object.fromEntries(ACTIONS.map((a) => [a, may(role, a)])) as Record<Action, boolean>,
        ...(may(role, 'grant') ? { grants: access.grants } : {}),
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
    const patch = body as { visibility?: unknown; grants?: unknown };

    if (patch.visibility !== undefined) {
      if (patch.visibility !== 'link' && patch.visibility !== 'private') {
        send(res, 400, { error: "visibility is 'link' or 'private'" });
        return true;
      }
      // ❗**An unowned project can never reach here, and that is the matrix's doing rather than a
      // check of its own.** `custodian` — the role everybody holds over an unowned link project — has
      // `grant: false`, so `refuse('grant')` above has already answered `403`. A second guard here
      // would be a second place the rule lives, and the first version of this file had one: it read
      // well, it was unreachable, and a reader would have concluded the matrix did not cover the
      // case. What it prevents is real — private with no owner is a one-way door with a song behind
      // it, since `roleOf` then returns `stranger` for everybody and nobody can undo it.
      db.setVisibility(projectId, patch.visibility);
    }

    if (patch.grants !== undefined) {
      if (typeof patch.grants !== 'object' || patch.grants === null || Array.isArray(patch.grants)) {
        send(res, 400, { error: 'grants must be an object of actor id to role' });
        return true;
      }
      const entries = Object.entries(patch.grants as Record<string, unknown>);
      // ❗A bound on the *count*, not only on the bytes. `MAX_BODY` is two megabytes, which is tens of
      // thousands of grants — each one a write — from a single request.
      if (entries.length > MAX_GRANTS) {
        send(res, 400, { error: `at most ${MAX_GRANTS} grants in one change` });
        return true;
      }
      for (const [actorId, role_] of entries) {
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
      for (const [actorId, role_] of entries) {
        db.setGrant(projectId, actorId, role_ as Grant | null, now());
      }
    }

    const after = db.access(projectId);
    send(res, 200, { visibility: after?.visibility ?? access.visibility, grants: after?.grants ?? {} });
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
        return a !== undefined && may(roleOf(asker, a), 'list');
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
        return a !== undefined && may(roleOf(asker, a), 'read');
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

    const match = /^\/api\/projects\/([^/]+)(\/history|\/access)?$/.exec(url.pathname);
    if (match === null) {
      send(res, 404, { error: 'no such route' });
      return true;
    }
    const raw = decodeURIComponent(match[1]!);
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
    const role = roleOf(asker, access ?? OPEN_ACCESS);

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
      if (may(role, action)) return false;
      if (hidden(role)) send(res, 404, { error: 'no such project' });
      else send(res, 403, { error: `a ${role} may not ${action} this song` });
      return true;
    };

    if (match[2] === '/access') {
      const done = await accessRoute(req, res, projectId, access, role, refuse);
      if (done) return true;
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
      const out = await store.writeUnlessLive({ ...found.song, projectId }, now());
      // ❗**Ownership is claimed at creation and only then**, which is why this is inside the success
      // arm and guarded on the project not having existed. `claim` refuses a project that already has
      // an owner, so the guard is belt and braces — but the *reason* it is here rather than on every
      // write is that a later writer taking ownership would let anybody holding a link lock out
      // everybody else holding the same link. See `access.ts`.
      //
      // 🛑 **`isNamedActor`, not `!== null`, and this was a live defect rather than a precaution.**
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
      if (access === null && isNamedActor(asker) && 'ok' in out && out.ok) db.claim(projectId, asker);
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
      return true;
    }

    send(res, 405, { error: 'method not allowed' });
    return true;
  };
}
