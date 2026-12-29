import { fontStackOfKey, fontWeightOfKey } from './fontStrokesKey';
import { FontStrokesMemory } from './fontStrokesMemory';
import { buildFontStrokesGlyph, extendOwners, OUTLINE_SIDE, type FontStrokesGlyph } from './fontStrokesOutline';
import { isModelChar, renderCanon } from './fontStrokesRaster';
import { skeletonPolys } from './webSkeleton';

// In Safari estimate writing order from the actual rendered typeface, one character
// per idle turn. No GPU model or disk cache. Folia's original plain glyph fallback
// remains available until an outline is ready.
export { fontStrokesKeyOf } from './fontStrokesKey';
export { isModelChar };

const memory = new FontStrokesMemory(512);
export const getFontStrokes = (fontKey: string, ch: string) => memory.get(fontKey, ch);
export const subscribeFontStrokes = (listener: (fontKey: string) => void) => memory.subscribe(listener);

export function traceWebGlyph(ch: string, family: string, weight: number): FontStrokesGlyph | null {
    const polys = skeletonPolys(ch, family, weight);
    if (!polys?.length || polys.length > 64) return null;
    const grid = renderCanon(ch, family, weight);
    if (!grid) return null;
    const side = OUTLINE_SIDE;
    const pixels = new Int8Array(side * side).fill(-1);
    const pens = polys.map((poly, k) => {
        const points = new Float32Array(2 * poly.length);
        let lastX = 0, lastY = 0;
        for (let i = 0; i < poly.length; i++) {
            const x = poly[i][0] * grid.a + grid.bx, y = poly[i][1] * grid.a + grid.by;
            points[2 * i] = 2 * x / side - 1;
            points[2 * i + 1] = 2 * y / side - 1;
            const steps = i ? Math.max(1, Math.ceil(Math.hypot(x - lastX, y - lastY))) : 1;
            for (let j = 1; j <= steps; j++) {
                const px = Math.floor(lastX + (x - lastX) * j / steps);
                const py = Math.floor(lastY + (y - lastY) * j / steps);
                if (px >= 0 && py >= 0 && px < side && py < side) pixels[py * side + px] = k;
            }
            lastX = x;
            lastY = y;
        }
        return points;
    });
    const owners = extendOwners(pixels, side);
    for (let i = 0; i < owners.length; i++) if (grid.img[i] < 0.5) owners[i] = -1;
    return buildFontStrokesGlyph(owners, pens, grid);
}

export function registerFontStrokesConsumer({ fontKey, chars = '' }: { fontKey: string; chars?: string }) {
    const family = fontStackOfKey(fontKey), weight = fontWeightOfKey(fontKey);
    const pending = Array.from(new Set(chars)).filter(ch => isModelChar(ch) && !memory.has(fontKey, ch)).slice(0, 512);
    let stopped = false;
    let timer: number | undefined;
    const processOne = () => {
        if (stopped || !family || !weight) return;
        const ch = pending.shift();
        if (!ch) return;
        if (!memory.has(fontKey, ch)) {
            let glyph: FontStrokesGlyph | null = null;
            try { glyph = traceWebGlyph(ch, family, weight); }
            catch { /* Canvas readback can be restricted. Use normal text. */ }
            memory.setMany(fontKey, [[ch, glyph]]);
        }
        if (pending.length) timer = window.setTimeout(processOne, 48);
    };
    if (pending.length && typeof document !== 'undefined') {
        void (document.fonts?.ready ?? Promise.resolve()).then(() => {
            if (!stopped) timer = window.setTimeout(processOne, 24);
        });
    }
    return () => { stopped = true; if (timer !== undefined) window.clearTimeout(timer); };
}
