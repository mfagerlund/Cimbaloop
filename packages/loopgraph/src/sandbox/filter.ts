/**
 * The static source filter — `specs/security.md` §8, the *corpus filter* half.
 *
 * ⚠️ **THIS IS NOT THE SECURITY MECHANISM, AND MUST NEVER BE TREATED AS ONE.**
 * `specs/security.md` says it in as many words: a syntax-subset check does not help, because
 * by the time source has parsed we have usually already run it, and an enumeration of bad
 * names loses to `window['fet' + 'ch']`, to aliasing, and to anything computed. The gate is
 * **execution isolation** — Tier N's Worker, Tier B's `allow-scripts` frame — and that is
 * still unbuilt, blocked on [S1].
 *
 * What this *is* good for, and why it is worth having:
 *
 *  - **Corpus triage.** Which patterns reach for the network, the DOM, live input? That is a
 *    curation question (P7 representability, D10's "bundle-resolvable samples only"), and a
 *    static answer is the right shape for it.
 *  - **A tripwire.** Running it over a pinned corpus turns "these 649 files are probably fine"
 *    into a list with names on it. A finding is a reason to look; a clean result is *not* a
 *    licence to execute.
 *  - **A defence in depth**, once the sandbox exists — cheap, runs before the expensive thing.
 *
 * Deliberately conservative: unresolved computed access (`o[k]`, `o["fet"+"ch"]`) is itself a
 * finding, because the whole failure mode of a name filter is that names can be computed.
 */
import { parse } from 'acorn';
import { isDeniedName } from './signals.ts';

export type Severity = 'deny' | 'flag';
export type Verdict = 'allow' | 'flag' | 'deny';

export interface Finding {
  /** Which rule fired. */
  rule:
    | 'live-state'
    | 'network'
    | 'dom'
    | 'dynamic-code'
    | 'host-escape'
    | 'computed-access'
    | 'parse-error';
  severity: Severity;
  /** The identifier or property that matched, or the parse error message. */
  name: string;
  line: number;
  column: number;
}

export interface FilterResult {
  verdict: Verdict;
  findings: Finding[];
  /** Every plain identifier and static member name seen — the raw material for the rules. */
  names: string[];
}

// -- the rules ---------------------------------------------------------------------------------

/** Anything that can reach the network. `samples()` is here because a URL argument fetches. */
const NETWORK = new Set([
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'sendBeacon', 'navigator',
  'samples', 'registerSamples', 'loadSoundfont', 'soundfont', 'importScripts',
]);

/** Host objects. A pattern has no business touching any of them. */
const DOM = new Set([
  'document', 'window', 'globalThis', 'self', 'top', 'parent', 'frames', 'opener',
  'localStorage', 'sessionStorage', 'indexedDB', 'caches', 'location', 'history',
  'postMessage', 'AudioContext', 'canvas', 'getDrawContext',
]);

/** Turning data back into code — the thing a subset check cannot see past. */
const DYNAMIC_CODE = new Set(['eval', 'Function', 'GeneratorFunction', 'AsyncFunction', 'WebAssembly']);

/** Reaching the realm the pattern is running in. */
const HOST_ESCAPE = new Set([
  'process', 'require', 'module', 'exports', '__dirname', '__filename',
  'constructor', '__proto__', 'prototype', 'Reflect', 'Proxy', 'Worker', 'SharedArrayBuffer',
]);

const RULES: { rule: Finding['rule']; severity: Severity; names: ReadonlySet<string> }[] = [
  { rule: 'network', severity: 'deny', names: NETWORK },
  { rule: 'dom', severity: 'deny', names: DOM },
  { rule: 'dynamic-code', severity: 'deny', names: DYNAMIC_CODE },
  { rule: 'host-escape', severity: 'deny', names: HOST_ESCAPE },
];

// -- the walk ----------------------------------------------------------------------------------

interface Node {
  type: string;
  loc?: { start: { line: number; column: number } };
  [k: string]: unknown;
}

const isNode = (v: unknown): v is Node =>
  typeof v === 'object' && v !== null && typeof (v as Node).type === 'string';

/**
 * Generic ESTree walk. Hand-rolled rather than `acorn-walk` on purpose: an unknown node type
 * must be *descended into*, not skipped. A visitor keyed by node type is exactly how a filter
 * grows a blind spot when the parser learns new syntax.
 */
function walk(node: unknown, visit: (n: Node) => void): void {
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  if (!isNode(node)) return;
  visit(node);
  for (const key of Object.keys(node)) {
    if (key === 'loc' || key === 'start' || key === 'end' || key === 'range') continue;
    walk(node[key], visit);
  }
}

/** Strudel's own acorn options (`transpiler.mjs:25`), plus `locations` for the findings. */
const ACORN_OPTIONS = { ecmaVersion: 2022 as const, allowAwaitOutsideFunction: true, locations: true };

export function filterSource(source: string): FilterResult {
  let ast: unknown;
  try {
    ast = parse(source, ACORN_OPTIONS);
  } catch (e) {
    return {
      verdict: 'deny',
      findings: [{ rule: 'parse-error', severity: 'deny', name: (e as Error).message, line: 0, column: 0 }],
      names: [],
    };
  }

  const findings: Finding[] = [];
  const names = new Set<string>();

  const at = (n: Node) => ({ line: n.loc?.start.line ?? 0, column: n.loc?.start.column ?? 0 });

  const check = (name: string, n: Node) => {
    names.add(name);
    if (isDeniedName(name)) {
      findings.push({ rule: 'live-state', severity: 'deny', name, ...at(n) });
      return;
    }
    for (const r of RULES) {
      if (r.names.has(name)) findings.push({ rule: r.rule, severity: r.severity, name, ...at(n) });
    }
  };

  walk(ast, (n) => {
    switch (n.type) {
      case 'Identifier':
        check((n as unknown as { name: string }).name, n);
        break;

      case 'MemberExpression': {
        const m = n as unknown as { computed: boolean; property: Node & { name?: string } };
        if (m.computed) {
          // `o[k]` — the escape hatch that makes every name list a fiction. Flagged, not
          // denied: `arr[0]` and `scale[i]` are ordinary and common in real patterns.
          const prop = m.property as unknown as { type: string; value?: unknown };
          const literalString = prop.type === 'Literal' && typeof prop.value === 'string';
          if (literalString) check(String(prop.value), n);
          else findings.push({ rule: 'computed-access', severity: 'flag', name: '[computed]', ...at(n) });
        } else if (m.property.name) {
          check(m.property.name, m.property);
        }
        break;
      }

      case 'ImportExpression':
        findings.push({ rule: 'dynamic-code', severity: 'deny', name: 'import()', ...at(n) });
        break;

      case 'MetaProperty':
        findings.push({ rule: 'host-escape', severity: 'deny', name: 'import.meta', ...at(n) });
        break;

      case 'WithStatement':
        findings.push({ rule: 'dynamic-code', severity: 'deny', name: 'with', ...at(n) });
        break;
    }
  });

  const verdict: Verdict = findings.some((f) => f.severity === 'deny')
    ? 'deny'
    : findings.length > 0
      ? 'flag'
      : 'allow';

  return { verdict, findings, names: [...names].sort() };
}

/** Collapse a result to `rule -> count`, for corpus reports. */
export function summarise(result: FilterResult): Record<string, number> {
  const out: Record<string, number> = {};
  for (const f of result.findings) out[f.rule] = (out[f.rule] ?? 0) + 1;
  return out;
}
