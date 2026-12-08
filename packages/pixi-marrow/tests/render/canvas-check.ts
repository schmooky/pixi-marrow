import { expect } from 'vitest';
import { GROW, RIGID_FIT } from '../../src/render/canvas-draw';
import type { DrawnImage } from './canvas-stage';
import { sendPoint } from './canvas-stage';
import { type Drawable, kernelPositions, kernelUVs, type Rig, trianglesOf, visibleSlots } from './rig';

/*
 * Checks what the canvas mode asked a 2D context to draw against the geometry kernel. The
 * expectations are computed here on their own: the visible slots in draw order, the positions
 * and the texture coordinates of each. The transform of every image must put the texture points
 * of what it draws on the positions of the pose.
 */

/** The composite operation of a slot blend mode under a display object that blends normally. */
const OPERATIONS = ['source-over', 'lighter', 'multiply', 'screen'];

/** How far a point of an image may land from its vertex, in pixels of the canvas: positions are 32-bit floats. */
const NEAR = 0.02;

/** What {@link expectCanvas} counted. */
export interface CanvasCount {
    /** Region attachments, one image each. */
    regions: number;
    /** Meshes that one image drew, and meshes that took an image per triangle. */
    rigid: number;
    bent: number;
    /** The images of the meshes that bend: one per triangle with an area. */
    triangles: number;
    /** The slots whose images had a clip path of a clipping attachment around them. */
    clipped: number;
}

/** The area of a triangle of three points, times two, with its sign. */
const area = (p: number[][]): number =>
    ((p[1]?.[0] ?? 0) - (p[0]?.[0] ?? 0)) * ((p[2]?.[1] ?? 0) - (p[0]?.[1] ?? 0)) -
    ((p[2]?.[0] ?? 0) - (p[0]?.[0] ?? 0)) * ((p[1]?.[1] ?? 0) - (p[0]?.[1] ?? 0));

/** What the checks of one slot share: where its vertices and texture points are, and the checks of one image. */
interface SlotCheck {
    name: string;
    /** The corners of every triangle, three vertex indices each. */
    triangles: number[];
    /** How many vertices the attachment has. */
    vertices: number;
    /** Where a vertex is on the canvas. */
    vertex(index: number): number[];
    /** Where a vertex is on its page, in pixels. */
    texel(index: number): number[];
    /** Checks that an image puts the texture point of a vertex on its position, within `near` pixels. */
    lands(image: DrawnImage, index: number, near: number): void;
    /** Checks the alpha and the blend mode of an image, and returns the image. */
    styled(image: DrawnImage | undefined): DrawnImage;
}

/** The checks of one visible slot. */
function slotCheck(rig: Rig, slot: number, attachment: Drawable, base: readonly number[], alpha: number): SlotCheck {
    const { state } = rig.engine;
    const name = String(rig.model.slots.names[slot]);
    const positions = kernelPositions(rig, slot, attachment);
    const { uvs, page } = kernelUVs(rig, slot, attachment);
    const size = rig.atlas.pages[page];
    const width = size?.width ?? 0;
    const height = size?.height ?? 0;
    const vertex = (index: number): number[] =>
        sendPoint(base, Number(positions[index * 2]), Number(positions[index * 2 + 1]));
    const texel = (index: number): number[] => [Number(uvs[index * 2]) * width, Number(uvs[index * 2 + 1]) * height];

    return {
        name,
        triangles: trianglesOf(rig, attachment),
        vertices: positions.length / 2,
        vertex,
        texel,
        lands(image, index, near): void {
            const [u = 0, v = 0] = texel(index);
            const [x = 0, y = 0] = vertex(index);
            const [fx = 0, fy = 0, fw = 0, fh = 0] = image.from;
            const [tx = 0, ty = 0, tw = 0, th = 0] = image.to;
            const [px, py] = sendPoint(image.transform, u, v);

            expect(Math.hypot(px - x, py - y), `vertex ${index} of slot ${name}`).toBeLessThan(near);
            expect([tw, th], `size of slot ${name}`).toEqual([fw, fh]);
            // a tinted copy holds the rectangle alone: it is drawn from 0, 0
            expect([0, tx], `left of slot ${name}`).toContain(fx);
            expect([0, ty], `top of slot ${name}`).toContain(fy);
            // every point of the image that is used lies inside the rectangle that is drawn
            expect(u, `u of vertex ${index} of slot ${name}`).toBeGreaterThanOrEqual(tx - 0.51);
            expect(u, `u of vertex ${index} of slot ${name}`).toBeLessThanOrEqual(tx + tw + 0.51);
            expect(v, `v of vertex ${index} of slot ${name}`).toBeGreaterThanOrEqual(ty - 0.51);
            expect(v, `v of vertex ${index} of slot ${name}`).toBeLessThanOrEqual(ty + th + 0.51);
        },
        styled(image): DrawnImage {
            const slotAlpha = Number(state.colors[slot * 4 + 3]) * Number(attachment.color[3]);

            if (image === undefined) throw new Error(`no image for slot ${name}`);
            expect(image.alpha, `alpha of slot ${name}`).toBeCloseTo(Math.min(slotAlpha, 1) * alpha, 2);
            expect(image.operation, `blend mode of slot ${name}`).toBe(
                OPERATIONS[Number(rig.model.slots.blendModes[slot])],
            );

            return image;
        },
    };
}

/**
 * Checks the images of a mesh that bends, from `at` on: one per triangle with an area, each
 * clipped to its triangle grown by {@link GROW}. Returns how many images it took.
 */
function expectBent(check: SlotCheck, images: DrawnImage[], at: number, count: CanvasCount): number {
    const { triangles, name } = check;
    let drew = 0;

    for (let t = 0; t + 2 < triangles.length; t += 3) {
        const corners = [triangles[t] ?? 0, triangles[t + 1] ?? 0, triangles[t + 2] ?? 0];

        // a triangle without an area on the page or on the canvas shows no pixel
        if (area(corners.map(check.texel)) === 0 || Math.abs(area(corners.map(check.vertex))) < 1e-3) continue;
        const image = check.styled(images[at + drew]);
        const path = image.clips[image.clips.length - 1]?.paths ?? [];

        expect(path.length, `clip of a triangle of slot ${name}`).toBe(1);
        corners.forEach((index, corner) => {
            const [x = 0, y = 0] = check.vertex(index);
            const away = Math.hypot(Number(path[0]?.[corner * 2]) - x, Number(path[0]?.[corner * 2 + 1]) - y);

            check.lands(image, index, NEAR);
            expect(away, `corner ${corner} of a triangle of slot ${name}`).toBeCloseTo(GROW, 3);
        });
        if (image.clips.length > 1) count.clipped++;
        drew++;
    }
    count.triangles += drew;
    count.bent++;

    return drew;
}

/** Checks the images of one visible slot, from `at` on. Returns how many images it took. */
function expectSlot(
    check: SlotCheck,
    attachment: Drawable,
    images: DrawnImage[],
    at: number,
    count: CanvasCount,
): number {
    const first = check.styled(images[at]);
    const inner = first.clips[first.clips.length - 1];

    if (attachment.type === 'region') {
        for (let index = 0; index < 4; index++) check.lands(first, index, NEAR);
        if (first.clips.length > 0) count.clipped++;
        count.regions++;

        return 1;
    }
    if (check.triangles.length > 3 && inner?.paths.length === check.triangles.length / 3) {
        // one image for the mesh: every vertex is where one transform puts it
        for (let index = 0; index < check.vertices; index++) check.lands(first, index, RIGID_FIT + NEAR);
        if (first.clips.length > 1) count.clipped++;
        count.rigid++;

        return 1;
    }

    return expectBent(check, images, at, count);
}

/**
 * Checks the images of one frame against the pose of a rig, and returns what it counted.
 *
 * - Every visible slot draws, in draw order, and nothing else does. A slot whose alpha is below
 *   one step of a byte draws nothing.
 * - A region is one image. A mesh is one image clipped to all its triangles, or one image per
 *   triangle, each clipped to its triangle grown by {@link GROW}.
 * - The transform of an image puts the texture points on the positions of the pose, and the
 *   rectangle that is drawn holds those texture points.
 * - The alpha is the alpha of the slot, and the blend mode is the one of the slot.
 *
 * @param base From the skeleton to the pixels of the canvas: a, b, c, d, e, f.
 * @param alpha The alpha above the skeleton.
 */
export function expectCanvas(rig: Rig, images: DrawnImage[], base: readonly number[], alpha = 1): CanvasCount {
    const count: CanvasCount = { regions: 0, rigid: 0, bent: 0, triangles: 0, clipped: 0 };
    const { state } = rig.engine;
    let at = 0;

    for (const { slot, attachment } of visibleSlots(rig)) {
        // the alpha of a slot is a byte, cut off: below one step the GPU shows nothing, and no image is drawn
        if (Number(state.colors[slot * 4 + 3]) * Number(attachment.color[3]) * 255 < 1) continue;
        at += expectSlot(slotCheck(rig, slot, attachment, base, alpha), attachment, images, at, count);
    }
    expect(images.length, 'images after the last visible slot').toBe(at);

    return count;
}
