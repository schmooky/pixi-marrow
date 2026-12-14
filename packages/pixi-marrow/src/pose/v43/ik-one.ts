import { LOCAL_STRIDE, WORLD_STRIDE } from '../state';
import { modifyLocal } from './bone-pose';
import {
    EPSILON,
    NO_ROTATION_OR_REFLECTION,
    NO_SCALE,
    NO_SCALE_OR_REFLECTION,
    ONLY_TRANSLATION,
    RAD_DEG,
} from './math';
import { constraintError } from './plan-checks';
import { IK_MIX, type IkPlan } from './solver-types';
import type { Pose43 } from './types';

/*
 * The official one bone IK. Typed arrays are read in place and the numbers of one solution stay
 * in the variables of one function, for the reasons given in solve.ts.
 */

const ROTATION = 2;
const SCALE_X = 3;
const SCALE_Y = 4;
const SHEAR_X = 5;
const SCALE_Y_UNIFORM = 1;
const SCALE_Y_VOLUME = 2;

/** The factor a bone is scaled by, on its way to `scaleBone`. No call keeps it across a return. */
const FACTOR = new Float64Array(1);

/** The parent of a bone. The official code fails with a TypeError for a bone that has none. */
export function ikParent(pose: Pose43, plan: IkPlan, bone: number): number {
    const parent = pose.rig.model.bones.parents[bone] ?? -1;

    if (parent < 0) {
        const name = pose.rig.model.bones.names[bone];

        throw constraintError('ik', plan.name, `moves the bone "${name}", which has no parent.`);
    }

    return parent;
}

/**
 * Scales a bone on X by a factor, and on Y as the official `ScaleYMode` says: not at all, by the
 * same factor, or so that the area of the bone stays.
 *
 * @param l Where the local numbers of the bone start.
 * @param scaleYMode The official `ScaleYMode` number.
 */
export function scaleBone(local: Float64Array, l: number, scaleYMode: number, factors: Float64Array, at: number): void {
    const s = +(factors[at] as number);

    local[l + SCALE_X] = +(local[l + SCALE_X] as number) * s;
    if (scaleYMode === SCALE_Y_UNIFORM) local[l + SCALE_Y] = +(local[l + SCALE_Y] as number) * s;
    else if (scaleYMode === SCALE_Y_VOLUME) {
        local[l + SCALE_Y] = +(local[l + SCALE_Y] as number) / (s < 0.7 ? 0.25 + 0.642857 * s : s);
    }
}

/**
 * The official one bone IK: turns a bone toward the target bone of the constraint, and with
 * `compress` or `stretch` scales it until it reaches the target.
 *
 * @param scaleYMode The official `ScaleYMode` number.
 */
export function solveOneBone(
    pose: Pose43,
    plan: IkPlan,
    bone: number,
    compress: boolean,
    stretch: boolean,
    scaleYMode: number,
): void {
    modifyLocal(pose, bone);
    const parent = ikParent(pose, plan, bone);
    const { state } = pose;
    const { world } = state;
    const { local } = pose.solve;
    const mix = +(pose.solve.applied[plan.at + IK_MIX] as number);
    const inherit = pose.solve.inherit[bone];
    const l = bone * LOCAL_STRIDE;
    const o = bone * WORLD_STRIDE;
    const t = plan.target * WORLD_STRIDE;
    const rotation = +(local[l + ROTATION] as number);
    let rotationIK = -+(local[l + SHEAR_X] as number) - rotation;
    // the target minus the bone, in the space the bone turns in
    let tx = 0;
    let ty = 0;

    if (inherit === ONLY_TRANSLATION) {
        // in world coordinates. Each axis takes the sign of the scale of the skeleton: the official signum.
        const sx = state.scaleX;
        const sy = state.scaleY;

        tx = (+(world[t + 4] as number) - +(world[o + 4] as number)) * (sx > 0 ? 1 : sx < 0 ? -1 : 0);
        ty = (+(world[t + 5] as number) - +(world[o + 5] as number)) * (sy > 0 ? 1 : sy < 0 ? -1 : 0);
    } else {
        // in the coordinates of the parent of the bone
        const p = parent * WORLD_STRIDE;
        const pa = +(world[p] as number);
        const pc = +(world[p + 2] as number);
        let pb = +(world[p + 1] as number);
        let pd = +(world[p + 3] as number);

        if (inherit === NO_ROTATION_OR_REFLECTION) {
            // the bone drops the rotation of its parent: it takes the axes of the parent without their rotation
            const s = Math.abs(pa * pd - pb * pc) / Math.max(EPSILON, pa * pa + pc * pc);
            const sa = pa / state.scaleX;
            const sc = pc / state.scaleY;

            pb = -sc * s * state.scaleX;
            pd = sa * s * state.scaleY;
            rotationIK += Math.atan2(sc, sa) * RAD_DEG;
        }
        const x = +(world[t + 4] as number) - +(world[p + 4] as number);
        const y = +(world[t + 5] as number) - +(world[p + 5] as number);
        const d = pa * pd - pb * pc;

        // written as in the official code, so that a NaN takes the second branch too
        if (Math.abs(d) <= EPSILON) {
            tx = 0;
            ty = 0;
        } else {
            tx = (x * pd - y * pb) / d - +(local[l] as number);
            ty = (y * pa - x * pc) / d - +(local[l + 1] as number);
        }
    }
    rotationIK += Math.atan2(ty, tx) * RAD_DEG;
    if (+(local[l + SCALE_X] as number) < 0) rotationIK += 180;
    if (rotationIK > 180) rotationIK -= 360;
    else if (rotationIK <= -180) rotationIK += 360;
    local[l + ROTATION] = rotation + rotationIK * mix;
    if (!compress && !stretch) return;
    if (inherit === NO_SCALE || inherit === NO_SCALE_OR_REFLECTION) {
        tx = +(world[t + 4] as number) - +(world[o + 4] as number);
        ty = +(world[t + 5] as number) - +(world[o + 5] as number);
    }
    // the compress and stretch part: scales the bone until it reaches the target
    const b = +(pose.rig.model.bones.lengths[bone] as number) * +(local[l + SCALE_X] as number);
    const dd = tx * tx + ty * ty;

    // written as in the official code, so that a NaN ends here too
    if (!(b > EPSILON)) return;
    if ((compress && dd < b * b) || (stretch && dd > b * b)) {
        FACTOR[0] = (Math.sqrt(dd) / b - 1) * mix + 1;
        scaleBone(local, l, scaleYMode, FACTOR, 0);
    }
}
