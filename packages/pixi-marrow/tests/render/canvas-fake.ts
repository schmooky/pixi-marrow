import { DOMAdapter, type ICanvas } from 'pixi.js';

/*
 * Node has no canvas. The canvas mode makes canvases for its tinted copies and for the straight
 * copies of premultiplied pages. The tests give Pixi a canvas that notes what its 2D context is
 * asked to do, and that hands out pixels as a browser would.
 */

const adapter = DOMAdapter.get();

/** One canvas the code under test made. */
export interface MadeCanvas {
    width: number;
    height: number;
    /** What the 2D context was asked to do, in order: the name of the call or the property, then its arguments. */
    calls: unknown[][];
    /** The pixels of the last `putImageData`, or undefined when there was none. */
    put: Uint8ClampedArray | undefined;
}

/** How the canvases of a test behave. */
export interface FakeCanvasOptions {
    /** The red, green, blue and alpha of every pixel that `getImageData` returns. */
    pixel?: readonly number[];
    /** `read`: the canvas is tainted, so `getImageData` throws. `context`: there is no 2D context. */
    fail?: 'read' | 'context';
}

/** The most pixels `getImageData` returns: a test asks for millions and needs four. */
const READ = 4;

const isCanvas = (value: unknown): value is ICanvas =>
    typeof value === 'object' && value !== null && 'getContext' in value;

/** The 2D context of a canvas of a test. */
function contextOf(made: MadeCanvas, options: FakeCanvasOptions): unknown {
    const pixel = options.pixel ?? [255, 255, 255, 255];
    const note =
        (name: string) =>
        (...args: unknown[]): void => {
            made.calls.push([name, ...args]);
        };

    return {
        drawImage: note('drawImage'),
        fillRect: note('fillRect'),
        getImageData(x: number, y: number, width: number, height: number) {
            if (options.fail === 'read') throw new Error('The canvas has been tainted by cross-origin data.');
            const data = new Uint8ClampedArray(Math.min(width * height, READ) * 4);

            for (let at = 0; at < data.length; at++) data[at] = pixel[at % 4] ?? 0;
            made.calls.push(['getImageData', x, y, width, height]);

            return { data, width, height };
        },
        createImageData(width: number, height: number) {
            return { data: new Uint8ClampedArray(width * height * 4), width, height };
        },
        putImageData(image: { data: Uint8ClampedArray }, x: number, y: number) {
            made.put = image.data;
            made.calls.push(['putImageData', x, y]);
        },
        set globalCompositeOperation(value: string) {
            made.calls.push(['globalCompositeOperation', value]);
        },
        set fillStyle(value: string) {
            made.calls.push(['fillStyle', value]);
        },
    };
}

/**
 * Makes Pixi create canvases that note what is done to them. Returns the list of the canvases,
 * which grows as the code under test makes them. Call {@link restoreCanvases} after the test.
 */
export function useFakeCanvases(options: FakeCanvasOptions = {}): MadeCanvas[] {
    const list: MadeCanvas[] = [];

    DOMAdapter.set({
        ...adapter,
        createCanvas: (width = 0, height = 0) => {
            const made: MadeCanvas = { width, height, calls: [], put: undefined };
            const context = contextOf(made, options);
            const canvas: unknown = Object.assign(made, {
                getContext: (kind: string) => (kind === '2d' && options.fail !== 'context' ? context : null),
            });

            // Pixi asks for a canvas without a size to test WebGL, when the stage of a test makes a batcher
            if (width > 0 && height > 0) list.push(made);
            if (!isCanvas(canvas)) throw new Error('not a canvas');

            return canvas;
        },
    });

    return list;
}

/** Gives Pixi its own adapter back. */
export function restoreCanvases(): void {
    DOMAdapter.set(adapter);
}

/** The calls of a canvas with a name. */
export function callsOf(made: MadeCanvas | undefined, name: string): unknown[][] {
    return (made?.calls ?? []).filter(([called]) => called === name);
}
