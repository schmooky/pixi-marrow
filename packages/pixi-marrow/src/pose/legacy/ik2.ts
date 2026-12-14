import { LOCAL_STRIDE, WORLD_STRIDE } from '../state';
import { CONSTRAINT_STRIDE, IK_BEND, IK_MIX, IK_SOFTNESS, IK_STRETCH, type LegacyConstraint } from './constraints';
import { ik1, noParent } from './ik1';
import { NORMAL, RAD_DEG, START, START_PI } from './math';
import type { Solver } from './solver';
import { updateBone } from './world';

/*
 * The official two bone IK, `IkConstraint.apply2`, cut into steps. The numbers one step hands to
 * the next live in `t`: a number that is passed to a call or returned from one can cost an
 * allocation. The arithmetic and its order are the official ones.
 */

/** Scratch of two bone IK. */
const t = new Float64Array(19);
const PSX = 0;
const PSY = 1;
const CSX = 2;
const OS1 = 3;
const OS2 = 4;
const S2 = 5;
const CX = 6;
const CY = 7;
const CWX = 8;
const CWY = 9;
const L1 = 10;
const L2 = 11;
const TX2 = 12;
const TY2 = 13;
const DD = 14;
const A1 = 15;
const A2 = 16;
const SX2 = 17;
const SY2 = 18;

/**
 * The start of the official `apply2`: the scales of the two bones without their signs, and the
 * child position in world space. Returns the official `u`: true when the parent scale is uniform.
 */
function ik2Start(solver: Solver, parent: number, child: number, stretch: boolean): boolean {
    const { pose, applied } = solver;
    const world = pose.world;
    const po = parent * LOCAL_STRIDE;
    const co = child * LOCAL_STRIDE;
    const pw = parent * WORLD_STRIDE;
    let psx = +(applied[po + 3] as number);
    let psy = +(applied[po + 4] as number);
    let csx = +(applied[co + 3] as number);
    let s2 = 1;

    t[SX2] = psx;
    t[SY2] = psy;
    t[OS1] = 0;
    t[OS2] = 0;
    if (psx < 0) {
        psx = -psx;
        t[OS1] = 180;
        s2 = -1;
    }
    if (psy < 0) {
        psy = -psy;
        s2 = -s2;
    }
    if (csx < 0) {
        csx = -csx;
        t[OS2] = 180;
    }
    const cx = +(applied[co] as number);
    const uniformScale = Math.abs(psx - psy) <= 0.0001;
    const a = +(world[pw] as number);
    const c = +(world[pw + 2] as number);

    if (!uniformScale || stretch) {
        t[CY] = 0;
        t[CWX] = a * cx + +(world[pw + 4] as number);
        t[CWY] = c * cx + +(world[pw + 5] as number);
    } else {
        const cy = +(applied[co + 1] as number);

        t[CY] = cy;
        t[CWX] = a * cx + +(world[pw + 1] as number) * cy + +(world[pw + 4] as number);
        t[CWY] = c * cx + +(world[pw + 3] as number) * cy + +(world[pw + 5] as number);
    }
    t[PSX] = psx;
    t[PSY] = psy;
    t[CSX] = csx;
    t[S2] = s2;
    t[CX] = cx;

    return uniformScale;
}

/**
 * The middle of the official `apply2`: the lengths of the two bones and the target, in the space
 * of the parent of the parent, with softness. Writes `L1`, `L2`, `TX2`, `TY2` and `DD`.
 */
function ik2Reach(solver: Solver, constraint: LegacyConstraint, parent: number, child: number, grand: number): void {
    const { pose, applied } = solver;
    const world = pose.world;
    const g = grand * WORLD_STRIDE;
    const v = constraint.index * CONSTRAINT_STRIDE;
    const px = +(applied[parent * LOCAL_STRIDE] as number);
    const py = +(applied[parent * LOCAL_STRIDE + 1] as number);
    const psx = +(t[PSX] as number);
    const csx = +(t[CSX] as number);
    const a = +(world[g] as number);
    const b = +(world[g + 1] as number);
    const c = +(world[g + 2] as number);
    const d = +(world[g + 3] as number);
    let id = a * d - b * c;
    let x = +(t[CWX] as number) - +(world[g + 4] as number);
    let y = +(t[CWY] as number) - +(world[g + 5] as number);

    id = Math.abs(id) <= 0.0001 ? 0 : 1 / id;
    const dx = (x * d - y * b) * id - px;
    const dy = (y * a - x * c) * id - py;
    const l1 = Math.sqrt(dx * dx + dy * dy);
    const l2 = +(solver.rig.model.bones.lengths[child] as number) * csx;

    x = +(world[constraint.target * WORLD_STRIDE + 4] as number) - +(world[g + 4] as number);
    y = +(world[constraint.target * WORLD_STRIDE + 5] as number) - +(world[g + 5] as number);
    let tx = (x * d - y * b) * id - px;
    let ty = (y * a - x * c) * id - py;
    let dd = tx * tx + ty * ty;
    let softness = +(solver.values[v + IK_SOFTNESS] as number);

    if (softness !== 0) {
        softness *= psx * (csx + 1) * 0.5;
        const td = Math.sqrt(dd);
        const sd = td - l1 - l2 * psx + softness;

        if (sd > 0) {
            let p = Math.min(1, sd / (softness * 2)) - 1;

            p = (sd - softness * (1 - p * p)) / td;
            tx -= p * tx;
            ty -= p * ty;
            dd = tx * tx + ty * ty;
        }
    }
    t[L1] = l1;
    t[L2] = l2;
    t[TX2] = tx;
    t[TY2] = ty;
    t[DD] = dd;
}

/** The angles of the official `apply2` for a parent with uniform scale. Writes `A1`, `A2` and the stretched scale. */
function ik2Circle(solver: Solver, constraint: LegacyConstraint, stretch: boolean): void {
    const v = constraint.index * CONSTRAINT_STRIDE;
    const bendDir = +(solver.values[v + IK_BEND] as number);
    const l1 = +(t[L1] as number);
    const l2 = +(t[L2] as number) * +(t[PSX] as number);
    const tx = +(t[TX2] as number);
    const ty = +(t[TY2] as number);
    const dd = +(t[DD] as number);
    let cos = (dd - l1 * l1 - l2 * l2) / (2 * l1 * l2);
    let a2 = 0;

    if (cos < -1) {
        cos = -1;
        a2 = Math.PI * bendDir;
    } else if (cos > 1) {
        cos = 1;
        a2 = 0;
        if (stretch) {
            const a = (Math.sqrt(dd) / (l1 + l2) - 1) * +(solver.values[v + IK_MIX] as number) + 1;

            t[SX2] = +(t[SX2] as number) * a;
            if (constraint.uniform) t[SY2] = +(t[SY2] as number) * a;
        }
    } else {
        a2 = Math.acos(cos) * bendDir;
    }
    const a = l1 + l2 * cos;
    const b = l2 * Math.sin(a2);

    t[A1] = Math.atan2(ty * a - tx * b, tx * a + ty * b);
    t[A2] = a2;
}

/**
 * The angles of the official `apply2` for a parent with scale that is not uniform, where the tip
 * of the child moves on an ellipse: the exact solution. Returns false when there is none.
 */
function ik2EllipseRoots(solver: Solver, constraint: LegacyConstraint): boolean {
    const bendDir = +(solver.values[constraint.index * CONSTRAINT_STRIDE + IK_BEND] as number);
    const psx = +(t[PSX] as number);
    const psy = +(t[PSY] as number);
    const l1 = +(t[L1] as number);
    const l2 = +(t[L2] as number);
    const dd = +(t[DD] as number);
    const a = psx * l2;
    const b = psy * l2;
    const aa = a * a;
    const bb = b * b;
    const c = bb * l1 * l1 + aa * dd - aa * bb;
    const c1 = -2 * bb * l1;
    const c2 = bb - aa;
    const d = c1 * c1 - 4 * c2 * c;

    if (!(d >= 0)) return false;
    let q = Math.sqrt(d);

    if (c1 < 0) q = -q;
    q = -(c1 + q) * 0.5;
    const r0 = q / c2;
    const r1 = c / q;
    const r = Math.abs(r0) < Math.abs(r1) ? r0 : r1;
    // 4.1 compares the squares, 4.2 the sign of their difference
    const fits = solver.rig.v41 ? r * r <= dd : dd - r * r >= 0;

    if (!fits) return false;
    const y = Math.sqrt(dd - r * r) * bendDir;

    t[A1] = Math.atan2(+(t[TY2] as number), +(t[TX2] as number)) - Math.atan2(y, r);
    t[A2] = Math.atan2(y / psy, (r - l1) / psx);

    return true;
}

/** The angles of the official `apply2` when the ellipse has no exact solution: its nearest or farthest point. */
function ik2EllipseEnds(solver: Solver, constraint: LegacyConstraint): void {
    const bendDir = +(solver.values[constraint.index * CONSTRAINT_STRIDE + IK_BEND] as number);
    const l1 = +(t[L1] as number);
    const l2 = +(t[L2] as number);
    const dd = +(t[DD] as number);
    const a = +(t[PSX] as number) * l2;
    const b = +(t[PSY] as number) * l2;
    const ta = Math.atan2(+(t[TY2] as number), +(t[TX2] as number));
    let minAngle = +(START[START_PI] as number);
    let minX = l1 - a;
    let minDist = minX * minX;
    let minY = 0;
    let maxAngle = 0;
    let maxX = l1 + a;
    let maxDist = maxX * maxX;
    let maxY = 0;
    let c = (-a * l1) / (a * a - b * b);

    if (c >= -1 && c <= 1) {
        c = Math.acos(c);
        const x = a * Math.cos(c) + l1;
        const y = b * Math.sin(c);
        const d = x * x + y * y;

        if (d < minDist) {
            minAngle = c;
            minDist = d;
            minX = x;
            minY = y;
        }
        if (d > maxDist) {
            maxAngle = c;
            maxDist = d;
            maxX = x;
            maxY = y;
        }
    }
    if (dd <= (minDist + maxDist) * 0.5) {
        t[A1] = ta - Math.atan2(minY * bendDir, minX);
        t[A2] = minAngle * bendDir;
    } else {
        t[A1] = ta - Math.atan2(maxY * bendDir, maxX);
        t[A2] = maxAngle * bendDir;
    }
}

/** The end of the official `apply2`: poses the parent, then the child. Reads `A1` and `A2`. */
function ik2Finish(solver: Solver, constraint: LegacyConstraint, parent: number, child: number): void {
    const { pose, applied, rig } = solver;
    const parents = rig.model.bones.parents;
    const po = parent * LOCAL_STRIDE;
    const co = child * LOCAL_STRIDE;
    const alpha = +(solver.values[constraint.index * CONSTRAINT_STRIDE + IK_MIX] as number);
    const s2 = +(t[S2] as number);
    const os = Math.atan2(+(t[CY] as number), +(t[CX] as number)) * s2;
    let rotation = +(applied[po + 2] as number);
    let a1 = (+(t[A1] as number) - os) * RAD_DEG + +(t[OS1] as number) - rotation;

    if (a1 > 180) a1 -= 360;
    else if (a1 < -180) a1 += 360;
    applied[po + 2] = rotation + a1 * alpha;
    applied[po + 3] = +(t[SX2] as number);
    applied[po + 4] = +(t[SY2] as number);
    applied[po + 5] = 0;
    applied[po + 6] = 0;
    updateBone(pose, applied, parents, parent, rig.v41);
    rotation = +(applied[co + 2] as number);
    let a2 = ((+(t[A2] as number) + os) * RAD_DEG - +(applied[co + 5] as number)) * s2 + +(t[OS2] as number) - rotation;

    if (a2 > 180) a2 -= 360;
    else if (a2 < -180) a2 += 360;
    applied[co + 1] = +(t[CY] as number);
    applied[co + 2] = rotation + a2 * alpha;
    updateBone(pose, applied, parents, child, rig.v41);
}

/** The official `apply2`: two bone IK. 4.2 does nothing unless both bones inherit everything. */
export function ik2(solver: Solver, constraint: LegacyConstraint, parent: number, child: number): void {
    const { pose, applied, rig } = solver;
    const parents = rig.model.bones.parents;
    const stretch = +(solver.values[constraint.index * CONSTRAINT_STRIDE + IK_STRETCH] as number) !== 0;

    if (!rig.v41 && (pose.inherit[parent] !== NORMAL || pose.inherit[child] !== NORMAL)) return;
    const uniformScale = ik2Start(solver, parent, child, stretch);
    const grand = parents[parent] ?? -1;

    if (grand < 0) throw noParent(constraint, 'constrains a parent bone that has no parent itself');
    ik2Reach(solver, constraint, parent, child, grand);
    if (+(t[L1] as number) < 0.0001) {
        // the child sits on the parent: point the parent at the target and lay the child along it
        ik1(solver, constraint, parent, false, stretch, false);
        applied[child * LOCAL_STRIDE + 1] = +(t[CY] as number);
        applied[child * LOCAL_STRIDE + 2] = 0;
        updateBone(pose, applied, parents, child, rig.v41);

        return;
    }
    if (uniformScale) ik2Circle(solver, constraint, stretch);
    else if (!ik2EllipseRoots(solver, constraint)) ik2EllipseEnds(solver, constraint);
    ik2Finish(solver, constraint, parent, child);
}
