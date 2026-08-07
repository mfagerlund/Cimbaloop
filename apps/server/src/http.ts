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
import { type ProjectId, readSong } from './core.ts';
import type { ServerStore } from './store.ts';
import { isProjectId } from './wire.ts';

/** Generous for a song (a few kilobytes) and small enough that a body cannot be a denial of service. */
export const MAX_BODY = 2 * 1024 * 1024;

/** What `/history` returns when nobody says. `MAX_HISTORY` in `store.ts` is the ceiling. */
export const DEFAULT_HISTORY = 100;

export interface HttpOptions {
  store: ServerStore;
  /** `null` disables the check — development only, and `main.ts` says so out loud at boot. */
  token: string | null;
  /** Exact origins allowed to call this API, or `'*'`. */
  origins: readonly string[] | '*';
  now?: () => string;
}

const send = (res: ServerResponse, status: number, body: unknown): void => {
  const text = JSON.stringify(body);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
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

export function corsHeaders(origin: string | undefined, allowed: readonly string[] | '*'): Record<string, string> {
  const ok = allowed === '*' ? origin !== undefined : origin !== undefined && allowed.includes(origin);
  if (!ok || origin === undefined) return {};
  return {
    // ❗The echoed origin rather than `*`, because `*` is incompatible with credentialed requests and
    // this API takes an `Authorization` header. `Vary` so a cache cannot serve one origin's
    // allowance to another.
    'access-control-allow-origin': origin,
    'access-control-allow-headers': 'authorization, content-type',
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
  const { store, token, origins } = opts;
  const now = opts.now ?? (() => new Date().toISOString());

  const authorised = (req: IncomingMessage): boolean => {
    if (token === null) return true;
    const header = req.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) return false;
    return sameSecret(header.slice(7), token);
  };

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

    if (url.pathname === '/api/projects' && req.method === 'GET') {
      const out = await store.list();
      if (!out.ok) send(res, 500, { error: out.error });
      else send(res, 200, { songs: out.value });
      return true;
    }

    const match = /^\/api\/projects\/([^/]+)(\/history)?$/.exec(url.pathname);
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
     * ❗**Read-only, and there is deliberately no route that takes one back.** A stored command has
     * already passed `decide`; handing it out is a rendering question, and offering a way to POST one
     * in would be a second door into the authority that skipped every check the first one makes.
     */
    if (match[2] !== undefined) {
      if (req.method !== 'GET') {
        send(res, 405, { error: 'history is read-only' });
        return true;
      }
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
      const out = await store.read(projectId);
      if (!out.ok) send(res, 500, { error: out.error });
      else if (out.value === null) send(res, 404, { error: 'no such project' });
      else send(res, 200, { song: out.value });
      return true;
    }

    if (req.method === 'PUT') {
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
      const out = await store.remove(projectId);
      if (!out.ok) send(res, 500, { error: out.error });
      else send(res, 200, { ok: true });
      return true;
    }

    send(res, 405, { error: 'method not allowed' });
    return true;
  };
}
