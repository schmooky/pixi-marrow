import { describe, expect, it } from 'vitest';
import { importSkeleton } from '../../src/core';
import {
    type Bytes,
    failure,
    head,
    modelBytes,
    rootBone,
    sectionsBeforeAttachments,
    upToSkins,
    upToTimelines,
    VERSIONS,
    type Version,
} from './kit';

/*
 * Binary files that no editor exports, which the audit for 1.0 found: counts that make room the
 * file does not fill, curves a timeline does not declare, and indices that point outside a mesh.
 * A reader refuses each with a MarrowError, at once and without the room.
 */

const MB = 1 << 20;

/** Imports a file that must fail, and checks that it fails fast and keeps no memory. */
async function refused(bytes: Uint8Array, code = 'invalid-data'): Promise<string> {
    const before = process.memoryUsage().arrayBuffers;
    const start = performance.now();
    const error = await failure(bytes);

    expect(error.code).toBe(code);
    expect(error.fix).not.toBe('');
    expect(performance.now() - start).toBeLessThan(1000);
    expect(process.memoryUsage().arrayBuffers - before).toBeLessThan(8 * MB);

    return error.message;
}

interface MeshSpec {
    vertexCount: number;
    hull: number;
    triangles: number[];
    /** The number of bones of each vertex. Without it the mesh has no weights. */
    weights?: number;
}

/** A file up to the end of its default skin, which holds one mesh under the name `m` in the slot `s`. */
function mesh(version: Version, spec: MeshSpec): Bytes {
    // the default skin: 1 slot, slot 0, 1 attachment, stored under string 1
    const w = upToSkins(version, ['m']).int(1, 0, 1, 1);
    const { vertexCount, hull, triangles, weights } = spec;
    const floats = (count: number): void => {
        for (let i = 0; i < count; i++) w.f(i % 7);
    };
    const geometry = (): void => {
        if (weights === undefined) {
            floats(vertexCount * 2);

            return;
        }
        // 4.3 stores the length of the bone list in front of it
        if (version === '4.3') w.int(vertexCount * (1 + weights));
        for (let v = 0; v < vertexCount; v++) {
            w.int(weights);
            for (let b = 0; b < weights; b++) w.int(0).f(1, 2, 1 / weights);
        }
    };

    if (version === '4.1') {
        // no name, type mesh, no path, color, vertex count, UVs, triangles, weighted, vertices, hull, no sequence
        w.int(0).u8(2).int(0).i32(-1).int(vertexCount);
        floats(vertexCount * 2);
        w.int(triangles.length)
            .i16(...triangles)
            .u8(weights === undefined ? 0 : 1);
        geometry();

        return w.int(hull).u8(0);
    }
    w.u8(2 | (weights === undefined ? 0 : 128))
        .int(hull)
        .int(vertexCount);
    geometry();
    floats(vertexCount * 2);
    w.int(...triangles);

    // 4.3 lists the other slots of the timelines of the mesh
    return version === '4.3' ? w.int(0) : w;
}

/** Ends a file after its default skin: no skins, no events and no animations. */
const closed = (w: Bytes): Uint8Array => w.int(0, 0, 0).zeros(8).bytes();

describe('a mesh of a binary skeleton', () => {
    it.each(VERSIONS)('%s: refuses a vertex with 40,000 weights, which 16 bits cannot count', async (version) => {
        const bytes = closed(mesh(version, { vertexCount: 1, hull: 0, triangles: [], weights: 40_000 }));

        expect(await refused(bytes)).toMatch(/vertices or a sequence/);
    });

    it.each(VERSIONS)('%s: refuses more than 65,536 vertices', async (version) => {
        const count = 70_000;
        const bytes = closed(mesh(version, { vertexCount: count, hull: count * 2 - 3, triangles: [0, 1, count - 1] }));

        expect((await failure(bytes)).code).toBe('unsupported-feature');
        expect((await failure(bytes)).message).toContain('holds at most 65536');
    });

    it.each(VERSIONS)('%s: refuses a triangle that points past the vertices', async (version) => {
        const bytes = closed(mesh(version, { vertexCount: 3, hull: 3, triangles: [0, 1, 60_000] }));

        expect(await refused(bytes)).toMatch(/mesh vertex 60000|vertices or a sequence/);
    });

    it.each(VERSIONS)('%s: refuses a hull of -100,000,000 vertices, and makes no room for it', async (version) => {
        const bytes = closed(mesh(version, { vertexCount: 3, hull: -100_000_000, triangles: [0, 1, 2] }));

        expect(await refused(bytes)).toMatch(/hull|vertices or a sequence/);
    });

    it.each(VERSIONS)('%s: refuses a hull with more vertices than the mesh', async (version) => {
        const bytes = closed(mesh(version, { vertexCount: 3, hull: 4, triangles: [] }));

        expect(await refused(bytes)).toMatch(/vertices or a sequence/);
    });

    it.each(VERSIONS)('%s: reads a mesh of three vertices as before', async (version) => {
        const model = await importSkeleton(closed(mesh(version, { vertexCount: 3, hull: 3, triangles: [0, 1, 2] })));

        expect(model.skins[0]?.attachments[0]?.attachment).toMatchObject({
            triangles: Uint16Array.of(0, 1, 2),
            hullLength: 6,
            worldVerticesLength: 6,
        });
    });

    it.each(VERSIONS)('%s: reads a mesh with two bones for each vertex as before', async (version) => {
        const spec = { vertexCount: 3, hull: 3, triangles: [0, 1, 2], weights: 2 };
        const model = await importSkeleton(closed(mesh(version, spec)));

        expect(model.skins[0]?.attachments[0]?.attachment).toMatchObject({
            bones: Int16Array.of(2, 0, 0, 2, 0, 0, 2, 0, 0),
            worldVerticesLength: 6,
        });
    });
});

describe('the steps per second of a physics constraint in a binary skeleton', () => {
    /** A file with the physics constraint `p` on the root bone, which runs `fps` steps per second. */
    function physics(version: '4.2' | '4.3', fps: number): Uint8Array {
        const w = rootBone(head(version), version).int(1).str('s').int(0).i32(-1, -1).int(0, 0);

        // 4.2: no IK, transform or path constraints, then one physics constraint with its order
        if (version === '4.2') w.zeros(3).int(1).str('p').int(0);
        // 4.3: one constraint of the type physics
        else w.int(1).str('p').u8(3);
        // the bone, no flags, the steps, then inertia, strength, damping, wind and gravity, and no globals
        w.int(0).u8(0, fps).f(1, 100, 1, 0, 0).u8(0);

        return closed(w);
    }

    it.each(['4.2', '4.3'] as const)('%s: takes 0, with which the official update makes no step', async (version) => {
        const model = await importSkeleton(physics(version, 0));

        expect(model.constraints[0]).toMatchObject({ type: 'physics', name: 'p', step: Number.POSITIVE_INFINITY });
    });

    it.each(['4.2', '4.3'] as const)('%s: takes 1 and 255', async (version) => {
        for (const fps of [1, 255]) {
            const model = await importSkeleton(physics(version, fps));

            expect(model.constraints[0]).toMatchObject({ type: 'physics', name: 'p', step: 1 / fps });
        }
    });
});

describe('the sequence of a region in a binary skeleton', () => {
    /** A file with one region under the name `m`, which has a sequence. */
    function region(version: Version, count: number, digits: number, setupIndex: number): Uint8Array {
        const w = upToSkins(version, ['m']).int(1, 0, 1, 1);

        // 4.1: no name, type region, no path, rotation, the box, color, then the sequence
        if (version === '4.1')
            w.int(0).u8(0).int(0).f(0, 0, 0, 1, 1, 8, 8).i32(-1).u8(1).int(count, 1, digits, setupIndex);
        // 4.2 and 4.3: the flag of the sequence, the sequence, then the box
        else w.u8(64).int(count, 1, digits, setupIndex).f(0, 0, 1, 1, 8, 8);

        return closed(w);
    }

    it.each(VERSIONS)('%s: refuses 600 million digits, a count below 0 and a setup index below 0', async (version) => {
        expect(await refused(region(version, 2, 600_000_000, 0))).toContain('vertices or a sequence');
        expect(await refused(region(version, -1, 2, 0))).toContain('vertices or a sequence');
        expect(await refused(region(version, 2, 2, -1))).toContain('vertices or a sequence');
    });

    it.each(VERSIONS)('%s: reads a sequence with 4 digits as before', async (version) => {
        const model = await importSkeleton(region(version, 3, 4, 1));

        expect(model.skins[0]?.attachments[0]?.attachment).toMatchObject({
            sequence: { count: 3, start: 1, digits: 4, setupIndex: 1 },
        });
    });
});

describe('the Bezier curves of a binary timeline', () => {
    /** A rotate timeline of the root bone with two keys and one curve, which declares `declared` curves. */
    function rotate(version: Version, declared: number): Uint8Array {
        // no slot timelines. Bone timelines: 1 bone, bone 0, 1 timeline, type rotate, 2 keys
        const w = upToTimelines(version).int(0).int(1, 0, 1).u8(0).int(2, declared);

        return w.f(0, 10).f(1, 20).u8(2).f(0.25, 10, 0.75, 20).zeros(24).bytes();
    }

    it.each(VERSIONS)('%s: refuses a curve that the timeline does not declare', async (version) => {
        expect(await refused(rotate(version, 0))).toContain('too many curves');
    });

    it.each(VERSIONS)('%s: reads a curve that the timeline declares', async (version) => {
        const model = await importSkeleton(rotate(version, 1));

        expect(model.animations[0]?.timelines[0]?.curves).toHaveLength(2 + 18);
    });

    it.each(VERSIONS)('%s: refuses a count of curves that the keys cannot have', async (version) => {
        const timelines = 300;
        const declared = 9000;
        // slot timelines: 1 slot, slot 0, then the timelines: type alpha, 1 key, the curves, a time and a value
        const w = upToTimelines(version).int(1, 0, timelines);

        for (let i = 0; i < timelines; i++) w.u8(5).int(1, declared).f(0).u8(255);
        expect(await refused(w.zeros(declared).bytes())).toContain('too many curves');
        expect(await refused(rotate(version, 5))).toContain('too many curves');
    });

    it.each(VERSIONS)('%s: refuses more keys than the bytes that are left can hold', async (version) => {
        // an alpha timeline that claims 400 keys of 5 bytes, with 600 bytes left
        const bytes = upToTimelines(version).int(1, 0, 1).u8(5).int(400, 0).zeros(600).bytes();

        expect(await refused(bytes)).toContain('claims to hold 400 timeline keys');
    });
});

describe('the timelines of a binary skeleton', () => {
    it.each(['4.1', '4.2'] as const)('%s: refuses a timeline without keys', async (version) => {
        // slot timelines: 1 slot, slot 0, 1 timeline, type attachment, no keys
        const attachment = upToTimelines(version).int(1, 0, 1).u8(0).int(0).zeros(24).bytes();

        expect(await refused(attachment)).toContain('without keys');
    });

    it('4.2: refuses an inherit timeline without keys', async () => {
        const inherit = upToTimelines('4.2').int(0).int(1, 0, 1).u8(10).int(0).zeros(24).bytes();

        expect(await refused(inherit)).toContain('without keys');
    });

    it.each(VERSIONS)('%s: refuses a deform key for vertices that the mesh does not have', async (version) => {
        // after the default skin: no skins, no events, 1 animation
        const w = mesh(version, { vertexCount: 3, hull: 3, triangles: [0, 1, 2] })
            .int(0, 0, 1)
            .str('a')
            .int(1);

        w.zeros(sectionsBeforeAttachments(version));
        // 1 skin, skin 0, 1 slot, slot 0, 1 timeline, the attachment `m`, type deform, 1 key, no curves
        w.int(1, 0, 1, 0, 1, 1).u8(0).int(1, 0);
        // a time, then 4 values from index 1000
        w.f(0).int(4, 1000).f(9, 9, 9, 9);
        expect(await refused(w.zeros(24).bytes())).toMatch(/deform key/i);
    });
});

describe('what a model keeps of a binary skeleton', () => {
    it.each(VERSIONS)('%s: curve timelines keep less than 10 times their bytes', async (version) => {
        const timelines = 200;
        // rgba timelines of two keys with a Bezier curve for each of the 4 values
        const w = upToTimelines(version).int(1, 0, timelines);

        for (let i = 0; i < timelines; i++) {
            w.u8(1).int(2, 4).f(0).u8(1, 2, 3, 4).f(1).u8(1, 2, 3, 4).u8(2);
            for (let curve = 0; curve < 4; curve++) w.f(0.25, 0, 0.75, 1);
        }
        const bytes = w.zeros(24).bytes();
        const model = await importSkeleton(bytes);

        expect(model.animations[0]?.timelines).toHaveLength(timelines);
        expect(modelBytes(model)).toBeLessThan(10 * bytes.length);
    });

    it.each(VERSIONS)(
        '%s: timelines that declare every curve their keys can have keep less than 50 times',
        async (version) => {
            const timelines = 200;
            // alpha timelines of two keys without a curve, which declare the two curves that two keys can have
            const w = upToTimelines(version).int(1, 0, timelines);

            for (let i = 0; i < timelines; i++) w.u8(5).int(2, 2).f(0).u8(255).f(1).u8(0).u8(0);
            const bytes = w.zeros(24).bytes();

            expect(modelBytes(await importSkeleton(bytes))).toBeLessThan(50 * bytes.length);
        },
    );
});
