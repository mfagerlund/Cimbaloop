/**
 * S0.5 — ownership belongs to a credential that can come back, and the songs already locked are
 * freed.
 *
 * 🛑 **This is a repair of a live defect, not a hardening.** Ownership was claimed by any identified
 * writer; an anonymous `sessionStorage` secret derives a perfectly good identity; so an ordinary
 * browser claimed the songs it created and then closed. `roleOf` sees `ownerId !== null`, stops
 * handing out `custodian` and returns `visitor` — no `delete`, no `grant` — and the song is
 * **undeletable and ungrantable by every human alive**.
 *
 * ❗**No test found this and no property test could have.** Every command was valid, every route
 * behaved as written, `access.test.ts` asserted "an identified writer owns what it creates" and it
 * passed — the assertion *was* the bug, stated approvingly. It was found by querying the running dev
 * database and reading a row: `first beat`, owner `aec92cf0ef3e586e5`, a tab closed hours earlier.
 * The transferable part is that a permission model's failure can be a *correct* implementation of a
 * wrong rule, and the only thing that shows it is looking at the state a real deployment is in.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, test } from 'vitest';
import {
  ACTOR_ID,
  RESUMED_ACTOR,
  deriveActor,
  deriveResumed,
  isActorId,
  isDurableActor,
  isNamedActor,
} from './actor.ts';
// The client's minter, driving the server's derivation — the same pairing `access.test.ts` uses, and
// the point of it is that the secret is produced the way a real browser produces one.
import { newSecret } from '../../prototype/src/loop/identity.ts';
import { newResumeSecret } from '../../prototype/src/loop/resume.ts';
import { type Db, openDb } from './db.ts';
import { OPEN_RELAY, roleOf } from './access.ts';

const dirs: string[] = [];
const handles: Db[] = [];
afterEach(() => {
  // ❗**Close before unlink, or Windows refuses with `EBUSY` and every test in the file fails in
  // teardown** — which reads as seven broken assertions rather than one un-closed file.
  for (const h of handles.splice(0)) {
    try {
      h.close();
    } catch {
      /* already closed by `reopen` */
    }
  }
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function freshDb(): { db: Db; reopen: () => Db } {
  const dir = mkdtempSync(join(tmpdir(), 'cimbaloop-own-'));
  dirs.push(dir);
  const path = join(dir, 'own.sqlite');
  let open = openDb(path);
  handles.push(open);
  return {
    db: open,
    reopen: () => {
      open.close();
      open = openDb(path);
      handles.push(open);
      return open;
    },
  };
}

const AT = '2026-08-08T00:00:00.000Z';
let n = 0;
function seedProject(db: Db, ownerId: string | null, visibility: 'link' | 'private'): string {
  const projectId = `gseed${(n++).toString().padStart(11, '0')}`;
  db.putHead({
    projectId,
    sequence: 0,
    schemaVersion: 2,
    name: 'seeded',
    createdAt: AT,
    updatedAt: AT,
    bytes: 2,
    document: '{}',
  });
  if (ownerId !== null) expect(db.claim(projectId, ownerId)).toBe(true);
  if (visibility === 'private') db.setVisibility(projectId, 'private');
  return projectId;
}

/** What S3 will mint. Nothing produces one yet, which is exactly what the predicate has to say. */
const NAMED = 'u0123456789abcdef';

describe('the two tiers of actor id', () => {
  test('nothing that exists today is a named actor', () => {
    // ❗The claim gate is `isNamedActor`, so if this were ever true by accident the defect would be
    // back. Every id the system can currently produce comes from `deriveActor`.
    for (let i = 0; i < 50; i++) {
      const id = deriveActor(newSecret());
      expect(id).toMatch(ACTOR_ID);
      expect(isNamedActor(id)).toBe(false);
    }
  });

  test('an allow-list, so a malformed id is not promoted to durable', () => {
    // ❗**The tempting spelling was `!ACTOR_ID.test(id)`** — "durable means not anonymous" — which
    // makes every one of these a named actor, including the empty string. Ownership would then be
    // claimable by anything that fell through a check upstream.
    for (const junk of ['', 'u', 'uZZZZ', 'a0123456789abcdef', 'u0123456789abcde', 'u0123456789abcdef0', null, 7]) {
      expect(isNamedActor(junk)).toBe(false);
    }
    expect(isNamedActor(NAMED)).toBe(true);
  });

  test('the wire accepts either tier, so a named actor can send a command', () => {
    // Inert until something mints a `u` — the socket compares every envelope against the id derived
    // in the handshake, and the handshake only derives `a`. Widened here so the shape is defined
    // once for both tiers rather than retrofitted next to the feature that needs it.
    expect(isActorId(deriveActor(newSecret()))).toBe(true);
    expect(isActorId(NAMED)).toBe(true);
    expect(isActorId('q0123456789abcdef')).toBe(false);
  });

  test('B3: a resumed actor is durable, and an anonymous one still is not', () => {
    // ❗**The widening, and the line it must not cross.** `isDurableActor` is what the claim site
    // asks since B3 — `access.ts` states S0.5's rule as "a credential that can come back", and
    // `isNamedActor` was that rule's only available spelling while Google was the only thing that
    // could return. A resume code comes back because a person kept the paper. The tier this defect
    // was about is refused by exactly the same call.
    for (let i = 0; i < 50; i++) {
      const resumed = deriveResumed(newResumeSecret());
      expect(resumed).toMatch(RESUMED_ACTOR);
      expect(isDurableActor(resumed)).toBe(true);
      // ❗Durable is not named: `DELETE /api/me` still asks the narrower question, because a resumed
      // actor has no account and reporting a deletion that never happened is the same shape of
      // confident wrong answer this whole file records.
      expect(isNamedActor(resumed)).toBe(false);
      expect(isDurableActor(deriveActor(newSecret()))).toBe(false);
    }
  });

  test('B3: still an allow-list, so a malformed id is not promoted by the widening', () => {
    // 🛑 The tempting spelling is `isNamedActor(id) || !ACTOR_ID.test(id)`. Every one of these would
    // then be durable, and ownership claimable by anything that fell through a check upstream.
    for (const junk of ['', 'r', 'rZZZZ', 'a0123456789abcdef', 'r0123456789abcde', 'r0123456789abcdef0', null, 7]) {
      expect(isDurableActor(junk)).toBe(false);
    }
  });

  test('B3: the derivation is domain-separated, so one code is not two identities', () => {
    // The twenty hex digits inside a resume secret cannot be offered as an anonymous secret — that
    // shape is a bare thirty-two — but the separation makes that a fact about the *derivation*
    // rather than about two regexes somebody may widen later.
    const secret = newResumeSecret();
    expect(deriveResumed(secret)!.slice(1)).not.toBe(deriveActor(secret)?.slice(1));
    expect(deriveActor(secret)).toBeNull();
    expect(deriveResumed(newSecret())).toBeNull();
  });

  test('the matrix does not care which tier an owner came from', () => {
    // Which is why `access.test.ts` may seed ownership with an anonymous id and still be testing the
    // real thing: the tier is a question for the *claim*, not for the rules.
    expect(roleOf(NAMED, { ownerId: NAMED, visibility: 'private', grants: {}, edited: false }, OPEN_RELAY)).toBe('owner');
  });
});

describe('freeing the projects an anonymous actor claimed', () => {
  test('an anonymous owner is cleared on open, and the song is a commons again', () => {
    const { db, reopen } = freshDb();
    const ghost = deriveActor(newSecret())!;
    const id = seedProject(db, ghost, 'link');
    expect(roleOf(null, db.access(id)!, OPEN_RELAY)).toBe('visitor'); // the defect: nobody may delete

    const fresh = reopen();
    expect(fresh.access(id)!.ownerId).toBeNull();
    expect(roleOf(null, fresh.access(id)!, OPEN_RELAY)).toBe('custodian'); // deletable again
  });

  test('🛑 a private project also goes back to link, or the fix is worse than the bug', () => {
    // ❗Unowned *and* private is unreachable by everybody — `roleOf` returns `stranger` for all
    // comers and there is no owner left to undo it. Clearing the owner alone would convert "nobody
    // can delete it" into "nobody can open it". Nobody is harmed by link: the actor who made it
    // private cannot come back, so the setting was already protecting the song from its own creator.
    const { db, reopen } = freshDb();
    const id = seedProject(db, deriveActor(newSecret())!, 'private');

    const fresh = reopen();
    const access = fresh.access(id)!;
    expect(access).toMatchObject({ ownerId: null, visibility: 'link' });
    expect(roleOf(null, access, OPEN_RELAY)).toBe('custodian');
  });

  test('🛑 the relink is not a SECOND write, so a crash cannot leave the state it exists to prevent', () => {
    // 🛑 **The repair passed through the outcome it was written to avoid.** Disowning and relinking
    // were two separately autocommitted statements, in that order — so a process killed between
    // them left `owner_id NULL` with `visibility private`, which `roleOf` answers `stranger` to for
    // everybody alive. And the sweep selects `WHERE owner_id IS NOT NULL`, so it never looks at that
    // row again: the one state `access.ts` calls "not a mistake to paper over" was reachable by
    // power loss, permanently, through the migration written to prevent it.
    //
    // ❗**Observed with a trigger rather than argued about**, because "is this atomic" is a claim
    // about how many statements ran and nothing else can see that. An `AFTER UPDATE` trigger fires
    // once per statement per row, so the probe table IS the list of states the row was visible in —
    // the negative control being that the old two-statement spelling records `(NULL, 'private')`
    // and the new one cannot.
    const dir = mkdtempSync(join(tmpdir(), 'cimbaloop-own-'));
    dirs.push(dir);
    const path = join(dir, 'atomic.sqlite');

    const first = openDb(path);
    handles.push(first);
    const id = seedProject(first, deriveActor(newSecret())!, 'private');
    first.close();

    const raw = new DatabaseSync(path);
    raw.exec('CREATE TABLE repair_probe (project_id TEXT, owner_id TEXT, visibility TEXT)');
    raw.exec(`
      CREATE TRIGGER repair_watch AFTER UPDATE ON project_head BEGIN
        INSERT INTO repair_probe (project_id, owner_id, visibility)
        VALUES (new.project_id, new.owner_id, new.visibility);
      END;
    `);
    raw.close();

    const fresh = openDb(path);
    handles.push(fresh);
    expect(fresh.access(id)).toMatchObject({ ownerId: null, visibility: 'link' });

    const probe = new DatabaseSync(path);
    const seen = probe
      .prepare('SELECT owner_id, visibility FROM repair_probe WHERE project_id = ?')
      .all(id) as Record<string, unknown>[];
    probe.close();

    // Every state this row was ever visible in, and none of them is the unreachable one.
    expect(seen.length).toBeGreaterThan(0);
    for (const state of seen) {
      expect([state['owner_id'], state['visibility']]).not.toEqual([null, 'private']);
    }
    expect(seen.at(-1)).toMatchObject({ owner_id: null, visibility: 'link' });
  });

  test('a NAMED owner survives, which is what stops this being data loss after S3', () => {
    // ❗**Keyed on the id's shape, not on "run once".** A one-shot flag would need somewhere to live
    // and would have to be trusted never to fire again once accounts exist — at which point clearing
    // owners is destruction rather than repair. Shape-keyed, it is correct for ever.
    const { db, reopen } = freshDb();
    const id = seedProject(db, NAMED, 'private');

    const fresh = reopen();
    expect(fresh.access(id)).toMatchObject({ ownerId: NAMED, visibility: 'private' });
  });

  test('🛑 B3: a RESUMED owner survives the sweep, or every pupil is disowned at the next restart', () => {
    // 🛑 **The control this whole tier needed before a line of it was written.** `db.ts` keys the
    // sweep on the id's *shape* — `ANONYMOUS_OWNER`, duplicated there deliberately so the schema
    // imports no identity logic — and it runs on every `openDb`. A third tier whose prefix that
    // regex happened to match would silently free a classroom's worth of work on the next relay
    // restart: no error, no log, the songs still there, and nobody owning any of them. Exactly the
    // defect this file records, rebuilt by a migration written to repair it.
    const { db, reopen } = freshDb();
    const pupil = deriveResumed(newResumeSecret())!;
    const id = seedProject(db, pupil, 'private');

    const fresh = reopen();
    expect(fresh.access(id)).toMatchObject({ ownerId: pupil, visibility: 'private' });
    expect(roleOf(pupil, fresh.access(id)!, OPEN_RELAY)).toBe('owner');
    // And the anonymous one beside it still goes, so this is not the sweep having stopped working.
    const gone = seedProject(fresh, deriveActor(newSecret())!, 'private');
    expect(reopen().access(gone)).toMatchObject({ ownerId: null, visibility: 'link' });
  });

  test('idempotent — reopening a freed database changes nothing further', () => {
    const { db, reopen } = freshDb();
    const anon = seedProject(db, deriveActor(newSecret())!, 'link');
    const named = seedProject(db, NAMED, 'link');

    const once = reopen();
    const after = { anon: once.access(anon), named: once.access(named) };
    const twice = reopen();
    expect(twice.access(anon)).toEqual(after.anon);
    expect(twice.access(named)).toEqual(after.named);
  });

  test('an unowned project is untouched, so the sweep does not rewrite what it need not', () => {
    const { db, reopen } = freshDb();
    const id = seedProject(db, null, 'link');
    const before = db.access(id);
    expect(reopen().access(id)).toEqual(before);
  });
});

/**
 * ❗**The same rule, reached by the other road.** S0.5's sweep frees a project whose anonymous owner
 * can never return; deleting an account frees one whose named owner has just chosen to stop
 * existing. Both leave a row with no owner, and both therefore owe the relink — an unowned *private*
 * project is reachable by no role in the matrix, so "kept" and "freed" would otherwise both mean
 * "hidden for ever".
 *
 * 🛑 **Two implementations of one rule is this repo's oldest failure shape** (`rational.ts` records
 * it), and the honest mitigation when they cannot be one function — `freeAnonymouslyOwned` runs
 * against a bare `DatabaseSync` before any statement is prepared, `disown` is a `Db` method — is a
 * test that requires them to agree.
 */
describe('disown and the S0.5 sweep leave a project in the same state', () => {
  test('both clear the owner and both relink a private one', () => {
    const { db, reopen } = freshDb();
    const swept = seedProject(db, deriveActor(newSecret())!, 'private');
    // A named owner: the sweep must leave this one alone, which is what makes it the control.
    const deleted = seedProject(db, 'u0123456789abcdef', 'private');

    const fresh = reopen();
    expect(fresh.access(swept)).toMatchObject({ ownerId: null, visibility: 'link' });
    expect(fresh.access(deleted), 'the sweep took a named owner').toMatchObject({
      ownerId: 'u0123456789abcdef',
      visibility: 'private',
    });

    fresh.disown(deleted);
    expect(fresh.access(deleted)).toEqual(fresh.access(swept));
    expect(roleOf(null, fresh.access(deleted)!, OPEN_RELAY)).toBe('custodian');
  });

  test('the control: disown leaves a link project’s visibility alone', () => {
    // ❗The relink is conditional in the statement rather than unconditional, so this is the half
    // that says the condition is real — a blanket `SET visibility = 'link'` would pass the test
    // above and quietly rewrite rows it had no business touching.
    const { db } = freshDb();
    const id = seedProject(db, 'u0123456789abcdef', 'link');
    db.disown(id);
    expect(db.access(id)).toMatchObject({ ownerId: null, visibility: 'link' });
  });
});

describe('the duplicated shape cannot drift', () => {
  test('db.ts spells the anonymous id the same way actor.ts does', async () => {
    // ❗`db.ts` is storage and deliberately imports no identity logic — it takes only *types* from
    // `access.ts`. So the regex is written out twice on purpose, and this is what keeps the copies
    // honest: `ACTOR_ID` changing without `ANONYMOUS_OWNER` following would silently stop the
    // migration recognising the very ids it exists to clear, with nothing failing.
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const source = readFileSync(fileURLToPath(new URL('./db.ts', import.meta.url)), 'utf8');
    const found = /const ANONYMOUS_OWNER = (\/.+\/);/.exec(source);
    expect(found, 'db.ts no longer declares ANONYMOUS_OWNER — did it move?').not.toBeNull();
    expect(found![1]).toBe(ACTOR_ID.toString());
  });
});
