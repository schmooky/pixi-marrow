/** How many differences are listed before the comparison stops. */
const LIMIT = 25;

const isTypedArray = (value: unknown): value is ArrayLike<number> & { constructor: { name: string } } =>
    ArrayBuffer.isView(value) && !(value instanceof DataView);

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value) && !ArrayBuffer.isView(value);

const show = (value: unknown): string => {
    if (isTypedArray(value)) return `${value.constructor.name}(${value.length})`;
    if (Array.isArray(value)) return `Array(${value.length})`;
    if (isRecord(value)) return 'object';

    return JSON.stringify(value) ?? String(value);
};

/**
 * How far two numbers of 64-bit arrays may be apart and still count as equal: this share of the
 * larger of the two, and of 1 for numbers below 1. 0 while every number must be equal exactly.
 */
let tolerance = 0;

/** True for two numbers of 64-bit arrays that are as close as the tolerance asks. */
const close = (actual: number, expected: number): boolean =>
    Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(actual), Math.abs(expected));

function compareList(a: ArrayLike<unknown>, b: ArrayLike<unknown>, path: string, out: string[]): void {
    if (a.length !== b.length) {
        out.push(`${path}: length ${a.length}, expected ${b.length}`);

        return;
    }
    const near = tolerance > 0 && a instanceof Float64Array && b instanceof Float64Array;

    for (let i = 0; i < a.length && out.length < LIMIT; i++) {
        const actual = a[i];
        const expected = b[i];

        // equal values need no path. Most of a comparison is this line, so it builds no text.
        if (actual === expected || (Number.isNaN(actual) && Number.isNaN(expected))) continue;
        if (near && close(Number(actual), Number(expected))) continue;
        compare(actual, expected, `${path}[${i}]`, out);
    }
}

/**
 * True when two arrays of 64-bit numbers hold the same values. NaN equals NaN. Poses are made of
 * such arrays and are equal most of the time, and a loop that sees one kind of array is fast.
 */
function sameFloat64(a: Float64Array, b: Float64Array): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
        const actual = a[i];
        const expected = b[i];

        if (actual !== expected && !(Number.isNaN(actual) && Number.isNaN(expected))) return false;
    }

    return true;
}

function compare(actual: unknown, expected: unknown, path: string, out: string[]): void {
    if (out.length >= LIMIT) return;
    if (actual instanceof Float64Array && expected instanceof Float64Array && sameFloat64(actual, expected)) return;
    if (isTypedArray(actual) && isTypedArray(expected)) {
        if (actual.constructor.name !== expected.constructor.name) {
            out.push(`${path}: ${show(actual)}, expected ${show(expected)}`);

            return;
        }
        compareList(actual, expected, path, out);
    } else if (Array.isArray(actual) && Array.isArray(expected)) {
        compareList(actual, expected, path, out);
    } else if (isRecord(actual) && isRecord(expected)) {
        // a missing key and a key that holds undefined are the same thing
        for (const key of new Set([...Object.keys(actual), ...Object.keys(expected)])) {
            compare(actual[key], expected[key], path ? `${path}.${key}` : key, out);
        }
    } else if (!(actual === expected || (Number.isNaN(actual) && Number.isNaN(expected)))) {
        out.push(`${path}: ${show(actual)}, expected ${show(expected)}`);
    }
}

/**
 * Lists where two values differ, as `path: actual, expected ...` lines. Empty when they are equal.
 * Numbers must be exactly equal: both sides store the same source numbers in the same array types.
 *
 * With `within` above 0, two numbers of 64-bit arrays are also equal when they are no further
 * apart than that share of the larger one, and of 1 for numbers below 1. Whole numbers, flags and
 * names stay exact. That is for two runs that reach a value by different sums.
 */
export function differences(actual: unknown, expected: unknown, within = 0): string[] {
    const out: string[] = [];

    tolerance = within;
    try {
        compare(actual, expected, '', out);
    } finally {
        tolerance = 0;
    }

    return out;
}
