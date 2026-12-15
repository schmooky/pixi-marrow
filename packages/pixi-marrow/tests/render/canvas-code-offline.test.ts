import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { MarrowAsset, MarrowSpine } from '../../src/index';
import { CANVAS_RETRY_MS, canvasCode, loadCanvasCode } from '../../src/render/canvas-code';
import { loadClipCode } from '../../src/render/clip-code';
import { inspectView } from '../../src/render/inspect';
import { FRAME, importRig } from '../api/helpers';
import { bodyOf } from './batch-stage';
import { createCanvasStage, pageTextures } from './canvas-stage';
import { createBareRig, fixtureFiles, play, step } from './rig';

/*
 * The code of the canvas mode is a chunk of its own, and a chunk can fail to load. A view on the
 * Canvas renderer then draws nothing, and says why. In this file the chunk never loads.
 */

/** How often the chunk was asked for. */
const asked = vi.hoisted(() => ({ times: 0 }));

vi.mock('../../src/render/canvas-paint', () => {
    asked.times++;
    throw new Error('the chunk did not load');
});

beforeAll(async () => {
    await loadClipCode();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

/** Lets the imports that are under way fail. The clock of the pauses does not move. */
async function settle(): Promise<void> {
    for (let turn = 0; turn < 20; turn++) await new Promise((resolve) => setImmediate(resolve));
}

describe('a view whose code for the canvas mode does not load', () => {
    it('draws nothing on the Canvas renderer, throws nothing, warns once, and asks again after a pause', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout'] });
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        const stage = createCanvasStage();
        const rig = await createBareRig(fixtureFiles('4.2/coin-pro.skel'), { textures: pageTextures });
        let arrived = false;

        rig.view.update(rig.engine.state);
        stage.root.addChild(rig.view.container);
        play(rig, 'animation');
        expect(asked.times).toBe(0);
        for (let frame = 0; frame < 30; frame++) {
            step(rig, 0.05);
            expect(stage.frame()).toEqual([]);
            // the import of the first frame has failed before the next one
            await settle();
            expect(canvasCode()).toBeUndefined();
        }
        // an update asks for nothing that is asked for already
        expect(asked.times).toBe(1);
        expect(warn).toHaveBeenCalledTimes(1);
        expect(warn.mock.calls[0]?.[0]).toContain('pixi-marrow: the code of the canvas mode did not load');
        // a load that fails never rejects, and it is not there before the code is
        void loadCanvasCode().then(() => {
            arrived = true;
        });
        // the pause doubles with every load that fails, up to 64 times the first one
        for (const [factor, times] of [1, 2, 4, 8, 16, 32, 64, 64, 64].entries()) {
            vi.advanceTimersByTime(CANVAS_RETRY_MS * times - 1);
            await settle();
            expect(asked.times).toBe(factor + 1);
            vi.advanceTimersByTime(1);
            await settle();
            expect(asked.times).toBe(factor + 2);
            step(rig, 0.05);
            expect(stage.frame()).toEqual([]);
        }
        expect(warn).toHaveBeenCalledTimes(1);
        expect(arrived).toBe(false);
        expect(stage.counts.draws).toEqual([]);
        expect(bodyOf(rig.view)?.visible).toBe(false);
        expect(rig.view.stats).toMatchObject({ renderMode: 'batched', drawCalls: 0 });
        expect(inspectView(rig.view).mode).toMatchObject({
            mode: 'batched',
            wanted: 'canvas',
            reason: 'canvas',
            drawn: false,
        });
    });

    it('says in the report of a display object that nothing is drawn, and why', async () => {
        const stage = createCanvasStage();
        const { model, atlas } = await importRig('4.2/coin-pro.skel');
        const asset = await MarrowAsset.fromData({ model, atlas, textures: pageTextures(atlas) });
        const spine = new MarrowSpine(asset, { autoUpdate: false });

        stage.root.addChild(spine);
        for (let frame = 0; frame < 3; frame++) {
            spine.update(FRAME);
            expect(stage.frame()).toEqual([]);
        }
        const mode = (await spine.perf.report()).find((entry) => entry.feature === 'renderMode');

        expect(mode?.value).toBe('batched, nothing drawn');
        expect(mode?.reason).toBe(
            "the Canvas renderer of Pixi draws the skeleton. It has a 2D context and no batch or mesh for a skeleton, so the option renderMode does not apply. The code of the canvas mode loads on demand, and until it is there the skeleton draws nothing. A load that failed is tried again after a pause. preloadMarrowCode(['canvas']) loads it ahead",
        );
        expect(mode?.data).toMatchObject({ mode: 'batched', wanted: 'canvas', reason: 'canvas' });
        spine.destroy();
    });
});
