import { describe, expect, it } from 'vitest';
import { MarrowError, preloadMarrowCode } from '../../src/index';
import { attachCode, attachCodeState } from '../../src/render/attach-code';
import { canvasCode } from '../../src/render/canvas-code';
import { meshCode, meshCodeState } from '../../src/render/mesh-code';

/*
 * A loading screen loads the code that a display object would load on demand. In this file every
 * chunk loads. `canvas-code-late.test.ts` has a chunk that fails first.
 */

/** The error a promise rejects with. */
async function rejection(promise: Promise<unknown>): Promise<MarrowError> {
    const error = await promise.then(
        () => undefined,
        (cause: unknown) => cause,
    );

    if (!(error instanceof MarrowError)) throw new Error(`no MarrowError: ${String(error)}`);

    return error;
}

describe('preloadMarrowCode', () => {
    it('rejects a name that is no part before anything loads, and names the closest one', async () => {
        const error = await rejection(preloadMarrowCode(['mesh', 'canvs' as 'canvas']));

        expect(error.code).toBe('unknown-name');
        expect(error.closest).toBe('canvas');
        expect(error.validNames).toEqual(['canvas', 'mesh', 'attach', 'idle', 'bake']);
        expect(error.message).toContain('pixi-marrow has no code part "canvs"');
        expect(meshCodeState()).toBe('idle');
        expect(canvasCode()).toBeUndefined();
    });

    it('rejects a value that is no list', async () => {
        const error = await rejection(preloadMarrowCode('canvas' as unknown as readonly 'canvas'[]));

        expect(error.code).toBe('invalid-option');
        expect(error.fix).toBe('Pass a list of parts: canvas, mesh, attach, idle, bake.');
        expect(canvasCode()).toBeUndefined();
    });

    it('resolves at once for no parts', async () => {
        await expect(preloadMarrowCode([])).resolves.toBeUndefined();
        expect(canvasCode()).toBeUndefined();
    });

    it('loads every part it names, and only those', async () => {
        await preloadMarrowCode(['attach', 'attach']);
        expect(attachCodeState()).toBe('loaded');
        expect(attachCode()).toBeDefined();
        expect(canvasCode()).toBeUndefined();
        expect(meshCodeState()).toBe('idle');

        await preloadMarrowCode(['canvas', 'mesh', 'attach', 'idle', 'bake']);
        expect(canvasCode()).toBeDefined();
        expect(meshCodeState()).toBe('loaded');
        expect(meshCode()).toBeDefined();
        // a part that is there resolves at once
        await expect(preloadMarrowCode(['canvas', 'mesh'])).resolves.toBeUndefined();
    });
});
