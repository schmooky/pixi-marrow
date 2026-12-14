import { describe, expect, it } from 'vitest';
import { MarrowAsset, MarrowSpine } from '../../src/index';
import { canvasCode, loadCanvasCode } from '../../src/render/canvas-code';
import { loadMeshCode, meshCode } from '../../src/render/mesh-code';
import { importRig } from '../api/helpers';
import { loadFamily, populate } from './batch-check';
import { bodyOf, createStage } from './batch-stage';
import { createCanvasStage, pageTextures } from './canvas-stage';
import { createBareRig, fixtureFiles } from './rig';

/*
 * A skeleton at rest gets no update: the game posed it once, as a still picture. The code of
 * the mode it draws in loads on demand, and can arrive after that one update. The skeleton must
 * draw from then on, without an update.
 */

describe('a skeleton at rest whose renderer needs code that loads on demand', () => {
    it('draws on the Canvas renderer once the code of the canvas mode is there, without an update', async () => {
        const stage = createCanvasStage();
        const rig = await createBareRig(fixtureFiles('4.2/coin-pro.skel'), { textures: pageTextures });
        const gone = await createBareRig(fixtureFiles('4.2/coin-pro.skel'), { textures: pageTextures });
        const { model, atlas } = await importRig('4.2/coin-pro.skel');
        const asset = await MarrowAsset.fromData({ model, atlas, textures: pageTextures(atlas) });
        const spine = new MarrowSpine(asset, { autoUpdate: false });

        // the game poses each skeleton once
        rig.view.update(rig.engine.state);
        gone.view.update(gone.engine.state);
        spine.update(0);
        stage.root.addChild(rig.view.container, gone.view.container, spine);
        spine.position.set(300, 0);
        expect(canvasCode()).toBeUndefined();
        for (let frame = 0; frame < 3; frame++) expect(stage.frame()).toEqual([]);
        const updates = rig.view.stats.indexRebuilds;

        // a view that is destroyed while it waits is left alone
        gone.view.destroy();
        await loadCanvasCode();
        expect(canvasCode()).toBeDefined();
        expect(rig.view.stats.renderMode).toBe('canvas');
        // it changed over once
        expect(rig.view.stats.indexRebuilds).toBe(updates + 1);
        for (let frame = 0; frame < 3; frame++) {
            const images = stage.frame();

            expect(images.length).toBeGreaterThan(1);
            // the view and the display object draw the same skeleton
            expect(images.length % 2).toBe(0);
            expect(rig.view.stats.drawCalls).toBe(images.length / 2);
        }
        expect(rig.view.stats.indexRebuilds).toBe(updates + 1);
        spine.destroy();
    });

    it('draws with meshes once their code is there, where no renderer can batch it, without an update', async () => {
        const stage = createStage({ maxTextures: 2 });
        const family = await loadFamily('4.2/dragon-ess.skel');
        const [rig] = await populate(stage, family, 1);

        if (rig === undefined) throw new Error('no rig');
        expect(meshCode()).toBeUndefined();
        // the view learns of the renderer when Pixi is about to draw it, and asks for the code
        for (let frame = 0; frame < 3; frame++) {
            stage.render();
            expect(stage.counts.draws).toEqual([]);
        }
        expect(bodyOf(rig.view)?.visible).toBe(false);
        const updates = rig.view.stats.indexRebuilds;

        await loadMeshCode();
        expect(rig.view.stats.renderMode).toBe('mesh');
        expect(rig.view.stats.indexRebuilds).toBe(updates + 1);
        for (let frame = 0; frame < 3; frame++) {
            stage.render();
            expect(stage.counts.draws.map((draw) => draw.kind)).toEqual(['mesh']);
        }
        expect(rig.view.stats.indexRebuilds).toBe(updates + 1);
    });
});
