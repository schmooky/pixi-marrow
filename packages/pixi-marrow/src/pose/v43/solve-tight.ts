import { LOCAL_STRIDE, WORLD_STRIDE } from '../state';
import { updateLocalTransform } from './bone-pose';
import { DEG_RAD, NORMAL, QUARTER, START, START_COS, START_SIN } from './math';
import { solveConstraint } from './solve-step';
import { ROLE_FREE, ROLE_MULTI } from './solver-types';
import type { Pose43 } from './types';
import { updateBoneWorld } from './world';

/*
 * How two world transforms are compared here: number by number with `===`, and where a number is
 * zero, by the sign of the zero as well. That is what `Object.is` says for numbers, except that
 * a number that is no number counts as changed. `Object.is` itself is not used: until V8 has
 * optimized a function all the way, it allocates for every call with two fractional numbers, and
 * the code here runs seldom enough to stay in that state for a long time.
 *
 * `poseOther` runs seldom even where the loop that calls it runs often: once for a busy skeleton
 * in 64 updates. V8 compiles such a function late. Until then every fractional number that the
 * function reads becomes an object. So it compares the 16-bit parts of the numbers, which are
 * whole numbers. Equal parts are equal numbers, with the sign of a zero. A number that is no
 * number counts as the same there when its parts stayed.
 */

/** How many 16-bit parts the world transform of a bone has. */
const PARTS = WORLD_STRIDE * 4;
/** The parts of the world transform of one bone before it was posed again. */
const BEFORE = new Uint16Array(PARTS);

/**
 * Poses a bone without a parent, or one that does not inherit all of its parent transform, and
 * stamps it. A bone that an update can write more than once gets no stamp here. With `check` the
 * bone gets one only when its world transform came out different. Returns 1 when the bone got a
 * stamp, else 0.
 */
function poseOther(
    pose: Pose43,
    local: Float64Array,
    bone: number,
    parent: number,
    mode: number,
    check: boolean,
): number {
    const { state, solve } = pose;

    if (check) {
        const bits = solve.worldBits;
        const o = bone * PARTS;
        let same = 0;

        for (let i = 0; i < PARTS; i++) BEFORE[i] = +(bits[o + i] as number);
        updateBoneWorld(state, local, bone, parent, mode);
        while (same < PARTS && bits[o + same] === BEFORE[same]) same++;
        if (same === PARTS) return 0;
    } else updateBoneWorld(state, local, bone, parent, mode);
    if (solve.roles[bone] === ROLE_MULTI) return 0;
    state.boneStamps[bone] = solve.pending;

    return 1;
}

/**
 * Stamps every bone that an update can write more than once and whose world transform is not
 * what it was at the end of the last update. Returns how many there were.
 *
 * When `Solve43.shown` is out of date, every such bone gets a stamp, and `shown` is current again.
 */
function stampMulti(pose: Pose43): number {
    const { state, solve } = pose;
    const { world, boneStamps } = state;
    const { multiList, multiCount, shown, pending, stale } = solve;
    let stamped = 0;

    for (let k = 0; k < multiCount; k++) {
        const bone = +(multiList[k] as number);
        const o = bone * WORLD_STRIDE;
        const s = k * WORLD_STRIDE;
        let same = !stale;

        for (let i = 0; i < WORLD_STRIDE; i++) {
            const value = +(world[o + i] as number);
            const old = +(shown[s + i] as number);

            if (value === old && (value !== 0 || 1 / value === 1 / old)) continue;
            shown[s + i] = value;
            same = false;
        }
        if (same) continue;
        boneStamps[bone] = pending;
        stamped++;
    }
    solve.stale = false;

    return stamped;
}

/**
 * Runs the update cache and looks at what changes. `stamp` is the mark of this update, 0 when no
 * constraint is active. Returns how many bones got the pending version as their stamp.
 *
 * A free bone is left out while its animated pose and the world transform of its parent are what
 * they were when it was posed last. The result would be the same bits. A bone below a bone that
 * moved in this update moves with it, and gets its stamp without a look. Every other bone that is
 * posed gets its stamp only when its world transform came out different. A bone that is written
 * more than once gets it at the end, against `Solve43.shown`.
 *
 * The official `Inherit.Normal` of a bone with a parent, which nearly every bone has, is computed
 * in the loop itself. As a function of its own it is too long for V8 to inline.
 */
export function poseChanged(pose: Pose43, stamp: number): number {
    const { state, solve } = pose;
    const { cache, cacheLength, worldStamps, localStamps, inherit, roles, fresh, pending, force } = solve;
    const { world, boneStamps } = state;
    const { parents } = pose.rig.model.bones;
    // with no constraint active every active bone is in the cache once, after its parents, and reads its animated pose
    const plain = solve.solved === 0;
    const local = plain ? state.local : solve.local;
    let changed = 0;

    for (let i = 0; i < cacheLength; i++) {
        const item = +(cache[i] as number);

        if (!plain) {
            if (item < 0) {
                solveConstraint(pose, ~item);
                continue;
            }
            // the official BonePose.update: a world transform from this update stays
            if (worldStamps[item] === stamp) continue;
            // a bone that a constraint moved in the world gets its local numbers first
            if (localStamps[item] === stamp) updateLocalTransform(pose, item);
            else worldStamps[item] = stamp;
        }
        const parent = +(parents[item] as number);
        const role = +(roles[item] as number);
        const pushed = parent >= 0 && boneStamps[parent] === pending;

        // a free bone whose pose and whose parent stayed has its world transform already
        if (role === ROLE_FREE && fresh[item] === 0 && !pushed && !force) {
            // a parent that is written more than once has no stamp yet: it may have moved or not
            if (parent < 0 || roles[parent] !== ROLE_MULTI) continue;
        }
        const mode = +(inherit[item] as number);

        fresh[item] = 0;
        if (parent < 0 || mode !== NORMAL) {
            changed += poseOther(pose, local, item, parent, mode, !pushed);
            continue;
        }
        const p = parent * WORLD_STRIDE;
        const l = item * LOCAL_STRIDE;
        const o = item * WORLD_STRIDE;
        const pa = +(world[p] as number);
        const pb = +(world[p + 1] as number);
        const pc = +(world[p + 2] as number);
        const pd = +(world[p + 3] as number);
        const x = +(local[l] as number);
        const y = +(local[l + 1] as number);
        const rotation = +(local[l + 2] as number);
        const scaleX = +(local[l + 3] as number);
        const scaleY = +(local[l + 4] as number);
        const rx = (rotation + +(local[l + 5] as number)) * DEG_RAD;
        const ry = (rotation + 90 + +(local[l + 6] as number)) * DEG_RAD;
        // a bone that is not turned needs no cosine and no sine: see world.ts
        let cosX = 1;
        let sinX = rx;
        let cosY = +(START[START_COS] as number);
        let sinY = +(START[START_SIN] as number);

        if (rx !== 0) {
            cosX = Math.cos(rx);
            sinX = Math.sin(rx);
        }
        if (ry !== QUARTER) {
            cosY = Math.cos(ry);
            sinY = Math.sin(ry);
        }
        const la = cosX * scaleX;
        const lb = cosY * scaleY;
        const lc = sinX * scaleX;
        const ld = sinY * scaleY;
        const wx = pa * x + pb * y + +(world[p + 4] as number);
        const wy = pc * x + pd * y + +(world[p + 5] as number);
        const wa = pa * la + pb * lc;
        const wb = pa * lb + pb * ld;
        const wc = pc * la + pd * lc;
        const wd = pc * lb + pd * ld;

        const oa = +(world[o] as number);
        const ob = +(world[o + 1] as number);
        const oc = +(world[o + 2] as number);
        const od = +(world[o + 3] as number);
        const ox = +(world[o + 4] as number);
        const oy = +(world[o + 5] as number);

        if (
            role !== ROLE_MULTI &&
            (pushed ||
                !(
                    wx === ox &&
                    wy === oy &&
                    wa === oa &&
                    wb === ob &&
                    wc === oc &&
                    wd === od &&
                    (wx * wy * wa * wb * wc * wd !== 0 ||
                        (1 / wx === 1 / ox &&
                            1 / wy === 1 / oy &&
                            1 / wa === 1 / oa &&
                            1 / wb === 1 / ob &&
                            1 / wc === 1 / oc &&
                            1 / wd === 1 / od))
                ))
        ) {
            boneStamps[item] = pending;
            changed++;
        }
        world[o + 4] = wx;
        world[o + 5] = wy;
        world[o] = wa;
        world[o + 1] = wb;
        world[o + 2] = wc;
        world[o + 3] = wd;
    }

    return changed + stampMulti(pose);
}
