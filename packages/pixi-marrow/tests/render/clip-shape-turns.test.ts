import { describe, expect, it } from 'vitest';
import { ClipShape } from '../../src/render/clip-shape';
import { expectShape, trianglesOf } from './clip-shape-rig';

/*
 * The convex test of the official 4.3 `clipStart`, from 4.3.14 on: the edges of a convex polygon
 * change their direction no more than twice. A star whose outline goes around twice is not
 * convex, although every corner turns the same way.
 */

/** The corners of a regular star: every corner is `step` corners of the circle after the one before. */
function star(corners: number, step: number, radius = 40): number[] {
    return Array.from({ length: corners }, (_, i) => {
        const angle = (-2 * Math.PI * step * i) / corners;

        return [Math.cos(angle) * radius, Math.sin(angle) * radius];
    }).flat();
}

describe('ClipShape as Spine 4.3 for a polygon that goes around twice', () => {
    it.each([
        ['plain', {}],
        ['inverse', { inverse: true }],
        ['convex', { convex: true }],
    ])('keeps the area of the official clipper: %s', (_name, flags) => {
        const shape = new ClipShape();

        for (const polygon of [star(5, 2), star(5, 2).reverse(), star(7, 3)]) expectShape(shape, '4.3', polygon, flags);
    });

    it('does not cover the star with a fan', () => {
        const shape = new ClipShape();

        expectShape(shape, '4.3', star(5, 2));
        expect(trianglesOf(shape)).not.toEqual([0, 1, 2, 0, 2, 3, 0, 3, 4]);
    });

    it('replaces the star by its hull for an inverse clip', () => {
        const shape = new ClipShape();

        expectShape(shape, '4.3', star(5, 2), { inverse: true });
        // the hull has the five corners in the order of a pentagon, which a fan covers
        expect(trianglesOf(shape)).toEqual([0, 1, 2, 0, 2, 3, 0, 3, 4]);
        expect(Array.from(shape.polygon.subarray(0, 10))).not.toEqual(star(5, 2));
    });
});
