import type { LocalSong } from '../types';
import { writeOpfsFile } from '../utils/writeOpfsFile';

// Imports Files-app selections into device-only OPFS for the existing directory scanner.
const IMPORTS_DIRECTORY = 'folia-file-imports';
const IMPORTED_ROOT_NAME = /^Files-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const AUDIO_FILE = /\.(mp3|flac|m4a|wav|ogg|opus|aac)$/i;
const isImportFile = (file: File) => AUDIO_FILE.test(file.name) || /\.(lrc|vtt|ttml|qrc|yrc|krc|fia|png|jpe?g)$/i.test(file.name);

export const isCopiedLocalFilesRoot = (name: string) => IMPORTED_ROOT_NAME.test(name);

// A Files copy has no permission dialog to re-open. Offer the recovery appropriate to the index.
export function localAudioFailureKey(song: LocalSong, external: 'status.localFileAccessError' | 'status.localFileReauthorize') {
    const root = (song.filePath || song.folderName || '').split('/')[0];
    if (!isCopiedLocalFilesRoot(root)) return external;
    return song.copiedAudioDigest ? 'status.privateAudioUnavailable' : 'status.legacyPrivateAudioUnavailable';
}

/**
 * Safari can reopen our origin-private import folder directly, even if the
 * FileSystemDirectoryHandle persisted in IndexedDB was not restored.
 * Only resolve Folia-created UUID roots; never scan arbitrary device files.
 */
export async function getCopiedLocalFilesDirectory(rootFolderName: string): Promise<FileSystemDirectoryHandle | null> {
    const directory = await lookupPrivateDirectory(rootFolderName);
    return directory === 'missing' ? null : directory;
}

type PrivateDirectory = FileSystemDirectoryHandle | 'missing' | null;

// Only an explicit NotFoundError below an accessible OPFS root means a folder is missing.
// Read failures, permission errors and unrecognized names never trigger directory creation.
async function lookupPrivateDirectory(rootFolderName: string): Promise<PrivateDirectory> {
    if (!isCopiedLocalFilesRoot(rootFolderName)) return null;
    if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') return null;
    try {
        const root = await navigator.storage.getDirectory();
        try {
            const imports = await root.getDirectoryHandle(IMPORTS_DIRECTORY);
            return await imports.getDirectoryHandle(rootFolderName);
        } catch (error) {
            if ((error as DOMException).name === 'NotFoundError') return 'missing';
            throw error;
        }
    } catch (error) {
        console.warn('[LocalFiles] OPFS imported folder unavailable:', rootFolderName, error);
        return null;
    }
}

/**
 * Read an iPad Files import straight from its copied OPFS file, without
 * depending on a previously serialized FileSystemFileHandle in IndexedDB.
 * Reading (rather than a new import or scan) is safe on every playback.
 */
export async function readCopiedLocalAudio(rootFolderName: string, storedFilePath: string): Promise<File | null> {
    const root = await getCopiedLocalFilesDirectory(rootFolderName);
    if (!root) return null;
    const relativePath = storedFilePath.startsWith(`${rootFolderName}/`)
        ? storedFilePath.slice(rootFolderName.length + 1)
        : storedFilePath;
    const segments = relativePath.split('/').filter(Boolean);
    if (!segments.length || segments.some(x => x === '.' || x === '..')) return null;
    try {
        let directory = root;
        for (const segment of segments.slice(0, -1)) {
            directory = await directory.getDirectoryHandle(segment);
        }
        const handle = await directory.getFileHandle(segments[segments.length - 1]);
        const file = await handle.getFile();
        return file.size > 0 ? file : null;
    } catch (error) {
        console.warn('[LocalFiles] Could not reopen copied audio:', (error as Error)?.name ?? 'unknown');
        return null;
    }
}

export function pickLocalFiles(): Promise<File[]> {
    return new Promise((resolve, reject) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.multiple = true;
        // Do not filter to audio: users can select matching lyrics and folder artwork too.
        input.hidden = true;
        const finish = (files: File[]) => { input.remove(); resolve(files); };
        input.addEventListener('change', () => finish(Array.from(input.files ?? [])), { once: true });
        input.addEventListener('cancel', () => finish([]), { once: true });
        document.body.append(input);
        try { input.click(); } catch (error) { input.remove(); reject(error); }
    });
}

// Equal names and sizes only narrow the search. Compare every byte in bounded chunks,
// including artwork and lyrics, before reusing an existing import.
async function sameContents(source: File, copy: File): Promise<boolean> {
    if (source.size !== copy.size) return false;
    const chunkSize = 1024 * 1024;
    for (let start = 0; start < source.size; start += chunkSize) {
        const end = Math.min(source.size, start + chunkSize);
        const a = new Uint8Array(await source.slice(start, end).arrayBuffer());
        const b = new Uint8Array(await copy.slice(start, end).arrayBuffer());
        if (a.length !== end - start || b.length !== a.length) return false;
        for (let i = 0; i < a.length; i++) {
            if (a[i] !== b[i]) return false;
        }
    }
    return true;
}

// Store a local content identity for new private copies. Each block is read once from
// the closed OPFS file, so large tracks never need a full in-memory ArrayBuffer.
export async function copiedAudioDigest(file: File): Promise<string> {
    const block = 1024 * 1024;
    const parts = new Uint8Array(Math.ceil(file.size / block) * 32);
    for (let start = 0; start < file.size; start += block) {
        const end = Math.min(start + block, file.size);
        const data = await file.slice(start, end).arrayBuffer();
        if (data.byteLength !== end - start) throw new DOMException('Short read', 'NotReadableError');
        parts.set(new Uint8Array(await crypto.subtle.digest('SHA-256', data)), start / block * 32);
    }
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', parts));
    return 'blocks-v1:' + Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function matchesFile(directory: FileSystemDirectoryHandle, file: File): Promise<boolean> {
    const handle = await directory.getFileHandle(file.name);
    return sameContents(file, await handle.getFile());
}

// Only repair a missing entry when the selected bytes match the original recording.
// A concurrent import may already have put a file back. Never replace its data.
async function reuseAudio(directory: FileSystemDirectoryHandle, source: File, song: LocalSong, digest: () => Promise<string>): Promise<boolean> {
    let handle: FileSystemFileHandle;
    try {
        handle = await directory.getFileHandle(source.name);
    } catch (error) {
        if ((error as DOMException).name !== 'NotFoundError') throw error;
        if (!song.copiedAudioDigest || await digest() !== song.copiedAudioDigest) return false;
        const target = await directory.getFileHandle(source.name, { create: true });
        const current = await target.getFile();
        if (current.size) return sameContents(source, current);
        await writeOpfsFile(target, source);
        const copy = await target.getFile();
        if (copy.size !== source.size || await copiedAudioDigest(copy) !== song.copiedAudioDigest) {
            throw new DOMException('Could not restore private audio', 'NotReadableError');
        }
        return true;
    }
    return sameContents(source, await handle.getFile());
}

const audioBase = (name: string) => name.replace(AUDIO_FILE, '');
// Mirror getSidecarLyricBasePath in the directory scanner, including track.mp3.lrc and track.mp3.t.vtt.
const lyricBase = (name: string) => audioBase(name.replace(/\.t\.(lrc|vtt)$|\.(lrc|vtt|ttml|qrc|yrc|krc|fia)$/i, ''));

// Match only explicitly supplied sidecars. Omitting old lyrics or artwork on reselect
// keeps the existing edits. Changed sidecars create a separate version of that track.
export async function planLocalFilesImport(files: File[], songs: LocalSong[]) {
    const selected = files.filter(isImportFile);
    const audio = selected.filter(file => AUDIO_FILE.test(file.name));
    if (new Set(selected.map(file => file.name)).size !== selected.length) {
        throw new DOMException('Duplicate file name in selection', 'InvalidModificationError');
    }
    if (audio.some(file => !file.size)) throw new DOMException('Empty audio file', 'NotReadableError');
    const artwork = selected.filter(file => /^cover\.(png|jpe?g)$/i.test(file.name));
    const lyrics = new Map<string, File[]>();
    for (const file of selected) {
        if (AUDIO_FILE.test(file.name) || /\.(png|jpe?g)$/i.test(file.name)) continue;
        const key = lyricBase(file.name);
        lyrics.set(key, [...(lyrics.get(key) ?? []), file]);
    }
    const candidates = new Map<string, LocalSong[]>();
    for (const song of songs) {
        if (!song.folderName || !isCopiedLocalFilesRoot(song.folderName) ||
            song.filePath !== `${song.folderName}/${song.fileName}`) continue;
        const group = candidates.get(song.fileName) ?? [];
        group.push(song);
        candidates.set(song.fileName, group);
    }
    const roots = new Map<string, PrivateDirectory>();
    const coverMatches = new Map<string, boolean>();
    const reused: LocalSong[] = [];
    const pending = new Set<File>();
    for (const file of audio) {
        const sidecars = lyrics.get(audioBase(file.name)) ?? [];
        let fingerprint: Promise<string> | undefined;
        const digest = () => fingerprint ??= copiedAudioDigest(file);
        let match: LocalSong | undefined;
        for (const song of candidates.get(file.name) ?? []) {
            if (song.fileSize !== file.size) continue;
            const root = song.folderName!;
            if (!roots.has(root)) roots.set(root, await lookupPrivateDirectory(root));
            let directory = roots.get(root);
            if (!directory) continue;
            try {
                if (directory === 'missing') {
                    // An audio-only reselect can restore the indexed UUID path without a scan.
                    // If sidecars were selected, their old contents cannot be compared.
                    if (sidecars.length || artwork.length || !song.copiedAudioDigest ||
                        await digest() !== song.copiedAudioDigest) continue;
                    const storage = await navigator.storage.getDirectory();
                    const imports = await storage.getDirectoryHandle(IMPORTS_DIRECTORY, { create: true });
                    directory = await imports.getDirectoryHandle(root, { create: true });
                    roots.set(root, directory);
                }
                const current = directory;
                if (!coverMatches.has(root)) {
                    const matches = await Promise.all(artwork.map(cover => matchesFile(current, cover)));
                    coverMatches.set(root, matches.every(Boolean));
                }
                if (!coverMatches.get(root)) continue;
                const matches = await Promise.all(sidecars.map(sidecar => matchesFile(current, sidecar)));
                if (matches.every(Boolean) && await reuseAudio(current, file, song, digest)) {
                    match = song;
                    break;
                }
            } catch (error) {
                if ((error as Error).name === 'QuotaExceededError') throw error;
                // An inaccessible copy is never a reason to skip the user's new import.
                console.warn('[LocalFiles] Could not verify existing import:', (error as Error).name);
            }
        }
        if (match) reused.push(match);
        else {
            pending.add(file);
            sidecars.forEach(sidecar => pending.add(sidecar));
            artwork.forEach(cover => pending.add(cover));
        }
    }
    return { reused, pending: [...pending] };
}

export async function copyLocalFiles(files: File[], digests?: Map<string, string>): Promise<FileSystemDirectoryHandle | null> {
    const selected = files.filter(isImportFile);
    const audio = selected.filter(file => AUDIO_FILE.test(file.name));
    if (!audio.length) return null;
    if (audio.some(file => !file.size)) throw new DOMException('Empty audio file', 'NotReadableError');
    const names = new Set<string>();
    for (const file of selected) {
        if (names.has(file.name)) throw new Error(`Duplicate selected file name: ${file.name}`);
        names.add(file.name);
    }
    const root = await navigator.storage.getDirectory();
    const imports = await root.getDirectoryHandle(IMPORTS_DIRECTORY, { create: true });
    const name = `Files-${crypto.randomUUID()}`;
    const directory = await imports.getDirectoryHandle(name, { create: true });
    try {
        for (const file of selected) {
            const handle = await directory.getFileHandle(file.name, { create: true });
            await writeOpfsFile(handle, file);
            // Validate the closed copy before exposing it to the directory scanner.
            if (AUDIO_FILE.test(file.name)) {
                const copy = await handle.getFile();
                if (copy.size !== file.size) {
                    throw new DOMException('Incomplete private audio copy', 'NotReadableError');
                }
                const digest = await copiedAudioDigest(copy);
                if (digest !== await copiedAudioDigest(file)) {
                    throw new DOMException('Private audio differs from its source', 'NotReadableError');
                }
                digests?.set(file.name, digest);
            }
        }
        // A browser may decline persistence; normal quota/eviction rules still apply.
        await navigator.storage.persist?.().catch(() => false);
        return directory;
    } catch (error) {
        await imports.removeEntry(name, { recursive: true });
        throw error;
    }
}

export async function removeLocalFilesCopy(handle: FileSystemDirectoryHandle): Promise<void> {
    if (!handle.name.startsWith('Files-')) return;
    const root = await navigator.storage.getDirectory();
    let imports: FileSystemDirectoryHandle;
    try { imports = await root.getDirectoryHandle(IMPORTS_DIRECTORY); }
    catch (error) {
        if ((error as DOMException).name === 'NotFoundError') return;
        throw error;
    }
    const relative = await imports.resolve(handle);
    // Never remove an external directory or anything outside our own direct children.
    if (relative?.length === 1) await imports.removeEntry(relative[0], { recursive: true });
}
