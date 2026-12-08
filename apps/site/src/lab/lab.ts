import type { Container, Rectangle } from 'pixi.js';
import type { MarrowAsset } from 'pixi-marrow';

/*
 * The lab: pages that show how pixi-marrow plays on the device that opens them, a phone above
 * all. Every skeleton has the settings a game gets when it sets none. A test is a module of
 * `src/lab/tests`. It names the rigs it loads and builds its scene. The runner plays the scene
 * at the rate of the screen, as a game does, and shows the frame rate and the time per frame.
 */

/** What a test builds its scene with. */
export interface BuildContext {
    /** The container of the scene. Its children are destroyed with it at the end. */
    stage: Container;
    /** The loaded rigs by file name, without the extension. */
    assets: ReadonlyMap<string, MarrowAsset>;
    /** The box of each rig in skeleton units, read from an instance that plays its first animation. */
    frames: ReadonlyMap<string, Rectangle>;
    /** The size of the area of the scene in CSS pixels, below the head of the page. */
    width: number;
    height: number;
    /** How many skeletons the scene has, from the test or from `?n=` of the address. */
    count: number;
}

/** A scene that is built. */
export interface BuiltScene {
    /**
     * One frame of the scene: what the test does to its skeletons, then the update of each by
     * `seconds`. The runner times all of it as the update of the frame.
     */
    step(seconds: number): void;
    /** Makes the scene hold another number of skeletons. A test that grows has it. */
    resize?(count: number): void;
}

/** What a page says about a test before its code loads. */
export interface LabInfo {
    /** The name in the address, as in `/lab/crowd/`. */
    name: string;
    title: string;
    /** The question the test answers, in one sentence. */
    question: string;
    /** What the scene shows, for `count` skeletons. */
    scene(count: number): string;
    /** How many skeletons the scene has by default. A test that grows starts there. */
    count: number;
    /** What the skeletons are, in the plural, as in "bees". */
    noun: string;
    /** True for a test that adds skeletons until the frames drop. */
    grows?: boolean;
}

/** A test of the lab. */
export interface LabTest extends LabInfo {
    /** The rigs to load, as file names of `/rigs` without the extension. */
    rigs: readonly string[];
    /** Seconds the scene plays for its result, where the test needs another time than the run. */
    seconds?: number;
    build(context: BuildContext): BuiltScene;
}

/** Types a test module. */
export const defineTest = (test: LabTest): LabTest => test;

/** The renderers of Pixi that a run can draw with. */
export type LabRenderer = 'webgpu' | 'webgl2' | 'webgl1' | 'canvas';

/** What the lab and its results call each renderer. */
export const RENDERER_NAMES: Record<LabRenderer, string> = {
    webgpu: 'WebGPU',
    webgl2: 'WebGL2',
    webgl1: 'WebGL1',
    canvas: 'Canvas',
};

/** The settings of a run, from the address of the page. */
export interface RunSettings {
    /** The renderer the run asks Pixi for. Without `?renderer=` it is WebGL2. */
    renderer: LabRenderer;
    /**
     * True when the address names the renderer. The run then draws with that renderer or does
     * not start. Without it, Pixi falls back to what the browser has, and the result says so.
     */
    exact: boolean;
    /** Seconds the scene plays for its result, or null for the time of the test. */
    seconds: number | null;
    /** The number of skeletons, or null for the default of the test. */
    count: number | null;
}

/** A whole number from the address, within limits, or null. */
function wholeNumber(query: URLSearchParams, name: string, low: number, high: number): number | null {
    const value = Number(query.get(name));

    return query.has(name) && Number.isInteger(value) && value >= low && value <= high ? value : null;
}

const isRenderer = (name: string): name is LabRenderer => Object.hasOwn(RENDERER_NAMES, name);

/**
 * The renderer the address of a page names, or null where it names none. `webgl` is the name
 * that WebGL2 had before the lab knew four. It throws for a name that Pixi has no renderer for.
 *
 * @param page What the message calls the page: the lab or the playground.
 * @example
 * askedRenderer(new URLSearchParams('?renderer=canvas'), 'playground');
 */
export function askedRenderer(query: URLSearchParams, page: string): LabRenderer | null {
    const asked = query.get('renderer');

    if (asked === null) return null;
    const name = asked === 'webgl' ? 'webgl2' : asked.toLowerCase();

    if (isRenderer(name)) return name;
    throw new Error(
        `The address asks for the renderer "${asked}". The ${page} knows ${Object.keys(RENDERER_NAMES).join(', ')}. Change ?renderer= in the address, or remove it.`,
    );
}

/**
 * Reads the settings of a run from the address. Every one has a default, so a plain link runs.
 * It throws for a renderer that the lab does not know.
 *
 * @example
 * readSettings(new URLSearchParams('?renderer=canvas&n=100'));
 */
export function readSettings(query: URLSearchParams): RunSettings {
    const renderer = askedRenderer(query, 'lab');

    return {
        renderer: renderer ?? 'webgl2',
        exact: renderer !== null,
        seconds: wholeNumber(query, 'seconds', 3, 120),
        count: wholeNumber(query, 'n', 1, 2000),
    };
}
