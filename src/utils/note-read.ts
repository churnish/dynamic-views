import type { App, TFile } from 'obsidian';

// Keyed by the TFile, as every content cache is: Obsidian keeps one per path, and a rename keeps the object, so a read in flight stays joinable across one.
const readsInFlight = new Map<TFile, Promise<string>>();

/** Read a note through `vault.cachedRead()`, joining a read of the same note already in flight. The text preview and image passes read the same notes at the same time, and `cachedRead()` starts a disk read for every call until the first one lands in its cache. A settled read leaves the map, so a later call reads afresh. */
export function readNote(app: App, file: TFile): Promise<string> {
  const inFlight = readsInFlight.get(file);
  if (inFlight) return inFlight;
  const read = app.vault.cachedRead(file).finally(() => {
    // Only this read's own entry: forgetNoteRead() may have replaced it with a newer one
    if (readsInFlight.get(file) === read) readsInFlight.delete(file);
  });
  readsInFlight.set(file, read);
  return read;
}

/** Stop later reads of a note from joining the read in flight, which started before the note changed. */
export function forgetNoteRead(file: TFile): void {
  readsInFlight.delete(file);
}
