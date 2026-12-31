import 'fake-indexeddb/auto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LocalSong } from '@/types';
import { SongNotesDatabase, setSongNotesDatabaseForTest } from '@/components/song-notes/songNotesDatabase';
import { resetSongNotesBroadcast } from '@/components/song-notes/songNotesBroadcast';
import { getSongNote, importSongNotes, readAllSongNotesForExport, searchSongNoteKeys } from '@/components/song-notes/songNotesService';
import { serializeSongNotesFile } from '@/components/song-notes/songNotesFile';
import { previewPortableNotes } from '@/components/song-notes/portableNotes';

// Backups must use library metadata even if an external file claims another song's id or URL.
const song = (id: string): LocalSong => ({
    id, filePath: 'Drive/one.mp3', fileName: 'one.mp3', fileSize: 400, duration: 90000,
    title: 'Local title', importedMetadata: { title: 'Local title', titleSource: 'filename', artistNames: ['Artist'] },
    titleOrigin: 'import', folderName: 'Drive', addedAt: 1, mimeType: 'audio/mpeg',
});
const source = JSON.stringify({
    format: 'folia-song-notes', version: 1,
    tags: [{ name: 'Travel', createdAt: 12 }],
    songs: [{
        source: 'local', song: { name: 'Bogus', id: 'other', url: 'https://example.org/file' },
        local: { fileName: 'one.mp3', fileSize: 400 },
        updatedAt: 100, tags: [{ name: 'Travel', addedAt: 12 }], comments: [{ text: 'Rain', at: 12.3, createdAt: 100 }],
    }, { source: 'online', song: { name: 'Remote' } }],
});
const db = new SongNotesDatabase('FoliaScratchpadRoundTrip');
beforeAll(() => {
    resetSongNotesBroadcast(null);
    setSongNotesDatabaseForTest(db);
});
afterAll(async () => {
    setSongNotesDatabaseForTest(null);
    await db.delete();
});
describe('local notes transfer', () => {
    it('rejects invalid backups and skips ambiguous songs', () => {
        expect(() => previewPortableNotes('{"version":1}', [])).toThrow();
        expect(previewPortableNotes(source, [song('one'), song('two')])).toMatchObject({ songs: [], skipped: 2 });
    });
    it('previews without writing, merges twice and restores the local reference under a fresh id', async () => {
        const preview = previewPortableNotes(source, [song('one')]);
        expect(preview.skipped).toBe(1);
        expect(preview.songs[0].song.name).toBe('Local title');
        expect((await getSongNote('local:one')).row).toBeNull();
        expect(await importSongNotes(preview)).toMatchObject({ ok: true, value: { commentsAdded: 1, tagsAdded: 1 } });
        expect(await importSongNotes(preview)).toMatchObject({ ok: true, value: { commentsAdded: 0, commentsDuplicate: 1 } });
        expect(await searchSongNoteKeys('rain')).toEqual(new Set(['local:one']));
        const notes = await readAllSongNotesForExport();
        const { content } = serializeSongNotesFile(notes!, [song('one')]);
        expect(content).not.toMatch(/https:|blob:|Bogus|local:one/);
        const other = previewPortableNotes(content, [song('next')]);
        expect(other.songs[0]).toMatchObject({
            song: { sourceRef: { kind: 'local', mediaId: 'next' } },
            tags: [{ name: 'Travel' }], comments: [{ text: 'Rain', at: 12.3 }],
        });
    });
});
