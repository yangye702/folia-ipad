import { expect, test } from '@playwright/test';
import path from 'node:path';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY, waitForAppMounted } from '../helpers/appState';

// Model an iPad requesting a desktop site. The browser and audio are real, OS interruptions are simulated.
test.use({
    hasTouch: true,
    viewport: { width: 1180, height: 820 },
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.4 Safari/605.1.15',
});

test('iPad default playback stays on the media element through a hidden-tab track change and media controls', async ({ page, context, baseURL }) => {
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(baseURL + '/') ? route.continue() : route.abort());
    await page.addInitScript(({ version, guideKey }) => {
        delete (window as Window & { showDirectoryPicker?: unknown }).showDirectoryPicker;
        Object.defineProperties(navigator, {
            platform: { configurable: true, value: 'MacIntel' },
            maxTouchPoints: { configurable: true, value: 5 },
            audioSession: { configurable: true, value: { type: 'auto' } },
        });
        const settings = {
            library_suite: 'grid', i18nextLng: 'en', [guideKey]: version, library_suite_prompt_seen: 'true',
            open_player_on_launch: 'false', last_app_view: 'home', playback_entry_view: 'home',
            playback_entry_view_chosen: 'true', visualizer_mode: 'classic', static_mode: 'true', local_lyrics_priority: 'local',
        };
        for (const [key, value] of Object.entries(settings)) localStorage.setItem(key, value);

        const sources = new Map<HTMLMediaElement, AudioContext>();
        const original = AudioContext.prototype.createMediaElementSource;
        AudioContext.prototype.createMediaElementSource = function (element) {
            sources.set(element, this);
            return original.call(this, element);
        };
        const handlers = new Map<MediaSessionAction, MediaSessionActionHandler | null>();
        const register = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
        navigator.mediaSession.setActionHandler = (name, handler) => {
            handlers.set(name, handler);
            register(name, handler);
        };
        // Observe real Chromium screen locks. No permission overrides or fake grants.
        const locks: WakeLockSentinel[] = [];
        const acquire = navigator.wakeLock.request.bind(navigator.wakeLock);
        navigator.wakeLock.request = async type => {
            const lock = await acquire(type);
            locks.push(lock);
            return lock;
        };
        Object.assign(window, { probe: { sources, handlers, locks } });
    }, { version: APP_VERSION, guideKey: GUIDE_VERSION_STORAGE_KEY });
    const button = (name: string) => page.getByRole('button', { name, exact: true }).last();
    await page.goto('/');
    await waitForAppMounted(page);
    await button('Folder').tap();
    const chooser = page.waitForEvent('filechooser');
    await button('Import Folder').tap();
    await (await chooser).setFiles(['one.mp3', 'two.mp3', 'one.lrc', 'two.lrc'].map(name => path.resolve('test/fixtures/ipad-local', name)));
    await page.getByRole('heading', { name: 'All Songs' }).first().tap();
    await page.locator('h2', { hasText: 'All Songs' }).last().tap();
    await button('Play All').tap();
    const playing = () => page.evaluate(() => {
        const element = [...document.querySelectorAll('audio')].find(track => !track.paused && track.currentTime > 0.2);
        return element && { src: element.currentSrc, time: element.currentTime, routed: (window as any).probe.sources.has(element) };
    });
    await expect.poll(playing).toMatchObject({ src: expect.stringMatching(/^blob:/) });
    const activeLocks = () => page.evaluate(() =>
        ((window as any).probe.locks as WakeLockSentinel[]).filter(lock => !lock.released).length);
    await expect.poll(activeLocks).toBe(1);
    const first = (await playing())!;
    await context.setOffline(true);
    await page.evaluate(async () => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: true });
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
        document.dispatchEvent(new Event('visibilitychange'));
        for (const context of new Set<AudioContext>((window as any).probe.sources.values())) await context.suspend();
    });
    await expect.poll(activeLocks).toBe(0);
    expect(first.routed).toBe(false);
    await expect.poll(async () => (await playing())?.time).toBeGreaterThan(first.time + 0.3);
    await page.evaluate(() => {
        const current = [...document.querySelectorAll('audio')].find(track => !track.paused)!;
        current.currentTime = current.duration - 0.65;
    });
    await expect.poll(async () => {
        const track = await playing();
        return track && track.src !== first.src && track.src.startsWith('blob:') && !track.routed;
    }).toBe(true);
    expect(await activeLocks()).toBe(0);
    const second = (await playing())!;
    const control = (action: 'pause' | 'play') => page.evaluate(name => (window as any).probe.handlers.get(name)({ action: name }), action);
    await control('pause');
    await expect.poll(playing).toBeUndefined();
    await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, value: false });
        Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
        document.dispatchEvent(new Event('visibilitychange'));
        (navigator as any).audioSession.type = 'auto';
    });
    expect(await page.evaluate(() => [...document.querySelectorAll('audio')].every(audio => audio.paused))).toBe(true);
    expect(await activeLocks()).toBe(0);
    await control('play');
    await expect.poll(playing).toMatchObject({ src: second.src, routed: false });
    expect(await page.evaluate(() => (navigator as any).audioSession.type)).toBe('playback');
    await expect.poll(activeLocks).toBe(1);
    await page.getByTestId('panel-toggle').getByRole('button').last().tap();
    await button('Options').tap();
    const dialog = page.locator('[data-ponder-page-scope="settings-page"]');
    await dialog.getByText('Playback', { exact: true }).first().tap();
    const toggle = dialog.locator('[data-settings-row="preventDisplaySleepDuringPlayback"]').getByRole('switch');
    await expect(toggle).toBeChecked();
    await toggle.tap();
    await expect.poll(activeLocks).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('prevent_display_sleep_during_playback'))).toBe('false');
    await toggle.tap();
    await expect.poll(activeLocks).toBe(1);
    await control('pause');
    await expect.poll(activeLocks).toBe(0);
    expect(errors).toEqual([]);
});
