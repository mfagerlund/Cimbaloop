/**
 * How many songs one source may **create** per hour — `UI-PLAN.md` §10 Q6, answered
 * *"rate limit before the link is mailed to anybody"*.
 *
 * ## Why this exists at all, and why only now
 *
 * `/new` is a link you put in an email: opening it mints a song and writes it to the server, with no
 * login and no gesture. That is the feature. It is also, unchanged, an anonymous stranger's button
 * for filling somebody else's database — and the owner's answer to Q6 was not "no" but **"not until
 * there is a limit"**, which makes this a precondition on shipping `/new` rather than a hardening
 * pass to be done later.
 *
 * ## What is limited, and what deliberately is not
 *
 * ❗**Creation only.** `PUT /api/projects/:id` is both "make this song" and "save this song", and the
 * second happens on a timer while somebody is working. Limiting writes would throttle the autosave of
 * the person the app is for, in order to inconvenience somebody running a script. The two are
 * distinguishable at the one place that matters — `db.access(projectId) === null` means the project
 * does not exist yet — and that is the only call site.
 *
 * ❗**Reads, joins, commands, deletes and grants are untouched.** A room full of people editing is
 * the product working; this is about the *first* write to an id nobody has seen.
 *
 * ## The key, and the honest limit of it
 *
 * 🛑 **Behind a reverse proxy every request arrives from the proxy**, so keying on the socket address
 * makes this one global bucket rather than one per visitor. That is still a real limit against "the
 * link got posted somewhere public" and it is a *worse* limit for a classroom of thirty arriving at
 * once, so `CIMBALOOP_TRUST_PROXY` exists — off by default, because a header a client can set is not
 * an identity, and reading `x-forwarded-for` on a directly-reachable port lets anybody mint under a
 * key they choose. `DEPLOY.md` is where the deployment says which it is.
 *
 * ❗**The bucket map is bounded**, or the thing meant to stop a flood would be a way to cause one:
 * one key per source address, held for an hour, is unbounded memory addressed by the attacker.
 * Expired keys are pruned on every check and the map is capped; past the cap the *oldest* entries go,
 * which is the same decision as letting their windows lapse a little early.
 */

/** Requests are refused with this, so the client can tell a limit from a failure. */
export const MINT_LIMITED = 429;

export interface MintLimitOptions {
  /** Creations allowed per source per window. */
  perWindow: number;
  /** The window, in milliseconds. An hour by default — see `mintLimit`. */
  windowMs?: number;
  /** Injected by the tests. */
  nowMs?: () => number;
  /** Past this many distinct sources the oldest are dropped. See the file docblock. */
  maxKeys?: number;
}

export interface MintLimit {
  /**
   * Take one, and say whether it was there.
   *
   * ❗**It is a *taking*, not a question**, and the name says so: a `canMint()` that had to be
   * followed by a `spend()` is two calls that can be separated by an `await`, which is exactly how
   * this file's neighbours have been bitten. One call, one decision, one decrement.
   */
  take: (key: string) => boolean;
  /** How many are left, for the message. Read-only. */
  left: (key: string) => number;
  /** Distinct sources currently held. For the test that the bound is real. */
  size: () => number;
}

const HOUR = 3_600_000;

/** What a relay allows when nothing says otherwise — see `readMintsPerHour`. */
export const MINTS_DEFAULT = 120;

/**
 * Whether a number is a usable bound for `mintLimit`.
 *
 * ❗**Exported so there is exactly one predicate**, called by `mintLimit` itself, by `app.ts` before
 * it takes the writer lock, and by `readMintsPerHour` below. Three sites deciding separately what a
 * valid limit is would be this repo's oldest failure shape, and the one that matters most here is
 * the boot: a bound rejected *after* `takeLock` leaves a warm lock, so the corrected restart is
 * refused for `LOCK_STALE_MS` with a message about a database.
 */
export const isMintBound = (n: number): boolean => Number.isInteger(n) && n >= 0;

/**
 * What one environment variable means — `CIMBALOOP_MINTS_PER_HOUR`, read by `main.ts`.
 *
 * ❗**A pure function rather than four lines in the entry point, because the entry point cannot be
 * tested.** `main.ts` starts a server at import, so nothing can ask it what it made of a setting;
 * every rule that lived there was therefore unasserted. This is the rule, and `mint.test.ts` walks
 * it.
 *
 * 🛑 **An EMPTY value is not zero, and reading it as zero refused every creation.**
 * `Number('')` and `Number('   ')` are both `0`, which passes every numeric check there is — so
 * `CIMBALOOP_MINTS_PER_HOUR=` out of an unset systemd substitution configured a relay that answered
 * 429 to the first song anybody tried to make, with no warning, because nothing about `0` looks
 * malformed. **`"0"` written on purpose is still honoured**: the difference is whether somebody
 * typed a number, and that is a question about the text rather than about its value.
 */
export function readMintsPerHour(said: string | undefined): { perWindow: number; readable: boolean } {
  if (said === undefined) return { perWindow: MINTS_DEFAULT, readable: true };
  const text = said.trim();
  const asked = text === '' ? Number.NaN : Number(text);
  return isMintBound(asked) ? { perWindow: asked, readable: true } : { perWindow: MINTS_DEFAULT, readable: false };
}

/**
 * A fixed window per key, not a token bucket.
 *
 * ❗**Chosen for what it says out loud.** A bucket refills continuously, so "you may make another in
 * 3 minutes" is a computation and the message ends up vague; a window has an end, and the refusal can
 * name it. The cost is the classic edge — twice the limit across a window boundary — and it is
 * accepted deliberately: this is a flood stop, not an accounting system, and a burst of 2n over two
 * hours is not the failure it exists to prevent.
 */
export function mintLimit({
  perWindow,
  windowMs = HOUR,
  nowMs = () => Date.now(),
  maxKeys = 10_000,
}: MintLimitOptions): MintLimit {
  /**
   * 🛑 **A bound that is not a number is not "no limit", and it used to be exactly that.**
   * `CIMBALOOP_MINTS_PER_HOUR=abc` reaches here as `NaN` through `Number(...)`, and `used >= NaN` is
   * `false` for every `used` — so the limiter admitted every creation for ever while the boot banner
   * reported a limit, because there *was* a limiter; the number it compared against was not a
   * number. The flood stop this exists to be was off, silently, from one typo.
   *
   * ❗**Thrown at construction rather than clamped**, because the caller is a boot and a boot is
   * where a configuration mistake is cheap. `main.ts` never gets here — it validates the environment
   * and falls back to the default with a warning, which is the right answer for an operator — so
   * this is the guard for every *other* caller, which is where a hand-passed `NaN` would otherwise
   * mean the same silent nothing.
   */
  if (!isMintBound(perWindow)) {
    throw new RangeError(`mintLimit needs a whole number of mints per window, not ${String(perWindow)}`);
  }
  /** key → [windowStartedAt, usedInThisWindow]. Insertion-ordered, which is what the prune relies on. */
  const seen = new Map<string, { at: number; used: number }>();

  const prune = (now: number): void => {
    for (const [key, held] of seen) {
      if (now - held.at >= windowMs) seen.delete(key);
    }
    // ❗And a hard cap on top of the expiry, because a flood arrives faster than a window lapses.
    // `Map` iterates in insertion order, so this drops the least recently *started* windows.
    if (seen.size <= maxKeys) return;
    for (const key of seen.keys()) {
      if (seen.size <= maxKeys) break;
      seen.delete(key);
    }
  };

  const current = (key: string, now: number): { at: number; used: number } => {
    const held = seen.get(key);
    if (held === undefined || now - held.at >= windowMs) {
      const fresh = { at: now, used: 0 };
      seen.set(key, fresh);
      return fresh;
    }
    return held;
  };

  return {
    take(key) {
      const now = nowMs();
      const held = current(key, now);
      // ❗**Pruned after the insert, not before**, and the off-by-one is why: pruning first leaves
      // room for the key about to be added, so the map settles at `maxKeys + 1` — a bound that is
      // *almost* the number it claims is a bound nobody can reason about. `Map` keeps insertion
      // order, so the entry just made is last and cannot be the one dropped.
      prune(now);
      if (held.used >= perWindow) return false;
      held.used += 1;
      return true;
    },
    left(key) {
      const held = seen.get(key);
      if (held === undefined || nowMs() - held.at >= windowMs) return perWindow;
      return Math.max(0, perWindow - held.used);
    },
    size: () => seen.size,
  };
}

/**
 * Which source a request is from.
 *
 * ❗**`trustProxy` is a deployment fact and never a guess.** With it off, a forwarded header is
 * ignored entirely — a client that sets one on a directly-reachable port would otherwise pick its own
 * bucket, which is a rate limit that limits nobody.
 *
 * 🛑 **With it on, the LAST entry is taken, and taking the first was a bypass of this whole limit.**
 * A proxy does one of two things with an `x-forwarded-for` that arrives from the client, and only
 * one of them is safe to read from the left: nginx's `$proxy_add_x_forwarded_for` **appends** its
 * observation to whatever was there, while Caddy's `reverse_proxy` **replaces** the header from an
 * untrusted source. Under the appending shape a request arriving as `x-forwarded-for: invented-7`
 * leaves the proxy as `invented-7, <the address the proxy saw>` — so the leftmost entry is *the part
 * the client wrote*, and reading it let anybody mint under a new bucket per request by changing one
 * header.
 *
 * ❗**The rightmost entry is correct under both**, which is why it is what this reads rather than a
 * bet on which proxy is in front: appended, the last entry is the proxy's own observation; replaced,
 * it is the only entry there is. `DEPLOY.md` argued the leftmost was safe from 8787 being bound to
 * `127.0.0.1` — true of the **connection**, and no argument at all about a **header**, which a
 * client can always send and an appending proxy will always carry.
 *
 * ❗**This assumes exactly one trusted proxy, which is what `trustProxy` means here** — `DEPLOY.md`
 * deploys one Caddy in front of a loopback port. The rightmost entry is then the only one the
 * deployment vouches for: the address the proxy itself observed, and the one entry no client can
 * write. Behind two chained proxies it would name the inner one and the limit would go global —
 * still a flood stop, and the same degradation as leaving `trustProxy` off.
 *
 * `null` is a socket with no address, which Node allows for a destroyed request. It gets its own
 * bucket rather than an exemption.
 */
export function sourceOf(
  req: { headers: Record<string, string | string[] | undefined>; socket?: { remoteAddress?: string | undefined } },
  trustProxy: boolean,
): string {
  if (trustProxy) {
    const forwarded = req.headers['x-forwarded-for'];
    // ❗The header may arrive repeated, in which case Node hands over an array — the proxy's own
    // entry is at the end of the last one. Flattened rather than indexed, so "several headers" and
    // "one header with commas" cannot answer differently.
    const entries = (Array.isArray(forwarded) ? forwarded.join(',') : (forwarded ?? ''))
      .split(',')
      .map((e) => e.trim())
      .filter((e) => e !== '');
    const nearest = entries.at(-1);
    if (nearest !== undefined) return nearest;
  }
  return req.socket?.remoteAddress ?? 'unknown';
}
