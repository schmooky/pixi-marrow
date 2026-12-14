import type { CanvasRenderer, TextureSource, ViewContainer } from 'pixi.js';
import { type Affine, affineFits, composeAffine, growTriangle, triangleAffine } from '../geometry/canvas-map';
import { f32, f64, i16, i32 } from '../geometry/read';
import type { PoseState } from '../pose/state';
import { clipTo } from './canvas-clip';
import { canvasPage } from './canvas-pages';
import type { CanvasPaint } from './canvas-paint';
import { COPY_KEYS, tintedRegion, tintStep, useCopy } from './canvas-tint';
import { colorByte } from './colors';
import { u8 } from './read';
import { STATIC_STRIDE, type Template } from './template';
import { NO_CLIP } from './visible';

/*
 * How the canvas mode draws a skeleton: the visible entries in draw order, each from its vertex
 * range, with the 2D context of the Canvas renderer.
 *
 * - A region attachment is one `drawImage` of its rectangle of the page, under the transform
 *   that puts three of its corners where the pose put them. A region that the atlas rotated
 *   needs nothing else: its texture coordinates say where its corners are in the page.
 * - A mesh that does not bend is one `drawImage` too: every vertex lies where one transform
 *   puts it, see `affineFits`. The image is clipped to the triangles of the mesh.
 * - A mesh that bends is one `drawImage` per triangle, each clipped to its triangle, see
 *   `triangleAffine`. The 2D context smooths the edge of a clip, so each triangle is grown by
 *   {@link GROW} of a pixel: without that the background shows between two triangles.
 * - The alpha of a slot is `globalAlpha`. A tint and a dark color draw from a tinted copy of
 *   the region, see `canvas-tint.ts`.
 * - A slot that adds, multiplies or screens draws with `lighter`, `multiply` or `screen`.
 * - A clipping attachment is a clip path of the 2D context, see `canvas-clip.ts`.
 *
 * The scratch arrays below belong to one draw at a time: a draw runs to its end before the next.
 */

/** How far a triangle of a bending mesh grows on the screen, in pixels of the canvas. */
export const GROW = 0.5;

/** How far a vertex may lie from where one transform puts it for its mesh to count as not bent, in pixels of the canvas. */
export const RIGID_FIT = 0.1;

/** A screen triangle with less area than this, in square pixels, shows nothing and is not drawn. */
const LEAST_AREA = 1e-3;

/** The composite operation of a slot blend mode above normal: additive, multiply, screen. */
const SLOT_OPERATIONS: readonly GlobalCompositeOperation[] = ['source-over', 'lighter', 'multiply', 'screen'];

/** The tint that changes no color. */
const WHITE = 0xffffff;

/** From the skeleton to the pixels of the canvas. */
const base: Affine = new Float64Array(6);
/** From the pixels of a page to the skeleton, for one triangle. */
const local: Affine = new Float64Array(6);
/** From the pixels of a page to the pixels of the canvas. */
const full: Affine = new Float64Array(6);
/** The width and the height of the page of the entry that is drawn. */
const size = new Float64Array(2);
/** The corners of one triangle on the canvas. */
const corners = new Float64Array(6);
const grow = Float64Array.of(GROW);
const fit = new Float64Array(1);
/** The rectangle of the entry that is drawn, in pixels of its page: x, y, width, height. */
const box = new Int32Array(4);

/** The alpha and the tint of the display object and of what is above it: alpha from 0 to 1, then red, green and blue from 0 to 255. */
const tone = new Float64Array(4);
/** The blend mode of the display object, which a slot that blends normally draws with. */
let plain: GlobalCompositeOperation = 'source-over';
/** The blend mode and the alpha the context has now. -1 is an alpha that is not known. */
let operation: GlobalCompositeOperation = plain;
let shown = -1;

/** The system of the Canvas renderer that holds the 2D context, and that context. */
type ContextSystem = CanvasRenderer['canvasContext'];
type Context = ContextSystem['activeContext'];

/**
 * Writes the rectangle of the page that the vertices of an entry lie in, into {@link box}. With
 * `pad` it is the whole pixels around them and one more on every side, which a smoothed texel
 * reads. Without it the bounds are rounded: the corners of a region lie on whole pixels.
 */
function entryBox(template: Template, entry: number, pad: boolean): void {
    const { statics } = template;
    const first = i32(template.first, entry);
    const end = first + i32(template.counts, entry);
    const width = f64(size, 0);
    const height = f64(size, 1);
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;

    for (let vertex = first; vertex < end; vertex++) {
        const u = f32(statics, vertex * STATIC_STRIDE) * width;
        const v = f32(statics, vertex * STATIC_STRIDE + 1) * height;

        if (u < left) left = u;
        if (u > right) right = u;
        if (v < top) top = v;
        if (v > bottom) bottom = v;
    }
    const x = Math.max(0, pad ? Math.floor(left) - 1 : Math.round(left));
    const y = Math.max(0, pad ? Math.floor(top) - 1 : Math.round(top));

    box[0] = x;
    box[1] = y;
    box[2] = Math.min(width, pad ? Math.ceil(right) + 1 : Math.round(right)) - x;
    box[3] = Math.min(height, pad ? Math.ceil(bottom) + 1 : Math.round(bottom)) - y;
}

/** Draws the rectangle of {@link box} from an image, where the transform of the context puts it. */
function drawBox(context: Context, image: CanvasImageSource, copied: boolean): void {
    const x = i32(box, 0);
    const y = i32(box, 1);
    const width = i32(box, 2);
    const height = i32(box, 3);

    // a tinted copy holds the rectangle alone
    context.drawImage(image, copied ? 0 : x, copied ? 0 : y, width, height, x, y, width, height);
}

/** Sets the transform of a context from six numbers. */
function transform(context: Context, to: Affine): void {
    context.setTransform(f64(to, 0), f64(to, 1), f64(to, 2), f64(to, 3), f64(to, 4), f64(to, 5));
}

/**
 * Draws a mesh that does not bend as one image, clipped to its triangles. Returns false and
 * draws nothing for a mesh that bends: a vertex lies off the transform of its first triangle.
 */
function drawRigid(
    context: Context,
    template: Template,
    entry: number,
    image: CanvasImageSource,
    copied: boolean,
): boolean {
    const { positions, statics } = template;
    const triangles = template.triangles[entry];
    const first = i32(template.first, entry);
    const count = i32(template.counts, entry);
    const width = f64(size, 0);
    const height = f64(size, 1);

    if (triangles === undefined || triangles.length < 3) return true;
    const a = first + +(triangles[0] as number);
    const b = first + +(triangles[1] as number);
    const c = first + +(triangles[2] as number);

    if (!triangleAffine(positions, a * 2, b * 2, c * 2, statics, a * 3, b * 3, c * 3, size, local)) return false;
    if (!affineFits(local, positions, first, statics, STATIC_STRIDE, count, size, fit)) return false;
    composeAffine(base, local, full);
    context.save();
    transform(context, full);
    context.beginPath();
    for (let t = 0; t + 2 < triangles.length; t += 3) {
        const p0 = (first + +(triangles[t] as number)) * STATIC_STRIDE;
        const p1 = (first + +(triangles[t + 1] as number)) * STATIC_STRIDE;
        const p2 = (first + +(triangles[t + 2] as number)) * STATIC_STRIDE;
        const u0 = f32(statics, p0) * width;
        const v0 = f32(statics, p0 + 1) * height;
        const u1 = f32(statics, p1) * width;
        const v1 = f32(statics, p1 + 1) * height;
        const u2 = f32(statics, p2) * width;
        const v2 = f32(statics, p2 + 1) * height;
        // every triangle turns the same way, so that the fill rule joins them into one area
        const turns = (u1 - u0) * (v2 - v0) - (u2 - u0) * (v1 - v0) < 0;

        context.moveTo(u0, v0);
        context.lineTo(turns ? u2 : u1, turns ? v2 : v1);
        context.lineTo(turns ? u1 : u2, turns ? v1 : v2);
        context.closePath();
    }
    context.clip();
    drawBox(context, image, copied);
    context.restore();

    return true;
}

/** Draws the triangles of a mesh that bends, one image each. Returns how many it drew. */
function drawBent(
    context: Context,
    template: Template,
    entry: number,
    image: CanvasImageSource,
    copied: boolean,
): number {
    const { positions, statics } = template;
    const triangles = template.triangles[entry];
    const first = i32(template.first, entry);
    const a = f64(base, 0);
    const b = f64(base, 1);
    const c = f64(base, 2);
    const d = f64(base, 3);
    const e = f64(base, 4);
    const f = f64(base, 5);
    let drawn = 0;

    if (triangles === undefined) return 0;
    for (let t = 0; t + 2 < triangles.length; t += 3) {
        const i0 = first + +(triangles[t] as number);
        const i1 = first + +(triangles[t + 1] as number);
        const i2 = first + +(triangles[t + 2] as number);

        if (!triangleAffine(positions, i0 * 2, i1 * 2, i2 * 2, statics, i0 * 3, i1 * 3, i2 * 3, size, local)) continue;
        for (let k = 0; k < 3; k++) {
            const at = (k === 0 ? i0 : k === 1 ? i1 : i2) * 2;
            const x = f32(positions, at);
            const y = f32(positions, at + 1);

            corners[k * 2] = a * x + c * y + e;
            corners[k * 2 + 1] = b * x + d * y + f;
        }
        const x0 = f64(corners, 0);
        const y0 = f64(corners, 1);
        const area = (f64(corners, 2) - x0) * (f64(corners, 5) - y0) - (f64(corners, 4) - x0) * (f64(corners, 3) - y0);

        if (Math.abs(area) < LEAST_AREA) continue;
        growTriangle(corners, 0, grow);
        composeAffine(base, local, full);
        context.save();
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.beginPath();
        context.moveTo(f64(corners, 0), f64(corners, 1));
        context.lineTo(f64(corners, 2), f64(corners, 3));
        context.lineTo(f64(corners, 4), f64(corners, 5));
        context.clip();
        transform(context, full);
        drawBox(context, image, copied);
        context.restore();
        drawn++;
    }

    return drawn;
}

/**
 * The tinted copy of the rectangle of an entry, kept per entry so that a frame with the same
 * colors asks no cache. Returns the image to draw, or undefined for a copy that cannot be made:
 * the entry then draws from its page.
 *
 * @param id The number of the image of the page.
 * @param light The light color and `dark` the dark color, as `tintedRegion` takes them.
 */
function tinted(
    paint: CanvasPaint,
    entry: number,
    frame: number,
    page: CanvasImageSource,
    id: number,
    light: number,
    dark: number,
): CanvasImageSource | undefined {
    const { copies, copyKeys } = paint;
    const at = entry * COPY_KEYS;
    let copy = copies[entry];

    if (
        copy === undefined ||
        copyKeys[at] !== light ||
        copyKeys[at + 1] !== dark ||
        copyKeys[at + 2] !== frame ||
        copyKeys[at + 3] !== id ||
        !useCopy(copy)
    ) {
        copy = tintedRegion(page, id, i32(box, 0), i32(box, 1), i32(box, 2), i32(box, 3), light, dark) ?? undefined;
        copies[entry] = copy;
        copyKeys[at] = light;
        copyKeys[at + 1] = dark;
        copyKeys[at + 2] = frame;
        copyKeys[at + 3] = id;
    }

    return copy?.image;
}

/**
 * The dark color of a slot as the tinted copies know it, or 0 for a slot without one. The tint
 * of a container does not change a dark color: the shaders of the other modes leave it too.
 */
function darkOf(paint: CanvasPaint, state: PoseState, slot: number): number {
    const { darkColors } = state;

    if (u8(paint.options.model.slots.hasDark, slot) === 0) return 0;

    return (
        (tintStep(colorByte(f64(darkColors, slot * 3))) << 16) |
        (tintStep(colorByte(f64(darkColors, slot * 3 + 1))) << 8) |
        tintStep(colorByte(f64(darkColors, slot * 3 + 2)))
    );
}

/** Draws a region as one image: three of its corners say where the image goes. */
function drawQuad(context: Context, template: Template, entry: number, image: CanvasImageSource, copied: boolean) {
    const { positions, statics } = template;
    const at = i32(template.first, entry);

    if (
        !triangleAffine(positions, at * 2, at * 2 + 2, at * 2 + 4, statics, at * 3, at * 3 + 3, at * 3 + 6, size, local)
    ) {
        return 0;
    }
    composeAffine(base, local, full);
    transform(context, full);
    drawBox(context, image, copied);

    return 1;
}

/** Brings the blend mode, the alpha and the smoothing of the context in line with an entry. */
function style(context: Context, system: ContextSystem, mode: number, opacity: number, smooth: boolean): void {
    // an additive slot adds under a display object that blends normally, as the batch does
    const wanted = mode === 0 || (mode === 1 && plain !== 'source-over') ? plain : (SLOT_OPERATIONS[mode] ?? plain);

    if (wanted !== operation) {
        operation = wanted;
        context.globalCompositeOperation = wanted;
    }
    if (opacity !== shown) {
        shown = opacity;
        context.globalAlpha = Math.min(opacity, 1);
    }
    if (context[system.smoothProperty] !== smooth) context[system.smoothProperty] = smooth;
}

/** Draws one visible entry. Returns the images it drew. */
function drawEntry(
    context: Context,
    system: ContextSystem,
    paint: CanvasPaint,
    template: Template,
    state: PoseState,
    entry: number,
    source: TextureSource,
): number {
    const { light } = template;
    const slot = i32(template.slots, entry);
    const { image, serial } = canvasPage(source);
    const opacity = (u8(light, entry * 4 + 3) / 255) * f64(tone, 0);

    // a page without an image draws nothing
    if (image === null || opacity <= 0) return 0;
    const mode = u8(paint.options.model.slots.blendModes, slot);
    const quad = template.sources[entry] == null && template.triangles[entry]?.length === 6;
    const color =
        (tintStep((u8(light, entry * 4) * f64(tone, 1)) / 255) << 16) |
        (tintStep((u8(light, entry * 4 + 1) * f64(tone, 2)) / 255) << 8) |
        tintStep((u8(light, entry * 4 + 2) * f64(tone, 3)) / 255);

    size[0] = source.pixelWidth;
    size[1] = source.pixelHeight;
    entryBox(template, entry, !quad);
    if (!(i32(box, 2) > 0 && i32(box, 3) > 0)) return 0;
    style(context, system, mode, opacity, source.style.scaleMode !== 'nearest');
    const dark = darkOf(paint, state, slot);
    const copy =
        color === WHITE && dark === 0
            ? undefined
            : tinted(paint, entry, i32(template.frames, entry), image, serial, color, dark);
    const drawn = copy ?? image;
    const copied = copy !== undefined;

    if (quad) return drawQuad(context, template, entry, drawn, copied);
    if (drawRigid(context, template, entry, drawn, copied)) return 1;

    return drawBent(context, template, entry, drawn, copied);
}

/**
 * Reads where and how Pixi placed a display object, for the run that starts: the transform to
 * the pixels of the canvas, the alpha, the tint and the blend mode. Returns false for a display
 * object that shows nothing.
 */
function begin(renderer: CanvasRenderer, place: ViewContainer): boolean {
    const system = renderer.canvasContext;
    const context = system.activeContext;
    const world = renderer.globalUniforms.globalUniformData?.worldColor ?? 0xffffffff;
    const group = place.groupColorAlpha;
    const filter: unknown = Reflect.get(renderer, 'filter');
    const fade: unknown = typeof filter === 'object' && filter !== null ? Reflect.get(filter, 'alphaMultiplier') : 1;
    const alpha = ((world >>> 24) / 255) * ((group >>> 24) / 255) * (typeof fade === 'number' ? fade : 1);

    if (alpha <= 0) return false;
    tone[0] = alpha;
    // Pixi keeps a color as blue, green, red
    tone[1] = ((group & 255) * (world & 255)) / 255;
    tone[2] = (((group >> 8) & 255) * ((world >> 8) & 255)) / 255;
    tone[3] = (((group >> 16) & 255) * ((world >> 16) & 255)) / 255;
    // Pixi works the transform out: the render group, the resolution and the target
    system.setContextTransform(place.groupTransform, renderer.roundPixels || place.roundPixels);
    const placed = context.getTransform();

    base[0] = placed.a;
    base[1] = placed.b;
    base[2] = placed.c;
    base[3] = placed.d;
    base[4] = placed.e;
    base[5] = placed.f;
    // the tolerance of a mesh that does not bend, from pixels of the canvas to units of the skeleton
    fit[0] = RIGID_FIT / Math.max(Math.sqrt(Math.abs(placed.a * placed.d - placed.b * placed.c)), 1e-6);
    system.setBlendMode(place.groupBlendMode);
    plain = context.globalCompositeOperation;
    operation = plain;
    shown = -1;

    return true;
}

/** Leaves the clip of the run, if there is one, and enters the clip of slot `to`, if that is one. */
function changeClip(context: Context, paint: CanvasPaint, state: PoseState, from: number, to: number): void {
    if (from !== NO_CLIP) {
        context.restore();
        // the context is back at the state before the clip
        operation = plain;
        shown = -1;
    }
    if (to === NO_CLIP) return;
    if (operation !== plain) {
        operation = plain;
        context.globalCompositeOperation = plain;
    }
    context.save();
    clipTo(context, paint, state, to, base);
}

/**
 * Draws the visible entries `from` up to `to` of a view with the 2D context of a Canvas
 * renderer, where Pixi placed a display object of the view. Returns the images it drew.
 *
 * The context is left with the alpha, the blend mode and no clip, as Pixi's own pipes leave it.
 * Its transform is whatever the last image needed: every pipe of Pixi sets its own.
 *
 * @param place The display object: its transform, tint and blend mode inside the render group.
 *
 * @example
 * const images = drawRun(renderer, paint, paint.body, 0, seen.count);
 */
export function drawRun(
    renderer: CanvasRenderer,
    paint: CanvasPaint,
    place: ViewContainer,
    from: number,
    to: number,
): number {
    const { template, state } = paint;
    const { seen, pages } = paint.options;
    const system = renderer.canvasContext;
    const context = system.activeContext;

    if (template === undefined || state === undefined || to <= from || !begin(renderer, place)) return 0;
    let clip = NO_CLIP;
    let images = 0;

    for (let i = from; i < to; i++) {
        const entry = i32(seen.list, i);
        const cut = i16(seen.clips, i);
        const source = pages[i32(template.pages, entry)];

        if (cut !== clip) {
            changeClip(context, paint, state, clip, cut);
            clip = cut;
        }
        // a hollow entry has no vertex
        if (source !== undefined && i32(template.counts, entry) > 0) {
            images += drawEntry(context, system, paint, template, state, entry, source);
        }
    }
    if (clip !== NO_CLIP) context.restore();
    context.globalAlpha = 1;
    context.globalCompositeOperation = plain;

    return images;
}
