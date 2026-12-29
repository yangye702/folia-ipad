// Folia v0.8.6 envelope normalization for the active visualizer.
export const VOCAL_FPS = 50;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

/** Ascending array: the index of the first value not less than `v`. */
const lowerBound = (sorted: number[], v: number) => {
    let lo = 0, hi = sorted.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (sorted[m] < v) lo = m + 1; else hi = m; }
    return lo;
};

export interface VocalEnvelope {
    fps: number;
    /** Level per frame, dB. */
    db: Float32Array;
    /** The track's loud singing, dB: the 97th percentile of `db`. */
    top: number;
    /** Frames where a sung syllable starts, ascending. */
    onsets: Uint32Array;
    /** The first frame read (see the header): before it the stem was not separated. Missing for the whole track. */
    from?: number;
}

/**
 * Per-frame vocal energy 0..1, the same scale the builtin visualizers use: the frame's dB against the
 * 10%–95% range of the singing frames around it (±1.5 s, above `top - 28 dB`), then ^1.2. A silent
 * stem has no range and reads 0 everywhere. Cached per envelope.
 */
const energies = new WeakMap<VocalEnvelope, Float32Array>();
export const vocalEnvelopeEnergy = (env: VocalEnvelope): Float32Array => {
    const known = energies.get(env);
    if (known) return known;
    const { db, top, fps } = env;
    const n = db.length, reach = Math.round(1.5 * fps), floor = top - 28;
    const e = new Float32Array(n);
    const win: number[] = [];
    for (let j = 0; j < Math.min(n, reach); j += 1) if (db[j] > floor) win.splice(lowerBound(win, db[j]), 0, db[j]);
    for (let i = 0; i < n; i += 1) {
        if (i > 0) {
            const enter = i + reach - 1, leave = i - reach - 1;
            if (enter < n && db[enter] > floor) win.splice(lowerBound(win, db[enter]), 0, db[enter]);
            if (leave >= 0 && db[leave] > floor) win.splice(lowerBound(win, db[leave]), 1);
        }
        if (db[i] <= floor) continue;
        const a = win[Math.floor(win.length * 0.1)], b = Math.max(a + 3, win[Math.floor(win.length * 0.95)]);
        e[i] = clamp01((db[i] - a) / (b - a)) ** 1.2;
    }
    energies.set(env, e);
    return e;
};

let active: { key: string; envelope: VocalEnvelope } | null = null;
export const setVisualizerVoice = (key: string, envelope: VocalEnvelope | null) => { active = envelope ? { key, envelope } : null; };
export const getVocalEnvelope = (key: string | null) => active?.key === key ? active.envelope : null;
