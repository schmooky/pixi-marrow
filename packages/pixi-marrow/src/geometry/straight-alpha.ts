/*
 * Pixels for a 2D canvas. A 2D context takes an image with straight alpha: the color of a pixel
 * is not multiplied by its alpha. The GPU path of this library wants the opposite, and many
 * atlases are exported premultiplied. These two functions turn the bytes of a page into what a
 * 2D context draws right: the color divided by the alpha, and the color times a tint.
 *
 * The bytes are red, green, blue, alpha per pixel, as `ImageData` holds them.
 */

/**
 * Divides the color of every pixel by its alpha, in place: premultiplied bytes become straight
 * ones. Each channel is rounded to the nearest byte, and cut off at 255.
 *
 * Two things a premultiplied page can hold have no straight form:
 *
 * - A color under alpha 0 adds light on the GPU. Its alpha stays 0 here, so a 2D context draws
 *   nothing for it.
 * - A color above its alpha is cut off at 255, so it is darker than the GPU shows it.
 *
 * A low alpha keeps few steps of color: at alpha 8 a channel has 9 values. A pixel that was
 * multiplied and divided again can therefore differ from the straight original, by more the
 * lower its alpha is. Such a pixel is close to clear, so the difference on the screen is small.
 *
 * @example
 * const pixels = Uint8ClampedArray.of(64, 32, 0, 128);
 * straightenPixels(pixels);
 * console.log(pixels); // 128, 64, 0, 128
 */
export function straightenPixels(data: Uint8Array | Uint8ClampedArray): void {
    for (let at = 0; at + 3 < data.length; at += 4) {
        const alpha = data[at + 3] ?? 0;

        // an opaque pixel is the same in both forms, and a clear one has no color to give back
        if (alpha === 255 || alpha === 0) continue;
        const up = 255 / alpha;

        data[at] = Math.min(255, Math.round((data[at] ?? 0) * up));
        data[at + 1] = Math.min(255, Math.round((data[at + 1] ?? 0) * up));
        data[at + 2] = Math.min(255, Math.round((data[at + 2] ?? 0) * up));
    }
}

/** What the tint of {@link tintPixels} makes of each value of the red, the green and the blue channel. */
const tintTable = new Uint8Array(768);

/**
 * Tints every pixel as the two color tint of Spine does: a channel `c` of a pixel becomes
 * `c * light + (1 - c) * dark`. White in the image becomes the light color and black the dark
 * color. With a dark color of black that is the pixel times the light color. The alpha stays.
 * Each channel is rounded to the nearest byte, which is what the GPU gives within one step.
 *
 * A channel has 256 values, so the function works out the result of each value once. A pixel
 * then costs three lookups.
 *
 * @param data The pixels that get the result.
 * @param light The light color as 0xRRGGBB. 0xffffff leaves a pixel as it is.
 * @param dark The dark color as 0xRRGGBB. 0 is no dark color.
 *
 * @param from The pixels to tint. Without it `data` is tinted in place.
 *
 * @example
 * const pixels = Uint8ClampedArray.of(200, 100, 50, 255);
 * tintPixels(pixels, 0x80ff00, 0);
 * console.log(pixels); // 100, 100, 0, 255
 */
export function tintPixels(
    data: Uint8Array | Uint8ClampedArray,
    light: number,
    dark: number,
    from: Uint8Array | Uint8ClampedArray = data,
): void {
    for (let shift = 16, base = 0; shift >= 0; shift -= 8, base += 256) {
        const lightChannel = (light >> shift) & 255;
        const darkChannel = (dark >> shift) & 255;

        for (let value = 0; value < 256; value++) {
            tintTable[base + value] = Math.round((value * lightChannel + (255 - value) * darkChannel) / 255);
        }
    }
    const end = Math.min(data.length, from.length);

    for (let at = 0; at + 3 < end; at += 4) {
        data[at] = tintTable[from[at] ?? 0] ?? 0;
        data[at + 1] = tintTable[256 + (from[at + 1] ?? 0)] ?? 0;
        data[at + 2] = tintTable[512 + (from[at + 2] ?? 0)] ?? 0;
        data[at + 3] = from[at + 3] ?? 0;
    }
}
