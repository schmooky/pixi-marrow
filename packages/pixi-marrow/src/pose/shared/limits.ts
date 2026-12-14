import { MarrowError } from '../../base/errors';
import type { SkeletonModel } from '../../model/model';

/*
 * The limits of what a pose engine takes from outside, the same in every Spine version. The
 * official cores check none of them: they loop for ever, keep NaN for good or run out of memory.
 */

/**
 * The shortest step of a physics constraint that an engine runs, in seconds. The official update
 * runs one step after the other until less than a step of time is left. A binary file holds
 * steps from 1/255 s up.
 */
const SHORTEST_STEP = 1e-6;
/** The most steps of one physics constraint in one update. An hour at 60 steps per second is 216,000. */
const MOST_STEPS = 2 ** 24;
/** The highest track index. The official list of tracks grows to the index, and every update reads all of it. */
const LAST_TRACK = 1023;

/**
 * The error for a value that an engine does not take. `what` names what it takes.
 *
 * @example
 * if (!Array.isArray(skins)) throw refuse(skins, 'a list of skin indices');
 */
export function refuse(value: unknown, what: string): MarrowError {
    return new MarrowError('invalid-option', `${String(value)} is not ${what}.`, { fix: `Pass ${what}.` });
}

/**
 * True for a step with which the official update of a physics constraint ends: not 0, not
 * negative, not NaN and not shorter than a microsecond. An endless step ends it too: no step runs.
 *
 * @example
 * if (!stepRuns(data.step)) throw constraintError('physics', data.name, 'has a step that never ends an update.');
 */
export function stepRuns(step: number): boolean {
    return step >= SHORTEST_STEP;
}

/**
 * The most seconds one update of a model may take: 16,777,216 steps of its shortest physics
 * step, which is 77 hours at 60 steps per second. Infinity for a model without physics steps.
 *
 * @example
 * const longest = longestUpdate(model);
 */
export function longestUpdate(model: SkeletonModel): number {
    let step = Number.POSITIVE_INFINITY;

    for (const data of model.constraints) if (data.type === 'physics' && data.step < step) step = data.step;

    return step * MOST_STEPS;
}

/**
 * Returns `value`. Throws a `MarrowError` unless it is a number that is not NaN, not infinite
 * and not above `most`.
 *
 * @example
 * player.timeScale = finite(value);
 */
export function finite(value: number, most: number = Number.MAX_VALUE): number {
    // above `most`, the physics of an update run more steps than end in a sensible time
    if (!Number.isFinite(value) || value > most) throw refuse(value, `a finite number up to ${most}`);

    return value;
}

/**
 * Returns `track`. Throws a `MarrowError` unless it is a whole number from 0 to 1023.
 *
 * @example
 * setAnimation(player, checkTrack(track), clip, loop);
 */
export function checkTrack(track: number): number {
    if (!Number.isInteger(track) || track < 0 || track > LAST_TRACK) {
        throw refuse(track, `a track index from 0 to ${LAST_TRACK}`);
    }

    return track;
}
