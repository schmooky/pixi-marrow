import { WORLD_STRIDE } from '../state';
import { updateAppliedTransform } from './applied';
import {
    type LegacyConstraint,
    PHYSICS_DATA_STRIDE,
    PHYSICS_LENGTH,
    PHYSICS_LIMIT,
    PHYSICS_ROTATE,
    PHYSICS_SCALE_X,
    PHYSICS_SHEAR_X,
    PHYSICS_STEP,
    PHYSICS_X,
    PHYSICS_Y,
} from './constraints';
import { INV_PI2, PI2 } from './math';
import {
    CX,
    CY,
    DAMPING,
    GRAVITY,
    INERTIA,
    LAST_TIME,
    MASS_INVERSE,
    MIX,
    PHYSICS_NONE,
    PHYSICS_POSE,
    PHYSICS_RESET,
    PHYSICS_STRIDE,
    REMAINING,
    RESET,
    ROTATE_OFFSET,
    ROTATE_VELOCITY,
    resetPhysics,
    SCALE_OFFSET,
    SCALE_VELOCITY,
    STRENGTH,
    TX,
    TY,
    UX,
    UY,
    WIND,
    X_OFFSET,
    X_VELOCITY,
    Y_OFFSET,
    Y_VELOCITY,
} from './physics-state';
import type { Solver } from './solver';

/*
 * The official `PhysicsConstraint.update`, cut into steps. The arithmetic and its order are the
 * official ones. In every function `s` is the index of the state of the constraint, `k` the index
 * of its data and `w` the index of the world transform of its bone. The numbers one step hands to
 * the next live in `q`: a number that is passed to a call or returned from one can cost an allocation.
 */

/** Scratch of one physics constraint. */
const q = new Float64Array(9);
/** Scratch: the world transform that the bone of the constraint that ran last had when the constraint found it. */
const found = new Float64Array(WORLD_STRIDE);
/** Scratch of a trial: the state of the constraint, then the world transform of its bone, as the trial found them. */
const held = new Float64Array(PHYSICS_STRIDE + WORLD_STRIDE);
/** The most the bone may have moved along x since the last update, for the simulation: the official `qx`. */
const QX = 0;
/** The official `qy`. */
const QY = 1;
/** The official `d`: the damping of one step, or -1 while it is not computed. */
const DAMP = 2;
/** The official `a`: the seconds that are left after the steps of this update. */
const LEFT = 3;
/** The official `ca`: the angle of the x axis of the bone before the constraint turns it. */
const ANGLE = 4;
/** The official `c`: the cosine of the angle the simulation has turned the bone to. */
const COS = 5;
/** The official `s`: the sine of that angle. */
const SIN = 6;
/** The official `mr`: how far the bone follows the rotation of the simulation. */
const TURN = 7;

/**
 * The part of the official update that moves the bone: the offsets follow the bone with inertia,
 * then the steps of the simulation pull them back. Writes `LEFT`, and `DAMP` when a step ran.
 */
function move(solver: Solver, s: number, k: number, w: number, x: boolean, y: boolean): void {
    const { pose, physics: state, rig } = solver;
    const data = rig.plan.physicsData;
    const world = pose.world;
    const i = +(state[s + INERTIA] as number);
    const t = +(data[k + PHYSICS_STEP] as number);
    const mix = +(state[s + MIX] as number);
    let a = +(state[s + REMAINING] as number);
    let xOffset = +(state[s + X_OFFSET] as number);
    let yOffset = +(state[s + Y_OFFSET] as number);

    if (x) {
        const qx = +(q[QX] as number);
        const bx = +(world[w + 4] as number);
        const u = (+(state[s + UX] as number) - bx) * i;

        xOffset += u > qx ? qx : u < -qx ? -qx : u;
        state[s + UX] = bx;
    }
    if (y) {
        const qy = +(q[QY] as number);
        const by = +(world[w + 5] as number);
        const u = (+(state[s + UY] as number) - by) * i;

        yOffset += u > qy ? qy : u < -qy ? -qy : u;
        state[s + UY] = by;
    }
    if (a >= t) {
        // biome-ignore lint/style/useExponentiationOperator: the official code calls Math.pow
        const d = Math.pow(+(state[s + DAMPING] as number), 60 * t);
        const m = +(state[s + MASS_INVERSE] as number) * t;
        const e = +(state[s + STRENGTH] as number);
        const f = rig.model.referenceScale;
        const wind = +(state[s + WIND] as number) * f * pose.scaleX;
        const g = +(state[s + GRAVITY] as number) * f * pose.scaleY;
        let xVelocity = +(state[s + X_VELOCITY] as number);
        let yVelocity = +(state[s + Y_VELOCITY] as number);

        do {
            if (x) {
                xVelocity += (wind - xOffset * e) * m;
                xOffset += xVelocity * t;
                xVelocity *= d;
            }
            if (y) {
                yVelocity -= (g + yOffset * e) * m;
                yOffset += yVelocity * t;
                yVelocity *= d;
            }
            a -= t;
        } while (a >= t);
        state[s + X_VELOCITY] = xVelocity;
        state[s + Y_VELOCITY] = yVelocity;
        q[DAMP] = d;
    }
    state[s + X_OFFSET] = xOffset;
    state[s + Y_OFFSET] = yOffset;
    q[LEFT] = a;
    if (x) world[w + 4] = +(world[w + 4] as number) + xOffset * mix * +(data[k + PHYSICS_X] as number);
    if (y) world[w + 5] = +(world[w + 5] as number) + yOffset * mix * +(data[k + PHYSICS_Y] as number);
}

/**
 * The start of the part of the official update that turns and stretches the bone: the rotation
 * and the scale offset follow the movement of the bone with inertia. Writes `ANGLE`, `COS`, `SIN`
 * and `TURN`.
 */
function follow(solver: Solver, s: number, k: number, w: number, turn: boolean, stretch: boolean): void {
    const { pose, physics: state, rig } = solver;
    const data = rig.plan.physicsData;
    const world = pose.world;
    const i = +(state[s + INERTIA] as number);
    const qx = +(q[QX] as number);
    const qy = +(q[QY] as number);
    const ba = +(world[w] as number);
    const bc = +(world[w + 2] as number);
    const ca = Math.atan2(bc, ba);
    let c = 0;
    let sin = 0;
    let mr = 0;
    let dx = +(state[s + CX] as number) - +(world[w + 4] as number);
    let dy = +(state[s + CY] as number) - +(world[w + 5] as number);

    if (dx > qx) dx = qx;
    else if (dx < -qx) dx = -qx;
    if (dy > qy) dy = qy;
    else if (dy < -qy) dy = -qy;
    if (turn) {
        mr =
            (+(data[k + PHYSICS_ROTATE] as number) + +(data[k + PHYSICS_SHEAR_X] as number)) *
            +(state[s + MIX] as number);
        let rotateOffset = +(state[s + ROTATE_OFFSET] as number);
        const r = Math.atan2(dy + +(state[s + TY] as number), dx + +(state[s + TX] as number)) - ca - rotateOffset * mr;

        rotateOffset += (r - Math.ceil(r * INV_PI2 - 0.5) * PI2) * i;
        state[s + ROTATE_OFFSET] = rotateOffset;
        const turned = rotateOffset * mr + ca;

        c = Math.cos(turned);
        sin = Math.sin(turned);
    } else {
        c = Math.cos(ca);
        sin = Math.sin(ca);
    }
    if (stretch) {
        // the length of the bone in the world: the official `getWorldScaleX` times its setup length
        const r = +(data[k + PHYSICS_LENGTH] as number) * Math.sqrt(ba * ba + bc * bc);

        if (r > 0) state[s + SCALE_OFFSET] = +(state[s + SCALE_OFFSET] as number) + ((dx * c + dy * sin) * i) / r;
    }
    q[ANGLE] = ca;
    q[COS] = c;
    q[SIN] = sin;
    q[TURN] = mr;
}

/**
 * The steps of the simulation that turn and stretch the bone, when at least one step of time has
 * passed. Reads what {@link follow} wrote and `DAMP`. Writes `LEFT`.
 */
function swing(solver: Solver, s: number, k: number, turn: boolean, stretch: boolean): void {
    const { physics: state, rig } = solver;
    const data = rig.plan.physicsData;
    const t = +(data[k + PHYSICS_STEP] as number);
    let a = +(state[s + REMAINING] as number);

    if (!(a >= t)) {
        q[LEFT] = a;

        return;
    }
    // biome-ignore lint/style/useExponentiationOperator: the official code calls Math.pow
    const d = +(q[DAMP] as number) === -1 ? Math.pow(+(state[s + DAMPING] as number), 60 * t) : +(q[DAMP] as number);
    const m = +(state[s + MASS_INVERSE] as number) * t;
    const e = +(state[s + STRENGTH] as number);
    const wind = +(state[s + WIND] as number);
    const g = solver.pose.yDown ? -+(state[s + GRAVITY] as number) : +(state[s + GRAVITY] as number);
    const h = +(data[k + PHYSICS_LENGTH] as number) / rig.model.referenceScale;
    const ca = +(q[ANGLE] as number);
    const mr = +(q[TURN] as number);
    let c = +(q[COS] as number);
    let sin = +(q[SIN] as number);
    let rotateOffset = +(state[s + ROTATE_OFFSET] as number);
    let rotateVelocity = +(state[s + ROTATE_VELOCITY] as number);
    let scaleOffset = +(state[s + SCALE_OFFSET] as number);
    let scaleVelocity = +(state[s + SCALE_VELOCITY] as number);

    while (true) {
        a -= t;
        if (stretch) {
            scaleVelocity += (wind * c - g * sin - scaleOffset * e) * m;
            scaleOffset += scaleVelocity * t;
            scaleVelocity *= d;
        }
        if (turn) {
            rotateVelocity -= ((wind * sin + g * c) * h + rotateOffset * e) * m;
            rotateOffset += rotateVelocity * t;
            rotateVelocity *= d;
            if (a < t) break;
            const r = rotateOffset * mr + ca;

            c = Math.cos(r);
            sin = Math.sin(r);
        } else if (a < t) break;
    }
    state[s + ROTATE_OFFSET] = rotateOffset;
    state[s + ROTATE_VELOCITY] = rotateVelocity;
    state[s + SCALE_OFFSET] = scaleOffset;
    state[s + SCALE_VELOCITY] = scaleVelocity;
    q[LEFT] = a;
}

/**
 * The official update for `Physics.update`, and for `Physics.reset` after the reset: advances the
 * simulation by the skeleton time that passed and moves the bone. The first run after a reset
 * only notes where the bone is.
 *
 * That is with `steps` below 0. With 0 or 1 it is a trial for physics-rest.ts. The time of one
 * step passes and that many steps run, on the bone as the last update of the constraint found
 * it. The state and the bone are then put back. It returns 1 when the trial left every number
 * of the state as it was, apart from the two that count time.
 *
 * The trial is a part of this function because this one is compiled early: it runs in every
 * update. A function that runs once in many updates is compiled late, and until then every
 * number it reads from an array is allocated.
 */
function simulate(solver: Solver, s: number, k: number, w: number, steps: number): number {
    const { pose, physics: state } = solver;
    const data = solver.rig.plan.physicsData;
    const world = pose.world;
    const time = pose.time;
    const trial = steps >= 0;
    let delta = Math.max(time - +(state[s + LAST_TIME] as number), 0);
    let remaining = +(state[s + REMAINING] as number) + delta;

    if (trial) {
        // a constraint without mix did not run, and does not run
        if (+(state[s + MIX] as number) === 0) return 1;
        delta = +(data[k + PHYSICS_STEP] as number);
        // a step without an end: the official update makes no step, and a trial of one step would never end
        if (!(delta < Number.POSITIVE_INFINITY)) return 0;
        remaining = steps * delta;
        for (let c = 0; c < PHYSICS_STRIDE; c++) held[c] = +(state[s + c] as number);
    }
    for (let c = 0; c < WORLD_STRIDE; c++) {
        if (trial) {
            held[PHYSICS_STRIDE + c] = +(world[w + c] as number);
            world[w + c] = +(found[c] as number);
        } else found[c] = +(world[w + c] as number);
    }
    state[s + REMAINING] = remaining;
    state[s + LAST_TIME] = time;
    if (+(state[s + RESET] as number) !== 0) {
        state[s + RESET] = 0;
        state[s + UX] = +(world[w + 4] as number);
        state[s + UY] = +(world[w + 5] as number);
    } else {
        const x = +(data[k + PHYSICS_X] as number) > 0;
        const y = +(data[k + PHYSICS_Y] as number) > 0;
        const turn = +(data[k + PHYSICS_ROTATE] as number) > 0 || +(data[k + PHYSICS_SHEAR_X] as number) > 0;
        const stretch = +(data[k + PHYSICS_SCALE_X] as number) > 0;
        const qx = +(data[k + PHYSICS_LIMIT] as number) * delta;

        q[QY] = qx * Math.abs(pose.scaleY);
        q[QX] = qx * Math.abs(pose.scaleX);
        q[DAMP] = -1;
        q[LEFT] = remaining;
        if (x || y) move(solver, s, k, w, x, y);
        if (turn || stretch) {
            follow(solver, s, k, w, turn, stretch);
            swing(solver, s, k, turn, stretch);
        }
        state[s + REMAINING] = +(q[LEFT] as number);
    }
    state[s + CX] = +(world[w + 4] as number);
    state[s + CY] = +(world[w + 5] as number);
    if (!trial) return 0;
    let same = 1;

    for (let c = 0; c < PHYSICS_STRIDE; c++) {
        const now = +(state[s + c] as number);
        const was = +(held[c] as number);

        // by bits: a zero that changes its sign is a change
        if (c < REMAINING && (now !== was || (now === 0 && 1 / now !== 1 / was))) same = 0;
        state[s + c] = was;
    }
    for (let c = 0; c < WORLD_STRIDE; c++) world[w + c] = +(held[PHYSICS_STRIDE + c] as number);

    return same;
}

/**
 * A trial of the constraint that ran last in the mode `update`. `steps` is 0 or 1. True when
 * the time of one step and that many steps of the simulation leave its state as it is. The
 * state and the bone stay as they are.
 *
 * @example
 * const rests = tryPhysics(solver, constraint, 0) && tryPhysics(solver, constraint, 1);
 */
export function tryPhysics(solver: Solver, constraint: LegacyConstraint, steps: number): boolean {
    const at = constraint.physics;

    return (
        simulate(solver, at * PHYSICS_STRIDE, at * PHYSICS_DATA_STRIDE, constraint.targetBone * WORLD_STRIDE, steps) ===
        1
    );
}

/** Turns the y axis of a bone by the angle whose sine and cosine are given at `SIN` and `COS`. */
function turnY(world: Float64Array, w: number): void {
    const c = +(q[COS] as number);
    const sin = +(q[SIN] as number);
    const b = +(world[w + 1] as number);
    const d = +(world[w + 3] as number);

    world[w + 1] = c * b - sin * d;
    world[w + 3] = sin * b + c * d;
}

/** Turns the x axis of a bone by the angle whose sine and cosine are given at `SIN` and `COS`. */
function turnX(world: Float64Array, w: number): void {
    const c = +(q[COS] as number);
    const sin = +(q[SIN] as number);
    const a = +(world[w] as number);
    const bc = +(world[w + 2] as number);

    world[w] = c * a - sin * bc;
    world[w + 2] = sin * a + c * bc;
}

/**
 * The part of the official update that turns the bone by the rotation offset. A constraint with
 * shear turns the x axis further than the y axis.
 */
function applyRotation(solver: Solver, s: number, k: number, w: number): void {
    const { physics: state } = solver;
    const data = solver.rig.plan.physicsData;
    const world = solver.pose.world;
    const rotate = +(data[k + PHYSICS_ROTATE] as number);
    const shearX = +(data[k + PHYSICS_SHEAR_X] as number);
    let o = +(state[s + ROTATE_OFFSET] as number) * +(state[s + MIX] as number);

    if (shearX > 0) {
        let r = 0;

        if (rotate > 0) {
            r = o * rotate;
            q[SIN] = Math.sin(r);
            q[COS] = Math.cos(r);
            turnY(world, w);
        }
        r += o * shearX;
        q[SIN] = Math.sin(r);
        q[COS] = Math.cos(r);
        turnX(world, w);
    } else {
        o *= rotate;
        q[SIN] = Math.sin(o);
        q[COS] = Math.cos(o);
        turnX(world, w);
        turnY(world, w);
    }
}

/**
 * The official `PhysicsConstraint.update` in the physics mode of the solver. A constraint without
 * mix and mode `none` change nothing. The other modes write the world transform of the bone.
 *
 * The official code then computes the applied pose of the bone from that transform. Here this
 * happens only when the update order has a reader for it, which the update cache knows.
 */
export function solvePhysics(solver: Solver, constraint: LegacyConstraint): void {
    const { pose, physics: state, rig, mode } = solver;
    const data = rig.plan.physicsData;
    const world = pose.world;
    const s = constraint.physics * PHYSICS_STRIDE;
    const k = constraint.physics * PHYSICS_DATA_STRIDE;
    const bone = constraint.targetBone;
    const w = bone * WORLD_STRIDE;
    const mix = +(state[s + MIX] as number);

    if (mix === 0 || mode === PHYSICS_NONE) return;
    if (mode === PHYSICS_POSE) {
        const x = +(data[k + PHYSICS_X] as number);
        const y = +(data[k + PHYSICS_Y] as number);

        if (x > 0) world[w + 4] = +(world[w + 4] as number) + +(state[s + X_OFFSET] as number) * mix * x;
        if (y > 0) world[w + 5] = +(world[w + 5] as number) + +(state[s + Y_OFFSET] as number) * mix * y;
    } else {
        if (mode === PHYSICS_RESET) resetPhysics(pose, state, s);
        simulate(solver, s, k, w, -1);
    }
    if (+(data[k + PHYSICS_ROTATE] as number) > 0 || +(data[k + PHYSICS_SHEAR_X] as number) > 0)
        applyRotation(solver, s, k, w);
    if (+(data[k + PHYSICS_SCALE_X] as number) > 0) {
        const scale = 1 + +(state[s + SCALE_OFFSET] as number) * mix * +(data[k + PHYSICS_SCALE_X] as number);

        world[w] = +(world[w] as number) * scale;
        world[w + 2] = +(world[w + 2] as number) * scale;
    }
    if (mode !== PHYSICS_POSE) {
        const length = +(data[k + PHYSICS_LENGTH] as number);

        state[s + TX] = length * +(world[w] as number);
        state[s + TY] = length * +(world[w + 2] as number);
    }
    if (solver.cache.appliedRead[constraint.index] === 1) {
        updateAppliedTransform(pose, solver.applied, rig.model.bones.parents, bone, rig.v41);
    }
}
