/**
 * The soak's second person — `ROADMAP.md` R4.5 signoff box 3.
 *
 * ```
 * npm run soak:peer                                  # 127.0.0.1:8787, 4 edits a second
 * npm run soak:peer -- --rate 10 --minutes 3         # a drag's worth, for three minutes
 * npm run soak:peer -- --server https://… --song gAB…
 * ```
 *
 * ## Why a process and not a second tab
 *
 * ❗**Two tabs share a main thread, and the main thread is the entire claim.** R4.5's box asks
 * whether a remote edit costs a dropped tick, and an arriving batch is a `setSong` — i.e. an
 * `evalDoc` on the very thread the cyclist wakes on. Driven from a second tab of the same browser,
 * the peer's own render work lands on that thread too, so a drop could not be attributed and a
 * *clean* run would be measuring a browser that had quietly serialised the two pages. This is the
 * `config.ts` lesson one layer along: when one instance stands in for two, list what it is holding in
 * common — here it would be the thing under test.
 *
 * A node process shares nothing with the browser but the socket. What reaches the soak is bytes off
 * the network, which is what reaches it from a real collaborator.
 *
 * ## What it deliberately is not
 *
 * ❗**Not a second replica.** It has no `CollabSession`, no optimistic `visible`, no rebase — it
 * sends commands and ignores what comes back except to keep its sequence roughly current. That is
 * enough *because the soak is the thing being measured*: what matters is that well-formed batches
 * arrive at a realistic rate from off-machine. Building a headless replica here would be building a
 * second client to test the first one with, and any divergence would then be ambiguous.
 *
 * ❗**`baseSequence` is informational** (`authority.ts`: "`decide` runs against current state"), which
 * is what makes the above honest rather than lazy. A peer that guessed wrong would not corrupt
 * anything; it would simply be told what happened.
 *
 * ❗**It signs with the id the server gives it, never one it computed.** R4 derives `actor_id` from
 * the connection's secret and refuses any envelope that disagrees, so the id arrives on the join ack
 * and this waits for it. A peer that derived its own would be reintroducing exactly the
 * self-reported authorship R4 removed — and would fail every command besides.
 */
import { randomBytes } from 'node:crypto';
import { io, type Socket } from 'socket.io-client';

interface Args {
  server: string;
  song: string | null;
  token: string | null;
  rate: number;
  minutes: number;
}

function parse(argv: readonly string[]): Args {
  const get = (name: string): string | null => {
    const i = argv.indexOf(`--${name}`);
    return i >= 0 && i + 1 < argv.length ? argv[i + 1]! : null;
  };
  const num = (name: string, fallback: number): number => {
    const raw = get(name);
    const n = raw === null ? NaN : Number(raw);
    return Number.isFinite(n) && n > 0 ? n : fallback;
  };
  return {
    server: get('server') ?? process.env['CIMBALOOP_SERVER'] ?? 'http://127.0.0.1:8787',
    song: get('song'),
    token: get('token') ?? process.env['CIMBALOOP_TOKEN'] ?? null,
    // Four a second is a person painting steadily. Ten is the client's own coalesced ceiling for a
    // drag, i.e. the busiest a single editor can be — see `REMEMBER_MS` in `room.ts`.
    rate: num('rate', 4),
    minutes: num('minutes', 10),
  };
}

const args = parse(process.argv.slice(2));
const headers = args.token === null ? {} : { authorization: `Bearer ${args.token}` };

/** Alphanumeric, because `wire.ts` checks both against a charset before anything reaches `decide`. */
const token = (prefix: string): string =>
  prefix + Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, '0');

interface Summary {
  projectId: string;
  name: string;
  updatedAt: string;
}

/**
 * Find the soak's song without being told which it is.
 *
 * ❗**Newest wins, and the name is only a filter.** The soak mints a fresh `projectId` per run — it
 * has to, or every run would replay the previous one's tail on open — so an id fixed in this file
 * would be pointed at a stale room within one session. Asking the server which `soak` was touched
 * most recently is the same question a person answers by looking at the shelf.
 */
async function discover(): Promise<string> {
  const res = await fetch(`${args.server}/api/projects`, { headers });
  if (!res.ok) throw new Error(`GET /api/projects → ${res.status}. Is the server up, and the token right?`);
  const body = (await res.json()) as { songs: Summary[] };
  const soaks = body.songs.filter((s) => s.name === 'soak').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const found = soaks[0];
  if (found === undefined) {
    throw new Error(
      `no song called "soak" on ${args.server}. Start the soak page first — it seeds the song and joins ` +
        'the room, and this can only find it once it has.',
    );
  }
  return found.projectId;
}

/** The section and tracks to edit, read from the document the server holds. */
async function targets(projectId: string): Promise<{ sectionId: string; trackIds: string[] }> {
  const res = await fetch(`${args.server}/api/projects/${projectId}`, { headers });
  if (!res.ok) throw new Error(`GET /api/projects/${projectId} → ${res.status}`);
  const { song } = (await res.json()) as {
    song: { sections: { id: string }[]; tracks: { id: string }[] };
  };
  const sectionId = song.sections[0]?.id;
  if (sectionId === undefined || song.tracks.length === 0) throw new Error('that song has no sections or no tracks');
  return { sectionId, trackIds: song.tracks.map((t) => t.id) };
}

const call = (socket: Socket, event: string, payload: unknown): Promise<Record<string, unknown>> =>
  new Promise((resolve) => socket.emit(event, payload, resolve));

async function main(): Promise<void> {
  const projectId = args.song ?? (await discover());
  const { sectionId, trackIds } = await targets(projectId);

  // ❗A per-run secret, thrown away on exit. `identity.ts`'s rule holds here too: the holder keeps a
  // secret and the *server* derives the id, so there is nothing to store and nothing to leak.
  // ❗**32 hex characters exactly** — `actor.ts`'s `SECRET` is a shape check before the hash, so a
  // base-36 string of the right length is refused at the handshake with "that is not an actor secret".
  const secret = randomBytes(16).toString('hex');
  const socket = io(args.server, {
    transports: ['websocket'],
    forceNew: true,
    auth: { actor: secret, ...(args.token === null ? {} : { token: args.token }) },
  });

  await new Promise<void>((resolve, reject) => {
    socket.on('connect', () => resolve());
    socket.on('connect_error', (e: Error) => reject(new Error(`could not connect: ${e.message}`)));
  });

  const ack = await call(socket, 'join', { projectId, afterSequence: 0 });
  if (ack['ok'] !== true) throw new Error(`join refused: ${JSON.stringify(ack['error'] ?? ack)}`);
  // ❗Off the ack, never computed. See the header — the server pins the id to the connection and
  // refuses an envelope that disagrees, so this is the only id that will be accepted.
  const actorId = ack['actorId'];
  if (typeof actorId !== 'string') {
    throw new Error('the join ack carried no actorId — is this server older than R4’s identity half?');
  }

  // ❗A join at sequence 0 is answered with a **snapshot**, not a tail (`io.ts`: `contiguous` needs
  // `after > 0`), so the sequence is one level in. Both shapes are read rather than the one this
  // happens to receive, because a peer that reconnects mid-run takes the other branch.
  const snapshot = ack['snapshot'] as { sequence?: unknown } | undefined;
  let sequence =
    typeof ack['sequence'] === 'number'
      ? ack['sequence']
      : typeof snapshot?.sequence === 'number'
        ? snapshot.sequence
        : 0;
  socket.on('event', (batch: { sequence?: number }) => {
    if (typeof batch.sequence === 'number') sequence = batch.sequence;
  });

  const everyMs = Math.max(20, Math.round(1000 / args.rate));
  const until = Date.now() + args.minutes * 60_000;
  console.log(
    `peer ${actorId} → ${args.server} room ${projectId}\n` +
      `  ${args.rate}/s for ${args.minutes} min · ${trackIds.length} tracks · section ${sectionId}`,
  );

  let sent = 0;
  let refused = 0;
  let step = 0;

  const tick = setInterval(() => {
    if (Date.now() >= until) {
      stop('the run is over');
      return;
    }
    // ❗**Paint, and paint *on*, cycling the step.** A toggle would spend half its commands turning
    // the previous one off, which the model declines by identity for a step that is already dark —
    // and `transmit` withdraws a command its own basis refuses, so half the intended load would
    // silently never leave. Sixteen steps × N tracks is a long way round before anything repeats.
    const trackId = trackIds[step % trackIds.length]!;
    const cell = Math.floor(step / trackIds.length) % 16;
    step += 1;
    void call(socket, 'command', {
      protocolVersion: 1,
      commandId: token('c'),
      actorId,
      seed: token('p'),
      baseSequence: sequence,
      command: { kind: 'cell.paint', sectionId, trackId, step: cell, on: step % 32 < 16 },
    }).then((reply) => {
      if (reply['ok'] === true) sent += 1;
      else {
        refused += 1;
        // ❗Printed rather than counted quietly. A peer that is being refused is a peer feeding the
        // soak nothing, and the soak's own numbers would then read as a very calm session.
        if (refused <= 5) console.warn(`  refused: ${JSON.stringify(reply['error'] ?? reply)}`);
      }
    });
  }, everyMs);

  const stop = (why: string): void => {
    clearInterval(tick);
    console.log(`\n${why} — ${sent} accepted, ${refused} refused`);
    if (sent === 0) {
      console.error('✗ NOTHING LANDED. The soak was not fed; treat its run as void.');
    }
    socket.close();
    process.exit(sent === 0 ? 1 : 0);
  };

  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, () => stop('stopped'));
}

main().catch((e: unknown) => {
  console.error(`✗ ${(e as Error).message}`);
  process.exit(1);
});
