import { canvasUtils, DOMAdapter, Texture, type TextureSource } from 'pixi.js';
import { straightenPixels } from '../geometry/straight-alpha';
import { createPageReader, isDrawable, type PageReader } from './page-alpha';

/*
 * The atlas pages as a 2D context draws them. A 2D context takes an image with straight alpha.
 * A page that Pixi multiplies by alpha on upload is such an image, and is drawn as it is. A
 * premultiplied page is not: drawn as it is, its soft edges are dark and its additive slots are
 * dim. So a premultiplied page gets a copy with the color of every pixel divided by its alpha,
 * made once and kept until the page shows another image.
 *
 * The copy starts from the bytes of the page. A 2D canvas cannot give them back: it multiplies
 * by alpha once more and rounds, so a pixel below alpha 16 comes back black. WebGL returns the
 * bytes the image holds, see `page-alpha.ts`. Without WebGL the copy is the one Pixi makes with
 * a 2D canvas, which has those dark pixels where the page is nearly clear.
 */

/**
 * The image of a page for a 2D context, and what it was made from.
 *
 * @example
 * const page: CanvasPage = canvasPage(texture.source);
 */
export interface CanvasPage {
    /** The image with straight alpha, or null for a page that has none. */
    readonly image: CanvasImageSource | null;
    /** A number that names the image: another image of the same source has another number, and so has every other source. */
    readonly serial: number;
}

/** A page, and the state of its source when the image was made. */
interface HeldPage extends CanvasPage {
    /** `TextureSource._resourceId`: Pixi changes it when the source is resized or unloaded. */
    readonly id: number;
    /** The image of the source, which a game can replace. */
    readonly resource: unknown;
}

const held = new WeakMap<TextureSource, HeldPage>();

/** Counts the images, for {@link CanvasPage.serial}. */
let serial = 0;

/** The reader of premultiplied pages, while pages are being copied. It has a WebGL context of its own. */
let reader: PageReader | undefined;

/** Lets the WebGL context of the reader go, after the pages of one frame were copied. */
function releaseReader(): void {
    reader?.release();
    reader = undefined;
}

/** The straight copy of a premultiplied page from its exact bytes, or null when they cannot be read. */
function straightCopy(source: TextureSource): CanvasImageSource | null {
    if (reader === undefined) {
        reader = createPageReader();
        setTimeout(releaseReader, 0);
    }
    const pixels = reader.read(source, true);

    if (pixels === null) return null;
    const { width, height } = pixels;
    const canvas = DOMAdapter.get().createCanvas(width, height);
    const target = canvas.getContext('2d');
    const drawn: unknown = canvas;

    if (target === null || !isDrawable(drawn)) return null;
    const image = target.createImageData(width, height);

    image.data.set(pixels.data);
    straightenPixels(image.data);
    target.putImageData(image, 0, 0);

    return drawn;
}

/**
 * The image a 2D context draws for an atlas page, with straight alpha. Its `image` is null when
 * the page has none: a compressed texture, or a source without an image. The image is the one
 * of the source where that has straight alpha, and a copy for a premultiplied page. A copy is
 * made once, and made again when the source shows another image.
 *
 * A canvas or a video changes its pixels inside the same image. Nothing here sees that: a copy
 * and the tinted copies of such a page keep the pixels they were made from.
 *
 * @example
 * const { image } = canvasPage(texture.source);
 * if (image !== null) context.drawImage(image, 0, 0);
 */
export function canvasPage(source: TextureSource): CanvasPage {
    const known = held.get(source);
    const id = source._resourceId;
    const resource: unknown = source.resource;

    if (known !== undefined && known.id === id && known.resource === resource) return known;
    let image: CanvasImageSource | null = null;

    try {
        if (source.alphaMode === 'premultiplied-alpha') image = straightCopy(source);
        if (image === null) {
            // Pixi turns bytes in memory into a canvas, and divides by alpha where WebGL could not read
            const texture = new Texture({ source });

            image = canvasUtils.getCanvasSource(texture);
            // the texture was the way to ask: without this it would listen to the source for good
            texture.destroy(false);
        }
    } catch {
        // an image of another origin cannot be read, and one that is broken cannot be drawn
        image = null;
    }
    const page: HeldPage = { id, resource, image, serial: ++serial };

    held.set(source, page);

    return page;
}
