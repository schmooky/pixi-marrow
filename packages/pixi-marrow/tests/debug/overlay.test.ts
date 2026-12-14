import { Container } from 'pixi.js';
import { SilkGraphics } from 'pixi-silk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { viewOf } from '../../src/api/view-of';
import { DEBUG_LAYERS, MarrowDebug } from '../../src/debug';
import { drawnTriangles } from '../../src/debug/drawn';
import { MarrowError, MarrowSpine } from '../../src/index';
import { FRAME, fixtureAsset } from '../api/helpers';

/*
 * The overlay object: which layers draw, when it draws again, what it leaves behind. That the
 * shapes are the official ones is shapes.test.ts.
 */

/** The SilkGraphics children of an overlay: the heat, the lines and the dots, in that order. */
function layersOf(debug: MarrowDebug): SilkGraphics[] {
    return debug.children.filter((child): child is SilkGraphics => child instanceof SilkGraphics);
}

const primitives = (debug: MarrowDebug): number[] => layersOf(debug).map((g) => g.primitiveCount);

/** What Pixi calls for the overlay in each render of its render group, whether Pixi draws it or not. */
function render(debug: MarrowDebug): void {
    if (debug.onRender === null) throw new Error('the overlay has no render hook');
    Reflect.apply(debug.onRender, debug, []);
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('a debug overlay', () => {
    it('draws the default layers on top of the skeleton, and more when a layer is turned on', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/spineboy-pro.skel'), { autoUpdate: false });
        const debug = new MarrowDebug(spine);

        spine.update(FRAME);
        debug.refresh();
        expect(spine.children.at(-1)).toBe(debug);
        const [heat = 0, lines = 0, dots = 0] = primitives(debug);

        expect(heat).toBe(0);
        expect(lines).toBeGreaterThan(0);
        expect(dots).toBeGreaterThan(0);
        debug.layers.meshTriangles = true;
        debug.refresh();
        expect(primitives(debug)[1]).toBeGreaterThan(lines);
        // nothing at all
        for (const layer of Object.keys(DEBUG_LAYERS) as (keyof typeof DEBUG_LAYERS)[]) debug.layers[layer] = false;
        debug.refresh();
        expect(primitives(debug)).toEqual([0, 0, 0]);
        spine.destroy();
    });

    it('draws again only when the pose, a layer or the width changed', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/spineboy-pro.skel'), { autoUpdate: false });
        const debug = new MarrowDebug(spine);
        const clears = vi.spyOn(SilkGraphics.prototype, 'clear');

        spine.update(FRAME);
        debug.refresh();
        const once = clears.mock.calls.length;

        expect(once).toBeGreaterThan(0);
        // a skeleton at rest: one check, no drawing
        debug.refresh();
        debug.refresh();
        expect(clears.mock.calls.length).toBe(once);
        spine.play('walk', { loop: true });
        spine.update(FRAME);
        debug.refresh();
        expect(clears.mock.calls.length).toBe(once * 2);
        debug.lineWidth = 2;
        debug.refresh();
        expect(clears.mock.calls.length).toBe(once * 3);
        spine.destroy();
    });

    it('fills every triangle the skeleton draws in the overdraw layer', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/tank-pro.skel'), { autoUpdate: false });
        const debug = new MarrowDebug(spine, { layers: { overdraw: true, regions: false, meshHulls: false } });

        spine.update(FRAME);
        debug.refresh();
        const view = viewOf(spine);

        if (view === undefined) throw new Error('no view');
        const triangles = drawnTriangles(view).length / 6;

        expect(triangles).toBeGreaterThan(0);
        expect(primitives(debug)[0]).toBe(triangles);
        expect(layersOf(debug)[0]?.blendMode).toBe('add');
        spine.destroy();
    });

    it('labels the events that fire, and lets the labels go after a second', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/spineboy-pro.skel'), { autoUpdate: false });
        const debug = new MarrowDebug(spine, { layers: { events: true } });
        const labels = debug.children.at(-1);
        let now = 1000;

        vi.spyOn(performance, 'now').mockImplementation(() => now);
        spine.play('walk', { loop: true });
        for (let i = 0; i < 40; i++) {
            spine.update(1 / 30);
            debug.refresh();
        }
        // the walk of spineboy fires footstep events
        expect(labels?.children.length).toBeGreaterThan(0);
        now += 1500;
        debug.refresh();
        expect(labels?.children.length).toBe(0);
        spine.destroy();
    });

    it('draws nothing while it is hidden or its skeleton is, and draws the pose of the moment when it shows again', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/spineboy-pro.skel'), { autoUpdate: false });
        const stage = new Container();
        const debug = new MarrowDebug(spine);
        const clears = vi.spyOn(SilkGraphics.prototype, 'clear');
        const frames = (count: number): void => {
            for (let i = 0; i < count; i++) {
                spine.update(FRAME);
                render(debug);
            }
        };

        stage.addChild(spine);
        spine.play('walk', { loop: true });
        frames(1);
        const once = clears.mock.calls.length;

        expect(once).toBeGreaterThan(0);
        for (const hide of [debug, spine, stage]) {
            hide.visible = false;
            frames(10);
            expect(clears.mock.calls.length).toBe(once);
            hide.visible = true;
            hide.renderable = false;
            frames(10);
            expect(clears.mock.calls.length).toBe(once);
            hide.renderable = true;
        }
        // the pose moved on while nobody looked
        render(debug);
        expect(clears.mock.calls.length).toBe(once * 2);
        render(debug);
        expect(clears.mock.calls.length).toBe(once * 2);
        spine.destroy();
    });

    it('leaves the bounds of its skeleton as they are', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/spineboy-pro.skel'), { autoUpdate: false });
        const stage = new Container();
        const boxOf = (): number[] => {
            const local = spine.getLocalBounds();
            const global = spine.getBounds();

            return [local.minX, local.minY, local.maxX, local.maxY, global.minX, global.minY, global.maxX, global.maxY];
        };

        stage.addChild(spine);
        spine.position.set(40, 30);
        spine.update(FRAME);
        const alone = boxOf();
        const debug = new MarrowDebug(spine, { layers: { meshTriangles: true, overdraw: true } });

        debug.refresh();
        // the overlay has something to measure: the bones of spineboy reach past its images
        expect(debug.getLocalBounds().width).toBeGreaterThan(0);
        expect(boxOf()).toEqual(alone);
        expect(alone[2]).toBeGreaterThan(alone[0] ?? 0);
        spine.destroy();
    });

    it('holds 16 event labels at most without a render, and none while it is hidden', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/spineboy-pro.skel'), { autoUpdate: false });
        const debug = new MarrowDebug(spine, { layers: { events: true } });
        const labels = debug.children.at(-1);
        let now = 1000;
        let fired = 0;

        vi.spyOn(performance, 'now').mockImplementation(() => now);
        spine.on('event', () => fired++);
        spine.play('walk', { loop: true });
        // a game in a tab that the browser does not draw: updates, no render
        for (let i = 0; i < 1200; i++) spine.update(1 / 30);
        expect(fired).toBeGreaterThan(40);
        expect(labels?.children.length).toBe(16);
        // a label of more than a second goes when the next one comes, also without a render
        now += 1500;
        const before = fired;

        while (fired === before) spine.update(1 / 30);
        const fresh = fired - before;

        expect(labels?.children.length).toBe(fresh);
        debug.visible = false;
        for (let i = 0; i < 1200; i++) spine.update(1 / 30);
        expect(fired - before).toBeGreaterThan(40);
        expect(labels?.children.length).toBe(fresh);
        spine.destroy();
    });

    it('throws for a layer it does not have', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/coin-pro.skel'), { autoUpdate: false });
        const make = () => new MarrowDebug(spine, { layers: { bonez: true } as never });

        expect(make).toThrow(MarrowError);
        expect(make).toThrow(/no layer "bonez"/);
        expect(make).toThrow(expect.objectContaining({ code: 'invalid-option' }));
        spine.destroy();
    });

    it('lets go of the skeleton when it is destroyed', async () => {
        const spine = new MarrowSpine(await fixtureAsset('4.2/coin-pro.skel'), { autoUpdate: false });
        const before = spine.listenerCount('event');
        const debug = new MarrowDebug(spine);

        expect(spine.listenerCount('event')).toBe(before + 1);
        debug.destroy();
        expect(spine.listenerCount('event')).toBe(before);
        expect(spine.children).not.toContain(debug);
        spine.destroy();
    });
});
