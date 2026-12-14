import { describe, expect, it } from 'vitest';
import {
    addBakedClips,
    type BakedClip,
    bakeAnimation,
    bakedBytes,
    decodeBakedClips,
    encodeBakedClips,
} from '../../src/bake';
import { frameCount, MAX_FRAMES } from '../../src/bake/clip';
import { playBaked } from '../../src/bake/playback';
import { importSkeleton, MarrowError, type SkeletonModel } from '../../src/core';
import { seeded } from '../geometry/outline-checks';
import { listFixtures, readFixture } from '../parity/fixtures';
import { DT, displayEngine, hostOf, modelOf } from './kit';

/*
 * Clip files and clips that no bake wrote, found in an audit. A file can come from a server.
 * A file of 600 bytes once kept the first play busy for minutes, and a file of 320 KB decoded
 * to 498 MB. The reader and the hand-over refuse such clips with a MarrowError, at once.
 */

/** The arrays of a clip in the order of a file, with the bytes of one number. */
const ARRAYS: readonly (readonly [string, number])[] = [
    ['placement', 8],
    ['bones', 2],
    ['world', 4],
    ['colorSlots', 2],
    ['colorMasks', 1],
    ['colors', 4],
    ['darkSlots', 2],
    ['darkMasks', 1],
    ['darkColors', 4],
    ['attachmentSlots', 2],
    ['attachments', 2],
    ['sequenceSlots', 2],
    ['sequences', 4],
    ['deformSlots', 2],
    ['deformStarts', 4],
    ['deformLengths', 4],
    ['deforms', 4],
    ['drawOrders', 2],
    ['drawOrderFrames', 2],
];

type Head = Record<string, unknown> & { arrays: Record<string, [number, number]> };

/** A clip file from heads and a body, as `encodeBakedClips` lays it out. */
function build(heads: unknown[], body: Uint8Array | number): Uint8Array {
    const head = new TextEncoder().encode(JSON.stringify({ clips: heads }));
    const start = Math.ceil((12 + head.length) / 8) * 8;
    const bytes = new Uint8Array(start + (typeof body === 'number' ? body : body.length));
    const view = new DataView(bytes.buffer);

    bytes.set([77, 82, 87, 66]);
    view.setUint32(4, 1, true);
    view.setUint32(8, head.length, true);
    bytes.set(head, 12);
    if (typeof body !== 'number') bytes.set(body, start);

    return bytes;
}

/** The heads and the body of a clip file. */
function takeApart(bytes: Uint8Array): { heads: Head[]; body: Uint8Array } {
    const length = new DataView(bytes.buffer, bytes.byteOffset).getUint32(8, true);
    const { clips } = JSON.parse(new TextDecoder().decode(bytes.subarray(12, 12 + length)));

    return { heads: clips, body: bytes.slice(Math.ceil((12 + length) / 8) * 8) };
}

/** The head of a clip in which nothing moves: every array is empty but the placement. */
function still(fields: Record<string, unknown>): Head {
    const arrays: Record<string, [number, number]> = {};

    for (const [name] of ARRAYS) arrays[name] = name === 'placement' ? [0, 4] : [32, 0];

    return {
        animation: 'walk',
        skins: [],
        fps: 60,
        duration: 1,
        frames: 61,
        hash: null,
        boneCount: 1,
        slotCount: 1,
        attachmentNames: [],
        arrays,
        ...fields,
    };
}

/** What a call throws, or undefined. */
function thrownBy(run: () => unknown): unknown {
    try {
        run();
    } catch (error) {
        return error;
    }

    return undefined;
}

describe('a clip file with a head that no bake wrote', () => {
    const heads: [string, Record<string, unknown>][] = [
        ['a rate of 1e12 with as many frames', { fps: 1e12, frames: 1e12 + 1 }],
        ['a rate of 2e8 with as many frames', { fps: 2e8, frames: 2e8 + 1 }],
        ['a rate and a frame count below 0', { fps: -60, frames: -59 }],
        ['a rate of 0', { fps: 0, frames: 1 }],
        ['a rate that is no number', { fps: 'fast', frames: 1 }],
        ['a rate of null', { fps: null, frames: 1 }],
        ['a duration that is no number', { duration: 'long', frames: 1 }],
        ['a duration below 0', { duration: -1, frames: 1 }],
        ['a duration of 1e300', { duration: 1e300, frames: 6e301 }],
        ['half a frame', { frames: 61.5 }],
        ['a frame too many', { frames: 62 }],
        ['no frame', { frames: 0 }],
        ['more frames than a clip holds', { duration: MAX_FRAMES / 60, frames: MAX_FRAMES + 1 }],
    ];

    it.each(heads)('refuses %s', (_, fields) => {
        const bytes = build([still(fields)], 32);
        const began = performance.now();
        const error = thrownBy(() => decodeBakedClips(bytes));

        expect(error).toBeInstanceOf(MarrowError);
        expect((error as MarrowError).code).toBe('invalid-data');
        expect((error as MarrowError).message).toContain('The bytes are no baked clips: the clip "walk"');
        // the file has some 600 bytes: nothing in it is worth a second
        expect(bytes.length).toBeLessThan(1024);
        expect(performance.now() - began).toBeLessThan(1000);
    });

    it('takes a clip in which nothing moves, with the most frames a clip holds', () => {
        const duration = (MAX_FRAMES - 1) / 60;
        const [clip] = decodeBakedClips(build([still({ duration, frames: frameCount(duration, 60) })], 32));

        expect(clip?.frames).toBe(MAX_FRAMES);
        expect(clip?.world).toHaveLength(0);
    });

    it('refuses arrays whose lengths do not fit the frame count', async () => {
        const clip = await bakeAnimation(await modelOf('4.2/spineboy-pro.skel'), 'walk');
        const { heads, body } = takeApart(encodeBakedClips([clip]));
        const head = heads[0];

        if (head === undefined) throw new Error('no head');
        // one frame less in the head, with the arrays of all frames
        Object.assign(head, { fps: 30, frames: frameCount(clip.duration, 30) });
        expect(() => decodeBakedClips(build(heads, body))).toThrow(/arrays of the wrong length/);
    });
});

describe('a clip file whose arrays share bytes', () => {
    it('refuses 100 clips that all point at one body, which once grew 320 KB to 498 MB', () => {
        const body = 256 * 1024;
        const arrays: Record<string, [number, number]> = {};

        for (const [name, size] of ARRAYS) arrays[name] = [0, body / size];
        const bytes = build(
            Array.from({ length: 100 }, () => still({ arrays })),
            body,
        );
        const error = thrownBy(() => decodeBakedClips(bytes));

        expect(error).toBeInstanceOf(MarrowError);
        expect((error as MarrowError).message).toMatch(/the array bones shares bytes with the array before it/);
    });

    it('refuses an array of a second clip that starts inside the first clip', async () => {
        const clip = await bakeAnimation(await modelOf('4.2/spineboy-pro.skel'), 'walk');
        const { heads, body } = takeApart(encodeBakedClips([clip, clip]));
        const [first, second] = heads;

        if (first === undefined || second === undefined) throw new Error('no heads');
        expect(decodeBakedClips(build(heads, body))).toEqual([clip, clip]);
        second.arrays = first.arrays;
        expect(() => decodeBakedClips(build(heads, body))).toThrow(/shares bytes/);
    });

    it('never gives clips that hold more bytes than the file has', async () => {
        const model = await modelOf('4.2/spineboy-pro.skel');
        const bytes = encodeBakedClips([await bakeAnimation(model, 'walk'), await bakeAnimation(model, 'idle')]);
        const held = decodeBakedClips(bytes).reduce((sum, clip) => sum + bakedBytes(clip), 0);

        expect(held).toBeLessThanOrEqual(bytes.length);
    });
});

describe('a clip that code made, at the hand-over', () => {
    it('is refused for a rate, a duration or a frame count that no bake wrote', async () => {
        const model = await importSkeleton(readFixture(fixtureOf('4.2/spineboy-pro.skel')).skeleton);
        const real = await bakeAnimation(model, 'walk');
        const empty: BakedClip = {
            ...real,
            bones: new Int16Array(0),
            world: new Float32Array(0),
            colorSlots: new Int16Array(0),
            colorMasks: new Uint8Array(0),
            colors: new Float32Array(0),
            darkSlots: new Int16Array(0),
            darkMasks: new Uint8Array(0),
            darkColors: new Float32Array(0),
            attachmentSlots: new Int16Array(0),
            attachments: new Int16Array(0),
            sequenceSlots: new Int16Array(0),
            sequences: new Int32Array(0),
            deformSlots: new Int16Array(0),
            deformStarts: new Int32Array(0),
            deformLengths: new Int32Array(0),
            deforms: new Float32Array(0),
            drawOrders: new Int16Array(0),
            drawOrderFrames: new Uint16Array(0),
            attachmentNames: [],
        };
        const odd: [string, Partial<BakedClip>][] = [
            ['a rate and a frame count below 0', { fps: -60, frames: Math.ceil(real.duration * -60) + 1 }],
            ['a duration that is no number', { duration: Number.NaN, frames: 1 }],
            ['a rate of 0', { fps: 0, frames: 1 }],
            ['a rate without end', { fps: Number.POSITIVE_INFINITY, frames: Number.POSITIVE_INFINITY }],
            ['a rate of 2e8', { fps: 2e8, frames: Math.ceil(real.duration * 2e8) + 1 }],
            ['a rate of 1e12', { fps: 1e12, frames: Math.ceil(real.duration * 1e12) + 1 }],
        ];

        expect(() => addBakedClips({ model }, [empty])).not.toThrow();
        for (const [what, fields] of odd) {
            const began = performance.now();
            const error = thrownBy(() => addBakedClips({ model }, [{ ...empty, ...fields }]));

            expect(error, what).toBeInstanceOf(MarrowError);
            expect((error as MarrowError).code, what).toBe('invalid-data');
            expect(performance.now() - began, what).toBeLessThan(1000);
        }
    });
});

describe('bakeAnimation with a rate that gives too many frames', () => {
    /** Two bones, one of which turns for a second. */
    const tiny = (): Promise<SkeletonModel> =>
        importSkeleton(
            JSON.stringify({
                skeleton: { spine: '4.2.00' },
                bones: [{ name: 'root' }, { name: 'arm', parent: 'root', length: 10 }],
                animations: { swing: { bones: { arm: { rotate: [{ time: 0 }, { time: 1, value: 40 }] } } } },
            }),
        );

    it.each([1e9, 1e7, 1e300, MAX_FRAMES])('throws a MarrowError for %s frames a second, at once', async (fps) => {
        const model = await modelOf('4.2/spineboy-pro.skel');
        const began = performance.now();
        const error = await bakeAnimation(model, 'walk', { fps }).catch((thrown: unknown) => thrown);

        expect(error).toBeInstanceOf(MarrowError);
        expect((error as MarrowError).code).toBe('invalid-option');
        expect((error as MarrowError).message).toMatch(/and a clip holds 100000 at most/);
        expect(performance.now() - began).toBeLessThan(1000);
    });

    it('throws for a rate that is no number', async () => {
        const model = await tiny();

        for (const fps of ['60', Number.NaN, Number.POSITIVE_INFINITY, -1, 0]) {
            const error = await Reflect.apply(bakeAnimation, undefined, [model, 'swing', { fps }]).catch(
                (thrown: unknown) => thrown,
            );

            expect(error, String(fps)).toBeInstanceOf(MarrowError);
            expect((error as MarrowError).code).toBe('invalid-option');
        }
    });

    it('bakes the most frames a clip holds, and no frame more', async () => {
        const model = await tiny();
        const most = await bakeAnimation(model, 'swing', { fps: MAX_FRAMES - 1 });

        expect(most.frames).toBe(MAX_FRAMES);
        expect(() => addBakedClips({ model }, [most])).not.toThrow();
        await expect(bakeAnimation(model, 'swing', { fps: MAX_FRAMES })).rejects.toThrow(MarrowError);
        // an animation without a duration has one frame at any rate
        const none = await importSkeleton(
            JSON.stringify({ skeleton: { spine: '4.2.00' }, bones: [{ name: 'root' }], animations: { rest: {} } }),
        );

        expect((await bakeAnimation(none, 'rest', { fps: 1e9 })).frames).toBe(1);
    });
});

function fixtureOf(id: string) {
    const fixture = listFixtures().find((candidate) => candidate.id === id);

    if (fixture === undefined) throw new Error(`no fixture ${id}. Run: pnpm fixtures`);

    return fixture;
}

/*
 * A fuzz of the codec with a fixed seed: heads with odd values, changed bytes and cut files.
 * Each file is refused with a MarrowError or gives clips that hold no more bytes than the file.
 * Clips that the hand-over takes play, and no step takes long.
 */
describe('damaged clip files, by a fixed seed', () => {
    const ODD: unknown[] = [0, -1, 1, 0.5, 61, 1e12, 1e300, -1e300, 2 ** 31, 2 ** 32, 65536, null, 'x', [], {}, true];

    /** A file with four bytes changed. */
    function scribbled(bytes: Uint8Array, random: () => number): Uint8Array {
        const out = bytes.slice();

        for (let i = 0; i < 4; i++) out[Math.floor(random() * out.length)] = Math.floor(random() * 256);

        return out;
    }

    /** Changes one thing of a file, by the random numbers. */
    function damage(bytes: Uint8Array, random: () => number): Uint8Array {
        const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)] as T;
        const kind = Math.floor(random() * 5);
        const { heads, body } = takeApart(bytes);
        const head = pick(heads);
        const place = head.arrays[pick(ARRAYS)[0]];

        if (kind === 0) return bytes.slice(0, Math.floor(random() * bytes.length));
        if (kind === 1) return scribbled(bytes, random);
        if (kind === 2) {
            const field = pick(['fps', 'duration', 'frames', 'boneCount', 'slotCount', 'skins', 'attachmentNames']);

            head[field] = pick(ODD);
        } else if (place !== undefined) {
            // another offset or another length: an odd value, or one near the right one
            const at = random() < 0.5 ? 0 : 1;

            place[at] = random() < 0.5 ? Number(pick(ODD)) : Number(place[at]) + pick([-8, -1, 1, 8]);
        }

        return build(heads, body);
    }

    it('refuses each file with a MarrowError, or gives clips that play', async () => {
        const model = await importSkeleton(readFixture(fixtureOf('4.2/spineboy-pro.skel')).skeleton);
        const host = await hostOf(model);
        const names = ['hoverboard', 'walk'];
        const whole = encodeBakedClips(await Promise.all(names.map((name) => bakeAnimation(model, name))));
        const random = seeded(20261214);
        const tally = { refused: 0, taken: 0, played: 0 };

        /** Plays each animation for some frames. Returns how many of them played from a clip. */
        const play = (): number =>
            names.reduce((played, name) => {
                const engine = displayEngine(host);
                const playback = playBaked(host, engine, null);

                engine.setAnimation(
                    0,
                    model.animations.findIndex((animation) => animation.name === name),
                    true,
                );
                for (let i = 0; i < 4; i++) engine.update(DT);

                return played + playback.baked;
            }, 0);
        /** Whether the hand-over took the clips of a file. A file that is refused must be refused with a MarrowError. */
        const takes = (bytes: Uint8Array, round: number): boolean => {
            try {
                const clips = decodeBakedClips(bytes);

                expect(clips.reduce((sum, clip) => sum + bakedBytes(clip), 0)).toBeLessThanOrEqual(bytes.length);
                addBakedClips({ model }, clips);

                return true;
            } catch (error) {
                expect(error, `round ${round}: ${String(error)}`).toBeInstanceOf(MarrowError);

                return false;
            }
        };

        for (let round = 0; round < 300; round++) {
            const bytes = damage(whole, random);
            const began = performance.now();

            if (takes(bytes, round)) {
                tally.taken++;
                tally.played += play();
            } else tally.refused++;
            expect(performance.now() - began, `round ${round}`).toBeLessThan(2000);
        }
        // the seed gives both ends: files that are refused, and files whose clips play
        expect(tally.refused).toBeGreaterThan(100);
        expect(tally.taken).toBeGreaterThan(20);
        expect(tally.played).toBeGreaterThan(20);
    });
});
