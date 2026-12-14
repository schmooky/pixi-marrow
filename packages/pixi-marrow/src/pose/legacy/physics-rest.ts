import {
    type LegacyConstraint,
    PHYSICS_DATA_STRIDE,
    PHYSICS_ROTATE,
    PHYSICS_SCALE_X,
    PHYSICS_SHEAR_X,
    PHYSICS_STEP,
    PHYSICS_X,
    PHYSICS_Y,
} from './constraints';
import { tryPhysics } from './physics';
import {
    LAST_TIME,
    MIX,
    PHYSICS_NONE,
    PHYSICS_POSE,
    PHYSICS_RESET,
    PHYSICS_STRIDE,
    PHYSICS_UPDATE,
    REMAINING,
} from './physics-state';
import type { Solver } from './solver';

/*
 * A physics constraint at rest. The official update of a constraint does two things to its state
 * when the bone did not move: the offsets follow the bone, which adds nothing, and the simulation
 * makes steps. When neither changes a bit of the state, no number of steps will: a step is a
 * function of the state and of values that stay. Then the update can be left out, for any time
 * that passed, and only the two numbers that count time go on.
 *
 * Whether a step changes the state is not guessed from the last update, which may have made
 * none, or two that cancel. `physicsStays` makes two trials with the code of the update itself,
 * on the state as it is: one in which the offsets follow the bone and no step runs, and one with
 * one step. The comparisons are by bits.
 */

/**
 * True when a physics constraint is at rest after its run in this pass. Then the next update
 * leaves its state and its bone as they are, whatever time passes, as long as nothing the
 * constraint reads changes. Only the mode `update` moves with time.
 */
export function physicsStays(solver: Solver, constraint: LegacyConstraint): boolean {
    return solver.mode !== PHYSICS_UPDATE || (tryPhysics(solver, constraint, 0) && tryPhysics(solver, constraint, 1));
}

/**
 * What the official update does to a physics constraint at rest: nothing but counting the time.
 * The skeleton time of the update becomes the last time, and the time that passed is used up in
 * whole steps.
 */
export function restPhysics(solver: Solver, constraint: LegacyConstraint): void {
    const { pose, physics: state, rig } = solver;
    const data = rig.plan.physicsData;
    const s = constraint.physics * PHYSICS_STRIDE;
    const k = constraint.physics * PHYSICS_DATA_STRIDE;
    const time = pose.time;

    if (+(state[s + MIX] as number) === 0 || solver.mode === PHYSICS_NONE || solver.mode === PHYSICS_POSE) return;
    if (solver.mode === PHYSICS_RESET) {
        // every update of this mode starts the time again, and leaves nothing to simulate
        state[s + LAST_TIME] = time;

        return;
    }
    let a = +(state[s + REMAINING] as number) + Math.max(time - +(state[s + LAST_TIME] as number), 0);
    const t = +(data[k + PHYSICS_STEP] as number);
    // a constraint that moves nothing makes no steps
    const moves =
        +(data[k + PHYSICS_X] as number) > 0 ||
        +(data[k + PHYSICS_Y] as number) > 0 ||
        +(data[k + PHYSICS_ROTATE] as number) > 0 ||
        +(data[k + PHYSICS_SHEAR_X] as number) > 0 ||
        +(data[k + PHYSICS_SCALE_X] as number) > 0;

    if (moves && a >= t) {
        do {
            a -= t;
        } while (a >= t);
    }
    state[s + REMAINING] = a;
    state[s + LAST_TIME] = time;
}

/** Counts the time of every physics constraint in an update that computes nothing. */
export function restEveryPhysics(solver: Solver): void {
    const physics = solver.cache.groups.physics;
    const constraints = solver.rig.plan.constraints;

    for (let at = 0, n = physics.length; at < n; at++) {
        const constraint = constraints[+(physics[at] as number)];

        if (constraint !== undefined) restPhysics(solver, constraint);
    }
}
