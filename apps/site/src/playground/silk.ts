import type { Renderer } from 'pixi.js';
import type { LabRenderer } from '../lab/lab';

/*
 * The text, the grid, the gizmo and the buttons of the playground are objects of pixi-silk.
 * pixi-silk draws on WebGL2 as it is. Each other renderer has an entry point of its own, so
 * that a page on WebGL2 does not download its code. The entry point loads here, on demand.
 */

/**
 * Lets pixi-silk draw on the renderer Pixi made. Call it before the first object of pixi-silk
 * is made: an object from before has no program for WebGL1 or WebGPU.
 *
 * @example
 * await enableSilk(app.renderer, rendererOf(app.renderer));
 */
export async function enableSilk(renderer: Renderer, made: LabRenderer): Promise<void> {
    if (made === 'webgpu') (await import('pixi-silk/webgpu')).enableWebGPU();
    if (made === 'canvas') (await import('pixi-silk/canvas')).enableCanvas();
    if (made === 'webgl1' && !(await import('pixi-silk/webgl1')).enableWebGL1(renderer)) {
        throw new Error(
            'WebGL1 of this browser has no float textures, which the text and the buttons of the playground need. Remove ?renderer= from the address, or name another renderer there.',
        );
    }
}
