import { MarrowError } from '../../base/errors';
import { hiddenLengths } from '../shared/deform-switch';
import { ALPHA, PERCENT, SHARED, search, TIME } from './curves';
import { followerInfo, stampSlot, timelineActive } from './slots';
import { type AttachmentInfo, FIRST, type Pose43, SETUP, type Timeline43 } from './types';

const LINEAR = 0;
const STEPPED = 1;
const BEZIER = 2;
const BEZIER_SIZE = 18;

/*
 * The deform timeline. It reads its time and its alpha from `SHARED` and keeps how far the time
 * is between two keys there, for the reasons given in curves.ts.
 */

/**
 * The official `DeformTimeline.getCurvePercent`: how far the time in `SHARED` is between a key
 * and the next. Writes it to `SHARED` at `PERCENT`.
 */
function curvePercent(timeline: Timeline43, frame: number): void {
    const { frames, curves } = timeline;
    const time = +(SHARED[TIME] as number);
    const type = +(curves[frame] as number);

    if (type === LINEAR) {
        const x = +(frames[frame] as number);

        SHARED[PERCENT] = (time - x) / (+(frames[frame + 1] as number) - x);

        return;
    }
    if (type === STEPPED) {
        SHARED[PERCENT] = 0;

        return;
    }
    let i = type - BEZIER;
    const first = +(curves[i] as number);

    if (first > time) {
        const x = +(frames[frame] as number);

        SHARED[PERCENT] = (+(curves[i + 1] as number) * (time - x)) / (first - x);

        return;
    }
    const n = i + BEZIER_SIZE;

    for (i += 2; i < n; i += 2) {
        const end = +(curves[i] as number);

        if (end >= time) {
            const x = +(curves[i - 2] as number);
            const y = +(curves[i - 1] as number);

            SHARED[PERCENT] = y + ((time - x) / (end - x)) * (+(curves[i + 1] as number) - y);

            return;
        }
    }
    const x = +(curves[n - 2] as number);
    const y = +(curves[n - 1] as number);

    SHARED[PERCENT] = y + ((1 - y) * (time - x)) / (+(frames[frame + 1] as number) - x);
}

/**
 * Sets how many numbers of a slot's deform are in use and returns the array. This is the official
 * `deform.length = length`. Numbers that come into use hold NaN, as an official array holds
 * `undefined` there. Every caller that grows an empty deform writes all of it. `lengths` are those
 * of the pose, or the hidden ones of `shared/deform-switch.ts`.
 */
function resizeDeform(pose: Pose43, lengths: Int32Array, slot: number, length: number): Float64Array {
    const used = lengths[slot] ?? 0;
    let deform = pose.deform[slot];

    if (deform === undefined || deform.length < length) {
        const longer = new Float64Array(length);

        if (deform !== undefined) longer.set(deform.subarray(0, used));
        pose.deform[slot] = longer;
        deform = longer;
    }
    if (used > 0 && length > used) deform.fill(Number.NaN, used, length);
    lengths[slot] = length;

    return deform;
}

/*
 * The four ways the keyed vertices get into a deform. `v2` is null at the last key. Otherwise the
 * value of a vertex is between `v1` and `v2`, by the percent in `SHARED`.
 *
 * Each returns true when a number of the deform is not what it was. The two that replace the
 * deform first look for the first number that differs and write from there on. A deform that
 * moves differs in its first number, so the look costs it next to nothing. One that holds is
 * found to be the same, and its slot keeps its stamp.
 */

/** Adds the keyed offsets to the deform. `setup` holds the setup positions of a mesh without weights. */
function addKeyed(
    deform: Float64Array,
    v1: Float32Array,
    v2: Float32Array | null,
    setup: Float32Array | null,
    count: number,
): boolean {
    const percent = +(SHARED[PERCENT] as number);
    const alpha = +(SHARED[ALPHA] as number);
    let changed = false;

    for (let i = 0; i < count; i++) {
        const prev = +(v1[i] as number);
        const keyed = v2 === null ? prev : prev + (+(v2[i] as number) - prev) * percent;
        const current = +(deform[i] as number);
        const value = current + (setup === null ? keyed : keyed - +(setup[i] as number)) * alpha;

        if (!changed && !Object.is(value, current)) changed = true;
        deform[i] = value;
    }

    return changed;
}

/** Replaces the deform with the keyed values, at full alpha. */
function setKeyed(deform: Float64Array, v1: Float32Array, v2: Float32Array | null, count: number): boolean {
    const percent = +(SHARED[PERCENT] as number);
    let i = 0;

    if (v2 === null || percent === 0) {
        while (i < count && Object.is(+(v1[i] as number), +(deform[i] as number))) i++;
        if (i === count) return false;
        for (; i < count; i++) deform[i] = +(v1[i] as number);

        return true;
    }
    for (; i < count; i++) {
        const prev = +(v1[i] as number);

        if (!Object.is(prev + (+(v2[i] as number) - prev) * percent, +(deform[i] as number))) break;
    }
    if (i === count) return false;
    for (; i < count; i++) {
        const prev = +(v1[i] as number);

        deform[i] = prev + (+(v2[i] as number) - prev) * percent;
    }

    return true;
}

/** Mixes the keyed values in from the setup pose. */
function mixKeyedFromSetup(
    deform: Float64Array,
    v1: Float32Array,
    v2: Float32Array | null,
    setup: Float32Array | null,
    count: number,
): boolean {
    const percent = +(SHARED[PERCENT] as number);
    const alpha = +(SHARED[ALPHA] as number);
    let changed = false;

    for (let i = 0; i < count; i++) {
        const prev = +(v1[i] as number);
        const keyed = v2 === null ? prev : prev + (+(v2[i] as number) - prev) * percent;
        const base = setup === null ? 0 : +(setup[i] as number);
        const value = setup === null ? keyed * alpha : base + (keyed - base) * alpha;

        if (!changed && !Object.is(value, +(deform[i] as number))) changed = true;
        deform[i] = value;
    }

    return changed;
}

/** Mixes the keyed values in from the current deform. */
function mixKeyed(deform: Float64Array, v1: Float32Array, v2: Float32Array | null, count: number): boolean {
    const percent = +(SHARED[PERCENT] as number);
    const alpha = +(SHARED[ALPHA] as number);
    let changed = false;

    for (let i = 0; i < count; i++) {
        const prev = +(v1[i] as number);
        const keyed = v2 === null ? prev : prev + (+(v2[i] as number) - prev) * percent;
        const current = +(deform[i] as number);
        const value = current + (keyed - current) * alpha;

        if (!changed && !Object.is(value, current)) changed = true;
        deform[i] = value;
    }

    return changed;
}

/** The setup positions a deform is relative to: the vertices of a mesh without weights, else null. */
function setupVertices(pose: Pose43, slot: number, info: AttachmentInfo): Float32Array | null {
    const geometry = info.geometry;

    if (geometry === null) {
        const name = pose.rig.model.slots.names[slot];

        throw new MarrowError(
            'invalid-data',
            `A deform timeline animates the slot "${name}", whose attachment has no vertices.`,
            { fix: 'Export the skeleton again from Spine.' },
        );
    }

    return geometry.bones === null ? geometry.vertices : null;
}

/*
 * A deform timeline that stands at a key writes the vertices of that key in every update. The
 * engine notes the key a deform holds, in `Solve43.held`. While the note stands, the same key
 * again writes nothing and needs no look at the numbers. Everything else that writes a deform
 * takes the note away. An engine with sliders keeps no notes: its slots can have two poses.
 */

/** The key whose vertices the deform of a slot holds, as far as the engine knows. Null when it does not know. */
function heldKey(pose: Pose43, slot: number): Float32Array | null {
    return pose.solve.held?.[slot] ?? null;
}

/** Notes the key whose vertices the deform of a slot holds now. Null when it holds something else. */
function holdKey(pose: Pose43, slot: number, key: Float32Array | null): void {
    const { solve } = pose;

    if (solve.split !== null) return;
    if (solve.held === null) {
        if (key === null) return;
        solve.held = new Array<Float32Array | null>(pose.rig.model.slots.count).fill(null);
    }
    solve.held[slot] = key;
}

/** The official `DeformTimeline.applyBeforeFirst`: what a slot's deform does before the first key. */
function applyBeforeFirst(pose: Pose43, lengths: Int32Array, timeline: Timeline43, slot: number, from: number): void {
    const info = followerInfo(pose, slot, timeline);

    if (info === null) return;
    const alpha = +(SHARED[ALPHA] as number);

    holdKey(pose, slot, null);
    // an empty deform counts as the setup pose
    if (lengths[slot] === 0 || from === SETUP || (from === FIRST && alpha === 1)) {
        if (lengths[slot] !== 0) stampSlot(pose, slot);
        lengths[slot] = 0;

        return;
    }
    if (from !== FIRST) return;
    const count = timeline.vertices[0]?.length ?? 0;
    const deform = resizeDeform(pose, lengths, slot, count);
    const setup = setupVertices(pose, slot, info);

    stampSlot(pose, slot);

    if (setup === null) {
        const keep = 1 - alpha;

        for (let i = 0; i < count; i++) deform[i] = +(deform[i] as number) * keep;
    } else {
        for (let i = 0; i < count; i++) {
            const current = +(deform[i] as number);

            deform[i] = current + (+(setup[i] as number) - current) * alpha;
        }
    }
}

/** The official `DeformTimeline.applyToSlot`: writes the keyed vertices into the deform of one slot. */
function applyToSlot(
    pose: Pose43,
    lengths: Int32Array,
    timeline: Timeline43,
    slot: number,
    v1: Float32Array,
    v2: Float32Array | null,
    from: number,
    add: boolean,
): void {
    const info = followerInfo(pose, slot, timeline);

    if (info === null) return;
    // an empty deform counts as the setup pose
    const fromSetup = from === SETUP || lengths[slot] === 0;
    const count = timeline.vertices[0]?.length ?? 0;
    const setup = setupVertices(pose, slot, info);
    const replaces = !(add && !fromSetup) && +(SHARED[ALPHA] as number) === 1;
    // the deform becomes the vertices of one key, as they are
    const key = replaces && (v2 === null || +(SHARED[PERCENT] as number) === 0) ? v1 : null;

    if (key !== null && heldKey(pose, slot) === key && lengths[slot] === count) return;
    // a deform of another length is another deform, whatever its numbers are
    let changed = lengths[slot] !== count;
    const deform = resizeDeform(pose, lengths, slot, count);

    if (replaces) changed = setKeyed(deform, v1, v2, count) || changed;
    else if (add && !fromSetup) changed = addKeyed(deform, v1, v2, setup, count) || changed;
    else if (fromSetup) changed = mixKeyedFromSetup(deform, v1, v2, setup, count) || changed;
    else changed = mixKeyed(deform, v1, v2, count) || changed;
    holdKey(pose, slot, key);
    if (changed) stampSlot(pose, slot);
}

/**
 * The official deform timeline: the vertices of an attachment, in every slot that follows it.
 * `lengths` are the deform lengths of the pose, or the hidden ones while `PoseEngine.deform` is off.
 */
export function applyDeform(pose: Pose43, lengths: Int32Array, timeline: Timeline43, from: number, add: boolean): void {
    const { frames, target, slots, vertices } = timeline;

    if (!timelineActive(pose, target, timeline, slots)) return;
    if (+(SHARED[TIME] as number) < +(frames[0] as number)) {
        applyBeforeFirst(pose, lengths, timeline, target, from);
        for (let i = 0; i < slots.length; i++) applyBeforeFirst(pose, lengths, timeline, slots[i] ?? -1, from);

        return;
    }
    let frame = frames.length - 1;
    let v2: Float32Array | null = null;

    SHARED[PERCENT] = 0;
    if (!(+(SHARED[TIME] as number) >= +(frames[frame] as number))) {
        frame = search(frames, 1);
        curvePercent(timeline, frame);
        v2 = vertices[frame + 1] ?? null;
    }
    const v1 = vertices[frame];

    if (v1 === undefined) return;
    applyToSlot(pose, lengths, timeline, target, v1, v2, from, add);
    for (let i = 0; i < slots.length; i++) applyToSlot(pose, lengths, timeline, slots[i] ?? -1, v1, v2, from, add);
}

/**
 * The deform timeline of an entry that mixes out while `PoseEngine.deform` is off. It writes the
 * hidden deforms, as `shared/deform-switch.ts` explains.
 */
export function applyHiddenDeform(pose: Pose43, timeline: Timeline43, from: number, add: boolean): void {
    const hidden = hiddenLengths(pose.deformLengths);

    if (hidden !== undefined) applyDeform(pose, hidden, timeline, from, add);
}
