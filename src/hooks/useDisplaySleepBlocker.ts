import { useEffect } from 'react';
import { canPreventDisplaySleep, holdPlaybackScreenAwake } from '../utils/screenWakeLock';

// Keep the desktop blocker and the web screen lock mutually exclusive.
export function useDisplaySleepBlocker(enabled: boolean, isPlaying: boolean) {
    useEffect(() => {
        const setActive = window.electron?.setPlaybackDisplaySleepBlockingActive;
        if (setActive) {
            void setActive(enabled && isPlaying);
            return () => { void setActive(false); };
        }
        if (!window.electron && enabled && isPlaying && canPreventDisplaySleep()) {
            return holdPlaybackScreenAwake(navigator.wakeLock);
        }
    }, [enabled, isPlaying]);
}
