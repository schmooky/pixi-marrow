import { LONG_KEYS, searchLong } from '../shared/search';

/** The curve type of a key that interpolates in a straight line. */
export const CURVE_LINEAR = 0;
/** The curve type of a key that holds its value. */
export const CURVE_STEPPED = 1;
/** Curve types from this number on are Bezier: the type minus this number is the index of the samples. */
export const CURVE_BEZIER = 2;
/** Floats one Bezier curve takes in a `curves` array. */
export const CURVE_BEZIER_SIZE = 18;
const LINEAR = CURVE_LINEAR;
const STEPPED = CURVE_STEPPED;
const BEZIER = CURVE_BEZIER;
const BEZIER_SIZE = CURVE_BEZIER_SIZE;

/*
 * Reading numbers in this engine: `+(array[index] as number)`.
 *
 * The unary plus turns the `undefined` of a read outside the array into NaN. The official runtime
 * computes with `undefined` there, and arithmetic and comparisons treat it as NaN, so both give
 * the same results. The read is written out instead of put into a helper function: a call that
 * returns a number with a fraction allocates unless V8 inlines it.
 *
 * For the same reason no function that an update runs takes or returns a time or an alpha. Those
 * numbers go through `SHARED`. An update must not allocate.
 */

/**
 * The numbers the functions of one update share. No call keeps them across a return, so every
 * engine uses this one array. It is longer than 64 bytes on purpose: V8 stores such an array
 * outside its heap, and compiled code reads it at a fixed address.
 */
export const SHARED: Float64Array = new Float64Array(16);
/** The official `time` of `Timeline.apply`. */
export const TIME = 0;
/** The official `lastTime` of `Timeline.apply`. Only event timelines read it. */
export const LAST_TIME = 1;
/** The official `alpha` of `Timeline.apply`. */
export const ALPHA = 2;
/** The official `getAnimationTime` of the entry that is applied. */
export const ANIMATION_TIME = 3;
/** The alpha of the held timelines of an entry that is mixed out. */
export const ALPHA_HOLD = 4;
/** The alpha of the timelines of an entry that fade out with its mix. */
export const ALPHA_MIX = 5;
/** The seconds the tracks advance by in this update, times the time scale of the player. */
export const DELTA = 6;
/** How far the mix of the entry that is applied is, from 0 to 1. */
export const MIX = 7;
/** The version the running update or command raises the pose to when it changes something: see stamps.ts. */
export const STAMP = 8;
/** 1 once the running update or command has set a stamp. */
export const STAMPED = 9;

/**
 * The index of the last key at or before the time in `SHARED`, as the official `Timeline.search`
 * finds it. `step` is the number of floats per key.
 */
export function search(frames: Float32Array, step: number): number {
    const time = +(SHARED[TIME] as number);
    const n = frames.length;

    if (n > LONG_KEYS * step) return searchLong(frames, step, SHARED, TIME);
    for (let i = step; i < n; i += step) {
        if (+(frames[i] as number) > time) return i - step;
    }

    return n - step;
}

/**
 * The official `CurveTimeline.getBezierValue`, written to `out` at `valueOffset - 1`.
 *
 * `frameIndex` is the index of the key in `frames`. `valueOffset` is the offset of the value
 * inside the key. `entries` is the number of floats per key. The index of the Bezier samples
 * is worked out here, from the curve type of the key: as an argument it would be a float.
 */
function bezierValue(
    frames: Float32Array,
    curves: Float32Array,
    frameIndex: number,
    valueOffset: number,
    entries: number,
    out: Float64Array,
): void {
    const time = +(SHARED[TIME] as number);
    const i = +(curves[frameIndex / entries] as number) + BEZIER_SIZE * (valueOffset - 1) - BEZIER;
    // the straight piece of the curve that holds `time` runs from x, y to endX, endY
    let x = +(frames[frameIndex] as number);
    let y = +(frames[frameIndex + valueOffset] as number);
    let endX = +(curves[i] as number);
    let endY = +(curves[i + 1] as number);

    if (!(endX > time)) {
        const n = i + BEZIER_SIZE;
        let ii = i + 2;

        while (ii < n && !(+(curves[ii] as number) >= time)) ii += 2;
        const last = ii < n ? ii : n;

        x = +(curves[last - 2] as number);
        y = +(curves[last - 1] as number);
        // after the last sample the piece ends at the next key
        endX = ii < n ? +(curves[ii] as number) : +(frames[frameIndex + entries] as number);
        endY = ii < n ? +(curves[ii + 1] as number) : +(frames[frameIndex + entries + valueOffset] as number);
    }
    out[valueOffset - 1] = y + ((time - x) / (endX - x)) * (endY - y);
}

/**
 * The values of a timeline at the time in `SHARED`, written to `out`. `entries` is the number of floats per
 * key: the time plus the values.
 *
 * For a timeline with one value this is the official `CurveTimeline1.getCurveValue`. Results
 * go to an array because a number returned from a call can cost an allocation.
 */
export function curveValues(frames: Float32Array, curves: Float32Array, entries: number, out: Float64Array): void {
    const time = +(SHARED[TIME] as number);
    const n = frames.length;
    // the official search, written out: this is the busiest loop of the timelines
    let i = n - entries;

    if (n > LONG_KEYS * entries) i = searchLong(frames, entries, SHARED, TIME);
    else {
        for (let ii = entries; ii < n; ii += entries) {
            if (+(frames[ii] as number) > time) {
                i = ii - entries;
                break;
            }
        }
    }
    const curveType = +(curves[i / entries] as number);

    if (curveType === LINEAR) {
        const before = +(frames[i] as number);
        const t = (time - before) / (+(frames[i + entries] as number) - before);

        for (let v = 1; v < entries; v++) {
            const value = +(frames[i + v] as number);

            out[v - 1] = value + (+(frames[i + entries + v] as number) - value) * t;
        }
    } else if (curveType === STEPPED) {
        for (let v = 1; v < entries; v++) out[v - 1] = +(frames[i + v] as number);
    } else {
        for (let v = 1; v < entries; v++) bezierValue(frames, curves, i, v, entries, out);
    }
}

/**
 * {@link curveValues} for a timeline with one value per key, written to `out[0]`. Most timelines
 * of an animation are of this kind. The general function is fast only when V8 inlines it where
 * the number of values is known, which it stops doing when the caller grows. This one does not
 * depend on that: the number of values is written into it, and so is the Bezier case.
 */
export function curveValue(frames: Float32Array, curves: Float32Array, out: Float64Array): void {
    const time = +(SHARED[TIME] as number);
    const n = frames.length;
    let i = n - 2;

    if (n > LONG_KEYS * 2) i = searchLong(frames, 2, SHARED, TIME);
    else {
        for (let ii = 2; ii < n; ii += 2) {
            if (+(frames[ii] as number) > time) {
                i = ii - 2;
                break;
            }
        }
    }
    const curveType = +(curves[i >> 1] as number);
    let value = +(frames[i + 1] as number);

    if (curveType === LINEAR) {
        const before = +(frames[i] as number);

        value += (+(frames[i + 3] as number) - value) * ((time - before) / (+(frames[i + 2] as number) - before));
    } else if (curveType !== STEPPED) {
        // the straight piece of the curve that holds `time` runs from x, y to endX, endY
        const c = curveType - BEZIER;
        const end = c + BEZIER_SIZE;
        let x = +(frames[i] as number);
        let endX = +(curves[c] as number);
        let endY = +(curves[c + 1] as number);

        if (!(endX > time)) {
            let at = c + 2;

            while (at < end && !(+(curves[at] as number) >= time)) at += 2;
            x = +(curves[(at < end ? at : end) - 2] as number);
            value = +(curves[(at < end ? at : end) - 1] as number);
            // after the last sample the piece ends at the next key
            endX = at < end ? +(curves[at] as number) : +(frames[i + 2] as number);
            endY = at < end ? +(curves[at + 1] as number) : +(frames[i + 3] as number);
        }
        value += ((time - x) / (endX - x)) * (endY - value);
    }
    out[0] = value;
}

/**
 * {@link bezierValue} for both values of a key with two values, written to `out[0]` and `out[1]`
 * in one call. `i` is the index of the key in `frames`.
 */
export function bezierPair(frames: Float32Array, curves: Float32Array, i: number, out: Float64Array): void {
    const time = +(SHARED[TIME] as number);
    const curveType = +(curves[i / 3] as number);

    for (let v = 1; v < 3; v++) {
        // the straight piece of the curve that holds `time` runs from x, y to endX, endY
        const c = curveType + BEZIER_SIZE * (v - 1) - BEZIER;
        const end = c + BEZIER_SIZE;
        let x = +(frames[i] as number);
        let y = +(frames[i + v] as number);
        let endX = +(curves[c] as number);
        let endY = +(curves[c + 1] as number);

        if (!(endX > time)) {
            let at = c + 2;

            while (at < end && !(+(curves[at] as number) >= time)) at += 2;
            x = +(curves[(at < end ? at : end) - 2] as number);
            y = +(curves[(at < end ? at : end) - 1] as number);
            // after the last sample the piece ends at the next key
            endX = at < end ? +(curves[at] as number) : +(frames[i + 3] as number);
            endY = at < end ? +(curves[at + 1] as number) : +(frames[i + 3 + v] as number);
        }
        out[v - 1] = y + ((time - x) / (endX - x)) * (endY - y);
    }
}

/**
 * The first `count` values of a timeline at the time in `SHARED`, written to `out`. This is {@link curveValues}
 * for a timeline whose keys end in values that do not interpolate, as the flags of an IK key.
 */
export function leadingCurveValues(
    frames: Float32Array,
    curves: Float32Array,
    entries: number,
    count: number,
    out: Float64Array,
): void {
    const time = +(SHARED[TIME] as number);
    const i = search(frames, entries);
    const curveType = +(curves[i / entries] as number);

    if (curveType === LINEAR) {
        const before = +(frames[i] as number);
        const t = (time - before) / (+(frames[i + entries] as number) - before);

        for (let v = 1; v <= count; v++) {
            const value = +(frames[i + v] as number);

            out[v - 1] = value + (+(frames[i + entries + v] as number) - value) * t;
        }
    } else if (curveType === STEPPED) {
        for (let v = 1; v <= count; v++) out[v - 1] = +(frames[i + v] as number);
    } else {
        for (let v = 1; v <= count; v++) bezierValue(frames, curves, i, v, entries, out);
    }
}

/**
 * The official `DeformTimeline.getCurvePercent`, written to `out[0]`: how far the time in `SHARED` is between
 * the key at `frame` and the next key, from 0 to 1.
 */
export function curvePercent(frames: Float32Array, curves: Float32Array, frame: number, out: Float64Array): void {
    const time = +(SHARED[TIME] as number);
    const curveType = +(curves[frame] as number);
    const i = curveType - BEZIER;
    const start = +(frames[frame] as number);

    if (curveType === LINEAR) {
        out[0] = (time - start) / (+(frames[frame + 1] as number) - start);
    } else if (curveType === STEPPED) {
        out[0] = 0;
    } else if (+(curves[i] as number) > time) {
        out[0] = (+(curves[i + 1] as number) * (time - start)) / (+(curves[i] as number) - start);
    } else {
        const n = i + BEZIER_SIZE;
        let ii = i + 2;

        while (ii < n && !(+(curves[ii] as number) >= time)) ii += 2;
        const last = ii < n ? ii : n;
        const x = +(curves[last - 2] as number);
        const y = +(curves[last - 1] as number);

        if (ii < n) out[0] = y + ((time - x) / (+(curves[ii] as number) - x)) * (+(curves[ii + 1] as number) - y);
        else out[0] = y + ((1 - y) * (time - x)) / (+(frames[frame + 1] as number) - x);
    }
}
