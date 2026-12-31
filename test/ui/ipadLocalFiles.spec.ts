import { expect, test } from '@playwright/test';
import path from 'node:path';
import { waitForAppMounted } from '../helpers/appState';
import { installBaseState, mockNeteaseApi, openApp } from './helpers/appFixtures';

// Real MP3 bytes, OPFS and IndexedDB; only online services are mocked.
test('Files fallback imports two MP3s, retains them after reload and plays both with lyrics', async ({ page }) => {
    test.setTimeout(180_000);
    page.setDefaultTimeout(15_000);
    await installBaseState(page, { neteaseMode: 'guest' });
    await page.addInitScript(() => {
        delete (window as any).electron;
        // Exercise older Safari's worker-only OPFS writer in a real browser.
        Object.defineProperty(FileSystemFileHandle.prototype, 'createWritable', { configurable: true, value: undefined });
        delete (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker;
        localStorage.setItem('playback_entry_view', 'player');
        localStorage.setItem('playback_entry_view_chosen', 'true');
        localStorage.setItem('local_lyrics_priority', 'local');
        (window as any).__appModule = (name: string) => import(/* @vite-ignore */ name);
    });
    await mockNeteaseApi(page, 'guest');
    await openApp(page);
    await page.getByRole('button', { name: 'Folder', exact: true }).last().click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: 'Import Folder', exact: true }).last().click();
    await (await chooser).setFiles(['one.mp3', 'two.mp3', 'one.lrc', 'two.lrc', 'cover.png'].map(name => path.resolve('test/fixtures/ipad-local', name)));
    const songs = () => page.evaluate(async () => (await (window as any).__appModule('/src/services/db.ts')).getLocalSongs());
    await expect.poll(async () => (await songs()).filter((song: any) => song.hasLocalLyrics && song.duration > 0 && song.localCoverAssetId).length).toBe(2);
    await page.reload();
    await waitForAppMounted(page);
    await page.getByRole('button', { name: 'Folder', exact: true }).last().click();
    await expect(page.getByText('All Songs').first()).toBeVisible();
    await page.getByRole('heading', { name: 'All Songs' }).first().click();
    const cards = page.locator('[data-library-renderer="grid"] [data-grid-card-play="play"]');
    await expect(cards).toHaveCount(2);

    // Reproduce Safari restoring IndexedDB songs but not its serialized
    // FileSystemDirectoryHandle. OPFS audio copies must still be playable.
    await page.evaluate(async () => {
        const db = await (window as any).__appModule('/src/services/db.ts');
        const { appDatabase } = await (window as any).__appModule('/src/services/appDatabase.ts');
        await db.removeFromCache('local_dir_handles');
        await appDatabase.local_music.toCollection().modify((song: any) => {
            delete song.fileHandle;
        });
    });
    await page.reload();
    await waitForAppMounted(page);
    await page.getByRole('button', { name: 'Folder', exact: true }).last().click();
    await page.getByRole('heading', { name: 'All Songs' }).first().click();
    const restoredCards = page.locator('[data-library-renderer="grid"] [data-grid-card-play="play"]');
    await expect(restoredCards).toHaveCount(2);
    await restoredCards.first().dispatchEvent('click');
    const snapshot = () => page.evaluate(async () => {
        const state = (await (window as any).__appModule('/src/stores/usePlaybackStore.ts')).usePlaybackStore.getState();
        return { title: state.currentSong?.name, lines: state.lyrics?.lines.map((line: any) => line.fullText), playing: [...document.querySelectorAll('audio')].some(audio => !audio.paused && audio.currentTime > 0.1) };
    });
    await expect.poll(async () => (await snapshot()).playing).toBe(true);
    const first = await snapshot();
    expect(first.lines?.join(' ')).toContain('local lyric');
    await expect(page.getByText(/First local lyric|Second local lyric|track keeps playing/).first()).toBeVisible();
    // The existing next-track shortcut exercises the application's queue/source switching.
    await page.keyboard.press('Control+ArrowRight');
    const nextTitle = first.title === 'iPad Track One' ? 'iPad Track Two' : 'iPad Track One';
    await expect.poll(async () => (await snapshot()).title).toBe(nextTitle);
    await expect.poll(async () => (await snapshot()).playing).toBe(true);
    expect((await snapshot()).lines?.join(' ')).toContain('local lyric');
    await expect(page.getByText(/First local lyric|Second local lyric|track keeps playing/).first()).toBeVisible();
});

test('selecting the identical Files batch again reuses private bytes and song IDs without directory handles', async ({ page }) => {
    test.setTimeout(180_000);
    await installBaseState(page, { neteaseMode: 'guest' });
    await page.addInitScript(() => {
        delete (window as any).electron;
        delete (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker;
        (window as any).__appModule = (name: string) => import(/* @vite-ignore */ name);
    });
    await mockNeteaseApi(page, 'guest');
    await openApp(page);

    const select = async (names: string[]) => {
        const chooser = page.waitForEvent('filechooser');
        const result = page.evaluate(async () => {
            const service = await (window as any).__appModule('/src/services/localMusicService.ts');
            return (await service.importFolder()).map((song: { id: string }) => song.id).sort();
        });
        await (await chooser).setFiles(names.map(name => path.resolve('test/fixtures/ipad-local', name)));
        return result;
    };
    const files = ['one.mp3', 'two.mp3', 'one.lrc', 'two.lrc', 'cover.png'];
    const ids = await select(files);
    expect(ids).toHaveLength(2);
    const records = () => page.evaluate(async () => {
        const db = await (window as any).__appModule('/src/services/db.ts');
        return (await db.getLocalSongs()).map(({ id, filePath, localCoverAssetId, localLyricsContent, duration }: any) =>
            ({ id, filePath, localCoverAssetId, localLyricsContent, duration }));
    });
    await expect.poll(async () => (await records()).filter((s: any) => s.duration > 0 && s.localCoverAssetId && s.localLyricsContent).length).toBe(2);
    const before = await records();
    const playlist = await page.evaluate(async () => {
        const db = await (window as any).__appModule('/src/services/db.ts');
        const playlists = await (window as any).__appModule('/src/services/localPlaylistService.ts');
        await db.removeFromCache('local_dir_handles');
        return playlists.createLocalPlaylist('USB', await db.getLocalSongs());
    });
    await page.reload();
    await waitForAppMounted(page);
    const repeated = await select([...files].reverse());
    const roots = await page.evaluate(async () => {
        const imports = await (await navigator.storage.getDirectory()).getDirectoryHandle('folia-file-imports');
        const names = [];
        for await (const name of imports.keys()) names.push(name);
        return names;
    });
    expect(roots).toEqual([before[0].filePath.split('/')[0]]);
    expect(repeated).toEqual(ids);
    expect(await records()).toEqual(before);
    const restored = await page.evaluate(async () => {
        const playlists = await (window as any).__appModule('/src/services/localPlaylistService.ts');
        return (await playlists.getLocalPlaylists()).find((list: { name: string }) => list.name === 'USB');
    });
    expect(restored).toMatchObject({ id: playlist.id, songIds: playlist.songIds });

    // Simulate loss of a single OPFS file in this isolated synthetic library, then
    // reselect just that original file. Its record and playlist must survive.
    const missing = await page.evaluate(async () => {
        const db = await (window as any).__appModule('/src/services/db.ts');
        const service = await (window as any).__appModule('/src/services/localMusicService.ts');
        const song = (await db.getLocalSongs()).find((item: any) => item.fileName === 'one.mp3');
        const imports = await (await navigator.storage.getDirectory()).getDirectoryHandle('folia-file-imports');
        const directory = await imports.getDirectoryHandle(song.folderName);
        await directory.removeEntry(song.fileName);
        const url = await service.getAudioFromLocalSong(song);
        return { id: song.id, url, hasIdentity: Boolean(song.copiedAudioDigest) };
    });
    expect(missing.hasIdentity).toBe(true);
    expect(missing.url).toBeNull();
    expect(await select(['one.mp3'])).toEqual([missing.id]);
    expect(await records()).toEqual(before);
    const repaired = await page.evaluate(async () => {
        const db = await (window as any).__appModule('/src/services/db.ts');
        const service = await (window as any).__appModule('/src/services/localMusicService.ts');
        const playlists = await (window as any).__appModule('/src/services/localPlaylistService.ts');
        const song = (await db.getLocalSongs()).find((item: any) => item.fileName === 'one.mp3');
        const url = await service.getAudioFromLocalSong(song);
        const response = await fetch(url);
        const bytes = await response.arrayBuffer();
        URL.revokeObjectURL(url);
        const saved = (await playlists.getLocalPlaylists()).find((list: any) => list.name === 'USB');
        return { complete: bytes.byteLength === song.fileSize && bytes.byteLength > 0, ids: saved.songIds };
    });
    expect(repaired).toEqual({ complete: true, ids: playlist.songIds });

    // Simulate a lost private directory in this new browser context. Only restore selected,
    // verified recordings. Partial recovery must not remove the other track or its lyrics.
    await page.evaluate(async root => {
        const imports = await (await navigator.storage.getDirectory()).getDirectoryHandle('folia-file-imports');
        await imports.removeEntry(root, { recursive: true });
    }, roots[0]);
    expect(await select(['one.mp3'])).toEqual([missing.id]);
    expect(await records()).toEqual(before);
    expect(await select(['two.mp3'])).toEqual(ids.filter((id: string) => id !== missing.id));
    await page.reload();
    await waitForAppMounted(page);
    const recovered = await page.evaluate(async () => {
        const db = await (window as any).__appModule('/src/services/db.ts');
        const service = await (window as any).__appModule('/src/services/localMusicService.ts');
        const playlists = await (window as any).__appModule('/src/services/localPlaylistService.ts');
        const songs = await db.getLocalSongs();
        const available = await Promise.all(songs.map(async (song: any) => {
            const file = await service.getFileFromLocalSong(song);
            return file?.size === song.fileSize && file.size > 0;
        }));
        const saved = (await playlists.getLocalPlaylists()).find((list: any) => list.name === 'USB');
        return { available, ids: saved.songIds };
    });
    expect(recovered).toEqual({ available: [true, true], ids: playlist.songIds });
    expect(await records()).toEqual(before);
});
