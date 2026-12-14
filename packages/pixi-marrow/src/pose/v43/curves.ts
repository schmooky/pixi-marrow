import { LONG_KEYS, searchLong } from '../shared/search';
import { FIRST, SETUP, type Timeline43 } from './types';

const LINEAR = 0;
const STEPPED = 1;
const BEZIER = 2;
const BEZIER_SIZE = 18;

/*
 * How the code that applies timelines handles numbers.
 *
 * A typed array is read in place, as `+(array[i] as number)`. A read past the end gives NaN, which is
 * what the `undefined` of the official runtime turns into in arithmetic and in comparisons. The
 * read is not put into a helper function: a call that returns a number with a fraction allocates
 * unless V8 inlines it, and V8 does not inline a call on a path that is rarely taken.
 *
 * For the same reason no function here takes or returns a time, an alpha or a sampled value.
 * Those numbers go through `SHARED`. An update must not allocate.
 */

/**
 * The numbers the functions of one apply share. No call keeps them across a return, so every
 * engine uses this one array. It is longer than 64 bytes on purpose: V8 stores such an array
 * outside its heap, and compiled code reads it at a fixed address.
 */
export const SHARED: Float64Array = new Float64Array(16);
/** The first of the values a sampler read from a key. A key has up to seven. */
export const VALUES = 0;
/** The official `DeformTimeline.getCurvePercent` of the key a deform timeline is at. */
export const PERCENT = 7;
/** The official `time` of `Timeline.apply`. */
export const TIME = 8;
/** The official `lastTime` of `Timeline.apply`. */
export const LAST_TIME = 9;
/** The official `alpha` of `Timeline.apply`. */
export const ALPHA = 10;
/** The alpha of the timelines of an entry that fade out with its mix. */
export const ALPHA_MIX = 11;
/** The alpha of the held timelines of an entry that is mixed out. */
export const ALPHA_HOLD = 12;
/** The official `getAnimationTime` of the entry that is applied. */
export const ANIMATION_TIME = 13;
/** The seconds the tracks advance by in this update, times the time scale of the player. */
export const DELTA = 14;

/**
 * Sets the times and the alpha the timelines read: the `lastTime`, `time` and `alpha` of the
 * official `Timeline.apply`.
 */
export function setClock(lastTime: number, time: number, alpha: number): void {
    SHARED[LAST_TIME] = lastTime;
    SHARED[TIME] = time;
    SHARED[ALPHA] = alpha;
}

/**
 * The official `Timeline.search`: the index of the last key at or before the time in `SHARED`.
 *
 * @param step Floats per key.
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
 * The official `CurveTimeline.getBezierValue`: the value of one curve at the time in `SHARED`.
 * Writes it to `SHARED` at `valueOffset - 1`.
 *
 * The key before the time starts at `frameIndex` in `frames` and takes `entries` floats. The value
 * the curve is for is `valueOffset` floats into the key. The samples of the curve start at `i`
 * in `curves`.
 */
function bezierValue(
    frames: Float32Array,
    curves: Float32Array,
    entries: number,
    frameIndex: number,
    valueOffset: number,
    i: number,
): void {
    const time = +(SHARED[TIME] as number);
    const out = valueOffset - 1;
    const first = +(curves[i] as number);

    if (first > time) {
        const x = +(frames[frameIndex] as number);
        const y = +(frames[frameIndex + valueOffset] as number);

        SHARED[out] = y + ((time - x) / (first - x)) * (+(curves[i + 1] as number) - y);

        return;
    }
    const n = i + BEZIER_SIZE;

    for (i += 2; i < n; i += 2) {
        const end = +(curves[i] as number);

        if (end >= time) {
            const x = +(curves[i - 2] as number);
            const y = +(curves[i - 1] as number);

            SHARED[out] = y + ((time - x) / (end - x)) * (+(curves[i + 1] as number) - y);

            return;
        }
    }
    frameIndex += entries;
    const x = +(curves[n - 2] as number);
    const y = +(curves[n - 1] as number);

    SHARED[out] =
        y + ((time - x) / (+(frames[frameIndex] as number) - x)) * (+(frames[frameIndex + valueOffset] as number) - y);
}

/**
 * The official `CurveTimeline1.getCurveValue`: the value of a timeline with one value per key at
 * the time in `SHARED`. Writes it to `SHARED` at `VALUES`.
 */
export function curveValue(frames: Float32Array, curves: Float32Array): void {
    const time = +(SHARED[TIME] as number);
    let i = frames.length - 2;

    if (i >= LONG_KEYS * 2) i = searchLong(frames, 2, SHARED, TIME);
    else {
        for (let ii = 2; ii <= i; ii += 2) {
            if (+(frames[ii] as number) > time) {
                i = ii - 2;
                break;
            }
        }
    }
    const curveType = +(curves[i >> 1] as number);

    if (curveType === LINEAR) {
        const before = +(frames[i] as number);
        const value = +(frames[i + 1] as number);

        SHARED[VALUES] =
            value + ((time - before) / (+(frames[i + 2] as number) - before)) * (+(frames[i + 3] as number) - value);
    } else if (curveType === STEPPED) SHARED[VALUES] = +(frames[i + 1] as number);
    else bezierValue(frames, curves, 2, i, 1, curveType - BEZIER);
}

/**
 * Reads the first `count` values of a timeline at the time in `SHARED`, as the official timelines
 * with more than one value per key do. Writes them to `SHARED` from `VALUES` on. Returns where
 * the key before the time starts in `frames`.
 */
export function sampleValues(timeline: Timeline43, count: number): number {
    const { frames, curves, entries } = timeline;
    const time = +(SHARED[TIME] as number);
    const n = frames.length;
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

        for (let k = 1; k <= count; k++) {
            const value = +(frames[i + k] as number);

            SHARED[k - 1] = value + (+(frames[i + entries + k] as number) - value) * t;
        }
    } else if (curveType === STEPPED) {
        for (let k = 1; k <= count; k++) SHARED[k - 1] = +(frames[i + k] as number);
    } else {
        for (let k = 1; k <= count; k++) {
            bezierValue(frames, curves, entries, i, k, curveType + BEZIER_SIZE * (k - 1) - BEZIER);
        }
    }

    return i;
}

/**
 * What the official timelines do to `count` values before the first key. From the setup pose they
 * take the setup values. From the first pose they mix toward them by the alpha in `SHARED`.
 * Otherwise nothing changes. Returns true when a value is not what it was.
 */
export function towardSetup(
    values: Float64Array,
    setup: Float64Array,
    index: number,
    count: number,
    from: number,
): boolean {
    let changed = false;

    if (from === SETUP) {
        for (let i = index; i < index + count; i++) {
            const value = +(setup[i] as number);

            if (Object.is(value, +(values[i] as number))) continue;
            values[i] = value;
            changed = true;
        }
    } else if (from === FIRST) {
        const alpha = +(SHARED[ALPHA] as number);

        for (let i = index; i < index + count; i++) {
            const value = +(values[i] as number);
            const mixed = value + (+(setup[i] as number) - value) * alpha;

            if (Object.is(mixed, value)) continue;
            values[i] = mixed;
            changed = true;
        }
    }

    return changed;
}
