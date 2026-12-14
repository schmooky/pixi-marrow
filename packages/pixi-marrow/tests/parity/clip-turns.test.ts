import { describe, expect, it } from 'vitest';
import { type ClipCase, ClipChecker, type ClipSlot } from './clip-check';

/*
 * The convex test of the official 4.3 `SkeletonClipping.makeClockwise`. Up to 4.3.13 a polygon
 * was convex when every corner turned the same way. A star whose outline goes around twice
 * passed, and the clipper cut against its edges as against those of a convex polygon. From 4.3.14
 * on the edges of a convex polygon also change their direction no more than twice. A corner
 * without length counts as a change too.
 */

const UVS = [0, 0, 1, 0, 0, 1];

/** The corners of a regular star: every corner is `step` corners of the circle after the one before. */
function star(corners: number, step: number, radius = 10): number[] {
    return Array.from({ length: corners }, (_, i) => {
        const angle = (-2 * Math.PI * step * i) / corners;

        return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    }).flat();
}

/** A polygon with its vertices in the other order. */
function reversed(polygon: readonly number[]): number[] {
    const out: number[] = [];

    for (let i = polygon.length - 2; i >= 0; i -= 2) out.push(polygon[i] ?? 0, polygon[i + 1] ?? 0);

    return out;
}

/** Triangles that share no vertex: in the middle, across the edges, and around all of the polygon. */
function slot(): ClipSlot {
    const positions = [-1, -1, 2, -1, 0, 2, 3, 1, 14, 2, 5, 9, -30, -30, 40, -30, 5, 45, -9, -9, 9, -8, -3, 7];

    return {
        positions: Float32Array.from(positions),
        uvs: Float32Array.from({ length: positions.length }, (_, i) => UVS[i % UVS.length] ?? 0),
        triangles: Uint16Array.from({ length: positions.length / 2 }, (_, i) => i),
    };
}

const POLYGONS: [string, number[]][] = [
    ['a star of five corners that goes around twice', star(5, 2)],
    ['the same star the other way around', reversed(star(5, 2))],
    ['a star of seven corners that goes around three times', star(7, 3)],
    ['a square with one corner twice', [0, 0, 0, 10, 0, 10, 10, 10, 10, 0]],
    ['a square with a vertex in the middle of an edge', [0, 0, 0, 5, 0, 10, 10, 10, 10, 0]],
    ['a square', [0, 0, 0, 10, 10, 10, 10, 0]],
    ['a triangle', [0, 0, 4, 9, 10, 1]],
    ['two vertices', [0, 0, 10, 10]],
    ['one vertex', [3, 4]],
];
const FLAGS: [string, boolean, boolean][] = [
    ['plain', false, false],
    ['inverse', true, false],
    ['convex', false, true],
    ['inverse and convex', true, true],
];

describe('the convex test of the 4.3 clipper', () => {
    it.each(POLYGONS)('cuts against %s as the official clipper does', (_name, polygon) => {
        const checker = new ClipChecker('4.3');

        for (const [label, inverse, convex] of FLAGS) {
            const clipCase: ClipCase = { polygon, inverse, convex, slots: [slot()] };

            checker.check(label, clipCase);
        }
        expect(checker.problems.lines).toEqual([]);
    });

    it('cuts a star that goes around twice into parts', () => {
        const checker = new ClipChecker('4.3');

        checker.check('star', { polygon: star(5, 2), inverse: false, convex: false, slots: [slot()] });
        expect(checker.problems.lines).toEqual([]);
        expect(checker.tally.decomposed).toBe(1);
    });
});
