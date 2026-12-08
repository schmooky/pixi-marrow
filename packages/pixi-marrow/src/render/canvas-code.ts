import type { Bounds, Container, TextureSource } from 'pixi.js';
import type { SkeletonModel } from '../model/model';
import type { CanvasPaint } from './canvas-paint';
import type { DrawGate } from './gate';
import type { ViewStats } from './stats';
import type { VisibleList } from './visible';

/*
 * The code of the canvas mode, and when it is there. Only the Canvas renderer of Pixi needs it,
 * so it is a chunk of its own that loads on demand: the pipe that draws a skeleton with a 2D
 * context, the mapping of triangles, the tint cache and the pages with straight alpha. A view
 * asks for the chunk when a Canvas renderer is about to draw it, and draws nothing until the
 * chunk is there. An application on WebGL or WebGPU never loads it.
 */

/** What a {@link CanvasPaint} is created with. */
export interface CanvasPaintOptions {
    /** Where the body goes. */
    readonly container: Container;
    /** The view, which is asked before every draw. */
    readonly gate: DrawGate;
    /** The texture source of every atlas page, in page order. */
    readonly pages: readonly TextureSource[];
    /** The skeleton: its version, the blend modes and the bones of its slots. */
    readonly model: SkeletonModel;
    /** The visible slots of the skeleton, which the view keeps up to date. */
    readonly seen: VisibleList;
    /** The counters of the view. */
    readonly stats: ViewStats;
    /** The bounds of what is visible. Pixi asks for them when it culls or measures. */
    readonly measure: () => Bounds;
}

/** What draws in the canvas mode. See `canvas-paint.ts`. */
export interface CanvasCode {
    /** Creates the display object of one view for the Canvas renderer. */
    createPaint(options: CanvasPaintOptions): CanvasPaint;
}

let loaded: CanvasCode | undefined;
let loading: Promise<void> | undefined;

/**
 * The code of the canvas mode, or undefined while it is not loaded.
 *
 * @example
 * const paint = canvasCode()?.createPaint({ container, gate, pages, model, seen, stats, measure });
 */
export function canvasCode(): CanvasCode | undefined {
    return loaded;
}

/**
 * Loads the code of the canvas mode. Resolves when it is there, and at once when it was loaded
 * before. It never rejects: a view draws nothing on a Canvas renderer while the code is missing.
 * A call after a load that failed tries again.
 *
 * @example
 * await loadCanvasCode();
 * console.log(canvasCode() !== undefined); // true, unless the chunk did not load
 */
export function loadCanvasCode(): Promise<void> {
    loading ??= import('./canvas-paint').then(
        ({ canvasMode }) => {
            loaded = canvasMode;
        },
        () => {
            loading = undefined;
        },
    );

    return loading;
}
