/**
 * The entry point.
 *
 * ❗**An unset `CIMBALOOP_TOKEN` is a running server with no authorisation at all**, and it says so
 * on every boot rather than defaulting to a secret nobody chose. A generated default would be worse
 * than either alternative: the operator would not know it existed, so it would be neither shared
 * with the client nor rotated, and the first thing anyone did about the resulting 401s would be to
 * turn it off.
 *
 * The other half of the authorisation model is that **a project id is a capability**. `newId('g')`
 * is 64 bits from `getRandomValues`, so a project is reachable by anyone holding its id and by
 * nobody else — the same posture as an unlisted link. That is a deliberate PoC choice and not an
 * account system; it is why the token exists at the perimeter.
 */
import { DatabaseBusy, createCimbaloop } from './app.ts';

const port = Number(process.env['PORT'] ?? 8787);
const database = process.env['CIMBALOOP_DB'] ?? 'cimbaloop.sqlite';
const token = process.env['CIMBALOOP_TOKEN'] ?? null;
const originsEnv = process.env['CIMBALOOP_ORIGINS'] ?? '';
const origins = originsEnv.trim() === '' ? '*' : originsEnv.split(',').map((s) => s.trim());
const host = process.env['HOST'] ?? '0.0.0.0';

/**
 * ❗**The same value the client ships, and it is public by design** — `DEPLOY.md` §7.4. It is here
 * because the server is the only thing that can check a token's `aud`, which is the check that stops
 * a validly-signed token minted for somebody else's Google app from signing its bearer in here.
 *
 * ❗**Unset means no sign-in, announced at boot**, in the same spirit as the token warning below: a
 * server where nobody can own anything is a legitimate configuration (`DEPLOY.md` §8's S9, the
 * classroom switch) and an accident that looks identical, so it is stated rather than inferred.
 */
const googleClientId = process.env['CIMBALOOP_GOOGLE_CLIENT_ID'] ?? null;
/**
 * S9's classroom switch — `DEPLOY.md` §8. **Set it and this deployment has no accounts, on purpose.**
 *
 * ❗**The absence above cannot say who chose it, which is the whole reason this exists.** `null` there
 * already switches sign-in off and every layer reports it honestly, so the accident — a relay
 * restarted from a bare shell, `docs/lessons/server-collab.md` — is byte-identical to the classroom
 * deployment it imitates. Declaring the mode is what makes the *undeclared* case sayable, and the
 * banner below is where it gets said.
 */
const anonymousOnly = process.env['CIMBALOOP_ANONYMOUS_ONLY'] === '1';
/**
 * How many **new** songs one source may create per hour, and whether `x-forwarded-for` is believed —
 * `mint.ts`, `UI-PLAN.md` §10 Q6. The default is deliberately generous: a classroom of thirty
 * arriving at once through one proxy is the case this must not break, and the case it must stop is a
 * `/new` link posted somewhere public.
 */
const mintsPerHour = Number(process.env['CIMBALOOP_MINTS_PER_HOUR'] ?? 120);
const trustProxy = process.env['CIMBALOOP_TRUST_PROXY'] === '1';

/**
 * ❗**A refused boot is one sentence and exit 3, not a stack trace.** The cause is almost always an
 * operator's — a second `npm start`, a deploy that overlapped, a `CIMBALOOP_DB` pointing at the live
 * file — so the message has to be readable by the person who can fix it. A distinct exit code
 * because a supervisor restarting on this failure will simply be refused again.
 */
function boot() {
  try {
    return createCimbaloop({
      database,
      token,
      origins,
      googleClientId,
      anonymousOnly,
      mintsPerHour,
      trustProxy,
      // ❗**Exit, rather than carry on read-only.** Losing the lock means another process is issuing
      // sequences for these projects; this one is holding rooms that have stopped being true and
      // sockets whose clients believe they are talking to the authority. Stopping lets them
      // reconnect somewhere real, which is the only outcome that ends with people's edits landing.
      onFenced: (reason) => {
        console.error(`⚠ ${reason}`);
        console.error('  stopping — this server is no longer the writer for its database');
        void server.close().then(() => process.exit(4));
      },
    });
  } catch (e) {
    if (e instanceof DatabaseBusy) {
      console.error(`✗ ${e.message}`);
      process.exit(3);
    }
    throw e;
  }
}

const server = boot();

const bound = await server.listen(port, host);
console.log(`cimbaloop server on http://${host}:${bound}`);
console.log(`  database  ${database}`);
console.log(`  origins   ${origins === '*' ? '* (any)' : origins.join(', ')}`);
if (token === null) {
  console.warn('  ⚠ CIMBALOOP_TOKEN is unset — every song on this server is readable and writable');
} else {
  console.log('  token     set');
}
/**
 * ❗**Three states, and the middle one is the point.** The two that were here said the same sentence
 * for a deployment somebody designed and for a relay that had lost its configuration, so the boot
 * that needed attention was the one that read as settled.
 *
 *  - declared anonymous → a mode, stated as one;
 *  - off and **not** declared → a warning, with the fix in it;
 *  - configured → the client id, so it can be compared against the Cloud Console.
 */
if (anonymousOnly) {
  console.log('  sign-in   off — CIMBALOOP_ANONYMOUS_ONLY=1, declared: nobody here has an account');
  if (googleClientId !== null) {
    // ❗Not a refused boot: the deploy that sets both is a classroom copy inheriting a shared
    // environment, and refusing would take the lesson out on the pupils. But it must be said, once,
    // where the operator is already looking — a silently ignored client id is the next hours-long
    // afternoon, in the other direction.
    console.warn('  ⚠ CIMBALOOP_GOOGLE_CLIENT_ID is also set and is being IGNORED — the switch wins');
  }
} else if (googleClientId === null) {
  console.warn('  ⚠ sign-in off, and nobody said so — CIMBALOOP_GOOGLE_CLIENT_ID is unset.');
  console.warn('    If that is deliberate, set CIMBALOOP_ANONYMOUS_ONLY=1 and this becomes a mode.');
  console.warn('    If it is not, this relay has lost its configuration and the app will say so.');
} else {
  console.log(`  sign-in   ${googleClientId}`);
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}
