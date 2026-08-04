/**
 * The sandbox message protocol — `specs/security.md` §5.4, and §5.5's parent-side validation.
 *
 * Everything here runs on the **parent** side and treats the sandbox as compromised. The
 * validators are the boundary: they are what stands between hostile structured-clone data and
 * the rest of the app, so they are written to reject rather than to coerce, and they check
 * lengths *before* touching contents.
 *
 * Times cross as integer numerator/denominator pairs. Not floats — `equiv` promises exact
 * rational comparison and a float round-trip would quietly destroy it. Not `Fraction`
 * instances either: those do not survive structured clone, and Strudel's `n`/`d` are BigInt,
 * which `postMessage` can carry but `JSON` cannot (Spike A).
 */

export type Tier = 'N' | 'B' | 'R';

/** `[numerator, denominator]`, both integers, `d > 0`. */
export type WireRational = [number, number];
export type WireSpan = [WireRational, WireRational];

export interface WireHap {
  /** `null` for continuous signals — they have no onset and need the continuous relation. */
  whole: WireSpan | null;
  part: WireSpan;
  value: Record<string, number | string | boolean>;
}

export type ErrorCode =
  | 'E_TIMEOUT_EVAL'
  | 'E_TIMEOUT_QUERY'
  | 'E_TIMEOUT_TOTAL'
  | 'E_HAP_CEILING'
  | 'E_SOURCE_TOO_LONG'
  | 'E_HASH_TOO_LONG'
  | 'E_HASH_BOMB'
  | 'E_AST_DEPTH'
  | 'E_AST_SIZE'
  | 'E_EVAL_THREW'
  | 'E_QUERY_THREW'
  | 'E_DENIED_SIGNAL'
  | 'E_NONDETERMINISTIC'
  | 'E_PROTOCOL'
  | 'E_INTERNAL';

export const ERROR_CODES: ReadonlySet<string> = new Set<ErrorCode>([
  'E_TIMEOUT_EVAL', 'E_TIMEOUT_QUERY', 'E_TIMEOUT_TOTAL', 'E_HAP_CEILING',
  'E_SOURCE_TOO_LONG', 'E_HASH_TOO_LONG', 'E_HASH_BOMB', 'E_AST_DEPTH', 'E_AST_SIZE',
  'E_EVAL_THREW', 'E_QUERY_THREW', 'E_DENIED_SIGNAL', 'E_NONDETERMINISTIC',
  'E_PROTOCOL', 'E_INTERNAL',
]);

// -- parent -> sandbox ---------------------------------------------------------------------

export type ToSandbox =
  | { type: 'init'; nonce: string; tier: Tier; limits: Limits; runtimeVersions: Record<string, string> }
  | { type: 'eval'; id: string; source: string; deadlineMs: number }
  | { type: 'query'; id: string; patternId: string; begin: WireRational; end: WireRational; controls?: Record<string, number | string> }
  | { type: 'stop'; id: string };

// -- sandbox -> parent ---------------------------------------------------------------------

export type FromSandbox =
  | { type: 'ready'; nonce: string; runtimeVersions: Record<string, string> }
  | { type: 'haps'; id: string; haps: WireHap[]; truncated: boolean }
  | { type: 'error'; id: string; code: ErrorCode; message: string }
  | { type: 'stats'; id: string; hapCount: number; elapsedMs: number };

const FROM_SANDBOX_TYPES: ReadonlySet<string> = new Set(['ready', 'haps', 'error', 'stats']);

// -- limits (§7) ---------------------------------------------------------------------------

export interface Limits {
  evalMs: number;
  queryMs: number;
  totalMs: number;
  hapsPerCycle: number;
  hapsPerPattern: number;
  sourceBytes: number;
  astDepth: number;
  astNodes: number;
  messageBytes: number;
  messagesPerSecond: number;
}

/**
 * §7's table. **Every number is a guess until [S8] measures the seed corpus** — they are
 * recorded here so they can be revised in one place rather than rediscovered.
 */
export const LIMITS: Readonly<Record<'analysis' | 'interactive', Limits>> = {
  analysis: {
    evalMs: 2_000,
    queryMs: 1_000,
    totalMs: 10_000,
    hapsPerCycle: 10_000,
    hapsPerPattern: 100_000,
    sourceBytes: 64 * 1024,
    astDepth: 64,
    astNodes: 20_000,
    messageBytes: 8 * 1024 * 1024,
    messagesPerSecond: 200,
  },
  interactive: {
    evalMs: 500,
    queryMs: 100,
    totalMs: 250,
    hapsPerCycle: 2_000,
    hapsPerPattern: 20_000,
    sourceBytes: 16 * 1024,
    astDepth: 64,
    astNodes: 20_000,
    messageBytes: 1024 * 1024,
    messagesPerSecond: 200,
  },
};

// -- validation (§5.5) -----------------------------------------------------------------------

export class ProtocolError extends Error {
  constructor(readonly detail: string) {
    super(`protocol violation: ${detail}`);
    this.name = 'ProtocolError';
  }
}

const MAX_ID = 64;
const MAX_MESSAGE_CHARS = 512;
const MAX_HAPS = 200_000;
const MAX_VALUE_KEYS = 64;
const MAX_STRING_VALUE = 256;

function isPlainObject(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function checkId(x: unknown): string {
  if (typeof x !== 'string' || x.length === 0 || x.length > MAX_ID) throw new ProtocolError('bad id');
  return x;
}

function checkRational(x: unknown, where: string): WireRational {
  if (!Array.isArray(x) || x.length !== 2) throw new ProtocolError(`${where}: not a pair`);
  const [n, d] = x as unknown[];
  if (typeof n !== 'number' || typeof d !== 'number') throw new ProtocolError(`${where}: not numbers`);
  if (!Number.isInteger(n) || !Number.isInteger(d)) throw new ProtocolError(`${where}: not integers`);
  if (!Number.isSafeInteger(n) || !Number.isSafeInteger(d)) throw new ProtocolError(`${where}: out of safe range`);
  if (d <= 0) throw new ProtocolError(`${where}: denominator must be > 0`);
  return [n, d];
}

function checkSpan(x: unknown, where: string): WireSpan {
  if (!Array.isArray(x) || x.length !== 2) throw new ProtocolError(`${where}: not a span`);
  return [checkRational(x[0], `${where}.begin`), checkRational(x[1], `${where}.end`)];
}

function checkValue(x: unknown): Record<string, number | string | boolean> {
  if (!isPlainObject(x)) throw new ProtocolError('hap.value: not an object');
  const keys = Object.keys(x);
  if (keys.length > MAX_VALUE_KEYS) throw new ProtocolError('hap.value: too many keys');
  const out: Record<string, number | string | boolean> = {};
  for (const k of keys) {
    const v = x[k];
    if (typeof v === 'number') {
      // NaN and ±Infinity are not comparable and must never reach a hashable key.
      if (!Number.isFinite(v)) throw new ProtocolError(`hap.value.${k}: not finite`);
      out[k] = v;
    } else if (typeof v === 'string') {
      if (v.length > MAX_STRING_VALUE) throw new ProtocolError(`hap.value.${k}: too long`);
      out[k] = v;
    } else if (typeof v === 'boolean') {
      out[k] = v;
    } else {
      throw new ProtocolError(`hap.value.${k}: unsupported type`);
    }
  }
  return out;
}

/**
 * Validate one inbound message. Throws `ProtocolError`; **the caller must treat that as a kill
 * signal**, not as a recoverable parse failure. A sandbox that sends malformed data is either
 * broken or hostile, and the two are not distinguishable from here.
 *
 * Returns a *fresh* object. Nothing from the inbound message is retained by reference, so a
 * getter-bearing or prototype-polluted clone cannot leak past this function.
 */
export function validateFromSandbox(raw: unknown): FromSandbox {
  if (!isPlainObject(raw)) throw new ProtocolError('not an object');
  const type = raw['type'];
  if (typeof type !== 'string' || !FROM_SANDBOX_TYPES.has(type)) throw new ProtocolError('unknown type');

  switch (type) {
    case 'ready': {
      const nonce = raw['nonce'];
      if (typeof nonce !== 'string' || nonce.length === 0 || nonce.length > MAX_ID) {
        throw new ProtocolError('ready: bad nonce');
      }
      return { type: 'ready', nonce, runtimeVersions: checkVersions(raw['runtimeVersions']) };
    }

    case 'haps': {
      const id = checkId(raw['id']);
      const haps = raw['haps'];
      // Length is checked before any element is touched (§5.5).
      if (!Array.isArray(haps)) throw new ProtocolError('haps: not an array');
      if (haps.length > MAX_HAPS) throw new ProtocolError('haps: too many');
      const truncated = raw['truncated'];
      if (typeof truncated !== 'boolean') throw new ProtocolError('haps: truncated must be boolean');
      const out: WireHap[] = haps.map((h, i) => {
        if (!isPlainObject(h)) throw new ProtocolError(`haps[${i}]: not an object`);
        const whole = h['whole'];
        return {
          whole: whole === null || whole === undefined ? null : checkSpan(whole, `haps[${i}].whole`),
          part: checkSpan(h['part'], `haps[${i}].part`),
          value: checkValue(h['value']),
        };
      });
      return { type: 'haps', id, haps: out, truncated };
    }

    case 'error': {
      const code = raw['code'];
      if (typeof code !== 'string' || !ERROR_CODES.has(code)) throw new ProtocolError('error: unknown code');
      const message = raw['message'];
      return {
        type: 'error',
        id: checkId(raw['id']),
        code: code as ErrorCode,
        message: typeof message === 'string' ? message.slice(0, MAX_MESSAGE_CHARS) : '',
      };
    }

    case 'stats': {
      const hapCount = raw['hapCount'];
      const elapsedMs = raw['elapsedMs'];
      if (typeof hapCount !== 'number' || !Number.isInteger(hapCount) || hapCount < 0) {
        throw new ProtocolError('stats: bad hapCount');
      }
      if (typeof elapsedMs !== 'number' || !Number.isFinite(elapsedMs) || elapsedMs < 0) {
        throw new ProtocolError('stats: bad elapsedMs');
      }
      // Telemetry only. §5.5: never trust self-reported counts — count what arrives.
      return { type: 'stats', id: checkId(raw['id']), hapCount, elapsedMs };
    }

    default:
      throw new ProtocolError('unreachable');
  }
}

function checkVersions(x: unknown): Record<string, string> {
  if (!isPlainObject(x)) throw new ProtocolError('runtimeVersions: not an object');
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(x)) {
    if (typeof v !== 'string' || v.length > 64) throw new ProtocolError(`runtimeVersions.${k}: bad`);
    out[k] = v;
  }
  return out;
}

/**
 * A sliding-window rate limiter. §5.5: a sandbox flooding `postMessage` freezes the parent as
 * effectively as an infinite loop, and the deadline timer never fires because the parent's own
 * event loop is saturated.
 */
export class RateLimiter {
  private readonly stamps: number[] = [];

  constructor(private readonly perSecond: number) {}

  /** `false` means the budget is blown and the sandbox should be terminated. */
  admit(now: number): boolean {
    const cutoff = now - 1000;
    while (this.stamps.length > 0 && this.stamps[0]! <= cutoff) this.stamps.shift();
    if (this.stamps.length >= this.perSecond) return false;
    this.stamps.push(now);
    return true;
  }
}
