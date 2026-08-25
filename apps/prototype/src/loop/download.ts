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
  downloadBlob(new Blob([text], { type: 'application/json' }), filename);
}

/**
 * The same hand-over for something that is not text — the MIDI export (`midi.ts`).
 *
 * ❗**A third caller rather than a second copy**, which is what the note above is about: the revoke
 * is the part that is invisible when it is missing, so it lives in exactly one function and the
 * typed wrappers are the only thing that differs. `download` now goes through here too, so a fix to
 * the anchor dance reaches every caller instead of the ones somebody remembered.
 *
 * ❗**`audio/midi`, and the extension still matters.** Browsers and operating systems disagree about
 * which of `audio/midi` and `audio/x-midi` is canonical, and some route on the extension regardless;
 * `midiNameFor` supplies `.mid`, which every DAW recognises and no browser rewrites.
 */
export function downloadBytes(bytes: Uint8Array, filename: string): void {
  // ❗A fresh `ArrayBuffer` slice, not the view: a `Uint8Array` over a larger buffer would hand the
  // Blob everything after it too, and the file would be right at the front and long at the back.
  downloadBlob(new Blob([bytes.slice().buffer as ArrayBuffer], { type: 'audio/midi' }), filename);
}

function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** `intro-verse-chorus.mid` — the same stem `fileNameFor` produces, with the extension a DAW opens. */
export function midiNameFor(name: string): string {
  const stem = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return `${stem === '' ? 'song' : stem}.mid`;
}
