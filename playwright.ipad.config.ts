import { defineConfig } from '@playwright/test';
import base from './playwright.config';

// Built assets need a real worker, a fresh origin and the preview server instead of a dev server.
const baseURL = 'http://127.0.0.1:4188';
export default defineConfig({
    ...base,
    workers: 1,
    expect: { ...base.expect, timeout: 30_000 },
    use: {
        ...base.use,
        baseURL,
        launchOptions: {
            ...base.use?.launchOptions,
            // Verify the reduced graphics path on a machine without WebGL support.
            args: ['--disable-dev-shm-usage', '--disable-webgl', '--disable-gpu'],
        },
    },
    projects: [
        { name: 'offline', testDir: './test/pwa' },
        { name: 'files', testDir: './test/ui', testMatch: 'ipadPortablePlaylist.spec.ts' },
    ],
    webServer: {
        command: 'npm run preview -- --host 127.0.0.1 --port 4188 --strictPort',
        url: baseURL,
        reuseExistingServer: false,
        timeout: 60000,
    },
});
