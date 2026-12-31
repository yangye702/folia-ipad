import type { ReplayGainMode } from '../types';

// iOS can suspend a Web Audio graph when the page is hidden even with a playback session.
export const prefersDirectPlayback = (
    appleMobile: boolean,
    equalizer: boolean,
    transitions: boolean,
    replayGain: ReplayGainMode,
) => appleMobile && !equalizer && !transitions && replayGain === 'off';

// Recheck at playback start after a system interruption, without overriding a paused player.
export function requestPlaybackSession(): void {
    if (typeof navigator === 'undefined') return;
    try {
        const { audioSession } = navigator as Navigator & { audioSession?: { type: string } };
        if (audioSession && audioSession.type !== 'playback') audioSession.type = 'playback';
    } catch (error) {
        console.warn('[AudioSession] Could not select playback session:', error);
    }
}
