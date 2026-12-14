import type { PoseEngine, TrackEntry } from '../pose/engine';
import type { MarrowNames, StopOptions, TrackFields } from './options';
import { finiteNumbers, fromZero } from './values';

/**
 * Why a {@link Track} ended, as its `finished` promise says it.
 *
 * - `complete`: an animation that does not loop played to its end, or the track end came.
 * - `interrupted`: another animation took the track, by `play` or from the queue.
 * - `stopped`: `stop` cleared the track or mixed it out.
 * - `destroyed`: the display object was destroyed.
 */
export type TrackEnd = 'complete' | 'interrupted' | 'stopped' | 'destroyed';

/**
 * A handle on one playing or queued animation. `play` and `queue` of the display object return it.
 *
 * Once the track was disposed the handle keeps its last values, and setting them does nothing.
 */
export interface Track<N extends MarrowNames = MarrowNames> {
    /** The name of the animation. */
    readonly animation: N['animations'];
    /** The index of the track the animation is on. */
    readonly track: number;
    /** True when the animation repeats. */
    loop: boolean;
    /**
     * Multiplies how fast the animation plays. 0 holds it. A value below 0 throws a `MarrowError`:
     * the `reverse` option of `play` plays an animation backward.
     */
    speed: number;
    /** How much of the animation is applied, from 0 to 1. */
    alpha: number;
    /**
     * True when the animation adds to the pose that lower tracks gave. Set it with the `additive`
     * option of `play` and `queue`: the official runtime takes it for a new animation only.
     */
    readonly additive: boolean;
    /** Seconds the animation has played. */
    readonly time: number;
    /**
     * Resolves when an animation that does not loop has played to its end once. It also resolves
     * when the animation ends or is disposed for any reason, whichever comes first. It never
     * rejects. The value says why: see {@link TrackEnd}.
     *
     * An animation that another one replaced resolves when its mix out ends, with `interrupted`.
     * It resolves with `complete` when it plays to its end before that.
     *
     * @example
     * if ((await hero.play('win').finished) === 'complete') showTotal();
     */
    readonly finished: Promise<TrackEnd>;
    /**
     * Stops the whole track this animation is on, as `stop({ track })` of the display object
     * does: the animation that plays there, and every animation queued after it. So `stop` on
     * the handle of a queued animation also stops the one that plays. The official runtime
     * cannot take one animation out of a queue.
     *
     * Does nothing once another animation took the place of this one, and once the animation
     * was disposed.
     *
     * @example
     * const shot = hero.play('shoot', { track: 1 });
     * shot.stop({ mix: 0.2 });
     */
    stop(options?: Pick<StopOptions, 'mix'>): void;
    /**
     * Sets fields of the official `TrackEntry` by their official names, for what the properties
     * above do not cover. Does nothing once the animation was disposed.
     *
     * Throws a `MarrowError` and sets nothing for a value of the wrong type, for a number that
     * is NaN or infinite, and for a field the Spine version of the skeleton lacks. The error
     * names the fields of that version. The rules of the official runtime hold: `mixBlend` and
     * `additive` are for an animation before its first update.
     *
     * @example
     * const aim = hero.play('aim', { track: 1 });
     * aim.configure({ trackEnd: 2, eventThreshold: 0.5 });
     */
    configure(fields: TrackFields): void;
}

/** What a handle needs from the display object that made it. */
export interface TrackOwner {
    readonly engine: PoseEngine;
    stop(options?: StopOptions): void;
}

/** The name a handle for the empty animation carries. Such a handle is never handed out. */
export const EMPTY_ANIMATION = '<empty>';

/**
 * The {@link Track} of one entry of a pose engine.
 *
 * A 4.3 engine reuses its entries. So the handle lets go of its entry when the entry is disposed
 * and answers from the values it had at that moment.
 *
 * @example
 * const handle = new TrackHandle(spine, spine.engine.setAnimation(0, 2, true), 'run', 0.8);
 * handle.speed = 2;
 * await handle.finished;
 */
export class TrackHandle<N extends MarrowNames = MarrowNames> implements Track<N> {
    readonly animation: N['animations'];
    readonly track: number;
    /** True for the empty animation a stop mixes through. Its events are not emitted. */
    readonly hidden: boolean;
    /** The entry of the pose engine, or null once it was disposed. */
    entry: TrackEntry | null;
    readonly #owner: TrackOwner;
    /** The official `animationStart` of the entry, in seconds. The entry of the engine does not show it. */
    #start = 0;
    /** The official `animationEnd` of the entry, in seconds. */
    #end: number;
    /** What {@link additive} answers. The entry of the engine does not show it. */
    #adds = false;
    /** The values the entry had when it was disposed. */
    #lastLoop = false;
    #lastSpeed = 1;
    #lastAlpha = 1;
    #lastTime = 0;
    /** Why the entry will end, once an `interrupt` event said so. */
    cause: TrackEnd | undefined;
    /** Why {@link finished} resolved, once it did. */
    #ended: TrackEnd | undefined;
    #promise: Promise<TrackEnd> | null = null;
    #resolve: ((why: TrackEnd) => void) | null = null;

    /** @param duration The duration of the animation in seconds. */
    constructor(owner: TrackOwner, entry: TrackEntry, animation: N['animations'], duration: number) {
        this.#owner = owner;
        this.entry = entry;
        this.animation = animation;
        this.track = entry.trackIndex;
        this.hidden = entry.animation === -1;
        this.#end = duration;
    }

    get loop(): boolean {
        return this.entry === null ? this.#lastLoop : this.entry.loop;
    }

    set loop(value: boolean) {
        this.configure({ loop: value });
    }

    get speed(): number {
        return this.entry === null ? this.#lastSpeed : this.entry.timeScale;
    }

    set speed(value: number) {
        this.configure({ timeScale: fromZero('speed', value) });
    }

    get alpha(): number {
        return this.entry === null ? this.#lastAlpha : this.entry.alpha;
    }

    set alpha(value: number) {
        this.configure({ alpha: value });
    }

    get additive(): boolean {
        return this.#adds;
    }

    get time(): number {
        return this.entry === null ? this.#lastTime : this.entry.trackTime;
    }

    get finished(): Promise<TrackEnd> {
        if (this.#promise === null) {
            // made on first use: most handles are never awaited
            this.#promise =
                this.#ended === undefined
                    ? new Promise((resolve) => {
                          this.#resolve = resolve;
                      })
                    : Promise.resolve(this.#ended);
        }

        return this.#promise;
    }

    stop(options: Pick<StopOptions, 'mix'> = {}): void {
        // an animation that another one replaced holds the track no more
        if (this.entry !== null && this.cause === undefined) this.#owner.stop({ ...options, track: this.track });
    }

    configure(fields: TrackFields): void {
        // first, so that a setter throws for NaN whether the animation still plays or not
        finiteNumbers(fields);
        if (this.entry === null) return;
        this.#owner.engine.configure(this.entry, fields);
        // after the engine took the fields: what its entry does not show is remembered here
        const { animationStart, animationEnd, additive, mixBlend } = fields;

        if (typeof animationStart === 'number') this.#start = animationStart;
        if (typeof animationEnd === 'number') this.#end = animationEnd;
        if (typeof additive === 'boolean') this.#adds = additive;
        if (mixBlend !== undefined) this.#adds = mixBlend === 'add';
    }

    /** Resolves {@link finished} with the reason. The first reason stays. */
    settle(why: TrackEnd): void {
        if (this.#ended !== undefined) return;
        this.#ended = why;
        this.#resolve?.(why);
        this.#resolve = null;
    }

    /**
     * Lets go of the entry at its `dispose` event and resolves {@link finished}. The handle keeps
     * the values the entry has now, because the engine may use the object for another entry.
     */
    release(why: TrackEnd): void {
        const entry = this.entry;

        if (entry === null) return;
        this.#lastLoop = entry.loop;
        this.#lastSpeed = entry.timeScale;
        this.#lastAlpha = entry.alpha;
        this.#lastTime = entry.trackTime;
        this.entry = null;
        this.settle(why);
    }

    /**
     * The official `getTrackComplete`: the track time at which the animation ends, or ends its
     * current loop.
     */
    trackComplete(): number {
        const time = this.time;
        const duration = this.#end - this.#start;

        if (duration !== 0) {
            if (this.loop) return duration * (1 + ((time / duration) | 0));
            if (time < duration) return duration;
        }

        return time;
    }
}
