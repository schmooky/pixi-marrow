import { Container, Graphics } from 'pixi.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { linkCanvasPipe } from '../../src/render/canvas-pipe';
import { loadClipCode } from '../../src/render/clip-code';
import { createStage } from './batch-stage';
import { expectCanvas } from './canvas-check';
import { canvasBodyOf, canvasRig, createCanvasStage, pageTextures } from './canvas-stage';
import { clipAttachment } from './clip-check';
import { drawPose, FRAME, play, slotIndex, step } from './rig';

/*
 * What the canvas mode asks the 2D context of the Canvas renderer to draw. Every frame is
 * checked against the geometry kernel, see `canvas-check.ts`.
 */

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** A polygon of four corners around the body of spineboy. */
const SQUARE = [-220, -160, -180, 240, 260, 210, 230, -190];

beforeAll(async () => {
    await loadClipCode();
});

describe('a skeleton on the Canvas renderer', () => {
    it('draws every visible slot of spineboy in draw order, frame after frame', async () => {
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/spineboy-pro.skel');

        play(rig, 'run');
        for (let frame = 0; frame < 12; frame++) {
            step(rig);
            const images = stage.frame();
            const count = expectCanvas(rig, images, IDENTITY);

            expect(rig.view.stats.renderMode).toBe('canvas');
            expect(count.regions).toBeGreaterThan(5);
            expect(count.bent).toBeGreaterThan(0);
            // the pipe writes the images of the frame it drew
            expect(rig.view.stats.drawCalls).toBe(images.length);
            expect(rig.view.stats.maskDraws).toBe(0);
            expect(stage.drawn.depth()).toBe(0);
        }
    });

    it('draws a mesh that does not bend as one image, and a mesh that bends as one image per triangle', async () => {
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/spineboy-pro.skel');
        const setup = expectCanvas(rig, stage.frame(), IDENTITY);

        // no bone of the setup pose bends a mesh that hangs on one bone
        expect(setup.rigid).toBeGreaterThan(0);
        play(rig, 'run');
        for (let frame = 0; frame < 10; frame++) step(rig);
        const running = expectCanvas(rig, stage.frame(), IDENTITY);

        expect(running.bent).toBeGreaterThan(0);
        expect(running.triangles).toBeGreaterThan(running.bent);
    });

    it('draws the weighted meshes of the raptor, of Spine 4.1, 4.2 and 4.3', async () => {
        for (const version of ['4.1', '4.2', '4.3']) {
            const stage = createCanvasStage();
            const rig = await canvasRig(stage, `${version}/raptor-pro.skel`);

            play(rig, 'walk');
            for (let frame = 0; frame < 6; frame++) {
                step(rig, FRAME * 3);
                const count = expectCanvas(rig, stage.frame(), IDENTITY);

                expect(count.triangles).toBeGreaterThan(300);
            }
        }
    });

    it('draws where Pixi placed the skeleton: the position, the scale and the resolution', async () => {
        const stage = createCanvasStage(2);
        const rig = await canvasRig(stage, '4.2/spineboy-pro.skel');
        const group = new Container();

        group.position.set(30, 50);
        group.scale.set(0.5, 0.25);
        rig.view.container.position.set(100, 20);
        stage.root.addChild(group);
        group.addChild(rig.view.container);
        play(rig, 'run');
        step(rig, 0.2);
        // (x + 100, y + 20) scaled by the group, moved by it, times two pixels per unit
        const count = expectCanvas(rig, stage.frame(), [1, 0, 0, 0.5, (100 * 0.5 + 30) * 2, (20 * 0.25 + 50) * 2]);

        expect(count.regions + count.rigid + count.bent).toBeGreaterThan(10);
    });

    it('draws the slots that add or multiply with the blend mode of the 2D context', async () => {
        const stage = createCanvasStage();
        const circus = await canvasRig(stage, '4.2/celestial-circus-pro.skel');

        play(circus, 'swing');
        step(circus, 0.3);
        const images = stage.frame();

        expectCanvas(circus, images, IDENTITY);
        expect(new Set(images.map((image) => image.operation))).toEqual(new Set(['source-over', 'multiply']));
        stage.root.removeChild(circus.view.container);
        const powerup = await canvasRig(stage, '4.2/powerup-pro.skel');

        play(powerup, 'bounce');
        step(powerup, 0.3);
        const glow = stage.frame();

        expectCanvas(powerup, glow, IDENTITY);
        expect(glow.some((image) => image.operation === 'lighter')).toBe(true);
        // the context is left as Pixi's own pipes leave it
        expect(stage.drawn.state().operation).toBe('source-over');
        expect(stage.drawn.state().alpha).toBe(1);
    });

    it('draws a slot with the blend mode of the display object, and an additive slot inside it too', async () => {
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/powerup-pro.skel');

        rig.view.container.blendMode = 'multiply';
        const images = stage.frame();

        expect(images.length).toBeGreaterThan(0);
        expect(new Set(images.map((image) => image.operation))).toEqual(new Set(['multiply']));
        expect(stage.drawn.state().operation).toBe('multiply');
    });

    it('multiplies the alpha of a slot by the alpha above the skeleton, and draws nothing at 0', async () => {
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/spineboy-pro.skel');

        rig.engine.state.colors[slotIndex(rig, 'head') * 4 + 3] = 0.5;
        rig.view.container.alpha = 0.5;
        stage.world.worldColor = 0x80ffffff;
        step(rig, 0);
        const images = stage.frame();

        expectCanvas(rig, images, IDENTITY, 0.5 * (0x80 / 255));
        rig.view.container.alpha = 0;
        expect(stage.frame()).toEqual([]);
    });

    it('clips the slots of a clipping attachment with a clip path, and no slot behind its end', async () => {
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/spineboy-pro.skel');

        play(rig, 'portal');
        let clipped = 0;
        let free = 0;

        for (let frame = 0; frame < 40; frame++) {
            step(rig);
            const images = stage.frame();
            const count = expectCanvas(rig, images, IDENTITY);

            clipped += count.clipped;
            if (rig.view.stats.clips > 0) {
                // the polygon of the clipping attachment is the outermost path of every clipped image
                const outer = images.find((image) => image.clips.length > 0)?.clips[0];

                expect(outer?.rule).toBe('nonzero');
                expect(outer?.paths).toHaveLength(1);
                expect(outer?.paths[0]?.length).toBeGreaterThanOrEqual(6);
                free += images.filter((image) => image.clips.every((clip) => clip !== outer)).length;
            }
            expect(stage.drawn.depth()).toBe(0);
            expect(stage.drawn.state().clips).toEqual([]);
        }
        expect(clipped).toBeGreaterThan(40);
        // the portal itself is drawn outside of the clip
        expect(free).toBeGreaterThan(0);
    });

    it('smooths a page unless its texture scales to the nearest pixel', async () => {
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/coin-pro.skel', {}, (atlas) => {
            const textures = pageTextures(atlas);

            for (const texture of textures) texture.source.scaleMode = 'nearest';

            return textures;
        });

        expect(rig.view.stats.renderMode).toBe('batched');
        const images = stage.frame();

        expect(images.length).toBeGreaterThan(0);
        expect(images.every((image) => !image.smooth)).toBe(true);
    });

    it('draws nothing for a page without an image, and counts no image for it', async () => {
        const stage = createCanvasStage();
        // a texture of one pixel without an image, as a test of the GPU modes uses
        const rig = await canvasRig(stage, '4.2/coin-pro.skel', {}, (atlas) =>
            pageTextures(atlas).map((texture) => {
                texture.source.resource = null;

                return texture;
            }),
        );

        expect(stage.frame()).toEqual([]);
        expect(rig.view.stats.renderMode).toBe('canvas');
        expect(rig.view.stats.drawCalls).toBe(0);
    });

    it('draws the slots around an attached container before and behind it', async () => {
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/spineboy-pro.skel');
        const { attachWork } = await import('../../src/render/attach-work');
        const inserts = attachWork.createInserts(rig.view);
        const badge = new Graphics().rect(0, 0, 10, 10).fill(0xff0000);
        const order: string[] = [];

        inserts.add(slotIndex(rig, 'torso'), badge);
        inserts.add(slotIndex(rig, 'head'), new Graphics().rect(0, 0, 4, 4).fill(0x00ff00));
        step(rig, 0);
        const images = stage.frame();
        const body = canvasBodyOf(rig.view);

        // the images are the ones of the skeleton without the containers
        expectCanvas(rig, images, IDENTITY);
        for (const child of rig.view.container.children) {
            if (child.visible) order.push(child.label);
        }
        expect(order.filter((label) => label !== 'marrow-batch')).toEqual([
            'marrow-canvas',
            'Graphics',
            'marrow-canvas-tail',
            'Graphics',
            'marrow-canvas-tail',
        ]);
        expect(body?.visible).toBe(true);
        expect(rig.view.stats.drawCalls).toBe(images.length);
        // a container that leaves takes the cut with it: the tail behind the last one hides
        inserts.remove(badge);
        step(rig, 0);
        expectCanvas(rig, stage.frame(), IDENTITY);
        expect(
            rig.view.container.children.filter((child) => child.visible && child.label === 'marrow-canvas-tail'),
        ).toHaveLength(1);
    });

    it('clips to the outside of a polygon for the inverse flag of 4.3, with the even-odd rule', async () => {
        for (const version of ['4.2', '4.3']) {
            const stage = createCanvasStage();
            const rig = await canvasRig(stage, `${version}/spineboy-pro.skel`);
            const { state } = rig.engine;

            // the bones need their place: 4.3 keeps nothing inside of a polygon without area
            step(rig, 0);
            state.attachments[slotIndex(rig, 'gun')] = clipAttachment('inside-out', slotIndex(rig, 'head'), SQUARE, {
                inverse: true,
            });
            drawPose(rig.view, state);
            const images = stage.frame();
            const count = expectCanvas(rig, images, IDENTITY);
            const outer = images.find((image) => image.clips.length > 0)?.clips[0];

            expect(count.clipped).toBeGreaterThan(0);
            // the flag is one of 4.3: an older skeleton clips to the inside
            expect(outer?.rule).toBe(version === '4.3' ? 'evenodd' : 'nonzero');
            // the polygon, and for the inverse a square around everything that the polygon is a hole of
            expect(outer?.paths.map((path) => path.length)).toEqual(version === '4.3' ? [8, 8] : [8]);
            expect(stage.drawn.depth()).toBe(0);
        }
    });

    it('has a pipe that keeps nothing per skeleton, in the Canvas renderer alone', async () => {
        const stage = createCanvasStage();
        const rig = await canvasRig(stage, '4.2/coin-pro.skel');
        const count = stage.frame().length;
        const pipe = linkCanvasPipe(stage.renderer);
        const body = canvasBodyOf(rig.view);

        if (pipe === undefined || body === undefined) throw new Error('the canvas mode has a pipe and a body');
        expect(count).toBeGreaterThan(0);
        expect(Reflect.get(stage.renderer.renderPipes, 'marrow-canvas')).toBe(pipe);
        // a pose, a color and a draw order never make Pixi build the instructions again
        expect(pipe.validateRenderable()).toBe(false);
        expect(() => pipe.updateRenderable()).not.toThrow();
        expect(() => pipe.destroyRenderable()).not.toThrow();
        stage.frame();
        expect(stage.counts.builds).toBe(1);
        // a renderer of the GPU gets no such pipe
        expect(linkCanvasPipe(createStage().renderer)).toBeUndefined();
        // after the renderer is destroyed the pipe draws nothing
        pipe.destroy();
        stage.drawn.images.length = 0;
        pipe.execute(body);
        expect(stage.drawn.images).toEqual([]);
    });
});
