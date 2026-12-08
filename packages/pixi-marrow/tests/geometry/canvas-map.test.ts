import { describe, expect, it } from 'vitest';
import { affineFits, composeAffine, growTriangle, triangleAffine } from '../../src/geometry/canvas-map';

/*
 * The canvas mode draws a triangle as an image under one transform, clipped to the triangle.
 * These tests check the transform against what it is for: every texture point of a triangle
 * must land on the corner the pose put there.
 */

/** Where a transform a, b, c, d, e, f sends a point. */
function send(affine: Float64Array, u: number, v: number): [number, number] {
    const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = affine;

    return [a * u + c * v + e, b * u + d * v + f];
}

/** A stream of numbers from 0 to 1 that is the same in every run. */
function numbers(seed: number): () => number {
    let state = seed;

    return () => {
        state = (state * 1664525 + 1013904223) % 4294967296;

        return state / 4294967296;
    };
}

const SIZE = Float64Array.of(256, 128);

describe('triangleAffine', () => {
    it('puts the three texture points of a triangle on its three corners', () => {
        const next = numbers(7);

        for (let round = 0; round < 200; round++) {
            const xy = Float32Array.from({ length: 6 }, () => next() * 600 - 300);
            const uv = Float32Array.from({ length: 6 }, () => next());
            const out = new Float64Array(6);

            expect(triangleAffine(xy, 0, 2, 4, uv, 0, 2, 4, SIZE, out)).toBe(true);
            for (let corner = 0; corner < 3; corner++) {
                const u = Number(uv[corner * 2]) * 256;
                const v = Number(uv[corner * 2 + 1]) * 128;
                const [x, y] = send(out, u, v);

                // positions are 32-bit floats of some hundred units: a thousandth is far below a pixel
                expect(x).toBeCloseTo(Number(xy[corner * 2]), 3);
                expect(y).toBeCloseTo(Number(xy[corner * 2 + 1]), 3);
            }
        }
    });

    it('reads its corners at the places it is given, with the v of a point behind its u', () => {
        // two triangles in one array, and texture data with a third number per vertex
        const xy = Float32Array.of(9, 9, 9, 9, 0, 0, 20, 0, 0, 10);
        const uv = Float32Array.of(0.5, 0.5, 7, 0, 0, 7, 1, 0, 7, 0, 1, 7);
        const out = new Float64Array(6);

        expect(triangleAffine(xy, 4, 6, 8, uv, 3, 6, 9, SIZE, out)).toBe(true);
        // the image of 256 by 128 pixels lands on 20 by 10 units
        expect([...out]).toEqual([20 / 256, 0, 0, 10 / 128, 0, 0]);
    });

    it('maps a region that the atlas turned by 90 degrees', () => {
        // the corners of the region in the page: its right edge is the top of the picture
        const xy = Float32Array.of(0, 0, 40, 0, 40, 30);
        const uv = Float32Array.of(0.5, 0.25, 0.5, 0.5625, 0.3828125, 0.5625);
        const out = new Float64Array(6);

        expect(triangleAffine(xy, 0, 2, 4, uv, 0, 2, 4, SIZE, out)).toBe(true);
        expect(send(out, 128, 32)).toEqual([0, 0]);
        expect(send(out, 128, 72)).toEqual([40, 0]);
        expect(send(out, 98, 72)).toEqual([40, 30]);
        // a turn has no scale along its own axes
        expect(out[0]).toBe(0);
        expect(out[3]).toBe(0);
    });

    it('returns false and writes nothing for texture points on one line', () => {
        const xy = Float32Array.of(0, 0, 10, 0, 0, 10);
        const line = Float32Array.of(0, 0, 0.5, 0.5, 1, 1);
        const point = Float32Array.of(0.25, 0.25, 0.25, 0.25, 0.25, 0.25);
        const out = Float64Array.of(1, 2, 3, 4, 5, 6);

        expect(triangleAffine(xy, 0, 2, 4, line, 0, 2, 4, SIZE, out)).toBe(false);
        expect(triangleAffine(xy, 0, 2, 4, point, 0, 2, 4, SIZE, out)).toBe(false);
        expect([...out]).toEqual([1, 2, 3, 4, 5, 6]);
    });

    it('collapses the image for corners on one line, which draws nothing', () => {
        const xy = Float32Array.of(0, 0, 10, 10, 20, 20);
        const uv = Float32Array.of(0, 0, 1, 0, 0, 1);
        const out = new Float64Array(6);

        expect(triangleAffine(xy, 0, 2, 4, uv, 0, 2, 4, SIZE, out)).toBe(true);
        // the determinant of the transform is the area it keeps
        expect(Number(out[0]) * Number(out[3]) - Number(out[1]) * Number(out[2])).toBeCloseTo(0, 10);
    });
});

describe('composeAffine', () => {
    it('sends a point through the inner transform first', () => {
        const next = numbers(11);

        for (let round = 0; round < 50; round++) {
            const outer = Float64Array.from({ length: 6 }, () => next() * 4 - 2);
            const inner = Float64Array.from({ length: 6 }, () => next() * 4 - 2);
            const out = new Float64Array(6);
            const [u, v] = [next() * 100, next() * 100];
            const [x, y] = send(outer, ...send(inner, u, v));

            composeAffine(outer, inner, out);
            expect(send(out, u, v)[0]).toBeCloseTo(x, 9);
            expect(send(out, u, v)[1]).toBeCloseTo(y, 9);
        }
    });

    it('can write into one of the two it reads', () => {
        const outer = Float64Array.of(2, 0, 0, 3, 10, 20);
        const inner = Float64Array.of(0, 1, -1, 0, 5, 7);
        const expected = new Float64Array(6);

        composeAffine(outer, inner, expected);
        const first = Float64Array.from(outer);
        const second = Float64Array.from(inner);

        composeAffine(first, inner, first);
        composeAffine(outer, second, second);
        expect([...first]).toEqual([...expected]);
        expect([...second]).toEqual([...expected]);
        expect([...expected]).toEqual([0, 3, -2, 0, 20, 41]);
    });
});

describe('affineFits', () => {
    /** A mesh of a grid of 3 by 3 vertices under one transform, with three numbers per texture point. */
    function grid(affine: Float64Array): { xy: Float32Array; uv: Float32Array } {
        const xy = new Float32Array(2 + 18);
        const uv = new Float32Array(3 + 27);

        for (let i = 0; i < 9; i++) {
            const u = (i % 3) / 2;
            const v = Math.floor(i / 3) / 2;
            const [x, y] = send(affine, u * 256, v * 128);

            // the mesh starts at vertex 1
            xy[2 + i * 2] = x;
            xy[3 + i * 2] = y;
            uv[3 + i * 3] = u;
            uv[4 + i * 3] = v;
        }

        return { xy, uv };
    }
    const affine = Float64Array.of(0.6, 0.2, -0.3, 0.9, 40, -15);
    const near = Float64Array.of(0.01);

    it('is true for a mesh that one transform places', () => {
        const { xy, uv } = grid(affine);

        expect(affineFits(affine, xy, 1, uv, 3, 9, SIZE, near)).toBe(true);
    });

    it('is false as soon as one vertex is off by more than the tolerance, along x or along y', () => {
        for (const at of [2 + 8, 3 + 8, 2 + 16, 3 + 16]) {
            const { xy, uv } = grid(affine);

            xy[at] = Number(xy[at]) + 0.5;
            expect(affineFits(affine, xy, 1, uv, 3, 9, SIZE, near)).toBe(false);
            expect(affineFits(affine, xy, 1, uv, 3, 9, SIZE, Float64Array.of(0.6))).toBe(true);
        }
    });

    it('looks at the vertices of the mesh alone', () => {
        const { xy, uv } = grid(affine);

        // vertex 0 belongs to another attachment
        xy[0] = 1e6;
        expect(affineFits(affine, xy, 1, uv, 3, 9, SIZE, near)).toBe(true);
        expect(affineFits(affine, xy, 0, uv, 3, 10, SIZE, near)).toBe(false);
        // a mesh without a vertex has none that is off
        expect(affineFits(affine, xy, 0, uv, 3, 0, SIZE, near)).toBe(true);
    });
});

describe('growTriangle', () => {
    it('moves every corner away from the center by the distance, and keeps the center', () => {
        const next = numbers(3);

        for (let round = 0; round < 50; round++) {
            const before = Float64Array.from({ length: 8 }, () => next() * 200 - 100);
            const after = Float64Array.from(before);
            const cx = (Number(before[2]) + Number(before[4]) + Number(before[6])) / 3;
            const cy = (Number(before[3]) + Number(before[5]) + Number(before[7])) / 3;

            growTriangle(after, 2, Float64Array.of(0.5));
            for (let i = 2; i < 8; i += 2) {
                const was = Math.hypot(Number(before[i]) - cx, Number(before[i + 1]) - cy);
                const is = Math.hypot(Number(after[i]) - cx, Number(after[i + 1]) - cy);
                const moved = Math.hypot(
                    Number(after[i]) - Number(before[i]),
                    Number(after[i + 1]) - Number(before[i + 1]),
                );

                expect(is - was).toBeCloseTo(0.5, 9);
                expect(moved).toBeCloseTo(0.5, 9);
            }
            // what is before the triangle in the array stays
            expect([after[0], after[1]]).toEqual([before[0], before[1]]);
        }
    });

    it('covers the triangle it grew from', () => {
        const corners = Float64Array.of(0, 0, 30, 0, 0, 40);
        const grown = Float64Array.from(corners);

        growTriangle(grown, 0, Float64Array.of(0.5));
        // the right angle moves down and left, the others along their own lines from the center
        expect(Number(grown[0])).toBeLessThan(0);
        expect(Number(grown[1])).toBeLessThan(0);
        expect(Number(grown[2])).toBeGreaterThan(30);
        expect(Number(grown[5])).toBeGreaterThan(40);
    });

    it('leaves a triangle of one point where it is', () => {
        const point = Float64Array.of(5, 5, 5, 5, 5, 5);

        growTriangle(point, 0, Float64Array.of(0.5));
        expect([...point]).toEqual([5, 5, 5, 5, 5, 5]);
    });
});
