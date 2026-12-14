import { Container } from 'pixi.js';
import { afterEach, describe, expect, it } from 'vitest';
import { diagnose, installDevtools, serializeTree, watch } from '../../src/diagnose';
import { MarrowError } from '../../src/index';
import { FRAME } from '../api/helpers';
import { cleanUp, hitsOf, spine, stageOf } from './scene';

const OWL = '4.2/owl-pro.skel';

/** What a call throws, or undefined. */
function thrownBy(run: () => unknown): unknown {
    try {
        run();
    } catch (error) {
        return error;
    }

    return undefined;
}

afterEach(() => {
    cleanUp();
    Reflect.deleteProperty(globalThis, '__PIXI_MARROW__');
});

describe('the diagnose tools and what was destroyed', () => {
    it('refuse a destroyed root with a MarrowError, each of them', async () => {
        const dead = new Container({ label: 'dead' });
        const stage = stageOf(await spine(OWL));
        const watching = watch(stage);
        const hook = installDevtools({ root: stage });

        dead.destroy();
        stage.destroy();
        for (const run of [
            () => diagnose(dead),
            () => serializeTree(dead),
            () => watch(dead),
            () => watching.report(),
            () => diagnose(stage, { since: watching }),
            () => hook.diagnose(),
            () => hook.tree(dead),
            () => hook.instances(dead),
        ]) {
            const error = thrownBy(run);

            expect(error).toBeInstanceOf(MarrowError);
            expect(error).toMatchObject({ code: 'destroyed' });
            expect(String(error)).toContain('The root of the walk was destroyed.');
            expect(String(error)).toContain('app.stage');
        }
        // a watch of a destroyed root still stops
        expect(() => watching.sample()).not.toThrow();
        expect(() => watching.stop()).not.toThrow();
        hook.uninstall();
    });

    it('report what moved after the container a skeleton was in went away', async () => {
        const hero = await spine('4.2/spineboy-pro.skel');
        const popup = new Container({ label: 'popup' });
        const stage = stageOf(popup);

        popup.addChild(hero);
        hero.play('walk', { loop: true });
        hero.update(FRAME);
        const watching = watch(stage);

        // the game moves the skeleton to the stage and destroys the popup it was in
        stage.addChild(hero);
        popup.destroy();
        // what the batch pipe counts when Pixi draws a skeleton that moved
        hero.stats.transformReplaces += 5;
        const [moved] = hitsOf(watching.report(), 'MARROW001');

        expect(moved?.node).toBe('stage/MarrowSpine');
        expect(moved?.cause).toBe('');
        expect(moved?.message).toMatch(/^The skeleton or a display object above it moved in 5 frames/);
        // the popup is gone from what the watch holds
        hero.x += 3;
        hero.stats.transformReplaces += 2;
        expect(hitsOf(watching.report(), 'MARROW001')[0]?.message).toMatch(/^The skeleton moved in 2 frames/);
        watching.stop();
    });

    it('go on after a skeleton of the tree was destroyed', async () => {
        const hero = await spine(OWL);
        const other = await spine(OWL);
        const stage = stageOf(hero, other);
        const watching = watch(stage);

        hero.destroy();
        expect(() => watching.sample()).not.toThrow();
        expect(watching.report().skeletons).toBe(1);
        expect(diagnose(stage).skeletons).toBe(1);
        watching.stop();
    });
});
