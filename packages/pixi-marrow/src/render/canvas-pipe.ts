import type { CanvasRenderer, InstructionSet, Renderer } from 'pixi.js';
import { i32 } from '../geometry/read';
import { drawRun } from './canvas-draw';
import type { CanvasBody, CanvasTail } from './canvas-paint';
import { dropTints, tintFrame } from './canvas-tint';

/*
 * The render pipe of the canvas mode: what the Canvas renderer of Pixi calls for a skeleton.
 *
 * Pixi collects its pipes when a renderer is created, from the extensions that are registered by
 * then. This library registers nothing when it is imported, and this code loads on demand. So
 * the pipe is put into a renderer the first time that renderer is about to draw a skeleton, see
 * {@link linkCanvasPipe}.
 */

/** The name of the render pipe that draws a skeleton with a 2D context. */
export const CANVAS_PIPE = 'marrow-canvas';

/** Whether a renderer is the Canvas renderer of Pixi: it has the system that holds the 2D context. */
const isCanvasRenderer = (renderer: Renderer): renderer is CanvasRenderer => 'canvasContext' in renderer;

/**
 * The pipe of one Canvas renderer. Pixi calls it by the pipe protocol:
 *
 * - `addRenderable` when it builds the instructions of a render group. A skeleton is one
 *   instruction of its own, as a `Graphics` is: it ends the batch of sprites before it.
 * - `execute` when it runs that instruction: the skeleton is drawn then, from the vertex ranges
 *   and the pose its view holds at that moment.
 *
 * Nothing is kept per skeleton, so a pose, a color or a draw order never makes Pixi build the
 * instructions again.
 *
 * @example
 * const pipe = linkCanvasPipe(renderer);
 * pipe.addRenderable(body, instructionSet);
 */
export class CanvasPipe {
    private renderer: CanvasRenderer | null;

    constructor(renderer: CanvasRenderer) {
        this.renderer = renderer;
    }

    /** Ends the batch before the skeleton and adds it as an instruction. */
    addRenderable(body: CanvasBody | CanvasTail, instructionSet: InstructionSet): void {
        this.renderer?.renderPipes.batch.break(instructionSet);
        instructionSet.add(body);
    }

    /** A draw reads the view as it is: there is nothing to write before it. */
    updateRenderable(): void {}

    /** The instruction of a skeleton holds for every pose. */
    validateRenderable(): boolean {
        return false;
    }

    /** A skeleton keeps nothing in the pipe. */
    destroyRenderable(): void {}

    /**
     * Draws the slots of a body or of a tail. A body draws up to the first container that is
     * attached between two slots, a tail from its container up to the next one.
     */
    execute(body: CanvasBody | CanvasTail): void {
        const { renderer } = this;
        const { paint, index } = body;
        const { seen, stats } = paint.options;

        if (renderer === null || !body.isRenderable) return;
        const from = index < 0 ? 0 : i32(seen.cuts, index);
        const to = index + 1 < seen.cutCount ? i32(seen.cuts, index + 1) : seen.count;
        const images = drawRun(renderer, paint, body, Math.min(from, seen.count), to);

        // the body draws first: it starts the count of the frame, and its tails add to it
        stats.drawCalls = index < 0 ? images : stats.drawCalls + images;
    }

    /** Pixi calls this when the renderer is destroyed. The tinted copies go with it. */
    destroy(): void {
        this.renderer = null;
        dropTints();
    }
}

/**
 * The pipe of the canvas mode in a renderer. The first call for a renderer creates the pipe and
 * puts it where Pixi looks its pipes up. A renderer that is not the Canvas renderer gets none.
 *
 * @example
 * body.onRender = (renderer) => linkCanvasPipe(renderer);
 */
export function linkCanvasPipe(renderer: Renderer): CanvasPipe | undefined {
    const found: unknown = Reflect.get(renderer.renderPipes, CANVAS_PIPE);

    if (found instanceof CanvasPipe) return found;
    if (!isCanvasRenderer(renderer)) return undefined;
    const pipe = new CanvasPipe(renderer);

    // what a renderer does with the pipes it finds at its creation
    Reflect.set(renderer.renderPipes, CANVAS_PIPE, pipe);
    renderer.runners.destroy.add(pipe);
    // the tinted copies count their age in renders
    renderer.runners.prerender.add({ prerender: tintFrame });

    return pipe;
}
