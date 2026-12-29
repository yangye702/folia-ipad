import type { LocalSong, LocalPlaylist } from '../types';
import type { LocalPlaylistPreview } from './localPlaylistFileService';
import { normalizeM3uPath } from './localPlaylistPath';

// Local v1 subset adapted from chthollyphile/folia-major v0.8.6 foliaPlaylistFile.ts.
// Only the hint and the display name are read. Untrusted sources, URLs, playback
// identifiers and provider data never reach the library, a request or a download.
export const MAX_PLAYLIST_BYTES = 32 * 1024 * 1024;
export const MAX_PLAYLIST_ENTRIES = 20_000;
const MAX_DURATION_MS = 7 * 24 * 3600 * 1000;

export interface FoliaFileLocalHint {
    path?: string;
    fileName?: string;
    fileSize?: number;
    durationMs?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);
const finite = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
export const cleanPlaylistLabel = (value: unknown, length: number) =>
    typeof value === 'string' ? value.replace(/[\p{Cc}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '').trim().slice(0, length) : '';

const localHintOf = (song: LocalSong): FoliaFileLocalHint => {
    const path = normalizeM3uPath(song.filePath) ?? undefined;
    return {
        ...(path ? { path: path.slice(0, 1024) } : {}),
        ...(song.fileName ? { fileName: song.fileName.slice(0, 512) } : {}),
        ...(Number.isFinite(song.fileSize) && song.fileSize > 0 ? { fileSize: song.fileSize } : {}),
        ...(Number.isFinite(song.duration) && song.duration > 0 ? { durationMs: Math.round(song.duration) } : {}),
    };
};

export const localHintFrom = (value: unknown): FoliaFileLocalHint | null => {
    if (!isRecord(value)) return null;
    const path = typeof value.path === 'string' ? normalizeM3uPath(value.path.slice(0, 1024)) : null;
    const fileName = cleanPlaylistLabel(value.fileName, 512);
    const fileSize = finite(value.fileSize);
    const durationMs = finite(value.durationMs);
    if (!path && !fileName) return null;
    return {
        ...(path ? { path } : {}),
        ...(fileName ? { fileName } : {}),
        ...(fileSize !== undefined && fileSize > 0 ? { fileSize } : {}),
        ...(durationMs !== undefined && durationMs > 0 && durationMs <= MAX_DURATION_MS ? { durationMs } : {}),
    };
};

export interface FoliaLocalMatchIndex {
    byPath: Map<string, LocalSong[]>;
    byRelativePath: Map<string, LocalSong[]>;
    byFileName: Map<string, LocalSong[]>;
}

const push = (map: Map<string, LocalSong[]>, key: string, song: LocalSong) => {
    const list = map.get(key);
    if (list) list.push(song);
    else map.set(key, [song]);
};
const withoutRoot = (path: string): string => {
    const at = path.indexOf('/');
    return at >= 0 ? path.slice(at + 1) : path;
};

export const buildFoliaLocalMatchIndex = (localSongs: readonly LocalSong[]): FoliaLocalMatchIndex => {
    const index: FoliaLocalMatchIndex = { byPath: new Map(), byRelativePath: new Map(), byFileName: new Map() };
    for (const song of localSongs) {
        const path = normalizeM3uPath(song.filePath)?.toLocaleLowerCase();
        if (path) {
            push(index.byPath, path, song);
            push(index.byRelativePath, withoutRoot(path), song);
        }
        const fileName = (song.fileName || path?.split('/').pop() || '').toLocaleLowerCase();
        if (fileName) push(index.byFileName, fileName, song);
    }
    return index;
};

/** 时长差在这以内算同一个文件（不同的解码器量出来的时长会差一点）。 */
const DURATION_TOLERANCE_MS = 1500;

// 候选里只剩一首才算认出来。路径对上的（requireEvidence 为 false）只有一首就认——除非线索里大小和时长都有、
// 而这一首两样都对不上（同一个路径上放的是另一个文件）；不止一首、或只是文件名对上时，
// 要文件大小或时长作证：两样都对得上的优先，否则对得上其中一样的，唯一才认。
const single = (candidates: readonly LocalSong[] | undefined, hint: FoliaFileLocalHint, requireEvidence: boolean): LocalSong | null => {
    if (!candidates || candidates.length === 0) return null;
    const sizeOk = (song: LocalSong) => hint.fileSize !== undefined && song.fileSize === hint.fileSize;
    const durationOk = (song: LocalSong) => hint.durationMs !== undefined && Math.abs(song.duration - hint.durationMs) <= DURATION_TOLERANCE_MS;
    if (candidates.length === 1 && !requireEvidence) {
        const contradicted = hint.fileSize !== undefined && hint.durationMs !== undefined && !sizeOk(candidates[0]) && !durationOk(candidates[0]);
        return contradicted ? null : candidates[0];
    }
    const both = candidates.filter(song => sizeOk(song) && durationOk(song));
    if (both.length > 0) return both.length === 1 ? both[0] : null;
    const either = candidates.filter(song => sizeOk(song) || durationOk(song));
    return either.length === 1 ? either[0] : null;
};

/**
 * 文件里的一条本地歌在这台机器的曲库里是哪一首；认不出来回 null。按顺序：
 * 1. 整条路径一样（不分大小写）；2. 去掉最前面那个导入文件夹的名字后一样（文件夹换了名字、换了位置）——
 * 去掉以后只剩文件名的（文件就在导入的文件夹底下）等于只比了文件名，照第 3 步要证据；
 * 3. 文件名一样，并且文件大小或时长对得上。每一步只在剩下唯一一首时才认。不按歌名、歌手找。
 */
export const matchFoliaLocalSong = (hint: FoliaFileLocalHint, index: FoliaLocalMatchIndex): LocalSong | null => {
    const path = hint.path?.toLocaleLowerCase();
    if (path) {
        const exact = single(index.byPath.get(path), hint, false);
        if (exact) return exact;
        const rest = withoutRoot(path);
        const relative = single(index.byRelativePath.get(rest), hint, !rest.includes('/'))
            ?? single(index.byRelativePath.get(path), hint, !path.includes('/'));
        if (relative) return relative;
    }
    const fileName = (hint.fileName || path?.split('/').pop() || '').toLocaleLowerCase();
    return fileName ? single(index.byFileName.get(fileName), hint, true) : null;
};

export const readLocalFoliaPlaylist = (text: string, songs: LocalSong[], fallback: string): LocalPlaylistPreview => {
    const data: unknown = JSON.parse(text);
    if (!isRecord(data) || data.format !== 'folia-playlist' || data.version !== 1) throw new Error('unsupported-playlist');
    const sheet = data.playlist;
    if (!isRecord(sheet) || !Array.isArray(sheet.entries)) throw new Error('invalid-playlist');
    if (sheet.entries.length > MAX_PLAYLIST_ENTRIES) throw new RangeError('playlist-too-large');
    const index = buildFoliaLocalMatchIndex(songs);
    const ids = new Set<string>();
    const unmatchedPaths: string[] = [];
    const ambiguousPaths: string[] = [];
    let skippedSources = 0;
    for (const entry of sheet.entries) {
        if (!isRecord(entry) || entry.source !== 'local' || !isRecord(entry.song)) {
            skippedSources++;
            continue;
        }
        const hint = localHintFrom(entry.local);
        const match = hint && matchFoliaLocalSong(hint, index);
        if (match) {
            ids.add(match.id);
            continue;
        }
        const name = hint?.fileName || hint?.path?.split('/').pop() || '';
        const list = (index.byFileName.get(name.toLocaleLowerCase())?.length ?? 0) > 1 ? ambiguousPaths : unmatchedPaths;
        list.push(cleanPlaylistLabel(entry.song.name, 500) || name);
    }
    return {
        name: cleanPlaylistLabel(sheet.name, 300) || fallback, favorite: sheet.favorite === true,
        matchedSongIds: [...ids], unmatchedPaths, ambiguousPaths, skippedSources,
    };
};

/** The playlist and note backups share one whitelist, with no handles or service URLs. */
export const writeLocalFoliaSong = (song: LocalSong) => {
    const local = localHintOf(song);
    return {
        source: 'local',
        local,
        song: {
            name: cleanPlaylistLabel(song.title, 500),
            artists: song.importedMetadata.artistNames.slice(0, 64).map(name => ({ id: 0, name: cleanPlaylistLabel(name, 300) })),
            album: { id: 0, name: cleanPlaylistLabel(song.importedMetadata.albumName, 500) },
            durationMs: local.durationMs ?? 0,
        },
    };
};

export const serializeLocalFoliaPlaylist = (playlist: LocalPlaylist, songs: LocalSong[]): string => {
    const byId = new Map(songs.map(song => [song.id, song]));
    const entries = [...new Set(playlist.songIds)].flatMap(id => {
        const song = byId.get(id);
        if (!song) return [];
        return [{ ...writeLocalFoliaSong(song), addedAt: song.addedAt }];
    });
    if (entries.length > MAX_PLAYLIST_ENTRIES) throw new RangeError('playlist-too-large');
    const text = JSON.stringify({
        format: 'folia-playlist', version: 1, exportedAt: Date.now(),
        playlist: {
            name: cleanPlaylistLabel(playlist.name, 300), createdAt: playlist.createdAt,
            ...(playlist.isFavorite ? { favorite: true } : {}), entries,
        },
    });
    if (new Blob([text]).size > MAX_PLAYLIST_BYTES) throw new RangeError('playlist-too-large');
    return text;
};
