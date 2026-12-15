import { DOCS_SITE, MarrowError } from '../base/errors';
import { unknownName } from '../base/names';
import { loadAttachCode } from '../render/attach-code';
import { tryCanvasCode } from '../render/canvas-code';
import { loadMeshCode } from '../render/mesh-code';
import { loadIdleCode } from './idle-cache';

/*
 * The code that a display object asks for while the game runs, loaded before it asks. Each part is
 * a chunk that loads on demand. Without a preload, the first frame that needs a part waits one
 * request for it, and a chunk that does not load shows only in the console. A loading screen can
 * wait for the parts, show the error of a chunk that did not load, and try again.
 */

/**
 * A part of pixi-marrow whose code loads on demand while a game runs. {@link preloadMarrowCode}
 * loads it ahead. What a display object does while the code of a part is missing:
 *
 * - `canvas`: the canvas mode. A skeleton on the Canvas renderer of Pixi draws nothing.
 * - `mesh`: the mesh mode. A skeleton that should draw with meshes draws in a batch, and nothing
 *   where the GPU cannot batch it.
 * - `attach`: the containers of `attach`. An attached container is hidden.
 * - `idle`: the idle cache. A skeleton at rest draws live.
 * - `bake`: baked playback. A skeleton plays without baked frames.
 */
export type MarrowCode = 'canvas' | 'mesh' | 'attach' | 'idle' | 'bake';

/** How each part loads. Each promise rejects with the cause when its chunk did not load. */
const LOADS: Readonly<Record<MarrowCode, () => Promise<unknown>>> = {
    canvas: tryCanvasCode,
    mesh: () => import('../render/mesh-paint').then(loadMeshCode),
    attach: () => import('../render/attach-work').then(loadAttachCode),
    idle: () => import('./idle-image').then(loadIdleCode),
    bake: () => import('../bake/playback'),
};

/** Whether a value is an array. Unlike `Array.isArray` it narrows nothing: the list stays typed. */
const isList: (value: unknown) => boolean = Array.isArray;

/**
 * Loads the code of parts of pixi-marrow that load on demand, before a display object needs them.
 * Call it on the loading screen, before the display objects are made, so that the first frames
 * draw at once. Resolves when every part is there, and at once for a part that was loaded before.
 * A skeleton on the Canvas renderer that waits for `canvas` draws when it arrives, also one at
 * rest.
 *
 * Rejects with a `MarrowError` with the code `not-loaded` when a chunk does not load. The message
 * names the parts. A call after that tries again at once. A name that is no part rejects with
 * `unknown-name` before anything loads.
 *
 * The Canvas renderer is the one that needs `canvas`. A game on WebGL or WebGPU never loads it.
 *
 * @example
 * await app.init({ preference: 'webgl' });
 * await preloadMarrowCode(app.renderer.name === 'canvas' ? ['canvas', 'attach'] : ['attach']);
 */
export async function preloadMarrowCode(parts: readonly MarrowCode[]): Promise<void> {
    const names = Object.keys(LOADS);

    if (!isList(parts)) {
        throw new MarrowError('invalid-option', `The parts to preload are ${String(parts)}.`, {
            fix: `Pass a list of parts: ${names.join(', ')}.`,
            validNames: names,
        });
    }
    for (const part of parts) {
        if (!Object.hasOwn(LOADS, part)) throw unknownName('code part', String(part), names, 'pixi-marrow');
    }
    const failed: MarrowCode[] = [];
    let cause: unknown;

    await Promise.all(
        parts.map((part) =>
            LOADS[part]().catch((error: unknown) => {
                failed.push(part);
                cause ??= error;
            }),
        ),
    );
    if (failed.length > 0) {
        throw new MarrowError(
            'not-loaded',
            `The code of pixi-marrow for ${failed.join(', ')} did not load: ${cause instanceof Error ? cause.message : String(cause)}`,
            {
                fix: 'Check the network, and that the server sends the chunks of pixi-marrow next to its entry. Then call preloadMarrowCode again.',
                docs: `${DOCS_SITE}guide/assets/#load-the-code-ahead`,
            },
        );
    }
}
