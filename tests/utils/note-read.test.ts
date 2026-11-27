import { describe, it, expect, vi } from 'vitest';
import type { App, TFile } from 'obsidian';
import { forgetNoteRead, readNote } from '../../src/utils/note-read';

function deferred(): {
  promise: Promise<string>;
  resolve: (v: string) => void;
} {
  let resolve!: (v: string) => void;
  const promise = new Promise<string>((r) => (resolve = r));
  return { promise, resolve };
}

function appReading(reads: Array<{ promise: Promise<string> }>): {
  app: App;
  cachedRead: ReturnType<typeof vi.fn>;
} {
  let call = 0;
  const cachedRead = vi.fn(() => reads[call++].promise);
  return { app: { vault: { cachedRead } } as unknown as App, cachedRead };
}

const file = (path: string) => ({ path }) as TFile;

describe('readNote', () => {
  it('joins a read of the same note in flight', async () => {
    const first = deferred();
    const { app, cachedRead } = appReading([first]);
    const note = file('a.md');
    const a = readNote(app, note);
    const b = readNote(app, note);
    first.resolve('body');
    expect(await a).toBe('body');
    expect(await b).toBe('body');
    expect(cachedRead).toHaveBeenCalledTimes(1);
  });

  it('reads afresh once the earlier read settled', async () => {
    const first = deferred();
    const second = deferred();
    const { app, cachedRead } = appReading([first, second]);
    const note = file('b.md');
    first.resolve('old');
    await readNote(app, note);
    const again = readNote(app, note);
    second.resolve('new');
    expect(await again).toBe('new');
    expect(cachedRead).toHaveBeenCalledTimes(2);
  });

  it('reads each note on its own', () => {
    const { app, cachedRead } = appReading([deferred(), deferred()]);
    void readNote(app, file('c.md'));
    void readNote(app, file('d.md'));
    expect(cachedRead).toHaveBeenCalledTimes(2);
  });

  it('starts a new read after the note was forgotten, and the older read leaves the newer one joinable', async () => {
    const before = deferred();
    const after = deferred();
    const { app, cachedRead } = appReading([before, after]);
    const note = file('e.md');
    const stale = readNote(app, note);
    forgetNoteRead(note);
    const fresh = readNote(app, note);
    before.resolve('before edit');
    await stale;
    const joined = readNote(app, note);
    after.resolve('after edit');
    expect(await fresh).toBe('after edit');
    expect(await joined).toBe('after edit');
    expect(cachedRead).toHaveBeenCalledTimes(2);
  });
});
