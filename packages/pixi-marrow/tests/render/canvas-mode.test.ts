import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { diagnose } from '../../src/diagnose';
import { MarrowAsset, MarrowSpine, type PerfEntry, type PerfFeature } from '../../src/index';
import { canvasCode, loadCanvasCode } from '../../src/render/canvas-code';
import { loadClipCode } from '../../src/render/clip-code';
import { inspectView } from '../../src/render/inspect';
import { loadMeshCode } from '../../src/render/mesh-code';
import { modeFor, modeReason } from '../../src/render/mode';
import { FRAME, importRig } from '../api/helpers';
import { hitsOf, idsOf } from '../diagnose/scene';
import { bodyOf, createStage } from './batch-stage';
import { expectCanvas } from './canvas-check';
import { canvasBodyOf, canvasRig, createCanvasStage, pageTextures } from './canvas-stage';
import { createBareRig, fixtureFiles, play, step } from './rig';

/*
 * How a view comes to the canvas mode and leaves it. No option asks for the mode: the renderer
 * that is about to draw the view decides. The code of the mode loads on demand, so the first
 * test of this file runs before it is there.
 */

const IDENTITY = [1, 0, 0, 1, 0, 0];

beforeAll(async () => {
    await Promise.all([loadClipCode(), loadMeshCode()]);
});

describe('the canvas mode of a view', () => {
    it('starts when a Canvas renderer is about to draw the view, and draws nothing until its code is there', async () => {
        const stage = createCanvasStage();
        const rig = await createBareRig(fixtureFiles('4.2/spineboy-pro.skel'), { textures: pageTextures });

        rig.view.update(rig.engine.state);
        stage.root.addChild(rig.view.container);
        expect(canvasCode()).toBeUndefined();
        expect(inspectView(rig.view).mode).toMatchObject({ mode: 'batched', wanted: 'batched', drawn: true });
        play(rig, 'run');
        for (let frame = 0; frame < 3; frame++) {
            step(rig);
            expect(stage.frame()).toEqual([]);
            // the batch of the GPU is not for this renderer either
            expect(stage.counts.draws).toEqual([]);
            expect(bodyOf(rig.view)?.visible).toBe(false);
        }
        expect(inspectView(rig.view).mode).toMatchObject({
            option: 'batched',
            mode: 'batched',
            wanted: 'canvas',
            reason: 'canvas',
            drawn: false,
        });
        expect(rig.view.stats).toMatchObject({ renderMode: 'batched', drawCalls: 0 });
        await loadCanvasCode();
        expect(canvasCode()).toBeDefined();
        // the view changes over with its next update
        step(rig);
        const images = stage.frame();

        expectCanvas(rig, images, IDENTITY);
        expect(images.length).toBeGreaterThan(20);
        expect(inspectView(rig.view).mode).toMatchObject({
            mode: 'canvas',
            wanted: 'canvas',
            reason: 'canvas',
            drawn: true,
        });
        expect(rig.view.stats).toMatchObject({ renderMode: 'canvas', drawCalls: images.length });
        expect(canvasBodyOf(rig.view)?.visible).toBe(true);
        expect(stage.counts.draws).toEqual([]);
    });

    it('is the mode on the Canvas renderer whatever the option renderMode says', async () => {
        for (const renderMode of ['mesh', 'batched'] as const) {
            const stage = createCanvasStage();
            const rig = await canvasRig(stage, '4.2/raptor-pro.skel', { renderMode });

            play(rig, 'walk');
            step(rig);
            expectCanvas(rig, stage.frame(), IDENTITY);
            step(rig);
            const count = expectCanvas(rig, stage.frame(), IDENTITY);

            expect(count.triangles).toBeGreaterThan(300);
            expect(inspectView(rig.view).mode).toMatchObject({ option: renderMode, mode: 'canvas', reason: 'canvas' });
            expect(rig.view.container.children.filter((child) => child.visible).map((child) => child.label)).toEqual([
                'marrow-canvas',
            ]);
        }
    });

    it('goes back to the mode of its option when a GPU renderer draws the view, and comes again', async () => {
        const flat = createCanvasStage();
        const gpu = createStage();
        const rig = await canvasRig(flat, '4.2/spineboy-pro.skel');

        play(rig, 'run');
        step(rig);
        expect(flat.frame().length).toBeGreaterThan(20);
        gpu.root.addChild(rig.view.container);
        for (let frame = 0; frame < 3; frame++) {
            step(rig);
            gpu.render();
        }
        expect(rig.view.stats).toMatchObject({ renderMode: 'batched', drawCalls: 1 });
        expect(gpu.counts.draws.length).toBeGreaterThan(0);
        expect(inspectView(rig.view).mode).toMatchObject({ mode: 'batched', wanted: 'batched', reason: 'option' });
        expect(canvasBodyOf(rig.view)?.visible).toBe(false);
        expect(bodyOf(rig.view)?.visible).toBe(true);
        // the cuts of overdraw stay off: the view was drawn where they do not apply
        expect(inspectView(rig.view).cuts.bend).toBe('canvas');
        flat.root.addChild(rig.view.container);
        step(rig);
        flat.frame();
        step(rig);
        expectCanvas(rig, flat.frame(), IDENTITY);
        expect(rig.view.stats.renderMode).toBe('canvas');
        expect(bodyOf(rig.view)?.visible).toBe(false);
    });

    it('has a reason of its own, which comes before every other one', () => {
        expect(modeReason('auto', 10, false, true)).toBe('canvas');
        expect(modeReason('mesh', 100000, true, true)).toBe('canvas');
        expect(modeFor('batched', 'canvas')).toBe('canvas');
        expect(modeReason('batched', 10, false, false)).toBe('option');
    });
});

describe('a display object on the Canvas renderer', () => {
    const made: MarrowSpine[] = [];

    async function create(
        id: string,
        options: ConstructorParameters<typeof MarrowSpine>[1] = {},
    ): Promise<MarrowSpine> {
        const { model, atlas } = await importRig(id);
        const asset = await MarrowAsset.fromData({ model, atlas, textures: pageTextures(atlas) });
        const spine = new MarrowSpine(asset, { ...options, autoUpdate: false });

        made.push(spine);

        return spine;
    }

    async function row(spine: MarrowSpine, feature: PerfFeature): Promise<PerfEntry> {
        const found = (await spine.perf.report()).find((entry) => entry.feature === feature);

        if (found === undefined) throw new Error(`the report has no row ${feature}`);

        return found;
    }

    beforeAll(async () => {
        await loadCanvasCode();
    });

    afterEach(() => {
        for (const spine of made.splice(0)) spine.destroy();
    });

    it('says in its report that the Canvas renderer draws it, and that the option does not apply', async () => {
        const stage = createCanvasStage();
        const spine = await create('4.2/spineboy-pro.skel', { renderMode: 'mesh', perf: { instancing: 'on' } });

        stage.root.addChild(spine);
        spine.play('run', { loop: true });
        for (let frame = 0; frame < 3; frame++) {
            spine.update(FRAME);
            expect(stage.frame().length).toBeGreaterThan(20);
        }
        expect(spine.renderMode).toBe('mesh');
        expect(spine.stats.renderMode).toBe('canvas');
        const mode = await row(spine, 'renderMode');

        expect(mode.value).toBe('canvas');
        expect(mode.reason).toMatch(/^the Canvas renderer of Pixi draws the skeleton\. .* one image for each region/);
        expect(mode.data).toMatchObject({ mode: 'canvas', wanted: 'canvas', reason: 'canvas' });
        expect((await row(spine, 'instancing')).reason).toContain('the Canvas renderer draws the skeleton');
    });

    it('is named by MARROW027 when it draws many images, and by no rule about the GPU', async () => {
        const stage = createCanvasStage();
        const raptor = await create('4.2/raptor-pro.skel');
        const coin = await create('4.2/coin-pro.skel');

        stage.root.label = 'stage';
        stage.root.addChild(raptor, coin);
        raptor.play('walk', { loop: true });
        for (let frame = 0; frame < 3; frame++) {
            raptor.update(FRAME);
            coin.update(FRAME);
            stage.frame();
        }
        const result = diagnose(stage.root);
        const [hit, ...more] = hitsOf(result, 'MARROW027');

        expect(more).toEqual([]);
        expect(hit?.node).toBe('stage/MarrowSpine[0]');
        expect(hit?.measured.images).toBe(raptor.stats.drawCalls);
        expect(Number(hit?.measured.images)).toBeGreaterThan(256);
        expect(JSON.stringify(hit)).toContain('one for each triangle of a mesh that bends');
        expect(coin.stats.drawCalls).toBeLessThan(10);
        expect(idsOf(result)).toEqual(['MARROW027']);
    });
});
