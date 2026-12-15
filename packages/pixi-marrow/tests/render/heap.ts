/*
 * Measures whether a function allocates once it is warm. Shared by the tests of the view and of
 * the triangulator.
 */

/** Calls per measured window. One small object per call would grow the heap by 8 kB a window. */
export const WINDOW = 500;
/** What a window may grow the heap by: the measurement itself allocates a little. */
const QUIET = 2048;

/**
 * Runs windows of `run` calls until three in a row leave the heap as it was, and returns how many
 * windows that took. Returns -1 when the heap never settles: then every call allocates.
 *
 * The first windows are the warm-up. The JavaScript engine compiles a function in steps, and only
 * the last step stops allocating: Pixi's event emitter, which every buffer upload goes through,
 * allocates its arguments until it was called about 16,000 times.
 *
 * Each window starts after a full collection where the test runner exposes `gc`, as the config
 * of this package does. A window then starts with an empty young generation, so a collection
 * inside it means the run allocated. Without that, a slow runner under coverage can make a
 * collection in nearly every window and never see three quiet ones, though nothing allocates.
 * So on CI, where `process.env.CI` is set, a missing `gc` is an error and not a quiet fallback.
 */
export function settle(run: (i: number) => void, limit = 150): number {
    let quiet = 0;

    const collect: unknown = Reflect.get(globalThis, 'gc');

    if (typeof collect !== 'function' && process.env.CI) {
        throw new Error(
            'settle: gc() is not exposed, so a collection a busy runner makes can spoil a window. ' +
                'Run the tests with the config of the package, whose execArgv has --expose-gc.',
        );
    }

    for (let window = 0, i = 0; window < limit; window++) {
        if (typeof collect === 'function') collect();
        const before = process.memoryUsage().heapUsed;

        for (let n = 0; n < WINDOW; n++, i++) run(i);
        // a collection shrinks the heap by far more than a quiet window moves it
        quiet = Math.abs(process.memoryUsage().heapUsed - before) < QUIET ? quiet + 1 : 0;
        if (quiet === 3) return window + 1;
    }

    return -1;
}

/**
 * Keeps V8 from optimizing `settle` itself. An optimized `settle` inlines `run`, and it decides on
 * its own which callees of `run` it inlines too. A callee that it calls out of line returns a
 * double as an object, so the windows of that code never get quiet. Which code V8 makes first
 * depends on the load of the machine: a busy runner gets the noisy one now and then. An
 * unoptimized `settle` calls `run` as a function of its own. So the windows measure `run` as V8
 * optimizes it alone, which is the code that a game calls. The config of this package allows the
 * intrinsic with `--allow-natives-syntax`. On CI a missing intrinsic is an error, as `gc` is.
 */
function neverOptimize(target: (...args: never[]) => unknown): void {
    let intrinsic: (target: unknown) => void;

    try {
        intrinsic = new Function('target', '%NeverOptimizeFunction(target);') as (target: unknown) => void;
    } catch {
        if (process.env.CI) {
            throw new Error(
                'settle: V8 intrinsics are not allowed, so an optimized settle can measure code that a game never runs. ' +
                    'Run the tests with the config of the package, whose execArgv has --allow-natives-syntax.',
            );
        }

        return;
    }
    intrinsic(target);
}

neverOptimize(settle);

/** A V8 intrinsic as a function, or undefined where the runner does not allow them. On CI that is an error. */
function intrinsic(body: string): ((target: unknown) => number) | undefined {
    try {
        return new Function('target', body) as (target: unknown) => number;
    } catch {
        if (process.env.CI)
            throw new Error('heap: V8 intrinsics are not allowed. Run the tests with the config of the package.');

        return undefined;
    }
}

const prepare = intrinsic('%PrepareFunctionForOptimization(target);');
const optimizeNext = intrinsic('%OptimizeFunctionOnNextCall(target);');
const status = intrinsic('return %GetOptimizationStatus(target);');

/**
 * Compiles `run` with the optimizing compiler at once, from the feedback it has. V8 otherwise
 * compiles it when it is hot, on a thread of its own. A busy machine can leave the run for long in
 * a tier that calls small functions out of line, and a double that crosses a call is an object.
 * A run that a test calls in a loop is the hot code of a game, so this measures the code that a
 * game runs.
 *
 * @example
 * optimizeNow((i) => read(i));
 */
export function optimizeNow(run: (i: number) => void): void {
    prepare?.(run);
    run(0);
    optimizeNext?.(run);
    run(1);
}

/**
 * The bits of V8 that say how a function runs, for the message of a test that fails. Bit 4 says
 * that it is optimized, bit 5 that Maglev made it, bit 6 that TurboFan made it and bit 7 that it
 * is interpreted.
 *
 * @example
 * expect(quiet, `V8 status ${optimizationStatus(run)}`).toBe(true);
 */
export function optimizationStatus(run: (i: number) => void): string {
    return status === undefined ? 'unknown' : `0b${status(run).toString(2)}`;
}
