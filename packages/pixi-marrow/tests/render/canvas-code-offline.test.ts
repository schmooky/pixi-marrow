import { beforeAll, describe, expect, it, vi } from 'vitest';
import { MarrowAsset, MarrowSpine } from '../../src/index';
import { canvasCode, loadCanvasCode } from '../../src/render/canvas-code';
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

vi.mock('../../src/render/canvas-paint', () => {
    throw new Error('the chunk did not load');
});

beforeAll(async () => {
    await loadClipCode();
});

describe('a view whose code for the canvas mode does not load', () => {
    it('draws nothing on the Canvas renderer, throws nothing, and asks again with every update', async () => {
        const stage = createCanvasStage();
        const rig = await createBareRig(fixtureFiles('4.2/coin-pro.skel'), { textures: pageTextures });

        rig.view.update(rig.engine.state);
        stage.root.addChild(rig.view.container);
        play(rig, 'animation');
        for (let frame = 0; frame < 4; frame++) {
            step(rig, 0.05);
            expect(stage.frame()).toEqual([]);
            // a load that fails never rejects
            await expect(loadCanvasCode()).resolves.toBeUndefined();
            expect(canvasCode()).toBeUndefined();
        }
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
            'the Canvas renderer of Pixi draws the skeleton. It has a 2D context and no batch or mesh for a skeleton, so the option renderMode does not apply. The code of the canvas mode loads on demand, and until it is there the skeleton draws nothing. Every update asks for it again after a load that failed',
        );
        expect(mode?.data).toMatchObject({ mode: 'batched', wanted: 'canvas', reason: 'canvas' });
        spine.destroy();
    });
});
