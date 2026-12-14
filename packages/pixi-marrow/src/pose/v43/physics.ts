import { WORLD_STRIDE } from '../state';
import { modifyWorld } from './bone-pose';
import { PI2 } from './math';
import {
    PHYSICS_DAMPING,
    PHYSICS_GRAVITY,
    PHYSICS_INERTIA,
    PHYSICS_MASS_INVERSE,
    PHYSICS_MIX,
    PHYSICS_NONE,
    PHYSICS_POSE,
    PHYSICS_RESET,
    PHYSICS_STATE,
    PHYSICS_STRENGTH,
    PHYSICS_WIND,
    type PhysicsPlan,
} from './solver-types';
import type { Pose43 } from './types';

/*
 * The official `PhysicsConstraint`. What it keeps between updates is in `Solve43.physics`, at
 * `state` of its plan, in the order below. The arithmetic is in the order of the official code.
 *
 * Typed arrays are read in place, for the reasons given in solve.ts. The numbers of one update
 * that the functions here share go through `W`.
 */

/** The official `_reset`: 1 until the constraint has seen where its bone is. */
const FRESH = 0;
export const UX = 1;
export const UY = 2;
export const CX = 3;
export const CY = 4;
const TX = 5;
const TY = 6;
const X_OFFSET = 7;
const X_LAG = 8;
const X_VELOCITY = 9;
const Y_OFFSET = 10;
const Y_LAG = 11;
const Y_VELOCITY = 12;
const ROTATE_OFFSET = 13;
const ROTATE_LAG = 14;
const ROTATE_VELOCITY = 15;
const SCALE_OFFSET = 16;
const SCALE_LAG = 17;
const SCALE_VELOCITY = 18;
/** Where the official `remaining` of a physics constraint is among its numbers: the time no step has used yet. */
export const PHYSICS_REMAINING = 19;
/** Where the official `lastTime` of a physics constraint is among its numbers. */
export const PHYSICS_LAST_TIME = 20;
/**
 * Where the mix is that a physics constraint found in the applied pose when its turn came in the
 * last update. A slider that comes after it can write another mix into the applied pose.
 */
export const PHYSICS_RAN = 21;
const REMAINING = PHYSICS_REMAINING;
const LAST_TIME = PHYSICS_LAST_TIME;

/** The official `MathUtils.invPI2`. */
const INV_PI2: number = 1 / PI2;
const SCALE_Y_UNIFORM = 1;
const SCALE_Y_VOLUME = 2;

/** The numbers of one update that the functions here share. No call keeps them across a return. */
const W = new Float64Array(9);
/** The official `mix` of the applied pose. */
const MIX = 0;
/** The official `z`: how far the bone lags behind the last step. */
const Z = 1;
/** The official `aa`: the seconds that were left over before this update. */
const AA = 2;
/** The official `a`: the seconds that are left over after the steps of this update. */
const A = 3;
/** The official `d`, `m` and `e`: the damping, the mass and the strength of one step. `d` is -1 until they are set. */
const D = 4;
const M = 5;
const E = 6;
/** The official `qx` and `qy`: how far the bone may move in this update. */
const QX = 7;
const QY = 8;

/** The state of the physics constraints of a new engine: nothing has moved, and no bone was seen yet. */
export function createPhysicsState(plans: readonly PhysicsPlan[]): Float64Array {
    const state = new Float64Array(plans.length * PHYSICS_STATE);

    for (const plan of plans) state[plan.state + FRESH] = 1;

    return state;
}

/** The official `PhysicsConstraint.reset`: forgets what earlier movement did to the constraint. */
export function resetPhysics(pose: Pose43, plan: PhysicsPlan): void {
    const s = pose.solve.physics;
    const o = plan.state;

    s[o + REMAINING] = 0;
    s[o + LAST_TIME] = pose.state.time;
    s[o + FRESH] = 1;
    s.fill(0, o + X_OFFSET, o + REMAINING);
}

/** Sets the damping, the mass and the strength of one step from the applied pose, as the official code does once per update. */
function setStep(applied: Float64Array, plan: PhysicsPlan): void {
    const { at } = plan;
    const t = plan.step;

    W[D] = (+(applied[at + PHYSICS_DAMPING] as number)) ** (60 * t);
    W[M] = t * +(applied[at + PHYSICS_MASS_INVERSE] as number);
    W[E] = +(applied[at + PHYSICS_STRENGTH] as number);
}

/**
 * The translation part of the official update: the bone lags behind where it was, then springs
 * back in steps of `t` seconds. `x` and `y` say which axes the constraint moves.
 */
function translate(pose: Pose43, plan: PhysicsPlan, x: boolean, y: boolean): void {
    const { state } = pose;
    const { world } = state;
    const { applied, physics: s } = pose.solve;
    const { at } = plan;
    const o = plan.state;
    const b = plan.bone * WORLD_STRIDE;
    const t = plan.step;
    const mix = +(W[MIX] as number);
    const i = +(applied[at + PHYSICS_INERTIA] as number);
    const f = pose.rig.model.referenceScale;
    const bx = +(world[b + 4] as number);
    const by = +(world[b + 5] as number);
    let a = +(s[o + REMAINING] as number);

    if (x) {
        const qx = +(W[QX] as number);
        const u = (+(s[o + UX] as number) - bx) * i;

        s[o + X_OFFSET] = +(s[o + X_OFFSET] as number) + (u > qx ? qx : u < -qx ? -qx : u);
        s[o + UX] = bx;
    }
    if (y) {
        const qy = +(W[QY] as number);
        const u = (+(s[o + UY] as number) - by) * i;

        s[o + Y_OFFSET] = +(s[o + Y_OFFSET] as number) + (u > qy ? qy : u < -qy ? -qy : u);
        s[o + UY] = by;
    }
    if (a >= t) {
        const xs = +(s[o + X_OFFSET] as number);
        const ys = +(s[o + Y_OFFSET] as number);

        setStep(applied, plan);
        const d = +(W[D] as number);
        const m = +(W[M] as number);
        const e = +(W[E] as number);
        const w = f * +(applied[at + PHYSICS_WIND] as number);
        const g = f * +(applied[at + PHYSICS_GRAVITY] as number);
        const ax = (w * state.windX + g * state.gravityX) * state.scaleX;
        const ay = (w * state.windY + g * state.gravityY) * state.scaleY;
        let xOffset = xs;
        let xVelocity = +(s[o + X_VELOCITY] as number);
        let yOffset = ys;
        let yVelocity = +(s[o + Y_VELOCITY] as number);

        do {
            if (x) {
                xVelocity += (ax - xOffset * e) * m;
                xOffset += xVelocity * t;
                xVelocity *= d;
            }
            if (y) {
                yVelocity -= (ay + yOffset * e) * m;
                yOffset += yVelocity * t;
                yVelocity *= d;
            }
            a -= t;
        } while (a >= t);
        s[o + X_OFFSET] = xOffset;
        s[o + X_VELOCITY] = xVelocity;
        s[o + Y_OFFSET] = yOffset;
        s[o + Y_VELOCITY] = yVelocity;
        s[o + X_LAG] = xOffset - xs;
        s[o + Y_LAG] = yOffset - ys;
    }
    const z = Math.max(0, 1 - a / t);

    W[A] = a;
    W[Z] = z;
    if (x) world[b + 4] = bx + (+(s[o + X_OFFSET] as number) - +(s[o + X_LAG] as number) * z) * mix * plan.x;
    if (y) world[b + 5] = by + (+(s[o + Y_OFFSET] as number) - +(s[o + Y_LAG] as number) * z) * mix * plan.y;
}

/**
 * The rotation and scale part of the official update: the bone swings toward where its tip was
 * and stretches along itself, then springs back in steps of `t` seconds. `turns` is the official
 * `rotateOrShearX` and `scales` the official `scaleX`.
 */
function swing(pose: Pose43, plan: PhysicsPlan, turns: boolean, scales: boolean): void {
    const { state } = pose;
    const { world } = state;
    const { applied, physics: s } = pose.solve;
    const { at } = plan;
    const o = plan.state;
    const b = plan.bone * WORLD_STRIDE;
    const t = plan.step;
    const l = +(pose.rig.model.bones.lengths[plan.bone] as number);
    const mix = +(W[MIX] as number);
    const aa = +(W[AA] as number);
    const qx = +(W[QX] as number);
    const qy = +(W[QY] as number);
    const i = +(applied[at + PHYSICS_INERTIA] as number);
    const f = pose.rig.model.referenceScale;
    const boneA = +(world[b] as number);
    const boneC = +(world[b + 2] as number);
    const ca = Math.atan2(boneC, boneA);
    let c = 0;
    let sn = 0;
    let mr = 0;
    let dx = +(s[o + CX] as number) - +(world[b + 4] as number);
    let dy = +(s[o + CY] as number) - +(world[b + 5] as number);
    let rotateOffset = +(s[o + ROTATE_OFFSET] as number);
    let scaleOffset = +(s[o + SCALE_OFFSET] as number);

    if (dx > qx) dx = qx;
    else if (dx < -qx) dx = -qx;
    if (dy > qy) dy = qy;
    else if (dy < -qy) dy = -qy;
    let a = +(s[o + REMAINING] as number);

    if (turns) {
        mr = (plan.rotate + plan.shearX) * mix;
        const z = +(s[o + ROTATE_LAG] as number) * Math.max(0, 1 - aa / t);
        let r = Math.atan2(dy + +(s[o + TY] as number), dx + +(s[o + TX] as number)) - ca - (rotateOffset - z) * mr;

        rotateOffset += (r - Math.ceil(r * INV_PI2 - 0.5) * PI2) * i;
        r = (rotateOffset - z) * mr + ca;
        c = Math.cos(r);
        sn = Math.sin(r);
        if (scales) {
            r = l * Math.sqrt(boneA * boneA + boneC * boneC);
            if (r > 0) scaleOffset += ((dx * c + dy * sn) * i) / r;
        }
    } else {
        c = Math.cos(ca);
        sn = Math.sin(ca);
        const r =
            l * Math.sqrt(boneA * boneA + boneC * boneC) - +(s[o + SCALE_LAG] as number) * Math.max(0, 1 - aa / t);

        if (r > 0) scaleOffset += ((dx * c + dy * sn) * i) / r;
    }
    if (a >= t) {
        if (W[D] === -1) setStep(applied, plan);
        const d = +(W[D] as number);
        const m = +(W[M] as number);
        const e = +(W[E] as number);
        const wind = +(applied[at + PHYSICS_WIND] as number);
        const gravity = +(applied[at + PHYSICS_GRAVITY] as number);
        const ax = wind * state.windX + gravity * state.gravityX;
        // the official Skeleton.yDir
        const ay = (wind * state.windY + gravity * state.gravityY) * (state.yDown ? -1 : 1);
        const rs = rotateOffset;
        const ss = scaleOffset;
        const h = l / f;
        let rotateVelocity = +(s[o + ROTATE_VELOCITY] as number);
        let scaleVelocity = +(s[o + SCALE_VELOCITY] as number);

        while (true) {
            a -= t;
            if (scales) {
                scaleVelocity += (ax * c - ay * sn - scaleOffset * e) * m;
                scaleOffset += scaleVelocity * t;
                scaleVelocity *= d;
            }
            if (turns) {
                rotateVelocity -= ((ax * sn + ay * c) * h + rotateOffset * e) * m;
                rotateOffset += rotateVelocity * t;
                rotateVelocity *= d;
                if (a < t) break;
                const r = rotateOffset * mr + ca;

                c = Math.cos(r);
                sn = Math.sin(r);
            } else if (a < t) break;
        }
        s[o + ROTATE_VELOCITY] = rotateVelocity;
        s[o + SCALE_VELOCITY] = scaleVelocity;
        s[o + ROTATE_LAG] = rotateOffset - rs;
        s[o + SCALE_LAG] = scaleOffset - ss;
    }
    s[o + ROTATE_OFFSET] = rotateOffset;
    s[o + SCALE_OFFSET] = scaleOffset;
    W[A] = a;
    W[Z] = Math.max(0, 1 - a / t);
}

/**
 * The official `Physics.update` case: advances the constraint by the time that passed since its
 * last update and moves the bone. Writes the official `z` to `W`.
 */
function simulate(pose: Pose43, plan: PhysicsPlan): void {
    const { state } = pose;
    const { world } = state;
    const s = pose.solve.physics;
    const o = plan.state;
    const b = plan.bone * WORLD_STRIDE;
    const delta = Math.max(state.time - +(s[o + LAST_TIME] as number), 0);
    const x = plan.x > 0;
    const y = plan.y > 0;
    const turns = plan.rotate > 0 || plan.shearX > 0;
    const scales = plan.scaleX > 0;

    W[AA] = +(s[o + REMAINING] as number);
    s[o + REMAINING] = +(s[o + REMAINING] as number) + delta;
    s[o + LAST_TIME] = state.time;
    if (s[o + FRESH] === 1) {
        s[o + FRESH] = 0;
        s[o + UX] = +(world[b + 4] as number);
        s[o + UY] = +(world[b + 5] as number);
    } else {
        const q = plan.limit * delta;

        W[A] = +(s[o + REMAINING] as number);
        W[D] = -1;
        W[QY] = q * Math.abs(state.scaleY);
        W[QX] = q * Math.abs(state.scaleX);
        if (x || y) translate(pose, plan, x, y);
        if (turns || scales) swing(pose, plan, turns, scales);
        s[o + REMAINING] = +(W[A] as number);
    }
    s[o + CX] = +(world[b + 4] as number);
    s[o + CY] = +(world[b + 5] as number);
}

/** Turns the axes of the bone by what the constraint has swung: the rotation and shear part of the official update. */
function turnBone(pose: Pose43, plan: PhysicsPlan): void {
    const { world } = pose.state;
    const s = pose.solve.physics;
    const o = plan.state;
    const b = plan.bone * WORLD_STRIDE;
    let offset =
        (+(s[o + ROTATE_OFFSET] as number) - +(s[o + ROTATE_LAG] as number) * +(W[Z] as number)) * +(W[MIX] as number);
    let sin = 0;
    let cos = 0;
    let a = 0;

    if (plan.shearX > 0) {
        let r = 0;

        if (plan.rotate > 0) {
            r = offset * plan.rotate;
            sin = Math.sin(r);
            cos = Math.cos(r);
            a = +(world[b + 1] as number);
            world[b + 1] = cos * a - sin * +(world[b + 3] as number);
            world[b + 3] = sin * a + cos * +(world[b + 3] as number);
        }
        r += offset * plan.shearX;
        sin = Math.sin(r);
        cos = Math.cos(r);
        a = +(world[b] as number);
        world[b] = cos * a - sin * +(world[b + 2] as number);
        world[b + 2] = sin * a + cos * +(world[b + 2] as number);
    } else {
        offset *= plan.rotate;
        sin = Math.sin(offset);
        cos = Math.cos(offset);
        a = +(world[b] as number);
        world[b] = cos * a - sin * +(world[b + 2] as number);
        world[b + 2] = sin * a + cos * +(world[b + 2] as number);
        a = +(world[b + 1] as number);
        world[b + 1] = cos * a - sin * +(world[b + 3] as number);
        world[b + 3] = sin * a + cos * +(world[b + 3] as number);
    }
}

/** Scales the bone along itself by what the constraint has stretched: the scale part of the official update. */
function scaleBone(pose: Pose43, plan: PhysicsPlan): void {
    const { world } = pose.state;
    const s = pose.solve.physics;
    const o = plan.state;
    const b = plan.bone * WORLD_STRIDE;
    let scale =
        1 +
        (+(s[o + SCALE_OFFSET] as number) - +(s[o + SCALE_LAG] as number) * +(W[Z] as number)) *
            +(W[MIX] as number) *
            plan.scaleX;

    world[b] = +(world[b] as number) * scale;
    world[b + 2] = +(world[b + 2] as number) * scale;
    if (plan.scaleYMode === SCALE_Y_VOLUME) {
        scale = Math.abs(scale);
        scale = scale >= 0.7 ? 1 / scale : 4 - 3.67347 * scale;
    }
    if (plan.scaleYMode === SCALE_Y_UNIFORM || plan.scaleYMode === SCALE_Y_VOLUME) {
        world[b + 1] = +(world[b + 1] as number) * scale;
        world[b + 3] = +(world[b + 3] as number) * scale;
    }
}

/** The official `Physics.pose` case: moves the bone to where the constraint is, without advancing it. */
function poseOnly(pose: Pose43, plan: PhysicsPlan): void {
    const { world } = pose.state;
    const s = pose.solve.physics;
    const o = plan.state;
    const b = plan.bone * WORLD_STRIDE;
    const mix = +(W[MIX] as number);
    const z = Math.max(0, 1 - +(s[o + REMAINING] as number) / plan.step);

    W[Z] = z;
    if (plan.x > 0) {
        world[b + 4] =
            +(world[b + 4] as number) + (+(s[o + X_OFFSET] as number) - +(s[o + X_LAG] as number) * z) * mix * plan.x;
    }
    if (plan.y > 0) {
        world[b + 5] =
            +(world[b + 5] as number) + (+(s[o + Y_OFFSET] as number) - +(s[o + Y_LAG] as number) * z) * mix * plan.y;
    }
}

/**
 * The official `PhysicsConstraint.update` from where it has marked its bone: moves, turns and
 * scales the bone in the world and advances the state of the constraint, by the mode in
 * `Solve43.physicsMode`. The constraint has a mix, which is at {@link PHYSICS_RAN}, and the mode
 * is not `none`.
 */
export function stepPhysics(pose: Pose43, plan: PhysicsPlan): void {
    const { solve } = pose;
    const mode = solve.physicsMode;

    W[MIX] = +(solve.physics[plan.state + PHYSICS_RAN] as number);
    W[Z] = 0;
    if (mode === PHYSICS_POSE) poseOnly(pose, plan);
    else {
        if (mode === PHYSICS_RESET) resetPhysics(pose, plan);
        simulate(pose, plan);
    }
    if (plan.rotate > 0 || plan.shearX > 0) turnBone(pose, plan);
    if (plan.scaleX > 0) scaleBone(pose, plan);
    if (mode !== PHYSICS_POSE) {
        const { world } = pose.state;
        const b = plan.bone * WORLD_STRIDE;
        const l = +(pose.rig.model.bones.lengths[plan.bone] as number);

        solve.physics[plan.state + TX] = l * +(world[b] as number);
        solve.physics[plan.state + TY] = l * +(world[b + 2] as number);
    }
}

/**
 * The official `PhysicsConstraint.update`: moves, turns and scales the bone of the constraint in
 * the world, by the mode in `Solve43.physicsMode`. While an update is probed for physics that
 * rest, it notes the world transform the bone had before.
 */
export function solvePhysics(pose: Pose43, plan: PhysicsPlan): void {
    const { solve } = pose;
    const ran = plan.state + PHYSICS_RAN;

    solve.physics[ran] = +(solve.applied[plan.at + PHYSICS_MIX] as number);
    if (solve.physics[ran] === 0 || solve.physicsMode === PHYSICS_NONE) return;
    modifyWorld(pose, plan.bone);
    if (solve.probing) {
        const { world } = pose.state;
        const { seen } = pose.rig.solver.scratch;
        const b = plan.bone * WORLD_STRIDE;
        const k = (plan.state / PHYSICS_STATE) * WORLD_STRIDE;

        for (let i = 0; i < WORLD_STRIDE; i++) seen[k + i] = +(world[b + i] as number);
    }
    stepPhysics(pose, plan);
}
