import type { CanvasRenderer } from 'pixi.js';
import type { Affine } from '../geometry/canvas-map';
import { f64, i16, i32 } from '../geometry/read';
import type { PoseState } from '../pose/state';
import type { CanvasPaint } from './canvas-paint';
import { clipCode } from './clip-code';

/*
 * A clipping attachment in the canvas mode. The other modes cut triangles or draw a mask. A 2D
 * context clips by itself: the polygon becomes its clip path, and what is drawn until the clip
 * ends shows inside it alone. The polygon is the one the official clipper of the model's version
 * would cut with, see `clip-shape.ts`, so a clip of 4.3 that turns the other way keeps what is
 * outside of it here too.
 */

/** The deform of a slot that has none. */
const NO_DEFORM = new Float64Array(0);

/** Half the side of a square around every skeleton: an inverse clip keeps the square without the polygon. */
const FAR = 1e7;

/**
 * Makes the polygon of a clipping attachment the clip path of a 2D context, in the pose of the
 * view. The caller saves the context before and restores it where the clip ends.
 *
 * @param slot The slot that holds the clipping attachment.
 * @param base From the skeleton to the pixels of the canvas, as `setTransform` takes it.
 *
 * @example
 * context.save();
 * clipTo(context, paint, state, slot, base);
 * // draw what the attachment clips
 * context.restore();
 */
export function clipTo(
    context: CanvasRenderer['canvasContext']['activeContext'],
    paint: CanvasPaint,
    state: PoseState,
    slot: number,
    base: Affine,
): void {
    const { model, seen } = paint.options;
    const attachment = seen.shown[slot];
    const shape = clipCode()?.shape;

    context.setTransform(f64(base, 0), f64(base, 1), f64(base, 2), f64(base, 3), f64(base, 4), f64(base, 5));
    context.beginPath();
    if (shape === undefined || attachment?.type !== 'clipping') {
        // the view throws before a clip without its code reaches a draw: an empty path shows nothing
        context.clip();

        return;
    }
    shape.compute(
        model.version,
        attachment,
        state.world,
        i16(model.slots.bones, slot),
        state.deform[slot] ?? NO_DEFORM,
        i32(state.deformLengths, slot),
    );
    const { polygon, vertexCount, inverse } = shape;

    // a hull without area has two vertices: it keeps nothing, and its inverse keeps all
    for (let i = 0; i < vertexCount && vertexCount > 2; i++) {
        if (i === 0) context.moveTo(f64(polygon, 0), f64(polygon, 1));
        else context.lineTo(f64(polygon, i * 2), f64(polygon, i * 2 + 1));
    }
    context.closePath();
    if (!inverse) {
        context.clip();

        return;
    }
    // what is outside of the polygon: a square around everything, with the polygon as a hole
    context.rect(-FAR, -FAR, FAR * 2, FAR * 2);
    context.clip('evenodd');
}
