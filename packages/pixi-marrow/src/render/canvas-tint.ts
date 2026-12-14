import { DOMAdapter, type ICanvasRenderingContext2D } from 'pixi.js';
import { DOCS_SITE } from '../base/errors';
import { tintPixels } from '../geometry/straight-alpha';
import { isDrawable } from './page-alpha';

/*
 * The tint of the canvas mode. A 2D context draws an image as it is: it has no color to
 * multiply a pixel by, as a vertex color does on the GPU. Its alpha is `globalAlpha`, which
 * costs nothing. A tint needs a copy of the image with every pixel multiplied, so the copies are
 * kept: one per region of a page and per color.
 *
 * - A copy holds the rectangle of one attachment, not the page. A page of 2048 by 2048 pixels
 *   is 16 MB, and a skeleton tints a few regions of it.
 * - A color is rounded to 65 steps per channel. A tint that fades then makes at most 65 copies
 *   of a region, and a step is 4 of 255: the eye sees a fade, and the pixel check sees 2.
 * - All copies together hold at most {@link TINT_BUDGET} pixels, and there are at most
 *   {@link TINT_COPIES} of them: a canvas costs memory beside its pixels. Past that the copies
 *   that wait longest for a draw go, see {@link makeRoom}.
 * - The copies and the kept pixels are dropped when a Canvas renderer is destroyed.
 *
 * A copy is made from the pixels of the region, each multiplied by the color: the same numbers
 * the GPU gets, within a byte. A dark color (tint black) is part of the same step: a channel `c`
 * becomes `c * light + (1 - c) * dark`, which is the two color tint of the shaders.
 *
 * To read pixels back from a canvas is the slow part of a copy. So the pixels of a region are
 * read once and kept, up to {@link SOURCE_BUDGET} pixels in all. A color that an animation
 * changes in every frame then costs one pass over the kept pixels for each new copy.
 *
 * A page of another origin that was loaded without CORS gives no pixels. Its copy is made with
 * blend modes of the 2D context, which leaves a lighter edge where the page is half clear, and
 * which has no dark color. The console says so once.
 */

/** The most pixels all tinted copies hold together: 8 million, which are 32 MB. */
export const TINT_BUDGET: number = 8 * 1024 * 1024;

/** The most pixels of regions that are kept to make copies from: 2 million, which are 16 MB. */
export const SOURCE_BUDGET: number = 2 * 1024 * 1024;

/**
 * The most tinted copies, and the most regions with kept pixels. Each copy is a canvas. The
 * pixel budgets alone would let 32,768 copies of 16 by 16 pixels live.
 */
export const TINT_COPIES = 4096;

/** The numbers {@link CanvasPaint.copyKeys} holds per entry. */
export const COPY_KEYS = 4;

/** What a cache knows of each thing it keeps. */
interface Kept {
    /** Its width times its height, and 0 when it holds no pixels. */
    readonly pixels: number;
    /** The frame that used it last. */
    used: number;
    /** What {@link used} was when the cache last looked for something to drop. */
    seen: number;
    /** False once it was dropped for room: who holds it asks again. */
    live: boolean;
}

/** A tinted copy of one rectangle of a page. `used` is the frame that drew it last. */
export interface TintedCopy extends Kept {
    /** The copy, as a 2D context draws it: the rectangle starts at 0, 0. */
    readonly image: CanvasImageSource;
}

/** The pixels of one rectangle of a page, read once. `used` is the frame that made a copy from it last. */
interface Source extends Kept {
    /** The pixels as the page has them. Null for a page that gives no pixels. */
    readonly straight: Uint8ClampedArray | null;
    /** The same rectangle as a 2D context takes it. Each new copy writes its pixels here. */
    readonly image: ImageData | null;
}

const copies = new Map<string, TintedCopy>();
const sources = new Map<string, Source>();
/** The pixels of all sources. */
let sourceTotal = 0;
/** True once the warning of {@link warnUnread} was given. */
let warnedUnread = false;

/** Says once that a page gives no pixels, so that its dark colors are not drawn. */
function warnUnread(): void {
    if (warnedUnread) return;
    warnedUnread = true;
    console.warn(
        `pixi-marrow: the Canvas renderer cannot read the pixels of an atlas page of another origin. Its slots with a dark color (tint black) show their light color alone. Load the page with CORS. ${DOCS_SITE}good-to-know/#canvas`,
    );
}

/** The pixels of all copies. */
let total = 0;
/** Counts the renders, so that a copy knows how long ago it was drawn. */
let frame = 0;

/**
 * One channel of a tint as the copies know it: a multiple of 4, and 255 for a channel that
 * leaves the pixel as it is.
 *
 * @example
 * tintStep(129); // 128
 * tintStep(254); // 255
 */
export function tintStep(channel: number): number {
    return channel >= 254 ? 255 : (channel + 2) & ~3;
}

/**
 * Starts a frame for the copies: what is drawn from now on counts as used in it.
 *
 * @example
 * renderer.runners.prerender.add({ prerender: tintFrame });
 */
export function tintFrame(): void {
    frame++;
}

/** The pixels all tinted copies hold at the moment, for tests and reports. */
export function tintPixelsHeld(): number {
    return total;
}

/**
 * Drops what a cache keeps until `room` more pixels fit into `budget` and one more entry fits
 * into {@link TINT_COPIES}. Returns the pixels the cache holds then.
 *
 * A map keeps its entries in the order they came in, and the walk starts at the first. An entry
 * that was used since the cache looked at it last goes to the end and stays. Any other one is
 * dropped. So the entries that wait longest go first, and a drop reads no entry that stays where
 * it is.
 */
function makeRoom<Entry extends Kept>(held: Map<string, Entry>, pixels: number, room: number, budget: number): number {
    let left = pixels;

    for (const [key, entry] of held) {
        if (left + room <= budget && held.size < TINT_COPIES) break;
        held.delete(key);
        if (entry.used > entry.seen) {
            entry.seen = entry.used;
            held.set(key, entry);
        } else {
            entry.live = false;
            left -= entry.pixels;
        }
    }

    return left;
}

/**
 * Drops every tinted copy and all kept pixels. A copy that is needed after that is made again.
 * The pipe of a Canvas renderer calls it when its renderer is destroyed.
 *
 * @example
 * dropTints();
 * console.log(tintPixelsHeld()); // 0
 */
export function dropTints(): void {
    for (const copy of copies.values()) copy.live = false;
    copies.clear();
    sources.clear();
    total = 0;
    sourceTotal = 0;
}

/**
 * Reads the pixels a context holds and keeps them under `key`. A rectangle larger than
 * {@link SOURCE_BUDGET} is read and not kept. A page of another origin gives no pixels: that is
 * kept too, so that the context is asked once.
 */
function readSource(context: ICanvasRenderingContext2D, key: string, width: number, height: number): Source {
    const pixels = width * height;
    let source: Source = { straight: null, image: null, pixels: 0, used: frame, seen: frame, live: true };

    try {
        const image = context.getImageData(0, 0, width, height);

        source = { straight: image.data.slice(), image, pixels, used: frame, seen: frame, live: true };
    } catch {
        // the pixels of a page of another origin cannot be read
    }
    if (source.pixels > SOURCE_BUDGET) return source;
    sourceTotal = makeRoom(sources, sourceTotal, source.pixels, SOURCE_BUDGET) + source.pixels;
    sources.set(key, source);

    return source;
}

/** Draws a rectangle of a page into a new canvas with every pixel tinted by a light and a dark color. */
function paintCopy(
    page: CanvasImageSource,
    id: number,
    x: number,
    y: number,
    width: number,
    height: number,
    light: number,
    dark: number,
): CanvasImageSource | null {
    const key = `${id}/${x}/${y}/${width}/${height}`;
    const known = sources.get(key);
    const canvas = DOMAdapter.get().createCanvas(width, height);
    // the canvas that reads the pixels of a region is the first copy of the region
    const context = canvas.getContext('2d', known === undefined ? { willReadFrequently: true } : undefined);
    const drawn: unknown = canvas;

    if (context === null || !isDrawable(drawn)) return null;
    // a kept source needs no image: its pixels overwrite the canvas
    if (known === undefined || known.pixels === 0) context.drawImage(page, x, y, width, height, 0, 0, width, height);
    const source = known ?? readSource(context, key, width, height);

    source.used = frame;
    if (source.image !== null && source.straight !== null) {
        tintPixels(source.image.data, light, dark, source.straight);
        context.putImageData(source.image, 0, 0);

        return drawn;
    }
    // a page of another origin: its pixels cannot be read, so the 2D context multiplies them
    if (dark !== 0) warnUnread();
    context.globalCompositeOperation = 'multiply';
    context.fillStyle = `rgb(${light >> 16},${(light >> 8) & 255},${light & 255})`;
    context.fillRect(0, 0, width, height);
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(page, x, y, width, height, 0, 0, width, height);

    return drawn;
}

/**
 * The tinted copy of a rectangle of a page, made on first use and kept. Returns null for a
 * rectangle that is larger than {@link TINT_BUDGET} or cannot be drawn: it is then drawn without
 * its tint.
 *
 * @param page The image of the page with straight alpha, see `canvas-pages.ts`.
 *
 * @param id A number that names the image of the page: another image has another number.
 * @param x The left edge of the rectangle in pixels. `y`, `width` and `height` are whole pixels too.
 * @param light The light color as 0xRRGGBB, each channel a result of {@link tintStep}.
 * @param dark The dark color in the same form. 0 is no dark color.
 *
 * @example
 * const copy = tintedRegion(image, source.uid, 0, 0, 64, 64, 0x808080, 0);
 * if (copy !== null) context.drawImage(copy.image, 0, 0);
 */
export function tintedRegion(
    page: CanvasImageSource,
    id: number,
    x: number,
    y: number,
    width: number,
    height: number,
    light: number,
    dark: number,
): TintedCopy | null {
    const key = `${id}/${x}/${y}/${width}/${height}/${light}/${dark}`;
    const known = copies.get(key);

    if (known !== undefined) {
        known.used = frame;

        return known;
    }
    const pixels = width * height;

    if (!(pixels > 0) || pixels > TINT_BUDGET) return null;
    const image = paintCopy(page, id, x, y, width, height, light, dark);

    // a copy that cannot be made takes the room of no other
    if (image === null) return null;
    total = makeRoom(copies, total, pixels, TINT_BUDGET) + pixels;
    const copy: TintedCopy = { image, pixels, used: frame, seen: frame, live: true };

    copies.set(key, copy);

    return copy;
}

/**
 * Notes that a copy was drawn in this frame, and returns whether it still lives. A copy that
 * was dropped for room must be asked for again.
 *
 * @example
 * if (copy === undefined || !useCopy(copy)) copy = tintedRegion(image, id, x, y, width, height, light, dark);
 */
export function useCopy(copy: TintedCopy): boolean {
    copy.used = frame;

    return copy.live;
}
