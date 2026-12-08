import { describe, expect, it } from 'vitest';
import { straightenPixels, tintPixels } from '../../src/geometry/straight-alpha';

/*
 * A 2D context draws an image with straight alpha and has no vertex color. The canvas mode
 * therefore turns the pixels of a premultiplied page back, and tints a copy of a region on the CPU.
 */

/** A pixel as an image with premultiplied alpha stores it: every channel times alpha, rounded. */
const premultiplied = (r: number, g: number, b: number, a: number): number[] => [
    Math.round((r * a) / 255),
    Math.round((g * a) / 255),
    Math.round((b * a) / 255),
    a,
];

describe('straightenPixels', () => {
    it('divides the color of a pixel by its alpha', () => {
        const data = Uint8ClampedArray.of(100, 50, 25, 128, 64, 64, 64, 64);

        straightenPixels(data);
        expect([...data]).toEqual([199, 100, 50, 128, 255, 255, 255, 64]);
    });

    it('leaves an opaque pixel and a clear pixel as they are', () => {
        const data = Uint8ClampedArray.of(10, 20, 30, 255, 7, 8, 9, 0);

        straightenPixels(data);
        expect([...data]).toEqual([10, 20, 30, 255, 7, 8, 9, 0]);
    });

    it('gives a color back within the step that the premultiplied byte can hold', () => {
        for (const alpha of [1, 2, 16, 77, 128, 200, 254]) {
            for (const color of [0, 1, 60, 127, 200, 255]) {
                const data = Uint8ClampedArray.from(premultiplied(color, color, color, alpha));

                straightenPixels(data);
                // one step of the premultiplied byte is 255 / alpha steps of the color
                expect(Math.abs(Number(data[0]) - color)).toBeLessThanOrEqual(Math.ceil(255 / alpha / 2));
                expect(data[3]).toBe(alpha);
            }
        }
    });

    it('cuts a color off at 255 where the image holds more color than alpha', () => {
        // no premultiplied image holds this pixel, and an additive trick does
        const data = Uint8ClampedArray.of(200, 100, 0, 100);

        straightenPixels(data);
        expect([...data]).toEqual([255, 255, 0, 100]);
    });

    it('takes a plain byte array and ignores bytes behind the last whole pixel', () => {
        const data = Uint8Array.of(51, 51, 51, 100, 9, 9);

        straightenPixels(data);
        expect([...data]).toEqual([130, 130, 130, 100, 9, 9]);
    });
});

describe('tintPixels', () => {
    it('multiplies every channel by the light color and keeps the alpha', () => {
        const data = Uint8ClampedArray.of(200, 100, 50, 255, 255, 255, 255, 40);

        tintPixels(data, 0x80ff00, 0);
        expect([...data]).toEqual([100, 100, 0, 255, 128, 255, 0, 40]);
    });

    it('leaves the pixels as they are with a white light color and no dark color', () => {
        const before = Uint8ClampedArray.from({ length: 64 }, (_, i) => (i * 37) % 256);
        const data = Uint8ClampedArray.from(before);

        tintPixels(data, 0xffffff, 0);
        expect([...data]).toEqual([...before]);
    });

    it('shows the dark color where the image is black and the light color where it is white', () => {
        const data = Uint8ClampedArray.of(0, 0, 0, 255, 255, 255, 255, 255, 128, 128, 128, 77);

        tintPixels(data, 0xffcc00, 0x402010);
        expect([...data.subarray(0, 4)]).toEqual([0x40, 0x20, 0x10, 255]);
        expect([...data.subarray(4, 8)]).toEqual([0xff, 0xcc, 0x00, 255]);
        // halfway between the two, as the two color tint of the shaders is
        expect([...data.subarray(8, 12)]).toEqual([160, 118, 8, 77]);
    });

    it('is the two color tint of Spine for every channel value: c * light + (1 - c) * dark', () => {
        for (let c = 0; c < 256; c += 5) {
            const data = Uint8ClampedArray.of(c, c, c, 255);

            tintPixels(data, 0xc86432, 0x0a141e);
            expect(data[0]).toBe(Math.round((c * 0xc8 + (255 - c) * 0x0a) / 255));
            expect(data[1]).toBe(Math.round((c * 0x64 + (255 - c) * 0x14) / 255));
            expect(data[2]).toBe(Math.round((c * 0x32 + (255 - c) * 0x1e) / 255));
        }
    });

    it('writes the tint of other pixels and leaves those as they are', () => {
        const from = Uint8ClampedArray.of(200, 100, 50, 128, 255, 255, 255, 40);
        const data = new Uint8ClampedArray(8);

        tintPixels(data, 0x80ff00, 0, from);
        expect([...data]).toEqual([100, 100, 0, 128, 128, 255, 0, 40]);
        expect([...from]).toEqual([200, 100, 50, 128, 255, 255, 255, 40]);
        // the same pixels give another tint: nothing of the first one stays
        tintPixels(data, 0xffffff, 0x000080, from);
        expect([...data]).toEqual([200, 100, 153, 128, 255, 255, 255, 40]);
    });

    it('stops at the end of the shorter of the two', () => {
        const data = Uint8ClampedArray.of(1, 2, 3, 4, 5, 6, 7, 8);

        tintPixels(data, 0x808080, 0, Uint8ClampedArray.of(255, 255, 255, 255));
        expect([...data]).toEqual([128, 128, 128, 255, 5, 6, 7, 8]);
    });
});
