import { expect, test } from '@playwright/test';
import path from 'node:path';
import { readFileSync } from 'node:fs';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY, waitForAppMounted } from '../helpers/appState';

// Install the shipping service worker in an isolated profile. No account, external music or user data.
test.use({ hasTouch: true, viewport: { width: 1180, height: 820 }, serviceWorkers: 'allow' });

test('the installed PWA can import, reopen and play local music with no network or WebGL', async ({ page, context, baseURL }) => {
    test.setTimeout(180_000);
    page.setDefaultTimeout(30_000);
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
    await page.addInitScript(({ version, guideKey }) => {
        delete (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker;
        if (sessionStorage.getItem('offline-fixture')) return;
        sessionStorage.setItem('offline-fixture', '1');
        const settings = {
            library_suite: 'grid', i18nextLng: 'en', [guideKey]: version, library_suite_prompt_seen: 'true',
            last_app_view: 'home', open_player_on_launch: 'false', playback_entry_view: 'home',
            playback_entry_view_chosen: 'true', visualizer_mode: 'classic', static_mode: 'true', local_lyrics_priority: 'local',
        };
        for (const [key, value] of Object.entries(settings)) localStorage.setItem(key, value);
    }, { version: APP_VERSION, guideKey: GUIDE_VERSION_STORAGE_KEY });
    const button = (name: string) => page.getByRole('button', { name, exact: true }).last();
    await page.goto('/');
    await waitForAppMounted(page);
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null, null, { timeout: 80000 });
    const cached = await page.evaluate(async () => {
        const names = await caches.keys();
        return (await Promise.all(names.map(async name => (await caches.open(name)).keys()))).flat().map(request => request.url);
    });
    expect(cached.some(url => url.includes('.fpx'))).toBe(true);
    await context.setOffline(true);
    await button('Folder').tap();
    const chooser = page.waitForEvent('filechooser');
    await button('Import Folder').tap();
    await (await chooser).setFiles(['one.mp3', 'one.lrc', 'cover.png'].map(name => path.resolve('test/fixtures/ipad-local', name)));
    const all = page.getByRole('heading', { name: 'All Songs' }).first();
    await expect(all).toBeVisible();
    const nav = await page.reload();
    expect(nav?.status()).toBe(200);
    expect(nav?.fromServiceWorker()).toBe(true);
    await waitForAppMounted(page);
    await button('Folder').tap();
    await all.tap();
    await page.locator('h2', { hasText: 'All Songs' }).last().tap();
    await button('Play All').tap();
    await expect.poll(() => page.evaluate(() => [...document.querySelectorAll('audio')].some(track =>
        !track.paused && track.currentTime > 0.2 && track.currentSrc.startsWith('blob:'),
    ))).toBe(true);
    await expect(page.getByText(/First local lyric|track keeps playing/).first()).toBeVisible();
    // Edit the loaded local file, verify the download, then explicitly apply in this disposable profile.
    await page.getByTestId('panel-toggle').locator('button').last().tap();
    await button('Folder').tap();
    await button('FIA lyric editor').tap();
    const editor = page.getByRole('dialog', { name: 'FIA lyric editor' });
    await editor.getByRole('button', { name: /First local lyric/ }).first().tap();
    await button('Edit entire line').tap();
    const field = editor.getByRole('textbox', { name: /Lyrics \(editing/ });
    await field.fill('Offline edit');
    await field.blur();
    await button('Undo').tap();
    await expect(field).toHaveValue('First local lyric');
    await button('Redo').tap();
    await expect(field).toHaveValue('Offline edit');
    const download = page.waitForEvent('download');
    await button('Download .fia').tap();
    const saved = await download;
    expect(saved.suggestedFilename()).toMatch(/\.fia$/);
    const file = JSON.parse(readFileSync(await saved.path(), 'utf8'));
    expect(file.format).toBe('folia-lyricdata');
    expect(file.lyrics.lines[0].fullText).toBe('Offline edit');
    await button('Apply to song').tap();
    await expect(editor).toBeHidden();
    // The edited first line has a two-second display window. Check the saved timeline, regardless of the clock.
    await page.reload();
    await waitForAppMounted(page);
    if (await page.getByTestId('panel-toggle').isHidden()) {
        await button('Folder').tap();
        await all.tap();
        await page.locator('h2', { hasText: 'All Songs' }).last().tap();
        await button('Play All').tap();
    }
    if (await button('FIA lyric editor').isHidden()) {
        await page.getByTestId('panel-toggle').locator('button').last().tap();
        await button('Folder').tap();
    }
    await button('FIA lyric editor').tap();
    await expect(editor.getByRole('button', { name: /Offline edit/ }).first()).toBeVisible();
    expect(errors).toEqual([]);
});
