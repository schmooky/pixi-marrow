import { type Matrix, Texture, TextureSource } from 'pixi.js';
import type { AtlasModel } from '../../src/model/atlas';
import { loadCanvasCode } from '../../src/render/canvas-code';
import type { CanvasBody } from '../../src/render/canvas-paint';
import type { SkeletonView, SkeletonViewOptions } from '../../src/render/skeleton-view';
import { createStage, type Stage } from './batch-stage';
import { createBareRig, fixtureFiles, type Rig } from './rig';

/*
 * The Canvas renderer of Pixi for the tests of the canvas mode, without a browser. It is the
 * stage of `batch-stage.ts`, which runs the code of Pixi that collects display objects and runs
 * their instructions, with what makes a renderer the Canvas renderer: its type, and the system
 * that holds the 2D context.
 *
 * The 2D context draws nothing. It keeps the state a browser keeps, and notes every image with
 * the state it was drawn in: the transform, the alpha, the blend mode and the clip paths. So a
 * test sees what a browser would be asked to draw. The pixels are the business of
 * scripts/render/canvas-check.mjs.
 */

/** One clip path as the context got it: its points on the canvas, and the fill rule. */
interface ClipPath {
    /** The sub-paths, each as x, y pairs in pixels of the canvas. */
    paths: number[][];
    rule: string;
}

/** One `drawImage` and the state of the context at that moment. */
export interface DrawnImage {
    image: unknown;
    /** The rectangle of the image that is drawn, and where it goes before the transform: x, y, width, height each. */
    from: number[];
    to: number[];
    /** The transform as a, b, c, d, e, f. */
    transform: number[];
    alpha: number;
    operation: string;
    smooth: boolean;
    /** The clip paths in force, the outermost first. */
    clips: ClipPath[];
}

/** The state a 2D context saves and restores. */
interface ContextState {
    transform: number[];
    alpha: number;
    operation: string;
    smooth: boolean;
    clips: ClipPath[];
}

/** The 2D context of a canvas stage. */
interface FakeContext {
    /** The images of the frames since the list was emptied last. */
    images: DrawnImage[];
    /** The saves that have no restore yet. 0 after a draw that left the context clean. */
    depth(): number;
    /** The state as it is now. */
    state(): ContextState;
    /** The context as the code under test takes it. */
    context: CanvasRenderingContext2D;
}

/** The blend modes of Pixi as the Canvas renderer maps them. */
const OPERATIONS: Record<string, string> = {
    normal: 'source-over',
    add: 'lighter',
    multiply: 'multiply',
    screen: 'screen',
};

/** A 2D context that keeps its state and notes what it is asked to draw. */
function fakeContext(): FakeContext {
    const images: DrawnImage[] = [];
    const saved: ContextState[] = [];
    let state: ContextState = {
        transform: [1, 0, 0, 1, 0, 0],
        alpha: 1,
        operation: 'source-over',
        smooth: true,
        clips: [],
    };
    let path: number[][] = [];
    const point = (x: number, y: number): [number, number] => {
        const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = state.transform;

        return [a * x + c * y + e, b * x + d * y + f];
    };
    const fake = {
        save(): void {
            saved.push({ ...state, transform: [...state.transform], clips: [...state.clips] });
        },
        restore(): void {
            state = saved.pop() ?? state;
        },
        setTransform(a: number, b: number, c: number, d: number, e: number, f: number): void {
            state.transform = [a, b, c, d, e, f];
        },
        getTransform(): { a: number; b: number; c: number; d: number; e: number; f: number } {
            const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = state.transform;

            return { a, b, c, d, e, f };
        },
        beginPath(): void {
            path = [];
        },
        moveTo(x: number, y: number): void {
            path.push([...point(x, y)]);
        },
        lineTo(x: number, y: number): void {
            if (path.length === 0) path.push([]);
            path[path.length - 1]?.push(...point(x, y));
        },
        closePath(): void {},
        rect(x: number, y: number, width: number, height: number): void {
            path.push([
                ...point(x, y),
                ...point(x + width, y),
                ...point(x + width, y + height),
                ...point(x, y + height),
            ]);
        },
        clip(rule = 'nonzero'): void {
            state.clips.push({ paths: path.map((sub) => [...sub]), rule });
        },
        drawImage(image: unknown, ...numbers: number[]): void {
            images.push({
                image,
                from: numbers.slice(0, 4),
                to: numbers.slice(4, 8),
                transform: [...state.transform],
                alpha: state.alpha,
                operation: state.operation,
                smooth: state.smooth,
                clips: [...state.clips],
            });
        },
        get globalAlpha(): number {
            return state.alpha;
        },
        set globalAlpha(value: number) {
            state.alpha = value;
        },
        get globalCompositeOperation(): string {
            return state.operation;
        },
        set globalCompositeOperation(value: string) {
            state.operation = value;
        },
        get imageSmoothingEnabled(): boolean {
            return state.smooth;
        },
        set imageSmoothingEnabled(value: boolean) {
            state.smooth = value;
        },
    };

    return {
        images,
        depth: () => saved.length,
        state: () => state,
        context: fake as unknown as CanvasRenderingContext2D,
    };
}

/** A stage whose renderer is the Canvas renderer, and its 2D context. */
export interface CanvasStage extends Stage {
    drawn: FakeContext;
    /** The color and alpha Pixi multiplies everything of the render by, as 0xAABBGGRR. */
    world: { worldColor: number };
    /** Renders a frame and returns the images of that frame alone. */
    frame(): DrawnImage[];
}

/**
 * Creates a stage whose renderer is the Canvas renderer of Pixi, as far as a skeleton reads one.
 * It has no pipe of the canvas mode: that pipe must arrive on its own.
 *
 * @param resolution The pixels of the canvas per unit of the stage.
 */
export function createCanvasStage(resolution = 1): CanvasStage {
    const stage = createStage();
    const drawn = fakeContext();
    const world = { worldColor: 0xffffffff };
    const { renderer } = stage;

    // a renderer of WebGL has `gl`, and the Canvas renderer has the type 4
    Reflect.deleteProperty(renderer, 'gl');
    Reflect.set(renderer, 'type', 4);
    Reflect.set(renderer, 'name', 'canvas');
    Reflect.set(renderer, 'globalUniforms', { ...renderer.globalUniforms, globalUniformData: world });
    Reflect.set(renderer, 'canvasContext', {
        activeContext: drawn.context,
        smoothProperty: 'imageSmoothingEnabled',
        setContextTransform(matrix: Matrix, round: boolean): void {
            const snap = (value: number): number => (round ? Math.round(value) : value);

            drawn.context.setTransform(
                matrix.a * resolution,
                matrix.b * resolution,
                matrix.c * resolution,
                matrix.d * resolution,
                snap(matrix.tx * resolution),
                snap(matrix.ty * resolution),
            );
        },
        setBlendMode(mode: string): void {
            drawn.context.globalCompositeOperation = (OPERATIONS[mode] ?? 'source-over') as GlobalCompositeOperation;
        },
    });

    return {
        ...stage,
        drawn,
        world,
        frame(): DrawnImage[] {
            drawn.images.length = 0;
            stage.render();

            return [...drawn.images];
        },
    };
}

/** Something a 2D context can draw, as an image or an `ImageBitmap` is in a browser. */
export interface FakeImage {
    width: number;
    height: number;
    close(): void;
}

/** One texture per atlas page with an image of the size of the page, which a 2D context can draw. */
export function pageTextures(atlas: AtlasModel): Texture[] {
    return atlas.pages.map((page) => {
        const resource: FakeImage = { width: page.width, height: page.height, close: () => undefined };

        return new Texture({ source: new TextureSource({ resource }) });
    });
}

/** A rig on a canvas stage, with the code of the canvas mode loaded as an asset loads it once a Canvas renderer drew. */
export async function canvasRig(
    stage: CanvasStage,
    id: string,
    options: SkeletonViewOptions = {},
    textures: (atlas: AtlasModel) => Texture[] = pageTextures,
): Promise<Rig> {
    const rig = await createBareRig(fixtureFiles(id), { textures, options: () => options });

    await loadCanvasCode();
    rig.view.update(rig.engine.state);
    stage.root.addChild(rig.view.container);

    return rig;
}

/**
 * The name of the pipe of the canvas mode: `CANVAS_PIPE` of `canvas-pipe.ts`. It is written out
 * here, because a test of a chunk that does not load cannot import that module.
 */
const CANVAS_PIPE = 'marrow-canvas';

/** The display object of the canvas mode below a view, or undefined while the view has none. */
export function canvasBodyOf(view: SkeletonView): CanvasBody | undefined {
    const found = view.container.children.find((child) => child.renderPipeId === CANVAS_PIPE);

    return found as CanvasBody | undefined;
}

/** Where a transform a, b, c, d, e, f sends a point. */
export function sendPoint(transform: readonly number[], x: number, y: number): [number, number] {
    const [a = 1, b = 0, c = 0, d = 1, e = 0, f = 0] = transform;

    return [a * x + c * y + e, b * x + d * y + f];
}
