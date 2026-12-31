import type { LocalSong } from '../../types';
import { buildFoliaLocalMatchIndex, matchFoliaLocalSong, MAX_PLAYLIST_BYTES, MAX_PLAYLIST_ENTRIES } from '../../services/localFoliaPlaylist';
import { buildUnifiedLocalSong } from '../../services/playbackAdapters';
import { readSongNotesFileText, type SongNotesImport, type FoliaFileSong, type MusicNotesSong } from './songNotesFile';
import type { SongNotesImportSongInput } from './songNotesService';

// Restore notes only against the receiving library. A backup cannot supply a playable URL or a song object.
export const previewPortableNotes = (text: string, library: LocalSong[]) => {
    if (new Blob([text]).size > MAX_PLAYLIST_BYTES) throw new RangeError('notes-too-large');
    const read = readSongNotesFileText(text);
    if (read.kind === 'error') throw new Error(read.error);
    const data: SongNotesImport<FoliaFileSong | MusicNotesSong> = read.data;
    if (data.songs.length > MAX_PLAYLIST_ENTRIES) throw new RangeError('too-many-songs');
    const index = buildFoliaLocalMatchIndex(library);
    const byId = new Map(library.map(song => [song.id, song]));
    const songs: SongNotesImportSongInput[] = [];
    let skipped = data.invalidCount + data.mismatchedIdCount;
    for (const { song: hint, ...note } of data.songs) {
        const localSong = 'local' in hint ? matchFoliaLocalSong(hint.local, index)
            : hint.kind === 'local' ? byId.get(hint.songId) : null;
        if (!localSong) {
            skipped++;
            continue;
        }
        const song = buildUnifiedLocalSong({ localSong, matchedSong: null, coverUrl: null, preferOnlineMetadata: false });
        songs.push({ song, ...note });
    }
    return { tags: data.tags, songs, skipped };
};
