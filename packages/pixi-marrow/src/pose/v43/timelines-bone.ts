import { LOCAL_STRIDE } from '../state';
import { ALPHA, curveValue, SHARED, sampleValues, search, TIME, towardSetup, VALUES } from './curves';
import { CURRENT, FIRST, type Pose43, SETUP, type Timeline43 } from './types';

/*
 * The timelines that animate the local numbers of a bone. Each reads its time and its alpha from
 * `SHARED`, for the reasons given in curves.ts.
 */

/**
 * The official rotate, translateX, translateY, shearX and shearY timelines: one number of a bone,
 * relative to its setup value. This is the official `CurveTimeline1.getRelativeValue`.
 */
export function applyRelative(pose: Pose43, timeline: Timeline43, from: number, add: boolean): void {
    const { local } = pose;
    const { active } = pose.state;
    const bone = timeline.target;

    if (active[bone] !== 1) return;
    const i = bone * LOCAL_STRIDE + timeline.offset;
    const setup = +(pose.rig.model.bones.setup[i] as number);
    const frames = timeline.frames;
    const alpha = +(SHARED[ALPHA] as number);

    if (+(SHARED[TIME] as number) < +(frames[0] as number)) {
        // the official beforeFirstKey
        if (from === SETUP) local[i] = setup;
        else if (from === FIRST) {
            const current = +(local[i] as number);

            local[i] = current + (setup - current) * alpha;
        }

        return;
    }
    curveValue(frames, timeline.curves);
    const value = +(SHARED[VALUES] as number);

    if (from === SETUP) local[i] = setup + value * alpha;
    else {
        const current = +(local[i] as number);

        local[i] = current + (add ? value : value + setup - current) * alpha;
    }
}

/**
 * The mixing of the official scale timelines, for one scale of a bone. The sampled factor is read
 * from `SHARED` at `k` and the result is written to `local` at `i`.
 */
function mixScale(
    local: Float64Array,
    setups: Float64Array,
    i: number,
    k: number,
    from: number,
    add: boolean,
    out: boolean,
): void {
    const alpha = +(SHARED[ALPHA] as number);
    const setup = +(setups[i] as number);
    const value = +(SHARED[k] as number) * setup;

    if (alpha === 1 && !add) {
        local[i] = value;

        return;
    }
    let base = from === SETUP ? setup : +(local[i] as number);

    if (add) local[i] = base + (value - setup) * alpha;
    else if (out) local[i] = base + (Math.abs(value) * Math.sign(base) - base) * alpha;
    else {
        base = Math.abs(base) * Math.sign(value);
        local[i] = base + (value - base) * alpha;
    }
}

/** The official scaleX and scaleY timelines: one scale of a bone, as a factor of its setup scale. */
export function applyScale(pose: Pose43, timeline: Timeline43, from: number, add: boolean, out: boolean): void {
    const { local } = pose;
    const { active } = pose.state;

    if (active[timeline.target] !== 1) return;
    const i = timeline.target * LOCAL_STRIDE + timeline.offset;
    const setups = pose.rig.model.bones.setup;
    const frames = timeline.frames;

    if (+(SHARED[TIME] as number) < +(frames[0] as number)) {
        towardSetup(local, setups, i, 1, from);

        return;
    }
    curveValue(frames, timeline.curves);
    mixScale(local, setups, i, VALUES, from, add, out);
}

/** The official translate and shear timelines: two numbers of a bone, relative to their setup values. */
export function applyPair(pose: Pose43, timeline: Timeline43, from: number, add: boolean): void {
    const { local } = pose;
    const { active } = pose.state;

    if (active[timeline.target] !== 1) return;
    const setup = pose.rig.model.bones.setup;
    const i = timeline.target * LOCAL_STRIDE + timeline.offset;

    if (+(SHARED[TIME] as number) < +(timeline.frames[0] as number)) {
        towardSetup(local, setup, i, 2, from);

        return;
    }
    sampleValues(timeline, 2);
    const x = +(SHARED[VALUES] as number);
    const y = +(SHARED[VALUES + 1] as number);
    const alpha = +(SHARED[ALPHA] as number);

    if (from === SETUP) {
        local[i] = +(setup[i] as number) + x * alpha;
        local[i + 1] = +(setup[i + 1] as number) + y * alpha;
    } else if (add) {
        local[i] = +(local[i] as number) + x * alpha;
        local[i + 1] = +(local[i + 1] as number) + y * alpha;
    } else {
        const currentX = +(local[i] as number);
        const currentY = +(local[i + 1] as number);

        local[i] = currentX + (+(setup[i] as number) + x - currentX) * alpha;
        local[i + 1] = currentY + (+(setup[i + 1] as number) + y - currentY) * alpha;
    }
}

/** The official scale timeline: both scales of a bone, as factors of their setup scales. */
export function applyScalePair(pose: Pose43, timeline: Timeline43, from: number, add: boolean, out: boolean): void {
    const { local } = pose;
    const { active } = pose.state;

    if (active[timeline.target] !== 1) return;
    const setups = pose.rig.model.bones.setup;
    const i = timeline.target * LOCAL_STRIDE + timeline.offset;

    if (+(SHARED[TIME] as number) < +(timeline.frames[0] as number)) {
        towardSetup(local, setups, i, 2, from);

        return;
    }
    sampleValues(timeline, 2);
    mixScale(local, setups, i, VALUES, from, add, out);
    mixScale(local, setups, i + 1, VALUES + 1, from, add, out);
}

/** The official inherit timeline: how a bone inherits its parent transform. It does not interpolate. */
export function applyInherit(pose: Pose43, timeline: Timeline43, from: number, out: boolean): void {
    const { inherit } = pose;
    const { active } = pose.state;
    const bone = timeline.target;
    const frames = timeline.frames;

    if (active[bone] !== 1) return;
    if (out || +(SHARED[TIME] as number) < +(frames[0] as number)) {
        if (from !== CURRENT) inherit[bone] = pose.rig.model.bones.inherit[bone] ?? 0;

        return;
    }
    inherit[bone] = +(frames[search(frames, 2) + 1] as number);
}
