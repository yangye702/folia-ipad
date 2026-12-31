import { afterEach, expect, it, vi } from 'vitest';
import { isAppleMobileWebKit } from '../../../src/utils/platform';
import { prefersDirectPlayback, requestPlaybackSession } from '../../../src/utils/playbackSession';

// iPad desktop browsing, feature opt-ins and session resets must not silently change other platforms.
afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

it('recognises Safari on touch iPads with either mobile or desktop identification', () => {
    const mac = { userAgent: 'Macintosh AppleWebKit/605.1.15 Safari', platform: 'MacIntel', maxTouchPoints: 0 };
    expect(isAppleMobileWebKit(mac)).toBe(false);
    expect(isAppleMobileWebKit({ ...mac, maxTouchPoints: 5 })).toBe(true);
    expect(isAppleMobileWebKit({ ...mac, userAgent: 'iPad AppleWebKit/605.1.15 Mobile' })).toBe(true);
    expect(isAppleMobileWebKit({ ...mac, platform: 'Linux', maxTouchPoints: 5 })).toBe(false);
});

it('uses native output by default only on Apple mobile, keeping explicitly enabled audio processing', () => {
    expect(prefersDirectPlayback(true, false, false, 'off')).toBe(true);
    expect(prefersDirectPlayback(false, false, false, 'off')).toBe(false);
    expect(prefersDirectPlayback(true, true, false, 'off')).toBe(false);
    expect(prefersDirectPlayback(true, false, true, 'off')).toBe(false);
    expect(prefersDirectPlayback(true, false, false, 'track')).toBe(false);
    expect(prefersDirectPlayback(true, false, false, 'album')).toBe(false);
});

it('reasserts the playback session only if needed, tolerating unavailable or denied APIs', () => {
    vi.stubGlobal('navigator', {});
    expect(requestPlaybackSession).not.toThrow();
    const session = { type: 'auto' };
    vi.stubGlobal('navigator', { audioSession: session });
    requestPlaybackSession();
    expect(session.type).toBe('playback');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.freeze(session);
    requestPlaybackSession();
    expect(warn).not.toHaveBeenCalled();
    vi.stubGlobal('navigator', { audioSession: Object.freeze({ type: 'auto' }) });
    expect(requestPlaybackSession).not.toThrow();
    expect(warn).toHaveBeenCalledOnce();
});
