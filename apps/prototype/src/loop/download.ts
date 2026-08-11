/**
 * Hand the player a file.
 *
 * ❗**One copy, because there are two callers and they must not drift.** The editor exports the open
 * song; the collection exports the whole shelf. Both went through an inline helper in `App.tsx`
 * until U1 split them into two pages, and a second copy of this would be a second place for the
 * revoke below to be forgotten.
 *
 * ❗**The object URL is revoked**, and not doing so is a leak that never shows up in testing: the
 * blob is held by the document until the tab closes, so a session of exporting while iterating keeps
 * every version of the song in memory. It is revoked on a timeout rather than immediately because
 * Safari has historically cancelled the download when the URL went away in the same tick.
 */
export function download(text: string, filename: string): void {
  const blob = new Blob([text], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
