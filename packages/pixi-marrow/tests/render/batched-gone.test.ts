import type { Batch } from 'pixi.js';
import { Container } from 'pixi.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadMeshCode } from '../../src/render/mesh-code';
import { expectBatch, loadFamily, populate } from './batch-check';
import { batcherOf, createStage, elementOf } from './batch-stage';
import { drawPose, play, step, visibleSlots } from './rig';

/*
 * What stays of a screen that is gone. A game destroys skeletons, and it destroys a render group
 * or its stage without the children, to use them on the next screen. A batcher must keep nothing
 * of a skeleton that is gone, and a skeleton nothing of a batcher that is gone.
 */

beforeAll(async () => {
    await loadMeshCode();
});

describe('a batched skeleton whose batcher is gone', () => {
    it.each(['its render group', 'its stage', 'a render group it left before'])(
        'lets go of a batcher that was destroyed with %s, and draws in the next one',
        async (how) => {
            const stage = createStage();
            const family = await loadFamily('4.2/speedy-ess.skel');
            const group = new Container({ isRenderGroup: true });
            const rig = await family.create();
            const { state } = rig.engine;

            stage.root.addChild(group);
            step(rig, 0);
            (how === 'its stage' ? stage.root : group).addChild(rig.view.container);
            stage.render();
            const element = elementOf(rig.view);
            const { home } = element;

            expect(element.placed).toBe(true);
            // a screen is torn down without its children, and the skeleton is kept for the next screen
            if (how === 'a render group it left before') {
                group.removeChild(rig.view.container);
                stage.render();
                expect(element.home).toBe(home);
            }
            if (how === 'its stage') stage.root.destroy();
            else group.destroy();
            expect(rig.view.container.destroyed).toBe(false);
            expect(element.placed).toBe(false);
            // an update with another list of visible slots asks the element for its bytes
            state.colors[(visibleSlots(rig)[0]?.slot ?? 0) * 4 + 3] = 0;
            expect(() => drawPose(rig.view, state)).not.toThrow();
            expect(element.home).toBeNull();
            expect(rig.view.stats.bufferBytes).toBeGreaterThan(0);
            expect(() => element.sync()).not.toThrow();
            play(rig, 'run');
            step(rig, 0.1);
            // the next screen: another render group, with a batcher of its own
            const next = createStage();

            next.root.addChild(rig.view.container);
            next.render();
            expect(element.placed).toBe(true);
            expect(element.home).not.toBe(home);
            expect(next.counts.draws).toHaveLength(1);
            expectBatch(rig);
            step(rig, 0.1);
            next.render();
            expectBatch(rig);
            expect(next.counts.builds).toBe(1);
        },
    );
});

describe('the batcher of a render group', () => {
    it('keeps no skeleton and no texture of a build before the last one', async () => {
        const stage = createStage();
        const family = await loadFamily('4.2/speedy-ess.skel');
        const [kept] = await populate(stage, family, 1);
        const gone = [];

        if (kept === undefined) throw new Error('no rig');
        // a busy screen: a mesh between two skeletons ends the batch, so every skeleton is a batch of its own
        for (let i = 0; i < 20; i++) {
            await populate(stage, family, 1, { renderMode: 'mesh' });
            gone.push(...(await populate(stage, family, 1)));
        }
        stage.render();
        const batcher = batcherOf(kept.view);
        const pool: Batch[] = Reflect.get(batcher, 'pool');
        const elements = new Set<unknown>(gone.map((rig) => elementOf(rig.view)));
        const heldBy = (batch: Batch): number => batch.elements.filter((element) => elements.has(element)).length;

        expect(pool).toHaveLength(21);
        expect(pool.map(heldBy)).toEqual([0, ...new Array<number>(20).fill(1)]);
        // the screen ends: everything but the first skeleton is destroyed
        for (const child of [...stage.root.children]) {
            if (child !== kept.view.container) child.destroy({ children: true });
        }
        stage.render();
        expect(stage.counts.draws).toHaveLength(1);
        // the batches stay for the next busy screen, and hold nothing of the last one
        expect(pool).toHaveLength(21);
        expect(pool.map(heldBy)).toEqual(new Array<number>(21).fill(0));
        expect(pool.map((batch) => batch.elements.length)).toEqual([1, ...new Array<number>(20).fill(0)]);
        expect(pool.map((batch) => batch.textures.count)).toEqual([1, ...new Array<number>(20).fill(0)]);
        expect(pool.slice(1).every((batch) => batch.textures.textures.every((texture) => texture == null))).toBe(true);
        expect(pool.slice(1).every((batch) => batch.bindGroup == null && batch.gpuBindGroup == null)).toBe(true);
        step(kept, 0.1);
        stage.render();
        expectBatch(kept);
    });
});
