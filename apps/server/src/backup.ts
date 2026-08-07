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
 * ❗**Read-only, deliberately.** A backup tool that can write is a backup tool that can corrupt the
 * thing it is protecting — including by being pointed at the wrong file. It also means this may run
 * against a live database with the server up: readers do not block the writer under WAL.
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
