import { describe, expect, it } from 'vitest';
import { createPoseEngine, importSkeleton, type PoseEngine, type SkeletonModel } from '../../src/core';
import { animationIndex, FRAME, importRig, VERSIONS } from '../api/helpers';

/*
 * `PoseEngine.deform`, which `lod` turns off for a skeleton drawn small. Off, every deform is
 * cleared at once and the deform timelines are left out. Back on, the next update applies them
 * again, also when the pose rested and the engine would skip the apply as one that repeats.
 */

/** A rig with deform timelines and the animation that has them, in every version. */
const RIGS = [
    { file: 'goblins-pro', skin: 'goblin', animation: 'walk', loop: true },
    { file: 'alien-pro', skin: null, animation: 'death', loop: false },
] as const;

/** An engine that plays an animation on track 0 from the setup pose. */
async function playing(model: SkeletonModel, rig: (typeof RIGS)[number]): Promise<PoseEngine> {
    const engine = await createPoseEngine(model);

    if (rig.skin !== null) engine.setSkin(model.skins.findIndex((skin) => skin.name === rig.skin));
    engine.setAnimation(0, animationIndex(model, rig.animation), rig.loop);

    return engine;
}

/** The slots that the deform timelines of an animation write. */
function deformSlots(model: SkeletonModel, animation: number): Set<number> {
    const slots = new Set<number>();

    for (const timeline of model.animations[animation]?.timelines ?? []) {
        if (timeline.kind === 'deform') slots.add(timeline.target);
    }

    return slots;
}

/** The slots with a deform, and their lengths. */
function deformed(engine: PoseEngine): number[] {
    return [...engine.state.deformLengths].flatMap((length, slot) => (length > 0 ? [slot] : []));
}

/** Expects two engines to hold the same pose: world transforms, deforms and attachments. */
function expectSamePose(actual: PoseEngine, expected: PoseEngine): void {
    const a = actual.state;
    const b = expected.state;

    expect([...a.world]).toEqual([...b.world]);
    expect([...a.deformLengths]).toEqual([...b.deformLengths]);
    expect(a.attachments).toEqual(b.attachments);
    for (let slot = 0; slot < b.deformLengths.length; slot++) {
        const length = Number(b.deformLengths[slot]);

        expect([...(a.deform[slot] ?? new Float64Array(0)).subarray(0, length)]).toEqual([
            ...(b.deform[slot] ?? new Float64Array(0)).subarray(0, length),
        ]);
    }
}

describe.each(VERSIONS)('the deform switch of the %s engine', (version) => {
    it.each(RIGS)('clears every deform at once and leaves the timelines out: $file', async (rig) => {
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const engine = await playing(model, rig);

        for (let i = 0; i < 20; i++) engine.update(FRAME);
        const shown = deformed(engine);
        const before = engine.state.version;

        expect(shown.length).toBeGreaterThan(0);
        expect(engine.deform).toBe(true);
        engine.deform = false;
        expect(engine.deform).toBe(false);
        expect(deformed(engine)).toEqual([]);
        // a view sees the change by the stamps, before any update
        expect(engine.state.version).not.toBe(before);
        for (const slot of shown) expect(Number(engine.state.slotStamps[slot])).toBe(engine.state.version);
        for (let i = 0; i < 30; i++) {
            engine.update(FRAME);
            expect(deformed(engine)).toEqual([]);
        }
        // a second write of the same value changes nothing
        const kept = engine.state.version;

        engine.deform = false;
        expect(engine.state.version).toBe(kept);
    });

    it.each(RIGS)('applies the deform again in the next update after it is back on: $file', async (rig) => {
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const engine = await playing(model, rig);
        const reference = await playing(model, rig);

        for (let i = 0; i < 10; i++) {
            engine.update(FRAME);
            reference.update(FRAME);
        }
        engine.deform = false;
        for (let i = 0; i < 15; i++) {
            engine.update(FRAME);
            reference.update(FRAME);
        }
        engine.deform = true;
        engine.update(FRAME);
        reference.update(FRAME);
        expect(deformed(engine).length).toBeGreaterThan(0);
        expectSamePose(engine, reference);
    });

    it('brings the deform back to a pose that rests at the end of its animation', async () => {
        const rig = RIGS[1];
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const engine = await playing(model, rig);
        const reference = await playing(model, rig);
        const steps = Math.ceil((model.animations[animationIndex(model, rig.animation)]?.duration ?? 0) / FRAME) + 90;

        // long past the end, the engine skips the applies that repeat
        for (let i = 0; i < steps; i++) {
            engine.update(FRAME);
            reference.update(FRAME);
        }
        engine.deform = false;
        for (let i = 0; i < 70; i++) engine.update(FRAME);
        expect(deformed(engine)).toEqual([]);
        engine.deform = true;
        engine.update(FRAME);
        reference.update(FRAME);
        expect(deformed(engine).length).toBeGreaterThan(0);
        expectSamePose(engine, reference);
    });
    it.each(RIGS)('keeps the deform of a pose that no track writes any more: $file', async (rig) => {
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const engine = await playing(model, rig);
        const reference = await playing(model, rig);
        const both = (times: number): void => {
            for (let i = 0; i < times; i++) {
                engine.update(FRAME);
                reference.update(FRAME);
            }
        };

        both(12);
        // the official skeleton keeps every deform when its tracks are cleared
        engine.clearTracks();
        reference.clearTracks();
        both(3);
        expect(deformed(reference).length).toBeGreaterThan(0);
        engine.deform = false;
        both(3);
        expect(deformed(engine)).toEqual([]);
        engine.deform = true;
        expect(deformed(engine)).toEqual(deformed(reference));
        both(3);
        expectSamePose(engine, reference);
    });

    it.each(RIGS)('mixes a deform out to the setup shape while the switch is off: $file', async (rig) => {
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const animation = animationIndex(model, rig.animation);
        const keyed = deformSlots(model, animation);
        // another animation that deforms none of those slots, so that only the mix out writes them
        const other = model.animations.findIndex(
            (_, i) => i !== animation && [...deformSlots(model, i)].every((slot) => !keyed.has(slot)),
        );

        for (const next of [-1, other]) {
            const engine = await playing(model, rig);
            const reference = await playing(model, rig);
            const both = (call: (pose: PoseEngine) => void): void => {
                call(engine);
                call(reference);
            };

            for (let i = 0; i < 12; i++) both((pose) => pose.update(FRAME));
            engine.deform = false;
            if (next < 0) both((pose) => pose.setEmptyAnimation(0, 0.2));
            else both((pose) => pose.configure(pose.setAnimation(0, next, true), { mixDuration: 0.2 }));
            for (let i = 0; i < 40; i++) both((pose) => pose.update(FRAME));
            engine.deform = true;
            for (let i = 0; i < 3; i++) both((pose) => pose.update(FRAME));
            expectSamePose(engine, reference);
        }
    });

    it.each(RIGS)('takes up a mix out that is under way when the switch is back on: $file', async (rig) => {
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const engine = await playing(model, rig);
        const reference = await playing(model, rig);
        const both = (times: number): void => {
            for (let i = 0; i < times; i++) {
                engine.update(FRAME);
                reference.update(FRAME);
            }
        };

        both(12);
        engine.deform = false;
        engine.setEmptyAnimation(0, 0.5);
        reference.setEmptyAnimation(0, 0.5);
        both(10);
        engine.deform = true;
        both(1);
        expectSamePose(engine, reference);
        both(40);
        expectSamePose(engine, reference);
    });

    it('forgets the deform of a slot that showed another attachment meanwhile', async () => {
        const rig = RIGS[0];
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const engine = await playing(model, rig);
        const reference = await playing(model, rig);
        const both = (call: (pose: PoseEngine) => void): void => {
            call(engine);
            call(reference);
        };

        for (let i = 0; i < 12; i++) both((pose) => pose.update(FRAME));
        both((pose) => pose.clearTracks());
        const slot = deformed(reference)[0] ?? -1;
        const shown = reference.state.attachments[slot] ?? null;

        expect(shown).not.toBeNull();
        engine.deform = false;
        // away and back: the official runtime clears the deform of the slot on the way
        both((pose) => pose.setAttachment(slot, null));
        both((pose) => pose.setAttachment(slot, shown));
        engine.deform = true;
        both((pose) => pose.update(FRAME));
        expect(deformed(reference)).not.toContain(slot);
        expectSamePose(engine, reference);
    });
});

/** A path that two bones follow, and an animation that bends the path with deform keys. A mesh is not in it. */
function pathRig(version: string): string {
    const path = {
        type: 'path',
        lengths: [40, 80],
        vertexCount: 6,
        vertices: [-10, 0, 0, 0, 10, 5, 30, 25, 40, 30, 50, 35],
    };
    const ride = { name: 'ride', bones: ['c1', 'c2'], positionMode: 'percent', position: 0.3, rotateMode: 'chain' };
    const keys = [
        { vertices: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
        { time: 1, vertices: [0, 40, 0, 40, 0, 40, 0, -60, 0, -60, 0, -60] },
    ];

    return JSON.stringify({
        skeleton: { spine: version },
        bones: [
            { name: 'root' },
            { name: 'hip', parent: 'root', x: 10, y: 20 },
            { name: 'c1', parent: 'root', length: 18, x: 4, y: 6 },
            { name: 'c2', parent: 'c1', length: 18, x: 18 },
        ],
        slots: [{ name: 'track', bone: 'hip', attachment: 'line' }],
        ...(version.startsWith('4.3')
            ? { constraints: [{ type: 'path', ...ride, slot: 'track' }] }
            : { path: [{ ...ride, target: 'track' }] }),
        skins: [{ name: 'default', attachments: { track: { line: path } } }],
        animations: { bend: { attachments: { default: { track: { line: { deform: keys } } } } } },
    });
}

describe.each(['4.1.24', '4.2.24', '4.3.39-beta'])('the deform switch and a path of a Spine %s skeleton', (version) => {
    it('leaves the deform of a path on, so that the bones on the path stay where they are', async () => {
        const model = await importSkeleton(pathRig(version));
        const engine = await createPoseEngine(model);
        const reference = await createPoseEngine(model);
        const both = (times: number): void => {
            for (let i = 0; i < times; i++) {
                engine.update(FRAME);
                reference.update(FRAME);
                expectSamePose(engine, reference);
            }
        };

        engine.deform = false;
        engine.setAnimation(0, 0, true);
        reference.setAnimation(0, 0, true);
        both(20);
        // the path is bent, and the bones are on the bent path
        expect(deformed(reference)).toEqual([0]);
        engine.deform = true;
        both(5);
        engine.deform = false;
        expectSamePose(engine, reference);
        both(20);
        engine.clearTracks();
        reference.clearTracks();
        both(3);
        engine.deform = true;
        both(3);
    });
});

describe.each(VERSIONS)('tracks that are cleared while the deform switch of the %s engine is off', (version) => {
    it.each(RIGS)('leave the deform of the moment they are cleared at: $file', async (rig) => {
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const engine = await playing(model, rig);
        const reference = await playing(model, rig);
        const both = (times: number): void => {
            for (let i = 0; i < times; i++) {
                engine.update(FRAME);
                reference.update(FRAME);
            }
        };

        both(8);
        engine.deform = false;
        both(9);
        engine.clearTrack(0);
        reference.clearTrack(0);
        both(3);
        expect(deformed(engine)).toEqual([]);
        engine.deform = true;
        expectSamePose(engine, reference);
        both(3);
        expectSamePose(engine, reference);
    });

    it.each(RIGS)('leave it also after clearTracks and after a rest: $file', async (rig) => {
        const { model } = await importRig(`${version}/${rig.file}.skel`);
        const engine = await playing(model, rig);
        const reference = await playing(model, rig);
        const both = (times: number): void => {
            for (let i = 0; i < times; i++) {
                engine.update(FRAME);
                reference.update(FRAME);
            }
        };

        engine.deform = false;
        both(17);
        engine.clearTracks();
        reference.clearTracks();
        both(80);
        engine.deform = true;
        both(1);
        expectSamePose(engine, reference);
    });
});
