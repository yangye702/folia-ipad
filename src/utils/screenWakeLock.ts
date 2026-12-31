// The browser releases screen locks on backgrounding. Only a visible, still-playing page may renew one.
export function canPreventDisplaySleep(): boolean {
    return typeof window !== 'undefined' && (Boolean(window.electron)
        || (typeof navigator !== 'undefined' && typeof navigator.wakeLock?.request === 'function'));
}

export function holdPlaybackScreenAwake(wakeLock: WakeLock): () => void {
    let current: WakeLockSentinel | undefined;
    let pending = false;
    let generation = 0;
    let pageActive = true;

    const release = (lock?: WakeLockSentinel) => {
        if (lock && !lock.released) {
            void lock.release().catch(error => console.warn('[WakeLock] Release failed', error));
        }
    };
    const drop = () => {
        // A pending request can finish after pause, navigation or a second visit to this tab.
        generation++;
        pending = false;
        release(current);
        current = undefined;
    };
    const sync = async () => {
        if (!pageActive || document.visibilityState !== 'visible') {
            drop();
            return;
        }
        if (pending || (current && !current.released)) return;
        const request = generation;
        pending = true;
        try {
            const lock = await wakeLock.request('screen');
            if (request !== generation || document.visibilityState !== 'visible') {
                release(lock);
                return;
            }
            current = lock;
        } catch (error) {
            // Low Power Mode and browser policy can refuse the request. Never loop or stop audio.
            if (request === generation) console.warn('[WakeLock] Could not keep the screen awake', error);
        } finally {
            if (request === generation) pending = false;
        }
    };
    const hide = () => { pageActive = false; drop(); };
    const show = () => { pageActive = true; void sync(); };
    document.addEventListener('visibilitychange', sync);
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    window.addEventListener('focus', sync);
    void sync();
    return () => {
        document.removeEventListener('visibilitychange', sync);
        window.removeEventListener('pagehide', hide);
        window.removeEventListener('pageshow', show);
        window.removeEventListener('focus', sync);
        hide();
    };
}
