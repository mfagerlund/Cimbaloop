/**
 * One prefix, so a bug report is a copy rather than an archaeology.
 *
 * 🛑 **An hour and a half went into a failure whose whole console evidence was a component name.**
 * Running R4's gate: signing in did not clear "there is no song here", and every round of diagnosis
 * was a guess, because nothing in the app said what it had asked for, as whom, or what came back.
 * The console did carry the answer — a 404, a GSI origin refusal, an `initialize()` warning — but
 * spread across Vite's client, Google's, React's and socket.io's, in a page where forty red lines
 * are normal.
 *
 * What this prints is the identity and the acquire path, because those are the two that decide
 * whether a song opens, and their failure modes are indistinguishable from the outside: *refused*,
 * *deleted* and *never asked* all render the same sentence.
 *
 * ❗**Development only, and not behind a runtime flag.** `import.meta.env.DEV` is compiled out, so
 * the production bundle contains neither the strings nor the calls. A `?debug=` switch would put
 * the strings in the bundle and put the decision in the hands of whoever is confused — which is the
 * wrong moment to be asking somebody to reload with a query parameter.
 *
 * ❗**Never the secret.** `actor` is a 128-bit credential; what gets logged is its first eight
 * characters, which is enough to see it *change* — the only property any of this needs — and not
 * enough to be one. Same rule the room strip already follows for peer ids.
 */
const ON = ((): boolean => {
  // ❗Guarded exactly as `config.ts` guards its two: vitest imports this module in plain Node,
  // where `import.meta.env` does not exist at all. Vite substitutes the whole member expression at
  // build time, so it has to be written out rather than reached through a variable.
  try {
    return import.meta.env?.DEV === true;
  } catch {
    return false;
  }
})();

/** The first eight characters of a credential, or `none`. Enough to watch it move. */
export function who(actor: string | null | undefined): string {
  return actor === null || actor === undefined || actor === '' ? 'none' : `${actor.slice(0, 8)}…`;
}

export function log(area: string, ...said: unknown[]): void {
  if (!ON) return;
  // eslint-disable-next-line no-console
  console.log(`[cimbaloop:${area}]`, ...said);
}

let watching = false;

/**
 * Repeat Google's own diagnostics under our prefix, with what they mean for this app.
 *
 * 🛑 **Because the alternative was inferring it, and the inference was wrong.** Whether an origin
 * is allowed for a client id is a fact only Google holds, and it is stated in exactly one place: a
 * `[GSI_LOGGER]` line. Two attempts to derive it from this side both produced confident answers —
 * `curl`ing `accounts.google.com/gsi/button` with an `Origin` header (403 for every localhost and
 * 400 for production, which reads like a differential and is not one — the endpoint refuses a
 * request without GSI's own parameters, and 400-versus-403 was about the parameters), and then
 * looking for the iframe `renderButton` inserts (0×0, and inserted whether or not the fetch
 * succeeded). Both were used as evidence. Both were noise.
 *
 * So this reports rather than deduces: it takes Google's sentence verbatim and adds only the thing
 * Google cannot know, which is **which origin to paste into the Cloud Console** — an origin
 * includes the port, and the port is the half that gets forgotten.
 *
 * ❗**Wrapping `console` is not free, and it is confined to DEV and to one call.** `watching` makes
 * it idempotent: the sign-in effect re-runs whenever the panel opens, and a wrapper installed over
 * a wrapper per open would nest until the stack ran out.
 */
export function watchGoogle(): void {
  if (!ON || watching) return;
  watching = true;
  /**
   * 🛑 **Captured before the wrapping, and used *instead of* `log`.**
   *
   * The first version called `log()` from inside the wrapper. `log` writes through `console.log` —
   * by then the wrapped one — and the line it writes quotes Google's text, so it contains
   * `GSI_LOGGER`, so it matched its own filter and wrote again. It recursed until the output was
   * 1.6 MB of `Google says: Google says: …`. **The negative control is what found it**: forcing a
   * real refusal with a client id that lists no origins, rather than shipping a watcher that had
   * never once fired. An instrument that has not been made to go off is not evidence, and this one
   * would have destroyed the console it was added to diagnose.
   */
  // eslint-disable-next-line no-console
  const raw = console.log.bind(console);
  for (const level of ['error', 'warn', 'log'] as const) {
    // eslint-disable-next-line no-console
    const was = console[level].bind(console);
    // eslint-disable-next-line no-console
    console[level] = (...said: unknown[]): void => {
      was(...said);
      const text = said.map((s) => (typeof s === 'string' ? s : '')).join(' ');
      // ❗Our own echo carries the same marker, so it has to be excluded by name as well — the
      // `raw` handle stops the recursion, and this stops the double report if anything else ever
      // re-wraps underneath us.
      if (!text.includes('GSI_LOGGER') || text.includes('[cimbaloop:auth]')) return;
      if (/origin is not allowed/i.test(text)) {
        raw('[cimbaloop:auth]', 'GOOGLE REFUSED THIS ORIGIN. Its words:', text.trim(),
          '\n  Add exactly this to the OAuth client’s Authorized JavaScript origins:',
          globalThis.location?.origin,
          '\n  No sign-in can start until then, and a name already on screen is a session from before.');
      } else {
        raw('[cimbaloop:auth]', 'Google says:', text.trim());
      }
    };
  }
}
