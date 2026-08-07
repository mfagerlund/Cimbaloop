/**
 * Everything wired together, as a value a test can hold.
 *
 * ❗The factory is separate from `main.ts` for one reason: the protocol tests start a **real** server
 * on a real port and drive it with a real client. R3's `collab.test.ts` is a loopback in substance —
 * it hands batches between replicas by function call — and that was the right way to answer whether
 * the *protocol* converges. It cannot answer whether the *transport* preserves it, because every
 * question there is about the things a function call does not have: ordering across two sockets,
 * an acknowledgement that goes missing, a reconnect that lands mid-batch.
 */
import { createServer, type Server as HttpServer } from 'node:http';
import type { Server as IoServer } from 'socket.io';
import { type Db, openDb } from './db.ts';
import { httpApi } from './http.ts';
import { attachIo } from './io.ts';
import { Rooms } from './room.ts';
import { type ServerStore, sqliteStore } from './store.ts';

export interface ServerOptions {
  /** A path, or `':memory:'`. */
  database: string;
  token: string | null;
  origins: readonly string[] | '*';
  idleMs?: number;
  tailLimit?: number;
  now?: () => string;
}

export interface Cimbaloop {
  http: HttpServer;
  io: IoServer;
  db: Db;
  store: ServerStore;
  rooms: Rooms;
  listen(port: number, host?: string): Promise<number>;
  close(): Promise<void>;
}

export function createCimbaloop(opts: ServerOptions): Cimbaloop {
  const db = openDb(opts.database);
  const rooms = new Rooms(db);
  const store = sqliteStore(db, rooms);
  const api = httpApi({
    store,
    db,
    token: opts.token,
    origins: opts.origins,
    ...(opts.now === undefined ? {} : { now: opts.now }),
  });

  const http = createServer((req, res) => {
    void api(req, res).then((handled) => {
      // ❗Socket.IO installs its own listener for `/socket.io/`, and an unhandled request must fall
      // through to it rather than be answered here. Answering everything would work until the
      // handshake, which is the one request that arrives before anything else.
      if (!handled && !(req.url ?? '').startsWith('/socket.io/')) {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: 'no such route' }));
      }
    });
  });

  const io = attachIo(http, {
    rooms,
    db,
    token: opts.token,
    origins: opts.origins,
    ...(opts.idleMs === undefined ? {} : { idleMs: opts.idleMs }),
    ...(opts.tailLimit === undefined ? {} : { tailLimit: opts.tailLimit }),
  });

  return {
    http,
    io,
    db,
    store,
    rooms,
    listen(port, host = '127.0.0.1') {
      return new Promise((resolve, reject) => {
        http.once('error', reject);
        http.listen(port, host, () => {
          const address = http.address();
          resolve(typeof address === 'object' && address !== null ? address.port : port);
        });
      });
    },
    async close() {
      await io.close();
      // ❗**Between the sockets closing and the database, and in that order.** A shutdown is the one
      // moment the head row can be brought exactly level with its tail, and it is worth doing: without
      // it every restart begins by replaying up to a second of edits into every project somebody had
      // open. Nothing would be *lost* either way — the tail is the durable record — but a clean stop
      // should leave a clean checkpoint. After `io.close()` so no command can land mid-write.
      rooms.checkpointAll();
      db.close();
    },
  };
}
