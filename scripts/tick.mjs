/**
 * The two counters on `version.json`, and the only thing allowed to move them.
 *
 * ```
 * node scripts/tick.mjs build     # every commit — run by .githooks/pre-commit
 * node scripts/tick.mjs deploy    # every deploy — run by hand, then committed and pushed
 * node scripts/tick.mjs --show    # print them without changing anything
 * ```
 *
 * ## Why two, and why they are committed rather than derived
 *
 * **They answer different questions.** `build` says *which code is this*; `deploy` says *how many
 * times has anything reached the box*. A build number alone cannot tell you that the thing in front
 * of you was never shipped, which is the failure that produced this file: on 2026-08-11 production
 * was serving a bundle eight commits old, and nothing on the page could say so.
 *
 * ❗**Committed, not computed at build time.** A number derived from `git rev-list --count` is
 * correct and useless in the one moment it matters — it is whatever the checkout happens to be, so
 * two people, a CI runner and the box can all produce a different "version" for the same code, and
 * a tarball with no `.git` produces none. A number in a tracked file is the *same* number
 * everywhere, and `git log version.json` is a shipping history for free.
 *
 * ❗**Ticked BEFORE the commit, which is the whole discipline.** A counter bumped after the fact
 * describes a commit that does not contain it. The pre-commit hook bumps `build` and stages the
 * file, so the number a commit carries is the number that commit *is*.
 *
 * 🛑 **Never edit `version.json` by hand and never move a counter backwards.** These are ratchets;
 * their only property is that a larger number is later. `--deploy` in particular is a claim that
 * something reached production, and a claim nobody can trust is worse than no claim.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const FILE = join(dirname(dirname(fileURLToPath(import.meta.url))), 'version.json');

/** The counters, or a refusal — a malformed file is not silently replaced with fresh zeros. */
export function readVersion(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, why: 'version.json is not JSON' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, why: 'version.json is not an object' };
  }
  for (const key of ['build', 'deploy']) {
    const v = parsed[key];
    // ❗`Number.isInteger` and `>= 0` rather than a truthiness check: `0` is the honest starting
    // value for `deploy` and would fail every looser test written for this.
    if (!Number.isInteger(v) || v < 0) return { ok: false, why: `version.json has no whole ${key}` };
  }
  return { ok: true, version: { build: parsed.build, deploy: parsed.deploy } };
}

/** One step, on one counter. Pure, so the ratchet is testable without touching the disk. */
export function tick(version, which) {
  return { ...version, [which]: version[which] + 1 };
}

/**
 * What the page prints: `v<deploy>.<build>`.
 *
 * ❗**Deploy first, and that ordering is the point.** It reads like a version number because it *is*
 * one — the major moves when something reaches production, the minor moves with every commit — so
 * `v3.128` says at a glance that this is the third thing ever shipped and the 128th thing ever
 * built. Two people comparing `v3.128` and `v4.9` know which is live without being told the scheme.
 *
 * Exported so the config, the hook and the tests cannot spell it differently.
 */
export function stamp(version) {
  return `v${version.deploy}.${version.build}`;
}

export function currentVersion() {
  const read = readVersion(readFileSync(FILE, 'utf8'));
  if (!read.ok) throw new Error(read.why);
  return read.version;
}

// ❗Only when run directly. Imported — by `vite.config.ts` and by the tests — this file must read
// and compute and never write, or loading the config would tick the counter.
if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/'))) {
  const which = process.argv[2];
  const read = readVersion(readFileSync(FILE, 'utf8'));
  if (!read.ok) {
    console.error(`✗ ${read.why} — fix it by hand; this script will not guess`);
    process.exit(1);
  }
  if (which === '--show') {
    console.log(stamp(read.version));
    process.exit(0);
  }
  if (which !== 'build' && which !== 'deploy') {
    console.error('usage: node scripts/tick.mjs build|deploy|--show');
    process.exit(2);
  }
  const next = tick(read.version, which);
  writeFileSync(FILE, `${JSON.stringify(next, null, 2)}\n`);
  console.log(`${which} ${read.version[which]} → ${next[which]}`);
}
