// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useDisplaySleepBlocker } from '../../../src/hooks/useDisplaySleepBlocker';
import { canPreventDisplaySleep } from '../../../src/utils/screenWakeLock';

// Exercise the playback hook with delayed requests, OS releases and page lifecycle events.
const lock = () => ({ released: false, release: vi.fn().mockResolvedValue(undefined) });
const request = vi.fn();
let root: Root;
let visible: boolean;

function Probe({ enabled, playing }: { enabled: boolean; playing: boolean }) {
    useDisplaySleepBlocker(enabled, playing);
    return null;
}
const render = async (enabled: boolean, playing: boolean) => {
    await act(async () => root.render(createElement(Probe, { enabled, playing })));
};
const visibility = async (next: boolean) => {
    visible = next;
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
};

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    visible = true;
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visible ? 'visible' : 'hidden');
    request.mockReset();
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    root = createRoot(document.createElement('div'));
});
afterEach(() => {
    act(() => root.unmount());
    Reflect.deleteProperty(navigator, 'wakeLock');
    Reflect.deleteProperty(window, 'electron');
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('playback display lock', () => {
    it('holds one lock in the foreground, reacquires on return and releases on pause or disable', async () => {
        const [a, b, c] = [lock(), lock(), lock()];
        request.mockResolvedValueOnce(a).mockResolvedValueOnce(b).mockResolvedValueOnce(c);
        await render(false, true);
        await render(true, false);
        expect(request).not.toHaveBeenCalled();
        await render(true, true);
        await visibility(true);
        expect(request).toHaveBeenCalledExactlyOnceWith('screen');
        await visibility(false);
        expect(a.release).toHaveBeenCalledTimes(1);
        await visibility(true);
        await render(true, false);
        expect(b.release).toHaveBeenCalledTimes(1);
        await visibility(true);
        expect(request).toHaveBeenCalledTimes(2);
        await render(true, true);
        await render(false, true);
        expect(c.release).toHaveBeenCalledTimes(1);
    });

    it('releases a late grant after pause without affecting a newer request', async () => {
        let grant!: (value: unknown) => void;
        const stale = lock(), current = lock();
        request.mockReturnValueOnce(new Promise(resolve => { grant = resolve; })).mockResolvedValueOnce(current);
        await render(true, true);
        window.dispatchEvent(new Event('focus'));
        expect(request).toHaveBeenCalledTimes(1);
        await render(true, false);
        await render(true, true);
        grant(stale);
        await Promise.resolve();
        expect(stale.release).toHaveBeenCalledTimes(1);
        expect(current.release).not.toHaveBeenCalled();
        await render(true, false);
        expect(current.release).toHaveBeenCalledTimes(1);
    });

    it('does not wake a hidden page, survives a refusal and handles page cache restoration', async () => {
        visible = false;
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        const granted = lock();
        request.mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError')).mockResolvedValueOnce(granted);
        await render(true, true);
        expect(request).not.toHaveBeenCalled();
        await visibility(true);
        await Promise.resolve();
        expect(warn).toHaveBeenCalledTimes(1);
        expect(request).toHaveBeenCalledTimes(1);
        window.dispatchEvent(new Event('pagehide'));
        window.dispatchEvent(new Event('focus'));
        expect(request).toHaveBeenCalledTimes(1);
        window.dispatchEvent(new Event('pageshow'));
        await Promise.resolve();
        window.dispatchEvent(new Event('pagehide'));
        expect(granted.release).toHaveBeenCalledTimes(1);
    });

    it('respects a system release without a request loop', async () => {
        const original = lock(), next = lock();
        request.mockResolvedValueOnce(original).mockResolvedValueOnce(next);
        await render(true, true);
        original.released = true;
        expect(request).toHaveBeenCalledTimes(1);
        window.dispatchEvent(new Event('focus'));
        await Promise.resolve();
        expect(request).toHaveBeenCalledTimes(2);
        await render(false, true);
        expect(original.release).not.toHaveBeenCalled();
        expect(next.release).toHaveBeenCalledTimes(1);
    });

    it('leaves the Electron blocker in charge and ignores missing browser support', async () => {
        const setActive = vi.fn();
        Object.defineProperty(window, 'electron', { configurable: true, value: { setPlaybackDisplaySleepBlockingActive: setActive } });
        await render(true, true);
        expect(setActive).toHaveBeenCalledWith(true);
        await render(true, false);
        expect(setActive).toHaveBeenLastCalledWith(false);
        Reflect.deleteProperty(navigator, 'wakeLock');
        Reflect.deleteProperty(window, 'electron');
        expect(canPreventDisplaySleep()).toBe(false);
        await render(true, true);
        expect(request).not.toHaveBeenCalled();
    });
});
