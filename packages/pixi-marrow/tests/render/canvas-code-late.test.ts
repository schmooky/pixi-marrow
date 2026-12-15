import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MarrowError, preloadMarrowCode } from '../../src/index';
import { CANVAS_RETRY_MS, canvasCode, loadCanvasCode } from '../../src/render/canvas-code';
import { loadClipCode } from '../../src/render/clip-code';
import { createCanvasStage, pageTextures } from './canvas-stage';
import { createBareRig, fixtureFiles } from './rig';

/*
 * The code of the canvas mode is a chunk of its own, and the network can fail and come back. In
 * this file the chunk does not load while `net.down` is true. A loading screen sees the failure of
 * `preloadMarrowCode` and tries again. A view that waits in the pause of its own tries draws as
 * soon as any load brings the code.
 */

const net = vi.hoisted(() => ({ down: true, asked: 0 }));

vi.mock('../../src/render/canvas-paint', async (importOriginal) => {
    net.asked++;
    if (net.down) throw new Error('the chunk did not load');

    return importOriginal();
});

beforeAll(async () => {
    await loadClipCode();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** Lets the imports that are under way settle. The clock of the pauses does not move. */
async function settle(): Promise<void> {
    for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve));
}

describe('the code of the canvas mode after a load that failed', () => {
    it('rejects the preload without a warning, and a view that waits draws when a later preload brings it', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout'] });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const failed = await preloadMarrowCode(['canvas', 'attach']).then(
            () => undefined,
            (cause: unknown) => cause,
        );

        expect(failed).toBeInstanceOf(MarrowError);
        expect(failed).toMatchObject({
            code: 'not-loaded',
            docs: expect.stringMatching(/guide\/assets\/#load-the-code-ahead$/),
        });
        expect((failed as MarrowError).message).toContain(
            '[pixi-marrow:not-loaded] The code of pixi-marrow for canvas did not load: ',
        );
        expect((failed as MarrowError).fix).toBe(
            'Check the network, and that the server sends the chunks of pixi-marrow next to its entry. Then call preloadMarrowCode again.',
        );
        expect(warn).not.toHaveBeenCalled();
        expect(net.asked).toBe(1);

        // a view on the Canvas renderer asks for the code itself, warns once and waits for a pause
        const stage = createCanvasStage();
        const rig = await createBareRig(fixtureFiles('4.2/coin-pro.skel'), { textures: pageTextures });

        rig.view.update(rig.engine.state);
        stage.root.addChild(rig.view.container);
        expect(stage.frame()).toEqual([]);
        await settle();
        expect(net.asked).toBe(2);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(stage.frame()).toEqual([]);

        // the loading screen tries again while the view waits: the view draws at once, at rest
        net.down = false;
        await preloadMarrowCode(['canvas']);
        expect(net.asked).toBe(3);
        expect(canvasCode()).toBeDefined();
        await settle();
        expect(stage.frame().length).toBeGreaterThan(0);
        await expect(loadCanvasCode()).resolves.toBeUndefined();

        // the pause of the view ends without another request
        vi.advanceTimersByTime(CANVAS_RETRY_MS * 64);
        await settle();
        expect(net.asked).toBe(3);
        expect(warn).toHaveBeenCalledTimes(1);
    });
});
