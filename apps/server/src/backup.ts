/**
 * Take a backup, safely, while the server is running.
 *
 * ```
 * npm run backup -w @cimbaloop/server -- /var/lib/cimbaloop/cimbaloop.sqlite /var/backups/today.sqlite
 * ```
 *
 * ❗**Copying the `.sqlite` file is not a backup.** The database runs in WAL mode, so at any moment
 * the committed state is spread across the main file and `-wal`; `cp` catches one of them mid-write
 * and produces something that opens fine and is missing the last transactions, or worse.
 *
 * ❗**`VACUUM INTO` rather than the `sqlite3 .backup` the README used to recommend, and the drill is
 * what found it.** `sqlite3` is a separate package that is not installed on either machine this
 * project is developed on, so the documented procedure could not be run — which is precisely the
 * thing "a backup exists is not an acceptance test" is about. `VACUUM INTO` is SQLite's own
 * transactionally-consistent copy (3.27+, and Node 22 ships far newer), it needs nothing that is not
 * already a dependency of the server, and it defragments on the way out.
 *
 * ❗**Read-only against the source, deliberately.** A backup tool that can write is a backup tool that
 * can corrupt the thing it is protecting — including by being pointed at the wrong file. It also
 * means this may run against a live database with the server up: readers do not block the writer
 * under WAL. The *destination* is written to once, to clear the writer lock the copy inherited — see
 * below; it is a file this call has just created, so the guarantee about the source is untouched.
 *
 * ❗**It refuses an existing destination**, which is SQLite's own behaviour and is left alone rather
 * than papered over with a `-f`. A backup that silently replaced yesterday's is one bad cron
 * expression away from being the only copy of a mistake.
 */
import { DatabaseSync } from 'node:sqlite';

export function backup(source: string, destination: string): void {
  // ❗The destination is interpolated into SQL because `VACUUM INTO` takes an expression, not a
  // bound parameter — SQLite refuses `VACUUM INTO ?`. Single quotes are doubled, which is the whole
  // of the escaping a string literal needs; this is an operator's own argument rather than a
  // request, but a path with an apostrophe in it is not exotic.
  const literal = `'${destination.replace(/'/g, "''")}'`;
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.exec(`VACUUM INTO ${literal}`);
  } finally {
    db.close();
  }

  // ❗**The writer lock does not travel, and this is the one line that says so.** `VACUUM INTO` copies
  // every table, and `server_lock` is a table — so a backup taken from a *running* server carries a
  // lock row whose heartbeat is seconds old, held by a process that is still alive on another
  // machine. Restore it and the new server refuses to boot for `LOCK_STALE_MS`, naming a holder that
  // has nothing to do with the copy, at the exact moment somebody is trying to recover from a
  // disaster. A lock is a statement about a *process*, not about the data, so it is not part of a
  // copy of the data.
  //
  // ❗Written to the **destination**, which is a file this call has just created, so the read-only
  // discipline above is untouched: nothing here can reach the database it is protecting.
  const copy = new DatabaseSync(destination);
  try {
    // ❗Asked rather than assumed, and not wrapped in a `try` that swallows "no such table" — that
    // shape swallows the next error too, which is the argument `migrate` already makes. A database
    // written by a build older than the lock has no such table and needs nothing doing to it.
    const exists = copy.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'server_lock'").get();
    if (exists !== undefined) copy.exec('DELETE FROM server_lock');
  } finally {
    copy.close();
  }
}

// ❗Guarded, so importing this from a test does not run it. `process.argv[1]` is the script that was
// invoked; comparing against `import.meta.filename` is the check that survives being imported.
if (process.argv[1] === import.meta.filename) {
  const [source, destination] = process.argv.slice(2);
  if (source === undefined || destination === undefined) {
    console.error('usage: node src/backup.ts <source.sqlite> <destination.sqlite>');
    process.exit(2);
  }
  backup(source, destination);
  console.log(`backed up ${source} → ${destination}`);
}
