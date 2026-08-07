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
import { createCimbaloop } from './app.ts';

const port = Number(process.env['PORT'] ?? 8787);
const database = process.env['CIMBALOOP_DB'] ?? 'cimbaloop.sqlite';
const token = process.env['CIMBALOOP_TOKEN'] ?? null;
const originsEnv = process.env['CIMBALOOP_ORIGINS'] ?? '';
const origins = originsEnv.trim() === '' ? '*' : originsEnv.split(',').map((s) => s.trim());
const host = process.env['HOST'] ?? '0.0.0.0';

const server = createCimbaloop({ database, token, origins });

const bound = await server.listen(port, host);
console.log(`cimbaloop server on http://${host}:${bound}`);
console.log(`  database  ${database}`);
console.log(`  origins   ${origins === '*' ? '* (any)' : origins.join(', ')}`);
if (token === null) {
  console.warn('  ⚠ CIMBALOOP_TOKEN is unset — every song on this server is readable and writable');
} else {
  console.log('  token     set');
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}
