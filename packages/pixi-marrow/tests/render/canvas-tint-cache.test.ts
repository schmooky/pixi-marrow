import { afterEach, describe, expect, it } from 'vitest';
import { linkCanvasPipe } from '../../src/render/canvas-pipe';
import {
    dropTints,
    TINT_BUDGET,
    TINT_COPIES,
    type TintedCopy,
    tintedRegion,
    tintFrame,
    tintPixelsHeld,
    tintStep,
    useCopy,
} from '../../src/render/canvas-tint';
import { callsOf, restoreCanvases, useFakeCanvases } from './canvas-fake';
import { createCanvasStage, type FakeImage } from './canvas-stage';

/*
 * How much the cache of tinted copies holds, and what a copy costs that goes for room. A canvas
 * costs memory beside its pixels, so the cache counts its copies too. `canvas-tint.test.ts`
 * has the budget of the pixels.
 */

/** Something a 2D context can draw. */
const picture = (width: number, height: number): FakeImage => ({ width, height, close: () => undefined });

/** A number no other page of these tests has. */
let pageId = 5000;

afterEach(() => {
    restoreCanvases();
    dropTints();
});

describe('the cache of tinted copies', () => {
    it('holds a number of copies with a limit, and looks at no copy that stays when one goes', () => {
        const made = useFakeCanvases();
        const page = picture(1024, 1024);
        const id = pageId++;
        const held: TintedCopy[] = [];
        let color = 0;
        let reads = 0;
        // small regions with a tint that moves, in steps of 4 per channel
        const add = (): TintedCopy => {
            const step = (count: number): number => tintStep((count % 64) * 4);
            const light = (step(color) << 16) | (step(Math.floor(color / 64)) << 8) | step(Math.floor(color / 4096));
            const copy = tintedRegion(page, id, 0, 0, 16, 16, light, 0);

            color++;
            if (copy === null) throw new Error('no copy');

            return copy;
        };

        tintFrame();
        for (let i = 0; i < TINT_COPIES; i++) held.push(add());
        // the pixels are far below their budget: the number of canvases is what is held down
        expect(tintPixelsHeld()).toBe(TINT_COPIES * 256);
        expect(tintPixelsHeld()).toBeLessThan(TINT_BUDGET / 4);
        expect(held.every((copy) => copy.live)).toBe(true);
        // the second copy is drawn in a later frame, so it is not the one that waits longest
        tintFrame();
        expect(useCopy(held[1] ?? add())).toBe(true);
        for (const copy of held) {
            let used = copy.used;

            Object.defineProperty(copy, 'used', {
                get: () => {
                    reads++;

                    return used;
                },
                set: (value: number) => {
                    used = value;
                },
            });
        }
        const count = made.length;

        for (let i = 0; i < 300; i++) held.push(add());
        expect(made).toHaveLength(count + 300);
        expect(tintPixelsHeld()).toBe(TINT_COPIES * 256);
        // the copies that came first went, but for the one that was drawn again
        expect(held.map((copy) => copy.live).indexOf(true)).toBe(1);
        expect(held.slice(2, 301).some((copy) => copy.live)).toBe(false);
        expect(held.slice(301).every((copy) => copy.live)).toBe(true);
        // a copy that goes is looked at once, and one that stays twice at most
        expect(reads).toBeLessThanOrEqual(2 * 301);
    });

    it('drops every copy and all kept pixels when its Canvas renderer is destroyed', () => {
        const made = useFakeCanvases();
        const stage = createCanvasStage();
        const page = picture(256, 256);
        const id = pageId++;
        const reads = (): number => made.reduce((sum, canvas) => sum + callsOf(canvas, 'getImageData').length, 0);

        tintFrame();
        const copy = tintedRegion(page, id, 0, 0, 64, 64, 0x808080, 0);

        expect(tintPixelsHeld()).toBeGreaterThan(0);
        linkCanvasPipe(stage.renderer)?.destroy();
        expect(tintPixelsHeld()).toBe(0);
        expect(copy !== null && useCopy(copy)).toBe(false);
        // the pixels of the region are read again for the next copy
        expect(tintedRegion(page, id, 0, 0, 64, 64, 0x808080, 0)).not.toBe(copy);
        expect(reads()).toBe(2);
        expect(tintPixelsHeld()).toBe(64 * 64);
        dropTints();
        expect(tintPixelsHeld()).toBe(0);
    });
});
