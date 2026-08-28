/**
 * `/songs` — every song this browser can reach, as a **place**.
 *
 * This is the route outlet; `Library` is the list. The split is that everything here needs the
 * shell's store, the account and the address, and nothing here needs a DOM — which is what keeps
 * `groupShelf`, `rowNote`, `when` and `nextFree` testable without one.
 *
 * ❗**Mounting is the refresh, and that replaces a callback.** The brand mark and the song chip both
 * carried an `onNavigate={relist}` because this list was a panel that could be re-opened over a
 * session that had gone on saving behind it. A page that is mounted when you arrive and unmounted
 * when you leave cannot be stale on arrival, so the hook that had to be remembered is now the
 * lifecycle. The one thing left to ask for is the *server's* view of who owns what, which
 * `useShelf` does on the same mount.
 *
 * ❗**Nothing here reads "the song you have open", and that absence is the fourth complaint's fix.**
 * This page used to take an `openId` and a `saved` readout, mark one row as *open*, and offer a
 * `duplicate this one` whose *this* was a document rendered by a different component — meaningless
 * on a browser with no songs, which is exactly where it was found. Every verb now names its row.
 */
import { type JSX, useEffect, useState } from 'react';
import { songFromLoop, starterSong, type Song } from '@cimbaloop/sequencer-model/song';
import { renameProject } from '@cimbaloop/sequencer-model/library';
import { bundleNameFor } from '@cimbaloop/sequencer-model/bundle';
import { Library, nextFree, useShelf } from './Library.tsx';
import { PRESETS } from './presets.ts';
import type { SongSummary } from '@cimbaloop/sequencer-model/library';
import { Page } from './Chrome.tsx';
import type { Library as LibraryStore } from './useLibrary.ts';
import type { ServerConfig } from './config.ts';
import type { Account } from './useAccount.ts';
import { goTo } from './route.ts';
import { download } from './download.ts';
import { forgetSeen, readSeen } from './seen.ts';

export interface CollectionProps {
  server: ServerConfig;
  account: Account;
  library: LibraryStore;
  error: string | null;
  onError: (message: string) => void;
  onDismiss: () => void;
  /**
   * Put a fresh document on the shelf and go to it — the shell's, because a mailable `/new` (U5)
   * will want the same act with no list in front of it. See `App.startSong` for why the write comes
   * before the navigation.
   */
  onStart: (song: Song) => void;
  /** What the last save-to-file or open-a-file did — owned by the shell, shown here. */
  transfer: string | null;
  onTransfer: (message: string | null) => void;
  onImport: (file: File) => void;
}

/**
 * The first name nobody on this shelf has — `new song`, `new song 2`, `new song 3`.
 *
 * ❗**A proposal made for the person, not a rule imposed on them.** `nextFree` is the same helper the
 * duplicate action uses, and the uniqueness it produces here is a courtesy: renaming afterwards may
 * collide freely, because two songs with one name is a thing that happens and never was this list's
 * business to prevent (§6.5). What it *is* worth preventing is forty rows that all read the same
 * word because nobody was asked and the default was a constant.
 */
export function freeName(rows: readonly SongSummary[]): string {
  return nextFree('new song', new Set(rows.map((r) => r.name.trim().toLowerCase())));
}

export function Collection({
  server,
  account,
  library,
  error,
  onError,
  onDismiss,
  onStart,
  transfer,
  onTransfer,
  onImport,
}: CollectionProps): JSX.Element {
  const { refresh } = library;
  /**
   * Bumped when this page asks again, so `useShelf`'s roles describe the same moment as the rows
   * they group. Two readings one request apart would otherwise drift on exactly the song somebody
   * just made — see `groupShelf`'s note on an unknown row.
   */
  const [relisted, setRelisted] = useState(0);
  /**
   * ❗**Read on mount, into state, so the page does not re-read `localStorage` per render.** The
   * membership of the device view changes when you *open* a song, which is a navigation away from
   * here — so a page that is mounted on arrival cannot go stale while it is on screen. `relisted`
   * moves it on, which covers a delete performed from this page.
   */
  const [seen, setSeen] = useState<readonly string[]>(readSeen);
  useEffect(() => {
    refresh();
    setRelisted((n) => n + 1);
    setSeen(readSeen());
  }, [refresh]);

  /**
   * What this browser is on each row — §B2. `null` offline, and then the list is flat.
   *
   * ❗Keyed on `account.actor` like everything else that asks the server a question about *us*:
   * signing in changes which songs are yours, and a grouping that could not see that would file your
   * own songs under "everyone's" until the page was reloaded.
   */
  const detail = useShelf(server.url, server.token, account.actor, true, relisted);

  return (
    <Page
      account={account}
      server={server}
      error={error}
      onDismiss={onDismiss}
      here="songs"
    >
      <Library
        rows={library.rows}
        ready={library.ready}
        listing={library.listing}
        seen={seen}
        // What a link buys here — one heading's sentence, `groupShelf`. Off `useAccount`, which is
        // the same round trip the frozen banner reads, so it is answered before the shelf draws.
        linkEdits={account.linkEdits}
        staleAt={library.freshness.at}
        onRetry={refresh}
        server={server.url}
        detail={detail}
        // ❗A new song is `starterSong`, not an empty grid — the same thing a first-ever boot puts
        // on screen. Four silent rows are a worse invitation than a beat you can immediately
        // change, and this app has no "play this to hear what it does" step to fall back on.
        //
        // ❗**Named here rather than asked for**, and the name is the first one free. `starterSong`
        // calls every song it makes *first beat*, which is how the owner's browser ended up holding
        // "a TON of songs called 'first beat'" — a list where every row reads the same is a list
        // that cannot be used for the one thing it is for. Renaming is one press of `⋯`.
        onNew={() => onStart({ ...starterSong(), name: freeName(library.rows) })}
        // ❗The same act as `+ New song`, from a different beat — `songFromLoop` is what turns a
        // preset's `Loop` into a song with its own id, tempo and grid, and it is the one the editor's
        // picker already uses. The name is the preset's, because "shuffle — swung hats" tells you
        // what you are about to hear and "new song 2" does not.
        onStart={(id) => {
          const preset = PRESETS.find((p) => p.id === id);
          if (preset === undefined) return;
          onStart(songFromLoop(preset.loop, preset.name));
        }}
        onDuplicate={(id, name) => {
          void library.read(id).then((got) => {
            if (!got.ok || got.song === null) return;
            void library
              .duplicate(got.song, new Date().toISOString(), name)
              .then((copy) => {
                if (copy === null) return;
                // Already written by `duplicate`, so this only has to go there.
                goTo({ kind: 'song', projectId: copy.projectId, panel: null }, 'push');
              });
          });
        }}
        // ❗**Every rename is a store write now**, where it used to fork on "is this the open song".
        // That fork existed because the editor was mounted underneath and its autosave would write
        // the document back a second later, undoing a store-only rename. Nothing is mounted
        // underneath a page, so there is one path — and the song that *is* open gets renamed the
        // same way any other does, from the record rather than through a live document.
        onRename={(id, name) => {
          void library.read(id).then((got) => {
            if (!got.ok || got.song === null) return;
            const found = got.song;
            void library.save(renameProject(found, name), new Date().toISOString()).then((out) => {
              // ❗`save` does not banner a `live` refusal — see `useLibrary`. Here it is terminal
              // and worth a sentence: the rename did not happen, and a decline nobody drew is
              // indistinguishable from a broken button.
              if (!out.ok && out.fault === 'live') {
                onError(`“${found.name}” is open in a room — rename it from there`);
              }
            });
          });
        }}
        // ❗The device index goes with it. A deleted song left in `seen` is an id the device view
        // filters *for* and the server no longer lists — invisible, until the list is short enough
        // for somebody to notice the count is wrong.
        onRemove={(id) => {
          forgetSeen(id);
          setSeen(readSeen());
          void library.remove(id);
        }}
        /**
         * The whole shelf, into one file.
         *
         * ❗**Not the same act as exporting the open song, and it is worth keeping both.** One song
         * is "give me this to send to someone"; the shelf is "give me my work before anything
         * happens to this browser" — and under R4's anonymous identity, a `sessionStorage` secret
         * that ends with the tab, that file is the only durable claim anybody has on what they have
         * made.
         */
        onExportAll={() => {
          void library.exportAll().then((out) => {
            if (out === null) return;
            download(out.text, bundleNameFor(new Date().toISOString()));
            // ❗Two different shortfalls and they need two different sentences — see `Exported`. A
            // song the store could not read was counted as nothing at all, so a failed backup of
            // the one song that mattered announced itself as "Saved 1 song."
            const short: string[] = [];
            if (out.truncated > 0) short.push(`${out.truncated} did not fit in one file`);
            if (out.unreadable > 0) short.push(`${out.unreadable} could not be read from this browser`);
            onTransfer(
              short.length === 0
                ? `Saved ${out.count} ${out.count === 1 ? 'song' : 'songs'} to a file.`
                : // ❗Said out loud, and the file says it too. A short export looks exactly like a
                  // whole one, and the person who needed the missing songs finds out much later.
                  `Saved ${out.count} ${out.count === 1 ? 'song' : 'songs'} — ${short.join(', and ')}.`,
            );
          });
        }}
        onRestore={onImport}
        transfer={transfer}
      />
    </Page>
  );
}
