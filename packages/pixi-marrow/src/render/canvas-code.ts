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

/**
 * The pause before the second try to load the code, in milliseconds. Every pause after it is
 * twice as long as the one before, up to 64 times this one.
 */
export const CANVAS_RETRY_MS = 1000;

let loaded: CanvasCode | undefined;
let loading: Promise<void> | undefined;
/** The pause before the next try. 0 while no load has failed. */
let pause = 0;

/** Imports the chunk. After a load that failed it warns, the first time, and tries again after a pause. */
function load(): Promise<void> {
    return import('./canvas-paint').then(
        ({ canvasMode }) => {
            loaded = canvasMode;
        },
        (cause: unknown) => {
            if (pause === 0) {
                console.warn(
                    'pixi-marrow: the code of the canvas mode did not load. No skeleton draws without it.',
                    cause,
                );
            }
            pause = Math.min(pause * 2 || CANVAS_RETRY_MS, CANVAS_RETRY_MS * 64);

            return new Promise<void>((resolve) => setTimeout(resolve, pause)).then(load);
        },
    );
}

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
 * before. It never rejects and asks for the chunk once, however often it is called. After a load
 * that failed, the console warns once, and the chunk is asked for again after a pause, see
 * {@link CANVAS_RETRY_MS}. A view draws nothing on a Canvas renderer while the code is missing.
 *
 * @example
 * await loadCanvasCode();
 * console.log(canvasCode() !== undefined); // true
 */
export function loadCanvasCode(): Promise<void> {
    loading ??= load();

    return loading;
}
