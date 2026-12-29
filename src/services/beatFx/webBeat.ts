import { DRUM_KICK, DRUM_SNARE, setVisualizerDrums } from '../analysis/drumHits';
import { beatEffectPartId, type BeatEffectDef } from './beatEffects';
import { beginBeatFxTrack, setBeatFxEvents, setBeatFxLiveEffects, stopBeatFx, tickBeatFx } from './beatFxLive';
import type { BeatFxEvent } from './clock';

// The Web edition already measures bass and mids on the audible deck. Use their
// positive changes to estimate local accents. No second decode, stem model,
// microphone, storage or network. Keep only recent events and reset on seeks.
export class WebBeatDetector {
    private bass = 0;
    private mid = 0;
    private last = -Infinity;
    private floor = 0.04;

    sample(time: number, bass: number, mid: number) {
        const lowRise = bass - this.bass;
        const midRise = mid - this.mid;
        const rise = Math.max(0, lowRise, midRise);
        this.bass = bass;
        this.mid = mid;
        const threshold = Math.max(0.06, this.floor * 3);
        this.floor += 0.07 * (rise - this.floor);
        if (rise < threshold || time - this.last < 0.19) return null;
        this.last = time;
        return { kick: lowRise > midRise, strength: Math.min(1, rise * 3) };
    }
}

const key = 'web-deck';
let source: string | null = null;
let lastTime = 0;
let detector = new WebBeatDetector();
let events: BeatFxEvent[] = [];
let currentEffects: readonly BeatEffectDef[] | undefined;

export const endWebBeat = () => {
    if (source === null) return;
    source = null;
    currentEffects = undefined;
    events = [];
    setVisualizerDrums(key, null);
    setBeatFxLiveEffects({});
    stopBeatFx();
};

export function updateWebBeat(audio: HTMLAudioElement, context: BaseAudioContext, effects: readonly BeatEffectDef[], bass: number, mid: number) {
    const time = audio.currentTime;
    const src = audio.currentSrc;
    if (src !== source || time < lastTime || time - lastTime > 0.35) {
        endWebBeat();
        source = src;
        detector = new WebBeatDetector();
        beginBeatFxTrack(key);
        setBeatFxEvents(key, events, 'web_audio');
        detector.sample(time, bass, mid);
    }
    if (currentEffects !== effects) {
        currentEffects = effects;
        const strengths: Record<string, number> = {};
        for (const effect of effects) {
            strengths[effect.id] = 1;
            for (const part of effect.parts ?? []) strengths[beatEffectPartId(effect.id, part.key)] = 1;
        }
        setBeatFxLiveEffects(strengths);
    }
    lastTime = time;
    const hit = detector.sample(time, bass, mid);
    if (hit) {
        if (events.length >= 256) {
            events = events.slice(-128);
            setBeatFxEvents(key, events, 'web_audio');
        }
        events.push({ t: time, kind: hit.kick ? 'downbeat' : 'beat', impact: hit.strength });
        setVisualizerDrums(key, {
            times: Float64Array.from(events, event => event.t),
            strengths: Float32Array.from(events, event => event.impact ?? 0),
            kinds: Uint8Array.from(events, event => event.kind === 'downbeat' ? DRUM_KICK : DRUM_SNARE),
        });
    }
    tickBeatFx(audio, context);
}
