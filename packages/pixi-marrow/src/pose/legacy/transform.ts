import { LOCAL_STRIDE, WORLD_STRIDE } from '../state';
import { updateAppliedTransform } from './applied';
import { CONSTRAINT_STRIDE, type LegacyConstraint, TRANSFORM_MIX } from './constraints';
import { DEG_RAD, PI, PI2 } from './math';
import type { Solver } from './solver';
import { updateBone } from './world';

/*
 * The official `TransformConstraint`: its four variants, each with the official arithmetic.
 * A value offset below is added to `v`, the index of the constraint's animated values.
 */

const ROTATE = TRANSFORM_MIX;
const X = TRANSFORM_MIX + 1;
const Y = TRANSFORM_MIX + 2;
const SCALE_X = TRANSFORM_MIX + 3;
const SCALE_Y = TRANSFORM_MIX + 4;
const SHEAR_Y = TRANSFORM_MIX + 5;

/** Offsets into the `offsets` of a constraint: rotation, x, y, scaleX, scaleY, shearY. */
const OFFSET_ROTATION = 0;
const OFFSET_X = 1;
const OFFSET_Y = 2;
const OFFSET_SCALE_X = 3;
const OFFSET_SCALE_Y = 4;
const OFFSET_SHEAR_Y = 5;

/**
 * Scratch of the world variants: the target matrix ta, tb, tc, td as it was before the first
 * bone, then the rotation and shear offsets in radians, mirrored with the target.
 */
const t = new Float64Array(6);
const TA = 0;
const TB = 1;
const TC = 2;
const TD = 3;
const ROTATION_OFFSET = 4;
const SHEAR_OFFSET = 5;

/** Reads the target matrix once, as the official code does before its loop over the bones. */
function readTarget(solver: Solver, constraint: LegacyConstraint): void {
    const world = solver.pose.world;
    const w = constraint.target * WORLD_STRIDE;
    const ta = +(world[w] as number);
    const tb = +(world[w + 1] as number);
    const tc = +(world[w + 2] as number);
    const td = +(world[w + 3] as number);
    const degRadReflect = ta * td - tb * tc > 0 ? DEG_RAD : -DEG_RAD;

    t[TA] = ta;
    t[TB] = tb;
    t[TC] = tc;
    t[TD] = td;
    t[ROTATION_OFFSET] = +(constraint.offsets[OFFSET_ROTATION] as number) * degRadReflect;
    t[SHEAR_OFFSET] = +(constraint.offsets[OFFSET_SHEAR_Y] as number) * degRadReflect;
}

/** Turns the matrix of a bone toward the rotation of the target, or by it for a relative constraint. */
function rotate(solver: Solver, constraint: LegacyConstraint, w: number): void {
    const world = solver.pose.world;
    const a = +(world[w] as number);
    const b = +(world[w + 1] as number);
    const c = +(world[w + 2] as number);
    const d = +(world[w + 3] as number);
    let r = Math.atan2(+(t[TC] as number), +(t[TA] as number));

    if (constraint.relative) r += +(t[ROTATION_OFFSET] as number);
    else r = r - Math.atan2(c, a) + +(t[ROTATION_OFFSET] as number);
    if (r > PI) r -= PI2;
    else if (r < -PI) r += PI2;
    r *= +(solver.values[constraint.index * CONSTRAINT_STRIDE + ROTATE] as number);
    const cos = Math.cos(r);
    const sin = Math.sin(r);

    world[w] = cos * a - sin * c;
    world[w + 1] = cos * b - sin * d;
    world[w + 2] = sin * a + cos * c;
    world[w + 3] = sin * b + cos * d;
}

/**
 * Moves a bone toward the offset point in the space of the target, or by it for a relative
 * constraint. The target is read as it is now: it can be one of the bones.
 */
function translate(solver: Solver, constraint: LegacyConstraint, w: number): void {
    const world = solver.pose.world;
    const values = solver.values;
    const v = constraint.index * CONSTRAINT_STRIDE;
    const tw = constraint.target * WORLD_STRIDE;
    const x = +(constraint.offsets[OFFSET_X] as number);
    const y = +(constraint.offsets[OFFSET_Y] as number);
    const tx = x * +(world[tw] as number) + y * +(world[tw + 1] as number) + +(world[tw + 4] as number);
    const ty = x * +(world[tw + 2] as number) + y * +(world[tw + 3] as number) + +(world[tw + 5] as number);

    if (constraint.relative) {
        world[w + 4] = +(world[w + 4] as number) + tx * +(values[v + X] as number);
        world[w + 5] = +(world[w + 5] as number) + ty * +(values[v + Y] as number);
    } else {
        world[w + 4] = +(world[w + 4] as number) + (tx - +(world[w + 4] as number)) * +(values[v + X] as number);
        world[w + 5] = +(world[w + 5] as number) + (ty - +(world[w + 5] as number)) * +(values[v + Y] as number);
    }
}

/**
 * Scales one axis of a bone matrix toward the length of that axis of the target, or by it for a
 * relative constraint. `axis` is 0 for the x axis, which is a and c, and 1 for the y axis, b and d.
 */
function scaleAxis(solver: Solver, constraint: LegacyConstraint, w: number, axis: number): void {
    const world = solver.pose.world;
    const mix = +(solver.values[constraint.index * CONSTRAINT_STRIDE + SCALE_X + axis] as number);
    const offset = +(constraint.offsets[OFFSET_SCALE_X + axis] as number);
    const tx = +(t[TA + axis] as number);
    const ty = +(t[TC + axis] as number);
    const x = +(world[w + axis] as number);
    const y = +(world[w + axis + 2] as number);
    let s = 0;

    if (constraint.relative) {
        s = (Math.sqrt(tx * tx + ty * ty) - 1 + offset) * mix + 1;
    } else {
        s = Math.sqrt(x * x + y * y);
        if (s !== 0) s = (s + (Math.sqrt(tx * tx + ty * ty) - s + offset) * mix) / s;
    }
    world[w + axis] = x * s;
    world[w + axis + 2] = y * s;
}

/** Shears the y axis of a bone matrix toward the shear of the target, or by it for a relative constraint. */
function shear(solver: Solver, constraint: LegacyConstraint, w: number): void {
    const world = solver.pose.world;
    const mixShearY = +(solver.values[constraint.index * CONSTRAINT_STRIDE + SHEAR_Y] as number);
    const b = +(world[w + 1] as number);
    const d = +(world[w + 3] as number);
    let r = Math.atan2(+(t[TD] as number), +(t[TB] as number)) - Math.atan2(+(t[TC] as number), +(t[TA] as number));

    if (constraint.relative) {
        if (r > PI) r -= PI2;
        else if (r < -PI) r += PI2;
        r = Math.atan2(d, b) + (r - PI / 2 + +(t[SHEAR_OFFSET] as number)) * mixShearY;
    } else {
        const by = Math.atan2(d, b);

        r -= by - Math.atan2(+(world[w + 2] as number), +(world[w] as number));
        if (r > PI) r -= PI2;
        else if (r < -PI) r += PI2;
        r = by + (r + +(t[SHEAR_OFFSET] as number)) * mixShearY;
    }
    const s = Math.sqrt(b * b + d * d);

    world[w + 1] = Math.cos(r) * s;
    world[w + 3] = Math.sin(r) * s;
}

/** One bone of the official `applyAbsoluteWorld` or `applyRelativeWorld`. */
function worldBone(solver: Solver, constraint: LegacyConstraint, bone: number, translated: boolean): void {
    const { pose, values } = solver;
    const v = constraint.index * CONSTRAINT_STRIDE;
    const w = bone * WORLD_STRIDE;

    if (+(values[v + ROTATE] as number) !== 0) rotate(solver, constraint, w);
    if (translated) translate(solver, constraint, w);
    if (+(values[v + SCALE_X] as number) !== 0) scaleAxis(solver, constraint, w, 0);
    if (+(values[v + SCALE_Y] as number) !== 0) scaleAxis(solver, constraint, w, 1);
    if (+(values[v + SHEAR_Y] as number) > 0) shear(solver, constraint, w);
    updateAppliedTransform(pose, solver.applied, solver.rig.model.bones.parents, bone, solver.rig.v41);
}

/** The official `applyAbsoluteWorld` and `applyRelativeWorld`. */
function solveWorld(solver: Solver, constraint: LegacyConstraint): void {
    const v = constraint.index * CONSTRAINT_STRIDE;
    const translated = +(solver.values[v + X] as number) !== 0 || +(solver.values[v + Y] as number) !== 0;
    const bones = constraint.bones;

    readTarget(solver, constraint);
    for (let i = 0, n = bones.length; i < n; i++) worldBone(solver, constraint, bones[i] ?? -1, translated);
}

/** One bone of the official `applyAbsoluteLocal`. The applied pose of the target is read as it is now. */
function absoluteLocalBone(solver: Solver, constraint: LegacyConstraint, bone: number): void {
    const { applied, values, rig } = solver;
    const offsets = constraint.offsets;
    const v = constraint.index * CONSTRAINT_STRIDE;
    const o = bone * LOCAL_STRIDE;
    const to = constraint.target * LOCAL_STRIDE;
    const mixRotate = +(values[v + ROTATE] as number);
    const mixScaleX = +(values[v + SCALE_X] as number);
    const mixScaleY = +(values[v + SCALE_Y] as number);
    const mixShearY = +(values[v + SHEAR_Y] as number);
    let rotation = +(applied[o + 2] as number);
    let x = +(applied[o] as number);
    let y = +(applied[o + 1] as number);
    let scaleX = +(applied[o + 3] as number);
    let scaleY = +(applied[o + 4] as number);
    let shearY = +(applied[o + 6] as number);

    if (mixRotate !== 0) {
        let r = +(applied[to + 2] as number) - rotation + +(offsets[OFFSET_ROTATION] as number);

        // 4.1 wraps the difference into the half turn around zero, 4.2 mixes it as it is
        if (rig.v41) r -= (16384 - ((16384.499999999996 - r / 360) | 0)) * 360;
        rotation += r * mixRotate;
    }
    x += (+(applied[to] as number) - x + +(offsets[OFFSET_X] as number)) * +(values[v + X] as number);
    y += (+(applied[to + 1] as number) - y + +(offsets[OFFSET_Y] as number)) * +(values[v + Y] as number);
    if (mixScaleX !== 0 && scaleX !== 0) {
        scaleX =
            (scaleX + (+(applied[to + 3] as number) - scaleX + +(offsets[OFFSET_SCALE_X] as number)) * mixScaleX) /
            scaleX;
    }
    if (mixScaleY !== 0 && scaleY !== 0) {
        scaleY =
            (scaleY + (+(applied[to + 4] as number) - scaleY + +(offsets[OFFSET_SCALE_Y] as number)) * mixScaleY) /
            scaleY;
    }
    if (mixShearY !== 0) {
        let r = +(applied[to + 6] as number) - shearY + +(offsets[OFFSET_SHEAR_Y] as number);

        if (rig.v41) r -= (16384 - ((16384.499999999996 - r / 360) | 0)) * 360;
        shearY += r * mixShearY;
    }
    applied[o] = x;
    applied[o + 1] = y;
    applied[o + 2] = rotation;
    applied[o + 3] = scaleX;
    applied[o + 4] = scaleY;
    applied[o + 6] = shearY;
    updateBone(solver.pose, applied, rig.model.bones.parents, bone, rig.v41);
}

/** One bone of the official `applyRelativeLocal`. */
function relativeLocalBone(solver: Solver, constraint: LegacyConstraint, bone: number): void {
    const { applied, values, rig } = solver;
    const offsets = constraint.offsets;
    const v = constraint.index * CONSTRAINT_STRIDE;
    const o = bone * LOCAL_STRIDE;
    const to = constraint.target * LOCAL_STRIDE;
    const rotation =
        +(applied[o + 2] as number) +
        (+(applied[to + 2] as number) + +(offsets[OFFSET_ROTATION] as number)) * +(values[v + ROTATE] as number);
    const x =
        +(applied[o] as number) +
        (+(applied[to] as number) + +(offsets[OFFSET_X] as number)) * +(values[v + X] as number);
    const y =
        +(applied[o + 1] as number) +
        (+(applied[to + 1] as number) + +(offsets[OFFSET_Y] as number)) * +(values[v + Y] as number);
    const scaleX =
        +(applied[o + 3] as number) *
        ((+(applied[to + 3] as number) - 1 + +(offsets[OFFSET_SCALE_X] as number)) * +(values[v + SCALE_X] as number) +
            1);
    const scaleY =
        +(applied[o + 4] as number) *
        ((+(applied[to + 4] as number) - 1 + +(offsets[OFFSET_SCALE_Y] as number)) * +(values[v + SCALE_Y] as number) +
            1);
    const shearY =
        +(applied[o + 6] as number) +
        (+(applied[to + 6] as number) + +(offsets[OFFSET_SHEAR_Y] as number)) * +(values[v + SHEAR_Y] as number);

    applied[o] = x;
    applied[o + 1] = y;
    applied[o + 2] = rotation;
    applied[o + 3] = scaleX;
    applied[o + 4] = scaleY;
    applied[o + 6] = shearY;
    updateBone(solver.pose, applied, rig.model.bones.parents, bone, rig.v41);
}

/** The official `TransformConstraint.update`: nothing when every mix is zero, else one of the four variants. */
export function solveTransform(solver: Solver, constraint: LegacyConstraint): void {
    const values = solver.values;
    const v = constraint.index * CONSTRAINT_STRIDE;
    const bones = constraint.bones;
    let idle = true;

    for (let i = 0; i < 6; i++) idle = idle && +(values[v + i] as number) === 0;
    if (idle) return;
    if (!constraint.local) {
        solveWorld(solver, constraint);
    } else if (constraint.relative) {
        for (let i = 0, n = bones.length; i < n; i++) relativeLocalBone(solver, constraint, bones[i] ?? -1);
    } else {
        for (let i = 0, n = bones.length; i < n; i++) absoluteLocalBone(solver, constraint, bones[i] ?? -1);
    }
}
