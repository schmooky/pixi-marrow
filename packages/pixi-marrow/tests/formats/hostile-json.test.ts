import { describe, expect, it } from 'vitest';
import { importSkeleton, sequencePath } from '../../src/core';
import { failure, type Json, json, jsonWithSkin, modelBytes, VERSIONS, type Version } from './kit';

/*
 * JSON files that no editor exports, which the audit for 1.0 found: they made a reader loop
 * without an end, made room that the file does not fill, or stored values that are not numbers.
 * A reader refuses each with a MarrowError, at once and without the room.
 */

const TRIANGLE = { type: 'mesh', uvs: [0, 0, 1, 0, 1, 1], triangles: [0, 1, 2], vertices: [0, 0, 1, 0, 1, 1], hull: 3 };
const MB = 1 << 20;
const mesh3 = (version: Version, sequence: object): object => jsonWithSkin(version, { m: { ...TRIANGLE, sequence } });

/** Imports a file that must fail, and checks that it fails fast and keeps no memory. */
async function refused(source: string | object): Promise<string> {
    const before = process.memoryUsage().arrayBuffers;
    const start = performance.now();
    const error = await failure(source);

    expect(error.code).toBe('invalid-data');
    expect(error.fix).not.toBe('');
    expect(performance.now() - start).toBeLessThan(1000);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(8 * MB);

    return error.message;
}

describe('a deform key of a JSON skeleton', () => {
    const deform = (version: Version, key: object): object =>
        jsonWithSkin(
            version,
            { m: TRIANGLE },
            { animations: { a: { attachments: { default: { s: { m: { deform: [key] } } } } } } },
        );

    it.each(VERSIONS)('%s: refuses vertices that are an object with a length, and does not loop', async (version) => {
        expect(await refused(deform(version, { vertices: { length: 1e15 } }))).toMatch(/list|vertices/);
        expect(await refused(deform(version, { vertices: { length: 2 } }))).toMatch(/list|vertices/);
    });

    it.each(VERSIONS)('%s: refuses a list of keys that is an object with a length', async (version) => {
        const keys = { 0: { time: 0 }, length: 3_000_000 };
        const file = jsonWithSkin(
            version,
            { m: TRIANGLE },
            { animations: { a: { attachments: { default: { s: { m: { deform: keys } } } } } } },
        );

        expect(await refused(file)).toMatch(/list/);
    });

    it.each(VERSIONS)('%s: reads a key with a real list as before', async (version) => {
        const model = await importSkeleton(deform(version, { vertices: [5, 6], offset: 2 }));

        expect(model.animations[0]?.timelines[0]?.vertices).toEqual([Float32Array.of(0, 0, 6, 6, 1, 1)]);
    });
});

describe('the steps per second of a physics constraint in JSON', () => {
    /** JSON text, because only text can hold 1e999, which a parser reads as infinity. */
    function physics(version: '4.2' | '4.3', fps: number | string): string {
        const constraint = { name: 'p', bone: 'tail', x: 1, fps: '@' };
        const constraints =
            version === '4.3' ? { constraints: [{ type: 'physics', ...constraint }] } : { physics: [constraint] };
        const bones = [{ name: 'root' }, { name: 'tail', parent: 'root', length: 20 }];

        return JSON.stringify(json(version, { bones, ...constraints })).replace('"@"', String(fps));
    }

    it.each([
        ['4.2', '-1'],
        ['4.2', '1e999'],
        ['4.2', '1e300'],
        ['4.2', '1000001'],
        ['4.2', '"fast"'],
        ['4.2', '{}'],
        ['4.3', '-1'],
        ['4.3', '-1e-320'],
        ['4.3', '1e999'],
        ['4.3', '1e300'],
        ['4.3', '1000001'],
        ['4.3', '"fast"'],
    ] as const)('%s: refuses %s, with which an update would not end', async (version, fps) => {
        expect(await refused(physics(version, fps))).toMatch(/hysics constraint "p" has an FPS/);
    });

    it.each([
        ['4.2', 1],
        ['4.2', 60],
        ['4.2', 255],
        ['4.3', 20],
        ['4.3', 29.97],
        ['4.3', 255],
        // the official reader takes what a byte of the binary format cannot hold
        ['4.2', 256],
        ['4.2', 0.5],
        ['4.3', 255.5],
        ['4.3', 1_000_000],
    ] as const)('%s: takes %d, as the official reader does', async (version, fps) => {
        const model = await importSkeleton(physics(version, fps));

        expect(model.constraints[0]).toMatchObject({ type: 'physics', step: 1 / fps });
    });

    it.each(['4.2', '4.3'] as const)('%s: takes 0, with which the official update makes no step', async (version) => {
        const model = await importSkeleton(physics(version, 0));

        expect(model.constraints[0]).toMatchObject({ type: 'physics', step: Number.POSITIVE_INFINITY });
    });

    it.each([
        ['4.2', '[]'],
        ['4.2', '""'],
        ['4.2', '-0'],
        ['4.3', '[]'],
        ['4.3', '-0'],
    ] as const)('%s: refuses %s, which is no count of steps', async (version, fps) => {
        expect(await refused(physics(version, fps))).toMatch(/hysics constraint "p" has an FPS/);
    });
});

describe('the weights of an attachment in JSON', () => {
    /** An attachment of two vertices, or of one when `single` is set. */
    function weighted(version: Version, vertices: unknown, type = 'mesh', single = false): object {
        const uvs = single ? [0, 0] : [0, 0, 1, 1];

        return jsonWithSkin(version, { m: { type, uvs, triangles: [], vertices, vertexCount: uvs.length / 2 } });
    }

    it.each(VERSIONS)(
        '%s: refuses a count of bones below 0, on which describeSkeleton did not end',
        async (version) => {
            expect(await refused(weighted(version, [-1], 'mesh', true))).toMatch(/vertices or a sequence/);
            expect(await refused(weighted(version, [-2, 0]))).toMatch(/vertices or a sequence/);
            expect(await refused(weighted(version, [-1], 'boundingbox', true))).toMatch(/vertices or a sequence/);
            expect(await refused(weighted(version, [-1], 'clipping', true))).toMatch(/vertices or a sequence/);
        },
    );

    it.each(VERSIONS)('%s: refuses weights for more or fewer vertices than the attachment has', async (version) => {
        // one vertex with one bone, where the mesh has two vertices
        expect(await refused(weighted(version, [1, 0, 5, 5, 1]))).toMatch(/vertices or a sequence/);
        // three vertices
        expect(await refused(weighted(version, [1, 0, 5, 5, 1, 0, 0]))).toMatch(/vertices or a sequence/);
        // a count with a fraction reads three bones and stores two
        expect(await refused(weighted(version, [2.5, 0, 1, 1, 1, 0, 1, 1, 1, 0, 1, 1, 1, 0]))).toMatch(
            /vertices or a sequence/,
        );
    });

    it.each(VERSIONS)('%s: takes two vertices with one bone and with no bone', async (version) => {
        const model = await importSkeleton(weighted(version, [1, 0, 5, 5, 1, 0]));

        expect(model.skins[0]?.attachments[0]?.attachment).toMatchObject({
            bones: Int16Array.of(1, 0, 0),
            vertices: Float32Array.of(5, 5, 1),
        });
    });
});

describe('the vertex count of an attachment in JSON', () => {
    const path = (vertexCount: unknown, lengths: number[] = [1]): Json => ({
        p: { type: 'path', vertexCount, vertices: [1, 0, 1, 2, 1], lengths },
    });

    it.each(VERSIONS)('%s: refuses a path that claims 30 million vertices in 5 numbers', async (version) => {
        expect(await refused(jsonWithSkin(version, path(30_000_000)))).toMatch(/ends before/);
        expect(await refused(jsonWithSkin(version, path(2 ** 32 + 3)))).toMatch(/vertices|weights/);
        expect(await refused(jsonWithSkin(version, path(-3)))).toMatch(/vertices|weights/);
    });

    it.each(VERSIONS)('%s: refuses a box and a clip area that claim more vertices than they list', async (version) => {
        for (const type of ['boundingbox', 'clipping']) {
            const file = jsonWithSkin(version, { b: { type, vertexCount: 40_000_000, vertices: [1, 0, 1, 2, 1] } });

            expect(await refused(file)).toMatch(/ends before/);
        }
    });

    it.each(VERSIONS)('%s: keeps a path with as many vertices as it lists', async (version) => {
        const vertices = [0, 0, 1, 1, 2, 2];
        const file = jsonWithSkin(version, { p: { type: 'path', vertexCount: 3, vertices, lengths: [7] } });
        const model = await importSkeleton(file);

        expect(model.skins[0]?.attachments[0]?.attachment).toMatchObject({
            lengths: Float64Array.of(7),
            worldVerticesLength: 6,
            vertices: Float32Array.from(vertices),
        });
    });
});

describe('a list of names in JSON that is an object with a length', () => {
    const names = { length: 1_000_000_000 };

    it.each(VERSIONS)('%s: refuses it for the bones of a skin, and makes no room for it', async (version) => {
        const file = json(version, { skins: [{ name: 'default' }, { name: 'other', bones: names }] });

        expect(await refused(file)).toMatch(/list/);
    });

    it.each(VERSIONS)('%s: refuses it for the bones of a constraint', async (version) => {
        const ik = { name: 'reach', bones: names, target: 'root' };
        const file = json(version, version === '4.3' ? { constraints: [{ type: 'ik', ...ik }] } : { ik: [ik] });

        expect(await refused(file)).toMatch(/list/);
    });

    it('4.3: refuses it for the slots of a draw order folder', async () => {
        const file = json('4.3', { animations: { a: { drawOrderFolder: [{ slots: names, keys: [{}] }] } } });

        expect(await refused(file)).toMatch(/list|shape/);
    });

    it('4.3: reads a skin with bones and a draw order folder as before', async () => {
        const model = await importSkeleton(
            json('4.3', {
                skins: [{ name: 'default' }, { name: 'other', bones: ['root'] }],
                animations: { a: { drawOrderFolder: [{ slots: ['s'], keys: [{}] }] } },
            }),
        );

        expect(model.skins[1]?.bones).toEqual(Int16Array.of(0));
        expect(model.animations[0]?.timelines).toHaveLength(1);
    });
});

describe('a list of keys in JSON that is an object with a length', () => {
    const keys = (key: object): object => ({ 0: key, length: 3_000_000 });
    const animation = (timelines: object): Json => ({ animations: { a: timelines } });

    it.each(VERSIONS)('%s: refuses it for a slot timeline, and makes no room for it', async (version) => {
        for (const name of ['alpha', 'rgba', 'attachment']) {
            const file = json(version, animation({ slots: { s: { [name]: keys({ color: 'ffffffff' }) } } }));

            expect(await refused(file)).toMatch(/list|shape/);
        }
    });

    it.each(VERSIONS)('%s: refuses it for a bone timeline', async (version) => {
        const file = json(version, animation({ bones: { root: { rotate: keys({ value: 1 }) } } }));

        expect(await refused(file)).toMatch(/list|shape/);
    });

    it.each(VERSIONS)('%s: refuses it for the draw order and for the events', async (version) => {
        expect(await refused(json(version, animation({ drawOrder: keys({}) })))).toMatch(/list|shape/);
        expect(
            await refused(json(version, { events: { e: {} }, ...animation({ events: keys({ name: 'e' }) }) })),
        ).toMatch(/list|shape/);
    });

    it.each(VERSIONS)('%s: refuses it for the timelines of a path constraint', async (version) => {
        const constraint = { name: 'c', bones: ['root'], target: 's', slot: 's' };
        const constraints =
            version === '4.3' ? { constraints: [{ type: 'path', ...constraint }] } : { path: [constraint] };

        for (const name of ['position', 'mix']) {
            const file = json(version, { ...constraints, ...animation({ path: { c: { [name]: keys({}) } } }) });

            expect(await refused(file)).toMatch(/list|shape/);
        }
    });
});

describe('a mesh of a JSON skeleton', () => {
    const mesh = (version: Version, changes: object): object =>
        jsonWithSkin(version, { m: { ...TRIANGLE, ...changes } });

    it.each(VERSIONS)('%s: refuses a triangle that points past the vertices', async (version) => {
        expect(await refused(mesh(version, { triangles: [0, 1, 3] }))).toContain('vertices or a sequence');
        expect(await refused(mesh(version, { triangles: [0, 1, -1] }))).toContain('vertices or a sequence');
    });

    it.each(VERSIONS)('%s: refuses a hull that is not a part of the vertices', async (version) => {
        for (const hull of [4, -1, 'three']) {
            expect(await refused(mesh(version, { hull }))).toContain('vertices or a sequence');
        }
    });

    it.each(VERSIONS)('%s: refuses more than 65,536 vertices', async (version) => {
        const numbers = new Array<number>(0x20002).fill(0);
        const error = await failure(mesh(version, { uvs: numbers, vertices: numbers }));

        expect(error.code).toBe('unsupported-feature');
        expect(error.message).toContain('The model holds at most 65536');
    });

    it.each(VERSIONS)('%s: reads a mesh of three vertices as before', async (version) => {
        const model = await importSkeleton(mesh(version, {}));

        expect(model.skins[0]?.attachments[0]?.attachment).toMatchObject({
            triangles: Uint16Array.of(0, 1, 2),
            hullLength: 6,
            worldVerticesLength: 6,
        });
    });
});

describe('the sequence of an attachment in JSON', () => {
    const region = (version: Version, sequence: object): object =>
        jsonWithSkin(version, { r: { width: 8, height: 8, sequence } });

    it.each(VERSIONS)('%s: refuses 600 million digits, which made a region name without an end', async (version) => {
        expect(await refused(region(version, { count: 2, digits: 600_000_000 }))).toContain('vertices or a sequence');
        expect(await refused(region(version, { count: 2, digits: 'many' }))).toContain('vertices or a sequence');
        expect(await refused(mesh3(version, { count: 2, digits: 32_768 }))).toContain('vertices or a sequence');
    });

    it.each(VERSIONS)('%s: refuses a count or a setup index below 0', async (version) => {
        expect(await refused(region(version, { count: -1 }))).toContain('vertices or a sequence');
        expect(await refused(region(version, { count: 2, setup: -1 }))).toContain('vertices or a sequence');
    });

    it.each(VERSIONS)('%s: refuses a start that gives every frame the same region name', async (version) => {
        // 1e300 plus the index of a frame is 1e300 again, so a billion frames would need one region
        for (const start of [1e300, -1e300, 2 ** 53, 'first']) {
            const file = region(version, { count: 1_000_000_000, start });

            expect(await refused(file)).toContain('vertices or a sequence');
        }
    });

    it.each(VERSIONS)('%s: gives the frames of a sequence names that differ', async (version) => {
        const model = await importSkeleton(region(version, { count: 3, start: 2_000_000_000, digits: 2 }));
        const attachment = model.skins[0]?.attachments[0]?.attachment;

        if (attachment?.type !== 'region') throw new Error('the model has no region');
        expect([0, 1, 2].map((index) => sequencePath('r', attachment.sequence, index))).toEqual([
            'r2000000000',
            'r2000000001',
            'r2000000002',
        ]);
    });

    it.each(VERSIONS)('%s: reads a sequence with 4 digits as before', async (version) => {
        const model = await importSkeleton(region(version, { count: 3, start: 2, digits: 4, setup: 1 }));

        expect(model.skins[0]?.attachments[0]?.attachment).toMatchObject({
            sequence: { count: 3, start: 2, digits: 4, setupIndex: 1 },
        });
    });
});

describe('the version of a JSON skeleton', () => {
    const text = (first: string, second: string): string =>
        `{"note":{"spine":"${first}"},"skeleton":{"spine":"${second}"},"bones":[{"name":"root"}]}`;

    it('comes from the skeleton of the file, not from the first field with the name spine', async () => {
        expect((await importSkeleton(text('4.3.01', '4.2.22'))).version).toBe('4.2');
        expect((await importSkeleton(text('4.1.24', '4.3.01'))).version).toBe('4.3');
        expect((await importSkeleton(new TextEncoder().encode(text('4.3.01', '4.1.24')))).version).toBe('4.1');
    });

    it('refuses text that is cut short', async () => {
        const error = await failure('{"skeleton":{"spine":"4.2.22"},"bones":[{"name":"root"}');

        expect(error.code).toBe('invalid-data');
        expect(error.message).toContain('cannot be parsed');
    });

    it('refuses text whose skeleton has no version, with the error of the version', async () => {
        const error = await failure('{"note":{"spine":"4.2.22"},"skeleton":{},"bones":[{"name":"root"}]}');

        expect(error.code).toBe('invalid-data');
        expect(error.message).toContain('"skeleton.spine"');
    });
});

describe('the references of a linked mesh in JSON', () => {
    it.each(VERSIONS)('%s: are two objects, so a change to one leaves the other', async (version) => {
        const link = version === '4.3' ? { type: 'linkedmesh', source: 'm' } : { type: 'linkedmesh', parent: 'm' };
        const model = await importSkeleton(jsonWithSkin(version, { m: TRIANGLE, n: link }));
        const linked = model.skins[0]?.attachments.find((entry) => entry.name === 'n')?.attachment;

        if (linked?.type !== 'mesh') throw new Error('the model has no linked mesh');
        expect(linked.parent).toEqual({ skin: 0, slot: 0, name: 'm' });
        expect(linked.timelineAttachment).toEqual(linked.parent);
        expect(linked.timelineAttachment).not.toBe(linked.parent);
    });
});

describe('what a model keeps of a JSON skeleton', () => {
    it.each(VERSIONS)('%s: a file of a few hundred bytes keeps a few kilobytes', async (version) => {
        const file = jsonWithSkin(
            version,
            { m: TRIANGLE, p: { type: 'path', vertexCount: 3, vertices: [0, 0, 1, 1, 2, 2], lengths: [1] } },
            { animations: { a: { slots: { s: { alpha: [{ value: 0 }, { time: 1, value: 1 }] } } } } },
        );

        expect(modelBytes(await importSkeleton(file))).toBeLessThan(4096);
    });
});
