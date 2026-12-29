import type { LocalPlaylist, LocalSong } from '../types';
import { createSafeObjectUrl } from '../utils/blobGuards';
import { sanitizeDownloadFileName } from '../utils/downloadFileName';
import { normalizeM3uPath } from './localPlaylistPath';
import { MAX_PLAYLIST_BYTES, MAX_PLAYLIST_ENTRIES, readLocalFoliaPlaylist, serializeLocalFoliaPlaylist, cleanPlaylistLabel } from './localFoliaPlaylist';
import { addSongsToLocalPlaylist, createLocalPlaylist } from './localPlaylistService';

// src/services/localPlaylistFileService.ts
// Both formats reference existing library songs. Previewing a file never writes to the database.
export { normalizeM3uPath };
export { serializeLocalFoliaPlaylist };

export interface ParsedM3uPlaylist {
    name?: string;
    paths: string[];
}

export interface LocalPlaylistImportResult {
    playlist: LocalPlaylist | null;
    matchedSongIds: string[];
    unmatchedPaths: string[];
    ambiguousPaths: string[];
}

const M3U_COMMENT_PREFIX = '#';
const M3U_PLAYLIST_NAME_PREFIX = '#PLAYLIST:';

const sanitizeM3uText = (value: string): string => value.replace(/[\r\n]+/g, ' ').trim();

export const parseM3uPlaylist = (text: string): ParsedM3uPlaylist => {
    let name: string | undefined;
    const paths: string[] = [];

    text.replace(/^\uFEFF/, '').split(/\r?\n/).forEach(rawLine => {
        const line = rawLine.trim();
        if (!line) return;
        if (line.toUpperCase().startsWith(M3U_PLAYLIST_NAME_PREFIX)) {
            const candidate = line.slice(M3U_PLAYLIST_NAME_PREFIX.length).trim();
            if (candidate) name = candidate;
            return;
        }
        if (!line.startsWith(M3U_COMMENT_PREFIX)) {
            paths.push(line);
        }
    });

    return { name, paths };
};

const getPathWithoutImportedRoot = (path: string): string => {
    const separatorIndex = path.indexOf('/');
    return separatorIndex >= 0 ? path.slice(separatorIndex + 1) : path;
};

const addCandidate = (map: Map<string, LocalSong[]>, path: string, song: LocalSong): void => {
    const key = path.toLocaleLowerCase();
    const current = map.get(key) || [];
    if (!current.some(candidate => candidate.id === song.id)) {
        map.set(key, [...current, song]);
    }
};

export const matchM3uPathsToLocalSongs = (
    paths: string[],
    localSongs: LocalSong[],
): Omit<LocalPlaylistImportResult, 'playlist'> => {
    const exactCandidates = new Map<string, LocalSong[]>();
    const normalizedSongs = localSongs.flatMap(song => {
        const fullPath = normalizeM3uPath(song.filePath);
        if (!fullPath) return [];
        const relativePath = getPathWithoutImportedRoot(fullPath);
        addCandidate(exactCandidates, fullPath, song);
        addCandidate(exactCandidates, relativePath, song);
        addCandidate(exactCandidates, fullPath.split('/').pop() || fullPath, song);
        return [{ song, fullPath, relativePath }];
    });
    const matchedSongIds: string[] = [];
    const matchedSongIdSet = new Set<string>();
    const unmatchedPaths: string[] = [];
    const ambiguousPaths: string[] = [];

    paths.forEach(rawPath => {
        const path = normalizeM3uPath(rawPath);
        if (!path) {
            unmatchedPaths.push(rawPath);
            return;
        }

        let candidates = exactCandidates.get(path.toLocaleLowerCase()) || [];
        if (candidates.length === 0 && path.includes('/')) {
            const foldedPath = path.toLocaleLowerCase();
            candidates = normalizedSongs
                .filter(({ fullPath, relativePath }) => {
                    const foldedFullPath = fullPath.toLocaleLowerCase();
                    const foldedRelativePath = relativePath.toLocaleLowerCase();
                    return foldedFullPath.endsWith(`/${foldedPath}`)
                        || foldedPath.endsWith(`/${foldedFullPath}`)
                        || foldedPath.endsWith(`/${foldedRelativePath}`);
                })
                .map(({ song }) => song);
        }

        const uniqueCandidates = Array.from(new Map(candidates.map(song => [song.id, song])).values());
        if (uniqueCandidates.length === 0) {
            unmatchedPaths.push(rawPath);
            return;
        }
        if (uniqueCandidates.length > 1) {
            ambiguousPaths.push(rawPath);
            return;
        }

        const songId = uniqueCandidates[0].id;
        if (!matchedSongIdSet.has(songId)) {
            matchedSongIdSet.add(songId);
            matchedSongIds.push(songId);
        }
    });

    return { matchedSongIds, unmatchedPaths, ambiguousPaths };
};

export interface LocalPlaylistPreview extends Omit<LocalPlaylistImportResult, 'playlist'> {
    name: string;
    favorite: boolean;
    skippedSources: number;
}

export const previewLocalPlaylistFile = async (file: File, localSongs: LocalSong[]): Promise<LocalPlaylistPreview> => {
    if (file.size > MAX_PLAYLIST_BYTES) throw new RangeError('playlist-too-large');
    const text = (await file.text()).trim();
    const fallback = cleanPlaylistLabel(file.name.replace(/\.(m3u8?|(?:folia-playlist\.)?json)$/i, ''), 300) || 'Imported Playlist';
    // An M3U path can begin with a literal brace.
    if (text.startsWith('{') && !text.split(/\r?\n/).every(line => /\.[a-z0-9]{2,5}$/i.test(line.trim()))) {
        return readLocalFoliaPlaylist(text, localSongs, fallback);
    }
    const parsed = parseM3uPlaylist(text);
    if (parsed.paths.length > MAX_PLAYLIST_ENTRIES) throw new RangeError('playlist-too-large');
    return {
        name: cleanPlaylistLabel(parsed.name, 300) || fallback,
        favorite: false,
        skippedSources: 0,
        ...matchM3uPathsToLocalSongs(parsed.paths, localSongs),
    };
};

export const saveLocalPlaylistPreview = async (
    preview: LocalPlaylistPreview,
    localSongs: LocalSong[],
    mergeInto?: string,
): Promise<LocalPlaylistImportResult> => {
    const { matchedSongIds, unmatchedPaths, ambiguousPaths } = preview;
    const songsById = new Map(localSongs.map(song => [song.id, song]));
    const matchedSongs = matchedSongIds.map(id => songsById.get(id)).filter((song): song is LocalSong => Boolean(song));
    if (matchedSongs.length !== matchedSongIds.length) throw new Error('playlist-library-changed');
    const playlist = !matchedSongs.length ? null : mergeInto
        ? await addSongsToLocalPlaylist(mergeInto, matchedSongs)
        : await createLocalPlaylist(preview.name, matchedSongs);
    return { playlist, matchedSongIds, unmatchedPaths, ambiguousPaths };
};

export const importLocalPlaylistFile = async (file: File, localSongs: LocalSong[]): Promise<LocalPlaylistImportResult> =>
    saveLocalPlaylistPreview(await previewLocalPlaylistFile(file, localSongs), localSongs);

const getExportPath = (song: LocalSong, sharedRoot: string | null): string => {
    const path = normalizeM3uPath(song.filePath) || song.filePath.replace(/\\/g, '/');
    return sharedRoot && path.startsWith(`${sharedRoot}/`)
        ? path.slice(sharedRoot.length + 1)
        : path;
};

export const serializeLocalPlaylistToM3u8 = (
    playlist: LocalPlaylist,
    localSongs: LocalSong[],
): string => {
    const songsById = new Map(localSongs.map(song => [song.id, song]));
    const songs = playlist.songIds
        .map(songId => songsById.get(songId))
        .filter((song): song is LocalSong => Boolean(song));
    const roots = new Set(songs.map(song => normalizeM3uPath(song.filePath)?.split('/')[0]).filter(Boolean));
    const sharedRoot = roots.size === 1 ? Array.from(roots)[0] || null : null;
    const lines = ['#EXTM3U', `#PLAYLIST:${sanitizeM3uText(playlist.name)}`];

    songs.forEach(song => {
        const onlineArtists = song.onlineMetadata?.artists.map(artist => artist.name).filter(Boolean) || [];
        const artists = onlineArtists.length > 0 ? onlineArtists : song.importedMetadata.artistNames;
        const displayName = sanitizeM3uText([artists.join(', '), song.title].filter(Boolean).join(' - '));
        lines.push(`#EXTINF:${Math.max(0, Math.round(song.duration / 1000))},${displayName}`);
        lines.push(getExportPath(song, sharedRoot));
    });

    return `${lines.join('\r\n')}\r\n`;
};

export const downloadLocalPlaylist = (playlist: LocalPlaylist, localSongs: LocalSong[], format: 'm3u8' | 'json'): void => {
    const json = format === 'json';
    const content = json ? serializeLocalFoliaPlaylist(playlist, localSongs) : serializeLocalPlaylistToM3u8(playlist, localSongs);
    const blob = new Blob([content], { type: json ? 'application/json;charset=utf-8' : 'application/vnd.apple.mpegurl;charset=utf-8' });
    const url = createSafeObjectUrl(blob);
    if (!url) throw new Error('Failed to create playlist download');

    const link = document.createElement('a');
    link.href = url;
    link.download = `${sanitizeDownloadFileName(playlist.name, 'playlist')}.${json ? 'folia-playlist.json' : 'm3u8'}`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
};

export const downloadLocalPlaylistM3u8 = (playlist: LocalPlaylist, localSongs: LocalSong[]): void =>
    downloadLocalPlaylist(playlist, localSongs, 'm3u8');
