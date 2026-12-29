import { describe, expect, it } from 'vitest';
import { WebBeatDetector, updateWebBeat, endWebBeat } from '@/services/beatFx/webBeat';
import { getBeatFxEvents, getBeatEffectStrength } from '@/services/beatFx/beatFxLive';
import { getDrumHits } from '@/services/analysis/drumHits';

// The browser estimator reacts only to the current deck and never replays an old seek.
describe('live browser accents', () => {
    it('separates low and mid onsets and suppresses repeats', () => {
        const detector = new WebBeatDetector();
        expect(detector.sample(1, 0, 0)).toBeNull();
        expect(detector.sample(1.1, 0.5, 0)?.kick).toBe(true);
        expect(detector.sample(1.13, 0.9, 0)).toBeNull();
        expect(detector.sample(1.4, 0.9, 0)).toBeNull();
        expect(detector.sample(1.6, 0.2, 0.8)?.kick).toBe(false);
    });
    it('forgets the old deck and clears strengths when disabled', () => {
        const audio = { currentSrc: 'one', currentTime: 0 } as HTMLAudioElement;
        const effects = [{ id: 'test', source: 'beats' as const, nameKey: 'name', descKey: 'desc' }];
        const step = (t: number, bass: number) => {
            audio.currentTime = t;
            updateWebBeat(audio, {} as BaseAudioContext, effects, bass, 0);
        };
        step(0, 0);
        step(0.2, 0.8);
        expect(getBeatFxEvents()).toHaveLength(1);
        expect(getDrumHits('web-deck')?.times[0]).toBe(0.2);
        step(0.1, 0.2);
        expect(getBeatFxEvents()).toHaveLength(0);
        expect(getBeatEffectStrength('test')).toBe(1);
        endWebBeat();
        expect(getDrumHits('web-deck')).toBeNull();
        expect(getBeatEffectStrength('test')).toBe(0);
    });
});
