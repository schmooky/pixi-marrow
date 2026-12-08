import { f32, f64 } from './read';

/*
 * The math of a 2D canvas that draws textured triangles. A 2D context has no triangle with
 * texture coordinates. It has `drawImage`, a transform of six numbers, and a clip path. So a
 * triangle is drawn as the whole image under the one affine transform that puts its three
 * texture points on its three corners, clipped to the triangle.
 *
 * A transform is six numbers a, b, c, d, e, f as `setTransform` takes them: it sends a point
 * u, v to `a * u + c * v + e`, `b * u + d * v + f`.
 *
 * None of the functions takes a float or returns one: they get arrays and places in them, so
 * that no number is allocated on its way through a call.
 */

/** A place for the six numbers of a transform. */
export type Affine = Float64Array;

/**
 * Writes the transform that takes three points of an image, in pixels, to three points of a
 * plane. The image points are texture coordinates from 0 to 1, times the size of the image.
 * Returns false and writes nothing when the three image points lie on one line: no transform
 * maps a line to a triangle, and such a triangle shows no pixel.
 *
 * @param xy Positions as x, y pairs.
 * @param p0 Where the x of the first corner is in `xy`. `p1` and `p2` are the other corners.
 * @param uv Texture coordinates. The v of a point follows its u.
 * @param t0 Where the u of the first corner is in `uv`. `t1` and `t2` are the other corners.
 * @param size The width and the height of the image in pixels.
 * @param out Gets a, b, c, d, e, f.
 *
 * @example
 * const out = new Float64Array(6);
 * const size = Float64Array.of(256, 128);
 * if (triangleAffine(positions, 0, 2, 4, uvs, 0, 2, 4, size, out)) context.setTransform(...out);
 */
export function triangleAffine(
    xy: Float32Array,
    p0: number,
    p1: number,
    p2: number,
    uv: Float32Array,
    t0: number,
    t1: number,
    t2: number,
    size: Float64Array,
    out: Affine,
): boolean {
    const width = f64(size, 0);
    const height = f64(size, 1);
    const u0 = f32(uv, t0) * width;
    const v0 = f32(uv, t0 + 1) * height;
    const du1 = f32(uv, t1) * width - u0;
    const dv1 = f32(uv, t1 + 1) * height - v0;
    const du2 = f32(uv, t2) * width - u0;
    const dv2 = f32(uv, t2 + 1) * height - v0;
    const det = du1 * dv2 - du2 * dv1;

    if (det === 0) return false;
    const x0 = f32(xy, p0);
    const y0 = f32(xy, p0 + 1);
    const dx1 = f32(xy, p1) - x0;
    const dy1 = f32(xy, p1 + 1) - y0;
    const dx2 = f32(xy, p2) - x0;
    const dy2 = f32(xy, p2 + 1) - y0;
    const a = (dx1 * dv2 - dx2 * dv1) / det;
    const b = (dy1 * dv2 - dy2 * dv1) / det;
    const c = (dx2 * du1 - dx1 * du2) / det;
    const d = (dy2 * du1 - dy1 * du2) / det;

    out[0] = a;
    out[1] = b;
    out[2] = c;
    out[3] = d;
    out[4] = x0 - a * u0 - c * v0;
    out[5] = y0 - b * u0 - d * v0;

    return true;
}

/**
 * Writes the transform `outer` after `inner`: a point goes through `inner` first. `out` can be
 * one of the two.
 *
 * @example
 * // from image pixels to the skeleton, then from the skeleton to the screen
 * composeAffine(toScreen, toSkeleton, out);
 */
export function composeAffine(outer: Affine, inner: Affine, out: Affine): void {
    const a = f64(outer, 0);
    const b = f64(outer, 1);
    const c = f64(outer, 2);
    const d = f64(outer, 3);
    const ia = f64(inner, 0);
    const ib = f64(inner, 1);
    const ic = f64(inner, 2);
    const id = f64(inner, 3);
    const ie = f64(inner, 4);
    const ig = f64(inner, 5);

    out[4] = a * ie + c * ig + f64(outer, 4);
    out[5] = b * ie + d * ig + f64(outer, 5);
    out[0] = a * ia + c * ib;
    out[1] = b * ia + d * ib;
    out[2] = a * ic + c * id;
    out[3] = b * ic + d * id;
}

/**
 * Whether one transform puts every vertex of a mesh where its position is, within a tolerance.
 * A mesh that no bone bends and no deform moves is such a mesh: one image under one transform
 * then draws all its triangles.
 *
 * @param affine The transform from image pixels to positions, from one triangle of the mesh.
 * @param xy Positions as x, y pairs. The mesh starts at vertex `first`.
 *
 * @param uv Texture coordinates, `stride` numbers per vertex, u and v first.
 *
 * @param count The vertices of the mesh.
 * @param tolerance The largest distance along x and along y, as the first number of this array.
 *
 * @example
 * const fits = affineFits(affine, positions, first, statics, 3, count, size, Float64Array.of(0.1));
 */
export function affineFits(
    affine: Affine,
    xy: Float32Array,
    first: number,
    uv: Float32Array,
    stride: number,
    count: number,
    size: Float64Array,
    tolerance: Float64Array,
): boolean {
    const a = f64(affine, 0);
    const b = f64(affine, 1);
    const c = f64(affine, 2);
    const d = f64(affine, 3);
    const e = f64(affine, 4);
    const f = f64(affine, 5);
    const width = f64(size, 0);
    const height = f64(size, 1);
    const far = f64(tolerance, 0);

    for (let vertex = first; vertex < first + count; vertex++) {
        const u = f32(uv, vertex * stride) * width;
        const v = f32(uv, vertex * stride + 1) * height;

        if (Math.abs(a * u + c * v + e - f32(xy, vertex * 2)) > far) return false;
        if (Math.abs(b * u + d * v + f - f32(xy, vertex * 2 + 1)) > far) return false;
    }

    return true;
}

/**
 * Moves the three corners of a triangle away from its center, each by the same distance, in
 * place. A 2D context smooths the edge of a clip. Two triangles that share an edge then both
 * cover the pixels on it partly, and the background shows through as a thin line. A triangle
 * that is grown by about half a pixel covers those pixels fully.
 *
 * The corners move along the line from the center, not along the edges. So an edge moves out by
 * less than `amount`, and by half of it in a triangle with three equal sides.
 *
 * @param points x, y of the three corners, from `at` on.
 * @param amount The distance, as the first number of this array.
 *
 * @example
 * const corners = Float64Array.of(0, 0, 10, 0, 0, 10);
 * growTriangle(corners, 0, Float64Array.of(0.5));
 */
export function growTriangle(points: Float64Array, at: number, amount: Float64Array): void {
    const cx = (f64(points, at) + f64(points, at + 2) + f64(points, at + 4)) / 3;
    const cy = (f64(points, at + 1) + f64(points, at + 3) + f64(points, at + 5)) / 3;
    const by = f64(amount, 0);

    for (let i = at; i < at + 6; i += 2) {
        const dx = f64(points, i) - cx;
        const dy = f64(points, i + 1) - cy;
        const length = Math.sqrt(dx * dx + dy * dy);

        // a corner on the center has no direction to move in
        if (length === 0) continue;
        points[i] = f64(points, i) + (dx / length) * by;
        points[i + 1] = f64(points, i + 1) + (dy / length) * by;
    }
}
