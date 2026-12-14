import { describe, expect, it } from 'vitest';
import { createPoseEngine, importSkeleton, MarrowError, type SkeletonModel } from '../../src/core';
import { createPair, differences, NO_REGIONS, playBoth, updateBoth } from './v43-pair';
import { TEXT as SLIDERS } from './v43-slider-rigs';

/*
 * Rare cases of the 4.3 engine: a slider that writes over the mix of a physics constraint that
 * rests, a skin that the update cache refuses, and the views of typed arrays that an update of
 * a rig with sliders made.
 */

/** A physics constraint and a slider whose animation keys the mix of the constraint, in either order. */
function mixRig(setupMix: number, sliderMix: number, sliderFirst: boolean): string {
    const physics = { type: 'physics', name: 'p', bone: 'a', x: 1, rotate: 1, mix: setupMix };
    const slider = { type: 'slider', name: 's', animation: 'inner', time: 0, mix: 1 };
    const move = {
        translate: [{ x: 0 }, { time: 0.5, x: 80, y: 30 }, { time: 1, x: 0 }],
        rotate: [{ value: 0 }, { time: 1, value: 90 }],
    };

    return JSON.stringify({
        skeleton: { spine: '4.3.39-beta' },
        bones: [
            { name: 'root' },
            { name: 'a', parent: 'root', x: 10, length: 30, rotation: 20 },
            { name: 'c', parent: 'a', x: 30 },
        ],
        slots: [],
        constraints: sliderFirst ? [slider, physics] : [physics, slider],
        skins: [{ name: 'default' }],
        animations: {
            inner: { physics: { p: { mix: [{ value: sliderMix }] } } },
            wake: { bones: { root: move }, physics: { p: { mix: [{ value: 1 }] } } },
            move: { bones: { root: move } },
        },
    });
}

describe('a slider that keys the mix of a physics constraint', () => {
    it.each([
        [0, 1, false, 1],
        [0, 1, true, 1],
        [1, 0, false, 2],
        [1, 0, true, 2],
        [0, 1, false, 2],
        [1, 0, false, 1],
    ])(
        'setup mix %d, slider mix %d, slider first %s: animation %d after a rest poses as the official core does',
        async (setupMix, sliderMix, sliderFirst, animation) => {
            const pair = await createPair({ skeleton: mixRig(setupMix, sliderMix, sliderFirst), atlas: NO_REGIONS });
            const found: string[] = [];

            for (let i = 0; i < 400 && found.length === 0; i++) {
                updateBoth(pair, 1 / 60);
                found.push(...differences(pair, `at rest ${i}`));
            }
            const { version } = pair.engine.state;

            for (let i = 0; i < 100 && found.length === 0; i++) {
                updateBoth(pair, 1 / 60);
                found.push(...differences(pair, `still at rest ${i}`));
            }
            // the case is a skeleton that rests
            expect(pair.engine.state.version).toBe(version);
            playBoth(pair, 0, animation, true);
            for (let i = 0; i < 200 && found.length === 0; i++) {
                updateBoth(pair, 1 / 60);
                found.push(...differences(pair, `playing ${i}`));
            }
            expect(found).toEqual([]);
        },
    );
});

/** A model with a skin whose IK constraint has no bones, which the official update cache cannot sort. */
async function badSkinModel(): Promise<SkeletonModel> {
    const path = {
        type: 'path',
        lengths: [30, 60],
        vertexCount: 6,
        vertices: [-10, 0, 0, 0, 10, 5, 30, 25, 40, 30, 50, 35],
    };
    const model = await importSkeleton(
        JSON.stringify({
            skeleton: { spine: '4.3.39-beta' },
            bones: [
                { name: 'root' },
                { name: 'a', parent: 'root', x: 10, length: 30 },
                { name: 't', parent: 'root', x: 50, y: 20 },
                { name: 'g', parent: 'root', x: 5, skin: true },
            ],
            slots: [{ name: 's0', bone: 'a', attachment: 'p0' }],
            constraints: [{ type: 'ik', name: 'gated', bones: ['a'], target: 't', skin: true }],
            skins: [
                { name: 'default', attachments: { s0: { p0: path } } },
                { name: 'bad', ik: ['gated'], bones: ['g'] },
                { name: 'x', attachments: { s0: { p0: { ...path, lengths: [10, 20] } } } },
            ],
            animations: { move: { bones: { a: { rotate: [{ value: 0 }, { time: 1, value: 90 }] } } } },
        }),
    );

    // a model made by hand: the readers may refuse such a file
    return {
        ...model,
        constraints: model.constraints.map((data) =>
            data.type === 'ik' ? { ...data, bones: new Int16Array(0) } : data,
        ),
    };
}

describe('a skin that the update cache refuses', () => {
    it('leaves the engine in the skin it had', async () => {
        const model = await badSkinModel();
        const engine = await createPoseEngine(model);
        const reference = await createPoseEngine(model);

        for (const each of [engine, reference]) {
            each.setSkin(2);
            each.setAnimation(0, 0, true);
            each.update(0.1);
        }
        for (let i = 0; i < 2; i++) {
            let error: unknown;

            try {
                engine.setSkin(1);
            } catch (thrown) {
                error = thrown;
            }
            // the second call throws as the first did: the engine did not take the skin
            expect(error).toBeInstanceOf(MarrowError);
            expect(String(error)).toContain('"gated" has no bones');
            expect(engine.state.skin).toBe(2);
            expect(engine.skins).toEqual([2]);
            expect([...engine.state.active]).toEqual([...reference.state.active]);
        }
        expect(() => engine.setSkins([2, 1])).toThrow('"gated" has no bones');
        expect(engine.skins).toEqual([2]);
        for (const each of [engine, reference]) each.update(0.1);
        expect([...engine.state.world]).toEqual([...reference.state.world]);
        expect([...engine.state.local]).toEqual([...reference.state.local]);
        expect(engine.state.attachments).toEqual(reference.state.attachments);
    });
});

describe('the updates of a rig with sliders', () => {
    it.each([
        ['with nothing playing', -1, false],
        ['with an animation that ended', 3, false],
        ['with an animation that loops', 3, true],
    ])('make no view of a typed array %s', async (_name, animation, loop) => {
        const engine = await createPoseEngine(await importSkeleton(SLIDERS));
        const original = Float64Array.prototype.subarray;
        let views = 0;

        if (animation >= 0) engine.setAnimation(0, animation, loop);
        for (let i = 0; i < 2000; i++) {
            engine.update(1 / 60);
            engine.takeEvents();
        }
        Float64Array.prototype.subarray = function counted(this: Float64Array, begin?: number, end?: number) {
            views++;

            return original.call(this, begin, end);
        };
        try {
            for (let i = 0; i < 640; i++) {
                engine.update(1 / 60);
                engine.takeEvents();
            }
        } finally {
            Float64Array.prototype.subarray = original;
        }
        expect(views).toBe(0);
    });
});
