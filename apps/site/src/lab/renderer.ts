import { type ApplicationOptions, type Renderer, RendererType } from 'pixi.js';
import { type LabRenderer, RENDERER_NAMES } from './lab';

/*
 * How the lab and the playground ask Pixi for one renderer, and how they read which one Pixi
 * made. Pixi makes another renderer where the one it was asked for does not start.
 */

/**
 * The options of `app.init` that ask Pixi for a renderer.
 *
 * @example
 * await app.init({ ...rendererOptions('webgl1'), antialias: true });
 */
export function rendererOptions(renderer: LabRenderer): Pick<ApplicationOptions, 'preference' | 'preferWebGLVersion'> {
    return {
        preference: renderer === 'webgpu' || renderer === 'canvas' ? renderer : 'webgl',
        // WebGL1 is what Pixi falls back to where a browser has no WebGL2: the address can ask for it
        preferWebGLVersion: renderer === 'webgl1' ? 1 : 2,
    };
}

/**
 * The renderer Pixi made, which is not always the one it was asked for.
 *
 * @example
 * const made = rendererOf(app.renderer);
 */
export function rendererOf(renderer: Renderer): LabRenderer {
    if (renderer.type === RendererType.WEBGPU) return 'webgpu';
    if (renderer.type === RendererType.CANVAS) return 'canvas';

    return Reflect.get(Reflect.get(renderer, 'context') ?? {}, 'webGLVersion') === 1 ? 'webgl1' : 'webgl2';
}

/**
 * What a page says when the address names a renderer and Pixi made another one.
 *
 * @param page What the message calls the page: the lab or the playground.
 * @example
 * throw new Error(notStarted('webgpu', 'webgl2', 'lab'));
 */
export function notStarted(asked: LabRenderer, made: LabRenderer, page: string): string {
    return `The address asks for ${RENDERER_NAMES[asked]}, which did not start in this browser. Pixi made a ${RENDERER_NAMES[made]} renderer in its place, so the ${page} did not run. Remove ?renderer= from the address to run on what the browser has.`;
}
