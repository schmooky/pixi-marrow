import type { SkeletonModel } from '../model/model';
import type { PoseEngineFactory, TrackField, TrackFields } from '../pose/engine';
import type { PlayOptions, QueueOptions, StopOptions } from './options';
import { checkKeys, finite, finiteNumbers, fromZero, wrongValue } from './values';

/*
 * Play, queue and stop options, checked and turned into fields of the official track entry. A
 * wrong value throws before the engine is touched, so a call that throws changes nothing.
 */

/** The options that are numbers, each with the official field it sets. The first two take no number below 0. */
const NUMBERS: readonly (readonly [keyof PlayOptions, TrackField])[] = [
    ['mix', 'mixDuration'],
    ['speed', 'timeScale'],
    ['alpha', 'alpha'],
    ['start', 'animationStart'],
    ['end', 'animationEnd'],
    ['eventThreshold', 'eventThreshold'],
];

/** The options that are true or false, each with the official field it sets. */
const FLAGS: readonly (readonly [keyof PlayOptions, TrackField])[] = [
    ['reverse', 'reverse'],
    ['shortestRotation', 'shortestRotation'],
];

const PLAY_OPTIONS: readonly string[] = [
    'track',
    'loop',
    ...NUMBERS.map(([option]) => option),
    ...FLAGS.map(([option]) => option),
    'additive',
    'entry',
];
const QUEUE_OPTIONS: readonly string[] = [...PLAY_OPTIONS, 'delay'];

/** What play or queue options ask of the engine. */
export interface PlayPlan {
    /** The index of the track. */
    track: number;
    loop: boolean;
    /** The official `delay` of `addAnimation`. 0 for `play`. */
    delay: number;
    /** The fields of the track entry that the named options set, or undefined when they set none. */
    fields: TrackFields | undefined;
    /** The fields of the option `entry`, which are set last, or undefined. */
    extra: TrackFields | undefined;
}

/**
 * The duration of an animation of a skeleton, in seconds, or 0 for an index it has not, such as
 * the empty animation.
 *
 * @example
 * const seconds = animationDuration(asset.model, 0);
 */
export function animationDuration(model: SkeletonModel, animation: number): number {
    return model.animations[animation]?.duration ?? 0;
}

/** What the checks of play and queue options read of an asset. */
export interface PlanSource {
    readonly model: SkeletonModel;
    readonly createEngine: PoseEngineFactory;
}

/**
 * For each asset, the check of the `entry` option, made at the first use of that option. An
 * engine knows the fields of its Spine version, and it checks them all before it writes one. So
 * an engine that plays nothing takes the fields first, on an entry of its own.
 */
const CHECKS = new WeakMap<PlanSource, (fields: TrackFields) => void>();

/** Throws what `Track.configure` throws for these fields, and changes no track. */
function checkEntry(source: PlanSource, fields: TrackFields): void {
    let check = CHECKS.get(source);

    if (check === undefined) {
        const engine = source.createEngine();
        const entry = engine.setEmptyAnimation(0, 0);

        check = (given) => engine.configure(entry, given);
        CHECKS.set(source, check);
    }
    finiteNumbers(fields);
    check(fields);
}

/**
 * Sets what play or queue options ask on a new entry: the named options, then the fields of
 * `entry`. {@link planPlay} checked them all, so nothing throws here.
 *
 * @example
 * applyPlan(handle, planPlay(options, 'play', asset));
 */
export function applyPlan(handle: { configure(fields: TrackFields): void }, plan: PlayPlan): void {
    if (plan.fields !== undefined) handle.configure(plan.fields);
    if (plan.extra !== undefined) handle.configure(plan.extra);
}

/**
 * Times a queued entry with the `mix` option. The engine timed the entry with the mix it knew,
 * and the official `setMixDuration` with a delay times it again.
 *
 * @param before The entry the track held last, or undefined for an empty track.
 * @param early True for a Spine 4.1 skeleton, whose runtime lets the delay go below 0.
 *
 * @example
 * timeQueued(plan, book.last(plan.track), options.mix, model.version === '4.1');
 */
export function timeQueued(
    plan: PlayPlan,
    before: { trackComplete(): number } | undefined,
    mix: number | undefined,
    early: boolean,
): void {
    const { fields, delay } = plan;

    if (fields === undefined || mix === undefined || before === undefined || delay > 0) return;
    // each version adds in the order of its official runtime, so the sum has the official bits
    fields.delay = early ? delay + (before.trackComplete() - mix) : Math.max(delay + before.trackComplete() - mix, 0);
}

function flag(option: string, value: unknown): boolean {
    if (typeof value !== 'boolean') throw wrongValue(option, value, 'true or false');

    return value;
}

function trackIndex(value: unknown): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
        throw wrongValue('track', value, 'a whole number from 0');
    }

    return value;
}

/** The fields the named options set. `additive` is the add blend before 4.3 and a flag of its own in 4.3. */
function namedFields(options: PlayOptions, version: string): TrackFields | undefined {
    const fields: TrackFields = {};
    let count = 0;

    for (const [at, [option, field]] of NUMBERS.entries()) {
        if (options[option] === undefined) continue;
        // a mix lasts no time below 0, and a track does not play backward
        fields[field] = (at < 2 ? fromZero : finite)(option, options[option]);
        count++;
    }
    for (const [option, field] of FLAGS) {
        if (options[option] === undefined) continue;
        fields[field] = flag(option, options[option]);
        count++;
    }
    if (options.additive !== undefined) {
        const additive = flag('additive', options.additive);

        if (version === '4.3') fields.additive = additive;
        else fields.mixBlend = additive ? 'add' : 'replace';
        count++;
    }

    return count > 0 ? fields : undefined;
}

/**
 * Checks play or queue options and turns them into what the engine takes. Throws a
 * `MarrowError` for a key that is no option and for a value of the wrong type. A field of
 * `entry` that the track entry of the skeleton does not take throws too.
 *
 * @param source The asset of the skeleton. Its Spine version decides how `additive` is set.
 *
 * @example
 * const plan = planPlay({ loop: true, mix: 0.2, additive: true }, 'play', asset);
 * console.log(plan.track, plan.fields); // 0 { mixDuration: 0.2, mixBlend: 'add' }
 */
export function planPlay(options: QueueOptions, method: 'play' | 'queue', source: PlanSource): PlayPlan {
    checkKeys(options, method, method === 'play' ? PLAY_OPTIONS : QUEUE_OPTIONS);
    const { entry } = options;
    const plan = {
        track: options.track === undefined ? 0 : trackIndex(options.track),
        loop: options.loop === undefined ? false : flag('loop', options.loop),
        delay: options.delay === undefined ? 0 : finite('delay', options.delay),
        fields: namedFields(options, source.model.version),
        extra: entry,
    };

    if (entry !== undefined) {
        if (typeof entry !== 'object' || entry === null) {
            throw wrongValue('entry', entry, 'an object with fields of the official TrackEntry');
        }
        checkEntry(source, entry);
    }

    return plan;
}

/**
 * Checks stop options. Throws a `MarrowError` for a key that is no option, for a `track` that is
 * no whole number from 0, and for a `mix` that is no finite number from 0.
 *
 * @returns The track to stop, or undefined for every track, and the seconds to mix out.
 *
 * @example
 * const { track, mix } = planStop({ track: 1, mix: 0.2 });
 */
export function planStop(options: StopOptions): { track: number | undefined; mix: number } {
    checkKeys(options, 'stop', ['track', 'mix']);
    const { track, mix } = options;

    return {
        track: track === undefined ? track : trackIndex(track),
        mix: mix === undefined ? 0 : fromZero('mix', mix),
    };
}
