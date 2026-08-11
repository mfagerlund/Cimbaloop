/**
 * Types for `tick.mjs`, declared by hand.
 *
 * ❗**The script stays plain `.mjs` on purpose**: a git hook runs it, and a hook that needs a
 * TypeScript loader is a hook that fails at the one moment nobody is watching — during a commit,
 * on a machine that may have just pulled and not installed. So the types live beside it, and the
 * one caller that needs them (`vite.config.ts`, which `tsc` does check) gets them.
 */
export interface Version {
  readonly build: number;
  readonly deploy: number;
}

export type Read = { ok: true; version: Version; why?: undefined } | { ok: false; why: string; version?: undefined };

/** Parse and validate `version.json`'s text. A malformed file is refused, never defaulted. */
export function readVersion(text: string): Read;

/** One step on one counter, leaving the other alone. */
export function tick(version: Version, which: 'build' | 'deploy'): Version;

/** `v<deploy>.<build>` — the one spelling. */
export function stamp(version: Version): string;

/** Read the tracked file. Throws if it cannot be trusted; callers that must not fail catch. */
export function currentVersion(): Version;
