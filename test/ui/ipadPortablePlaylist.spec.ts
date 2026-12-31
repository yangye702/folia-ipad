import { expect, test } from '@playwright/test';
import { readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY, waitForAppMounted } from '../helpers/appState';

// Exercise the real Files picker, portrait layout, IndexedDB and a downloaded backup in an empty profile.
test.use({ hasTouch: true, viewport: { width: 820, height: 1180 }, serviceWorkers: 'block' });

test('Folia playlist preview, cancel, merge, export and local notes work by touch', async ({ page }) => {
    test.setTimeout(240_000);
    page.setDefaultTimeout(30_000);
    const fixture = (name: string) => path.resolve('test/fixtures/ipad-local', name);
    await page.addInitScript(({ version, guideKey }) => {
        delete (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker;
        if (sessionStorage.getItem('touch-fixture')) return;
        sessionStorage.setItem('touch-fixture', '1');
        const settings = {
            library_suite: 'grid', i18nextLng: 'en', [guideKey]: version, library_suite_prompt_seen: 'true',
            open_player_on_launch: 'false', last_app_view: 'home', playback_entry_view: 'home',
            playback_entry_view_chosen: 'true', visualizer_mode: 'classic', static_mode: 'true',
            lyric_render_quality: JSON.stringify({ scale: 0.5, antialias: 'off' }),
        };
        for (const [key, value] of Object.entries(settings)) localStorage.setItem(key, value);
    }, { version: APP_VERSION, guideKey: GUIDE_VERSION_STORAGE_KEY });
    await page.route('**/*', route => /^(http:\/\/(127\.0\.0\.1|localhost):|blob:|data:)/.test(route.request().url()) ? route.continue() : route.abort());
    const button = (name: string) => page.getByRole('button', { name, exact: true }).last();
    const dialog = page.getByRole('dialog').last();
    await page.goto('/');
    await waitForAppMounted(page);
    await button('Folder').tap();
    const chooser = page.waitForEvent('filechooser');
    await button('Import Folder').tap();
    await (await chooser).setFiles(['one.mp3', 'two.mp3', 'one.lrc', 'two.lrc', 'cover.png'].map(fixture));
    await expect(page.getByRole('heading', { name: 'All Songs' }).first()).toBeVisible();
    const send = async (...names: string[]) => {
        const entries: unknown[] = names.map(name => ({
            source: 'local', song: { name }, local: { fileName: name, fileSize: statSync(fixture(name)).size },
        }));
        entries.push({ source: 'online', song: { name: 'Unknown' } });
        await page.locator('input[type=file][accept*=".m3u8"]').last().setInputFiles({
            name: 'orchard.folia-playlist.json', mimeType: 'application/json',
            buffer: Buffer.from(JSON.stringify({ format: 'folia-playlist', version: 1, playlist: { name: 'Orchard', entries } })),
        });
        await expect(dialog).toContainText('Orchard');
    };
    await send('one.mp3');
    await expect(dialog).toContainText('1 available, 1 skipped');
    await dialog.getByRole('button', { name: 'Cancel' }).tap();
    await expect(dialog).toBeHidden();
    await send('one.mp3');
    await expect(dialog.getByRole('button', { name: /Merge into/ })).toHaveCount(0);
    await button('Create new playlist').tap();
    await expect(dialog).toBeHidden();
    await page.getByRole('tab', { name: 'Playlists', exact: true }).tap();
    const orchard = page.getByRole('heading', { name: 'Orchard', exact: true });
    await expect(orchard.first()).toBeVisible();
    await send('one.mp3', 'two.mp3');
    await dialog.getByRole('button', { name: /Merge into/ }).tap();
    await expect(dialog).toBeHidden();
    await orchard.first().tap();
    await expect(orchard).toHaveCount(2);
    await expect(page.getByText(/2 Tracks • Playlists/)).toBeVisible();
    await orchard.first().tap();
    await button('View tracks').tap();
    const side = page.getByTestId('side-panel-list');
    const filter = side.getByRole('searchbox');
    await filter.fill('  TwO  folia ');
    await expect(side.getByText('iPad Track Two', { exact: true })).toBeVisible();
    await expect(side.getByText('iPad Track One', { exact: true })).toHaveCount(0);
    await filter.fill('missing track');
    await expect(side.getByText('No matching songs')).toBeVisible();
    await side.getByRole('button', { name: 'Clear search' }).tap();
    await expect(side.getByText('iPad Track One', { exact: true })).toBeVisible();
    await side.getByRole('button', { name: 'Close', exact: true }).tap();
    await expect(side).toBeHidden();
    await page.locator('h2', { hasText: 'Orchard' }).last().tap();
    await button('Export playlist').tap();
    const download = page.waitForEvent('download');
    await button('Folia JSON').tap();
    const saved = await download;
    expect(saved.suggestedFilename()).toBe('Orchard.folia-playlist.json');
    const exported = JSON.parse(readFileSync(await saved.path(), 'utf8'));
    expect(exported.playlist.entries.map((entry: { local: { fileName: string } }) => entry.local.fileName)).toEqual(['one.mp3', 'two.mp3']);

    await expect(dialog).toBeHidden();
    await expect(button('Play All')).toBeVisible();
    await button('Shuffle play').tap();
    await page.getByTestId('panel-toggle').locator('button').last().tap();
    await button('Playlist').tap();
    const search = page.getByRole('searchbox', { name: 'Search this list' });
    const rows = page.locator('[data-queue-index]');
    await expect(rows).toHaveCount(2);
    const second = await rows.last().locator('span.truncate').first().innerText();
    await search.fill('Folia Test');
    await expect(rows).toHaveCount(2);
    await search.fill('nothing here');
    await expect(page.getByText('No matching songs', { exact: true })).toBeVisible();
    await search.fill(second.toUpperCase());
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toHaveAttribute('data-queue-index', '1');
    await rows.first().getByText(second, { exact: true }).tap();
    await expect(rows.first()).toHaveAttribute('data-active', 'true');
    await button('Clear search').tap();
    await expect(rows).toHaveCount(2);
    await expect(rows.last()).toHaveAttribute('data-active', 'true');
    await button('Scratchpad').tap();
    await dialog.getByRole('textbox', { name: 'Tag name' }).fill('Travel');
    await button('Add tag').tap();
    await expect(button('Remove tag Travel')).toBeVisible();
    await dialog.getByRole('textbox', { name: 'Write a note…' }).fill('Rain');
    await button('Save at current time').tap();
    await expect(dialog.getByText('Rain', { exact: true })).toBeVisible();
    await button('All notes').tap();
    const backupEvent = page.waitForEvent('download');
    await button('Export notes').tap();
    const backup = await backupEvent;
    const text = readFileSync(await backup.path(), 'utf8');
    const file = JSON.parse(text);
    expect(file.songs[0].comments[0]).toMatchObject({ text: 'Rain', at: expect.any(Number) });
    expect(file.songs[0].tags[0].name).toBe('Travel');
    await dialog.locator('input[type=file]').setInputFiles({
        name: backup.suggestedFilename(), mimeType: 'application/json', buffer: Buffer.from(text),
    });
    await button('Merge notes').tap();
    await expect(dialog.getByRole('status')).toContainText('Skipped 1 duplicates');
    await dialog.getByRole('button', { name: 'Queue', exact: true }).tap();
    const tracks = dialog.getByRole('checkbox');
    await expect(tracks).toHaveCount(2);
    const labels = () => tracks.evaluateAll(items => items.map(item => item.getAttribute('aria-label')));
    const initial = await labels();
    expect(new Set(initial).size).toBe(2);
    await tracks.last().tap();
    await button('Move to start').tap();
    await expect.poll(labels).toEqual([initial[1], initial[0]]);
    await expect(tracks.first()).not.toBeChecked();
    await dialog.getByRole('button', { name: 'Add all to scratchpad', exact: true }).tap();
    await expect(dialog.getByText('Local · 2', { exact: true })).toBeVisible();
    await dialog.getByText('Add this group to a playlist…').tap();
    await dialog.getByRole('textbox').fill('Later');
    await dialog.getByRole('button', { name: 'Save', exact: true }).tap();
    await expect(dialog.getByRole('status')).toContainText('Saved to Later');
    await page.reload();
    await waitForAppMounted(page);
    await page.keyboard.press('Control+j');
    await expect(dialog.getByText('Local · 2', { exact: true })).toBeVisible();
    await dialog.getByText('Add this group to a playlist…').tap();
    await expect(dialog.getByRole('combobox').locator('option', { hasText: 'Later' })).toHaveCount(1);
    await dialog.getByRole('button', { name: /Take out of the scratchpad/ }).first().tap();
    await expect(dialog.getByText('Local · 1', { exact: true })).toBeVisible();
});
