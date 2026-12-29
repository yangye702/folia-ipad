import type { LocalSong } from '../types';
import { writeOpfsFile } from '../utils/writeOpfsFile';

// Imports Files-app selections into device-only OPFS for the existing directory scanner.
const IMPORTS_DIRECTORY = 'folia-file-imports';
const IMPORTED_ROOT_NAME = /^Files-[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

const AUDIO_FILE = /\.(mp3|flac|m4a|wav|ogg|opus|aac)$/i;
const isImportFile = (file: File) => AUDIO_FILE.test(file.name) || /\.(lrc|vtt|ttml|qrc|yrc|krc|png|jpe?g)$/i.test(file.name);

export const isCopiedLocalFilesRoot = (name: string) => IMPORTED_ROOT_NAME.test(name);

/**
 * Safari can reopen our origin-private import folder directly, even if the
 * FileSystemDirectoryHandle persisted in IndexedDB was not restored.
 * Only resolve Folia-created UUID roots; never scan arbitrary device files.
 */
export async function getCopiedLocalFilesDirectory(rootFolderName: string): Promise<FileSystemDirectoryHandle | null> {
    if (!isCopiedLocalFilesRoot(rootFolderName)) return null;
    if (typeof navigator === 'undefined' || typeof navigator.storage?.getDirectory !== 'function') return null;
    try {
        const root = await navigator.storage.getDirectory();
        const imports = await root.getDirectoryHandle(IMPORTS_DIRECTORY);
        return await imports.getDirectoryHandle(rootFolderName);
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

async function matchesSelection(directory: FileSystemDirectoryHandle, selected: Map<string, File>): Promise<boolean> {
    const handles: FileSystemFileHandle[] = [];
    for await (const entry of directory.values()) {
        if (entry.kind !== 'file' || !selected.has(entry.name)) return false;
        handles.push(entry);
    }
    if (handles.length !== selected.size) return false;
    for (const handle of handles) {
        if (!await sameContents(selected.get(handle.name)!, await handle.getFile())) return false;
    }
    return true;
}

// Only reuse a whole, indexed Files batch. A partial match could change which songs
// inherit a folder cover or which user-edited records a reimport refers to.
export async function findIdenticalLocalFiles(files: File[], songs: LocalSong[]): Promise<LocalSong[] | null> {
    const selected = files.filter(isImportFile);
    const byName = new Map(selected.map(file => [file.name, file]));
    const audioCount = selected.filter(file => AUDIO_FILE.test(file.name)).length;
    if (!audioCount || selected.length !== byName.size) return null;

    const groups = new Map<string, LocalSong[]>();
    for (const song of songs) {
        const root = song.folderName;
        if (!root || !isCopiedLocalFilesRoot(root)) continue;
        const group = groups.get(root) ?? [];
        group.push(song);
        groups.set(root, group);
    }
    for (const [root, group] of groups) {
        if (group.length !== audioCount || new Set(group.map(song => song.fileName)).size !== audioCount) continue;
        if (group.some(song =>
            song.filePath !== `${root}/${song.fileName}` || !song.fileSize || byName.get(song.fileName)?.size !== song.fileSize
        )) continue;
        const directory = await getCopiedLocalFilesDirectory(root);
        if (!directory) continue;
        try {
            if (await matchesSelection(directory, byName)) return group;
        } catch (error) {
            // An inaccessible copy is never a reason to skip the user's new import.
            console.warn('[LocalFiles] Could not verify existing import:', error);
        }
    }
    return null;
}

export async function copyLocalFiles(files: File[]): Promise<FileSystemDirectoryHandle | null> {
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
            // Check the closed copy, not the picker File. Probe its end without buffering the track.
            if (AUDIO_FILE.test(file.name)) {
                const copy = await handle.getFile();
                if (copy.size !== file.size || (await copy.slice(-1).arrayBuffer()).byteLength !== 1) {
                    throw new DOMException('Incomplete private audio copy', 'NotReadableError');
                }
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
