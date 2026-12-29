import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LocalPlaylist, LocalSong } from '@/types';
import { addSongsToLocalPlaylist, createLocalPlaylist } from '@/services/localPlaylistService';
import {
    importLocalPlaylistFile,
    previewLocalPlaylistFile,
    saveLocalPlaylistPreview,
    serializeLocalFoliaPlaylist,
    matchM3uPathsToLocalSongs,
    normalizeM3uPath,
    parseM3uPlaylist,
    serializeLocalPlaylistToM3u8,
} from '@/services/localPlaylistFileService';

// test/unit/services/localPlaylistFileService.test.ts
// Covers portable M3U parsing, path matching, import reporting, and relative-path export.

vi.mock('@/services/localPlaylistService', () => ({
    createLocalPlaylist: vi.fn(),
    addSongsToLocalPlaylist: vi.fn(),
}));

const createSong = (id: string, filePath: string, patch: Partial<LocalSong> = {}): LocalSong => ({
    id,
    fileName: filePath.split('/').pop() || 'song.mp3',
    filePath,
    duration: 215000,
    fileSize: 100,
    mimeType: 'audio/mpeg',
    addedAt: 1,
    title: patch.title || id,
    titleOrigin: 'import',
    importedMetadata: {
        title: patch.title || id,
        titleSource: 'filename',
        artistNames: ['Artist'],
    },
    folderName: filePath.split('/').slice(0, -1).join('/'),
    ...patch,
});

describe('localPlaylistFileService', () => {
    beforeEach(() => {
        vi.mocked(createLocalPlaylist).mockReset();
    });

    it('parses playlist metadata while keeping only media paths', () => {
        expect(parseM3uPlaylist('\uFEFF#EXTM3U\r\n#PLAYLIST:精选\r\n#EXTINF:1,A - B\r\nAlbum\\Song.mp3\r\n')).toEqual({
            name: '精选',
            paths: ['Album\\Song.mp3'],
        });
    });

    it('normalizes Windows and file URL paths', () => {
        expect(normalizeM3uPath('D:\\Music\\Album\\Song.mp3')).toBe('Music/Album/Song.mp3');
        expect(normalizeM3uPath('file:///D:/Music/Album/Song%201.mp3')).toBe('Music/Album/Song 1.mp3');
        expect(normalizeM3uPath('https://example.com/song.mp3')).toBeNull();
    });

    it('matches root-relative and absolute suffix paths without guessing ambiguous tracks', () => {
        const songs = [
            createSong('one', 'Library/Album/Song.mp3'),
            createSong('two', 'Other/Album/Song.mp3'),
            createSong('three', 'Library/Album/Unique.mp3'),
        ];
        const result = matchM3uPathsToLocalSongs([
            'Library/Album/Song.mp3',
            'D:\\Music\\Library\\Album\\Unique.mp3',
            'Album/Song.mp3',
            'Missing.mp3',
        ], songs);

        expect(result.matchedSongIds).toEqual(['one', 'three']);
        expect(result.ambiguousPaths).toEqual(['Album/Song.mp3']);
        expect(result.unmatchedPaths).toEqual(['Missing.mp3']);
    });

    it('matches a filename-only entry only when it has one candidate', () => {
        const result = matchM3uPathsToLocalSongs([
            'Unique.mp3',
            'Song.mp3',
        ], [
            createSong('one', 'Library/Album/Song.mp3'),
            createSong('two', 'Other/Album/Song.mp3'),
            createSong('three', 'Library/Album/Unique.mp3'),
        ]);

        expect(result.matchedSongIds).toEqual(['three']);
        expect(result.ambiguousPaths).toEqual(['Song.mp3']);
    });

    it('imports matched tracks in playlist order and reports skipped paths', async () => {
        const songs = [
            createSong('one', 'Library/A.mp3'),
            createSong('two', 'Library/B.mp3'),
        ];
        const created: LocalPlaylist = {
            id: 'playlist',
            name: 'Road Trip',
            songIds: ['two', 'one'],
            createdAt: 1,
            updatedAt: 1,
        };
        vi.mocked(createLocalPlaylist).mockResolvedValue(created);

        const result = await importLocalPlaylistFile(
            new File(['#EXTM3U\n#PLAYLIST:Road Trip\nB.mp3\nMissing.mp3\nA.mp3\n'], 'fallback.m3u8'),
            songs,
        );

        expect(createLocalPlaylist).toHaveBeenCalledWith('Road Trip', [songs[1], songs[0]]);
        expect(result.playlist).toBe(created);
        expect(result.unmatchedPaths).toEqual(['Missing.mp3']);
    });

    it('exports paths relative to a shared imported root', () => {
        const songs = [
            createSong('one', 'Library/Album/01.mp3', { title: 'First' }),
            createSong('two', 'Library/Album/02.mp3', { title: 'Second' }),
        ];
        const playlist: LocalPlaylist = {
            id: 'playlist',
            name: '精选',
            songIds: ['two', 'one'],
            createdAt: 1,
            updatedAt: 1,
        };

        const output = serializeLocalPlaylistToM3u8(playlist, songs);

        expect(output).toContain('#PLAYLIST:精选\r\n');
        expect(output).toContain('#EXTINF:215,Artist - Second\r\nAlbum/02.mp3\r\n');
        expect(output.indexOf('Album/02.mp3')).toBeLessThan(output.indexOf('Album/01.mp3'));
        expect(output).not.toContain('Library/Album');
    });

    it('keeps imported root names when a playlist spans multiple roots', () => {
        const songs = [
            createSong('one', 'LibraryA/Album/01.mp3'),
            createSong('two', 'LibraryB/Album/02.mp3'),
        ];
        const playlist: LocalPlaylist = {
            id: 'playlist',
            name: 'Mixed roots',
            songIds: ['one', 'two'],
            createdAt: 1,
            updatedAt: 1,
        };

        const output = serializeLocalPlaylistToM3u8(playlist, songs);

        expect(output).toContain('LibraryA/Album/01.mp3');
        expect(output).toContain('LibraryB/Album/02.mp3');
    });
});

describe('Folia playlist v1 local references', () => {
    const sheet: LocalPlaylist = { id: 'private-playlist', name: 'Orchard', songIds: ['first-id', 'second-id', 'missing'], createdAt: 10, updatedAt: 20 };
    const songs = [
        createSong('first-id', 'Files-first/one.mp3', { title: 'One', fileSize: 123, copiedAudioDigest: 'private-fingerprint' }),
        createSong('second-id', 'Files-first/two.mp3', { title: 'Two' }),
    ];
    const asFile = (data: unknown) => new File([JSON.stringify(data)], 'sample.json');
    const fromEntry = (local: object) => ({ source: 'local', song: { name: 'Test' }, local });
    const documentOf = (entries: unknown[]) => ({ format: 'folia-playlist', version: 1, playlist: { name: 'Orchard', entries } });

    beforeEach(() => { vi.clearAllMocks(); });

    it('round trips only whitelisted metadata and file hints, never device ids, URLs, handles or digests', async () => {
        const text = serializeLocalFoliaPlaylist(sheet, songs);
        expect(text).not.toMatch(/first-id|second-id|private-|fileHandle|blob:|coverUrl/);
        const data = JSON.parse(text);
        expect(data).toMatchObject({ format: 'folia-playlist', version: 1 });
        expect(data.playlist.entries).toHaveLength(2);
        const moved = songs.map(song => ({ ...song, id: 'new-' + song.id, filePath: 'Disk/' + song.fileName }));
        const plan = await previewLocalPlaylistFile(new File(['\ufeff' + text], 'playlist.m3u8'), moved);
        expect(plan.matchedSongIds).toEqual(['new-first-id', 'new-second-id']);
        expect(createLocalPlaylist).not.toHaveBeenCalled();
        expect(addSongsToLocalPlaylist).not.toHaveBeenCalled();
        await saveLocalPlaylistPreview(plan, moved, sheet.id);
        expect(addSongsToLocalPlaylist).toHaveBeenCalledWith(sheet.id, moved);
        expect(createLocalPlaylist).not.toHaveBeenCalled();
    });

    it('uses the closest unambiguous evidence and accepts a renamed root with a subdirectory', async () => {
        const plan = await previewLocalPlaylistFile(asFile(documentOf([
            fromEntry({ path: 'Other\\B\\TWO.mp3' }),
            fromEntry({ fileName: 'one.mp3', fileSize: 123, durationMs: 215800 }),
            fromEntry({ path: 'Files-first/one.mp3' }),
            fromEntry({ fileName: 'one.mp3' }),
            fromEntry({ path: 'Files-first/one.mp3', fileSize: 999, durationMs: 2000 }),
        ])), [songs[0], createSong('same-name', 'Disk/one.mp3', { fileSize: 123, duration: 9000 }), createSong('nested', 'Disk/B/two.mp3')]);
        expect(plan.matchedSongIds).toEqual(['nested', 'first-id']);
        expect(plan.ambiguousPaths).toHaveLength(2);
    });

    it('counts malformed and non-local songs, omits external data and rejects stale IDs before saving', async () => {
        const data = documentOf([null, { source: 'online', song: { url: 'https://example.invalid/' } }, { source: 'navidrome' },
            fromEntry({ fileName: 'one.mp3', fileSize: 123 }), fromEntry({ fileName: 'two.mp3' })]);
        data.playlist.name = 'A\u202eB\nC';
        const plan = await previewLocalPlaylistFile(asFile(data), songs);
        expect(plan).toMatchObject({ name: 'ABC', skippedSources: 3, matchedSongIds: ['first-id'], unmatchedPaths: ['Test'] });
        expect(JSON.stringify(plan)).not.toContain('example.invalid');
        await expect(saveLocalPlaylistPreview(plan, [])).rejects.toThrow('library-changed');
        expect(createLocalPlaylist).not.toHaveBeenCalled();
    });

    it('rejects invalid headers, unsupported versions and over-limit files without writing', async () => {
        for (const obj of [{}, { ...documentOf([]), version: 2 }, documentOf(Array(20001).fill(null))]) {
            await expect(importLocalPlaylistFile(asFile(obj), songs)).rejects.toThrow();
        }
        const text = vi.fn();
        await expect(previewLocalPlaylistFile({ size: 32 * 1024 * 1024 + 1, text } as unknown as File, songs)).rejects.toThrow('too-large');
        expect(text).not.toHaveBeenCalled();
        expect(createLocalPlaylist).not.toHaveBeenCalled();
    });
});
