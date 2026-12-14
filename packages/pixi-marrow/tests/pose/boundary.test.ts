import { describe, expect, it } from 'vitest';
import {
    createPoseEngine,
    MarrowError,
    type PoseEngine,
    type PoseEvent,
    type TrackEntry,
    type TrackFields,
} from '../../src/core';
import { FRAME, importRig, VERSIONS } from '../api/helpers';

/*
 * What a pose engine takes from outside. The official cores check none of it: a number that is
 * not finite stays in the pose for good, a long update with physics never ends, and a track
 * index costs memory for every track below it. An engine throws a `MarrowError` before it changes
 * anything.
 */

/** A call as JavaScript can make it: with values the types do not allow. */
type Loose = (engine: Record<string, (...args: unknown[]) => unknown>) => unknown;

async function playing(id: string): Promise<PoseEngine> {
    const engine = await createPoseEngine((await importRig(id)).model);

    engine.setAnimation(0, 0, true);
    engine.update(FRAME);
    engine.takeEvents();

    return engine;
}

function errorOf(run: () => unknown): unknown {
    try {
        run();
    } catch (error) {
        return error;
    }

    return undefined;
}

/** Runs a call on a playing engine, loosely typed. Returns what it threw, and whether the engine still poses numbers. */
async function refused(id: string, run: Loose): Promise<{ code: string | undefined; sane: boolean; events: number }> {
    const engine = await playing(id);
    const loose: unknown = engine;
    const error = errorOf(() => run(loose as Parameters<Loose>[0]));
    const events = engine.takeEvents().length;

    engine.update(FRAME);
    engine.update(FRAME);

    return {
        code: error instanceof MarrowError ? error.code : error === undefined ? undefined : String(error),
        sane: [...engine.state.world, ...engine.state.local].every((value) => Number.isFinite(value)),
        events,
    };
}

const NOT_FINITE = [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, '0.1', undefined] as const;

describe.each(VERSIONS)('the boundary of a Spine %s pose engine', (version) => {
    const spineboy = `${version}/spineboy-pro.skel`;
    const refusal = { code: 'invalid-option', sane: true, events: 0 };

    it.each(NOT_FINITE)('refuses %s for a number', async (value) => {
        const calls: Loose[] = [
            (engine) => engine.update?.(value),
            (engine) => engine.advance?.(value),
            (engine) => engine.setMix?.(0, 1, value),
            (engine) => engine.addAnimation?.(0, 1, true, value),
            (engine) => engine.setEmptyAnimation?.(0, value),
            (engine) => engine.addEmptyAnimation?.(0, value, 0),
            (engine) => engine.addEmptyAnimation?.(0, 0, value),
            (engine) => engine.physicsTranslate?.(value, 0),
            (engine) => engine.physicsRotate?.(0, 0, value),
            (engine) => Reflect.set(engine, 'timeScale', value),
            (engine) => Reflect.set(engine, 'defaultMix', value),
        ];

        for (const call of calls) expect(await refused(spineboy, call), String(call)).toEqual(refusal);
    });

    it('refuses a field of an entry that is not finite', async () => {
        for (const value of [Number.NaN, Number.POSITIVE_INFINITY]) {
            const engine = await playing(spineboy);
            const entry = engine.solo();

            if (entry === null) throw new Error('no entry');
            const error = errorOf(() => engine.configure(entry, { timeScale: 2, trackEnd: value }));

            expect(error).toBeInstanceOf(MarrowError);
            expect(error).toMatchObject({ code: 'invalid-option' });
            expect(String(error)).toContain('takes a finite number');
            // every field is checked before the first one is written
            expect(entry.timeScale).toBe(1);
        }
    });

    it('refuses fields that are no object', async () => {
        const engine = await playing(spineboy);
        const entry = engine.solo();

        if (entry === null) throw new Error('no entry');
        for (const fields of [null, 2, 'loop']) {
            const loose: unknown = fields;

            expect(errorOf(() => engine.configure(entry, loose as TrackFields))).toMatchObject({
                code: 'invalid-option',
            });
        }
    });

    it('configures only an entry that plays or waits in the engine itself', async () => {
        const engine = await playing(spineboy);
        const other = await playing(spineboy);
        const first = engine.solo();
        const foreign = other.solo();

        if (first === null || foreign === null) throw new Error('no entry');
        const loose: unknown[] = [foreign, { ...first }, null, undefined, 'entry'];

        for (const entry of loose) {
            expect(errorOf(() => engine.configure(entry as TrackEntry, { alpha: 0.25 }))).toMatchObject({
                code: 'invalid-option',
            });
        }
        expect(foreign.alpha).toBe(1);
        // an entry that mixes out and one that waits are entries of the engine
        engine.setMix(0, 1, 0.5);
        const second = engine.setAnimation(0, 1, true);
        const queued = engine.addAnimation(0, 0, true, 0);

        engine.update(FRAME);
        for (const entry of [first, second, queued]) engine.configure(entry, { alpha: 0.5 });
        expect([first.alpha, second.alpha, queued.alpha]).toEqual([0.5, 0.5, 0.5]);
        // the mix ends: the first entry is disposed
        const heard: PoseEvent[] = [];

        for (let i = 0; i < 5; i++) {
            engine.update(0.3);
            heard.push(...engine.takeEvents());
        }
        expect(heard.some((event) => event.type === 'dispose' && event.entry === first)).toBe(true);
        expect(errorOf(() => engine.configure(first, { alpha: 1 }))).toMatchObject({ code: 'invalid-option' });
        engine.clearTracks();
        for (const entry of [second, queued]) {
            expect(errorOf(() => engine.configure(entry, { alpha: 1 }))).toMatchObject({ code: 'invalid-option' });
        }
    });

    it('refuses a list of skins that is no list, and an attachment that is none', async () => {
        const calls: Loose[] = [
            (engine) => engine.setSkins?.(null),
            (engine) => engine.setSkins?.(undefined),
            (engine) => engine.setSkins?.(3),
            (engine) => engine.setAttachment?.(0, undefined),
            (engine) => engine.setAttachment?.(0, {}),
            (engine) => engine.setAttachment?.(0, 'gun'),
        ];

        for (const call of calls) expect(await refused(spineboy, call), String(call)).toEqual(refusal);
    });

    it.each([1024, 2 ** 32, 30_000_000, -1, 1.5, Number.NaN, '0', undefined])(
        'refuses the track index %s',
        async (track) => {
            const calls: Loose[] = [
                (engine) => engine.setAnimation?.(track, 0, true),
                (engine) => engine.addAnimation?.(track, 0, true, 0),
                (engine) => engine.setEmptyAnimation?.(track, 0),
                (engine) => engine.addEmptyAnimation?.(track, 0, 0),
            ];

            for (const call of calls) expect(await refused(spineboy, call), String(call)).toEqual(refusal);
        },
    );

    it('takes the track index 1023', async () => {
        const engine = await playing(spineboy);
        const entry = engine.setAnimation(1023, 1, true);

        expect(entry.trackIndex).toBe(1023);
        engine.update(FRAME);
        engine.clearTrack(1023);
        engine.clearTrack(500);
        const heard = engine.takeEvents().filter((event) => event.track === 1023);

        expect(heard.map((event) => event.type)).toEqual(['start', 'end', 'dispose']);
    });

    it('takes a long update of a skeleton without physics, as the official core does', async () => {
        const engine = await playing(spineboy);

        engine.update(1e300);
        expect([...engine.state.world].every((value) => Number.isFinite(value))).toBe(true);
    });
});

describe.each(['4.2', '4.3'])('a long update of a Spine %s skeleton with physics', (version) => {
    const celestial = `${version}/celestial-circus-pro.skel`;

    it('throws for an update that the physics would not end', async () => {
        for (const seconds of [1e300, Number.MAX_VALUE, 1e7]) {
            expect(await refused(celestial, (engine) => engine.update?.(seconds))).toEqual({
                code: 'invalid-option',
                sane: true,
                events: 0,
            });
        }
    });

    it('runs every step of an hour, as the official core does', { timeout: 60_000 }, async () => {
        const engine = await playing(celestial);

        engine.update(3600);
        expect([...engine.state.world].every((value) => Number.isFinite(value))).toBe(true);
    });
});
