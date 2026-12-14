import { describe, expect, it } from 'vitest';
import { createPoseEngine, type PoseEngine, type SkeletonModel } from '../../src/core';
import { animationIndex, FRAME, importRig, VERSIONS } from '../api/helpers';

/*
 * `PoseEngine.advance` leaves the pose behind the tracks: the display object calls it for a
 * skeleton that nothing draws. A command that reads or writes the pose first poses the skeleton
 * at the current times, with every timeline of the animation. So a skeleton that was hidden and
 * then stopped shows the pose of the time it was stopped at, as one that was posed in every update.
 *
 * tests/parity/pose-lag.test.ts runs the same against the official cores, on every rig.
 */

/** How many updates pass while the skeleton is hidden. */
const HIDDEN = 40;

/** An engine that plays an animation of spineboy and was posed once. */
async function playing(version: string, animation: string): Promise<{ engine: PoseEngine; model: SkeletonModel }> {
    const { model } = await importRig(`${version}/spineboy-pro.skel`);
    const engine = await createPoseEngine(model);

    engine.setAnimation(0, animationIndex(model, animation), false);
    engine.update(FRAME);
    engine.takeEvents();

    return { engine, model };
}

/** Two engines at the same time: one was posed in every update, the other one left its pose behind. */
async function pair(version: string, animation: string): Promise<{ posed: PoseEngine; lagging: PoseEngine }> {
    const { engine: posed } = await playing(version, animation);
    const { engine: lagging } = await playing(version, animation);

    for (let i = 0; i < HIDDEN; i++) {
        posed.update(FRAME);
        lagging.advance(FRAME);
    }

    return { posed, lagging };
}

/** What a renderer reads of the slots. */
function slots(engine: PoseEngine): Record<string, unknown> {
    const { state } = engine;

    return {
        attachments: state.attachments.map((attachment) => attachment?.name ?? null),
        colors: [...state.colors],
        darkColors: [...state.darkColors],
        drawOrder: [...state.drawOrder],
        // the index of a slot that shows nothing is drawn nowhere
        sequenceIndices: [...state.sequenceIndices].map((index, slot) => (state.attachments[slot] ? index : -1)),
        deform: [...state.deformLengths].map((length, slot) => [...(state.deform[slot] ?? [])].slice(0, length)),
    };
}

/**
 * Expects two engines to hold the same pose. Numbers of the bones are equal within rounding: the
 * official timelines of 4.1 and 4.2 add a difference to the value the pose holds, so the last
 * bits of a value depend on the updates before it.
 */
function expectSamePose(actual: PoseEngine, expected: PoseEngine): void {
    expect(slots(actual)).toEqual(slots(expected));
    for (const key of ['local', 'world'] as const) {
        const a = actual.state[key];
        const b = expected.state[key];

        for (let i = 0; i < b.length; i++) expect(a[i], `${key}[${i}]`).toBeCloseTo(Number(b[i]), 6);
    }
}

describe.each(VERSIONS)('a pose that advance left behind, Spine %s', (version) => {
    // death changes the eyes and the mouth, and shoot the colors of the muzzle
    describe.each(['death', 'shoot'])('%s', (animation) => {
        it('is the pose of the stop time after clearTracks', async () => {
            const { posed, lagging } = await pair(version, animation);

            expect(slots(lagging)).not.toEqual(slots(posed));
            posed.clearTracks();
            lagging.clearTracks();
            expectSamePose(lagging, posed);
            // the skeleton is shown again: the pose stays
            posed.update(0);
            lagging.update(0);
            expectSamePose(lagging, posed);
        });

        it('is the pose of the stop time after clearTrack', async () => {
            const { posed, lagging } = await pair(version, animation);

            posed.clearTrack(0);
            lagging.clearTrack(0);
            expectSamePose(lagging, posed);
        });

        it('is the pose the next update shows', async () => {
            const { posed, lagging } = await pair(version, animation);

            posed.update(FRAME);
            lagging.update(FRAME);
            expectSamePose(lagging, posed);
        });

        it('is the pose that catchUp gives, for a read of the arrays of the state', async () => {
            const { posed, lagging } = await pair(version, animation);

            lagging.catchUp();
            expectSamePose(lagging, posed);
            // the pose is not behind any more: a second call changes nothing
            const { version: caught } = lagging.state;
            const world = [...lagging.state.world];

            lagging.catchUp();
            expect(lagging.state.version).toBe(caught);
            expect([...lagging.state.world]).toEqual(world);
        });
    });

    it('fires no event again when the pose catches up', async () => {
        const { posed, lagging } = await pair(version, 'run');
        const types = (engine: PoseEngine): string[] => engine.takeEvents().map((event) => event.type);
        const heard = types(lagging);

        expect(heard).toEqual(types(posed));
        expect(heard).toContain('event');
        // the pose catches up in this call: only the end of the entry is heard
        posed.clearTracks();
        lagging.clearTracks();
        expect(types(lagging)).toEqual(types(posed));
    });

    it('leaves the pose state as it is in advance itself', async () => {
        const { engine } = await playing(version, 'death');
        const { version: before } = engine.state;
        const shown = slots(engine);

        for (let i = 0; i < HIDDEN; i++) engine.advance(FRAME);
        expect(engine.state.version).toBe(before);
        expect(slots(engine)).toEqual(shown);
    });

    it('catches up before a slot is read or written', async () => {
        const write = async (run: (engine: PoseEngine) => void): Promise<void> => {
            const { posed, lagging } = await pair(version, 'shoot');

            run(posed);
            run(lagging);
            expectSamePose(lagging, posed);
        };

        await write((engine) => engine.setColor(0, 0.5, 0.25, 1, 0.5));
        await write((engine) => engine.setAttachment(0, null));
        await write((engine) => engine.setupPoseSlots());
        await write((engine) => engine.setupPoseBones());
        await write((engine) => engine.setupPose());
        await write((engine) => {
            engine.deform = false;
        });
        // the alpha of a slot is set with the color the pose holds
        await write((engine) => {
            const { colors } = engine.slotPose;

            engine.setColor(3, Number(colors[12]), Number(colors[13]), Number(colors[14]), 0.5);
        });
    });

    it('mixes a later alpha from the pose of the current time', async () => {
        const { model } = await importRig(`${version}/spineboy-pro.skel`);
        const engines = await Promise.all([createPoseEngine(model), createPoseEngine(model)]);
        const [posed, lagging] = engines;

        if (posed === undefined || lagging === undefined) throw new Error('no engines');
        const entries = engines.map((engine) => engine.setAnimation(0, animationIndex(model, 'shoot'), true));

        for (let i = 0; i < HIDDEN; i++) {
            if (i === 0) lagging.update(FRAME);
            else lagging.advance(FRAME);
            posed.update(FRAME);
        }
        engines.forEach((engine, i) => {
            const entry = entries[i];

            if (entry !== undefined) engine.configure(entry, { alpha: 0.5 });
            engine.update(FRAME);
        });
        expectSamePose(lagging, posed);
    });
});
